import { useMemo, useState } from 'react';
import { Layout, LayoutContent, LayoutHeader } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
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
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { useToast } from '@astryxdesign/core/Toast';
import { CheckCircle2, XCircle, FileCheck2 } from 'lucide-react';
import type { DesignApprovalStatus, DesignMasterRecord } from '../types';

export interface DesignApprovalPageProps {
  records: DesignMasterRecord[];
  onChangeStatus: (id: string, status: DesignApprovalStatus) => void;
}

type RecordRow = DesignMasterRecord & Record<string, unknown>;

export function DesignApprovalPage({
  records,
  onChangeStatus,
}: DesignApprovalPageProps) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filteredRows: RecordRow[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => {
        if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
        if (!q) return true;
        return (
          r.designCode.toLowerCase().includes(q) ||
          r.designName.toLowerCase().includes(q) ||
          r.author.toLowerCase().includes(q) ||
          r.refModuleName.toLowerCase().includes(q)
        );
      })
      .map((r) => ({ ...r }));
  }, [records, search, statusFilter]);

  const columns: TableColumn<RecordRow>[] = useMemo(
    () => [
      {
        key: 'designCode',
        header: '디자인 코드',
        width: pixel(130),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.designCode}
          </Text>
        ),
      },
      {
        key: 'designName',
        header: '디자인 명칭',
        width: proportional(1, { minWidth: 180 }),
        renderCell: (item) => (
          <VStack gap={0.5}>
            <Text type="supporting" weight="medium">
              {item.designName}
            </Text>
            <Text type="supporting" color="secondary">
              Sites: {item.sitesSummary}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'refModuleName',
        header: 'Ref 모듈',
        width: pixel(124),
        renderCell: (item) => (
          <Badge variant="orange" label={item.refModuleName} />
        ),
      },
      {
        key: 'metrics',
        header: '좌표 / 모듈',
        width: pixel(108),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.coordCount}좌표 · {item.usedModuleCount}모듈
          </Text>
        ),
      },
      {
        key: 'author',
        header: '작성자',
        width: pixel(76),
        renderCell: (item) => (
          <Text type="supporting">{item.author}</Text>
        ),
      },
      {
        key: 'createdAt',
        header: '등록일시',
        width: pixel(118),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.createdAt}
          </Text>
        ),
      },
      {
        key: 'status',
        header: '결재 상태',
        width: pixel(88),
        align: 'center',
        renderCell: (item) => (
          <Badge
            variant={
              item.status === '승인완료'
                ? 'green'
                : item.status === '반려'
                ? 'red'
                : 'blue'
            }
            label={item.status}
          />
        ),
      },
      {
        key: 'actions',
        header: '결재 처리',
        width: pixel(184),
        align: 'end',
        renderCell: (item) => (
          <HStack gap={1} hAlign="end">
            <Button
              size="sm"
              variant="secondary"
              icon={<CheckCircle2 size={13} />}
              label="승인"
              isDisabled={item.status === '승인완료'}
              onClick={() => {
                onChangeStatus(item.id, '승인완료');
                toast({ body: `[${item.designCode}] 결재 승인 처리되었습니다.` });
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<XCircle size={13} />}
              label="반려"
              isDisabled={item.status === '반려'}
              onClick={() => {
                onChangeStatus(item.id, '반려');
                toast({ body: `[${item.designCode}] 반려 처리되었습니다.` });
              }}
            />
          </HStack>
        ),
      },
    ],
    [onChangeStatus, toast]
  );

  return (
    <Layout
      defaultHasDividers
      header={
        <LayoutHeader padding={3}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            <HStack gap={2} vAlign="center">
              <FileCheck2 size={18} />
              <Heading level={4}>디자인 조회·결재</Heading>
              <Badge variant="blue" label={`총 ${records.length}건`} />
            </HStack>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <TextInput
                label="디자인 검색"
                isLabelHidden
                size="sm"
                width={220}
                placeholder="코드, 명칭, 작성자, Ref 검색"
                value={search}
                onChange={setSearch}
                hasClear
              />
              <SegmentedControl
                label="결재 상태 필터"
                size="sm"
                value={statusFilter}
                onChange={setStatusFilter}
              >
                <SegmentedControlItem value="ALL" label="전체" />
                <SegmentedControlItem value="결재대기" label="결재대기" />
                <SegmentedControlItem value="승인완료" label="승인완료" />
                <SegmentedControlItem value="반려" label="반려" />
              </SegmentedControl>
            </HStack>
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={3}>
          <VStack gap={3} height="100%" minHeight={0}>
            <StackItem size="fill" isScrollable>
              {filteredRows.length > 0 ? (
                <Table
                  idKey="id"
                  data={filteredRows}
                  columns={columns}
                  density="balanced"
                  dividers="rows"
                />
              ) : (
                <EmptyState
                  title="조회된 디자인 기준정보가 없습니다"
                  description="필터 조건을 변경하거나 '신규' 메뉴에서 새 디자인을 등록해 주세요."
                />
              )}
            </StackItem>
          </VStack>
        </LayoutContent>
      }
    />
  );
}
