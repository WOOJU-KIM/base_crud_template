/**
 * 메인 DC 측정 현황 — 시뮬레이션 데이터와 순수 집계/필터 함수.
 * DC 공정(테스터·프로버) 기준이며, 화면은 라인(DC 1/2/3라인) 탭으로
 * 한 라인을 골라 본다. 온도(상온/고온/저온/Retest)는 그룹 기준이 아니라
 * 설비·lot의 속성(process)으로만 남는다.
 *
 * 설비가 100대 단위라 손으로 나열하지 않고 시드 고정 생성기로 만든다.
 * 같은 시드면 항상 같은 데이터라 화면 숫자가 흔들리지 않는다.
 * 실제 MES 연동 시 generateLine() 결과를 API 응답으로 교체하면 되고,
 * 요약·제품별 대기·큐·상세 후속 lot은 전부 이 데이터에서 계산하므로
 * 서로 어긋날 수 없다.
 */

export type EquipmentStatus = 'running' | 'idle' | 'maintenance' | 'error';
export type EquipmentType = 'prober' | 'tester' | 'inspection';

export interface LotInfo {
  lotId: string;
  product: string;
  device: string;
  wafersTotal: number;
  wafersDone: number;
  startedAt: string;
  eta: string; // 종료 예정 시각 (홀드 중이면 '홀드 중')
  remainMin: number; // 남은 시간(분), 홀드면 999
  testItem: string; // DC Test 항목 (예: VT · IDD)
  minPerWafer: number; // wafer 1매당 예상 Test 시간(분)
  estTestMin: number; // lot 전체 예상 Test 시간(분, 셋업 포함)
}

export type AlarmActionStatus = '대기' | '분석중' | '진행중' | '부품대기';

export interface AlarmInfo {
  code: string;
  elapsedMin: number; // 기준 시각(07:51) 기준 경과 분
  owner: string; // 담당자 (시뮬레이션)
  actionStatus: AlarmActionStatus;
}

export interface EquipmentLog {
  time: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  msg: string;
}

export interface Equipment {
  id: string;
  name: string;
  type: EquipmentType;
  /** 소속 라인 (그룹핑 기준, 예: DC 1라인) */
  line: string;
  /** 측정 구간 속성 (예: 상온 DC · 25℃) — 그룹핑 기준 아님 */
  process: string;
  status: EquipmentStatus;
  lot?: LotInfo;
  note?: string; // 에러 / 점검 / 대기 사유
  since?: string; // 에러·점검·대기 시작 시각
  holdLot?: boolean;
  oee: number; // 설비 종합효율 %
  alarm?: AlarmInfo; // 에러 설비만
  logs: EquipmentLog[];
}

export interface WaitingLot {
  lotId: string;
  product: string;
  device: string;
  wafers: number;
  equipId: string; // 투입 예정 설비
  waitMin: number;
  priority: '긴급' | '우선' | '일반';
  state: '대기' | '이송중' | '보류';
  line: string; // 투입 예정 설비의 소속 라인
  process: string; // 투입 예정 설비의 측정 구간 (온도 속성)
  testItem: string; // DC Test 항목
  minPerWafer: number; // wafer 1매당 예상 Test 시간(분)
  setupMin: number; // 셋업·온도 안정화 시간(분)
  estTestMin: number; // 예상 Test 시간(분) = setupMin + wafers × minPerWafer
}

export interface HandoverMemo {
  time: string;
  from: string; // 예: 야간조
  text: string;
}

export interface LineData {
  id: string;
  label: string;
  equipment: Equipment[];
  waiting: WaitingLot[];
  /** 오늘 생산 목표 / 완료 (wafer) */
  production: { targetLots: number; doneLots: number };
  /** 오늘 수율(%)과 목표 수율(%) */
  yieldToday: number;
  yieldTarget: number;
  /** 제품별 오늘 수율(%) */
  productYield: Record<string, number>;
  handover: HandoverMemo[];
}

/* ---------- 시드 고정 난수 ---------- */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 제품 풀 ---------- */

interface ProductSpec {
  product: string;
  devices: string[];
  wafers: number;
  /** Full DC 기준 wafer 1매당 Test 시간(분) */
  minPerWafer: number;
}

const PRODUCTS: ProductSpec[] = [
  { product: 'AURORA AP', devices: ['AURORA-X2 · 4nm', 'AURORA-X2 · 4nm · Rev.D'], wafers: 25, minPerWafer: 6.3 },
  { product: 'NOVA DRAM', devices: ['NOVA-16 · 1b nm', 'NOVA-16 · 1b nm · Rev.B'], wafers: 25, minPerWafer: 5.3 },
  { product: 'HELIX MCU', devices: ['HELIX-M7 · 28nm', 'HELIX-M7 · 28nm · Rev.A'], wafers: 25, minPerWafer: 4.9 },
  { product: 'ORBIT CIS', devices: ['ORBIT-50 · 65nm'], wafers: 25, minPerWafer: 4.4 },
  { product: 'VEGA HBM', devices: ['VEGA-12 · Base Die', 'VEGA-12 · Base Die · Rev.C'], wafers: 25, minPerWafer: 7.3 },
];

/** DC Test 항목과 Full DC 대비 시간 계수 */
const TEST_ITEMS: { item: string; factor: number }[] = [
  { item: 'VT · IDD', factor: 0.85 },
  { item: 'Ioff · Ig 누설', factor: 1.1 },
  { item: 'Cres 접촉저항', factor: 0.45 },
  { item: 'IDDQ · Standby', factor: 0.7 },
  { item: 'VBD · BV', factor: 0.6 },
  { item: 'Full DC', factor: 1.45 },
];

