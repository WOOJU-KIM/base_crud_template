import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Banner } from '@astryxdesign/core/Banner';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Divider } from '@astryxdesign/core/Divider';
import { Trash2, Send, Lock, UserPlus, Search } from 'lucide-react';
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

interface DirectoryPerson {
  empId: string;
  name: string;
  title: string;
  dept: string;
}

interface DraftApprovalStep {
  empId: string;
  role_label: '결재' | '합의';
  approver_name: string;
  dept: string;
}

const DIRECTORY_PEOPLE: DirectoryPerson[] = [
  { empId: 'E20101', name: '홍길동', title: '선임', dept: '소자평가팀' },
  { empId: 'E20102', name: '홍길동', title: '책임', dept: '공정기술팀' },
  { empId: 'E20103', name: '홍길동', title: '파트장', dept: '품질보증팀' },
  { empId: 'E20201', name: '김민수', title: '파트장', dept: '소자평가팀' },
  { empId: 'E20202', name: '김민수', title: '선임', dept: '테스트엔지니어링팀' },
  { empId: 'E20301', name: '박지훈', title: '팀장', dept: '소자평가팀' },
  { empId: 'E20401', name: '이서연', title: '책임', dept: '공정기술팀' },
  { empId: 'E20501', name: '정현우', title: '선임', dept: '소자평가팀' },
  { empId: 'E20601', name: '최영진', title: 'QA리드', dept: '품질보증팀' },
  { empId: 'E20701', name: '강도현', title: '책임', dept: '테스트엔지니어링팀' },
  { empId: 'E20801', name: '윤지혜', title: '파트장', dept: '신뢰성검증팀' },
];

const APPROVAL_TYPE_OPTIONS = [
  { value: '결재', label: '결재' },
  { value: '합의', label: '합의' },
];

