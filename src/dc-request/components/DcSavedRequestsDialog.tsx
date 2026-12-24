import { useMemo } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Download, Send, Trash2 } from 'lucide-react';
import { IconButton } from '@astryxdesign/core/IconButton';
import type {
  DcRequestHeaderState,
  DcRequestRow,
  DcSavedRequestSnapshot,
} from '../types';
import {
  AFTER_LOT_OPTIONS,
  APPROVAL_ROUTE_OPTIONS,
  CHUCK_TEMP_OPTIONS,
  FAB_LINE_OPTIONS,
  POST_PROCESS_OPTIONS,
  PRIORITY_OPTIONS,
  PROCESS_AREA_OPTIONS,
  PURPOSE_OPTIONS,
  SPEC_OUT_OPTIONS,
} from '../mockCatalog';

export interface DcSavedRequestsDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  snapshots: DcSavedRequestSnapshot[];
  onLoadSnapshot: (snapshot: DcSavedRequestSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
}

type SnapshotRow = DcSavedRequestSnapshot & Record<string, unknown>;

export function DcSavedRequestsDialog({
  isOpen,
  onOpenChange,
  snapshots,
  onLoadSnapshot,
  onDeleteSnapshot,
}: DcSavedRequestsDialogProps) {
  const columns: TableColumn<SnapshotRow>[] = useMemo(
    () => [
      {
        key: 'tag',
        header: '구분',
        width: pixel(88),
        renderCell: (item) => (
          <Badge
            variant={
              item.tag === '부서표준'
                ? 'purple'
                : item.tag === '임시저장'
                ? 'teal'
                : 'blue'
            }
            label={item.tag}
          />
        ),
      },
      {
        key: 'title',
        header: '의뢰 제목 / 요약',
        width: proportional(1, { minWidth: 230 }),
        renderCell: (item) => (
          <VStack gap={0.5}>
            <Text type="supporting" weight="semibold">
              {item.title}
            </Text>
            <Text type="supporting" color="secondary">
              {item.summary}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'savedAt',
        header: '저장 일시',
        width: pixel(130),
        renderCell: (item) => (
          <VStack gap={0.5}>
            <Text type="supporting">{item.author}</Text>
            <Text type="supporting" color="secondary">
              {item.savedAt}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'actions',
        header: '불러오기',
        width: pixel(132),
        align: 'end',
        renderCell: (item) => (
          <HStack gap={1} hAlign="end">
            <Button
              size="sm"
              variant="secondary"
              icon={<Download size={13} />}
              label="적용"
              onClick={() => {
                onLoadSnapshot(item);
                onOpenChange(false);
              }}
            />
            {item.tag === '임시저장' && (
              <IconButton
                size="sm"
                variant="ghost"
                label="임시저장 삭제"
                tooltip="임시저장 항목 삭제"
                icon={<Trash2 size={14} />}
                onClick={() => onDeleteSnapshot(item.id)}
              />
            )}
          </HStack>
        ),
      },
    ],
    [onDeleteSnapshot, onLoadSnapshot, onOpenChange]
  );

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width={720}
      purpose="info"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader
            title="최근 의뢰 · 임시저장 불러오기"
            subtitle="이전에 제출했거나 임시저장한 의뢰 구성을 작성 그리드에 즉시 복제합니다."
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent padding={3}>
            {snapshots.length === 0 ? (
              <EmptyState
                title="저장된 의뢰 내역이 없습니다"
                description="상단 임시저장 버튼을 눌러 자주 쓰는 의뢰 구성을 보관할 수 있습니다."
              />
            ) : (
              <div className="dc-modal-table-wrap">
                <ScrollableArea label="저장된 의뢰 목록" height={320}>
                  <Table
                    idKey="id"
                    data={snapshots.map((s) => ({ ...s }))}
                    columns={columns}
                    density="balanced"
                    dividers="rows"
                  />
                </ScrollableArea>
              </div>
            )}
          </LayoutContent>
        }
        footer={
          <LayoutFooter padding={3}>
            <HStack hAlign="end">
              <Button
                size="sm"
                variant="secondary"
                label="닫기"
                onClick={() => onOpenChange(false)}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

export interface DcSubmitConfirmDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  header: DcRequestHeaderState;
  validRows: DcRequestRow[];
  overlapWarnings: string[];
  onConfirmSubmit: () => void;
}

type ConfirmRowItem = DcRequestRow & Record<string, unknown>;

function findLabel(
  options: Array<{ value: string; label: string }>,
  val: string
): string {
  return options.find((o) => o.value === val)?.label ?? val;
}

export function DcSubmitConfirmDialog({
  isOpen,
  onOpenChange,
  header,
  validRows,
  overlapWarnings,
  onConfirmSubmit,
}: DcSubmitConfirmDialogProps) {
  const totalWafers = validRows.reduce(
    (acc, r) => acc + r.selectedWafers.length,
    0
  );
  const modifiedParamCount = validRows.reduce(
    (acc, r) => acc + r.params.filter((p) => p.enabled && p.isModified).length,
    0
  );

  const summaryColumns: TableColumn<ConfirmRowItem>[] = useMemo(
    () => [
      {
        key: 'resolvedLotId',
        header: 'Lot ID',
        width: pixel(120),
        renderCell: (r) => (
          <Text type="supporting" weight="semibold">
            {r.resolvedLotId}
          </Text>
        ),
      },
      {
        key: 'waferTemp',
        header: 'Wafer / 온도 / 설비',
        width: pixel(190),
        renderCell: (r) => (
          <VStack gap={0.5}>
            <Text type="supporting">
              {r.selectedWafers.length}매 ({findLabel(CHUCK_TEMP_OPTIONS, r.chuckTemp)})
            </Text>
            <Text type="supporting" color="secondary">
              {r.equipId} · Site {r.siteIds.length}pt
            </Text>
          </VStack>
        ),
      },
      {
        key: 'recipe',
        header: '프로그램 / 모듈 / 항목',
        width: proportional(1, { minWidth: 230 }),
        renderCell: (r) => (
          <VStack gap={0.5}>
            <Text type="supporting" weight="medium">
              {r.programId} ({r.probeCardId})
            </Text>
            <Text type="supporting" color="secondary">
              모듈 {r.moduleIds.length}개 · 활성 항목{' '}
              {r.params.filter((p) => p.enabled).length}건
            </Text>
          </VStack>
        ),
      },
    ],
    []
  );

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width={740}
      purpose="form"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader
            title="DC 공정 측정의뢰 최종 제출 확인"
            subtitle={`총 ${validRows.length}개 측정 행 (누적 Wafer ${totalWafers}매) 의뢰를 설비 큐에 접수합니다.`}
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent padding={3}>
            <VStack gap={3}>
              {overlapWarnings.length > 0 && (
                <Banner
                  status="warning"
                  collapsible={false}
                  title="동일 Lot 내 중복 Wafer Split 측정이 포함되어 있습니다"
                  description={overlapWarnings.join(' / ')}
                />
              )}

              <VStack gap={1}>
                <Text type="supporting" weight="semibold">
                  공통 의뢰 헤더 요약
                </Text>
                <Text type="supporting" color="secondary">
                  • 목적/라인: {findLabel(PURPOSE_OPTIONS, header.purpose)} ·{' '}
                  {findLabel(FAB_LINE_OPTIONS, header.fabLine)} ·{' '}
                  {findLabel(PROCESS_AREA_OPTIONS, header.processArea)}
                </Text>
                <Text type="supporting" color="secondary">
                  • 우선순위/후처리: {findLabel(PRIORITY_OPTIONS, header.priority)} ·{' '}
                  {findLabel(POST_PROCESS_OPTIONS, header.postProcess)} ·{' '}
                  {findLabel(SPEC_OUT_OPTIONS, header.specOutAction)}
                </Text>
                <Text type="supporting" color="secondary">
                  • 후속처리/승인선: {findLabel(AFTER_LOT_OPTIONS, header.afterLotAction)} ·{' '}
                  {findLabel(APPROVAL_ROUTE_OPTIONS, header.approvalRoute)}
                  {modifiedParamCount > 0
                    ? ` (파라미터 오버라이드 ${modifiedParamCount}건 포함)`
                    : ''}
                </Text>
              </VStack>

              <div className="dc-modal-table-wrap">
                <ScrollableArea label="제출 대상 Lot 요약 테이블" height={240}>
                  <Table
                    idKey="id"
                    data={validRows.map((r) => ({ ...r }))}
                    columns={summaryColumns}
                    density="compact"
                    dividers="rows"
                  />
                </ScrollableArea>
              </div>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter padding={3}>
            <HStack hAlign="end" gap={2}>
              <Button
                size="sm"
                variant="secondary"
                label="돌아가기"
                onClick={() => onOpenChange(false)}
              />
              <Button
                size="sm"
                variant="primary"
                icon={<Send size={14} />}
                label="의뢰 확정 제출"
                onClick={onConfirmSubmit}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
