import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { useToast } from '@astryxdesign/core/Toast';
import './consoleShell.css';
import {
  Download,
  FileJson,
  FileSpreadsheet,
  RotateCcw,
  MoreHorizontal,
  Database,
  Send,
  Undo2,
} from 'lucide-react';
import {
  buildBundleJsonPayload,
  buildItemsJsonPayload,
  buildPlanCsv,
  buildTestplan,
  createInitialState,
  triggerFileDownload,
} from './engine';
import {
  computeLocalChanges,
  DEFAULT_BASE_PART_ID,
  filterLocksForPart,
} from './changeSetEngine';
import type {
  ApprovalChangeInput,
  ApprovalLock,
  ApprovalRequest,
  PartMasterRecord,
  ProcessRecord,
  TpState,
} from './types';
import { DutSpecTab } from './components/DutSpecTab';
import { MasterCatalogTab, type MasterSectionId } from './components/MasterCatalogTab';
import { FinalPlanTab } from './components/FinalPlanTab';
import { ApprovalSubmitDialog } from './components/ApprovalSubmitDialog';
import { ApprovalInboxTab } from './components/ApprovalInboxTab';

export type TestplanSection = 'master' | 'dut-spec' | 'approvals';
type DutSubPaneId = 'p1' | 'p3';
type DbStatus = 'loading' | 'connected' | 'saving' | 'offline';

// 서버가 꺼져 있으면 프록시가 빈 본문/텍스트 500을 돌려줘 res.json()이
// "Unexpected JSON input" 같은 SyntaxError를 던진다. plain한 안내로 바꾼다.
async function parseJsonOrThrow(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      '서버에 연결되지 않았어요. Go 서버(127.0.0.1:8090)를 먼저 실행한 뒤 다시 시도해 주세요.'
    );
  }
}

export interface TestplanShellStatus {
  dutCount: number;
  masterCount: number;
  pendingApprovalCount: number;
  dbLabel: string;
  dbTone: 'ok' | 'bad' | 'idle';
}

export interface TestplanV20PageProps {
  section?: TestplanSection;
  onSelectSection?: (section: TestplanSection) => void;
  /** 전역 셸 sidebar(건수 배지·DB 상태) 표시용 상태 보고 */
  onStatusChange?: (status: TestplanShellStatus) => void;
}

/**
 * [Testplan v20 — 100% Pure Meta Astryx + 실 DB 연동]
 * - 사이드바 중메뉴 [기준정보] / [모듈·DUT·스펙 정보] 분리
 * - Lumos 스타일 SQLite3 (Oracle 호환 스키마) 백엔드(/api/testplan/*)와 실시간 자동 동기화
 */