/**
 * 예상 Test 시간 산출.
 * 고온/저온은 온도 안정화(soak) 시간이 셋업에 더해지고,
 * Retest는 불량 die 위주라 매당 시간이 짧다.
 */
function estimateTestTime(
  product: ProductSpec,
  wafers: number,
  process: string,
  rng: () => number
): { testItem: string; minPerWafer: number; setupMin: number; estTestMin: number } {
  const t = TEST_ITEMS[Math.floor(rng() * TEST_ITEMS.length)];
  const retestFactor = process.includes('Retest') ? 0.5 : 1;
  const minPerWafer =
    Math.round(product.minPerWafer * t.factor * retestFactor * (0.9 + rng() * 0.2) * 10) / 10;
  const setupMin = process.includes('Retest')
    ? 5
    : process.includes('고온') || process.includes('저온')
      ? 35
      : 10;
  return {
    testItem: t.item,
    minPerWafer,
    setupMin,
    estTestMin: setupMin + Math.ceil(wafers * minPerWafer),
  };
}

const ERROR_NOTES: Record<EquipmentType, string[]> = {
  prober: [
    'Probe Card 접촉 불량 (Cres 상승) — 클리닝 후 재측정 필요',
    'Probe Card 핀 마모 경고 — 교체 필요',
    'Chuck 온도 제어 이상 — 온도 센서 점검',
    'Wafer 정렬 실패 반복 — 얼라인 카메라 점검',
  ],
  tester: [
    'SMU 채널 출력 이상 — DC 측정 중단, 채널 점검 필요',
    'Test Head 접촉 불량 — 인터페이스 보드 점검',
    '기준전압 drift 감지 — 캘리브레이션 필요',
    '전원 모듈 출력 불안정 — 교체 필요',
  ],
  inspection: ['Retest 판정 불일치 — 재측정 보류', '측정값 산포 이상 — 기준 wafer 재확인 필요'],
};

const MAINTENANCE_NOTES = [
  '정기 PM — Probe Card 교체',
  'SMU 캘리브레이션 진행 중',
  'Chuck 온도 캘리브레이션',
  '예방 정비 — 소모품 교체',
];

const IDLE_NOTES = [
  'Lot 교체 대기 — Probe Card 셋업 중',
  '후속 lot 도착 대기',
  'Test Program 로딩 대기',
  '온도 안정화 대기',
];

/* ---------- 라인 구성 ---------- */

interface EquipGroupSpec {
  type: EquipmentType;
  prefix: string;
  nameBase: string;
  process: string;
  count: number;
}

interface LineSpec {
  id: string;
  label: string;
  seed: number;
  lotPrefix: string;
  groups: EquipGroupSpec[];
  /** 상태별 설비 수 (미리보기와 같은 규모) */
  statusCounts: Record<EquipmentStatus, number>;
  waitingCount: number;
  urgentCount: number;
  production: { targetLots: number; doneLots: number };
  yieldToday: number;
}

const dcGroups = (n: number, counts: [number, number, number, number]): EquipGroupSpec[] => [
  { type: 'prober', prefix: `DP-${n}`, nameBase: 'DC Prober', process: '상온 DC · 25℃', count: counts[0] },
  { type: 'tester', prefix: `DT-${n}`, nameBase: 'DC Tester', process: '고온 DC · 85℃', count: counts[1] },
  { type: 'tester', prefix: `DL-${n}`, nameBase: 'DC Tester', process: '저온 DC · -40℃', count: counts[2] },
  { type: 'inspection', prefix: `RT-${n}`, nameBase: 'Retest Station', process: 'Retest · 재측정', count: counts[3] },
];

const LINE_SPECS: LineSpec[] = [
  { id: 'dc-1', label: 'DC 1라인', seed: 20261222, lotPrefix: 'D26A', groups: dcGroups(1, [72, 32, 16, 12]),
    statusCounts: { running: 99, idle: 18, maintenance: 8, error: 7 }, waitingCount: 205, urgentCount: 16,
    production: { targetLots: 251, doneLots: 147 }, yieldToday: 93.0 },
  { id: 'dc-2', label: 'DC 2라인', seed: 20261223, lotPrefix: 'D26C', groups: dcGroups(2, [64, 28, 14, 10]),
    statusCounts: { running: 87, idle: 16, maintenance: 7, error: 6 }, waitingCount: 165, urgentCount: 13,
    production: { targetLots: 221, doneLots: 130 }, yieldToday: 92.8 },
  { id: 'dc-3', label: 'DC 3라인', seed: 20261224, lotPrefix: 'D26E', groups: dcGroups(3, [58, 26, 12, 12]),
    statusCounts: { running: 81, idle: 15, maintenance: 6, error: 6 }, waitingCount: 158, urgentCount: 12,
    production: { targetLots: 205, doneLots: 119 }, yieldToday: 93.4 },
];

/** 기준 시각 07:51 — eta/startedAt/since는 전부 여기서 역산한다 */
const BASE_MIN = 7 * 60 + 51;
const fmtClock = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/* ---------- 알람·로그·OEE (ID 해시 기반, 난수 순서에 영향 없음) ---------- */

const ALARM_CODE_PREFIX: Record<EquipmentType, string> = {
  prober: 'E-2',
  tester: 'T-3',
  inspection: 'V-6',
};

