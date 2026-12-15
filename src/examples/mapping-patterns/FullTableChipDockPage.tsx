import { useMemo, useState } from 'react';
import {
  Layout,
  LayoutHeader,
  LayoutContent,
  LayoutFooter,
} from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Token } from '@astryxdesign/core/Token';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { useToast } from '@astryxdesign/core/Toast';
import { PanelBottom, Search, Plus, Copy } from 'lucide-react';
import {
  MAP_PARENTS,
  INITIAL_TEXT_CHILDREN,
  nowStamp,
  type MapParent,
  type TextChildItem,
} from './sharedData';

type ParentRow = MapParent & Record<string, unknown>;

/**
 * [11. 100% 풀 테이블 + 하단 고정 칩 입력 도크 (Dock)]
 * - 메인 화면 100%를 Parent 조회 테이블로 꽉 채우고,
 *   하단 고정 도크(LayoutFooter)에서 선택된 Parent에 Child 텍스트를 Enter/쉼표로 즉시 칩 추가.
 */
export function FullTableChipDockPage() {
  const toast = useToast();
  const [children, setChildren] = useState<TextChildItem[]>(
    INITIAL_TEXT_CHILDREN
  );

  const [searchDraft, setSearchDraft] = useState('');
  const [familyFilter, setFamilyFilter] = useState('ALL');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [appliedFamily, setAppliedFamily] = useState('ALL');

  const [selectedParentId, setSelectedParentId] = useState<string>('p-1');
  const [chipInput, setChipInput] = useState('');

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

  const selectedChildren = useMemo(
    () => children.filter((c) => c.parentId === selectedParent.id),
    [children, selectedParent.id]
  );

  const commitChips = (raw: string) => {
    const parts = raw
      .split(/[,;\n\t]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    const existing = new Set(selectedChildren.map((c) => c.text.toLowerCase()));
    const added: TextChildItem[] = [];
    const seen = new Set<string>();
    const ts = nowStamp();

    for (const part of parts) {
      if (existing.has(part.toLowerCase()) || seen.has(part.toLowerCase())) {
        continue;
      }
      seen.add(part.toLowerCase());
      added.push({
        id: `tc-${Date.now()}-${added.length}`,
        parentId: selectedParent.id,
        text: part,
        createdAt: ts,
      });
    }

    if (added.length > 0) {
      setChildren((prev) => [...prev, ...added]);
      toast({
        body:
          added.length === 1
            ? `'${added[0].text}' 칩 추가`
            : `${added.length}개 칩 추가`,
      });
    }
    setChipInput('');
  };

  const handleChipChange = (val: string) => {
    if (val.includes(',') || val.includes('\n')) {
      commitChips(val);
    } else {
      setChipInput(val);
    }
  };

  const handleRemoveChip = (id: string) => {
    setChildren((prev) => prev.filter((c) => c.id !== id));
  };

  const handleCopyCsv = () => {
    const csv = selectedChildren.map((c) => c.text).join(', ');
    if (!csv) return;
    navigator.clipboard?.writeText(csv);
    toast({ body: `${selectedChildren.length}개 텍스트 복사 완료` });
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
        header: '디바이스군',
        width: pixel(115),
        renderCell: (item) => (
          <Badge variant="neutral" label={item.deviceFamily} />
        ),
      },
      {
        key: 'processStep',
        header: '공정',
        width: pixel(105),
        renderCell: (item) => <Badge variant="teal" label={item.processStep} />,
      },
      {
        key: 'preview',
        header: '등록된 Child 요약',
        width: proportional(1, { minWidth: 240 }),
        renderCell: (item) => {
          const list = children.filter((c) => c.parentId === item.id);
          return list.length > 0 ? (
            <Text type="code">{list.map((c) => c.text).join(' | ')}</Text>
          ) : (
            <Text type="supporting" color="secondary">
              미등록
            </Text>
          );
        },
      },
      {
        key: 'owner',
        header: '담당자',
        width: pixel(82),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.owner}
          </Text>
        ),
      },
      {
        key: 'select',
        header: '하단 도크 선택',
        width: pixel(104),
        align: 'end',
        renderCell: (item) => (
          <Button
            size="sm"
            variant={selectedParent.id === item.id ? 'primary' : 'secondary'}
            label={selectedParent.id === item.id ? '입력 중' : '선택'}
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
              <PanelBottom size={18} />
              <Heading level={4}>11. 100% 풀 테이블 + 하단 칩 입력 도크</Heading>
              <Badge variant="orange" label="고밀도 테이블 + 도크" />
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
      footer={
        <LayoutFooter padding={3}>
          <VStack gap={2} width="100%">
            <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
              <HStack gap={2} vAlign="center">
                <Badge variant="blue" label={`선택: ${selectedParent.code}`} />
                <Text type="supporting" weight="semibold">
                  {selectedParent.name}
                </Text>
                <Badge
                  variant="green"
                  label={`Child ${selectedChildren.length}개`}
                />
              </HStack>

              <HStack gap={2} vAlign="center">
                <TextInput
                  label="Child 칩 입력"
                  isLabelHidden
                  size="sm"
                  width={340}
                  placeholder="Child 텍스트 입력 (Enter 또는 쉼표 , 로 여러 개 추가)"
                  value={chipInput}
                  onChange={handleChipChange}
                  onEnter={() => commitChips(chipInput)}
                  hasClear
                />
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Plus size={14} />}
                  label="칩 추가"
                  onClick={() => commitChips(chipInput)}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Copy size={13} />}
                  label="복사"
                  onClick={handleCopyCsv}
                  isDisabled={selectedChildren.length === 0}
                />
              </HStack>
            </HStack>

            <HStack gap={1.5} vAlign="center" wrap="wrap">
              {selectedChildren.length > 0 ? (
                selectedChildren.map((c) => (
                  <Token
                    key={c.id}
                    size="sm"
                    color="blue"
                    label={c.text}
                    onRemove={() => handleRemoveChip(c.id)}
                  />
                ))
              ) : (
                <Text type="supporting" color="secondary">
                  등록된 Child가 없습니다. 우측 입력창에서 텍스트를 치고 Enter를 누르세요.
                </Text>
              )}
            </HStack>
          </VStack>
        </LayoutFooter>
      }
    />
  );
}
