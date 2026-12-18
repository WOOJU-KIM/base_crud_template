import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Switch } from '@astryxdesign/core/Switch';
import {
  Table,
  pixel,
  paginateData,
  useTablePagination,
  useTableStickyColumns,
  type TableColumn,
} from '@astryxdesign/core/Table';
import type { BuildPlanResult, PartMasterRecord, PlanRow, ProcessRecord } from '../types';
import { ScopeQueryBar } from './ScopeQueryBar';

export interface FinalPlanTabProps {
  plan: BuildPlanResult;
  excelModeGlobal: boolean;
  processes?: ProcessRecord[];
  parts?: PartMasterRecord[];
  /** 아래 표에 조회돼 있는 대상(applied) */
  selectedPartId?: string;
  /** 셀렉터의 조회 조건(pending) — 조회 버튼을 눌러야 applied가 된다 */
  pendingPartId?: string;
  onPendingPartChange?: (partId: string) => void;
  onQueryScope?: () => void | Promise<void>;
}

type PlanTableRow = PlanRow & Record<string, unknown>;

/**
 * ③ 최종 테스트플랜 (원본 testplan_v20_final.html 양식 그대로 — Pure Astryx)
 * - ① + ② → ③ 읽기 전용 전체 계산 테이블 (핀, 계산 인자 resolved_values, 출력 outputs 모두 직접 표시)
 */