const ALARM_OWNERS: Record<EquipmentType, string[]> = {
  prober: ['김민수 선임 (DC 설비팀)', '이서연 선임 (DC 설비팀)'],
  tester: ['박지훈 책임 (DC 설비팀)', '최수진 선임 (DC 설비팀)'],
  inspection: ['오태양 선임 (DC 공정팀)'],
};

const ALARM_ACTIONS: AlarmActionStatus[] = ['대기', '분석중', '진행중', '부품대기'];

function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const clockToMin = (clock: string) => {
  const [h, m] = clock.split(':').map(Number);
  return h * 60 + m;
};

/** OEE·알람 정보·최근 로그를 상태에 맞게 채운다 */
function enrichEquipment(eq: Equipment): Equipment {
  const h = hashOf(eq.id);
  const baseOee =
    eq.status === 'running' ? 83.6 + (h % 130) / 10
    : eq.status === 'error' ? 52 + (h % 160) / 10
    : eq.status === 'maintenance' ? 68 + (h % 120) / 10
    : 74 + (h % 110) / 10;
  eq.oee = Math.round(baseOee * 10) / 10;

  if (eq.status === 'error' && eq.since) {
    const owners = ALARM_OWNERS[eq.type];
    eq.alarm = {
      code: `${ALARM_CODE_PREFIX[eq.type]}${String(100 + (h % 900))}`,
      elapsedMin: Math.max(1, BASE_MIN - clockToMin(eq.since)),
      owner: owners[h % owners.length],
      actionStatus: ALARM_ACTIONS[h % ALARM_ACTIONS.length],
    };
  }

  const logs: EquipmentLog[] = [];
  if (eq.status === 'error' && eq.alarm && eq.since) {
    logs.push({ time: eq.since, level: 'ERROR', msg: `${eq.alarm.code}: ${eq.note ?? '에러 발생'} — 자동 인터락 정지` });
    logs.push({
      time: fmtClock(clockToMin(eq.since) + Math.min(9, eq.alarm.elapsedMin)),
      level: 'WARN',
      msg: `MES 자동 알림 발송 (담당: ${eq.alarm.owner})`,
    });
    if (eq.lot) {
      logs.push({ time: eq.lot.startedAt, level: 'INFO', msg: `Lot ${eq.lot.lotId} 투입 및 Test Program 검증 완료` });
    }
  } else if (eq.status === 'running' && eq.lot) {
    logs.push({
      time: fmtClock(BASE_MIN - 2 - (h % 6)),
      level: 'INFO',
      msg: `Wafer #${Math.max(1, eq.lot.wafersDone)} DC 측정 완료 (${eq.lot.wafersDone}/${eq.lot.wafersTotal})`,
    });
    logs.push({ time: eq.lot.startedAt, level: 'INFO', msg: `Lot ${eq.lot.lotId} 자동 반입 및 Test Program 로딩 완료` });
    logs.push({ time: fmtClock(clockToMin(eq.lot.startedAt) - 14), level: 'INFO', msg: '이전 Lot 반출 완료, Chuck 온도 정상' });
  } else if (eq.status === 'maintenance') {
    logs.push({ time: eq.since ?? fmtClock(BASE_MIN - 30), level: 'INFO', msg: `${eq.note ?? '점검'} 작업 개시` });
    logs.push({ time: fmtClock(BASE_MIN - 8 - (h % 10)), level: 'INFO', msg: '작업 진행 중, 완료 후 Qualification 예정' });
  } else {
    logs.push({ time: eq.since ?? fmtClock(BASE_MIN - 20), level: 'INFO', msg: eq.note ?? '투입 대기' });
    logs.push({ time: fmtClock(BASE_MIN - 4 - (h % 8)), level: 'INFO', msg: '후속 Lot 배정 대기 중 (MCS Queue)' });
  }
  eq.logs = logs.sort((a, b) => b.time.localeCompare(a.time));
  return eq;
}

