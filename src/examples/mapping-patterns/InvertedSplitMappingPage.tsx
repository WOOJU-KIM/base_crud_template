import { useMemo, useState } from 'react';
import {
  Layout,
  LayoutHeader,
  LayoutPanel,
  LayoutContent,
} from '@astryxdesign/core/Layout';
import { useResizable, ResizeHandle } from '@astryxdesign/core/Resizable';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Grid } from '@astryxdesign/core/Grid';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Divider } from '@astryxdesign/core/Divider';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Columns2,
  Search,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  ClipboardPaste,
  FileText,
} from 'lucide-react';
import {
  MAP_PARENTS,
  INITIAL_TEXT_CHILDREN,
  nowStamp,
  type MapParent,
  type TextChildItem,
} from './sharedData';

type ParentRow = MapParent & Record<string, unknown>;

/**
 * [08. 확정형: 좌65 Parent 스프레드 요약표 : 우35 Child 등록 패널]
 * - 좌측 65%: 조회 조건 바 + 스프레드시트 밀도(grid/striped)의 Parent 요약표 (행 클릭으로 즉시 선택)
 * - 우측 35%: 선택한 Parent의 핵심 속성 요약(2열 스프레드) + Child 단건(Enter)/여러 줄 복붙 등록 + 인라인 수정/삭제
 */