const SECTION_LABEL: Record<string, string> = {
  type: 'Type',
  category: 'Category',
  algorithm: 'Algorithm',
  spec: '스펙',
  module: 'Test Plan',
  dut: 'Test Plan',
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
  const [personQuery, setPersonQuery] = useState('');
  const [steps, setSteps] = useState<DraftApprovalStep[]>([]);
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
      setPersonQuery('');
      setSteps([]);
      setErrMsg('');
    }
  }, [candidates, isOpen]);

  // 검색 결과 상한 없음 — 20명을 넘어도 전체 인원이 다 나온다.
  const searchResults = useMemo(() => {
    const q = personQuery.trim().toLowerCase();
    if (!q) return [];
    return DIRECTORY_PEOPLE.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.dept.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.empId.toLowerCase().includes(q)
    );
  }, [personQuery]);

  const addedEmpIds = useMemo(
    () => new Set(steps.map((s) => s.empId)),
    [steps]
  );

  const handleAddPerson = (person: DirectoryPerson) => {
    if (addedEmpIds.has(person.empId)) return;
    setSteps((prev) => [
      ...prev,
      {
        empId: person.empId,
        role_label: '결재',
        approver_name: `${person.name} ${person.title}`,
        dept: person.dept,
      },
    ]);
    setPersonQuery('');
  };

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

  // 일괄선택은 결재중(락) 항목을 제외하고 선택 가능한 항목만 고른다.
  const unlockedCandidates = useMemo(
    () => candidates.filter((c) => !c.lock),
    [candidates]
  );
  const selectAllCandidates = () => {
    setSelectedIds(new Set(unlockedCandidates.map((c) => c.id)));
  };
  const deselectAllCandidates = () => {
    setSelectedIds(new Set());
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
        steps: steps.map((s) => ({
          role_label: s.role_label,
          approver_name: s.approver_name,
        })),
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

              {/* 인명 검색 + N단 결재선 */}
              <VStack gap={2}>
                <HStack hAlign="between" vAlign="center">
                  <Text type="supporting" weight="semibold">
                    결재선 ({steps.length}명)
                  </Text>
                </HStack>

                {/* 인명 검색 입력창 */}
                <HStack gap={1.5} vAlign="center">
                  <Search size={14} />
                  <StackItem size="fill">
                    <TextInput
                      label="인명 검색"
                      isLabelHidden
                      size="sm"
                      placeholder="이름 또는 부서 검색 (예: 홍길동)"
                      value={personQuery}
                      onChange={setPersonQuery}
                    />
                  </StackItem>
                  {personQuery.trim() && (
                    <Button
                      size="sm"
                      variant="ghost"
                      label="초기화"
                      onClick={() => setPersonQuery('')}
                    />
                  )}
                </HStack>

                {/* 검색 결과 리스트 (동명이인 N명 중 선택 시 아래 결재선에 추가) */}
                {personQuery.trim() !== '' && (
                  <Card variant="muted" padding={1.5}>
                    {searchResults.length === 0 ? (
                      <VStack padding={2}>
                        <Text type="supporting" color="secondary">
                          &apos;{personQuery.trim()}&apos; 검색 결과가 없습니다.
                        </Text>
                      </VStack>
                    ) : (
                      <VStack gap={1}>
                        <Text type="supporting" color="secondary">
                          검색 결과 {searchResults.length}명 (클릭하여 결재선에 추가)
                        </Text>
                        <ScrollableArea
                          label="인명 검색 결과"
                          axis="block"
                          height={260}
                        >
                          <List density="compact">
                            {searchResults.map((p) => {
                              const alreadyAdded = addedEmpIds.has(p.empId);
                              return (
                                <ListItem
                                  key={p.empId}
                                  label={`${p.name} ${p.title}`}
                                  description={`${p.dept} · ${p.empId}`}
                                  isDisabled={alreadyAdded}
                                  endContent={
                                    alreadyAdded ? (
                                      <Badge variant="neutral" label="추가됨" />
                                    ) : (
                                      <Badge
                                        variant="blue"
                                        icon={<UserPlus size={11} />}
                                        label="추가"
                                      />
                                    )
                                  }
                                  onClick={() => handleAddPerson(p)}
                                />
                              );
                            })}
                          </List>
                        </ScrollableArea>
                      </VStack>
                    )}
                  </Card>
                )}

                {/* 선택된 결재선 목록 (결재 / 합의 Selector) */}
                {steps.length === 0 ? (
                  <Text type="supporting" color="secondary">
                    위 인명 검색에서 결재자 또는 합의자를 추가하세요.
                  </Text>
                ) : (
                  <VStack gap={1.5}>
                    {steps.map((st, idx) => (
                      <HStack key={st.empId} gap={2} vAlign="center">
                        <Badge variant="neutral" label={`${idx + 1}`} />
                        <Selector
                          label={`${idx + 1}단계 결재 유형`}
                          isLabelHidden
                          size="sm"
                          width={108}
                          value={st.role_label}
                          options={APPROVAL_TYPE_OPTIONS}
                          onChange={(val) =>
                            setSteps((prev) =>
                              prev.map((s, i) =>
                                i === idx
                                  ? {
                                      ...s,
                                      role_label:
                                        val === '합의' ? '합의' : '결재',
                                    }
                                  : s
                              )
                            )
                          }
                        />
                        <StackItem size="fill">
                          <HStack gap={1.5} vAlign="center">
                            <Text type="supporting" weight="semibold">
                              {st.approver_name}
                            </Text>
                            <Text type="supporting" color="secondary">
                              {st.dept}
                            </Text>
                          </HStack>
                        </StackItem>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 size={13} />}
                          label="결재선에서 제거"
                          isIconOnly
                          onClick={() =>
                            setSteps((prev) => prev.filter((_, i) => i !== idx))
                          }
                        />
                      </HStack>
                    ))}
                  </VStack>
                )}
              </VStack>

              <Divider />

              {/* 상신 대상 요소 선택 (동시성 락 인터락 반영) */}
              {candidates.length > 0 && (
                <VStack gap={1.5}>
                  <HStack hAlign="between" vAlign="center">
                    <Text type="supporting" weight="semibold">
                      상신 대상 ({selectedCandidates.length}/{candidates.length})
                    </Text>
                    <HStack gap={1} vAlign="center">
                      <Button
                        size="sm"
                        variant="ghost"
                        label="일괄선택"
                        isDisabled={
                          unlockedCandidates.length === 0 ||
                          selectedCandidates.length ===
                            unlockedCandidates.length
                        }
                        onClick={selectAllCandidates}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        label="일괄해제"
                        isDisabled={selectedCandidates.length === 0}
                        onClick={deselectAllCandidates}
                      />
                    </HStack>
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
                    : `결재 상신 (${selectedCandidates.length}건)`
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
