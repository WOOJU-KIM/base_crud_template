import { useMemo } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { GitCompare, Plus, Search } from 'lucide-react';
import type { PartMasterRecord, ProcessRecord } from '../types';

export interface ScopeQueryBarProps {
  processes?: ProcessRecord[];
  parts?: PartMasterRecord[];
  /** 셀렉터에 표시되는 공법 조회 조건 (미선택이면 null) */
  pendingProcessId?: string | null;
  /** 셀렉터에 표시되는 대상 조회 조건 (미선택이면 null) */
  pendingPartId?: string | null;
  /** 아래 테이블에 실제로 조회돼 있는 대상 (아직 조회 전이면 null) */
  appliedPartId?: string | null;
  /** 공법 셀렉터 변경 — 조회 조건만 바꾸고 아래 결과는 건드리지 않는다 */
  onPendingProcessChange?: (processId: string) => void;
  /** 대상 셀렉터 변경 — 조회 조건만 바꾸고 아래 결과는 건드리지 않는다 */
  onPendingPartChange?: (partId: string) => void;
  /** 조회 버튼 — pending 조건으로 한 번에 조회해 아래 결과를 갱신한다 */
  onQuery?: () => void | Promise<void>;
  /** 공법+대상 추가 Dialog 열기 (Test Plan 탭에서만 제공) */
  onOpenAddMaster?: () => void;
  /** 기본과 비교 Dialog 열기 (Test Plan 탭에서만 제공) */
  onOpenCompareWithBase?: () => void;
}

/**
 * 공법 · 대상 조회 조건 — Test Plan의 최상위 구분.
 * 처음 진입하면 아무것도 선택돼 있지 않고 아래 표도 비어 있다.
 * 공법과 대상을 둘 다 고른 뒤 '조회' 버튼을 눌러야 그 조건으로
 * 한 번에 조회돼 하위 요소가 쭉 채워진다.
 * Test Plan 탭과 최종 Test Plan 탭이 같은 자리·같은 모양으로 공유한다.
 */
export function ScopeQueryBar({
  processes = [],
  parts = [],
  pendingProcessId,
  pendingPartId,
  appliedPartId,
  onPendingProcessChange,
  onPendingPartChange,
  onQuery,
  onOpenAddMaster,
  onOpenCompareWithBase,
}: ScopeQueryBarProps) {
  const pendingPart = useMemo(
    () => parts.find((p) => p.part_id === pendingPartId) ?? null,
    [parts, pendingPartId]
  );
  const appliedPart = useMemo(
    () => parts.find((p) => p.part_id === appliedPartId) ?? null,
    [parts, appliedPartId]
  );
  const selectedProcess = processes.find(
    (p) => p.process_id === pendingProcessId
  );
  const partsOfSelectedProcess = useMemo(
    () =>
      pendingProcessId
        ? parts.filter((p) => p.process_id === pendingProcessId)
        : [],
    [parts, pendingProcessId]
  );

  const hasProcess = !!pendingProcessId;
  const hasPart = !!pendingPart;
  // 조회 가능: 공법·대상을 둘 다 골랐고, 아래 결과와 다른 조건일 때
  const isDirty = hasPart && pendingPart.part_id !== appliedPartId;
  const canQuery = hasProcess && isDirty;

  const processOptions = useMemo(
    () =>
      processes.map((p) => ({
        value: p.process_id,
        label: p.process_desc
          ? `${p.process_id} · ${p.process_desc}`
          : p.process_id,
      })),
    [processes]
  );
  const partOptions = useMemo(
    () =>
      partsOfSelectedProcess.map((p) => ({
        value: p.part_id,
        label: `${p.part_label} (${p.dut_count} DUT)`,
      })),
    [partsOfSelectedProcess]
  );

  const stateText = !hasProcess
    ? '공법과 대상을 선택하고 조회 버튼을 눌러 주세요'
    : !hasPart
      ? '대상을 선택하고 조회 버튼을 눌러 주세요'
      : isDirty
        ? appliedPart
          ? `조회 조건이 변경됐어요. 아래는 아직 '${appliedPart.part_label}' 조회 결과입니다`
          : '조회 버튼을 눌러 결과를 불러와 주세요'
        : appliedPart
          ? `아래는 '${appliedPart.part_label}' 조회 결과입니다`
          : '';

  return (
    <div className="tp-scope-query" aria-label="공법 · 대상 조회 조건">
      <div className="tp-scope-card">
        <div className="tp-scope-card-head">
          <span className="tp-scope-step">1</span>
          <span className="tp-scope-label">공법</span>
          <span className="tp-scope-desc">Process ID</span>
        </div>
        <Selector
          label="공법 (Process ID)"
          isLabelHidden
          size="md"
          width="100%"
          hasSearch
          placeholder="공법을 선택해 주세요"
          value={pendingProcessId ?? undefined}
          options={processOptions}
          onChange={(procId) => onPendingProcessChange?.(procId)}
        />
        <div className="tp-scope-card-foot">
          <span className="tp-scope-sub">
            {selectedProcess?.process_desc || '조회할 공법을 먼저 선택합니다'}
          </span>
          {onOpenAddMaster && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Plus size={13} />}
              label="공법+대상 추가"
              onClick={onOpenAddMaster}
            />
          )}
        </div>
      </div>

      <div className="tp-scope-arrow" aria-hidden="true">
        →
      </div>

      <div className="tp-scope-card">
        <div className="tp-scope-card-head">
          <span className="tp-scope-step">2</span>
          <span className="tp-scope-label">대상</span>
          <span className="tp-scope-desc">기본 / Part Master</span>
        </div>
        <Selector
          label="대상 (기본 / Part Master)"
          isLabelHidden
          size="md"
          width="100%"
          hasSearch
          placeholder={
            hasProcess ? '대상을 선택해 주세요' : '공법을 먼저 선택해 주세요'
          }
          isDisabled={!hasProcess}
          value={pendingPart?.part_id ?? undefined}
          options={partOptions}
          onChange={(partId) => onPendingPartChange?.(partId)}
        />
        <div className="tp-scope-card-foot">
          <span className="tp-scope-sub">
            {pendingPart
              ? pendingPart.is_base
                ? `기본 (표준) 대상 · rev ${pendingPart.rev_id}`
                : `${pendingPart.part_code} · rev ${pendingPart.rev_id} · ${pendingPart.dut_count} DUT`
              : '공법 안에서 조회할 대상을 선택합니다'}
          </span>
          {onOpenCompareWithBase && appliedPart && !appliedPart.is_base && !isDirty && (
            <Button
              size="sm"
              variant="ghost"
              icon={<GitCompare size={13} />}
              label="기본과 비교"
              onClick={onOpenCompareWithBase}
            />
          )}
        </div>
      </div>

      <div className="tp-scope-action">
        <Button
          size="md"
          variant={canQuery ? 'primary' : 'secondary'}
          icon={<Search size={14} />}
          label={canQuery ? '조회 ●' : '조회'}
          isDisabled={!canQuery}
          tooltip={
            canQuery
              ? '선택한 공법 · 대상으로 아래 결과를 한 번에 조회합니다'
              : !hasProcess || !hasPart
                ? '공법과 대상을 둘 다 선택하면 조회할 수 있습니다'
                : '조회 조건이 바뀌면 조회할 수 있습니다'
          }
          onClick={() => void onQuery?.()}
        />
        <span
          className={`tp-scope-state${canQuery ? ' is-dirty' : ''}`}
          role="status"
        >
          {stateText}
        </span>
      </div>
    </div>
  );
}
