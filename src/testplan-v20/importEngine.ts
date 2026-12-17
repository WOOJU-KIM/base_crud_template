import * as XLSX from 'xlsx';
import {
  fillMissingSpecDefaults,
  getItemsOfType,
  getPinSlots,
  getPolarityOptions,
  getSpecFieldsForDut,
  getSubtypeOptions,
  kvLines,
  nextUid,
  splitList,
} from './engine';
import type { TpAlg, TpDut, TpItem, TpState, TpType } from './types';

export type ImportMode = 'append' | 'upsert' | 'replace';

export type ImportTarget =
  | { kind: 'dut'; typeName: string }
  | { kind: 'type' }
  | { kind: 'category'; unifiedParams?: boolean }
  | { kind: 'algorithm' };

export interface ImportColumnSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases?: string[];
  role?: 'base' | 'pin' | 'spec' | 'category';
}

export interface ValidatedImportRow<T> {
  rowIndex: number; // 1-based data row index
  key: string;
  action: 'add' | 'update' | 'error';
  errors: string[];
  warnings: string[];
  record: T;
  preview: Record<string, string>;
}

export interface ImportValidationResult<T> {
  columns: ImportColumnSpec[];
  headerDetected: boolean;
  rows: ValidatedImportRow<T>[];
  validCount: number;
  addCount: number;
  updateCount: number;
  warningCount: number;
  errorCount: number;
}

const KNOWN_NUMERIC_SPECS = new Set([
  'vdd',
  'width',
  'length',
  'num',
  'vd_lin',
  'vd_sat',
  'i_target',
  'i_force',
  'i_comp',
  'vstart',
  'vstep',
  'vstop',
  'freq',
  'vac',
  'vbias',
  'smu_comp',
  'smu_v',
  'istart',
  'istep',
  'istop',
  'i_end',
  'v_comp',
]);

function normalizeHeaderToken(s: string): string {
  return String(s ?? '')
    .trim()
    .replace(/\s*\*+$/, '')
    .replace(/\([^)]*\)$/, '')
    .trim()
    .toLowerCase();
}

function validPinValue(v: string): boolean {
  const s = v.trim();
  if (!s) return false;
  return /^[0-9]+([ _][0-9]+)*$/.test(s);
}

function normalizeMultiLineKv(raw: string): string {
  const txt = String(raw ?? '').trim();
  if (!txt) return '';
  if (txt.includes('\n')) {
    return txt
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
  }
  return txt
    .split(/[;,]/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

function cleanExcelPlaceholder(val: string, extraPlaceholders: string[] = []): string {
  const s = String(val ?? '').trim();
  if (!s || s === '-') return '';
  if (extraPlaceholders.includes(s)) return '';
  return s;
}

function parseUnifiedPinsCell(raw: string, slots: string[]): string[] {
  const txt = cleanExcelPlaceholder(raw);
  if (!txt) return slots.map(() => '');
  const parts = txt
    .split(/[,\n;]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const hasKv = parts.some((p) => p.includes('='));
  if (hasKv) {
    const map = new Map<string, string>();
    for (const p of parts) {
      const i = p.indexOf('=');
      if (i > 0) {
        const k = p.slice(0, i).trim().toUpperCase();
        const v = cleanExcelPlaceholder(p.slice(i + 1));
        if (k) map.set(k, v);
      }
    }
    return slots.map((s) => map.get(s.toUpperCase()) ?? '');
  }
  return slots.map((_, idx) => cleanExcelPlaceholder(parts[idx] ?? ''));
}

function parseUnifiedSpecsCell(raw: string): Record<string, string> {
  const txt = cleanExcelPlaceholder(raw);
  const out: Record<string, string> = {};
  if (!txt) return out;
  const parts = txt.includes(';') ? txt.split(/[;\n]/) : txt.split(/[,\n]/);
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i > 0) {
      const k = p.slice(0, i).trim();
      const v = cleanExcelPlaceholder(p.slice(i + 1));
      if (k && v) out[k] = v;
    }
  }
  return out;
}

function normalizeAlgParamsCell(raw: string): string {
  const txt = cleanExcelPlaceholder(raw);
  if (!txt) return '';
  // 줄바꿈, 세미콜론(;), 쉼표(,) 모두 개별 파라미터 행으로 분리하고 NAME=TYPE도 NAME:TYPE으로 정규화
  const out: string[] = [];
  for (const rawLine of txt.split(/\r?\n/)) {
    for (const seg of rawLine.split(/[;,]/)) {
      let s = seg.trim();
      if (!s) continue;
      // '[소자] vbias=REAL' 처럼 섹션 헤더와 파라미터가 같은 토큰에 붙어있는 경우 분리
      const hdrMatch = s.match(/^(\[(?:소자|테스트|device|test)\])\s*(.*)$/i);
      if (hdrMatch) {
        const hdr = hdrMatch[1].toLowerCase() === '[device]'
          ? '[소자]'
          : hdrMatch[1].toLowerCase() === '[test]'
          ? '[테스트]'
          : hdrMatch[1];
        out.push(hdr);
        s = hdrMatch[2].trim();
        if (!s) continue;
      }
      // 'vbias=REAL' -> 'vbias:REAL' (콜론이 없고 '='가 있을 때)
      if (!s.includes(':') && s.includes('=')) {
        const eqIdx = s.indexOf('=');
        const nm = s.slice(0, eqIdx).trim();
        const ty = s.slice(eqIdx + 1).trim();
        if (nm) out.push(ty ? `${nm}:${ty}` : nm);
        continue;
      }
      out.push(s);
    }
  }
  return out.join('\n');
}

function sdkPrefix(s: string): string {
  return String(s ?? '').split(' / ')[0].trim();
}

/**
 * RFC-4180 호환 TSV / CSV 파서 (엑셀 셀 내부 줄바꿈 Alt+Enter 및 따옴표 이스케이프 지원)
 */
export function parseDelimitedText(rawText: string): string[][] {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  // 구분자 자동 판별: 첫 줄(따옴표 밖)에 탭이 있으면 TSV, 아니면 CSV
  let hasTab = false;
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch === '\t') {
      hasTab = true;
      break;
    } else if (!inQ && (ch === '\n' || ch === '\r')) {
      break;
    }
  }
  const delim = hasTab ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"' && cell.length === 0) {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  // 완전 빈 행 제거
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

/**
 * SheetJS 기반 .xlsx / .csv ArrayBuffer 파서
 * preferredSheetName이 있으면 해당 시트를 우선 선택
 */
export function parseExcelBuffer(
  buffer: ArrayBuffer,
  preferredSheetName?: string
): { sheetName: string; sheetNames: string[]; rows: string[][] } {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetNames = wb.SheetNames;
  let chosen = sheetNames[0] ?? '';
  if (preferredSheetName) {
    const exact = sheetNames.find(
      (n) => n.trim().toLowerCase() === preferredSheetName.trim().toLowerCase()
    );
    if (exact) chosen = exact;
  }
  const ws = wb.Sheets[chosen];
  if (!ws) return { sheetName: chosen, sheetNames, rows: [] };
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    raw: false,
  });
  const rows = rawRows
    .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
    .filter((r) => r.some((c) => c.length > 0));
  return { sheetName: chosen, sheetNames, rows };
}

