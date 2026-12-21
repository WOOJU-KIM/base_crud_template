import rawSeedData from './seedData.json';
import type {
  BuildPlanResult,
  FinalPlanRow,
  DutValidationInfo,
  PlanErrorMeta,
  PlanOutput,
  PlanRow,
  SpecFieldDef,
  TpAlg,
  TpDut,
  TpItem,
  TpSpec,
  TpState,
  TpType,
} from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SEED: any = rawSeedData;

let uidCounter = 1;
export function nextUid(prefix = 'tp'): string {
  return `${prefix}-${uidCounter++}-${Math.random().toString(36).slice(2, 6)}`;
}

export function splitList(s?: string | null): string[] {
  return String(s ?? '')
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function uniqStrings(arr: string[]): string[] {
  return Array.from(new Set(arr));
}

/** 오류 문자열은 그대로 유지하면서 위치 메타를 병행 기록한다. */
function pushPlanError(
  errs: string[],
  errMeta: PlanErrorMeta[],
  message: string,
  meta: Omit<PlanErrorMeta, 'message'>
): void {
  if (!errs.includes(message)) errs.push(message);
  const entry: PlanErrorMeta = { message, ...meta };
  const exists = errMeta.some(
    (m) =>
      m.message === entry.message &&
      m.scope === entry.scope &&
      m.category === entry.category &&
      m.algorithm === entry.algorithm &&
      m.field === entry.field
  );
  if (!exists) errMeta.push(entry);
}

function uniqPlanErrors(
  errs: string[],
  errMeta: PlanErrorMeta[]
): { errs: string[]; errMeta: PlanErrorMeta[] } {
  const uniqErrs = uniqStrings(errs);
  const seen = new Set<string>();
  const uniqMeta = errMeta.filter((m) => {
    if (!uniqErrs.includes(m.message)) return false;
    const key = [m.message, m.scope, m.category ?? '', m.algorithm ?? '', m.field ?? ''].join('\0');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { errs: uniqErrs, errMeta: uniqMeta };
}

export function kvLines(text?: string | null): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  String(text ?? '')
    .split(/\r?\n/)
    .forEach((line) => {
      const idx = line.indexOf('=');
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k) out.push([k, v]);
      }
    });
  return out;
}

export function parseKV(s?: string | null): Record<string, string> {
  const o: Record<string, string> = {};
  String(s ?? '')
    .split(/[;\n]/)
    .forEach((part) => {
      const i = part.indexOf('=');
      if (i > 0) {
        const k = part.slice(0, i).trim();
        const v = part.slice(i + 1).trim();
        if (k) o[k] = v;
      }
    });
  return o;
}

export function parseMapReversed(text?: string | null): Record<string, string> {
  const o: Record<string, string> = {};
  kvLines(text).forEach(([k, v]) => {
    o[v] = k;
  });
  return o;
}

const DUMMY_DEFAULTS: Record<string, string> = {
  i_comp: '0.001',
  vstart: '0',
  vstep: '0.1',
  vstop: '2',
};

interface RawAlgParam {
  name: string;
  type: string;
  domain: 'device' | 'test';
  signed: boolean;
}

function sdkNameOf(k: string): string {
  return String(k || '').split(' / ')[0].trim();
}