export function TestplanV20Page({
  section = 'dut-spec',
  onSelectSection,
  onStatusChange,
}: TestplanV20PageProps) {
  const toast = useToast();
  const [publishedState, setPublishedState] = useState<TpState>(() =>
    createInitialState()
  );
  const [state, setState] = useState<TpState>(() => createInitialState());
  const stateRef = useRef<TpState>(state);
  stateRef.current = state;
  const [undoStack, setUndoStack] = useState<TpState[]>([]);

  const updateWorkingState = (updater: (prev: TpState) => TpState) => {
    const prev = stateRef.current;
    const next = updater(prev);
    if (next === prev) return;
    setUndoStack((stack) => [...stack.slice(-29), prev]);
    setState(next);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevSnapshot = undoStack[undoStack.length - 1];
    setUndoStack((stack) => stack.slice(0, -1));
    setState(prevSnapshot);
    toast({ body: '직전 작업을 되돌렸습니다.' });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') {
        return;
      }
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName?.toUpperCase() ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) {
        return;
      }
      if (undoStack.length > 0) {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoStack]);

  const [dutSubPane, setDutSubPane] = useState<DutSubPaneId>('p1');
  const [masterSection, setMasterSection] = useState<MasterSectionId>('type');
  const [excelAll, setExcelAll] = useState<boolean>(false);
  const [dbStatus, setDbStatus] = useState<DbStatus>('loading');
  const [approvalDialogOpen, setApprovalDialogOpen] = useState<boolean>(false);
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>(
    []
  );
  const [activeLocks, setActiveLocks] = useState<ApprovalLock[]>([]);
  const [focusRequestId, setFocusRequestId] = useState<number>(0);
  const [processes, setProcesses] = useState<ProcessRecord[]>([
    { process_id: 'N2_LOGIC', process_desc: '2nm Logic 표준 공정' },
  ]);
  const [parts, setParts] = useState<PartMasterRecord[]>([
    {
      part_id: DEFAULT_BASE_PART_ID,
      process_id: 'N2_LOGIC',
      part_code: '__BASE__',
      part_label: '기본 (표준)',
      is_base: true,
      rev_id: 1,
      dut_count: 0,
      module_count: 0,
    },
  ]);
  // selectedPartId = 아래 테이블에 조회돼 있는 대상(applied),
  // pendingProcessId/pendingPartId = 셀렉터의 조회 조건.
  // 처음 진입하면 아무것도 선택·조회돼 있지 않고, 공법과 대상을 둘 다
  // 고른 뒤 '조회' 버튼을 눌러야 applied로 넘어가 표가 채워진다.
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [pendingProcessId, setPendingProcessId] = useState<string | null>(null);
  const [pendingPartId, setPendingPartId] = useState<string | null>(null);
  const hasQueriedScope = selectedPartId !== null;

  const refreshApprovalsAndLocks = async (): Promise<void> => {
    try {
      const r = await fetch('/api/testplan/approvals');
      if (!r.ok) return;
      const d = await r.json();
      if (Array.isArray(d?.requests)) {
        setApprovalRequests(d.requests as ApprovalRequest[]);
      }
      if (Array.isArray(d?.locks)) {
        setActiveLocks(d.locks as ApprovalLock[]);
      }
    } catch {
      // ignore offline
    }
  };

  const reloadPublishedState = async (
    syncWorking = true,
    partIdOverride?: string,
    // false면 공법·대상 목록과 기준정보만 불러오고 선택·조회 상태는 건드리지 않는다
    applySelection = true
  ): Promise<void> => {
    const targetPartId = partIdOverride ?? selectedPartId ?? undefined;
    try {
      const qs = targetPartId
        ? `?part_id=${encodeURIComponent(targetPartId)}`
        : '';
      const res = await fetch(`/api/testplan/state${qs}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (Array.isArray(data?.processes) && data.processes.length > 0) {
        setProcesses(data.processes as ProcessRecord[]);
      }
      if (Array.isArray(data?.parts) && data.parts.length > 0) {
        setParts(data.parts as PartMasterRecord[]);
      }
      // 조회한 적 없는 상태에서의 재로딩(결재 처리 등)이 자동 선택·조회로
      // 이어지지 않게, 명시적 대상 지정이나 기존 조회가 있을 때만 적용한다.
      const shouldApplySelection =
        applySelection && (!!partIdOverride || selectedPartId !== null);
      if (shouldApplySelection && typeof data?.part_id === 'string' && data.part_id) {
        setSelectedPartId(data.part_id);
        setPendingPartId(data.part_id);
        const appliedPart = (
          Array.isArray(data?.parts) ? (data.parts as PartMasterRecord[]) : parts
        ).find((pt) => pt.part_id === data.part_id);
        if (appliedPart) {
          setPendingProcessId(appliedPart.process_id);
        }
      }
      if (data?.state) {
        const st = data.state as TpState;
        setPublishedState(st);
        if (syncWorking) {
          setState(st);
          setUndoStack([]);
        }
      }
      setDbStatus('connected');
      void refreshApprovalsAndLocks();
    } catch {
      setDbStatus('offline');
    }
  };

  // 진입 시에는 공법·대상 목록과 기준정보만 불러온다.
  // 공법·대상은 자동 선택·자동 조회하지 않고 사용자가 고른 뒤 조회한다.
  useEffect(() => {
    void reloadPublishedState(true, undefined, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scopedLocks = useMemo(
    () => filterLocksForPart(activeLocks, selectedPartId ?? undefined),
    [activeLocks, selectedPartId]
  );

  const localCandidates = useMemo(
    () => computeLocalChanges(publishedState, state, scopedLocks),
    [publishedState, state, scopedLocks]
  );

  // 공법 변경: 조회 조건만 바꾸고 대상 선택은 비운다 (아래 결과는 그대로).
  const handlePendingProcessChange = (processId: string) => {
    setPendingProcessId(processId);
    setPendingPartId(null);
  };

  // 조회 버튼: pending 조건으로 한 번에 조회해 하위 요소 전체를 갱신한다.
  const handleQueryScope = async () => {
    if (!pendingProcessId || !pendingPartId) return;
    if (pendingPartId === selectedPartId) return;
    setSelectedPartId(pendingPartId);
    await reloadPublishedState(true, pendingPartId);
  };

  const handleCreatePartMaster = async (payload: {
    process_id: string;
    part_code: string;
    source_part_id: string;
    memo?: string;
  }): Promise<void> => {
    const res = await fetch('/api/testplan/parts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow(res);
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const created = data.part as PartMasterRecord | undefined;
    if (!created?.part_id) throw new Error('서버 응답에 생성된 대상 정보가 없어요. 서버 상태를 확인해 주세요.');
    await reloadPublishedState(true, created.part_id);
    toast({
      body: `[${created.process_id}] '${created.part_label}' 생성 완료 (독립 복제 DUT ${created.dut_count}건)`,
    });
  };

  const handleCreateProcess = async (payload: {
    process_id: string;
    process_desc?: string;
  }): Promise<void> => {
    const res = await fetch('/api/testplan/processes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow(res);
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const basePart = data.base_part as PartMasterRecord | undefined;
    if (!basePart?.part_id) throw new Error('서버 응답에 생성된 공법 정보가 없어요. 서버 상태를 확인해 주세요.');
    await reloadPublishedState(true, basePart.part_id);
    toast({
      body: `공정 '${basePart.process_id}' 및 기본(표준) Test Plan을 생성했습니다.`,
    });
  };

  const unlockedChangeCount = useMemo(
    () => localCandidates.filter((c) => !c.lock).length,
    [localCandidates]
  );

  const plan = useMemo(() => buildTestplan(state), [state]);

  const handleExportCsv = () => {
    const csv = '\uFEFF' + buildPlanCsv(plan);
    triggerFileDownload(
      'testplan_v20_final.csv',
      csv,
      'text/csv;charset=utf-8'
    );
    toast({ body: 'testplan_v20_final.csv 저장 완료' });
  };

  const handleExportItemsJson = () => {
    triggerFileDownload(
      'testplan_items.json',
      JSON.stringify(buildItemsJsonPayload(plan), null, 2)
    );
    toast({ body: 'testplan_items.json 저장 완료' });
  };

  const handleExportBundleJson = () => {
    triggerFileDownload(
      'testplan_items_bundle.json',
      JSON.stringify(buildBundleJsonPayload(state, plan), null, 2)
    );
    toast({ body: 'testplan_items_bundle.json 저장 완료' });
  };

  const handleReset = () => {
    fetch('/api/testplan/reset', { method: 'POST' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (data?.state) {
          const st = data.state as TpState;
          setPublishedState(st);
          setState(st);
          setUndoStack([]);
        }
        setDbStatus('connected');
        refreshApprovalsAndLocks();
        toast({ body: 'SQLite DB와 화면을 초기 시드 데이터로 복원했습니다.' });
      })
      .catch(() => {
        setState(createInitialState());
        setUndoStack([]);
        toast({ body: '로컬 초기 데이터로 복원했습니다.' });
      });
  };

  const handleOpenApprovalSubmit = async () => {
    if (dbStatus !== 'offline') {
      await refreshApprovalsAndLocks();
    }
    setApprovalDialogOpen(true);
  };

  const handleSubmitApproval = async (payload: {
    title: string;
    reason: string;
    requester: string;
    steps: Array<{ role_label: string; approver_name: string }>;
    changes: ApprovalChangeInput[];
  }) => {
    const res = await fetch('/api/testplan/approvals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, part_id: selectedPartId ?? DEFAULT_BASE_PART_ID }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const reqId = data.request?.request_id ?? 0;
    await reloadPublishedState(true, selectedPartId ?? undefined);
    setFocusRequestId(reqId);
    toast({
      body: `${payload.steps.length}단 결재 상신 완료 (#${reqId})`,
    });
    onSelectSection?.('approvals');
  };

  const handleDecideApproval = async (
    requestId: number,
    decision: 'APPROVED' | 'REJECTED',
    comment: string,
    actor: string
  ) => {
    const res = await fetch(`/api/testplan/approvals/${requestId}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, comment, actor }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({ body: data?.error || '결재 처리 실패' });
      return;
    }
    if (decision === 'APPROVED' && data.request?.status === 'APPROVED') {
      reloadPublishedState(true);
    } else {
      refreshApprovalsAndLocks();
    }
    toast({
      body:
        decision === 'APPROVED'
          ? data.request?.status === 'APPROVED'
            ? `결재 #${requestId} 최종 승인 완료 (운영본 반영 · 버전 갱신)`
            : `결재 #${requestId} 승인 완료 → 다음 결재 단계로 이동`
          : `결재 #${requestId} 반려 처리 완료 (잠금 해제)`,
    });
  };

  const handleCancelApproval = async (requestId: number) => {
    const res = await fetch(`/api/testplan/approvals/${requestId}/cancel`, {
      method: 'POST',
    });
    if (res.ok) {
      refreshApprovalsAndLocks();
      toast({ body: `결재 #${requestId} 상신을 취소했습니다 (잠금 해제).` });
    }
  };

  const handleOpenApprovalRequest = (requestId: number) => {
    setFocusRequestId(requestId);
    onSelectSection?.('approvals');
  };

  const pendingApprovals = useMemo(
    () => approvalRequests.filter((r) => r.status === 'PENDING'),
    [approvalRequests]
  );

  const masterCount = state.types.length + state.items.length + state.algs.length;
  const dbLabel =
    dbStatus === 'connected' ? 'DB 연결됨' : dbStatus === 'offline' ? '오프라인 (로컬 데이터)' : dbStatus === 'saving' ? '저장 중' : '불러오는 중';

  // 건수·DB 상태는 전역 셸 sidebar에 표시 (페이지 내부 레일 없음)
  useEffect(() => {
    onStatusChange?.({
      dutCount: state.duts.length,
      masterCount,
      pendingApprovalCount: pendingApprovals.length,
      dbLabel,
      dbTone: dbStatus === 'connected' ? 'ok' : dbStatus === 'offline' ? 'bad' : 'idle',
    });
  }, [onStatusChange, state.duts.length, masterCount, pendingApprovals.length, dbLabel, dbStatus]);

  return (
    <div className="tp-shell">
      <div className="tp-work">
        {section === 'master' && (
          <div className="tp-master-tabs" role="tablist" aria-label="Test 기준정보 종류">
            {([
              { id: 'type', label: 'Type', count: state.types.length, desc: '소자 타입 기준정보' },
              { id: 'category', label: 'Category', count: state.items.length, desc: '측정 항목 기준정보' },
              { id: 'algorithm', label: 'Algorithm', count: state.algs.length, desc: 'SDK 알고리즘 기준정보' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={masterSection === tab.id}
                className={`tp-master-tab${masterSection === tab.id ? ' is-selected' : ''}`}
                onClick={() => setMasterSection(tab.id)}
              >
                <span className="tp-master-tab-main">
                  <span className="tp-master-tab-label">{tab.label}</span>
                  <span className="tp-master-tab-count">{tab.count}</span>
                </span>
                <span className="tp-master-tab-desc">{tab.desc}</span>
              </button>
            ))}
          </div>
        )}
        {section !== 'approvals' && pendingApprovals.length > 0 && (
          <div className="tp-alert-strip">
            <strong>결재 대기 {pendingApprovals.length}건</strong>
            <span className="tp-alert-strip-text">{pendingApprovals[0].title}</span>
            <Button size="sm" variant="secondary" label="결재함 열기" onClick={() => onSelectSection?.('approvals')} />
          </div>
        )}
        <main className="tp-content">
    <Layout
      defaultHasDividers
      header={
        <LayoutHeader padding={2}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            {/* 좌측: 타이틀 + 섹션 설명 + 핵심 요약 */}
            <HStack gap={3} vAlign="center" wrap="wrap">
              {section === 'dut-spec' && (
                <SegmentedControl
                  label="Test Plan 및 최종 Test Plan 전환"
                  size="sm"
                  value={dutSubPane}
                  onChange={(v) => setDutSubPane(v as DutSubPaneId)}
                >
                  <SegmentedControlItem value="p1" label={hasQueriedScope ? `Test Plan (${state.duts.length})` : 'Test Plan'} />
                  <SegmentedControlItem value="p3" label={hasQueriedScope ? `최종 Test Plan (${plan.rows.length})` : '최종 Test Plan'} />
                </SegmentedControl>
              )}
              <Text type="supporting" color="secondary">
                {section === 'approvals' ? '목록에서 결재를 선택하면 변경 내역이 표시됩니다' : '편집 내용은 결재 상신 전까지 미상신 상태로 유지됩니다'}
              </Text>
            </HStack>

            {/* 우측: 되돌리기 + 결재 상신 + 내보내기 드롭다운 + 더보기 메뉴 */}
            {section !== 'approvals' && (
              <HStack gap={1.5} vAlign="center">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Undo2 size={13} />}
                  label="되돌리기"
                  isDisabled={undoStack.length === 0}
                  tooltip={
                    undoStack.length > 0
                      ? `직전 작업 되돌리기 (Ctrl+Z · ${undoStack.length}단계)`
                      : '되돌릴 작업이 없습니다'
                  }
                  onClick={handleUndo}
                />
                <Button
                  size="sm"
                  variant={unlockedChangeCount > 0 ? 'primary' : 'secondary'}
                  icon={<Send size={13} />}
                  label="결재 상신"
                  onClick={() => void handleOpenApprovalSubmit()}
                />
                <DropdownMenu
                  button={{
                    size: 'sm',
                    variant: 'secondary',
                    icon: <Download size={13} />,
                    label: '내보내기',
                  }}
                  items={[
                    {
                      id: 'export-csv',
                      label: '엑셀 (CSV) 저장',
                      icon: <FileSpreadsheet size={13} />,
                      onClick: handleExportCsv,
                    },
                    {
                      id: 'export-items',
                      label: 'testplan_items.json 저장',
                      icon: <FileJson size={13} />,
                      onClick: handleExportItemsJson,
                    },
                    {
                      id: 'export-bundle',
                      label: 'testplan_items_bundle.json 저장',
                      icon: <Download size={13} />,
                      onClick: handleExportBundleJson,
                    },
                  ]}
                />
                <DropdownMenu
                  button={{
                    size: 'sm',
                    variant: 'ghost',
                    icon: <MoreHorizontal size={15} />,
                    label: '더보기',
                    isIconOnly: true,
                  }}
                  items={[
                    {
                      id: 'go-other',
                      label:
                        section === 'master'
                          ? 'Test Plan으로 이동'
                          : 'Test 기준정보로 이동',
                      icon: <Database size={13} />,
                      onClick: () =>
                        onSelectSection?.(
                          section === 'master' ? 'dut-spec' : 'master'
                        ),
                    },
                    {
                      id: 'toggle-excel-all',
                      label: excelAll
                        ? '엑셀 보기 (전체) 끄기'
                        : '엑셀 보기 (전체) 켜기',
                      icon: <FileSpreadsheet size={13} />,
                      onClick: () => setExcelAll((v) => !v),
                    },
                    ...(unlockedChangeCount > 0
                      ? [
                          {
                            id: 'discard-draft',
                            label: '미상신 편집 취소 (운영본 복원)',
                            icon: <RotateCcw size={13} />,
                            onClick: () => {
                              setState(publishedState);
                              setUndoStack([]);
                              toast({ body: '미상신 편집 내용을 취소하고 운영본으로 되돌렸습니다.' });
                            },
                          },
                        ]
                      : []),
                    { type: 'divider' },
                    {
                      id: 'reset-seed',
                      label: '초기 시드 데이터로 복원',
                      icon: <RotateCcw size={13} />,
                      variant: 'destructive',
                      onClick: handleReset,
                    },
                  ]}
                />
              </HStack>
            )}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={0}>
          <VStack
            gap={0}
            padding={0}
            height="100%"
            minHeight={0}
            width="100%"
          >
            {/* 활성 섹션 본문: 남은 화면 높이를 100% 차지하며 내부 스프레드만 스크롤 */}
            <StackItem size="fill" isScrollable={false}>
              {section === 'approvals' ? (
                <ApprovalInboxTab
                  requests={approvalRequests}
                  initialSelectedId={focusRequestId}
                  onDecide={handleDecideApproval}
                  onCancel={handleCancelApproval}
                />
              ) : section === 'master' ? (
                <MasterCatalogTab
                  state={state}
                  activeSection={masterSection}
                  excelModeGlobal={excelAll}
                  locks={activeLocks}
                  onOpenApprovalRequest={handleOpenApprovalRequest}
                  onUpdateTypes={(updater) =>
                    updateWorkingState((prev) => ({
                      ...prev,
                      types: updater(prev.types),
                    }))
                  }
                  onUpdateItems={(updater) =>
                    updateWorkingState((prev) => ({
                      ...prev,
                      items: updater(prev.items),
                    }))
                  }
                  onUpdateAlgs={(updater) =>
                    updateWorkingState((prev) => ({ ...prev, algs: updater(prev.algs) }))
                  }
                />
              ) : dutSubPane === 'p1' ? (
                <DutSpecTab
                  state={state}
                  plan={plan}
                  excelModeGlobal={excelAll}
                  locks={scopedLocks}
                  processes={processes}
                  parts={parts}
                  selectedPartId={selectedPartId}
                  pendingProcessId={pendingProcessId}
                  pendingPartId={pendingPartId}
                  onPendingProcessChange={handlePendingProcessChange}
                  onPendingPartChange={setPendingPartId}
                  onQueryScope={handleQueryScope}
                  onCreatePartMaster={handleCreatePartMaster}
                  onCreateProcess={handleCreateProcess}
                  onOpenApprovalRequest={handleOpenApprovalRequest}
                  onUpdateDuts={(updater) =>
                    updateWorkingState((prev) => ({ ...prev, duts: updater(prev.duts) }))
                  }
                  onUpdateSpecs={(updater) =>
                    updateWorkingState((prev) => ({
                      ...prev,
                      specs: updater(prev.specs),
                    }))
                  }
                />
              ) : (
                <FinalPlanTab
                  plan={plan}
                  excelModeGlobal={excelAll}
                  processes={processes}
                  parts={parts}
                  selectedPartId={selectedPartId}
                  pendingProcessId={pendingProcessId}
                  pendingPartId={pendingPartId}
                  onPendingProcessChange={handlePendingProcessChange}
                  onPendingPartChange={setPendingPartId}
                  onQueryScope={handleQueryScope}
                />
              )}
            </StackItem>
          </VStack>
        </LayoutContent>
      }
    />
        </main>
      </div>
    <ApprovalSubmitDialog
      isOpen={approvalDialogOpen}
      onOpenChange={setApprovalDialogOpen}
      candidates={localCandidates}
      planErrCount={plan.errCount}
      onSubmit={handleSubmitApproval}
    />
    </div>
  );
}