/**
 * 대상(Type별 DUT / A. Type / B. Category / C. Algorithm)의 표준 컬럼 스펙 생성
 */
export function getImportColumns(
  state: TpState,
  target: ImportTarget
): ImportColumnSpec[] {
  if (target.kind === 'dut') {
    if (target.typeName === 'ALL') {
      return [
        { key: 'module', label: 'module', required: true, aliases: ['모듈'], role: 'base' },
        { key: 'dut', label: 'dut', required: true, aliases: ['dut 이름', 'dut_name'], role: 'base' },
        { key: 'group', label: 'group', aliases: ['그룹', 'grp'], role: 'base' },
        { key: 'type', label: 'type', required: true, aliases: ['타입', 'type_code'], role: 'base' },
        { key: 'subtype', label: 'subtype', aliases: ['서브타입'], role: 'base' },
        { key: 'pins_unified', label: '핀 번호', aliases: ['핀 번호 배정', 'pins', 'pin'], role: 'pin' },
        { key: 'items', label: 'category', aliases: ['categories', 'items', '측정항목'], role: 'category' },
        { key: 'specs_unified', label: '스펙 값', aliases: ['스펙', 'specs', 'spec'], role: 'spec' },
      ];
    }

    const typeDef = state.types.find((t) => t.type === target.typeName);
    const { slots, requiredCount } = getPinSlots(state, target.typeName);
    const dummyDut: TpDut = {
      id: '__tpl__',
      module: '',
      dut: '',
      group: '',
      type: target.typeName,
      subtype: 'DEFAULT',
      pins: [],
      items: typeDef?.categories ?? '',
      specValues: {},
    };
    const specFields = getSpecFieldsForDut(state, dummyDut);

    const cols: ImportColumnSpec[] = [
      { key: 'module', label: 'module', required: true, aliases: ['모듈'], role: 'base' },
      { key: 'dut', label: 'dut', required: true, aliases: ['dut 이름', 'dut_name'], role: 'base' },
      { key: 'group', label: 'group', aliases: ['그룹', 'grp'], role: 'base' },
      { key: 'subtype', label: 'subtype', aliases: ['서브타입'], role: 'base' },
    ];
    slots.forEach((slotName, idx) => {
      cols.push({
        key: `pin:${slotName}`,
        label: slotName,
        required: idx < requiredCount,
        aliases: [slotName.toLowerCase()],
        role: 'pin',
      });
    });
    specFields.forEach((f) => {
      cols.push({
        key: `spec:${f.name}`,
        label: f.unit ? `${f.name}(${f.unit})` : f.name,
        required: f.req,
        aliases: [f.name.toLowerCase()],
        role: 'spec',
      });
    });
    cols.push({
      key: 'items',
      label: 'category',
      aliases: ['categories', 'items', '측정항목'],
      role: 'category',
    });
    return cols;
  }

  if (target.kind === 'type') {
    return [
      { key: 'type', label: 'type', required: true, aliases: ['type_code'] },
      { key: 'subtypes', label: 'subtype', aliases: ['subtypes'] },
      { key: 'pin_order', label: 'pin_order', aliases: ['필수핀', 'pins'] },
      { key: 'optional_pins', label: 'optional_pins', aliases: ['선택핀'] },
      { key: 'categories', label: 'categories', aliases: ['category'] },
      { key: 'specs', label: '스펙', aliases: ['specs', 'spec'] },
    ];
  }

  if (target.kind === 'category') {
    if (target.unifiedParams) {
      return [
        { key: 'item', label: 'category', required: true, aliases: ['item', 'category_code'] },
        { key: 'use_pins', label: '사용 핀', aliases: ['use_pins'] },
        { key: 'required_specs', label: 'required_specs', aliases: ['필수스펙'] },
        { key: 'optional_specs', label: 'optional_specs', aliases: ['선택스펙'] },
        { key: 'algorithm', label: 'algorithm', aliases: ['알고리즘'] },
        { key: 'pin_map', label: '핀 맵핑', aliases: ['pin_map'] },
        {
          key: 'params_input',
          label: '인풋 파라미터',
          aliases: ['params_input', 'input_params', 'input_param', '인풋파라미터', '파라미터', 'params'],
        },
        { key: 'output_map', label: 'output 맵핑', aliases: ['output_map'] },
      ];
    }
    return [
      { key: 'item', label: 'category', required: true, aliases: ['item', 'category_code'] },
      { key: 'use_pins', label: '사용 핀', aliases: ['use_pins'] },
      { key: 'required_specs', label: 'required_specs', aliases: ['필수스펙'] },
      { key: 'optional_specs', label: 'optional_specs', aliases: ['선택스펙'] },
      { key: 'algorithm', label: 'algorithm', aliases: ['알고리즘'] },
      { key: 'pin_map', label: '핀 맵핑', aliases: ['pin_map'] },
      { key: 'params_dev', label: '소자 파라미터', aliases: ['params_dev', '소자파라미터', '테스트소자파라미터'] },
      { key: 'params_test', label: '테스트 파라미터', aliases: ['params_test', '테스트파라미터'] },
      { key: 'output_map', label: 'output 맵핑', aliases: ['output_map'] },
    ];
  }

  return [
    { key: 'algorithm', label: 'algorithm', required: true, aliases: ['algorithm_id'] },
    { key: 'pins', label: 'pin_keys', aliases: ['pins'] },
    { key: 'params', label: '파라미터', aliases: ['params'] },
    { key: 'outputs', label: '출력 키', aliases: ['outputs'] },
  ];
}

function detectHeaderMapping(
  firstRow: string[],
  columns: ImportColumnSpec[]
): { isHeader: boolean; colIndexByKey: Record<string, number> } {
  const colIndexByKey: Record<string, number> = {};
  let matchCount = 0;

  firstRow.forEach((rawCell, idx) => {
    const norm = normalizeHeaderToken(rawCell);
    if (!norm) return;
    const found = columns.find((col) => {
      if (normalizeHeaderToken(col.label) === norm) return true;
      if (normalizeHeaderToken(col.key.replace(/^(pin|spec):/, '')) === norm) return true;
      return (col.aliases ?? []).some((a) => normalizeHeaderToken(a) === norm);
    });
    if (found && colIndexByKey[found.key] === undefined) {
      colIndexByKey[found.key] = idx;
      matchCount++;
    }
  });

  if (matchCount >= 2) {
    return { isHeader: true, colIndexByKey };
  }

  // 헤더가 없으면 표준 컬럼 순서대로 1:1 매핑
  const positional: Record<string, number> = {};
  columns.forEach((col, idx) => {
    positional[col.key] = idx;
  });
  return { isHeader: false, colIndexByKey: positional };
}