function splitKeyList(t: string): string[] {
  return String(t || '')
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function parseRawAlgParams(text: string): RawAlgParam[] {
  let dom: 'device' | 'test' = 'test';
  const out: RawAlgParam[] = [];
  String(text || '')
    .split(/\r?\n/)
    .forEach((raw) => {
      const l = raw.trim();
      if (!l) return;
      if (l === '[소자]') {
        dom = 'device';
        return;
      }
      if (l === '[테스트]') {
        dom = 'test';
        return;
      }
      const i = l.indexOf(':');
      const nm = (i > 0 ? l.slice(0, i) : l).trim();
      const rest = i > 0 ? l.slice(i + 1).split(':') : [''];
      const ty = (rest[0] || '').trim() || 'STRING';
      if (nm) {
        out.push({
          name: nm,
          type: ty,
          domain: dom,
          signed: (rest[1] || '').trim() === '±',
        });
      }
    });
  return out;
}

function serializeRawAlgParams(ps: RawAlgParam[]): string {
  const out: string[] = [];
  const groups: Array<{ domain: 'device' | 'test'; header: string }> = [
    { domain: 'device', header: '[소자]' },
    { domain: 'test', header: '[테스트]' },
  ];
  for (const g of groups) {
    const list = ps.filter((p) => p.domain === g.domain);
    if (list.length > 0) {
      out.push(g.header);
      for (const p of list) {
        out.push(`${p.name}:${p.type}${p.signed ? ':±' : ''}`);
      }
    }
  }
  return out.join('\n');
}

function majorityOf(arr: string[]): string {
  const counts: Record<string, number> = {};
  let best = arr[0] ?? '';
  for (const x of arr) {
    counts[x] = (counts[x] ?? 0) + 1;
    if (counts[x] > (counts[best] ?? 0)) best = x;
  }
  return best;
}

export function createInitialState(): TpState {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const types: TpType[] = (SEED.types ?? []).map((t: any, idx: number) => ({
    id: `type-${idx + 1}`,
    type: String(t.type ?? ''),
    subtypes: String(t.subtypes ?? ''),
    pin_order: String(t.pin_order ?? ''),
    optional_pins: String(t.optional_pins ?? ''),
    categories: String(t.categories ?? ''),
    polarity: String(t.polarity ?? ''),
    specs: String(t.specs ?? ''),
    memo: String(t.memo ?? ''),
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawAlgs: any[] = SEED.algs ?? [];
  const rawAlgByExact = new Map<string, typeof rawAlgs[number]>();
  for (const a of rawAlgs) {
    const key = String(a.algorithm ?? '').trim();
    if (key && !rawAlgByExact.has(key)) rawAlgByExact.set(key, a);
  }

  // normV19: SDK algorithm(슬래시 앞부분) 단위로 병합하여 1행으로 정규화
  const sdkOrder: string[] = [];
  const bySdk = new Map<string, typeof rawAlgs>();
  for (const a of rawAlgs) {
    const sdk = sdkNameOf(String(a.algorithm ?? ''));
    if (!sdk) continue;
    if (!bySdk.has(sdk)) {
      bySdk.set(sdk, []);
      sdkOrder.push(sdk);
    }
    bySdk.get(sdk)!.push(a);
  }

  const algs: TpAlg[] = sdkOrder.map((sdk, idx) => {
    const rows = bySdk.get(sdk) ?? [];
    const names: string[] = [];
    const info: Record<string, { types: string[]; doms: string[] }> = {};
    const pins: string[] = [];
    const outs: string[] = [];
    for (const r of rows) {
      for (const p of parseRawAlgParams(String(r.params ?? ''))) {
        if (!info[p.name]) {
          info[p.name] = { types: [], doms: [] };
          names.push(p.name);
        }
        info[p.name].types.push(p.type);
        info[p.name].doms.push(p.domain);
      }
      for (const k of splitKeyList(String(r.pin_keys ?? r.pins ?? ''))) {
        if (!pins.includes(k)) pins.push(k);
      }
      for (const k of splitKeyList(String(r.outputs ?? ''))) {
        if (!outs.includes(k)) outs.push(k);
      }
    }
    const mergedParams: RawAlgParam[] = names.map((n) => ({
      name: n,
      type: majorityOf(info[n].types),
      domain: majorityOf(info[n].doms) as 'device' | 'test',
      signed: false,
    }));
    return {
      id: `alg-${idx + 1}`,
      algorithm: sdk,
      pins: pins.join(', '),
      params: serializeRawAlgParams(mergedParams),
      outputs: outs.join(', '),
      memo: String(rows[0]?.memo ?? ''),
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items: TpItem[] = (SEED.items ?? []).map((it: any, idx: number) => {
    const origAlgKey = String(it.algorithm ?? '').trim();
    const srcAlg = rawAlgByExact.get(origAlgKey);
    const signedFromSrc = srcAlg
      ? parseRawAlgParams(String(srcAlg.params ?? ''))
          .filter((p) => p.signed)
          .map((p) => p.name)
      : [];
    const signedParams =
      Array.isArray(it._sg) && it._sg.length > 0 ? [...it._sg] : signedFromSrc;
    return {
      id: `item-${idx + 1}`,
      item: String(it.item ?? ''),
      use_pins: String(it.use_pins ?? ''),
      required_specs: String(it.required_specs ?? ''),
      optional_specs: String(it.optional_specs ?? ''),
      algorithm: sdkNameOf(origAlgKey),
      params: String(it.params ?? ''),
      pin_map: String(it.pin_map ?? ''),
      output_map: String(it.output_map ?? ''),
      memo: String(it.memo ?? ''),
      signedParams,
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const specs: TpSpec[] = (SEED.specs ?? []).map((s: any, idx: number) => ({
    id: `spec-${idx + 1}`,
    name: String(s.name ?? ''),
    unit: String(s.unit ?? ''),
    def: String(s.def ?? ''),
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const duts: TpDut[] = (SEED.duts ?? []).map((d: any, idx: number) => {
    const sv: Record<string, string> = {};
    if (d.sv && typeof d.sv === 'object') {
      Object.entries(d.sv).forEach(([k, v]) => {
        sv[k] = String(v ?? '');
      });
    } else if (d.spec) {
      Object.assign(sv, parseKV(d.spec));
    }
    if (d.pol && !sv.polarity) {
      sv.polarity = String(d.pol);
    }
    return {
      id: `dut-${idx + 1}`,
      module: String(d.module ?? ''),
      dut: String(d.dut ?? ''),
      group: String(d.group ?? 'DEFAULT'),
      type: String(d.type ?? ''),
      subtype: String(d.subtype ?? 'DEFAULT') || 'DEFAULT',
      pins: Array.isArray(d.pins) ? d.pins.map((p: unknown) => String(p ?? '')) : [],
      items: String(d.items ?? ''),
      specValues: sv,
    };
  });

  return { types, items, algs, specs, duts };
}

export function findTypeDef(state: TpState, typeName: string): TpType | null {
  const t = typeName.trim();
  return state.types.find((x) => x.type.trim() === t) ?? null;
}

export function getItemsOfType(state: TpState, typeName: string): TpItem[] {
  const td = findTypeDef(state, typeName);
  if (!td) return [];
  const names = splitList(td.categories);
  const out: TpItem[] = [];
  for (const name of names) {
    const found = state.items.find((it) => it.item.trim() === name);
    if (found) out.push(found);
  }
  return out;
}

export function getPinSlots(state: TpState, typeName: string): {
  slots: string[];
  requiredCount: number;
} {
  const td = findTypeDef(state, typeName);
  if (!td) return { slots: [], requiredCount: 0 };
  const req = splitList(td.pin_order);
  const opt = splitList(td.optional_pins);
  return { slots: [...req, ...opt], requiredCount: req.length };
}

export function getPolarityOptions(state: TpState, typeName: string): string[] {
  const td = findTypeDef(state, typeName);
  return td ? splitList(td.polarity.replace(/\//g, ',')) : [];
}

export function getSubtypeOptions(state: TpState, typeName: string): string[] {
  const td = findTypeDef(state, typeName);
  return ['DEFAULT', ...(td ? splitList(td.subtypes) : [])];
}

export function getSpecDefault(state: TpState, specName: string): string {
  const found = state.specs.find((s) => s.name.trim() === specName);
  if (found && found.def.trim() !== '') return found.def.trim();
  return specName in DUMMY_DEFAULTS ? DUMMY_DEFAULTS[specName] : '1';
}

export function getSpecFieldsForDut(
  state: TpState,
  dut: TpDut
): SpecFieldDef[] {
  const td = findTypeDef(state, dut.type);
  const want = splitList(dut.items);
  const activeItems = getItemsOfType(state, dut.type).filter((i) =>
    want.includes(i.item.trim())
  );

  const reqSet = new Set<string>();
  activeItems.forEach((i) => {
    splitList(i.required_specs).forEach((k) => reqSet.add(k));
  });

  const unitMap: Record<string, string> = {};
  state.specs.forEach((s) => {
    const n = s.name.trim();
    const u = s.unit.trim();
    if (n && u && !unitMap[n]) unitMap[n] = u;
  });

  const out: SpecFieldDef[] = [];
  const seen = new Set<string>();

  if (getPolarityOptions(state, dut.type).length > 0) {
    out.push({ name: 'polarity', req: true, unit: '' });
    seen.add('polarity');
  }
  if (td) {
    splitList(td.specs).forEach((k) => {
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ name: k, req: reqSet.has(k), unit: unitMap[k] ?? '' });
    });
  }
  return out;
}

export function fillMissingSpecDefaults(
  state: TpState,
  dut: TpDut
): Record<string, string> {
  const next = { ...dut.specValues };
  const fields = getSpecFieldsForDut(state, dut);
  for (const f of fields) {
    if (!f.req || f.name === 'polarity') continue;
    if (String(next[f.name] ?? '').trim() === '') {
      next[f.name] = getSpecDefault(state, f.name);
    }
  }
  const polOpts = getPolarityOptions(state, dut.type);
  if (polOpts.length > 0 && !polOpts.includes(String(next.polarity ?? '').trim())) {
    next.polarity = polOpts[0];
  }
  return next;
}

interface ParsedAlgParam {
  name: string;
  type: string;
  domain: string;
  signed: boolean;
}

function parseAlgParams(alg: TpAlg | null, item: TpItem): ParsedAlgParam[] {
  if (!alg) return [];
  const signedSet = new Set(item.signedParams ?? []);
  const out: ParsedAlgParam[] = [];
  String(alg.params ?? '')
    .split(/\r?\n/)
    .forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      // Formats like "VD_LIN : REAL [device] ±" or "VD_LIN=REAL:device"
      const parts = trimmed.split(/[:|]/).map((x) => x.trim());
      const name = parts[0]?.replace(/[±\s].*$/, '').trim() ?? '';
      if (!name) return;
      const rest = trimmed.slice(name.length);
      const typeMatch = rest.match(/\b(REAL_LIST|REAL|INTEGER|NUM_STRING|STRING)\b/);
      const domainMatch = rest.match(/\b(device|test)\b/i);
      const isSigned = trimmed.includes('±') || signedSet.has(name);
      out.push({
        name,
        type: typeMatch ? typeMatch[1] : 'STRING',
        domain: domainMatch ? domainMatch[1].toLowerCase() : 'test',
        signed: isSigned,
      });
    });
  return out;
}

function r12(x: number): number {
  return Number(Number(x).toPrecision(12));
}

function toNum(v: unknown): number | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const exprFnCache = new Map<string, (...args: number[]) => unknown>();

function evalExpr(expr: string, vars: Record<string, number>): number {
  if (!/^[\w\s.+\-*/()]*$/.test(expr)) {
    throw new Error(`허용되지 않는 수식 문자 포함`);
  }
  const names = Object.keys(vars);
  const vals = names.map((k) => vars[k]);
  const cacheKey = `${names.join(',')}|${expr}`;
  let fn = exprFnCache.get(cacheKey);
  if (!fn) {
    // eslint-disable-next-line no-new-func
    fn = new Function(...names, `return (${expr});`) as (...args: number[]) => unknown;
    if (exprFnCache.size > 4096) exprFnCache.clear();
    exprFnCache.set(cacheKey, fn);
  }
  let res: unknown;
  try {
    res = fn(...vals);
  } catch (err) {
    if (err instanceof ReferenceError) {
      const m = err.message.match(/^(\w+)\s+is not defined/);
      throw new Error(
        m
          ? `스펙 변수 '${m[1]}' 값 없음 또는 숫자 아님`
          : `미정의 변수 참조 (${err.message})`
      );
    }
    throw new Error(err instanceof Error ? err.message : '수식 실행 오류');
  }
  if (typeof res !== 'number' || !Number.isFinite(res)) {
    throw new Error(`결과가 유효한 숫자가 아님 (${String(res)})`);
  }
  return res;
}

function formatTyped(ptype: string, v: string | number): string | number {
  if (ptype === 'REAL' && typeof v === 'number') return r12(v);
  if (ptype === 'INTEGER' && typeof v === 'number') return Math.round(v);
  if (ptype === 'NUM_STRING' && typeof v === 'number') {
    const s = String(r12(v));
    return s === '-0' ? '0' : s;
  }
  return String(v);
}

/**
 * STRING 파라미터 값 안의 변수명(Category required_specs에 설정된 스펙명)을
 * Test Plan 스펙값으로 치환한다.
 * - 따옴표 안 형식(토큰 순서·개수)은 그대로 유지하고, 소문자 변수 토큰만
 *   값으로 교체하며, 숫자 등 나머지 토큰은 원문 그대로 둔다.
 * - `GEOMETRY="width 0 length 0 num"` + width=0.14, length=33, num=0.11
 *   → `"0.14 0 33 0 0.11"` (5개 토큰 유지, 변수명 없이 값만 대입)
 * - 단독 변수 `vdd` / `"vdd"` → 스펙값 자체
 * required_specs에 없는 토큰은 리터럴로 보고 그대로 둔다.
 * 변수인데 스펙값이 없으면 오류를 던져 계산 실패로 잡는다.
 */
function substituteStringParamVars(
  expr: string,
  requiredSpecs: string[],
  specValues: Record<string, string>
): string {
  if (requiredSpecs.length === 0) return expr;
  const specByLower = new Map<string, string>();
  Object.entries(specValues).forEach(([k, v]) => {
    const val = String(v ?? '').trim();
    if (val) specByLower.set(k.trim().toLowerCase(), val);
  });
  const reqByLower = new Map<string, string>();
  requiredSpecs.forEach((k) => {
    const name = k.trim();
    if (name) reqByLower.set(name.toLowerCase(), name);
  });
  if (reqByLower.size === 0) return expr;
  // 토큰 단위 교체: 소문자 변수 토큰만 값으로 바꾸고, 숫자·기타 토큰과
  // 공백 등 형식은 원문 그대로 둔다 (토큰 개수·순서 유지).
  return expr.replace(/(?<![\w.])([A-Za-z_]\w*)/g, (whole, token: string) => {
    const reqName = reqByLower.get(token.toLowerCase());
    // 변수명은 required_specs 표기 그대로이거나 소문자일 때만 변수로 본다.
    if (!reqName || (token !== reqName && token !== token.toLowerCase())) {
      return whole;
    }
    const val = specByLower.get(token.toLowerCase());
    if (val === undefined) {
      throw new Error(`스펙 변수 '${reqName}' 값 없음`);
    }
    return val;
  });
}

/**
 * self 참조 형식: self."카테고리"[i_target=숫자].출력핀
 * - i_target이 없으면 대괄호 없이 self."카테고리".출력핀도 허용한다.
 * - 카테고리는 쌍따옴표 유·무 모두 허용: self.VT[...] / self."VT"[...]
 * - 출력핀은 output_map 오른쪽 값(VTLIN 등)을 쓴다.
 * 예: self.VT[i_target=100E-9].VTLIN / self.VT.VTLIN
 * Algorithm 타입이 REAL이어도 이 형식을 만족하면 숫자 평가를 건너뛰고
 * 통과시킨다 (다른 측정값을 가져다 쓰는 참조). 최종 Test Plan을 만들 때
 * 같은 모듈·DUT·그룹·타입 안에서 참조 카테고리 행을 찾고, i_target이
 * 있으면 그 값이 같은 행을 골라, 점 뒤 출력핀(output_map 오른쪽 값)이
 * 매칭되는 row의 item_out에 언더바 그룹을 붙인 값으로 치환한다.
 * 즉 `DUT~출력_그룹` 형태이며 그룹이 DEFAULT여도 `_DEFAULT`가 붙는다
 * (예: TPL033_1FET_RP_PD~VTLIN_DEFAULT). 매칭되는 행이 없으면 오류다.
 */
const SELF_REF_RE =
  /^self\.("[^"]+"|[A-Za-z_]\w*)(?:\[i_target=([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\])?\.([A-Za-z_]\w*)$/;

function isSelfRefExpr(expr: string): boolean {
  return /^\s*self\./.test(expr);
}

interface ParsedSelfRef {
  category: string;
  iTarget: number | null;
  iTargetText: string;
  output: string;
}

function parseSelfRef(ref: string): ParsedSelfRef | null {
  const match = SELF_REF_RE.exec(ref.trim());
  if (!match) return null;
  return {
    category: match[1].replace(/^"|"$/g, '').trim(),
    iTarget: match[2] ? Number(match[2]) : null,
    iTargetText: match[2] ?? '',
    output: match[3],
  };
}

/** self 참조 형식을 검사하고, 참조 카테고리가 기준정보에 있으면 원문을 반환한다. */
function validateSelfRef(ref: string, categoryNames: Set<string>): string {
  const trimmed = ref.trim();
  const parsed = parseSelfRef(trimmed);
  if (!parsed) {
    throw new Error(
      'self 참조 형식 오류: self."카테고리"[i_target=숫자].출력핀 또는 self."카테고리".출력핀 형식이어야 함'
    );
  }
  if (!categoryNames.has(parsed.category)) {
    throw new Error(
      `self 참조 오류: 카테고리 '${parsed.category}'가 기준정보에 없음`
    );
  }
  return trimmed;
}

function sameITarget(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-18, Math.abs(b) * 1e-9);
}

/**
 * params 식이 단일 스펙 변수이고 그 스펙값이 self 참조이면 그 값을 반환한다.
 * 예: Category params VSTART=vstart + 스펙 vstart=self.VBD.BV
 * 스펙 이름은 대소문자를 구분하지 않는다 (변수 연결과 같은 규칙).
 */
function selfRefFromSpecVar(
  expr: string,
  specValues: Record<string, string>
): string | null {
  const varName = expr.trim();
  if (!/^[A-Za-z_]\w*$/.test(varName)) return null;
  const entry = Object.entries(specValues).find(
    ([k, v]) =>
      k.trim().toLowerCase() === varName.toLowerCase() &&
      isSelfRefExpr(String(v ?? ''))
  );
  return entry ? String(entry[1]).trim() : null;
}

function validPin(p: string): boolean {
  return /^[1-9]\d*(_[1-9]\d*)*$/.test(p);
}

function makeOutputName(dut: string, code: string, group: string): string {
  return group === 'DEFAULT' ? `${dut}~${code}` : `${dut}~${code}_${group}`;
}

export function buildTestplan(state: TpState): BuildPlanResult {
  const rows: PlanRow[] = [];
  const dutInfoMap: Record<string, DutValidationInfo> = {};
  const seenDutKeys = new Set<string>();

  // Pre-index master data once per buildTestplan call (avoids O(N*M) scans for 2,000+ DUTs)
  interface TypeMeta {
    td: TpType | null;
    slots: string[];
    requiredCount: number;
    polOpts: string[];
    typeItems: TpItem[];
    pinOrderList: string[];
    typeSpecsList: string[];
  }
  const typeCache = new Map<string, TypeMeta>();
  const getTypeMeta = (typeName: string): TypeMeta => {
    const existing = typeCache.get(typeName);
    if (existing) return existing;
    const td = findTypeDef(state, typeName);
    const { slots, requiredCount } = getPinSlots(state, typeName);
    const polOpts = getPolarityOptions(state, typeName);
    const typeItems = getItemsOfType(state, typeName);
    const created: TypeMeta = {
      td,
      slots,
      requiredCount,
      polOpts,
      typeItems,
      pinOrderList: td ? splitList(td.pin_order) : [],
      typeSpecsList: td ? splitList(td.specs) : [],
    };
    typeCache.set(typeName, created);
    return created;
  };

  const algByName = new Map<string, TpAlg>();
  for (const a of state.algs) {
    const k = a.algorithm.trim();
    if (k && !algByName.has(k)) algByName.set(k, a);
  }

  const categoryNames = new Set(
    state.items.map((it) => it.item.trim()).filter(Boolean)
  );

  const itemMetaCache = new Map<
    string,
    {
      alg: TpAlg | null;
      sdkAlg: string;
      usePins: string[] | null;
      pmap: Record<string, string>;
      plist: Array<[string, string]>;
      cpMap: Map<string, ParsedAlgParam>;
      outputPairs: Array<[string, string]>;
      reqSpecs: string[];
    }
  >();
  for (const it of state.items) {
    const alg = algByName.get(it.algorithm.trim()) ?? null;
    const cpMap = new Map<string, ParsedAlgParam>();
    parseAlgParams(alg, it).forEach((p) => cpMap.set(p.name, p));
    itemMetaCache.set(it.id, {
      alg,
      sdkAlg: alg ? alg.algorithm.split(' / ')[0].trim() : '',
      usePins: it.use_pins.trim() ? splitList(it.use_pins) : null,
      pmap: parseMapReversed(it.pin_map),
      plist: kvLines(it.params),
      cpMap,
      outputPairs: kvLines(it.output_map),
      reqSpecs: splitList(it.required_specs),
    });
  }

  state.duts.forEach((d) => {
    const errs: string[] = [];
    const errMeta: PlanErrorMeta[] = [];
    const warns: string[] = [];
    const moduleName = d.module.trim();
    const dutName = d.dut.trim();
    const groupName = d.group.trim() || 'DEFAULT';
    const typeName = d.type.trim();
    const sub = d.subtype.trim() || 'DEFAULT';

    if (!moduleName) pushPlanError(errs, errMeta, '[DUT] module 미입력', { scope: 'dut', field: 'module' });
    if (!dutName) pushPlanError(errs, errMeta, '[DUT] DUT 이름 미입력', { scope: 'dut', field: 'dut' });
    if (/[~`\r\n]/.test(dutName + moduleName + groupName)) {
      pushPlanError(errs, errMeta, '[DUT] 이름에 금지 문자(~, `, 줄바꿈) 포함', {
        scope: 'dut',
        field: 'dut',
      });
    }

    const dk = `${moduleName}\0${dutName}\0${groupName}\0${typeName}\0${sub}`;
    if (dutName) {
      if (seenDutKeys.has(dk)) {
        pushPlanError(
          errs,
          errMeta,
          `[DUT] 중복 키 (${moduleName}.${dutName}.${groupName}.${typeName}.${sub})`,
          { scope: 'dut', field: 'dut' }
        );
      }
      seenDutKeys.add(dk);
    }

    const tmeta = getTypeMeta(typeName);
    const { td, slots, requiredCount, polOpts, typeItems, pinOrderList, typeSpecsList } = tmeta;
    const pol = String(d.specValues.polarity ?? '').trim();

    const want = splitList(d.items);
    const wantSet = new Set(want);
    const selectedItems = td
      ? typeItems.filter((it) => wantSet.has(it.item.trim()))
      : [];

    if (!typeName) {
      pushPlanError(errs, errMeta, '[Type] type 미지정', { scope: 'type', field: 'type' });
    } else if (!td) {
      pushPlanError(errs, errMeta, `[Type:${typeName}] 기준정보(Type)에 등록되지 않음`, {
        scope: 'type',
        field: 'type',
      });
    } else {
      if (requiredCount === 0) warns.push(`[Type:${typeName}] pin_order 미정`);
      for (let i = 0; i < slots.length; i++) {
        const pv = (d.pins[i] ?? '').trim();
        if (i < requiredCount && !pv) {
          pushPlanError(
            errs,
            errMeta,
            `[DUT · Type:${typeName}] 필수 핀 미입력 (${slots[i]})`,
            { scope: 'dut', field: slots[i] }
          );
        } else if (pv && !validPin(pv)) {
          pushPlanError(
            errs,
            errMeta,
            `[DUT · Type:${typeName}] 핀 형식 오류 (${slots[i]}=${pv})`,
            { scope: 'dut', field: slots[i] }
          );
        }
      }

      const usedPinSlot = new Map<string, string>();
      for (let i = 0; i < slots.length; i++) {
        const rawP = (d.pins[i] ?? '').trim();
        if (!rawP) continue;
        const parts = rawP.split('_');
        for (const p of parts) {
          if (!p) continue;
          const prevSlot = usedPinSlot.get(p);
          if (prevSlot) {
            const dupMsg = `[DUT] 핀 번호 중복 (${p}: ${prevSlot} ↔ ${slots[i]})`;
            pushPlanError(errs, errMeta, dupMsg, { scope: 'dut', field: slots[i] });
          } else {
            usedPinSlot.set(p, slots[i]);
          }
        }
      }

      if (polOpts.length > 0 && !polOpts.includes(pol)) {
        pushPlanError(
          errs,
          errMeta,
          `[DUT · Type:${typeName}] polarity 오류 (입력: '${pol || '미입력'}', 허용: ${polOpts.join('/')})`,
          { scope: 'dut', field: 'polarity' }
        );
      }

      const reqBySpec = new Map<string, string[]>();
      for (const it of selectedItems) {
        const im = itemMetaCache.get(it.id);
        if (im) {
          for (const rk of im.reqSpecs) {
            const list = reqBySpec.get(rk) ?? [];
            list.push(it.item.trim());
            reqBySpec.set(rk, list);
          }
        }
      }
      const missingSpecs: string[] = [];
      const missingSpecMeta: Array<{ spec: string; categories: string[] }> = [];
      for (const k of typeSpecsList) {
        if (!reqBySpec.has(k) || k === 'polarity') continue;
        if (String(d.specValues[k] ?? '').trim() !== '') continue;
        const cats = reqBySpec.get(k) ?? [];
        missingSpecs.push(`${k}(Category:${cats.slice(0, 2).join(',')})`);
        missingSpecMeta.push({ spec: k, categories: cats });
      }
      if (missingSpecs.length > 0) {
        const message = `[DUT] 필수 스펙 미입력: ${missingSpecs.join(', ')}`;
        for (const missing of missingSpecMeta) {
          if (missing.categories.length === 0) {
            pushPlanError(errs, errMeta, message, {
              scope: 'dut',
              field: missing.spec,
            });
          } else {
            for (const category of missing.categories) {
              pushPlanError(errs, errMeta, message, {
                scope: 'dut',
                category,
                field: missing.spec,
              });
            }
          }
        }
      }
    }

    dutInfoMap[d.id] = { errs: [...errs], errMeta: [...errMeta], warns: [...warns], errorRowCount: 0 };

    if (!td) {
      rows.push({
        id: `plan-${d.id}-err`,
        seq: 0,
        dutId: d.id,
        item_key: `${moduleName}.${dutName}.${groupName}.`,
        module: moduleName,
        dut: dutName,
        group: groupName,
        dut_type: typeName,
        subtype: d.subtype === 'DEFAULT' ? null : d.subtype,
        polarity: pol,
        meas_code: '',
        sdk_algorithm: '',
        outputs: [],
        pins: {},
        params: {},
        resolved_values: {},
        param_owners: {},
        errs: [...errs],
        errMeta: [...errMeta],
        warns: [],
        notes: [],
      });
      return;
    }

    // Build numeric variables map for expression evaluation
    const vars: Record<string, number> = { sign: pol === 'P' ? -1 : 1 };
    Object.entries(d.specValues).forEach(([k, v]) => {
      const n = toNum(v);
      if (n !== null && /^[A-Za-z_]\w*$/.test(k)) {
        vars[k.toLowerCase()] = n;
      }
    });

    selectedItems.forEach((it) => {
      const re = [...errs];
      const reMeta = [...errMeta];
      const rw = [...warns];
      const rn: string[] = [];
      const measCode = it.item.trim();
      const rowVars = vars;
      const im = itemMetaCache.get(it.id);

      const ipins = im?.usePins ?? pinOrderList;
      const pmap = im?.pmap ?? {};
      const rvPins: Record<string, string | number> = {};
      const rvParams: Record<string, string | number> = {};
      const owners: Record<string, string> = {};

      ipins.forEach((pinName) => {
        const algPinKey = pmap[pinName];
        if (!algPinKey) {
          // Type 옵션 핀은 Category 사용 핀에 있어도 Algorithm에 없을 수 있어
          // pin_map 매핑이 없으면 오류로 잡지 않는다.
          const slotIndex = slots.indexOf(pinName);
          if (slotIndex >= requiredCount && slotIndex >= 0) return;
          pushPlanError(
            re,
            reMeta,
            `[Category:${measCode}] 핀 맵핑(pin_map) 없음: '${pinName}'`,
            { scope: 'category', category: measCode, field: pinName }
          );
          return;
        }
        const si = slots.indexOf(pinName);
        if (si < 0) {
          pushPlanError(
            re,
            reMeta,
            `[Category:${measCode} ↔ Type:${typeName}] 핀 이름 불일치: '${pinName}' (Type 핀: ${slots.join(', ') || '없음'})`,
            { scope: 'category', category: measCode, field: pinName }
          );
          return;
        }
        const val = (d.pins[si] ?? '').trim();
        if (!val) return;
        rvPins[algPinKey] = val.replace(/_/g, ' ');
      });

      const alg = im?.alg ?? null;
      const algLabel = it.algorithm.trim() || '(미지정)';
      const plist = im?.plist ?? [];
      const cpMap = im?.cpMap ?? new Map<string, ParsedAlgParam>();
      if (plist.length === 0) {
        Object.entries(d.specValues).forEach(([k, v]) => {
          if (k === 'polarity' || !String(v).trim()) return;
          const n = toNum(v);
          rvParams[k] = n === null ? String(v).trim() : n;
          owners[k] = 'device';
        });
        if (pol) {
          rvParams.polarity = pol;
          owners.polarity = 'device';
        }
        rn.push('기본 스펙 직접 전달');
      } else {
        plist.forEach(([name, defExpr]) => {
          const cp = cpMap.get(name);
          const ptype = cp ? cp.type : 'STRING';
          const sg = cp?.signed ? vars.sign : 1;
          try {
            if (
              ptype !== 'STRING' &&
              ptype !== 'REAL_LIST' &&
              /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s+[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/.test(
                defExpr
              )
            ) {
              // 두 값 상수는 뺄셈 식으로 조용히 해석하지 않고 계산 실패로 잡는다.
              throw new Error('두 값 입력은 허용되지 않음');
            }
            const selfRef =
              ptype === 'REAL'
                ? isSelfRefExpr(defExpr)
                  ? defExpr.trim()
                  : selfRefFromSpecVar(defExpr, d.specValues)
                : null;
            if (selfRef !== null) {
              // REAL이어도 self 참조 형식을 만족하면 숫자 평가를 건너뛰고
              // 통과시킨다 (부호 곱셈도 적용하지 않음). 실제 item_out
              // 치환은 모든 행을 만든 뒤 self 참조 치환 패스에서 한다.
              // params 식이 단일 스펙 변수이고 그 스펙값이 self 참조인
              // 경우(VSTART=vstart + vstart=self.VBD.BV)도 같다.
              rvParams[name] = validateSelfRef(selfRef, categoryNames);
            } else if (ptype === 'REAL_LIST') {
              rvParams[name] = splitList(defExpr)
                .map((x) => {
                  const n = toNum(x);
                  const val = n !== null ? n : evalExpr(x, rowVars);
                  return String(formatTyped('REAL', val * sg));
                })
                .join(',');
            } else if (ptype === 'STRING') {
              // 값 안의 소문자 변수명(required_specs)은 Test Plan 스펙값으로 치환한다.
              rvParams[name] = substituteStringParamVars(
                defExpr,
                im?.reqSpecs ?? splitList(it.required_specs),
                d.specValues
              );
            } else {
              const n = toNum(defExpr);
              const val = n !== null ? n : evalExpr(defExpr, rowVars);
              rvParams[name] = formatTyped(ptype, val * sg);
            }
            owners[name] = cp ? cp.domain : 'test';
          } catch (e) {
            const msg = e instanceof Error ? e.message : '계산 오류';
            // 식이 참조한 스펙 변수를 오류 메타에 실어, 모달에서 Type specs
            // 선언과 Test Plan 스펙 값까지 한 사슬로 강조해 보여준다.
            // 숫자 뒤에 붙은 지수 표기(1e-7의 e)는 변수로 보지 않는다.
            const specNames = [
              ...typeSpecsList,
              ...Object.keys(d.specValues),
              ...splitList(it.required_specs),
              ...splitList(it.optional_specs),
            ];
            const specFields = Array.from(
              new Set(
                (defExpr.match(/(?<![\w.])[A-Za-z_]\w*/g) ?? [])
                  .filter((token) => token.toLowerCase() !== 'sign')
                  .map(
                    (token) =>
                      specNames.find(
                        (spec) =>
                          spec.trim().toLowerCase() === token.toLowerCase()
                      ) ?? token
                  )
              )
            );
            pushPlanError(
              re,
              reMeta,
              `[Category:${measCode} · Algorithm:${algLabel}] 인자 '${name}'(${ptype}) 계산 실패: 식='${defExpr}' (${msg})`,
              {
                scope: 'algorithm',
                category: measCode,
                algorithm: algLabel,
                field: name,
                specFields,
              }
            );
          }
        });
      }

      // 변수 연결: Category params에 명시 줄이 없어도, Algorithm 파라미터와
      // 이름이 대소문자만 다른 Test Plan 스펙이 있으면 그 값을 연결한다.
      // 예: Algorithm ABC:REAL + 스펙 abc=1 → ABC: 1. 명시 params가 항상 우선이다.
      const explicitParams = new Set(
        plist.map(([name]) => name.trim().toLowerCase())
      );
      cpMap.forEach((cp) => {
        const name = cp.name.trim();
        const key = name.toLowerCase();
        if (
          !/^[A-Za-z_]\w*$/.test(name) ||
          explicitParams.has(key) ||
          Object.prototype.hasOwnProperty.call(rvParams, name)
        ) {
          return;
        }
        const specEntry = Object.entries(d.specValues).find(
          ([k, v]) =>
            k.trim().toLowerCase() === key && String(v).trim() !== ''
        );
        const sg = cp.signed ? vars.sign : 1;
        if (
          cp.type === 'REAL' &&
          specEntry &&
          isSelfRefExpr(String(specEntry[1]))
        ) {
          // 스펙값이 self 참조이면 숫자가 아니라 vars에 없어 조용히
          // 누락되던 경로다. 명시 params와 같은 규칙으로 검사해 통과시키고,
          // 형식 오류·없는 카테고리명은 오류로 잡는다.
          try {
            rvParams[name] = validateSelfRef(
              String(specEntry[1]),
              categoryNames
            );
            owners[name] = cp.domain;
          } catch (e) {
            const msg = e instanceof Error ? e.message : '계산 오류';
            pushPlanError(
              re,
              reMeta,
              `[Category:${measCode} · Algorithm:${algLabel}] 인자 '${name}'(${cp.type}) 계산 실패: 식='${String(specEntry[1]).trim()}' (${msg})`,
              {
                scope: 'algorithm',
                category: measCode,
                algorithm: algLabel,
                field: name,
                specFields: [specEntry[0].trim()],
              }
            );
          }
          return;
        }
        if (cp.type === 'STRING') {
          if (!specEntry) return;
          rvParams[name] = String(specEntry[1]).trim();
        } else if (cp.type === 'REAL_LIST') {
          if (!specEntry) return;
          const nums = splitList(String(specEntry[1])).map((x) => toNum(x));
          if (nums.length === 0 || nums.some((n) => n === null)) return;
          rvParams[name] = nums
            .map((n) => String(formatTyped('REAL', (n as number) * sg)))
            .join(',');
        } else {
          const val = rowVars[key];
          if (val === undefined) return;
          rvParams[name] = formatTyped(cp.type, val * sg);
        }
        owners[name] = cp.domain;
      });

      const outputs: PlanOutput[] = (im?.outputPairs ?? []).map(
        ([sourceKey, code]) => ({
          code,
          name: makeOutputName(dutName, code, groupName),
          source_key: sourceKey,
          enabled: true,
        })
      );

      if (outputs.length === 0) {
        pushPlanError(re, reMeta, `[Category:${measCode}] 출력 맵핑(output_map) 없음`, {
          scope: 'category',
          category: measCode,
          field: 'output_map',
        });
      }
      if (!alg) {
        pushPlanError(
          re,
          reMeta,
          `[Algorithm] Category '${measCode}'의 Algorithm '${algLabel}'이 기준정보에 없음`,
          {
            scope: 'algorithm',
            category: measCode,
            algorithm: algLabel,
            field: 'algorithm',
          }
        );
      }

      const sdkAlg = im?.sdkAlg ?? '';

      const uniqErrors = uniqPlanErrors(re, reMeta);
      rows.push({
        id: `plan-${d.id}-${measCode}`,
        seq: 0,
        dutId: d.id,
        item_key: `${moduleName}.${dutName}.${groupName}.${measCode}`,
        module: moduleName,
        dut: dutName,
        group: groupName,
        dut_type: typeName,
        subtype: sub === 'DEFAULT' ? null : sub,
        polarity: pol,
        meas_code: measCode,
        sdk_algorithm: sdkAlg,
        outputs,
        pins: rvPins,
        params: rvParams,
        resolved_values: { ...rvPins, ...rvParams },
        param_owners: owners,
        errs: uniqErrors.errs,
        errMeta: uniqErrors.errMeta,
        warns: uniqStrings(rw),
        notes: rn,
      });
    });
  });

  // self 참조 치환: params의 self."카테고리"[i_target=숫자].출력핀을
  // 같은 모듈·DUT·그룹·타입 안에서 참조 카테고리 행을 찾아, i_target이
  // 있으면 그 값이 같은 행을 고르고, 점 뒤 출력핀(output_map 오른쪽 값)이
  // 매칭되는 row의 item_out에 언더바 그룹을 붙인 값(`DUT~출력_그룹`,
  // 그룹 DEFAULT여도 `_DEFAULT` 포함)으로 바꾼다.
  // i_target이 없으면 i_target 조건 없이 매칭한다.
  // 대상 행의 i_target은 스펙 i_target과 params I_TARGET 둘 다 본다
  // (VT처럼 I_TARGET=i_target*width/length로 스케일되는 경우가 있다).
  // 매칭되는 행이 없으면 오류로 잡고 해당 params 값은 빼낸다.
  const specITargetByDutId = new Map<string, number>();
  for (const d of state.duts) {
    for (const [k, v] of Object.entries(d.specValues)) {
      if (k.trim().toLowerCase() === 'i_target') {
        const n = toNum(v);
        if (n !== null) specITargetByDutId.set(d.id, n);
      }
    }
  }
  interface SelfRefCandidate {
    itemOut: string;
    iTargets: number[];
  }
  const selfRefIndex = new Map<string, SelfRefCandidate[]>();
  for (const r of rows) {
    const iTargets: number[] = [];
    const specITarget = specITargetByDutId.get(r.dutId);
    if (specITarget !== undefined) iTargets.push(specITarget);
    for (const [k, v] of Object.entries(r.params)) {
      if (k.trim().toLowerCase() === 'i_target') {
        const n = typeof v === 'number' ? v : toNum(v);
        if (n !== null && !iTargets.some((x) => sameITarget(x, n))) {
          iTargets.push(n);
        }
      }
    }
    for (const o of r.outputs) {
      const key = [r.module, r.dut, r.group, r.dut_type, r.meas_code, o.code].join('\0');
      const list = selfRefIndex.get(key) ?? [];
      // item_out에 언더바 그룹을 붙인다. item_out이 이미 `_그룹`으로
      // 끝나면 그대로 두고, 그룹 DEFAULT라 접미사가 없으면 `_DEFAULT`를 붙인다.
      const itemOut = o.name.endsWith(`_${r.group}`)
        ? o.name
        : `${o.name}_${r.group}`;
      list.push({ itemOut, iTargets });
      selfRefIndex.set(key, list);
    }
  }
  for (const r of rows) {
    for (const [name, value] of Object.entries(r.params)) {
      if (typeof value !== 'string' || !isSelfRefExpr(value)) continue;
      const parsed = parseSelfRef(value);
      let resolved: string | null = null;
      let failMsg = '';
      if (!parsed) {
        failMsg =
          'self 참조 형식 오류: self."카테고리"[i_target=숫자].출력핀 또는 self."카테고리".출력핀 형식이어야 함';
      } else if (!categoryNames.has(parsed.category)) {
        failMsg = `self 참조 오류: 카테고리 '${parsed.category}'가 기준정보에 없음`;
      } else {
        const key = [r.module, r.dut, r.group, r.dut_type, parsed.category, parsed.output].join('\0');
        const candidates = selfRefIndex.get(key) ?? [];
        const matched =
          parsed.iTarget === null
            ? candidates[0]
            : candidates.find((c) =>
                c.iTargets.some((x) => sameITarget(x, parsed.iTarget as number))
              );
        if (matched) {
          resolved = matched.itemOut;
        } else {
          failMsg =
            `self 참조 오류: 같은 모듈·DUT·그룹·타입에서 카테고리 '${parsed.category}' ` +
            `출력 '${parsed.output}' 행을 찾을 수 없음` +
            (parsed.iTarget === null ? '' : ` (i_target=${parsed.iTargetText})`);
        }
      }
      if (resolved !== null) {
        r.params[name] = resolved;
        r.resolved_values[name] = resolved;
      } else {
        delete r.params[name];
        delete r.resolved_values[name];
        pushPlanError(
          r.errs,
          r.errMeta,
          `[Category:${r.meas_code} · Algorithm:${r.sdk_algorithm || '(미지정)'}] 인자 '${name}' 계산 실패: 식='${value.trim()}' (${failMsg})`,
          {
            scope: 'algorithm',
            category: r.meas_code,
            algorithm: r.sdk_algorithm || '(미지정)',
            field: name,
          }
        );
      }
    }
  }

  let okCount = 0;
  let errCount = 0;
  let warnCount = 0;

  rows.forEach((r, idx) => {
    r.seq = idx + 1;
    if (r.errs.length > 0) {
      errCount++;
      if (dutInfoMap[r.dutId]) dutInfoMap[r.dutId].errorRowCount++;
    } else if (r.warns.length > 0) {
      warnCount++;
    } else {
      okCount++;
    }
  });

  return { rows, dutInfoMap, okCount, errCount, warnCount };
}

/** k=v, k=v 표기 (최종 Test Plan params 컬럼·CSV·JSON 공용) */
export function formatKvMap(map: Record<string, string | number>): string {
  return Object.entries(map)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
}

/** k="v", k="v" 표기 — pins 값은 항상 쌍따옴표 안에 넣는다 (최종 Test Plan pins 컬럼·CSV·JSON 공용) */
export function formatPinsMap(map: Record<string, string | number>): string {
  return Object.entries(map)
    .map(([k, v]) => `${k}="${v}"`)
    .join(', ');
}

/**
 * 최종 Test Plan 행 펼침: 내부 계산 행(DUT × Category)은 그대로 두고,
 * 표시·내보내기 경계에서 outputs 1개당 1행으로 펼친다.
 * outputs가 비어 오류인 행은 item_out/output_slot 빈칸으로 1행 남긴다.
 */
export function expandFinalPlanRows(plan: BuildPlanResult): FinalPlanRow[] {
  const out: FinalPlanRow[] = [];
  for (const r of plan.rows) {
    const base = {
      module: r.module,
      dut: r.dut,
      group: r.group,
      type: r.dut_type,
      category: r.meas_code,
      algorithm: r.sdk_algorithm,
      variant: '',
      pins: r.pins,
      params: r.params,
    };
    if (r.outputs.length === 0) {
      out.push({ id: `${r.id}-out-none`, ...base, item_out: '', output_slot: '' });
    } else {
      r.outputs.forEach((o, i) => {
        out.push({
          id: `${r.id}-out-${i}-${o.source_key}`,
          ...base,
          item_out: o.name,
          output_slot: o.source_key,
        });
      });
    }
  }
  return out;
}

export function buildItemsJsonPayload(plan: BuildPlanResult) {
  return {
    schema: 'testplan_items/2',
    items: expandFinalPlanRows(plan).map((r) => ({
      module: r.module,
      dut: r.dut,
      group: r.group,
      type: r.type,
      category: r.category,
      algorithm: r.algorithm,
      item_out: r.item_out,
      output_slot: r.output_slot,
      variant: r.variant,
      pins: formatPinsMap(r.pins),
      params: formatKvMap(r.params),
    })),
  };
}

export function buildBundleJsonPayload(state: TpState, plan: BuildPlanResult) {
  const typesObj: Record<string, unknown> = {};
  state.types.forEach((t) => {
    typesObj[t.type] = {
      pin_order: splitList(t.pin_order),
      optional_pins: splitList(t.optional_pins),
      categories: splitList(t.categories),
      polarity: t.polarity,
      specs: splitList(t.specs),
    };
  });
  return {
    schema: 'testplan_items_bundle/2',
    testplan_items: buildItemsJsonPayload(plan),
    type_catalog: {
      schema: 'type_catalog/1',
      types: typesObj,
    },
  };
}

export function buildPlanCsv(plan: BuildPlanResult): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return /[",\r\n]/.test(s) ? `"${s}"` : s;
  };
  const header = [
    'module',
    'dut',
    'group',
    'type',
    'category',
    'algorithm',
    'item_out',
    'output_slot',
    'variant',
    'pins',
    'params',
  ].join(',');
  const body = expandFinalPlanRows(plan).map((r) =>
    [
      r.module,
      r.dut,
      r.group,
      r.type,
      r.category,
      r.algorithm,
      r.item_out,
      r.output_slot,
      r.variant,
      formatPinsMap(r.pins),
      formatKvMap(r.params),
    ]
      .map(esc)
      .join(',')
  );
  return [header, ...body].join('\n');
}

export function triggerFileDownload(
  filename: string,
  content: string,
  mime = 'application/json;charset=utf-8'
) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
