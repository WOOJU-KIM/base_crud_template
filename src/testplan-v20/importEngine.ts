import * as XLSX from 'xlsx';
import {
  fillMissingSpecDefaults,
  getItemsOfType,
  getPinSlots,
  getPolarityOptions,
  getSpecFieldsForDut,
  getSubtypeOptions,
  nextUid,
  splitList,
} from './engine';
import type { TpAlg, TpDut, TpItem, TpState, TpType } from './types';

export type ImportMode = 'append' | 'upsert' | 'replace';

export type ImportTarget =
  | { kind: 'dut'; typeName: string }
  | { kind: 'type' }
  | { kind: 'category' }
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
  if (txt.includes('\n')) return txt;
  if (txt.includes(';')) {
    return txt
      .split(';')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
  }
  return txt;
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
    return [
      { key: 'item', label: 'category', required: true, aliases: ['item', 'category_code'] },
      { key: 'use_pins', label: '사용 핀', aliases: ['use_pins'] },
      { key: 'required_specs', label: 'required_specs', aliases: ['필수스펙'] },
      { key: 'optional_specs', label: 'optional_specs', aliases: ['선택스펙'] },
      { key: 'algorithm', label: 'algorithm', aliases: ['알고리즘'] },
      { key: 'pin_map', label: '핀 맵핑', aliases: ['pin_map'] },
      { key: 'params_dev', label: '소자 파라미터', aliases: ['params_dev', 'params'] },
      { key: 'params_test', label: '테스트 파라미터', aliases: ['params_test'] },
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
 * Type별 DUT 행 사전 검증
 */
export function validateDutImport(
  state: TpState,
  typeName: string,
  rawRows: string[][],
  mode: ImportMode,
  options: { autoFillSpecDefaults?: boolean } = {}
): ImportValidationResult<TpDut> {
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

  // 엑셀 보기 통합 컬럼(핀 번호 / 스펙 값) 자동 감지
  let pinsUnifiedIdx: number | undefined;
  let specsUnifiedIdx: number | undefined;
  if (isHeader) {
    rawRows[0].forEach((rawCell, ci) => {
      const norm = normalizeHeaderToken(rawCell);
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

  const typeDef = state.types.find((t) => t.type === typeName);
  const { slots, requiredCount } = getPinSlots(state, typeName);
  const allowedSubtypes = new Set(getSubtypeOptions(state, typeName));
  const polOpts = getPolarityOptions(state, typeName);
  const allowedCats = new Set(getItemsOfType(state, typeName).map((it) => it.item.trim()));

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
    const subtype = get('subtype') || 'DEFAULT';

    if (!moduleName) errors.push('module 미입력');
    if (!dutName) errors.push('DUT 이름 미입력');
    else if (/[\s/]/.test(dutName)) errors.push('DUT 이름에 공백/슬래시 불가');

    if (!typeDef) {
      errors.push(`존재하지 않는 Type: ${typeName}`);
    }
    if (subtype && !allowedSubtypes.has(subtype)) {
      errors.push(`허용되지 않는 subtype: ${subtype}`);
    }

    const rawPinsArr =
      pinsUnifiedIdx !== undefined
        ? parseUnifiedPinsCell(cells[pinsUnifiedIdx] ?? '', slots)
        : slots.map((slotName) => cleanExcelPlaceholder(get(`pin:${slotName}`)));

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
    } else if (itemsCsv) {
      const parsedCats = splitList(itemsCsv);
      const invalidCats = parsedCats.filter((c) => !allowedCats.has(c));
      if (invalidCats.length > 0) {
        errors.push(`이 Type에 없는 category: ${invalidCats.join(', ')}`);
      }
      itemsCsv = parsedCats.join(',');
    }

    const specValues: Record<string, string> =
      specsUnifiedIdx !== undefined
        ? parseUnifiedSpecsCell(cells[specsUnifiedIdx] ?? '')
        : {};
    if (specsUnifiedIdx === undefined) {
      columns
        .filter((c) => c.role === 'spec')
        .forEach((c) => {
          const specName = c.key.slice('spec:'.length);
          const v = cleanExcelPlaceholder(get(c.key));
          if (v) specValues[specName] = v;
        });
    }

    const draftDut: TpDut = {
      id: nextUid('dut'),
      module: moduleName,
      dut: dutName,
      group: groupName,
      type: typeName,
      subtype,
      pins,
      items: itemsCsv,
      specValues,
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
        action = 'update';
      }
    }
    if (errors.length > 0) action = 'error';

    const preview: Record<string, string> = {
      module: moduleName,
      dut: dutName,
      group: groupName,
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
  mode: ImportMode
): ImportValidationResult<TpType | TpItem | TpAlg> {
  const columns = getImportColumns(state, { kind });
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
    const algSet = new Set(state.algs.map((a) => a.algorithm.trim()));

    dataRows.forEach((cells, idx) => {
      const get = (k: string) =>
        colIndexByKey[k] !== undefined ? (cells[colIndexByKey[k]] ?? '').trim() : '';
      const errors: string[] = [];
      const warnings: string[] = [];
      const catCode = get('item');
      if (!catCode) errors.push('category 이름 미입력');
      else if (seen.has(catCode)) errors.push(`파일 내 중복 category: ${catCode}`);
      if (catCode) seen.add(catCode);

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

      const pDev = normalizeMultiLineKv(cleanExcelPlaceholder(get('params_dev')));
      const pTest = normalizeMultiLineKv(cleanExcelPlaceholder(get('params_test')));
      const combinedParams = [pDev, pTest].filter(Boolean).join('\n');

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
          required_specs: rec.required_specs || '-',
          optional_specs: rec.optional_specs || '-',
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

/**
 * 검증된 DUT 결과를 기존 TpDut[]에 병합 (replace 모드는 선택된 Type의 DUT만 교체)
 */
export function mergeDutImport(
  prev: TpDut[],
  typeName: string,
  result: ImportValidationResult<TpDut>,
  mode: ImportMode,
  skipErrorRows: boolean
): { next: TpDut[]; added: number; updated: number; skipped: number } {
  const usable = result.rows.filter((r) =>
    skipErrorRows ? r.errors.length === 0 : true
  );
  const skipped = result.rows.length - usable.length;

  if (mode === 'replace') {
    const others = prev.filter((d) => d.type !== typeName);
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
  skipErrorRows: boolean
): { next: T[]; added: number; updated: number; skipped: number } {
  const usable = result.rows.filter((r) =>
    skipErrorRows ? r.errors.length === 0 : true
  );
  const skipped = result.rows.length - usable.length;

  if (mode === 'replace') {
    return {
      next: usable.map((r) => r.record),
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
    for (const it of state.items.slice(0, 2)) {
      sampleRows.push([
        `${it.item}_NEW`,
        it.use_pins,
        it.required_specs,
        it.optional_specs,
        it.algorithm,
        it.pin_map,
        it.params,
        '',
        it.output_map,
      ]);
    }
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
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
