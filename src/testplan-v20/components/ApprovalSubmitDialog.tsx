import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Banner } from '@astryxdesign/core/Banner';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Divider } from '@astryxdesign/core/Divider';
import { Plus, Trash2, Send, Lock } from 'lucide-react';
import type { ApprovalChangeInput } from '../types';
import {
  toChangeInputs,
  type LocalChangeCandidate,
} from '../changeSetEngine';
import { DiffTreeList } from './DiffTreeList';

export interface ApprovalSubmitDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: LocalChangeCandidate[];
  planErrCount: number;
  onSubmit: (payload: {
    title: string;
    reason: string;
    requester: string;
    steps: Array<{ role_label: string; approver_name: string }>;
    changes: ApprovalChangeInput[];
  }) => Promise<void>;
}

const SECTION_LABEL: Record<string, string> = {
  type: 'Type',
  category: 'Category',
  algorithm: 'Algorithm',
  spec: '스펙',
  dut: 'DUT',
};

export function ApprovalSubmitDialog({
  isOpen,
  onOpenChange,
  candidates,
  planErrCount,
  onSubmit,
}: ApprovalSubmitDialogProps) {
  const [title, setTitle] = useState('');
  const [requester, setRequester] = useState('차보람 선임');
  const [reason, setReason] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [steps, setSteps] = useState<
    Array<{ role_label: string; approver_name: string }>
  >([
    { role_label: '1차 검토', approver_name: '김민수 파트장' },
    { role_label: '2차 승인', approver_name: '박지훈 팀장' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      const unlocked = candidates.filter((c) => !c.lock);
      setSelectedIds(new Set(unlocked.map((c) => c.id)));
      const firstKey = unlocked[0]?.entity_key ?? '';
      setTitle(
        unlocked.length === 1
          ? `${firstKey} 변경 결재 요청`
          : unlocked.length > 1
          ? `${firstKey} 외 ${unlocked.length - 1}건 변경 결재 요청`
          : '변경 결재 요청'
      );
      setReason('');
      setErrMsg('');
    }
  }, [candidates, isOpen]);

  const selectedCandidates = useMemo(
    () => candidates.filter((c) => !c.lock && selectedIds.has(c.id)),
    [candidates, selectedIds]
  );

  const selectedDiffEntries = useMemo(
    () => selectedCandidates.flatMap((c) => c.entries),
    [selectedCandidates]
  );

  const canSubmit =
    !submitting &&
    planErrCount === 0 &&
    selectedCandidates.length > 0 &&
    title.trim().length > 0 &&
    steps.length > 0 &&
    steps.every((s) => s.approver_name.trim().length > 0);

  const toggleCandidate = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setErrMsg('');
    try {
      await onSubmit({
        title: title.trim(),
        reason: reason.trim(),
        requester: requester.trim() || '작성자',
        steps,
        changes: toChangeInputs(selectedCandidates),
      });
      onOpenChange(false);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width={880}
      purpose="info"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader title="결재 상신" onOpenChange={onOpenChange} />
        }
        content={
          <LayoutContent>
            <VStack gap={3}>
              {planErrCount > 0 && (
                <Banner
                  status="error"
                  collapsible={false}
                  title={`테스트플랜 오류 ${planErrCount}건 해결 후 상신 가능`}
                />
              )}

              {candidates.length === 0 && (
                <Banner
                  status="info"
                  collapsible={false}
                  title="변경된 항목이 없습니다"
                />
              )}

              {errMsg && (
                <Banner status="error" collapsible={false} title={errMsg} />
              )}

              {/* 기본 정보 */}
              <HStack gap={2} vAlign="end">
                <StackItem size="fill">
                  <TextInput
                    label="제목"
                    size="sm"
                    value={title}
                    onChange={setTitle}
                  />
                </StackItem>
                <TextInput
                  label="작성자"
                  size="sm"
                  width={160}
                  value={requester}
                  onChange={setRequester}
                />
              </HStack>

              <TextArea
                label="사유"
                rows={2}
                placeholder="변경 사유 입력 (선택)"
                value={reason}
                onChange={setReason}
              />

              <Divider />

              {/* N단계 결재선 구성 */}
              <VStack gap={1.5}>
                <HStack hAlign="between" vAlign="center">
                  <Text type="supporting" weight="semibold">
                    결재선 ({steps.length}단)
                  </Text>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Plus size={13} />}
                    label="단계 추가"
                    onClick={() =>
                      setSteps((prev) => [
                        ...prev,
                        {
                          role_label: `${prev.length + 1}차 승인`,
                          approver_name: '',
                        },
                      ])
                    }
                  />
                </HStack>

                <VStack gap={1.5}>
                  {steps.map((st, idx) => (
                    <HStack key={idx} gap={1.5} vAlign="center">
                      <Badge variant="neutral" label={`${idx + 1}단계`} />
                      <TextInput
                        label={`${idx + 1}단계 역할`}
                        isLabelHidden
                        size="sm"
                        width={160}
                        placeholder="예: 1차 검토"
                        value={st.role_label}
                        onChange={(v) =>
                          setSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, role_label: v } : s
                            )
                          )
                        }
                      />
                      <StackItem size="fill">
                        <TextInput
                          label={`${idx + 1}단계 승인자`}
                          isLabelHidden
                          size="sm"
                          placeholder="승인자 이름"
                          value={st.approver_name}
                          onChange={(v) =>
                            setSteps((prev) =>
                              prev.map((s, i) =>
                                i === idx ? { ...s, approver_name: v } : s
                              )
                            )
                          }
                        />
                      </StackItem>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 size={13} />}
                        label="단계 삭제"
                        isIconOnly
                        isDisabled={steps.length <= 1}
                        onClick={() =>
                          setSteps((prev) => prev.filter((_, i) => i !== idx))
                        }
                      />
                    </HStack>
                  ))}
                </VStack>
              </VStack>

              <Divider />

              {/* 상신 대상 요소 선택 (동시성 락 인터락 반영) */}
              {candidates.length > 0 && (
                <VStack gap={1.5}>
                  <HStack hAlign="between" vAlign="center">
                    <Text type="supporting" weight="semibold">
                      상신 대상 ({selectedCandidates.length}/{candidates.length})
                    </Text>
                  </HStack>
                  <VStack gap={1}>
                    {candidates.map((c) => (
                      <HStack key={c.id} hAlign="between" vAlign="center" gap={2}>
                        <HStack gap={1.5} vAlign="center">
                          <CheckboxInput
                            label={`${SECTION_LABEL[c.entity_type] ?? c.entity_type} · ${c.entity_key}`}
                            value={!c.lock && selectedIds.has(c.id)}
                            isDisabled={Boolean(c.lock)}
                            onChange={(checked) => toggleCandidate(c.id, checked)}
                          />
                          <Badge
                            variant={
                              c.op === 'ADD'
                                ? 'green'
                                : c.op === 'DELETE'
                                ? 'red'
                                : 'blue'
                            }
                            label={
                              c.op === 'ADD'
                                ? '신규'
                                : c.op === 'DELETE'
                                ? '삭제'
                                : `v${c.base_rev}→v${c.base_rev + 1}`
                            }
                          />
                        </HStack>
                        {c.lock && (
                          <Badge
                            variant="orange"
                            icon={<Lock size={11} />}
                            label={`결재중 (#${c.lock.request_id} · ${c.lock.locked_by})`}
                          />
                        )}
                      </HStack>
                    ))}
                  </VStack>
                </VStack>
              )}

              {/* 선택된 요소의 변경 내역 카드 트리 */}
              {selectedDiffEntries.length > 0 && (
                <VStack gap={1.5}>
                  <HStack hAlign="between" vAlign="center">
                    <Text type="supporting" weight="semibold">
                      변경 내역
                    </Text>
                    <Text type="supporting" color="secondary">
                      {selectedDiffEntries.length}건
                    </Text>
                  </HStack>
                  <DiffTreeList entries={selectedDiffEntries} maxHeight={240} />
                </VStack>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end" vAlign="center" gap={1.5}>
              <Button
                size="sm"
                variant="secondary"
                label="취소"
                onClick={() => onOpenChange(false)}
              />
              <Button
                size="sm"
                variant="primary"
                icon={<Send size={13} />}
                label={
                  submitting
                    ? '상신 중...'
                    : `${steps.length}단 결재 상신 (${selectedCandidates.length}건)`
                }
                isDisabled={!canSubmit}
                onClick={() => void handleConfirm()}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
