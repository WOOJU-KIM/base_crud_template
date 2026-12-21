import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Switch } from '@astryxdesign/core/Switch';
import { pixel, type TableColumn } from '@astryxdesign/core/Table';
import { VirtualTable } from './VirtualTable';
import type { BuildPlanResult, FinalPlanRow, PartMasterRecord, ProcessRecord } from '../types';
import { expandFinalPlanRows, formatKvMap, formatPinsMap } from '../engine';
import { ScopeQueryBar } from './ScopeQueryBar';

export interface FinalPlanTabProps {
  plan: BuildPlanResult;
  excelModeGlobal: boolean;
  processes?: ProcessRecord[];
  parts?: PartMasterRecord[];
  /** 아래 표에 조회돼 있는 대상(applied) — 조회 전이면 null, 표는 틀만 있고 비어 있다 */
  selectedPartId?: string | null;
  /** 셀렉터의 공법 조회 조건(pending) */
  pendingProcessId?: string | null;
  /** 셀렉터의 대상 조회 조건(pending) — 조회 버튼을 눌러야 applied가 된다 */
  pendingPartId?: string | null;
  onPendingProcessChange?: (processId: string) => void;
  onPendingPartChange?: (partId: string) => void;
  onQueryScope?: () => void | Promise<void>;
}

type PlanTableRow = FinalPlanRow & { rowNum: number } & Record<string, unknown>;

/**
 * ③ 최종 테스트플랜 — 읽기 전용 결과 테이블
 * - 내부 계산 행(DUT × Category)을 outputs 1개당 1행으로 펼쳐 표시
 * - 최종 컬럼: module, dut, group, type, category, algorithm,
 *   item_out, output_slot, variant(빈칸), pins, params
 */
export function FinalPlanTab({ plan, excelModeGlobal, processes, parts, selectedPartId, pendingProcessId, pendingPartId, onPendingProcessChange, onPendingPartChange, onQueryScope }: FinalPlanTabProps) {
  const [excelLocalP, setExcelLocalP] = useState(false);
  const isExcelP = excelModeGlobal || excelLocalP;

  // 조회 전에는 표 틀(헤더)만 있고 데이터 행은 없다
  const hasQueriedScope = !!selectedPartId;
  const rows: PlanTableRow[] = useMemo(
    () =>
      hasQueriedScope
        ? expandFinalPlanRows(plan).map((r, i) => ({ ...r, rowNum: i + 1 }))
        : [],
    [hasQueriedScope, plan]
  );

  // 요약 카드만 펼친 행 기준으로 센다. plan.okCount 등은 검증 통과율·결재 게이트용 내부 행 기준이라 그대로 둔다.
  const expandedCounts = useMemo(() => {
    const counts = { ok: 0, err: 0, warn: 0 };
    if (!hasQueriedScope) return counts;
    for (const r of plan.rows) {
      const expanded = Math.max(1, r.outputs.length);
      if (r.errs.length > 0) counts.err += expanded;
      else if (r.warns.length > 0) counts.warn += expanded;
      else counts.ok += expanded;
    }
    return counts;
  }, [hasQueriedScope, plan]);

  const columns: TableColumn<PlanTableRow>[] = useMemo(
    () => [
      {
        key: 'rowNum',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => <Text type="code">{item.rowNum}</Text>,
      },
      {
        key: 'module',
        header: 'module',
        width: pixel(110),
        renderCell: (item) => <Text type="code">{item.module}</Text>,
      },
      {
        key: 'dut',
        header: 'dut',
        width: pixel(150),
        renderCell: (item) => <Text type="code">{item.dut}</Text>,
      },
      {
        key: 'group',
        header: 'group',
        width: pixel(84),
        renderCell: (item) => <Badge variant="neutral" label={item.group} />,
      },
      {
        key: 'type',
        header: 'type',
        width: pixel(100),
        renderCell: (item) => <Badge variant="teal" label={item.type} />,
      },
      {
        key: 'category',
        header: 'category',
        width: pixel(110),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.category || '-'}
          </Text>
        ),
      },
      {
        key: 'algorithm',
        header: 'algorithm',
        width: pixel(210),
        renderCell: (item) => (
          <Text type="code">{item.algorithm || '-'}</Text>
        ),
      },
      {
        key: 'item_out',
        header: 'item_out',
        width: pixel(240),
        renderCell: (item) => <Text type="code">{item.item_out}</Text>,
      },
      {
        key: 'output_slot',
        header: 'output_slot',
        width: pixel(130),
        renderCell: (item) => <Text type="code">{item.output_slot}</Text>,
      },
      {
        key: 'variant',
        header: 'variant',
        width: pixel(100),
        renderCell: (item) => <Text type="code">{item.variant}</Text>,
      },
      {
        key: 'pins',
        header: 'pins',
        width: pixel(320),
        renderCell: (item) => <Text type="code">{formatPinsMap(item.pins)}</Text>,
      },
      {
        key: 'params',
        header: 'params',
        width: pixel(420),
        renderCell: (item) => <Text type="code">{formatKvMap(item.params)}</Text>,
      },
    ],
    []
  );

  return (
    <VStack gap={2} padding={3} height="100%" minHeight={0} width="100%">
      {/* 최상위 조회 조건: Test Plan 탭과 같은 자리·같은 모양 */}
      <ScopeQueryBar
        processes={processes}
        parts={parts}
        pendingProcessId={pendingProcessId}
        pendingPartId={pendingPartId}
        appliedPartId={selectedPartId}
        onPendingProcessChange={onPendingProcessChange}
        onPendingPartChange={onPendingPartChange}
        onQuery={() => onQueryScope?.()}
      />
      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <VStack gap={0.5}>
          <Heading level={5}>최종 Test Plan</Heading>
          <Text type="supporting" color="secondary">
            {hasQueriedScope
              ? '위 공법 · 대상 조회 결과로 계산한 읽기 전용 결과입니다'
              : '공법과 대상을 선택하고 조회 버튼을 눌러 주세요. 조회하면 여기에 데이터가 채워집니다'}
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
          <div className="tp-summary-value">{rows.length}</div>
          <div className="tp-summary-sub">계산된 최종 Test Plan</div>
        </div>
        <div className="tp-summary-cell">
          <div className="tp-summary-label">정상</div>
          <div className="tp-summary-value">{expandedCounts.ok}</div>
          <div className="tp-summary-sub">검증 통과 행</div>
        </div>
        <div className="tp-summary-cell">
          <div className="tp-summary-label">오류</div>
          <div className={`tp-summary-value${expandedCounts.err > 0 ? ' is-bad' : ''}`}>{expandedCounts.err}</div>
          <div className="tp-summary-sub">수정 후 재계산 필요</div>
        </div>
        <div className="tp-summary-cell">
          <div className="tp-summary-label">경고</div>
          <div className="tp-summary-value">{expandedCounts.warn}</div>
          <div className="tp-summary-sub">확인 권장 행</div>
        </div>
      </div>

      <StackItem size="fill" isScrollable>
        <Card padding={0} variant="default" height="100%" width="100%">
          <VirtualTable
            idKey="id"
            data={rows}
            columns={columns}
            density={isExcelP ? 'compact' : 'balanced'}
            dividers={isExcelP ? 'grid' : 'rows'}
            stickyStartKeys={['rowNum', 'module', 'dut', 'group', 'type', 'category']}
            ariaLabel="최종 Test Plan 표"
          />
        </Card>
      </StackItem>
    </VStack>
  );
}
