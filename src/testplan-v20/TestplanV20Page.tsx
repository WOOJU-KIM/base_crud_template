import { useEffect, useMemo, useState } from 'react';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Download,
  FileJson,
  FileSpreadsheet,
  RotateCcw,
  Save,
  MoreHorizontal,
  Database,
  Send,
} from 'lucide-react';
import {
  buildBundleJsonPayload,
  buildItemsJsonPayload,
  buildPlanCsv,
  buildTestplan,
  createInitialState,
  triggerFileDownload,
} from './engine';
import { computeLocalChanges } from './changeSetEngine';
import type {
  ApprovalChangeInput,
  ApprovalLock,
  ApprovalRequest,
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
}

/**
 * [Testplan v20 — 100% Pure Meta Astryx + 실 DB 연동]
 * - 사이드바 중메뉴 [기준정보] / [모듈·DUT·스펙 정보] 분리
 * - Lumos 스타일 SQLite3 (Oracle 호환 스키마) 백엔드(/api/testplan/*)와 실시간 자동 동기화
 */
export function TestplanV20Page({
  section = 'dut-spec',
  onSelectSection,
}: TestplanV20PageProps) {
  const toast = useToast();
  const [publishedState, setPublishedState] = useState<TpState>(() =>
    createInitialState()
  );
  const [state, setState] = useState<TpState>(() => createInitialState());
  const [dutSubPane, setDutSubPane] = useState<DutSubPaneId>('p1');
  const [excelAll, setExcelAll] = useState<boolean>(false);
  const [dbStatus, setDbStatus] = useState<DbStatus>('loading');
  const [lastSavedAt, setLastSavedAt] = useState<string>('');
  const [approvalDialogOpen, setApprovalDialogOpen] = useState<boolean>(false);
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>(
    []
  );
  const [activeLocks, setActiveLocks] = useState<ApprovalLock[]>([]);
  const [focusRequestId, setFocusRequestId] = useState<number>(0);

  const refreshApprovalsAndLocks = () => {
    fetch('/api/testplan/approvals')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.requests)) {
          setApprovalRequests(d.requests as ApprovalRequest[]);
        }
        if (Array.isArray(d?.locks)) {
          setActiveLocks(d.locks as ApprovalLock[]);
        }
      })
      .catch(() => {});
  };

  const reloadPublishedState = (syncWorking = true) => {
    fetch('/api/testplan/state')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (data?.state) {
          const st = data.state as TpState;
          setPublishedState(st);
          if (syncWorking) {
            setState(st);
          }
        }
        setDbStatus('connected');
        refreshApprovalsAndLocks();
      })
      .catch(() => {
        setDbStatus('offline');
      });
  };

  // Load initial official published state from SQLite DB API
  useEffect(() => {
    reloadPublishedState(true);
  }, []);

  const localCandidates = useMemo(
    () => computeLocalChanges(publishedState, state, activeLocks),
    [publishedState, state, activeLocks]
  );

  const unlockedChangeCount = useMemo(
    () => localCandidates.filter((c) => !c.lock).length,
    [localCandidates]
  );

  const plan = useMemo(() => buildTestplan(state), [state]);

  const handleManualDbSave = () => {
    setDbStatus('saving');
    fetch('/api/testplan/state/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((res) => {
        setDbStatus('connected');
        setLastSavedAt(String(res?.saved_at ?? ''));
        reloadPublishedState(false);
        toast({
          body: `DB 저장 완료 (DUT ${res?.duts ?? state.duts.length}건 · 플랜 ${
            res?.plan_items ?? plan.rows.length
          }건)`,
        });
      })
      .catch(() => {
        setDbStatus('offline');
        toast({ body: 'DB API 서버에 연결할 수 없습니다 (포트 8090 확인).' });
      });
  };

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
        }
        setDbStatus('connected');
        refreshApprovalsAndLocks();
        toast({ body: 'SQLite DB와 화면을 초기 시드 데이터로 복원했습니다.' });
      })
      .catch(() => {
        setState(createInitialState());
        toast({ body: '로컬 초기 데이터로 복원했습니다.' });
      });
  };

  const dbStatusTone: 'success' | 'warning' | 'accent' | 'neutral' =
    dbStatus === 'connected'
      ? 'success'
      : dbStatus === 'saving'
      ? 'accent'
      : dbStatus === 'loading'
      ? 'neutral'
      : 'warning';

  const dbStatusText =
    dbStatus === 'connected'
      ? lastSavedAt
        ? `DB 저장됨 (${lastSavedAt.slice(11)})`
        : 'DB 연결됨'
      : dbStatus === 'saving'
      ? 'DB 저장 중...'
      : dbStatus === 'loading'
      ? '불러오는 중...'
      : '오프라인';

  const handleOpenApprovalSubmit = async () => {
    if (dbStatus !== 'offline') {
      refreshApprovalsAndLocks();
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
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const reqId = data.request?.request_id ?? 0;
    reloadPublishedState(true);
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

  return (
    <>
    <Layout
      defaultHasDividers
      header={
        <LayoutHeader padding={3}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            {/* 좌측: 간결한 1줄 타이틀 + DB 상태 도트 + 핵심 요약 */}
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Heading level={4}>
                {section === 'master'
                  ? '기준정보'
                  : section === 'approvals'
                  ? '결재함'
                  : '모듈·DUT·스펙 정보'}
              </Heading>
              <HStack gap={1} vAlign="center">
                <StatusDot label={dbStatusText} variant={dbStatusTone} />
                <Text type="supporting" color="secondary">
                  {dbStatusText}
                </Text>
              </HStack>
              {section === 'dut-spec' && (
                <SegmentedControl
                  label="DUT 및 최종 테스트플랜 전환"
                  size="sm"
                  value={dutSubPane}
                  onChange={(v) => setDutSubPane(v as DutSubPaneId)}
                >
                  <SegmentedControlItem
                    value="p1"
                    label={`DUT·스펙 (${state.duts.length})`}
                  />
                  <SegmentedControlItem
                    value="p3"
                    label={`최종 테스트플랜 (${plan.rows.length})`}
                  />
                </SegmentedControl>
              )}
              {unlockedChangeCount > 0 && section !== 'approvals' && (
                <Badge variant="orange" label={`미상신 ${unlockedChangeCount}건`} />
              )}
              {activeLocks.length > 0 && section !== 'approvals' && (
                <Badge variant="blue" label={`결재중 ${activeLocks.length}건`} />
              )}
            </HStack>

            {/* 우측: 결재 상신 + DB 저장 + 내보내기 드롭다운 + 더보기 메뉴 */}
            {section !== 'approvals' && (
              <HStack gap={1.5} vAlign="center">
                <Button
                  size="sm"
                  variant={unlockedChangeCount > 0 ? 'primary' : 'secondary'}
                  icon={<Send size={13} />}
                  label="결재 상신"
                  onClick={() => void handleOpenApprovalSubmit()}
                />
                <Button
                  size="sm"
                  variant={unlockedChangeCount > 0 ? 'secondary' : 'primary'}
                  icon={<Save size={13} />}
                  label="DB 저장"
                  onClick={handleManualDbSave}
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
                          ? '모듈·DUT·스펙 정보로 이동'
                          : '기준정보(Type·Category·Alg)로 이동',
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
            padding={
              section === 'master' ||
              section === 'approvals' ||
              (section === 'dut-spec' && dutSubPane === 'p1')
                ? 0
                : 3
            }
            height="100%"
            minHeight={0}
            width="100%"
          >
            {section !== 'approvals' && pendingApprovals.length > 0 && (
              <VStack paddingInline={3} paddingBlockStart={2}>
                <Banner
                  status="info"
                  collapsible={false}
                  title={`결재 대기 ${pendingApprovals.length}건 · ${pendingApprovals[0].title}`}
                  endContent={
                    <Button
                      size="sm"
                      variant="secondary"
                      label="결재함"
                      onClick={() => onSelectSection?.('approvals')}
                    />
                  }
                />
              </VStack>
            )}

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
                    setState((prev) => ({
                      ...prev,
                      types: updater(prev.types),
                    }))
                  }
                  onUpdateItems={(updater) =>
                    setState((prev) => ({
                      ...prev,
                      items: updater(prev.items),
                    }))
                  }
                  onUpdateAlgs={(updater) =>
                    setState((prev) => ({ ...prev, algs: updater(prev.algs) }))
                  }
                />
              ) : dutSubPane === 'p1' ? (
                <DutSpecTab
                  state={state}
                  plan={plan}
                  excelModeGlobal={excelAll}
                  locks={activeLocks}
                  onOpenApprovalRequest={handleOpenApprovalRequest}
                  onUpdateDuts={(updater) =>
                    setState((prev) => ({ ...prev, duts: updater(prev.duts) }))
                  }
                  onUpdateSpecs={(updater) =>
                    setState((prev) => ({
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
    <ApprovalSubmitDialog
      isOpen={approvalDialogOpen}
      onOpenChange={setApprovalDialogOpen}
      candidates={localCandidates}
      planErrCount={plan.errCount}
      onSubmit={handleSubmitApproval}
    />
    </>
  );
}