/**
 * Type별 또는 전체 모듈(typeName === 'ALL') DUT 행 사전 검증
 * - ALL 모드: 각 행의 type 컬럼을 읽어 행별로 Type/Subtype/Pin/Category/Spec 인터락 검증
 * - lockedModules: 결재중(잠금) 모듈에 속한 행은 즉시 오류로 차단
 */
export function validateDutImport(
  state: TpState,
  typeName: string,
  rawRows: string[][],
  mode: ImportMode,
  options: { autoFillSpecDefaults?: boolean; lockedModules?: Set<string> } = {}
): ImportValidationResult<TpDut> {
  const isAllMode = typeName === 'ALL';
  const columns = getImportColumns(state, { kind: 'dut', typeName });
  if (rawRows.length === 0) {
    return {
      columns,
      headerDetected: false,
      rows: [],
      validCount: 0,
      addCount: 0,
      updateCount: 0,
      warningCount: 0,
      errorCount: 0,
    };
  }

  const { isHeader, colIndexByKey } = detectHeaderMapping(rawRows[0], columns);
  const dataRows = isHeader ? rawRows.slice(1) : rawRows;

  // 엑셀 보기 통합 컬럼(핀 번호 / 스펙 값) 및 ALL 모드용 전체 헤더 맵 자동 감지
  let pinsUnifiedIdx: number | undefined = colIndexByKey['pins_unified'];
  let specsUnifiedIdx: number | undefined = colIndexByKey['specs_unified'];
  const rawHeaderIndex = new Map<string, number>();
  if (isHeader) {
    rawRows[0].forEach((rawCell, ci) => {
      const norm = normalizeHeaderToken(rawCell);
      if (norm && !rawHeaderIndex.has(norm)) {
        rawHeaderIndex.set(norm, ci);
      }
      if (
        pinsUnifiedIdx === undefined &&
        (norm === '핀 번호' || norm === '핀 번호 배정' || norm === 'pins' || norm === 'pin')
      ) {
        pinsUnifiedIdx = ci;
      }
      if (
        specsUnifiedIdx === undefined &&
        (norm === '스펙 값' || norm === '스펙' || norm === 'specs' || norm === 'spec')
      ) {
        specsUnifiedIdx = ci;
      }
    });
  }

  const existingByKey = new Map<string, TpDut>();
  for (const d of state.duts) {
    const k = `${d.module.trim()}|${d.dut.trim()}|${d.group.trim() || 'DEFAULT'}`;
    existingByKey.set(k, d);
  }

  const seenInBatch = new Set<string>();
  const validated: ValidatedImportRow<TpDut>[] = [];

  dataRows.forEach((cells, idx) => {
    const get = (key: string) => {
      const ci = colIndexByKey[key];
      return ci !== undefined ? (cells[ci] ?? '').trim() : '';
    };

    const errors: string[] = [];
    const warnings: string[] = [];

    const moduleName = get('module');
    const dutName = get('dut');
    const groupName = get('group') || 'DEFAULT';
    const rowType = isAllMode ? get('type') : typeName;
    const subtype = get('subtype') || 'DEFAULT';

    if (!moduleName) errors.push('module 미입력');
    if (moduleName && options.lockedModules?.has(moduleName)) {
      errors.push(`결재중 모듈 잠금 (${moduleName}) — 업로드 불가`);
    }
    if (!dutName) errors.push('DUT 이름 미입력');
    else if (/[\s/]/.test(dutName)) errors.push('DUT 이름에 공백/슬래시 불가');

    const typeDef = rowType ? state.types.find((t) => t.type === rowType) : undefined;
    if (!rowType) {
      errors.push('type 미입력');
    } else if (!typeDef) {
      errors.push(`존재하지 않는 Type: ${rowType}`);
    }

    const { slots, requiredCount } = typeDef
      ? getPinSlots(state, rowType)
      : { slots: [] as string[], requiredCount: 0 };
    const allowedSubtypes = typeDef
      ? new Set(getSubtypeOptions(state, rowType))
      : new Set<string>(['DEFAULT']);
    const polOpts = typeDef ? getPolarityOptions(state, rowType) : [];
    const allowedCats = typeDef
      ? new Set(getItemsOfType(state, rowType).map((it) => it.item.trim()))
      : new Set<string>();

    if (typeDef && subtype && !allowedSubtypes.has(subtype)) {
      errors.push(`허용되지 않는 subtype: ${subtype}`);
    }

    const rawPinsArr =
      pinsUnifiedIdx !== undefined
        ? parseUnifiedPinsCell(cells[pinsUnifiedIdx] ?? '', slots)
        : slots.map((slotName) => {
            if (!isAllMode) {
              return cleanExcelPlaceholder(get(`pin:${slotName}`));
            }
            const ci = rawHeaderIndex.get(normalizeHeaderToken(slotName));
            return ci !== undefined ? cleanExcelPlaceholder(cells[ci] ?? '') : '';
          });

    const pins = slots.map((slotName, pIdx) => {
      const val = rawPinsArr[pIdx] ?? '';
      if (pIdx < requiredCount && !val) {
        errors.push(`필수 핀 미입력 (${slotName})`);
      } else if (val && !validPinValue(val)) {
        errors.push(`핀 형식 오류 (${slotName}=${val})`);
      }
      return val;
    });

    const rawItems = cleanExcelPlaceholder(get('items'), ['(미선택)']);
    let itemsCsv = rawItems;
    if (!itemsCsv && typeDef?.categories) {
      itemsCsv = typeDef.categories;
      warnings.push('category 비어있어 기본값 자동 적용');
    } else if (itemsCsv && typeDef) {
      const parsedCats = splitList(itemsCsv);
      const invalidCats = parsedCats.filter((c) => !allowedCats.has(c));
      if (invalidCats.length > 0) {
        errors.push(`이 Type(${rowType})에 없는 category: ${invalidCats.join(', ')}`);
      }
      itemsCsv = parsedCats.join(',');
    }

    const specValues: Record<string, string> =
      specsUnifiedIdx !== undefined
        ? parseUnifiedSpecsCell(cells[specsUnifiedIdx] ?? '')
        : {};
    if (specsUnifiedIdx === undefined) {
      if (!isAllMode) {
        columns
          .filter((c) => c.role === 'spec')
          .forEach((c) => {
            const specName = c.key.slice('spec:'.length);
            const v = cleanExcelPlaceholder(get(c.key));
            if (v) specValues[specName] = v;
          });
      } else if (typeDef) {
        const tmpFields = getSpecFieldsForDut(state, {
          id: '__tmp__',
          module: moduleName,
          dut: dutName,
          group: groupName,
          type: rowType,
          subtype,
          pins,
          items: itemsCsv || typeDef.categories,
          specValues: {},
        });
        for (const f of tmpFields) {
          const ci = rawHeaderIndex.get(normalizeHeaderToken(f.name));
          if (ci !== undefined) {
            const v = cleanExcelPlaceholder(cells[ci] ?? '');
            if (v) specValues[f.name] = v;
          }
        }
      }
    }

    const draftDut: TpDut = {
      id: nextUid('dut'),
      module: moduleName,
      dut: dutName,
      group: groupName,
      type: rowType,
      subtype,
      pins,
      items: itemsCsv,
      specValues,
      rev_no: 0,
    };

    const rawPol = (specValues.polarity ?? '').trim();
    if (rawPol && polOpts.length > 0 && !polOpts.includes(rawPol.toUpperCase())) {
      errors.push(`polarity는 ${polOpts.join('/')}만 가능 (${rawPol})`);
    }

    if (options.autoFillSpecDefaults) {
      draftDut.specValues = fillMissingSpecDefaults(state, draftDut);
    }

    const checkedSpecNames = new Set<string>();
    const reqFields = getSpecFieldsForDut(state, draftDut);
    for (const f of reqFields) {
      checkedSpecNames.add(f.name);
      const val = (draftDut.specValues[f.name] ?? '').trim();
      if (f.name === 'polarity' && polOpts.length > 0) {
        if (!val) {
          errors.push('필수 스펙 미입력 (polarity)');
        } else if (!polOpts.includes(val.toUpperCase())) {
          errors.push(`polarity는 ${polOpts.join('/')}만 가능 (${val})`);
        } else {
          draftDut.specValues.polarity = val.toUpperCase();
        }
      } else {
        if (f.req && !val) {
          errors.push(`필수 스펙 미입력 (${f.name})`);
        } else if (val && KNOWN_NUMERIC_SPECS.has(f.name) && Number.isNaN(Number(val))) {
          errors.push(`숫자 형식 오류 (${f.name}=${val})`);
        }
      }
    }
    // category 오타 등으로 reqFields에 포함되지 않은 입력 스펙도 polarity/숫자 형식 검증
    for (const [k, rawV] of Object.entries(draftDut.specValues)) {
      if (checkedSpecNames.has(k)) continue;
      const val = rawV.trim();
      if (k === 'polarity' && polOpts.length > 0 && val && !polOpts.includes(val.toUpperCase())) {
        errors.push(`polarity는 ${polOpts.join('/')}만 가능 (${val})`);
      } else if (val && KNOWN_NUMERIC_SPECS.has(k) && Number.isNaN(Number(val))) {
        errors.push(`숫자 형식 오류 (${k}=${val})`);
      }
    }

    const compositeKey = `${moduleName}|${dutName}|${groupName}`;
    if (moduleName && dutName) {
      if (seenInBatch.has(compositeKey)) {
        errors.push(`업로드 파일 내 중복 키 (${moduleName}.${dutName}.${groupName})`);
      }
      seenInBatch.add(compositeKey);
    }

    const existing = existingByKey.get(compositeKey);
    let action: 'add' | 'update' | 'error' = 'add';
    if (existing) {
      if (mode === 'append') {
        errors.push(`기존 DUT와 중복 (${moduleName}.${dutName}.${groupName}) — 덮어쓰기 모드 사용`);
      } else if (mode === 'upsert') {
        draftDut.id = existing.id;
        draftDut.rev_no = existing.rev_no ?? 1;
        action = 'update';
      }
    }
    if (errors.length > 0) action = 'error';

    const preview: Record<string, string> = {
      module: moduleName,
      dut: dutName,
      group: groupName,
      type: rowType,
      subtype,
      pins: slots.map((s, i) => `${s}=${pins[i] || '-'}`).join(', ') || '-',
      specs:
        Object.entries(draftDut.specValues)
          .map(([k, v]) => `${k}=${v}`)
          .join('; ') || '-',
      category: itemsCsv || '-',
    };

    validated.push({
      rowIndex: idx + 1,
      key: `${moduleName}.${dutName}.${groupName}`,
      action,
      errors,
      warnings,
      record: draftDut,
      preview,
    });
  });

  const errorCount = validated.filter((r) => r.errors.length > 0).length;
  const addCount = validated.filter((r) => r.action === 'add').length;
  const updateCount = validated.filter((r) => r.action === 'update').length;
  const warningCount = validated.filter(
    (r) => r.errors.length === 0 && r.warnings.length > 0
  ).length;

  return {
    columns,
    headerDetected: isHeader,
    rows: validated,
    validCount: addCount + updateCount,
    addCount,
    updateCount,
    warningCount,
    errorCount,
  };
}

