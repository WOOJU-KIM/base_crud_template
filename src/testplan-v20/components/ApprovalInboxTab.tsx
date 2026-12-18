import { useEffect, useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Stepper, Step } from '@astryxdesign/core/Stepper';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  Check,
  X,
  Ban,
  FileDiff,
  User,
  Clock,
  MessageSquare,
} from 'lucide-react';
import type { ApprovalRequest } from '../types';
import { DiffTreeList } from './DiffTreeList';

export interface ApprovalInboxTabProps {
  requests: ApprovalRequest[];
  initialSelectedId?: number;
  onDecide: (
    requestId: number,
    decision: 'APPROVED' | 'REJECTED',
    comment: string,
    actor: string
  ) => Promise<void>;
  onCancel: (requestId: number) => Promise<void>;
}

type StatusFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED';
type SectionFilter = 'ALL' | 'type' | 'category' | 'algorithm' | 'spec' | 'module';

function shortDate(iso: string): string {
  if (!iso) return '';
  return iso.slice(0, 16).replace('T', ' ');
}

export function ApprovalInboxTab({
  requests,
  initialSelectedId,
  onDecide,
  onCancel,
}: ApprovalInboxTabProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [selectedId, setSelectedId] = useState<number>(
    initialSelectedId || requests[0]?.request_id || 0
  );
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>('ALL');
  const [decisionComment, setDecisionComment] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialSelectedId && initialSelectedId > 0) {
      setSelectedId(initialSelectedId);
      setStatusFilter('ALL');
    }
  }, [initialSelectedId]);

  const filteredRequests = useMemo(() => {
    if (statusFilter === 'ALL') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const selectedReq = useMemo(
    () =>
      filteredRequests.find((r) => r.request_id === selectedId) ??
      filteredRequests[0] ??
      null,
    [filteredRequests, selectedId]
  );

  const currentPendingStep = useMemo(
    () => selectedReq?.steps.find((s) => s.status === 'PENDING') ?? null,
    [selectedReq]
  );

  const activeStepperIndex = useMemo(() => {
    if (!selectedReq) return 0;
    // Step 0 is always the requester ("상신"), so approval steps are offset by +1
    if (selectedReq.status === 'APPROVED') return selectedReq.steps.length + 1;
    const rejIdx = selectedReq.steps.findIndex((s) => s.status === 'REJECTED');
    if (rejIdx >= 0) return rejIdx + 1;
    const pendIdx = selectedReq.steps.findIndex((s) => s.status === 'PENDING');
    if (pendIdx >= 0) return pendIdx + 1;
    return 1;
  }, [selectedReq]);

  const latestCommentStep = useMemo(() => {
    if (!selectedReq) return null;
    const withComment = selectedReq.steps.filter((s) => s.comment?.trim());
    return withComment.length > 0 ? withComment[withComment.length - 1] : null;
  }, [selectedReq]);

  const filteredDiffEntries = useMemo(() => {
    if (!selectedReq) return [];
    return (selectedReq.diff?.entries ?? []).filter(
      (e) => sectionFilter === 'ALL' || e.section === sectionFilter
    );
  }, [sectionFilter, selectedReq]);

  const pendingCount = requests.filter((r) => r.status === 'PENDING').length;

  const handleAction = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selectedReq || !currentPendingStep) return;
    setBusy(true);
    try {
      await onDecide(
        selectedReq.request_id,
        decision,
        decisionComment.trim(),
        currentPendingStep.approver_name
      );
      setDecisionComment('');
    } finally {
      setBusy(false);
    }
  };

  const approvedCount = requests.filter((r) => r.status === 'APPROVED').length;
  const rejectedCount = requests.filter((r) => r.status === 'REJECTED').length;
  return (
    <div className="tp-page">
      <div className="tp-section-head">
        <div><div className="tp-section-title">결재함</div><div className="tp-section-desc">상신된 변경 요청을 검토하고 승인·반려합니다</div></div>
      </div>
      <div className="tp-summary-strip">
        <div className="tp-summary-cell"><div className="tp-summary-label">전체 결재</div><div className="tp-summary-value">{requests.length}</div><div className="tp-summary-sub">상신된 변경 요청</div></div>
        <div className="tp-summary-cell"><div className="tp-summary-label">결재 대기</div><div className="tp-summary-value">{pendingCount}</div><div className="tp-summary-sub">검토가 필요한 요청</div></div>
        <div className="tp-summary-cell"><div className="tp-summary-label">승인 완료</div><div className="tp-summary-value">{approvedCount}</div><div className="tp-summary-sub">반영이 확정된 요청</div></div>
        <div className="tp-summary-cell"><div className="tp-summary-label">반려</div><div className={`tp-summary-value${rejectedCount > 0 ? ' is-bad' : ''}`}>{rejectedCount}</div><div className="tp-summary-sub">재상신이 필요한 요청</div></div>
      </div>
    <div className="tp-approval-split tp-body">
        <div className="tp-approval-list">
          <VStack gap={0} height="100%" minHeight={0}>
            <div className="tp-approval-list-head">
              <HStack hAlign="between" vAlign="center">
                <Heading level={5}>결재 목록</Heading>
                <Text type="supporting" color="secondary">대기 {pendingCount} / 전체 {requests.length}</Text>
              </HStack>
            <SegmentedControl
              label="상태"
              size="sm"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as StatusFilter)}
            >
              <SegmentedControlItem value="ALL" label="전체" />
              <SegmentedControlItem
                value="PENDING"
                label={pendingCount > 0 ? `대기 ${pendingCount}` : '대기'}
              />
              <SegmentedControlItem value="APPROVED" label="승인" />
              <SegmentedControlItem value="REJECTED" label="반려" />
            </SegmentedControl>
            </div>

            <StackItem size="fill" isScrollable>
              <ScrollableArea label="결재 목록" axis="block" height="100%">
                {filteredRequests.length === 0 ? (
                  <EmptyState
                    icon={<FileDiff size={22} />}
                    title="결재 없음"
                    description="이 상태에 해당하는 결재 요청이 없습니다."
                    isCompact
                  />
                ) : (
                  <List density="balanced">
                    {filteredRequests.map((req) => (
                      <ListItem
                        key={req.request_id}
                        label={req.title}
                        description={`#${req.request_id} · ${req.requester} · ${shortDate(req.created_at)} · ${req.current_step}/${req.total_steps}단`}
                        endContent={
                          <Badge
                            variant={
                              req.status === 'APPROVED'
                                ? 'green'
                                : req.status === 'REJECTED'
                                ? 'red'
                                : req.status === 'CANCELED'
                                ? 'neutral'
                                : 'orange'
                            }
                            label={
                              req.status === 'APPROVED'
                                ? '승인'
                                : req.status === 'REJECTED'
                                ? '반려'
                                : req.status === 'CANCELED'
                                ? '취소'
                                : '대기'
                            }
                          />
                        }
                        isSelected={selectedReq?.request_id === req.request_id}
                        onClick={() => {
                          setSelectedId(req.request_id);
                          setSectionFilter('ALL');
                          setDecisionComment('');
                        }}
                      />
                    ))}
                  </List>
                )}
              </ScrollableArea>
            </StackItem>
          </VStack>
        </div>
        <div className="tp-approval-detail">
          <div className="tp-approval-detail-inner">
            {!selectedReq ? (
              <EmptyState
                icon={<FileDiff size={28} />}
                title="결재 항목을 선택하세요"
                description="왼쪽 목록에서 결재 요청을 고르면 변경 내역과 결재선이 여기에 표시됩니다."
              />
            ) : (
              <>
                {/* 상단 요약 + N단 결재선 카드 */}
                <div className="tp-detail-card">
                  <VStack gap={3}>
                    {/* 제목 & 상태 & 보조 액션 */}
                    <HStack hAlign="between" vAlign="center" gap={2}>
                      <VStack gap={1}>
                        <HStack gap={2} vAlign="center" wrap="wrap">
                          <Heading level={4}>{selectedReq.title}</Heading>
                          <Badge
                            variant={
                              selectedReq.status === 'APPROVED'
                                ? 'green'
                                : selectedReq.status === 'REJECTED'
                                ? 'red'
                                : selectedReq.status === 'CANCELED'
                                ? 'neutral'
                                : 'orange'
                            }
                            label={
                              selectedReq.status === 'APPROVED'
                                ? '승인 완료'
                                : selectedReq.status === 'REJECTED'
                                ? '반려'
                                : selectedReq.status === 'CANCELED'
                                ? '취소됨'
                                : `${selectedReq.current_step}/${selectedReq.total_steps}차 결재중`
                            }
                          />
                        </HStack>

                        <HStack gap={3} vAlign="center" wrap="wrap">
                          <HStack gap={1} vAlign="center">
                            <User size={13} />
                            <Text type="supporting" color="secondary">
                              {selectedReq.requester}
                            </Text>
                          </HStack>
                          <HStack gap={1} vAlign="center">
                            <Clock size={13} />
                            <Text type="supporting" color="secondary">
                              {shortDate(selectedReq.created_at)}
                            </Text>
                          </HStack>
                          {selectedReq.reason && (
                            <Text type="supporting" color="secondary">
                              {selectedReq.reason}
                            </Text>
                          )}
                        </HStack>
                      </VStack>

                      <HStack gap={1.5} vAlign="center">
                        {selectedReq.status === 'PENDING' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Ban size={13} />}
                            label="취소"
                            isDisabled={busy}
                            onClick={() => void onCancel(selectedReq.request_id)}
                          />
                        )}
                      </HStack>
                    </HStack>

                    <Divider />

                    {/* Astryx 네이티브 N단 결재선 Stepper */}
                    <VStack paddingBlock={1} gap={2}>
                      <Stepper
                        orientation="horizontal"
                        indicatorPosition="on-track"
                        density="compact"
                        activeStep={activeStepperIndex}
                        label="결재선"
                      >
                        <Step
                          key="requester-step"
                          step={0}
                          label={selectedReq.requester}
                          description="상신"
                          status={
                            selectedReq.status === 'CANCELED'
                              ? 'warning'
                              : 'success'
                          }
                        />
                        {selectedReq.steps.map((st, idx) => (
                          <Step
                            key={st.step_id}
                            step={idx + 1}
                            label={st.approver_name}
                            description={st.role_label}
                            status={
                              st.status === 'APPROVED'
                                ? 'success'
                                : st.status === 'REJECTED'
                                ? 'error'
                                : undefined
                            }
                          />
                        ))}
                      </Stepper>

                      {latestCommentStep && selectedReq.status === 'REJECTED' && (
                        <Banner
                          status="error"
                          collapsible={false}
                          title={`${latestCommentStep.approver_name}: ${latestCommentStep.comment}`}
                        />
                      )}

                      {latestCommentStep && selectedReq.status !== 'REJECTED' && (
                        <HStack gap={1.5} vAlign="center">
                          <MessageSquare size={13} />
                          <Text type="supporting" color="secondary">
                            {latestCommentStep.approver_name}: {latestCommentStep.comment}
                          </Text>
                        </HStack>
                      )}
                    </VStack>

                    {/* 결재 대기 시: 깔끔한 승인/반려 액션 바 */}
                    {selectedReq.status === 'PENDING' && currentPendingStep && (
                      <>
                        <Divider />
                        <HStack gap={2} vAlign="center">
                          <StackItem size="fill">
                            <TextArea
                              label="의견"
                              isLabelHidden
                              placeholder="의견 입력 (반려 시 필수)"
                              value={decisionComment}
                              onChange={setDecisionComment}
                            />
                          </StackItem>
                          <Button
                            size="sm"
                            variant="destructive"
                            icon={<X size={14} />}
                            label="반려"
                            isDisabled={busy || !decisionComment.trim()}
                            onClick={() => void handleAction('REJECTED')}
                          />
                          <Button
                            size="sm"
                            variant="primary"
                            icon={<Check size={14} />}
                            label={`${currentPendingStep.step_order}차 승인`}
                            isDisabled={busy}
                            onClick={() => void handleAction('APPROVED')}
                          />
                        </HStack>
                      </>
                    )}
                  </VStack>
                </div>

                {/* 변경 내역 헤더 + 필터 */}
                <HStack hAlign="between" vAlign="center" gap={2}>
                  <Heading level={5}>변경 내역</Heading>

                  <SegmentedControl
                    label="영역"
                    size="sm"
                    value={sectionFilter}
                    onChange={(v) => setSectionFilter(v as SectionFilter)}
                  >
                    <SegmentedControlItem value="ALL" label="전체" />
                    <SegmentedControlItem value="type" label="Type" />
                    <SegmentedControlItem value="category" label="Category" />
                    <SegmentedControlItem value="algorithm" label="Algorithm" />
                    <SegmentedControlItem value="module" label="Test Plan" />
                  </SegmentedControl>
                </HStack>

                {/* 변경 내역 카드 트리 (기본 접힘 · 펼치면 가로 전/후 비교) */}
                <StackItem size="fill" isScrollable>
                  <DiffTreeList entries={filteredDiffEntries} maxHeight="100%" />
                </StackItem>
              </>
            )}
          </div>
        </div>
    </div>
    </div>
  );
}