function generateLine(spec: LineSpec): LineData {
  const rng = mulberry32(spec.seed);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
  const equipment: Equipment[] = [];
  let lotSeq = 1000;

  const makeLot = (hold: boolean, process: string): LotInfo => {
    const p = pick(PRODUCTS);
    const wafersTotal = Math.max(8, p.wafers - (rng() < 0.22 ? 1 : 0));
    const progress = 0.02 + rng() * 0.88;
    const wafersDone = Math.min(wafersTotal - 1, Math.max(0, Math.floor(wafersTotal * progress)));
    const est = estimateTestTime(p, wafersTotal, process, rng);
    lotSeq += 1;
    const base = {
      lotId: `${spec.lotPrefix}${lotSeq}`,
      product: p.product,
      device: pick(p.devices),
      wafersTotal,
      wafersDone,
      testItem: est.testItem,
      minPerWafer: est.minPerWafer,
      estTestMin: est.estTestMin,
    };
    // 남은 시간은 남은 매수 × 매당 Test 시간에서 역산해 예상 Test 시간과 맞춘다
    const remainMin = Math.max(3, Math.ceil((wafersTotal - wafersDone) * est.minPerWafer));
    const elapsed = Math.round(est.setupMin + wafersDone * est.minPerWafer);
    if (hold) {
      return { ...base, startedAt: fmtClock(BASE_MIN - elapsed), eta: '홀드 중', remainMin: 999 };
    }
    return {
      ...base,
      startedAt: fmtClock(BASE_MIN - elapsed),
      eta: fmtClock(BASE_MIN + remainMin),
      remainMin,
    };
  };

  // 상태 배정 — 라인 쿼터대로 정확히 맞추고, 고온·저온 구간에
  // 에러·점검·대기가 조금 더 몰리게 점수를 매겨 배정한다
  const slots: { g: EquipGroupSpec; i: number; score: number }[] = [];
  for (const g of spec.groups) {
    for (let i = 1; i <= g.count; i += 1) {
      const bias = g.process.includes('고온') ? 0.10 : g.process.includes('저온') ? 0.05 : 0;
      slots.push({ g, i, score: rng() + bias });
    }
  }
  const byScore = [...slots].sort((a, b) => b.score - a.score);
  const statusOf = new Map<string, EquipmentStatus>();
  let cursor = 0;
  (['error', 'maintenance', 'idle'] as EquipmentStatus[]).forEach((st) => {
    for (let k = 0; k < spec.statusCounts[st]; k += 1) {
      const slot = byScore[cursor++];
      statusOf.set(`${slot.g.prefix}${slot.i}`, st);
    }
  });

  let holdAssigned = 0;
  for (const g of spec.groups) {
    for (let i = 1; i <= g.count; i += 1) {
      const id = `${g.prefix}${String(i).padStart(3, '0')}`;
      const name = `${g.nameBase} ${String(i).padStart(2, '0')}호기`;
      const status: EquipmentStatus = statusOf.get(`${g.prefix}${i}`) ?? 'running';
      const since = fmtClock(BASE_MIN - Math.round(5 + rng() * 115));
      const eq: Equipment = { id, name, type: g.type, line: spec.label, process: g.process, status, oee: 0, logs: [] };
      if (status === 'running') {
        eq.lot = makeLot(false, g.process);
      } else if (status === 'error') {
        eq.note = pick(ERROR_NOTES[g.type]);
        eq.since = since;
        eq.lot = makeLot(true, g.process);
        // 홀드 lot은 에러 중 일부만 (KPI '홀드 N건')
        if (holdAssigned < 2) {
          eq.holdLot = true;
          holdAssigned += 1;
        }
      } else if (status === 'maintenance') {
        eq.note = pick(MAINTENANCE_NOTES);
        eq.since = since;
      } else {
        eq.note = pick(IDLE_NOTES);
        eq.since = since;
      }
      equipment.push(eq);
    }
  }

  equipment.forEach(enrichEquipment);

  // 후속 대기 큐 — 미리보기와 같은 규모. 고온 구간 앞에 대기가
  // 더 쌓이도록 투입 예정 설비를 가중 선택한다(병목 구간).
  const waiting: WaitingLot[] = [];
  const targetWeight = (eq: Equipment) =>
    eq.process.includes('고온') ? 1.12 : eq.process.includes('저온') ? 0.88 : eq.process.includes('Retest') ? 0.85 : 0.92;
  const weightSum = equipment.reduce((sum, eq) => sum + targetWeight(eq), 0);
  const pickTarget = (): Equipment => {
    let r = rng() * weightSum;
    for (const eq of equipment) {
      r -= targetWeight(eq);
      if (r <= 0) return eq;
    }
    return equipment[equipment.length - 1];
  };
  for (let i = 0; i < spec.waitingCount; i += 1) {
    const p = pick(PRODUCTS);
    lotSeq += 1;
    const target = pickTarget();
    const wafers = Math.max(8, p.wafers - (rng() < 0.22 ? 1 : 0));
    const lotId = `${spec.lotPrefix}${lotSeq}`;
    const h = hashOf(lotId);
    const est = estimateTestTime(p, wafers, target.process, rng);
    waiting.push({
      lotId,
      product: p.product,
      device: pick(p.devices),
      wafers,
      equipId: target.id,
      waitMin: Math.round(5 + rng() * 135),
      priority: '일반',
      // 투입 예정 설비가 에러면 보류, 그 외에는 일부 이송중
      state: target.status === 'error' ? '보류' : h % 5 === 0 ? '이송중' : '대기',
      line: target.line,
      process: target.process,
      testItem: est.testItem,
      minPerWafer: est.minPerWafer,
      setupMin: est.setupMin,
      estTestMin: est.estTestMin,
    });
  }
  // 우선순위 쿼터 — 긴급은 스펙 수만큼, 우선은 약 27%
  const shuffled = [...waiting].sort(() => rng() - 0.5);
  shuffled.forEach((w, idx) => {
    w.priority = idx < spec.urgentCount ? '긴급' : idx < spec.urgentCount + Math.round(spec.waitingCount * 0.27) ? '우선' : '일반';
  });

  // DC 지표 — 목표/실적/수율은 라인 단위 값, 나머지는 위 데이터에서 파생
  const yieldToday = spec.yieldToday;
  const productYield: Record<string, number> = {};
  PRODUCTS.forEach((p) => {
    productYield[p.product] = Math.round((88 + rng() * 10) * 10) / 10;
  });

  // 인수인계 메모 — 실제 생성된 에러 설비·긴급 lot·병목을 가리키게 만든다
  const firstError = equipment.find((e) => e.status === 'error');
  const firstUrgent = sortQueue(waiting).find((w) => w.priority === '긴급');
  const bn = bottleneckOf(equipment, waiting);
  const handover: HandoverMemo[] = [
    ...(firstError
      ? [{
          time: '07:30',
          from: '야간조',
          text: `${firstError.id} ${firstError.note ?? '에러 조치 중'}${firstError.holdLot ? `, 걸린 lot ${firstError.lot?.lotId} 홀드 유지` : ''}.`,
        }]
      : []),
    ...(firstUrgent
      ? [{
          time: '07:30',
          from: '야간조',
          text: `긴급 lot ${firstUrgent.lotId}(${firstUrgent.product}) ${firstUrgent.equipId} 투입 우선, ${firstUrgent.waitMin}분째 대기 중.`,
        }]
      : []),
    {
      time: '07:05',
      from: '야간조',
      text: `${bn.line} 앞 대기 lot이 ${bn.waitingLots}건으로 가장 많음. 투입 순서 확인 필요.`,
    },
  ];

  return {
    id: spec.id,
    label: spec.label,
    equipment,
    waiting,
    production: spec.production,
    yieldToday,
    yieldTarget: 92,
    productYield,
    handover,
  };
}


