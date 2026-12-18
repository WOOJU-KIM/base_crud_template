import { useMemo } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { GitCompare, Plus } from 'lucide-react';
import type { PartMasterRecord, ProcessRecord } from '../types';

export interface ScopeQueryBarProps {
  processes?: ProcessRecord[];
  parts?: PartMasterRecord[];
  selectedPartId?: string;
  onSelectPartId?: (partId: string) => void | Promise<void>;
  /** 공법/대상 변경 직전 호출 (화면별 필터 초기화 등) */
  onBeforeSelect?: () => void;
  /** 공법+대상 추가 Dialog 열기 (Test Plan 탭에서만 제공) */
  onOpenAddMaster?: () => void;
  /** 기본과 비교 Dialog 열기 (Test Plan 탭에서만 제공) */
  onOpenCompareWithBase?: () => void;
}

/**
 * 공법 · 대상 조회 조건 — Test Plan의 최상위 구분.
 * 이 두 값을 먼저 조회한 결과가 아래 테이블(DUT 스펙 / 최종 Test Plan)이다.
 * Test Plan 탭과 최종 Test Plan 탭이 같은 자리·같은 모양으로 공유한다.
 */
export function ScopeQueryBar({
  processes = [],
  parts = [],
  selectedPartId,
  onSelectPartId,
  onBeforeSelect,
  onOpenAddMaster,
  onOpenCompareWithBase,
}: ScopeQueryBarProps) {
  const selectedPart = useMemo(
    () => parts.find((p) => p.part_id === selectedPartId) ?? parts[0],
    [parts, selectedPartId]
  );
  const selectedProcessId =
    selectedPart?.process_id ?? processes[0]?.process_id ?? '';
  const selectedProcess = processes.find(
    (p) => p.process_id === selectedProcessId
  );
  const partsOfSelectedProcess = useMemo(
    () => parts.filter((p) => p.process_id === selectedProcessId),
    [parts, selectedProcessId]
  );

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

  const handleSelectProcess = (procId: string) => {
    const basePart =
      parts.find((p) => p.process_id === procId && p.is_base) ??
      parts.find((p) => p.process_id === procId);
    if (basePart) {
      onBeforeSelect?.();
      void onSelectPartId?.(basePart.part_id);
    }
  };

  const handleSelectPart = (partId: string) => {
    onBeforeSelect?.();
    void onSelectPartId?.(partId);
  };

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
          value={selectedProcessId}
          options={processOptions}
          onChange={handleSelectProcess}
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
          value={selectedPart?.part_id ?? ''}
          options={partOptions}
          onChange={handleSelectPart}
        />
        <div className="tp-scope-card-foot">
          <span className="tp-scope-sub">
            {selectedPart
              ? selectedPart.is_base
                ? `기본 (표준) 대상 · rev ${selectedPart.rev_id}`
                : `${selectedPart.part_code} · rev ${selectedPart.rev_id} · ${selectedPart.dut_count} DUT`
              : '공법 안에서 조회할 대상을 선택합니다'}
          </span>
          {onOpenCompareWithBase && selectedPart && !selectedPart.is_base && (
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
    </div>
  );
}
