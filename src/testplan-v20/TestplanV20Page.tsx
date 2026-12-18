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
import type { ThemeMode } from '@astryxdesign/core/theme';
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
  Sun,
  Moon,
  FlaskConical,
  Stamp,
  PanelLeftClose,
  PanelLeftOpen,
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
import { MasterCatalogTab } from './components/MasterCatalogTab';
import { FinalPlanTab } from './components/FinalPlanTab';
import { ApprovalSubmitDialog } from './components/ApprovalSubmitDialog';
import { ApprovalInboxTab } from './components/ApprovalInboxTab';

export type TestplanSection = 'master' | 'dut-spec' | 'approvals';
type DutSubPaneId = 'p1' | 'p3';
type DbStatus = 'loading' | 'connected' | 'saving' | 'offline';

export interface TestplanV20PageProps {
  section?: TestplanSection;
  onSelectSection?: (section: TestplanSection) => void;
  themeMode?: ThemeMode;
  onThemeModeChange?: (mode: ThemeMode) => void;
}

/**
 * [Testplan v20 — 100% Pure Meta Astryx + 실 DB 연동]
 * - 사이드바 중메뉴 [기준정보] / [모듈·DUT·스펙 정보] 분리
 * - Lumos 스타일 SQLite3 (Oracle 호환 스키마) 백엔드(/api/testplan/*)와 실시간 자동 동기화
 */