/**
 * 기준정보 (A. Type / B. Category / C. Algorithm) 사전 검증
 */
export function validateMasterImport(
  state: TpState,
  kind: 'type' | 'category' | 'algorithm',
  rawRows: string[][],
  mode: ImportMode,
  options: { lockedKeys?: Set<string>; unifiedParams?: boolean } = {}
): ImportValidationResult<TpType | TpItem | TpAlg> {
  const columns = getImportColumns(
    state,
    kind === 'category'
      ? { kind: 'category', unifiedParams: options.unifiedParams }
      : { kind }
  );
  if (rawRows.length === 0) {
    return {
      columns,
      headerDetected: false,
      rows: [],
      validCount: 0,
      addCount: 0,
      updateCount: 0,
      warningCount: 0,
      errorCount: 0,
    };
  }

  const { isHeader, colIndexByKey } = detectHeaderMapping(rawRows[0], columns);
  const dataRows = isHeader ? rawRows.slice(1) : rawRows;
  const seen = new Set<string>();
  const validated: ValidatedImportRow<TpType | TpItem | TpAlg>[] = [];

  if (kind === 'type') {
    const existingMap = new Map(state.types.map((t) => [t.type.trim(), t]));
    dataRows.forEach((cells, idx) => {
      const get = (k: string) =>
        colIndexByKey[k] !== undefined ? (cells[colIndexByKey[k]] ?? '').trim() : '';
      const errors: string[] = [];
      const warnings: string[] = [];
      const typeCode = get('type');
      if (!typeCode) errors.push('type 이름 미입력');
      else if (seen.has(typeCode)) errors.push(`파일 내 중복 type: ${typeCode}`);
      if (typeCode) seen.add(typeCode);
      if (typeCode && options.lockedKeys?.has(typeCode)) {
        errors.push(`결재중 잠금 (${typeCode}) — 업로드 불가`);
      }

      const existing = existingMap.get(typeCode);
      let action: 'add' | 'update' | 'error' = 'add';
      if (existing) {
        if (mode === 'append') errors.push(`이미 존재하는 type: ${typeCode}`);
        else if (mode === 'upsert') action = 'update';
      }

      const specsNorm = splitList(cleanExcelPlaceholder(get('specs'))).join(', ');
      const hasPol = splitList(specsNorm).includes('polarity');
      const rec: TpType = {
        id: existing && mode === 'upsert' ? existing.id : nextUid('type'),
        type: typeCode,
        subtypes: cleanExcelPlaceholder(get('subtypes')),
        pin_order: splitList(cleanExcelPlaceholder(get('pin_order'), ['미정'])).join(', '),
        optional_pins: splitList(cleanExcelPlaceholder(get('optional_pins'))).join(', '),
        categories: splitList(cleanExcelPlaceholder(get('categories'))).join(', '),
        polarity: existing?.polarity || (hasPol ? 'N/P' : ''),
        specs: specsNorm,
        memo: existing?.memo || '',
        rev_no: existing && mode === 'upsert' ? existing.rev_no ?? 1 : 0,
      };
      if (!rec.pin_order) warnings.push('pin_order 미정');
      if (errors.length > 0) action = 'error';

      validated.push({
        rowIndex: idx + 1,
        key: typeCode || `(행 ${idx + 1})`,
        action,
        errors,
        warnings,
        record: rec,
        preview: {
          type: rec.type,
          subtype: rec.subtypes || '-',
          pin_order: rec.pin_order || '미정',
          categories: rec.categories || '-',
          specs: rec.specs || '-',
        },
      });
    });
  } else if (kind === 'category') {
    const existingMap = new Map(state.items.map((it) => [it.item.trim(), it]));
    const algByKey = new Map(state.algs.map((a) => [a.algorithm.trim(), a]));
    const algSet = new Set(algByKey.keys());

    dataRows.forEach((cells, idx) => {
      const get = (k: string) =>
        colIndexByKey[k] !== undefined ? (cells[colIndexByKey[k]] ?? '').trim() : '';
      const errors: string[] = [];
      const warnings: string[] = [];
      const catCode = get('item');
      if (!catCode) errors.push('category 이름 미입력');
      else if (seen.has(catCode)) errors.push(`파일 내 중복 category: ${catCode}`);
      if (catCode) seen.add(catCode);
      if (catCode && options.lockedKeys?.has(catCode)) {
        errors.push(`결재중 잠금 (${catCode}) — 업로드 불가`);
      }

      const alg = sdkPrefix(get('algorithm'));
      if (alg && !algSet.has(alg)) {
        errors.push(`존재하지 않는 algorithm: ${alg}`);
      } else if (!alg) {
        warnings.push('algorithm 미지정');
      }

      const existing = existingMap.get(catCode);
      let action: 'add' | 'update' | 'error' = 'add';
      if (existing) {
        if (mode === 'append') errors.push(`이미 존재하는 category: ${catCode}`);
        else if (mode === 'upsert') action = 'update';
      }

      const pInput = normalizeMultiLineKv(cleanExcelPlaceholder(get('params_input')));
      const pDev = normalizeMultiLineKv(cleanExcelPlaceholder(get('params_dev')));
      const pTest = normalizeMultiLineKv(cleanExcelPlaceholder(get('params_test')));
      // 통합 '인풋 파라미터' 또는 기존 '소자/테스트 파라미터' 모두 지원 (중복 키 제거 후 병합)
      const mergedParamPairs = new Map<string, string>();
      for (const rawBlock of [pInput, pDev, pTest]) {
        if (!rawBlock) continue;
        for (const [k, v] of kvLines(rawBlock)) {
          if (k) mergedParamPairs.set(k, v);
        }
      }
      const combinedParams = Array.from(mergedParamPairs.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('\n');

      // Algorithm 정의([소자]/[테스트]) 기준 자동 분기 건수 계산 (미리보기 확인용)
      const algDef = algByKey.get(alg);
      const devSet = new Set<string>();
      if (algDef) {
        let dom: 'device' | 'test' = 'test';
        for (const rawLine of (algDef.params ?? '').split(/\r?\n/)) {
          const l = rawLine.trim();
          if (!l) continue;
          if (l === '[소자]' || l.toLowerCase() === '[device]') {
            dom = 'device';
            continue;
          }
          if (l === '[테스트]' || l.toLowerCase() === '[test]') {
            dom = 'test';
            continue;
          }
          const nm = l.split(':')[0]?.trim();
          if (nm && dom === 'device') devSet.add(nm);
        }
      }
      let devCnt = 0;
      let testCnt = 0;
      for (const [k] of mergedParamPairs.entries()) {
        if (devSet.has(k)) devCnt++;
        else testCnt++;
      }

      const rec: TpItem = {
        id: existing && mode === 'upsert' ? existing.id : nextUid('item'),
        item: catCode,
        use_pins: splitList(cleanExcelPlaceholder(get('use_pins'), ['전체'])).join(', '),
        required_specs: splitList(cleanExcelPlaceholder(get('required_specs'))).join(', '),
        optional_specs: splitList(cleanExcelPlaceholder(get('optional_specs'))).join(', '),
        algorithm: alg,
        pin_map: normalizeMultiLineKv(cleanExcelPlaceholder(get('pin_map'))),
        params: combinedParams,
        output_map: normalizeMultiLineKv(cleanExcelPlaceholder(get('output_map'))),
        memo: existing?.memo || '',
        signedParams: existing?.signedParams ?? [],
        rev_no: existing && mode === 'upsert' ? existing.rev_no ?? 1 : 0,
      };
      if (errors.length > 0) action = 'error';

      validated.push({
        rowIndex: idx + 1,
        key: catCode || `(행 ${idx + 1})`,
        action,
        errors,
        warnings,
        record: rec,
        preview: {
          category: rec.item,
          algorithm: rec.algorithm || '-',
          params:
            mergedParamPairs.size > 0
              ? `소자 ${devCnt} · 테스트 ${testCnt}`
              : '-',
          required_specs: rec.required_specs || '-',
        },
      });
    });
  } else {
    const existingMap = new Map(state.algs.map((a) => [a.algorithm.trim(), a]));
    dataRows.forEach((cells, idx) => {
      const get = (k: string) =>
        colIndexByKey[k] !== undefined ? (cells[colIndexByKey[k]] ?? '').trim() : '';
      const errors: string[] = [];
      const warnings: string[] = [];
      const algName = sdkPrefix(get('algorithm'));
      if (!algName) errors.push('algorithm 이름 미입력');
      else if (seen.has(algName)) errors.push(`파일 내 중복 algorithm: ${algName}`);
      if (algName) seen.add(algName);
      if (algName && options.lockedKeys?.has(algName)) {
        errors.push(`결재중 잠금 (${algName}) — 업로드 불가`);
      }

      const existing = existingMap.get(algName);
      let action: 'add' | 'update' | 'error' = 'add';
      if (existing) {
        if (mode === 'append') errors.push(`이미 존재하는 algorithm: ${algName}`);
        else if (mode === 'upsert') action = 'update';
      }

      const rec: TpAlg = {
        id: existing && mode === 'upsert' ? existing.id : nextUid('alg'),
        algorithm: algName,
        pins: splitList(cleanExcelPlaceholder(get('pins'))).join(', '),
        params: normalizeAlgParamsCell(get('params')),
        outputs: splitList(cleanExcelPlaceholder(get('outputs'))).join(', '),
        memo: existing?.memo || '',
        rev_no: existing && mode === 'upsert' ? existing.rev_no ?? 1 : 0,
      };
      if (!rec.outputs) warnings.push('출력 키 비어있음');
      if (errors.length > 0) action = 'error';

      validated.push({
        rowIndex: idx + 1,
        key: algName || `(행 ${idx + 1})`,
        action,
        errors,
        warnings,
        record: rec,
        preview: {
          algorithm: rec.algorithm,
          pin_keys: rec.pins || '-',
          outputs: rec.outputs || '-',
        },
      });
    });
  }

  const errorCount = validated.filter((r) => r.errors.length > 0).length;
  const addCount = validated.filter((r) => r.action === 'add').length;
  const updateCount = validated.filter((r) => r.action === 'update').length;
  const warningCount = validated.filter(
    (r) => r.errors.length === 0 && r.warnings.length > 0
  ).length;

  return {
    columns,
    headerDetected: isHeader,
    rows: validated,
    validCount: addCount + updateCount,
    addCount,
    updateCount,
    warningCount,
    errorCount,
  };
}

export interface AlgFileEntry {
  algorithmName: string;
  content: string;
  fileName?: string;
}

export interface ParsedAlgDefinition {
  algorithm: string;
  pins: string;
  params: string;
  paramsDisplay: string;
  outputs: string;
  terminalList: string[];
  inputParamPairs: Array<{ name: string; type: string }>;
  deviceParamPairs: Array<{ name: string; type: string }>;
  outputList: string[];
}

export function stripAlgExtension(fileName: string): string {
  const base = String(fileName ?? '')
    .split(/[\\/]/)
    .pop() ?? '';
  return base.replace(/\.alg$/i, '').trim();
}

/**
 * 사내 .alg 알고리즘 정의 파일 텍스트 파서
 * - `#` / `$` 주석 줄 무시
 * - 섹션: INPUT, OUTPUT, DEVICE, TERMINAL
 * - INPUT/OUTPUT/DEVICE: `A=B   C` 형태에서 A, B만 추출 (기본값 C 무시)
 * - pin_keys = TERMINAL 항목들 (", " 연결)
 * - 파라미터 = (INPUT 중 TERMINAL 및 token 제외) + DEVICE (", " 요약 + [소자]/[테스트] 구조화 저장)
 * - output = OUTPUT의 A만 (", " 연결)
 */
export function parseAlgFileText(
  algorithmName: string,
  rawText: string
): ParsedAlgDefinition {
  type AlgSection = 'INPUT' | 'OUTPUT' | 'DEVICE' | 'TERMINAL' | null;
  let section: AlgSection = null;

  const rawInputs: Array<{ name: string; type: string }> = [];
  const rawDevices: Array<{ name: string; type: string }> = [];
  const rawOutputs: string[] = [];
  const rawTerminals: string[] = [];

  const seenOut = new Set<string>();
  const seenTerm = new Set<string>();

  for (const rawLine of String(rawText ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#') || line.startsWith('$')) continue;

    // 섹션 헤더 인식 (단독 키워드)
    const upper = line.toUpperCase();
    if (
      upper === 'INPUT' ||
      upper === 'OUTPUT' ||
      upper === 'DEVICE' ||
      upper === 'TERMINAL'
    ) {
      section = upper as AlgSection;
      continue;
    }

    if (!section) continue;

    if (section === 'TERMINAL') {
      // 한 줄에 핀 이름 1개 (뒤에 주석/공백 있으면 첫 토큰만)
      const pin = line.split(/[\s#$]/)[0]?.trim() ?? '';
      if (pin && !seenTerm.has(pin)) {
        seenTerm.add(pin);
        rawTerminals.push(pin);
      }
      continue;
    }

    // INPUT / OUTPUT / DEVICE: A=B   C 형태
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = line.slice(0, eqIdx).trim();
    const afterEq = line.slice(eqIdx + 1).trim();
    // B만 추출 (공백/탭/따옴표 전 첫 토큰)
    const typeToken = afterEq.split(/[\s"']/)[0]?.trim() || 'STRING';
    if (!name) continue;

    if (section === 'OUTPUT') {
      if (!seenOut.has(name)) {
        seenOut.add(name);
        rawOutputs.push(name);
      }
    } else if (section === 'INPUT') {
      rawInputs.push({ name, type: typeToken });
    } else if (section === 'DEVICE') {
      rawDevices.push({ name, type: typeToken });
    }
  }

  // INPUT에서 TERMINAL에 있는 항목 및 token= 제외
  const filteredInputs: Array<{ name: string; type: string }> = [];
  const seenParam = new Set<string>();
  for (const p of rawInputs) {
    if (p.name.toLowerCase() === 'token') continue;
    if (seenTerm.has(p.name)) continue;
    if (seenParam.has(p.name)) continue;
    seenParam.add(p.name);
    filteredInputs.push(p);
  }

  const filteredDevices: Array<{ name: string; type: string }> = [];
  for (const p of rawDevices) {
    if (seenParam.has(p.name)) continue;
    seenParam.add(p.name);
    filteredDevices.push(p);
  }

  // 내부 저장용 params: DEVICE -> [소자], INPUT -> [테스트] (편집 팝오버 및 Category 자동 분기 호환)
  const paramLines: string[] = [];
  if (filteredDevices.length > 0) {
    paramLines.push('[소자]');
    for (const p of filteredDevices) {
      paramLines.push(`${p.name}:${p.type}`);
    }
  }
  if (filteredInputs.length > 0) {
    paramLines.push('[테스트]');
    for (const p of filteredInputs) {
      paramLines.push(`${p.name}:${p.type}`);
    }
  }

  const paramsDisplay = [
    ...filteredInputs.map((p) => `${p.name}=${p.type}`),
    ...filteredDevices.map((p) => `${p.name}=${p.type}`),
  ].join(', ');

  return {
    algorithm: algorithmName.trim(),
    pins: rawTerminals.join(', '),
    params: paramLines.join('\n'),
    paramsDisplay,
    outputs: rawOutputs.join(', '),
    terminalList: rawTerminals,
    inputParamPairs: filteredInputs,
    deviceParamPairs: filteredDevices,
    outputList: rawOutputs,
  };
}

/**
 * .alg 파일(단일 붙여넣기 또는 다중 .alg 첨부) 일괄 사전 검증
 */
export function validateAlgFilesImport(
  state: TpState,
  entries: AlgFileEntry[],
  mode: ImportMode,
  options: { lockedKeys?: Set<string> } = {}
): ImportValidationResult<TpAlg> {
  const columns = getImportColumns(state, { kind: 'algorithm' });
  const existingMap = new Map(state.algs.map((a) => [a.algorithm.trim(), a]));
  const seen = new Set<string>();
  const validated: ValidatedImportRow<TpAlg>[] = [];

  entries.forEach((entry, idx) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const algName = sdkPrefix(entry.algorithmName);
    const parsed = parseAlgFileText(algName, entry.content);

    if (!algName) errors.push('algorithm 이름 미입력');
    else if (seen.has(algName)) errors.push(`업로드 목록 내 중복 algorithm: ${algName}`);
    if (algName) seen.add(algName);
    if (algName && options.lockedKeys?.has(algName)) {
      errors.push(`결재중 잠금 (${algName}) — 업로드 불가`);
    }

    if (
      parsed.terminalList.length === 0 &&
      parsed.inputParamPairs.length === 0 &&
      parsed.deviceParamPairs.length === 0 &&
      parsed.outputList.length === 0
    ) {
      errors.push('INPUT / OUTPUT / DEVICE / TERMINAL 섹션을 찾지 못했습니다');
    }

    const existing = existingMap.get(algName);
    let action: 'add' | 'update' | 'error' = 'add';
    if (existing) {
      if (mode === 'append') errors.push(`이미 존재하는 algorithm: ${algName}`);
      else if (mode === 'upsert') action = 'update';
    }

    if (!parsed.outputs) warnings.push('OUTPUT 비어있음');
    if (errors.length > 0) action = 'error';

    const rec: TpAlg = {
      id: existing && mode === 'upsert' ? existing.id : nextUid('alg'),
      algorithm: algName,
      pins: parsed.pins,
      params: parsed.params,
      outputs: parsed.outputs,
      memo: existing?.memo || '',
      rev_no: existing && mode === 'upsert' ? existing.rev_no ?? 1 : 0,
    };

    validated.push({
      rowIndex: idx + 1,
      key: algName || entry.fileName || `(항목 ${idx + 1})`,
      action,
      errors,
      warnings,
      record: rec,
      preview: {
        algorithm: rec.algorithm || '-',
        pin_keys: rec.pins || '-',
        params: parsed.paramsDisplay || '-',
        outputs: rec.outputs || '-',
      },
    });
  });

  const errorCount = validated.filter((r) => r.errors.length > 0).length;
  const addCount = validated.filter((r) => r.action === 'add').length;
  const updateCount = validated.filter((r) => r.action === 'update').length;
  const warningCount = validated.filter(
    (r) => r.errors.length === 0 && r.warnings.length > 0
  ).length;

  return {
    columns,
    headerDetected: false,
    rows: validated,
    validCount: addCount + updateCount,
    addCount,
    updateCount,
    warningCount,
    errorCount,
  };
}

/**
 * 검증된 DUT 결과를 기존 TpDut[]에 병합 (replace 모드는 선택된 Type의 DUT만 교체)
 */
export function mergeDutImport(
  prev: TpDut[],
  typeName: string,
  result: ImportValidationResult<TpDut>,
  mode: ImportMode,
  skipErrorRows: boolean,
  lockedModules?: Set<string>
): { next: TpDut[]; added: number; updated: number; skipped: number } {
  const usable = result.rows.filter((r) => {
    const mod = (r.record.module ?? '').trim();
    if (mod && lockedModules?.has(mod)) return false;
    return skipErrorRows ? r.errors.length === 0 : true;
  });
  const skipped = result.rows.length - usable.length;

  if (mode === 'replace') {
    if (typeName === 'ALL') {
      // 전체 모듈 모드 replace: 업로드에 포함된 모듈들만 범위 교체 (다른 모듈/잠긴 모듈 보호)
      const touchedModules = new Set(
        usable.map((r) => (r.record.module ?? '').trim()).filter(Boolean)
      );
      const others = prev.filter((d) => {
        const mod = (d.module ?? '').trim();
        if (lockedModules?.has(mod)) return true;
        return !touchedModules.has(mod);
      });
      return {
        next: [...others, ...usable.map((r) => r.record)],
        added: usable.length,
        updated: 0,
        skipped,
      };
    }
    const others = prev.filter((d) => {
      const mod = (d.module ?? '').trim();
      if (lockedModules?.has(mod)) return true;
      return d.type !== typeName;
    });
    return {
      next: [...others, ...usable.map((r) => r.record)],
      added: usable.length,
      updated: 0,
      skipped,
    };
  }

  const next = [...prev];
  let added = 0;
  let updated = 0;
  for (const r of usable) {
    if (r.action === 'update') {
      const idx = next.findIndex((d) => d.id === r.record.id);
      if (idx >= 0) {
        next[idx] = r.record;
        updated++;
        continue;
      }
    }
    next.push(r.record);
    added++;
  }
  return { next, added, updated, skipped };
}

/**
 * 검증된 기준정보 결과를 기존 배열에 병합
 */
export function mergeMasterImport<T extends { id: string }>(
  prev: T[],
  result: ImportValidationResult<T>,
  mode: ImportMode,
  skipErrorRows: boolean,
  lockedKeys?: Set<string>,
  keyOf?: (item: T) => string
): { next: T[]; added: number; updated: number; skipped: number } {
  const usable = result.rows.filter((r) => {
    const k = keyOf ? keyOf(r.record).trim() : r.key.trim();
    if (k && lockedKeys?.has(k)) return false;
    return skipErrorRows ? r.errors.length === 0 : true;
  });
  const skipped = result.rows.length - usable.length;

  if (mode === 'replace') {
    const lockedPreserved =
      lockedKeys && keyOf
        ? prev.filter((item) => lockedKeys.has(keyOf(item).trim()))
        : [];
    return {
      next: [...lockedPreserved, ...usable.map((r) => r.record)],
      added: usable.length,
      updated: 0,
      skipped,
    };
  }

  const next = [...prev];
  let added = 0;
  let updated = 0;
  for (const r of usable) {
    if (r.action === 'update') {
      const idx = next.findIndex((item) => item.id === r.record.id);
      if (idx >= 0) {
        next[idx] = r.record;
        updated++;
        continue;
      }
    }
    next.push(r.record);
    added++;
  }
  return { next, added, updated, skipped };
}

/**
 * 대상별 전용 .xlsx 양식 Workbook 생성 (헤더 + 실제 샘플 2행 포함)
 */
export function buildTemplateWorkbook(
  state: TpState,
  target: ImportTarget
): { wb: XLSX.WorkBook; fileName: string } {
  const cols = getImportColumns(state, target);
  const headers = cols.map((c) => c.label);
  const sampleRows: string[][] = [];

  if (target.kind === 'dut') {
    if (target.typeName === 'ALL') {
      // 기준정보(state.types)에 등록된 모든 Type을 각 1행씩 유효 샘플로 생성
      for (let tIdx = 0; tIdx < state.types.length; tIdx++) {
        const td = state.types[tIdx];
        const existingSample = state.duts.find((d) => d.type === td.type);
        const { slots } = getPinSlots(state, td.type);
        const allowedSubs = getSubtypeOptions(state, td.type);
        const polOpts = getPolarityOptions(state, td.type);

        const samplePins = slots.map((_, pIdx) =>
          existingSample?.pins[pIdx] ? existingSample.pins[pIdx] : String(pIdx + 1)
        );
        const sampleSubtype =
          existingSample?.subtype && allowedSubs.includes(existingSample.subtype)
            ? existingSample.subtype
            : allowedSubs[0] ?? 'DEFAULT';
        const sampleItems = existingSample?.items || td.categories || '';

        const draft: TpDut = {
          id: `__tpl_${tIdx}`,
          module: 'TEG_M02',
          dut: existingSample ? `${existingSample.dut}_NEW` : `${td.type}_01`,
          group: existingSample?.group || 'NOM',
          type: td.type,
          subtype: sampleSubtype,
          pins: samplePins,
          items: sampleItems,
          specValues: { ...(existingSample?.specValues ?? {}) },
        };
        if (polOpts.length > 0 && !draft.specValues.polarity) {
          draft.specValues.polarity = polOpts[0];
        }
        draft.specValues = fillMissingSpecDefaults(state, draft);

        // 기본값이 비어있는 필수 스펙이 남아 있으면 안전한 샘플 값 보강
        for (const f of getSpecFieldsForDut(state, draft)) {
          if (f.req && !(draft.specValues[f.name] ?? '').trim()) {
            draft.specValues[f.name] =
              f.name === 'polarity' && polOpts.length > 0 ? polOpts[0] : '1';
          }
        }

        const pinsStr = slots
          .map((sn, i) => (draft.pins[i] ? `${sn}=${draft.pins[i]}` : ''))
          .filter(Boolean)
          .join(', ');
        const specsStr = Object.entries(draft.specValues)
          .filter(([, v]) => (v ?? '').trim() !== '')
          .map(([k, v]) => `${k}=${v}`)
          .join(', ');

        sampleRows.push([
          draft.module,
          draft.dut,
          draft.group,
          draft.type,
          draft.subtype,
          pinsStr,
          draft.items,
          specsStr,
        ]);
      }
      const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'TestPlan_Modules');
      return { wb, fileName: 'TestPlan_전체모듈_템플릿.xlsx' };
    }

    const samples = state.duts.filter((d) => d.type === target.typeName).slice(0, 2);
    const { slots } = getPinSlots(state, target.typeName);
    for (const d of samples) {
      sampleRows.push(
        cols.map((c) => {
          if (c.key === 'module') return d.module;
          if (c.key === 'dut') return `${d.dut}_NEW`;
          if (c.key === 'group') return d.group;
          if (c.key === 'subtype') return d.subtype || 'DEFAULT';
          if (c.key === 'items') return d.items;
          if (c.key.startsWith('pin:')) {
            const pIdx = slots.indexOf(c.key.slice(4));
            return pIdx >= 0 ? d.pins[pIdx] ?? '' : '';
          }
          if (c.key.startsWith('spec:')) {
            return d.specValues[c.key.slice(5)] ?? '';
          }
          return '';
        })
      );
    }
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, target.typeName.slice(0, 31));
    return { wb, fileName: `testplan_DUT_${target.typeName}_template.xlsx` };
  }

  if (target.kind === 'type') {
    for (const t of state.types.slice(0, 2)) {
      sampleRows.push([
        `${t.type}_NEW`,
        t.subtypes,
        t.pin_order,
        t.optional_pins,
        t.categories,
        t.specs,
      ]);
    }
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Type');
    return { wb, fileName: 'testplan_master_Type_template.xlsx' };
  }

  if (target.kind === 'category') {
    const algByKey = new Map(state.algs.map((a) => [a.algorithm.trim(), a]));
    const getDevParamNames = (algParamsText: string): Set<string> => {
      const devSet = new Set<string>();
      let domain: 'device' | 'test' = 'test';
      for (const rawLine of (algParamsText ?? '').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line === '[소자]' || line.toLowerCase() === '[device]') {
          domain = 'device';
          continue;
        }
        if (line === '[테스트]' || line.toLowerCase() === '[test]') {
          domain = 'test';
          continue;
        }
        const name = line.split(':')[0]?.trim();
        if (name && domain === 'device') devSet.add(name);
      }
      return devSet;
    };

    const preferredCodes = ['IOFF', 'VT', 'IDSAT', 'RS2T', 'STAIRVBD'];
    const picked: TpItem[] = [];
    for (const code of preferredCodes) {
      const found = state.items.find((it) => it.item.trim() === code);
      if (found) picked.push(found);
    }
    if (picked.length < 5) {
      for (const it of state.items) {
        if (picked.length >= 5) break;
        if (!picked.some((p) => p.id === it.id)) picked.push(it);
      }
    }

    if (target.unifiedParams) {
      const unifiedHeaders = cols.map((c) => c.label);
      for (const it of picked) {
        sampleRows.push([
          `${it.item}_NEW`,
          it.use_pins,
          it.required_specs,
          it.optional_specs,
          it.algorithm,
          it.pin_map,
          it.params,
          it.output_map,
        ]);
      }
      const ws = XLSX.utils.aoa_to_sheet([unifiedHeaders, ...sampleRows]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Category');
      return { wb, fileName: 'testplan_master_Category_unified_template.xlsx' };
    }

    // 기존 소자/테스트 2열 분리 양식 (params_input 제외)
    const splitHeaders = cols
      .filter((c) => c.key !== 'params_input')
      .map((c) => c.label);
    for (const it of picked) {
      const alg = algByKey.get(it.algorithm.trim());
      const devNames = getDevParamNames(alg?.params ?? '');
      const pairs = kvLines(it.params);
      const devStr = pairs
        .filter(([k]) => devNames.has(k))
        .map(([k, v]) => `${k}=${v}`)
        .join('\n');
      const testStr = pairs
        .filter(([k]) => !devNames.has(k))
        .map(([k, v]) => `${k}=${v}`)
        .join('\n');

      sampleRows.push([
        `${it.item}_NEW`,
        it.use_pins,
        it.required_specs,
        it.optional_specs,
        it.algorithm,
        it.pin_map,
        devStr,
        testStr,
        it.output_map,
      ]);
    }
    const ws = XLSX.utils.aoa_to_sheet([splitHeaders, ...sampleRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Category');
    return { wb, fileName: 'testplan_master_Category_template.xlsx' };
  }

  for (const a of state.algs.slice(0, 2)) {
    sampleRows.push([`${a.algorithm}_new`, a.pins, a.params, a.outputs]);
  }
  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Algorithm');
  return { wb, fileName: 'testplan_master_Algorithm_template.xlsx' };
}

export function downloadImportTemplate(state: TpState, target: ImportTarget): void {
  const { wb, fileName } = buildTemplateWorkbook(state, target);
  XLSX.writeFile(wb, fileName);
}