/* ---------- 순수 집계 / 필터 / 그룹핑 ---------- */

export const STATUS_ORDER: EquipmentStatus[] = ['error', 'running', 'idle', 'maintenance'];
const STATUS_RANK: Record<EquipmentStatus, number> = {
  error: 0,
  running: 1,
  idle: 2,
  maintenance: 3,
};

export function statusCounts(line: LineData): Record<EquipmentStatus, number> {
  const counts: Record<EquipmentStatus, number> = {
    running: 0,
    idle: 0,
    maintenance: 0,
    error: 0,
  };
  line.equipment.forEach((eq) => {
    counts[eq.status] += 1;
  });
  return counts;
}

export function endingSoonCount(line: LineData): number {
  return endingSoonEquipment(line).length;
}

/** 에러 설비 — 오래된 에러부터 */
export function errorEquipment(line: LineData): Equipment[] {
  return line.equipment
    .filter((eq) => eq.status === 'error')
    .sort((a, b) => (a.since ?? '').localeCompare(b.since ?? '') || a.id.localeCompare(b.id));
}

/** 1시간 내 종료 예정 설비 — 종료 임박 순 */
export function endingSoonEquipment(line: LineData): Equipment[] {
  return line.equipment
    .filter((eq) => eq.status === 'running' && eq.lot && eq.lot.remainMin <= 60)
    .sort((a, b) => (a.lot?.remainMin ?? 999) - (b.lot?.remainMin ?? 999));
}

export interface ProductWait {
  product: string;
  lots: number;
  wafers: number;
  urgent: number;
}

export function byProduct(waiting: WaitingLot[]): ProductWait[] {
  const map = new Map<string, ProductWait>();
  waiting.forEach((w) => {
    const cur = map.get(w.product) ?? { product: w.product, lots: 0, wafers: 0, urgent: 0 };
    cur.lots += 1;
    cur.wafers += w.wafers;
    if (w.priority === '긴급') cur.urgent += 1;
    map.set(w.product, cur);
  });
  return [...map.values()].sort((a, b) => b.lots - a.lots || b.wafers - a.wafers);
}

const PRIORITY_RANK = { 긴급: 0, 우선: 1, 일반: 2 } as const;

export function sortQueue(waiting: WaitingLot[]): WaitingLot[] {
  return [...waiting].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.waitMin - a.waitMin
  );
}

/** 특정 설비의 후속 대기 lot (우선순위·대기시간 순) */
export function nextLotsOf(line: LineData, equipId: string): WaitingLot[] {
  return sortQueue(line.waiting.filter((w) => w.equipId === equipId));
}

/**
 * 상태 필터 + 검색. 검색은 설비 ID/이름/공정, 걸린 lot·제품,
 * 후속 대기 lot·제품까지 본다.
 */