export function InvertedSplitMappingPage() {
  const toast = useToast();
  const [children, setChildren] = useState<TextChildItem[]>(
    INITIAL_TEXT_CHILDREN
  );

  // Parent query filters
  const [searchDraft, setSearchDraft] = useState('');
  const [familyFilter, setFamilyFilter] = useState('ALL');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [appliedFamily, setAppliedFamily] = useState('ALL');

  const [selectedParentId, setSelectedParentId] = useState<string>('p-1');
  const [inputMode, setInputMode] = useState<'single' | 'bulk'>('single');
  const [newText, setNewText] = useState('');
  const [newNote, setNewNote] = useState('');
  const [bulkText, setBulkText] = useState('');

  // Inline edit state for registered Child
  const [editingChildId, setEditingChildId] = useState<string | null>(null);
  const [editingDraftText, setEditingDraftText] = useState('');

  const rightPanel = useResizable({
    axis: 'horizontal',
    defaultSize: 470,
    minSize: 390,
    maxSize: 620,
  });

  const handleQuery = () => {
    setAppliedQuery(searchDraft);
    setAppliedFamily(familyFilter);
    toast({ body: 'Parent 목록을 조회했습니다.' });
  };

  const queriedParents: ParentRow[] = useMemo(() => {
    const q = appliedQuery.trim().toLowerCase();
    return MAP_PARENTS.filter((p) => {
      if (appliedFamily !== 'ALL' && p.deviceFamily !== appliedFamily) {
        return false;
      }
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.owner.toLowerCase().includes(q)
      );
    }).map((p) => ({ ...p }));
  }, [appliedQuery, appliedFamily]);

  const selectedParent =
    MAP_PARENTS.find((p) => p.id === selectedParentId) ?? MAP_PARENTS[0];

  const parentChildren = useMemo(
    () => children.filter((c) => c.parentId === selectedParent.id),
    [children, selectedParent.id]
  );

  const summaryStats = useMemo(() => {
    const mappedParents = queriedParents.filter((p) =>
      children.some((c) => c.parentId === p.id)
    ).length;
    return {
      totalParents: queriedParents.length,
      mappedParents,
      unmappedParents: queriedParents.length - mappedParents,
      totalChildren: children.length,
    };
  }, [queriedParents, children]);

  const handleAddSingle = () => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    if (
      parentChildren.some((c) => c.text.toLowerCase() === trimmed.toLowerCase())
    ) {
      toast({ body: `'${trimmed}'은(는) 이미 등록되어 있습니다.` });
      return;
    }
    setChildren((prev) => [
      {
        id: `tc-${Date.now()}`,
        parentId: selectedParent.id,
        text: trimmed,
        note: newNote.trim() || undefined,
        createdAt: nowStamp(),
      },
      ...prev,
    ]);
    setNewText('');
    setNewNote('');
  };

  const handleAddBulk = () => {
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const existing = new Set(parentChildren.map((c) => c.text.toLowerCase()));
    const added: TextChildItem[] = [];
    const seen = new Set<string>();
    const ts = nowStamp();

    for (const line of lines) {
      const [first, ...rest] = line.split(/\t|,/);
      const t = (first ?? '').trim();
      if (!t || existing.has(t.toLowerCase()) || seen.has(t.toLowerCase())) {
        continue;
      }
      seen.add(t.toLowerCase());
      added.push({
        id: `tc-${Date.now()}-${added.length}`,
        parentId: selectedParent.id,
        text: t,
        note: rest.join(',').trim() || undefined,
        createdAt: ts,
      });
    }
    if (added.length > 0) {
      setChildren((prev) => [...added, ...prev]);
      setBulkText('');
      toast({ body: `${added.length}건 일괄 등록 완료` });
    }
  };

  const handleSaveEdit = () => {
    if (!editingChildId) return;
    const trimmed = editingDraftText.trim();
    if (!trimmed) return;
    setChildren((prev) =>
      prev.map((c) => (c.id === editingChildId ? { ...c, text: trimmed } : c))
    );
    setEditingChildId(null);
    toast({ body: 'Child 텍스트가 수정되었습니다.' });
  };

  const handleDelete = (id: string) => {
    setChildren((prev) => prev.filter((c) => c.id !== id));
  };

  // Row click plugin so clicking anywhere on a Parent row selects it immediately
  const rowSelectPlugin = useMemo(
    () => ({
      rowModel: 'flat' as const,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      transformBodyRow: (props: any, item: ParentRow) => ({
        ...props,
        htmlProps: {
          ...props.htmlProps,
          onClick: (e: React.MouseEvent<HTMLTableRowElement>) => {
            props.htmlProps?.onClick?.(e);
            setSelectedParentId(item.id);
            setEditingChildId(null);
          },
        },
      }),
    }),
    []
  );

  const parentColumns: TableColumn<ParentRow>[] = useMemo(
    () => [
      {
        key: 'code',
        header: 'Parent 코드',
        width: pixel(150),
        renderCell: (item) => (
          <HStack gap={1.5} vAlign="center">
            <StatusDot
              variant={
                children.some((c) => c.parentId === item.id)
                  ? 'success'
                  : 'warning'
              }
              label="상태"
            />
            <Text
              type="supporting"
              weight={selectedParent.id === item.id ? 'semibold' : undefined}
            >
              {item.code}
            </Text>
          </HStack>
        ),
      },
      {
        key: 'name',
        header: '제품명',
        width: pixel(156),
        renderCell: (item) => <Text type="supporting">{item.name}</Text>,
      },
      {
        key: 'deviceFamily',
        header: '디바이스군',
        width: pixel(104),
        renderCell: (item) => (
          <Badge variant="neutral" label={item.deviceFamily} />
        ),
      },
      {
        key: 'processStep',
        header: '공정',
        width: pixel(94),
        renderCell: (item) => <Badge variant="teal" label={item.processStep} />,
      },
      {
        key: 'childSummary',
        header: '등록 Child 요약',
        width: proportional(1, { minWidth: 160 }),
        renderCell: (item) => {
          const list = children.filter((c) => c.parentId === item.id);
          if (list.length === 0) {
            return (
              <Text type="supporting" color="secondary">
                -
              </Text>
            );
          }
          return (
            <Text type="code">
              {list
                .slice(0, 2)
                .map((c) => c.text)
                .join(', ')}
              {list.length > 2 ? ` 외 ${list.length - 2}` : ''}
            </Text>
          );
        },
      },
      {
        key: 'childCount',
        header: '건수',
        width: pixel(64),
        align: 'center',
        renderCell: (item) => {
          const cnt = children.filter((c) => c.parentId === item.id).length;
          return (
            <Badge
              variant={cnt > 0 ? 'green' : 'orange'}
              label={`${cnt}`}
            />
          );
        },
      },
      {
        key: 'select',
        header: '상태',
        width: pixel(76),
        align: 'end',
        renderCell: (item) =>
          selectedParent.id === item.id ? (
            <Badge variant="blue" label="선택됨" />
          ) : (
            <Button
              size="sm"
              variant="ghost"
              label="선택"
              onClick={() => {
                setSelectedParentId(item.id);
                setEditingChildId(null);
              }}
            />
          ),
      },
    ],
    [children, selectedParent.id]
  );

  return (
    <Layout
      defaultHasDividers
      header={
        <LayoutHeader padding={3}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            <HStack gap={2} vAlign="center">
              <Columns2 size={18} />
              <Heading level={4}>08. Parent 스프레드 요약 + 우측 Child 등록</Heading>
              <Badge
                variant="neutral"
                label={`조회 ${summaryStats.totalParents} · 완료 ${summaryStats.mappedParents} · 미등록 ${summaryStats.unmappedParents}`}
              />
            </HStack>

            <HStack gap={2} vAlign="center">
              <Selector
                label="디바이스군"
                isLabelHidden
                size="sm"
                width={136}
                value={familyFilter}
                onChange={setFamilyFilter}
                options={[
                  { value: 'ALL', label: '전체 디바이스' },
                  { value: 'Logic 3nm', label: 'Logic 3nm' },
                  { value: 'DRAM HBM4', label: 'DRAM HBM4' },
                  { value: 'Logic 2nm', label: 'Logic 2nm' },
                  { value: 'CIS Sensor', label: 'CIS Sensor' },
                  { value: 'Analog', label: 'Analog' },
                ]}
              />
              <TextInput
                label="Parent 검색"
                isLabelHidden
                size="sm"
                width={210}
                placeholder="Parent 코드·제품명·담당자"
                value={searchDraft}
                onChange={setSearchDraft}
                onEnter={handleQuery}
                hasClear
              />
              <Button
                size="sm"
                variant="primary"
                icon={<Search size={14} />}
                label="조회"
                onClick={handleQuery}
              />
            </HStack>
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={0}>
          <Layout
            defaultHasDividers
            content={
              /* 좌측 65%: 스프레드시트 밀도의 Parent 요약표 (행 클릭으로 즉시 선택) */
              <LayoutContent padding={0}>
                <Table
                  idKey="id"
                  data={queriedParents}
                  columns={parentColumns}
                  density="compact"
                  dividers="grid"
                  isStriped
                  plugins={{ rowSelect: rowSelectPlugin }}
                />
              </LayoutContent>
            }
            end={
              <>
                <ResizeHandle
                  resizable={rightPanel}
                  direction="horizontal"
                  hasDivider
                  label="우측 Child 등록 패널 너비 조절"
                />
                <LayoutPanel
                  resizable={rightPanel}
                  isScrollable={false}
                  padding={3}
                  label="선택 Parent 요약 및 Child 등록 패널"
                >
                  <VStack gap={3} height="100%" minHeight={0}>
                    {/* 선택된 Parent 스프레드 요약 박스 */}
                    <Card padding={3} variant="muted">
                      <VStack gap={2}>
                        <HStack hAlign="between" vAlign="center">
                          <Heading level={5}>{selectedParent.code}</Heading>
                          <Badge
                            variant="green"
                            label={`등록 Child ${parentChildren.length}건`}
                          />
                        </HStack>
                        <Divider />
                        <Grid columns={{ minWidth: 160, max: 2 }} gap={1.5}>
                          <VStack gap={0.5}>
                            <Text type="supporting" color="secondary">
                              제품명
                            </Text>
                            <Text type="supporting" weight="semibold">
                              {selectedParent.name}
                            </Text>
                          </VStack>
                          <VStack gap={0.5}>
                            <Text type="supporting" color="secondary">
                              디바이스 / 공정
                            </Text>
                            <Text type="supporting" weight="semibold">
                              {selectedParent.deviceFamily} ·{' '}
                              {selectedParent.processStep}
                            </Text>
                          </VStack>
                          <VStack gap={0.5}>
                            <Text type="supporting" color="secondary">
                              담당자
                            </Text>
                            <Text type="supporting" weight="semibold">
                              {selectedParent.owner}
                            </Text>
                          </VStack>
                          <VStack gap={0.5}>
                            <Text type="supporting" color="secondary">
                              최근 수정
                            </Text>
                            <Text type="supporting" color="secondary">
                              {selectedParent.updatedAt}
                            </Text>
                          </VStack>
                        </Grid>
                      </VStack>
                    </Card>

                    {/* 단건 Enter / 여러 줄 복붙 전환 */}
                    <SegmentedControl
                      label="입력 모드"
                      size="sm"
                      value={inputMode}
                      onChange={(v) => setInputMode(v as 'single' | 'bulk')}
                    >
                      <SegmentedControlItem
                        value="single"
                        label="한 줄씩 입력 (Enter)"
                        icon={<FileText size={13} />}
                      />
                      <SegmentedControlItem
                        value="bulk"
                        label="여러 줄 복붙"
                        icon={<ClipboardPaste size={13} />}
                      />
                    </SegmentedControl>

                    {inputMode === 'single' ? (
                      <VStack gap={1.5}>
                        <HStack gap={1.5} vAlign="end">
                          <StackItem size="fill">
                            <TextInput
                              label="Child 텍스트"
                              size="sm"
                              placeholder="예: VTH_NMOS_CORE (Enter)"
                              value={newText}
                              onChange={setNewText}
                              onEnter={handleAddSingle}
                              hasClear
                            />
                          </StackItem>
                          <Button
                            size="sm"
                            variant="primary"
                            icon={<Plus size={14} />}
                            label="등록"
                            onClick={handleAddSingle}
                          />
                        </HStack>
                        <TextInput
                          label="메모 (선택)"
                          isLabelHidden
                          size="sm"
                          placeholder="메모/설명 입력 (선택)"
                          value={newNote}
                          onChange={setNewNote}
                          onEnter={handleAddSingle}
                        />
                      </VStack>
                    ) : (
                      <VStack gap={1.5}>
                        <TextArea
                          label="줄바꿈으로 여러 건 붙여넣기 (엑셀 2열: 텍스트, 메모)"
                          placeholder={'PARAM_01, 설명\nPARAM_02'}
                          value={bulkText}
                          onChange={setBulkText}
                          rows={3}
                        />
                        <Button
                          size="sm"
                          variant="primary"
                          icon={<Plus size={14} />}
                          label="일괄 등록"
                          onClick={handleAddBulk}
                        />
                      </VStack>
                    )}

                    <Divider />

                    {/* 등록된 Child 리스트 (인라인 수정/삭제 지원) */}
                    <StackItem size="fill" isScrollable>
                      <ScrollableArea label="등록된 Child 목록" axis="block">
                        {parentChildren.length > 0 ? (
                          <VStack gap={1.5}>
                            {parentChildren.map((item) => {
                              const isEditing = editingChildId === item.id;
                              return (
                                <Card key={item.id} padding={2} variant="default">
                                  <HStack
                                    hAlign="between"
                                    vAlign="center"
                                    gap={1.5}
                                  >
                                    {isEditing ? (
                                      <StackItem size="fill">
                                        <TextInput
                                          label="Child 수정"
                                          isLabelHidden
                                          size="sm"
                                          value={editingDraftText}
                                          onChange={setEditingDraftText}
                                          onEnter={handleSaveEdit}
                                        />
                                      </StackItem>
                                    ) : (
                                      <VStack gap={0.5}>
                                        <Text type="code">{item.text}</Text>
                                        {item.note && (
                                          <Text
                                            type="supporting"
                                            color="secondary"
                                          >
                                            {item.note}
                                          </Text>
                                        )}
                                      </VStack>
                                    )}

                                    <HStack gap={0.5} vAlign="center">
                                      {isEditing ? (
                                        <>
                                          <IconButton
                                            size="sm"
                                            variant="primary"
                                            label="저장"
                                            icon={<Check size={13} />}
                                            onClick={handleSaveEdit}
                                          />
                                          <IconButton
                                            size="sm"
                                            variant="ghost"
                                            label="취소"
                                            icon={<X size={13} />}
                                            onClick={() =>
                                              setEditingChildId(null)
                                            }
                                          />
                                        </>
                                      ) : (
                                        <>
                                          <IconButton
                                            size="sm"
                                            variant="ghost"
                                            label="수정"
                                            icon={<Pencil size={13} />}
                                            onClick={() => {
                                              setEditingChildId(item.id);
                                              setEditingDraftText(item.text);
                                            }}
                                          />
                                          <IconButton
                                            size="sm"
                                            variant="ghost"
                                            label="삭제"
                                            icon={<Trash2 size={13} />}
                                            onClick={() =>
                                              handleDelete(item.id)
                                            }
                                          />
                                        </>
                                      )}
                                    </HStack>
                                  </HStack>
                                </Card>
                              );
                            })}
                          </VStack>
                        ) : (
                          <EmptyState
                            title="등록된 Child가 없습니다"
                            description="위 입력창에 텍스트를 치고 Enter를 눌러 추가하세요."
                          />
                        )}
                      </ScrollableArea>
                    </StackItem>
                  </VStack>
                </LayoutPanel>
              </>
            }
          />
        </LayoutContent>
      }
    />
  );
}