export function TestplanV20Page({
  section = 'dut-spec',
  onSelectSection,
  themeMode = 'light',
  onThemeModeChange,
}: TestplanV20PageProps) {
  const [isNavCollapsed, setIsNavCollapsed] = useState(false);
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
  // Alt+1/2/3 섹션 이동 (입력 중에는 무시)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName?.toUpperCase() ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      const target: TestplanSection | null =
        e.key === '1' ? 'dut-spec' : e.key === '2' ? 'master' : e.key === '3' ? 'approvals' : null;
      if (target) {
        e.preventDefault();
        onSelectSection?.(target);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSelectSection]);

  const [dutSubPane, setDutSubPane] = useState<DutSubPaneId>('p1');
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
  const [selectedPartId, setSelectedPartId] = useState<string>(DEFAULT_BASE_PART_ID);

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
    partIdOverride?: string
  ): Promise<void> => {
    const targetPartId = partIdOverride ?? selectedPartId;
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
      if (typeof data?.part_id === 'string' && data.part_id) {
        setSelectedPartId(data.part_id);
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

  // Load initial official published state from SQLite DB API
  useEffect(() => {
    void reloadPublishedState(true, DEFAULT_BASE_PART_ID);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scopedLocks = useMemo(
    () => filterLocksForPart(activeLocks, selectedPartId),
    [activeLocks, selectedPartId]
  );

  const localCandidates = useMemo(
    () => computeLocalChanges(publishedState, state, scopedLocks),
    [publishedState, state, scopedLocks]
  );

  const handleSelectPartId = async (nextPartId: string) => {
    if (!nextPartId || nextPartId === selectedPartId) return;
    setSelectedPartId(nextPartId);
    await reloadPublishedState(true, nextPartId);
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
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const created = data.part as PartMasterRecord;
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
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const basePart = data.base_part as PartMasterRecord;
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
      body: JSON.stringify({ ...payload, part_id: selectedPartId }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const reqId = data.request?.request_id ?? 0;
    await reloadPublishedState(true, selectedPartId);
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

  const sectionLabel =
    section === 'master'
      ? 'Test 기준정보'
      : section === 'approvals'
      ? '결재함'
      : 'Test Plan';
  const navItems: Array<{
    id: TestplanSection;
    label: string;
    icon: typeof FlaskConical;
  }> = [
    { id: 'dut-spec', label: 'Test Plan', icon: FlaskConical },
    { id: 'master', label: 'Test 기준정보', icon: Database },
    { id: 'approvals', label: '결재함', icon: Stamp },
  ];

  const masterCount = state.types.length + state.items.length + state.algs.length;
  const navCount = (id: TestplanSection) =>
    id === 'dut-spec' ? state.duts.length : id === 'master' ? masterCount : pendingApprovals.length;
  const sectionDesc =
    section === 'master'
      ? 'Type · Category · Algorithm 기준정보'
      : section === 'approvals'
      ? '상신된 변경 요청 검토 · 승인 · 반려'
      : 'Module · DUT · Spec으로 최종 Test Plan 계산';
  const dbLabel =
    dbStatus === 'connected' ? 'DB 연결됨' : dbStatus === 'offline' ? '오프라인 (로컬 데이터)' : dbStatus === 'saving' ? '저장 중' : '불러오는 중';

  return (
    <div className={`tp-shell${isNavCollapsed ? ' is-rail-collapsed' : ''}`}>
      <aside className="tp-rail" aria-label="Testplan 섹션">
        <div className="tp-rail-brand">
          <div className="tp-rail-brand-name">Testplan</div>
          <div className="tp-rail-brand-sub">기준정보 · DUT 스펙 · 결재<br />v20 콘솔</div>
        </div>
        <nav className="tp-rail-nav">
          <div className="tp-rail-group-label">작업</div>
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`tp-nav-item${section === item.id ? ' is-selected' : ''}`}
                aria-current={section === item.id ? 'page' : undefined}
                title={item.label}
                onClick={() => onSelectSection?.(item.id)}
              >
                <Icon size={15} />
                <span className="tp-nav-label">{item.label}</span>
                <span className="tp-nav-count">{navCount(item.id)}</span>
              </button>
            );
          })}
        </nav>
        <div className="tp-rail-foot">
          <div className="tp-rail-status" title={dbLabel}>
            <span className={`tp-status-dot${dbStatus === 'connected' ? ' is-ok' : dbStatus === 'offline' ? ' is-bad' : ''}`} />
            <span className="tp-rail-status-text">{dbLabel}</span>
          </div>
          <SegmentedControl
            label="테마 전환"
            size="sm"
            value={themeMode}
            onChange={(v) => onThemeModeChange?.(v as ThemeMode)}
          >
            <SegmentedControlItem value="light" label="Light" icon={<Sun size={13} />} />
            <SegmentedControlItem value="dark" label="Dark" icon={<Moon size={13} />} />
          </SegmentedControl>
          <div className="tp-rail-hint">
            <kbd>Alt</kbd>+<kbd>1</kbd> Plan · <kbd>Alt</kbd>+<kbd>2</kbd> 기준정보<br /><kbd>Alt</kbd>+<kbd>3</kbd> 결재함<br />
            <kbd>Ctrl</kbd>+<kbd>Z</kbd> 되돌리기
          </div>
          <button
            type="button"
            className="tp-nav-item"
            title={isNavCollapsed ? '메뉴 펼치기' : '메뉴 접기'}
            onClick={() => setIsNavCollapsed((v) => !v)}
          >
            {isNavCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            <span className="tp-nav-label">접기</span>
          </button>
        </div>
      </aside>
      <div className="tp-work">
        <header className="tp-topbar">
          <div className="tp-breadcrumb">
            <span className="tp-breadcrumb-root">Testplan</span>
            <span className="tp-breadcrumb-sep">/</span>
            <span className="tp-breadcrumb-current">{sectionLabel}</span>
            <span className="tp-breadcrumb-desc">{sectionDesc}</span>
          </div>
          <div className="tp-topbar-actions">
            {section === 'dut-spec' && (
              <SegmentedControl
                label="Test Plan 및 최종 Test Plan 전환"
                size="sm"
                value={dutSubPane}
                onChange={(v) => setDutSubPane(v as DutSubPaneId)}
              >
                <SegmentedControlItem value="p1" label={`Test Plan (${state.duts.length})`} />
                <SegmentedControlItem value="p3" label={`최종 Test Plan (${plan.rows.length})`} />
              </SegmentedControl>
            )}
          </div>
        </header>
        <div className="tp-statusbar" aria-label="현재 상태">
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">DUT</span><span className="tp-statusbar-val">{state.duts.length}</span></span>
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">최종 행</span><span className="tp-statusbar-val">{plan.rows.length}</span></span>
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">정상</span><span className="tp-statusbar-val">{plan.okCount}</span></span>
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">오류</span><span className={`tp-statusbar-val${plan.errCount > 0 ? ' is-warn' : ''}`}>{plan.errCount}</span></span>
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">미상신</span><span className={`tp-statusbar-val${unlockedChangeCount > 0 ? ' is-warn' : ''}`}>{unlockedChangeCount}</span></span>
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">결재 잠금</span><span className="tp-statusbar-val">{scopedLocks.length}</span></span>
          <span className="tp-statusbar-cell"><span className="tp-statusbar-key">결재 대기</span><span className="tp-statusbar-val">{pendingApprovals.length}</span></span>
          <span className="tp-statusbar-spacer" />
          <span className="tp-statusbar-cell" style={{ borderRight: 0 }}><span className="tp-statusbar-key">{dbLabel}</span></span>
        </div>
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
                  onSelectPartId={handleSelectPartId}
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
                <FinalPlanTab plan={plan} excelModeGlobal={excelAll} />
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