export function filterEquipment(
  line: LineData,
  status: EquipmentStatus | 'all',
  query: string
): Equipment[] {
  const q = query.trim().toLowerCase();
  const nextByEquip = new Map<string, WaitingLot[]>();
  if (q) {
    line.waiting.forEach((w) => {
      const arr = nextByEquip.get(w.equipId) ?? [];
      arr.push(w);
      nextByEquip.set(w.equipId, arr);
    });
  }
  return line.equipment.filter((eq) => {
    if (status !== 'all' && eq.status !== status) return false;
    if (!q) return true;
    const haystack = [
      eq.id,
      eq.name,
      eq.line,
      eq.process,
      eq.lot?.lotId ?? '',
      eq.lot?.product ?? '',
      eq.lot?.testItem ?? '',
      ...(nextByEquip.get(eq.id) ?? []).flatMap((w) => [w.lotId, w.product, w.testItem]),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export type GroupMode = 'line' | 'status' | 'none';

export interface EquipmentGroup {
  key: string;
  label: string;
  items: Equipment[];
  errorCount: number;
}

/** 설비 그리드 정렬 — 에러 우선, 그다음 종료 임박 순 */
export function sortEquipment(items: Equipment[]): Equipment[] {
  return [...items].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      (a.lot?.remainMin ?? 999) - (b.lot?.remainMin ?? 999) ||
      a.id.localeCompare(b.id)
  );
}

export function groupEquipment(
  items: Equipment[],
  mode: GroupMode,
  statusLabel: Record<EquipmentStatus, string>
): EquipmentGroup[] {
  const make = (key: string, label: string, list: Equipment[]): EquipmentGroup => ({
    key,
    label,
    items: sortEquipment(list),
    errorCount: list.filter((e) => e.status === 'error').length,
  });

  if (mode === 'none') {
    return items.length ? [make('all', '전체 설비', items)] : [];
  }
  if (mode === 'status') {
    return STATUS_ORDER.map((s) =>
      make(s, statusLabel[s], items.filter((e) => e.status === s))
    ).filter((g) => g.items.length > 0);
  }
  // 라인별 — 데이터에 등장하는 순서 유지 (DC 1라인 → 2라인 → 3라인)
  const order: string[] = [];
  const map = new Map<string, Equipment[]>();
  items.forEach((eq) => {
    if (!map.has(eq.line)) {
      map.set(eq.line, []);
      order.push(eq.line);
    }
    map.get(eq.line)!.push(eq);
  });
  return order.map((p) => make(p, p, map.get(p)!));
}

/* ---------- DC 제조 관점 파생 지표 ---------- */

export interface WipSummary {
  /** 재공 lot = 설비에 걸린 lot + 후속 대기 lot */
  lots: number;
  wafers: number;
  onEquipmentLots: number;
  waitingLots: number;
}

export function wipSummary(line: LineData): WipSummary {
  const onEq = line.equipment.filter((e) => e.lot);
  return {
    lots: onEq.length + line.waiting.length,
    wafers:
      onEq.reduce((s, e) => s + (e.lot?.wafersTotal ?? 0), 0) +
      line.waiting.reduce((s, w) => s + w.wafers, 0),
    onEquipmentLots: onEq.length,
    waitingLots: line.waiting.length,
  };
}

/** 긴급 대기 lot (우선순위 순) */
export function urgentLots(line: LineData): WaitingLot[] {
  return sortQueue(line.waiting.filter((w) => w.priority === '긴급'));
}

export interface LineStat {
  line: string;
  total: number;
  running: number;
  idle: number;
  maintenance: number;
  error: number;
  utilization: number; // 가동률 % (가동/전체)
  waitingLots: number; // 이 라인 설비 앞 대기 lot 수
  avgWaitMin: number;
}

/** 라인별 설비·가동률·앞단 대기 집계 */
export function lineStats(line: LineData): LineStat[] {
  const equipLine = new Map(line.equipment.map((e) => [e.id, e.line]));
  const order: string[] = [];
  const map = new Map<string, LineStat & { waitSum: number }>();
  const ensure = (lineLabel: string) => {
    if (!map.has(lineLabel)) {
      map.set(lineLabel, {
        line: lineLabel, total: 0, running: 0, idle: 0, maintenance: 0, error: 0, utilization: 0,
        waitingLots: 0, avgWaitMin: 0, waitSum: 0,
      });
      order.push(lineLabel);
    }
    return map.get(lineLabel)!;
  };
  line.equipment.forEach((eq) => {
    const s = ensure(eq.line);
    s.total += 1;
    if (eq.status === 'running') s.running += 1;
    if (eq.status === 'idle') s.idle += 1;
    if (eq.status === 'maintenance') s.maintenance += 1;
    if (eq.status === 'error') s.error += 1;
  });
  line.waiting.forEach((w) => {
    const lineLabel = equipLine.get(w.equipId);
    if (!lineLabel) return;
    const s = ensure(lineLabel);
    s.waitingLots += 1;
    s.waitSum += w.waitMin;
  });
  return order.map((p) => {
    const s = map.get(p)!;
    return {
      line: s.line,
      total: s.total,
      running: s.running,
      idle: s.idle,
      maintenance: s.maintenance,
      error: s.error,
      utilization: s.total ? Math.round((s.running / s.total) * 100) : 0,
      waitingLots: s.waitingLots,
      avgWaitMin: s.waitingLots ? Math.round(s.waitSum / s.waitingLots) : 0,
    };
  });
}

export interface Bottleneck {
  line: string;
  waitingLots: number;
  avgWaitMin: number;
  utilization: number;
}

/** 병목 = 설비 1대당 앞단 대기 lot이 가장 많은 라인 */
export function bottleneckOf(equipment: Equipment[], waiting: WaitingLot[]): Bottleneck {
  const stats = lineStats({ equipment, waiting } as LineData);
  const best = [...stats].sort(
    (a, b) => b.waitingLots / Math.max(1, b.total) - a.waitingLots / Math.max(1, a.total)
  )[0];
  return {
    line: best.line,
    waitingLots: best.waitingLots,
    avgWaitMin: best.avgWaitMin,
    utilization: best.utilization,
  };
}

export function bottleneck(line: LineData): Bottleneck {
  return bottleneckOf(line.equipment, line.waiting);
}

export interface ProcessStat {
  process: string;
  total: number;
  running: number;
  idle: number;
  maintenance: number;
  error: number;
  utilization: number;
  waitingLots: number;
  avgWaitMin: number;
}

/** 선택 라인 안 측정 구간별 설비·가동률·앞단 대기 집계 (병목 카드용) */
export function processStats(line: LineData): ProcessStat[] {
  const order: string[] = [];
  const map = new Map<string, ProcessStat & { waitSum: number }>();
  const ensure = (process: string) => {
    if (!map.has(process)) {
      map.set(process, {
        process, total: 0, running: 0, idle: 0, maintenance: 0, error: 0,
        utilization: 0, waitingLots: 0, avgWaitMin: 0, waitSum: 0,
      });
      order.push(process);
    }
    return map.get(process)!;
  };
  line.equipment.forEach((eq) => {
    const s = ensure(eq.process);
    s.total += 1;
    s[eq.status] += 1;
  });
  line.waiting.forEach((w) => {
    const s = ensure(w.process);
    s.waitingLots += 1;
    s.waitSum += w.waitMin;
  });
  return order.map((process) => {
    const s = map.get(process)!;
    return {
      process: s.process,
      total: s.total,
      running: s.running,
      idle: s.idle,
      maintenance: s.maintenance,
      error: s.error,
      utilization: s.total ? Math.round((s.running / s.total) * 100) : 0,
      waitingLots: s.waitingLots,
      avgWaitMin: s.waitingLots ? Math.round(s.waitSum / s.waitingLots) : 0,
    };
  });
}

export interface BottleneckProcess {
  process: string;
  waitingLots: number;
  avgWaitMin: number;
  utilization: number;
}

/** 선택 라인의 병목 = 설비 1대당 앞단 대기 lot이 가장 많은 측정 구간 */
export function bottleneckProcess(line: LineData): BottleneckProcess {
  const best = [...processStats(line)].sort(
    (a, b) => b.waitingLots / Math.max(1, b.total) - a.waitingLots / Math.max(1, a.total)
  )[0];
  return {
    process: best.process,
    waitingLots: best.waitingLots,
    avgWaitMin: best.avgWaitMin,
    utilization: best.utilization,
  };
}

/** 라인 평균 OEE % */
export function avgOee(line: LineData): number {
  if (!line.equipment.length) return 0;
  return Math.round((line.equipment.reduce((s, e) => s + e.oee, 0) / line.equipment.length) * 10) / 10;
}

/** 가동 설비 평균 잔여 시간(분) */
export function avgEtaMin(line: LineData): number {
  const run = line.equipment.filter((e) => e.status === 'running' && e.lot);
  if (!run.length) return 0;
  return Math.round(run.reduce((s, e) => s + (e.lot?.remainMin ?? 0), 0) / run.length);
}

export const LINE_DATA: LineData[] = LINE_SPECS.map(generateLine);

/**
 * 전체 라인 합본 — 라인 탭의 에러 배지와 탭 옆 전체 합산 숫자에 쓴다.
 * KPI·요약·큐 숫자는 선택한 라인 데이터에서 계산한다.
 */
export const ALL_LINES: LineData = (() => {
  const equipment = LINE_DATA.flatMap((l) => l.equipment);
  const waiting = LINE_DATA.flatMap((l) => l.waiting);
  const targetLots = LINE_DATA.reduce((s, l) => s + l.production.targetLots, 0);
  const doneLots = LINE_DATA.reduce((s, l) => s + l.production.doneLots, 0);
  const yieldToday =
    Math.round(
      (LINE_DATA.reduce((s, l) => s + l.yieldToday * l.production.doneLots, 0) /
        Math.max(1, doneLots)) *
        10
    ) / 10;
  const productYield: Record<string, number> = {};
  PRODUCTS.forEach((p) => {
    productYield[p.product] =
      Math.round(
        (LINE_DATA.reduce((s, l) => s + (l.productYield[p.product] ?? 0), 0) / LINE_DATA.length) *
          10
      ) / 10;
  });
  return {
    id: 'all',
    label: 'DC 전체 라인',
    equipment,
    waiting,
    production: { targetLots, doneLots },
    yieldToday,
    yieldTarget: 92,
    productYield,
    // 라인별 첫 메모(에러 설비)만 모아 라인명을 붙인다
    handover: LINE_DATA.flatMap((l) =>
      l.handover.slice(0, 1).map((m) => ({ ...m, text: `[${l.label}] ${m.text}` }))
    ),
  };
})();

/* ---------- 타임 간트 일정 (00~24시) ---------- */

export const ganttClock = fmtClock;

export type GanttSegmentKind =
  | 'completed'
  | 'running'
  | 'upcoming'
  | 'error'
  | 'maintenance'
  | 'idle';

export interface GanttSegment {
  key: string;
  kind: GanttSegmentKind;
  startMin: number;
  endMin: number;
  lotId?: string;
  product?: string;
  device?: string;
  process: string;
  testItem?: string;
  wafers?: number;
  wafersDone?: number;
  estTestMin?: number;
  /** 실제 Test 시간(분) — 완료 lot만. 예측(estTestMin)과의 정합성 확인용 */
  actualTestMin?: number;
  minPerWafer?: number;
  priority?: WaitingLot['priority'];
  /** 후속 순서 (1부터, 대기 큐 lot만) */
  queueOrder?: number;
  waitMin?: number;
  note?: string;
}

const LOT_PREFIX_BY_LINE: Record<string, string> = {
  'DC 1라인': 'D26A',
  'DC 2라인': 'D26C',
  'DC 3라인': 'D26E',
};

/**
 * 설비 1대의 하루 일정 — 완료 lot(00시~현재 lot 시작) → 진행 중 lot →
 * 후속 대기 큐 lot → 이후 예정 lot 순으로 24시까지 채운다.
 * 전부 같은 시뮬레이션 데이터에서 파생하므로 KPI·큐와 어긋나지 않는다.
 */
export function ganttSchedule(
  line: LineData,
  eq: Equipment,
  nowMin: number = BASE_MIN
): GanttSegment[] {
  const rng = mulberry32(hashOf(`gantt-${eq.id}`));
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
  const prefix = LOT_PREFIX_BY_LINE[eq.line] ?? 'D26A';
  let seq = 4000 + (hashOf(eq.id) % 900);
  const segments: GanttSegment[] = [];

  const syntheticLot = (kind: 'completed' | 'upcoming', start: number, end: number, note?: string) => {
    const p = pick(PRODUCTS);
    const wafers = Math.max(8, p.wafers - (rng() < 0.22 ? 1 : 0));
    const est = estimateTestTime(p, wafers, eq.process, rng);
    seq += 1 + Math.floor(rng() * 7);
    // 완료 lot: 간트 구간 길이 = 실제 Test 시간. 예상 시간은 실제와
    // ±12% 안팎 어긋나게 역산해 예측 정합성을 볼 수 있게 한다.
    // 매당 시간도 예상 시간(셋업 포함)에서 역산해 서로 맞춘다.
    const actualTestMin = kind === 'completed' ? Math.max(1, end - start) : undefined;
    const estTestMin =
      actualTestMin !== undefined
        ? Math.max(1, Math.round(actualTestMin / (0.88 + rng() * 0.24)))
        : Math.max(1, end - start);
    const minPerWafer =
      actualTestMin !== undefined
        ? Math.max(0.1, Math.round(((estTestMin - est.setupMin) / wafers) * 10) / 10)
        : est.minPerWafer;
    segments.push({
      key: `${eq.id}-${kind}-${start}`,
      kind,
      startMin: start,
      endMin: end,
      lotId: `${prefix}${seq}`,
      product: p.product,
      device: pick(p.devices),
      process: eq.process,
      testItem: est.testItem,
      wafers,
      wafersDone: kind === 'completed' ? wafers : 0,
      estTestMin,
      actualTestMin,
      minPerWafer,
      note,
    });
  };

  // 현재 구간 시작점 — 데이터 기준 시각(07:51) 대비 실제 현재 시각만큼
  // 전체 일정을 밀어, 현재 구간이 실제 현재선을 걸치게 한다.
  const rawAnchor = eq.lot
    ? clockToMin(eq.lot.startedAt)
    : eq.since
      ? clockToMin(eq.since)
      : BASE_MIN - 60;
  const anchorStart = Math.max(
    0,
    Math.min(nowMin - 15, rawAnchor + (nowMin - BASE_MIN))
  );

  // 00시 ~ 현재 구간 시작: 완료 lot (+가끔 짧은 유휴)
  let cursor = 0;
  while (cursor < anchorStart) {
    const remain = anchorStart - cursor;
    if (remain > 70 && rng() < 0.14) {
      const gap = Math.min(remain - 40, 15 + Math.floor(rng() * 25));
      segments.push({
        key: `${eq.id}-idle-${cursor}`,
        kind: 'idle',
        startMin: cursor,
        endMin: cursor + gap,
        process: eq.process,
        note: 'lot 교체·셋업 대기',
      });
      cursor += gap;
      continue;
    }
    const dur = Math.min(remain, 75 + Math.floor(rng() * 95));
    syntheticLot('completed', cursor, cursor + dur);
    cursor += dur;
  }

  // 현재 구간
  let nextStart: number;
  if (eq.status === 'running' && eq.lot) {
    // 종료 시각은 고정하고 현재 시각(nowMin)만 앞으로 간다.
    // remainMin은 tick마다 줄어들므로 nowMin + remainMin이 원래 종료 시각이다.
    nextStart = Math.min(1440, nowMin + eq.lot.remainMin);
    segments.push({
      key: `${eq.id}-running`,
      kind: 'running',
      startMin: anchorStart,
      endMin: nextStart,
      lotId: eq.lot.lotId,
      product: eq.lot.product,
      device: eq.lot.device,
      process: eq.process,
      testItem: eq.lot.testItem,
      wafers: eq.lot.wafersTotal,
      wafersDone: eq.lot.wafersDone,
      estTestMin: eq.lot.estTestMin,
      minPerWafer: eq.lot.minPerWafer,
      note: `종료 예정 ${fmtClock(nextStart)} · ${eq.lot.remainMin}분 남음`,
    });
  } else if (eq.status === 'error') {
    nextStart = Math.min(1440, nowMin + 75);
    segments.push({
      key: `${eq.id}-error`,
      kind: 'error',
      startMin: anchorStart,
      endMin: nextStart,
      lotId: eq.lot?.lotId,
      product: eq.lot?.product,
      device: eq.lot?.device,
      process: eq.process,
      testItem: eq.lot?.testItem,
      wafers: eq.lot?.wafersTotal,
      wafersDone: eq.lot?.wafersDone,
      estTestMin: eq.lot?.estTestMin,
      minPerWafer: eq.lot?.minPerWafer,
      note: eq.note,
    });
  } else {
    const planned = eq.status === 'maintenance' ? 90 : 35;
    nextStart = Math.min(1440, nowMin + planned);
    segments.push({
      key: `${eq.id}-${eq.status}`,
      kind: eq.status === 'maintenance' ? 'maintenance' : 'idle',
      startMin: anchorStart,
      endMin: nextStart,
      process: eq.process,
      note: eq.note,
    });
  }

  // 후속: 대기 큐 lot 먼저, 그다음 예정 lot으로 24시까지
  cursor = nextStart;
  const queueLots = nextLotsOf(line, eq.id);
  queueLots.forEach((w, idx) => {
    if (cursor >= 1440) return;
    const end = Math.min(1440, cursor + w.estTestMin);
    segments.push({
      key: `${eq.id}-up-${w.lotId}`,
      kind: 'upcoming',
      startMin: cursor,
      endMin: end,
      lotId: w.lotId,
      product: w.product,
      device: w.device,
      process: w.process,
      testItem: w.testItem,
      wafers: w.wafers,
      wafersDone: 0,
      estTestMin: w.estTestMin,
      minPerWafer: w.minPerWafer,
      priority: w.priority,
      queueOrder: idx + 1,
      waitMin: w.waitMin,
      note: w.state === '보류' ? '보류 중 — 설비 조치 후 투입' : undefined,
    });
    cursor = end + 10; // lot 교체 시간
  });
  while (cursor < 1440) {
    const dur = Math.min(1440 - cursor, 85 + Math.floor(rng() * 100));
    if (dur < 25) break;
    syntheticLot('upcoming', cursor, cursor + dur, '예정 lot (배정 전)');
    cursor += dur + 10;
  }

  return segments.filter((s) => s.endMin > s.startMin);
}
