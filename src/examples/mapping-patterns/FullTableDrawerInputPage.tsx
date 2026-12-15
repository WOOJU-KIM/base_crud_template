import { useMemo, useState } from 'react';
import {
  Layout,
  LayoutHeader,
  LayoutContent,
  LayoutFooter,
} from '@astryxdesign/core/Layout';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Token } from '@astryxdesign/core/Token';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Divider } from '@astryxdesign/core/Divider';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { useToast } from '@astryxdesign/core/Toast';
import { PanelRightOpen, Search, Plus, Trash2 } from 'lucide-react';
import {
  MAP_PARENTS,
  INITIAL_TEXT_CHILDREN,
  nowStamp,
  type MapParent,
  type TextChildItem,
} from './sharedData';

type ParentRow = MapParent & Record<string, unknown>;

/**
 * [10. 100% 풀 테이블 + 우측 Drawer 입력 (Edge-to-Edge)]
 * - max-width 제한 없이 가로 100% 풀 테이블로 Parent 조회 리스트와 등록된 Child 칩을 꽉 채워 표시.
 * - 행의 [Child 입력] 클릭 시에만 우측 Drawer(460px)가 열려 단건/여러 줄 텍스트 입력.
 */
export function FullTableDrawerInputPage() {
  const toast = useToast();
  const [children, setChildren] = useState<TextChildItem[]>(
    INITIAL_TEXT_CHILDREN
  );

  const [searchDraft, setSearchDraft] = useState('');
  const [familyFilter, setFamilyFilter] = useState('ALL');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [appliedFamily, setAppliedFamily] = useState('ALL');

  const [drawerParentId, setDrawerParentId] = useState<string | null>(null);
  const [newText, setNewText] = useState('');
  const [bulkText, setBulkText] = useState('');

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

  const drawerParent = drawerParentId
    ? MAP_PARENTS.find((p) => p.id === drawerParentId) ?? null
    : null;

  const drawerChildren = useMemo(
    () =>
      drawerParent
        ? children.filter((c) => c.parentId === drawerParent.id)
        : [],
    [children, drawerParent]
  );

  const handleAddSingle = () => {
    if (!drawerParent) return;
    const trimmed = newText.trim();
    if (!trimmed) return;
    if (
      drawerChildren.some((c) => c.text.toLowerCase() === trimmed.toLowerCase())
    ) {
      toast({ body: `'${trimmed}'은(는) 이미 등록되어 있습니다.` });
      return;
    }
    setChildren((prev) => [
      {
        id: `tc-${Date.now()}`,
        parentId: drawerParent.id,
        text: trimmed,
        createdAt: nowStamp(),
      },
      ...prev,
    ]);
    setNewText('');
  };

  const handleAddBulk = () => {
    if (!drawerParent) return;
    const lines = bulkText
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    const existing = new Set(drawerChildren.map((c) => c.text.toLowerCase()));
    const added: TextChildItem[] = [];
    const seen = new Set<string>();
    const ts = nowStamp();
    for (const t of lines) {
      if (existing.has(t.toLowerCase()) || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      added.push({
        id: `tc-${Date.now()}-${added.length}`,
        parentId: drawerParent.id,
        text: t,
        createdAt: ts,
      });
    }
    if (added.length > 0) {
      setChildren((prev) => [...added, ...prev]);
      setBulkText('');
      toast({ body: `${added.length}건 추가 완료` });
    }
  };

  const handleDelete = (id: string) => {
    setChildren((prev) => prev.filter((c) => c.id !== id));
  };

  const columns: TableColumn<ParentRow>[] = useMemo(
    () => [
      {
        key: 'code',
        header: 'Parent 코드',
        width: pixel(160),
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
        width: pixel(180),
        renderCell: (item) => <Text type="supporting">{item.name}</Text>,
      },
      {
        key: 'deviceFamily',
        header: '디바이스 / 공정',
        width: pixel(180),
        renderCell: (item) => (
          <HStack gap={1} vAlign="center">
            <Badge variant="neutral" label={item.deviceFamily} />
            <Badge variant="teal" label={item.processStep} />
          </HStack>
        ),
      },
      {
        key: 'childrenPreview',
        header: '등록된 Child 텍스트',
        width: proportional(1, { minWidth: 260 }),
        renderCell: (item) => {
          const list = children.filter((c) => c.parentId === item.id);
          if (list.length === 0) {
            return (
              <Text type="supporting" color="secondary">
                미등록
              </Text>
            );
          }
          return (
            <HStack gap={1} vAlign="center" wrap="wrap">
              {list.map((c) => (
                <Token
                  key={c.id}
                  size="sm"
                  color="blue"
                  label={c.text}
                  onRemove={() => handleDelete(c.id)}
                />
              ))}
            </HStack>
          );
        },
      },
      {
        key: 'owner',
        header: '담당자',
        width: pixel(86),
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
        key: 'actions',
        header: '관리',
        width: pixel(116),
        align: 'end',
        renderCell: (item) => (
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus size={13} />}
            label="Child 입력"
            onClick={() => {
              setNewText('');
              setBulkText('');
              setDrawerParentId(item.id);
            }}
          />
        ),
      },
    ],
    [children]
  );

  return (
    <>
      <Layout
        defaultHasDividers
        header={
          <LayoutHeader padding={3}>
            <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
              <HStack gap={2} vAlign="center">
                <PanelRightOpen size={18} />
                <Heading level={4}>10. 100% 풀 테이블 + 우측 Drawer 입력</Heading>
                <Badge variant="purple" label="Edge-to-Edge 풀 폭" />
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
            <Table
              idKey="id"
              data={queriedParents}
              columns={columns}
              density="balanced"
              dividers="rows"
            />
          </LayoutContent>
        }
      />

      <Drawer
        label="Child 텍스트 입력 Drawer"
        isOpen={drawerParent !== null}
        onOpenChange={(open) => {
          if (!open) setDrawerParentId(null);
        }}
        width={460}
      >
        <Layout
          defaultHasDividers
          header={
            <DrawerHeader
              title={
                drawerParent
                  ? `${drawerParent.code} · Child 텍스트 입력`
                  : 'Child 입력'
              }
              subtitle={
                drawerParent
                  ? `${drawerParent.name} (${drawerParent.deviceFamily}) · 등록 ${drawerChildren.length}건`
                  : undefined
              }
              onOpenChange={(open) => {
                if (!open) setDrawerParentId(null);
              }}
            />
          }
          content={
            <LayoutContent padding={3}>
              <VStack gap={3} height="100%" minHeight={0}>
                <HStack gap={2} vAlign="end">
                  <StackItem size="fill">
                    <TextInput
                      label="한 줄 추가 (Enter)"
                      size="sm"
                      placeholder="Child 텍스트 입력 후 Enter"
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
                    label="추가"
                    onClick={handleAddSingle}
                  />
                </HStack>

                <VStack gap={1.5}>
                  <TextArea
                    label="여러 건 붙여넣기 (줄바꿈 또는 쉼표)"
                    placeholder="PARAM_A, PARAM_B 또는 여러 줄 복붙"
                    value={bulkText}
                    onChange={setBulkText}
                    rows={2}
                  />
                  <HStack hAlign="end">
                    <Button
                      size="sm"
                      variant="secondary"
                      label="붙여넣기 일괄 추가"
                      onClick={handleAddBulk}
                      isDisabled={bulkText.trim().length === 0}
                    />
                  </HStack>
                </VStack>

                <Divider />

                <StackItem size="fill" isScrollable>
                  <ScrollableArea label="Drawer 등록 목록" axis="block">
                    {drawerChildren.length > 0 ? (
                      <VStack gap={1.5}>
                        {drawerChildren.map((c) => (
                          <Card key={c.id} padding={2} variant="muted">
                            <HStack hAlign="between" vAlign="center">
                              <Text type="code">{c.text}</Text>
                              <HStack gap={1} vAlign="center">
                                <Text type="supporting" color="secondary">
                                  {c.createdAt.slice(5)}
                                </Text>
                                <IconButton
                                  size="sm"
                                  variant="ghost"
                                  label="삭제"
                                  icon={<Trash2 size={13} />}
                                  onClick={() => handleDelete(c.id)}
                                />
                              </HStack>
                            </HStack>
                          </Card>
                        ))}
                      </VStack>
                    ) : (
                      <EmptyState
                        title="등록된 Child가 없습니다"
                        description="위 입력창에서 텍스트를 추가해 주세요."
                      />
                    )}
                  </ScrollableArea>
                </StackItem>
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter padding={3}>
              <HStack hAlign="end">
                <Button
                  size="sm"
                  variant="primary"
                  label="닫기"
                  onClick={() => setDrawerParentId(null)}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Drawer>
    </>
  );
}
