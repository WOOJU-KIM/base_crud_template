import { useMemo, useState } from 'react';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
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
import { Selector } from '@astryxdesign/core/Selector';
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
import { Rows2, Search, Plus, Trash2 } from 'lucide-react';
import {
  MAP_PARENTS,
  INITIAL_TEXT_CHILDREN,
  nowStamp,
  type MapParent,
  type TextChildItem,
} from './sharedData';

type ParentRow = MapParent & Record<string, unknown>;

/**
 * [09. 상하 분할 (ERP/MES 정석): 상단 Parent 조회표 + 하단 Child 입력·다열 카드]
 * - 상단 55%: 가로 100% 풀 테이블로 Parent 조회 리스트 표시.
 * - 하단 45%: 선택한 Parent의 Child 텍스트 입력 바 + 4열 반응형 Child 카드 그리드로 빈 여백 없이 채움.
 */
export function TopBottomSplitMappingPage() {
  const toast = useToast();
  const [children, setChildren] = useState<TextChildItem[]>(
    INITIAL_TEXT_CHILDREN
  );
  const [searchDraft, setSearchDraft] = useState('');
  const [familyFilter, setFamilyFilter] = useState('ALL');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [appliedFamily, setAppliedFamily] = useState('ALL');

  const [selectedParentId, setSelectedParentId] = useState<string>('p-1');
  const [newText, setNewText] = useState('');
  const [newNote, setNewNote] = useState('');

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

  const handleAdd = () => {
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

  const handleDelete = (id: string) => {
    setChildren((prev) => prev.filter((c) => c.id !== id));
  };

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
            <Text type="supporting" weight="semibold">
              {item.code}
            </Text>
          </HStack>
        ),
      },
      {
        key: 'name',
        header: '제품명',
        width: proportional(1, { minWidth: 180 }),
        renderCell: (item) => <Text type="supporting">{item.name}</Text>,
      },
      {
        key: 'deviceFamily',
        header: '디바이스군',
        width: pixel(120),
        renderCell: (item) => (
          <Badge variant="neutral" label={item.deviceFamily} />
        ),
      },
      {
        key: 'processStep',
        header: '공정 스텝',
        width: pixel(110),
        renderCell: (item) => <Badge variant="teal" label={item.processStep} />,
      },
      {
        key: 'owner',
        header: '담당자',
        width: pixel(90),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.owner}
          </Text>
        ),
      },
      {
        key: 'updatedAt',
        header: '수정일시',
        width: pixel(135),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.updatedAt}
          </Text>
        ),
      },
      {
        key: 'childCount',
        header: 'Child 수',
        width: pixel(86),
        align: 'center',
        renderCell: (item) => {
          const cnt = children.filter((c) => c.parentId === item.id).length;
          return (
            <Badge
              variant={cnt > 0 ? 'green' : 'orange'}
              label={`${cnt}건`}
            />
          );
        },
      },
      {
        key: 'select',
        header: '선택',
        width: pixel(86),
        align: 'end',
        renderCell: (item) => (
          <Button
            size="sm"
            variant={selectedParent.id === item.id ? 'primary' : 'secondary'}
            label={selectedParent.id === item.id ? '선택됨' : '선택'}
            onClick={() => setSelectedParentId(item.id)}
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
              <Rows2 size={18} />
              <Heading level={4}>09. 상단 Parent 조회표 + 하단 Child 입력 (상하 분할)</Heading>
              <Badge variant="teal" label="ERP / MES 정석" />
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
          <VStack height="100%" minHeight={0}>
            {/* 상단 영역: 100% 풀 폭 Parent 조회 테이블 */}
            <StackItem size="fill" isScrollable>
              <ScrollableArea label="상단 Parent 조회 테이블" axis="block">
                <Table
                  idKey="id"
                  data={queriedParents}
                  columns={parentColumns}
                  density="compact"
                  dividers="rows"
                />
              </ScrollableArea>
            </StackItem>

            <Divider />

            {/* 하단 영역: 선택된 Parent의 Child 입력 바 + 4열 카드 그리드 */}
            <StackItem size="fill" isScrollable>
              <VStack gap={3} padding={3} height="100%" minHeight={0}>
                <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
                  <HStack gap={2} vAlign="center">
                    <Heading level={5}>
                      {selectedParent.code} · {selectedParent.name}
                    </Heading>
                    <Badge variant="teal" label={selectedParent.deviceFamily} />
                    <Badge
                      variant="green"
                      label={`Child ${parentChildren.length}건`}
                    />
                  </HStack>

                  {/* 우측 인라인 입력 바 */}
                  <HStack gap={2} vAlign="center">
                    <TextInput
                      label="Child 텍스트"
                      isLabelHidden
                      size="sm"
                      width={240}
                      placeholder="새 Child 텍스트 입력 (Enter)"
                      value={newText}
                      onChange={setNewText}
                      onEnter={handleAdd}
                      hasClear
                    />
                    <TextInput
                      label="메모"
                      isLabelHidden
                      size="sm"
                      width={180}
                      placeholder="메모 (선택)"
                      value={newNote}
                      onChange={setNewNote}
                      onEnter={handleAdd}
                      hasClear
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Plus size={14} />}
                      label="Child 추가"
                      onClick={handleAdd}
                    />
                  </HStack>
                </HStack>

                <StackItem size="fill" isScrollable>
                  <ScrollableArea label="하단 Child 다열 카드 영역" axis="block">
                    {parentChildren.length > 0 ? (
                      <Grid columns={{ minWidth: 260, max: 4 }} gap={2}>
                        {parentChildren.map((item) => (
                          <Card key={item.id} padding={2} variant="muted">
                            <HStack hAlign="between" vAlign="start" gap={2}>
                              <VStack gap={0.5}>
                                <Text type="code">{item.text}</Text>
                                <Text type="supporting" color="secondary">
                                  {item.note || '메모 없음'} ·{' '}
                                  {item.createdAt.slice(5)}
                                </Text>
                              </VStack>
                              <IconButton
                                size="sm"
                                variant="ghost"
                                label="삭제"
                                icon={<Trash2 size={13} />}
                                onClick={() => handleDelete(item.id)}
                              />
                            </HStack>
                          </Card>
                        ))}
                      </Grid>
                    ) : (
                      <EmptyState
                        title="등록된 Child가 없습니다"
                        description="우측 상단 입력창에서 텍스트를 치고 Enter를 눌러 추가하세요."
                      />
                    )}
                  </ScrollableArea>
                </StackItem>
              </VStack>
            </StackItem>
          </VStack>
        </LayoutContent>
      }
    />
  );
}