export function FinalPlanTab({ plan, excelModeGlobal, processes, parts, selectedPartId, pendingPartId, onPendingPartChange, onQueryScope }: FinalPlanTabProps) {
  const [excelLocalP, setExcelLocalP] = useState(false);
  const isExcelP = excelModeGlobal || excelLocalP;

  const planStickyPlugin = useTableStickyColumns<PlanTableRow>({
    startKeys: ['seq', 'item_key', 'module', 'dut', 'group', 'dut_type'],
  });

  const rows: PlanTableRow[] = useMemo(
    () => plan.rows.map((r) => ({ ...r })),
    [plan.rows]
  );

  const [planPage, setPlanPage] = useState(1);
  const [planPageSize, setPlanPageSize] = useState(50);
  const planTotalPages = Math.max(1, Math.ceil(rows.length / planPageSize));
  const safePlanPage = Math.min(planPage, planTotalPages);
  const pagedRows = useMemo(
    () => paginateData(rows, safePlanPage, planPageSize),
    [rows, safePlanPage, planPageSize]
  );

  const planPaginationPlugin = useTablePagination<PlanTableRow>({
    page: safePlanPage,
    onPageChange: setPlanPage,
    totalItems: rows.length,
    pageSize: planPageSize,
    onPageSizeChange: (nextSize) => {
      setPlanPageSize(nextSize);
      setPlanPage(1);
    },
    pageSizeOptions: [50, 100, 200],
    size: 'sm',
    position: 'below',
    align: 'center',
    label: '최종 Test Plan 페이지 이동',
  });

  const columns: TableColumn<PlanTableRow>[] = useMemo(
    () => [
      {
        key: 'seq',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => <Text type="code">{item.seq}</Text>,
      },
      {
        key: 'item_key',
        header: 'item_key',
        width: pixel(210),
        renderCell: (item) => <Text type="code">{item.item_key}</Text>,
      },
      {
        key: 'module',
        header: 'module',
        width: pixel(82),
        renderCell: (item) => <Text type="code">{item.module}</Text>,
      },
      {
        key: 'dut',
        header: 'dut',
        width: pixel(104),
        renderCell: (item) => <Text type="code">{item.dut}</Text>,
      },
      {
        key: 'group',
        header: 'group',
        width: pixel(74),
        renderCell: (item) => <Badge variant="neutral" label={item.group} />,
      },
      {
        key: 'dut_type',
        header: 'type',
        width: pixel(100),
        renderCell: (item) => <Badge variant="teal" label={item.dut_type} />,
      },
      {
        key: 'meas_code',
        header: 'meas_code',
        width: pixel(96),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.meas_code || '-'}
          </Text>
        ),
      },
      {
        key: 'sdk_algorithm',
        header: 'sdk_algorithm',
        width: pixel(190),
        renderCell: (item) => (
          <Text type="code">{item.sdk_algorithm || '-'}</Text>
        ),
      },
      {
        key: 'resolved_values',
        header: 'resolved_values (핀 · 인자)',
        width: pixel(640),
        renderCell: (item) => {
          const entries = Object.entries(item.resolved_values);
          if (isExcelP) {
            return (
              <Text type="code">
                {entries.map(([k, v]) => `${k}=${v}`).join('; ')}
              </Text>
            );
          }
          return (
            <HStack gap={1.5} vAlign="center">
              {entries.map(([k, v]) => (
                <HStack key={k} gap={0.5} vAlign="center">
                  <Text type="code">
                    {k}={String(v)}
                  </Text>
                  {item.param_owners[k] && (
                    <Badge
                      variant={
                        item.param_owners[k] === 'device' ? 'orange' : 'neutral'
                      }
                      label={item.param_owners[k]}
                    />
                  )}
                </HStack>
              ))}
            </HStack>
          );
        },
      },
      {
        key: 'outputs',
        header: 'outputs',
        width: pixel(460),
        renderCell: (item) => {
          if (isExcelP) {
            return (
              <Text type="code">
                {item.outputs.map((o) => `${o.name}=${o.source_key}`).join('; ')}
              </Text>
            );
          }
          return (
            <HStack gap={1.5} vAlign="center">
              {item.outputs.map((o) => (
                <Badge
                  key={`${o.source_key}-${o.code}`}
                  variant="neutral"
                  label={`${o.name} ← ${o.source_key}`}
                />
              ))}
            </HStack>
          );
        },
      },
      {
        key: 'status',
        header: '상태',
        width: pixel(160),
        renderCell: (item) =>
          item.errs.length > 0 ? (
            <Badge variant="red" label={item.errs.join(', ')} />
          ) : item.warns.length > 0 ? (
            <Badge variant="orange" label={item.warns.join(', ')} />
          ) : (
            <Badge variant="green" label="OK" />
          ),
      },
    ],
    [isExcelP]
  );

  return (
    <VStack gap={2} padding={3} height="100%" minHeight={0} width="100%">
      {/* 최상위 조회 조건: Test Plan 탭과 같은 자리·같은 모양 */}
      <ScopeQueryBar
        processes={processes}
        parts={parts}
        pendingPartId={pendingPartId ?? selectedPartId}
        appliedPartId={selectedPartId}
        onPendingPartChange={onPendingPartChange}
        onQuery={() => {
          setPlanPage(1);
          return onQueryScope?.();
        }}
      />
      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <VStack gap={0.5}>
          <Heading level={5}>최종 Test Plan</Heading>
          <Text type="supporting" color="secondary">
            위 공법 · 대상 조회 결과로 계산한 읽기 전용 결과입니다
          </Text>
        </VStack>
        <HStack gap={1.5} vAlign="center">
          <Text type="supporting" color="secondary">
            엑셀 보기
          </Text>
          <Switch
            label="최종 Test Plan 엑셀 보기"
            isLabelHidden
            size="sm"
            value={isExcelP}
            onChange={setExcelLocalP}
          />
        </HStack>
      </HStack>

      <div className="tp-summary-strip">
        <div className="tp-summary-cell">
          <div className="tp-summary-label">전체 행</div>
          <div className="tp-summary-value">{plan.rows.length}</div>
          <div className="tp-summary-sub">계산된 최종 Test Plan</div>
        </div>
        <div className="tp-summary-cell">
          <div className="tp-summary-label">정상</div>
          <div className="tp-summary-value">{plan.okCount}</div>
          <div className="tp-summary-sub">검증 통과 행</div>
        </div>
        <div className="tp-summary-cell">
          <div className="tp-summary-label">오류</div>
          <div className={`tp-summary-value${plan.errCount > 0 ? ' is-bad' : ''}`}>{plan.errCount}</div>
          <div className="tp-summary-sub">수정 후 재계산 필요</div>
        </div>
        <div className="tp-summary-cell">
          <div className="tp-summary-label">경고</div>
          <div className="tp-summary-value">{plan.warnCount}</div>
          <div className="tp-summary-sub">확인 권장 행</div>
        </div>
      </div>

      <StackItem size="fill" isScrollable>
        <Card padding={0} variant="default" height="100%" width="100%" className="tp-table-scroll">
          {rows.length === 0 ? (
            <EmptyState
              title="계산된 Test Plan이 없습니다"
              description="DUT와 스펙을 입력하면 최종 Test Plan이 여기에 표시됩니다."
            />
          ) : (
            <Table
              idKey="id"
              data={pagedRows}
              columns={columns}
              density={isExcelP ? 'compact' : 'balanced'}
              dividers={isExcelP ? 'grid' : 'rows'}
              textOverflow="truncate"
              plugins={{
                stickyColumns: planStickyPlugin,
                pagination: planPaginationPlugin,
              }}
            />
          )}
        </Card>
      </StackItem>
    </VStack>
  );
}
