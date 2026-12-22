import * as XLSX from 'xlsx';
import { getPinSlots, getSpecFieldsForDut } from './engine';
import type { TpState } from './types';

export type MasterExportSection = 'type' | 'category' | 'algorithm';

export interface ExcelExportResult {
  wb: XLSX.WorkBook;
  fileName: string;
  rowCount: number;
  headers: string[];
}

export function exportDateStamp(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function versionLabel(rec: { rev_no?: number; _pendingDelete?: boolean }): string {
  if (rec._pendingDelete) return '삭제';
  if (rec.rev_no === 0) return '신규';
  return `v${rec.rev_no ?? 1}`;
}

function buildWorkbook(
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  widths: number[],
  fileName: string
): ExcelExportResult {
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = widths.map((wch) => ({ wch }));
  ws['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: rows.length, c: headers.length - 1 },
    }),
  };
  ws['!freeze'] = { xSplit: 0, ySplit: 1 };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  return { wb, fileName, rowCount: rows.length, headers };
}

/**
 * Test Plan(08) 표 내보내기 — 화면 표 컬럼 그대로,
 * 현재 조회된 대상의 DUT 전체 행을 담는다.
 * errorCountByDutId가 있으면 상태 컬럼에 오류 건수를 표시한다.
 */
export function buildTestPlanWorkbook(
  state: TpState,
  errorCountByDutId?: ReadonlyMap<string, number>,
  now = new Date()
): ExcelExportResult {
  const headers = [
    '#',
    '버전',
    'module',
    'DUT 이름',
    'group',
    'type',
    'subtype',
    '핀 번호',
    '스펙 값',
    'category',
    '상태',
  ];
  const rows = state.duts.map((dut, idx) => {
    const { slots } = getPinSlots(state, dut.type);
    const pins =
      slots.map((slot, i) => `${slot}=${dut.pins[i] ?? ''}`).join(', ') || '-';
    const fields = getSpecFieldsForDut(state, dut);
    const specs =
      fields.map((f) => `${f.name}=${dut.specValues[f.name] ?? ''}`).join('; ') ||
      '-';
    const errCount = errorCountByDutId?.get(dut.id) ?? 0;
    return [
      idx + 1,
      versionLabel(dut),
      dut.module,
      dut.dut,
      dut.group,
      dut.type,
      dut.subtype || 'DEFAULT',
      pins,
      specs,
      dut.items || '-',
      errCount > 0 ? `오류 ${errCount}건` : 'OK',
    ];
  });
  return buildWorkbook(
    'test plan',
    headers,
    rows,
    [6, 8, 16, 20, 10, 14, 14, 36, 36, 30, 12],
    `test_plan_${exportDateStamp(now)}.xlsx`
  );
}

/**
 * 기준정보(09) 탭별 내보내기 — 각 표 컬럼 그대로, 해당 기준정보 전체 행.
 * 탭마다 자기 데이터만 담는다.
 */
export function buildMasterWorkbook(
  state: TpState,
  section: MasterExportSection,
  now = new Date()
): ExcelExportResult {
  if (section === 'type') {
    const headers = [
      '#',
      '버전',
      'type',
      'subtype',
      'pin_order',
      'optional_pins',
      'categories',
      '스펙',
    ];
    const rows = state.types.map((t, idx) => [
      idx + 1,
      versionLabel(t),
      t.type,
      t.subtypes,
      t.pin_order,
      t.optional_pins,
      t.categories,
      t.specs,
    ]);
    return buildWorkbook(
      'Type',
      headers,
      rows,
      [6, 8, 18, 20, 36, 24, 36, 36],
      `type_${exportDateStamp(now)}.xlsx`
    );
  }

  if (section === 'category') {
    const headers = [
      '#',
      '버전',
      'category',
      '사용 핀',
      'required_specs',
      'optional_specs',
      'algorithm',
      '핀 맵핑',
      '파라미터',
      'output 맵핑',
    ];
    const rows = state.items.map((it, idx) => [
      idx + 1,
      versionLabel(it),
      it.item,
      it.use_pins,
      it.required_specs,
      it.optional_specs,
      it.algorithm,
      it.pin_map,
      it.params,
      it.output_map,
    ]);
    return buildWorkbook(
      'Category',
      headers,
      rows,
      [6, 8, 18, 24, 28, 28, 24, 36, 42, 32],
      `category_${exportDateStamp(now)}.xlsx`
    );
  }

  const headers = [
    '#',
    '버전',
    'algorithm',
    'pin_keys',
    '파라미터',
    '출력 키',
    '사용 category 수',
  ];
  const usage = new Map<string, number>();
  for (const it of state.items) {
    const key = it.algorithm.trim();
    if (key) usage.set(key, (usage.get(key) ?? 0) + 1);
  }
  const rows = state.algs.map((a, idx) => [
    idx + 1,
    versionLabel(a),
    a.algorithm,
    a.pins,
    a.params,
    a.outputs,
    usage.get(a.algorithm.trim()) ?? 0,
  ]);
  return buildWorkbook(
    'Algorithm',
    headers,
    rows,
    [6, 8, 28, 36, 48, 28, 16],
    `algorithm_${exportDateStamp(now)}.xlsx`
  );
}

export function downloadTestPlanExcel(
  state: TpState,
  errorCountByDutId?: ReadonlyMap<string, number>
): ExcelExportResult {
  const result = buildTestPlanWorkbook(state, errorCountByDutId);
  XLSX.writeFile(result.wb, result.fileName);
  return result;
}

export function downloadMasterExcel(
  state: TpState,
  section: MasterExportSection
): ExcelExportResult {
  const result = buildMasterWorkbook(state, section);
  XLSX.writeFile(result.wb, result.fileName);
  return result;
}
