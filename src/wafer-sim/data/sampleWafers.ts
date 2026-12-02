import type { WaferDie, WaferSpec } from '../types';

export const MAX_L2_WAFERS = 25;

export interface ExternalDbWaferPresetMeta {
  id: string;
  name: string;
  productCode: string;
  targetNetDies: number;
  dieSizeXMm: number;
  dieSizeYMm: number;
  badge: string;
  description: string;
}

/**
 * 외부 기준정보 DB (TB_WAFER_MAP_MST)에서 제공되는 전수 테스트용 샘플 웨이퍼 목록
 * - 사용자 요청 반영: 넷다이 1만개(10,000), 1.5만개(15,000), 2만개(20,000) 샘플 각각 포함!
 */
export const EXTERNAL_DB_WAFER_PRESETS: ExternalDbWaferPresetMeta[] = [
  {
    id: 'WF-DB-316',
    name: 'WF-PILOT-316 (316 Net Dies · 육안 검증용)',
    productCode: 'LOGIC-PILOT-14NM',
    targetNetDies: 316,
    dieSizeXMm: 14.2,
    dieSizeYMm: 14.2,
    badge: '316 Dies',
    description: '개별 칩 좌표와 프로브카드 DUT 번호 매핑을 한눈에 확인하기 좋은 표준 맵',
  },
  {
    id: 'WF-DB-1000',
    name: 'WF-MCU-1K (1,000 Net Dies · 차량용 MCU)',
    productCode: 'AUTO-MCU-28NM',
    targetNetDies: 1000,
    dieSizeXMm: 8.2,
    dieSizeYMm: 8.0,
    badge: '1,000 Dies',
    description: '300mm 차량용 마이크로컨트롤러 양산 웨이퍼 (1,000 넷다이)',
  },
  {
    id: 'WF-DB-3000',
    name: 'WF-DRAM-3K (3,000 Net Dies · 서버 DRAM)',
    productCode: 'DDR5-1B-32G',
    targetNetDies: 3000,
    dieSizeXMm: 4.8,
    dieSizeYMm: 4.6,
    badge: '3,000 Dies',
    description: '중대형 메모리 웨이퍼 맵 (3,000 넷다이)',
  },
  {
    id: 'WF-DB-10000',
    name: 'WF-NAND-10K (10,000 Net Dies · 넷다이 1만개)',
    productCode: 'V9-NAND-1TB',
    targetNetDies: 10000,
    dieSizeXMm: 2.65,
    dieSizeYMm: 2.6,
    badge: '10,000 Dies (1만)',
    description: '대용량 희소행렬 최적화 검증용 10,000 넷다이 300mm 웨이퍼',
  },
  {
    id: 'WF-DB-15000',
    name: 'WF-HBM-15K (15,000 Net Dies · 넷다이 1.5만개)',
    productCode: 'HBM3E-LOGIC-PHY',
    targetNetDies: 15000,
    dieSizeXMm: 2.15,
    dieSizeYMm: 2.15,
    badge: '15,000 Dies (1.5만)',
    description: '초고밀도 희소행렬 최적화 검증용 15,000 넷다이 300mm 웨이퍼',
  },
  {
    id: 'WF-DB-20000',
    name: 'WF-PMIC-20K (20,000 Net Dies · 넷다이 2만개)',
    productCode: 'PMIC-DDI-HV80',
    targetNetDies: 20000,
    dieSizeXMm: 1.85,
    dieSizeYMm: 1.85,
    badge: '20,000 Dies (2만)',
    description: '웹 브라우저 2만 넷다이 한계 성능 검증용 20,000 넷다이 300mm 웨이퍼',
  },
];

const waferCache = new Map<string, WaferSpec>();

/**
 * 정확한 targetNetDies 개수를 갖는 300mm 원형 실리콘 웨이퍼(하단 6시 방향 V-Notch 포함) 생성
 */
export function generateExactCircularWaferDies(targetNetDies: number): WaferDie[] {
  const estRadius = Math.sqrt(targetNetDies / Math.PI) + 1.8;
  const maxCoord = Math.ceil(estRadius);
  const candidates: Array<{ x: number; y: number; dist2: number }> = [];

  const notchHalfWidth = Math.max(1, Math.round(estRadius * 0.035));
  const notchDepth = Math.max(1.3, estRadius * 0.055);

  for (let y = -maxCoord; y <= maxCoord; y++) {
    for (let x = -maxCoord; x <= maxCoord; x++) {
      // 6시 방향(하단 y > 0) Notch 영역 제외
      if (y >= estRadius - notchDepth && Math.abs(x) <= notchHalfWidth) {
        continue;
      }
      const cx = x + 0.5;
      const cy = y + 0.5;
      const dist2 = cx * cx + cy * cy;
      candidates.push({ x, y, dist2 });
    }
  }

  candidates.sort((a, b) =>
    a.dist2 !== b.dist2 ? a.dist2 - b.dist2 : a.y !== b.y ? a.y - b.y : a.x - b.x
  );

  const sliced = candidates.slice(0, targetNetDies);
  // Sort in clean row-major order for deterministic indexing
  sliced.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

  return sliced.map(({ x, y }) => ({
    x,
    y,
    isGood: true,
    bin: 1,
  }));
}

export function getExternalDbWaferById(presetId: string): WaferSpec {
  const cached = waferCache.get(presetId);
  if (cached) return cached;

  const meta =
    EXTERNAL_DB_WAFER_PRESETS.find((p) => p.id === presetId) ??
    EXTERNAL_DB_WAFER_PRESETS[0];

  const dies = generateExactCircularWaferDies(meta.targetNetDies);
  const spec: WaferSpec = {
    id: meta.id,
    name: meta.name,
    productCode: meta.productCode,
    diameterMm: 300,
    dieSizeXMm: meta.dieSizeXMm,
    dieSizeYMm: meta.dieSizeYMm,
    notchDirection: 'DOWN',
    sourceType: 'EXTERNAL_DB',
    dies,
    netDieCount: dies.length,
    goodDieCount: dies.length,
  };

  waferCache.set(presetId, spec);
  return spec;
}

/**
 * 결정론적 의사 난수 생성기 (Mulberry32) - L2/L3 웨이퍼별 재현 가능한 불량 패턴 생성
 */
function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface L2DbLotPresetMeta {
  id: string;
  name: string;
  lotId: string;
  waferCount: number;
  netDiesPerWafer: number;
  avgYieldDesc: string;
  description: string;
}

/**
 * L2 ~ L3 후속 테스트에서 선택할 수 있는 타 DB (EDS / L1 Bin 결과 DB) Lot 프리셋
 * 최대 25개(1 FOUP = 25 Slots) 준수
 */
export const L2_BIN_DB_LOT_PRESETS: L2DbLotPresetMeta[] = [
  {
    id: 'LOT-FOUP-25-316',
    name: 'LOT-A901 (25매 Full FOUP · 316 Net Dies · 5×5 전체 배치)',
    lotId: 'LOT-A901-L2',
    waferCount: 25,
    netDiesPerWafer: 316,
    avgYieldDesc: '수율 56% ~ 93%',
    description:
      '1 FOUP 최대 25매 웨이퍼 전체를 5×5 배열에 불러와 에지 링·스크래치·클러스터 불량 제외 Good Chip만 순차 최적화합니다.',
  },
  {
    id: 'LOT-AUTO-15-1K',
    name: 'LOT-B420 (15매 · 1,000 Net Dies · L2 고온 테스트)',
    lotId: 'LOT-B420-L2HT',
    waferCount: 15,
    netDiesPerWafer: 1000,
    avgYieldDesc: '수율 62% ~ 91%',
    description:
      '1,000 넷다이 차량용 MCU 15매 Lot의 L1 양품(Good Chip) 생존 맵을 로드합니다.',
  },
  {
    id: 'LOT-LOWYIELD-10-500',
    name: 'LOT-C108 (10매 · 500 Net Dies · L3 저수율 선별 재측정)',
    lotId: 'LOT-C108-L3',
    waferCount: 10,
    netDiesPerWafer: 500,
    avgYieldDesc: '수율 28% ~ 54%',
    description:
      '수율이 낮아 생존 Good Chip이 군데군데 흩어진 10매 웨이퍼 대상 Shot 절감 효과를 극대화합니다.',
  },
  {
    id: 'LOT-HIGH-5-10K',
    name: 'LOT-N10K (5매 · 10,000 Net Dies · 1만 넷다이 L2 후속)',
    lotId: 'LOT-N10K-L2',
    waferCount: 5,
    netDiesPerWafer: 10000,
    avgYieldDesc: '수율 75% ~ 88%',
    description:
      '웨이퍼당 10,000 넷다이 규모의 대용량 L2 Good Chip 맵 5매를 순차 최적화합니다.',
  },
];

/**
 * L2/L3용 Lot 웨이퍼 배열 생성 (최대 25개 강제 캡핑)
 */
export function loadL2LotFromBinDb(presetId: string): WaferSpec[] {
  const preset =
    L2_BIN_DB_LOT_PRESETS.find((p) => p.id === presetId) ??
    L2_BIN_DB_LOT_PRESETS[0];

  const count = Math.min(MAX_L2_WAFERS, preset.waferCount);
  const baseTemplate = generateExactCircularWaferDies(preset.netDiesPerWafer);

  let maxRadius = 1;
  for (const d of baseTemplate) {
    const r = Math.hypot(d.x, d.y);
    if (r > maxRadius) maxRadius = r;
  }

  const isLowYieldLot = preset.id === 'LOT-LOWYIELD-10-500';
  const wafers: WaferSpec[] = [];

  for (let slot = 1; slot <= count; slot++) {
    const rng = createSeededRng(slot * 7919 + preset.netDiesPerWafer * 31);
    const baseYield = isLowYieldLot
      ? 0.32 + rng() * 0.24
      : 0.68 + rng() * 0.25;

    // Defect pattern per slot: 0=random+edge, 1=cluster, 2=scratch, 3=ring
    const patternMode = slot % 4;
    const clusterX = (rng() - 0.5) * maxRadius * 1.1;
    const clusterY = (rng() - 0.5) * maxRadius * 1.1;
    const clusterR = maxRadius * (0.22 + rng() * 0.15);
    const scratchSlope = (rng() - 0.5) * 1.6;
    const scratchOffset = (rng() - 0.5) * maxRadius * 0.6;

    let goodCount = 0;
    const slotDies: WaferDie[] = baseTemplate.map((d) => {
      const rNorm = Math.hypot(d.x, d.y) / maxRadius;
      let passProb = baseYield - (rNorm > 0.88 ? (rNorm - 0.88) * 1.8 : 0);

      if (patternMode === 1) {
        const dc = Math.hypot(d.x - clusterX, d.y - clusterY);
        if (dc < clusterR) passProb *= 0.15;
      } else if (patternMode === 2) {
        const lineDist = Math.abs(d.y - (scratchSlope * d.x + scratchOffset));
        if (lineDist < 1.15 && d.x > -maxRadius * 0.4) passProb *= 0.08;
      } else if (patternMode === 3) {
        if (rNorm > 0.78) passProb *= 0.35;
      }

      const isGood = rng() < Math.max(0.05, Math.min(0.98, passProb));
      if (isGood) goodCount++;

      return {
        x: d.x,
        y: d.y,
        isGood,
        bin: isGood ? 1 : 5,
      };
    });

    const slotStr = String(slot).padStart(2, '0');
    wafers.push({
      id: `${preset.lotId}-W${slotStr}`,
      name: `Slot #${slotStr} (${preset.lotId})`,
      productCode: preset.lotId,
      diameterMm: 300,
      dieSizeXMm: 6.5,
      dieSizeYMm: 6.5,
      notchDirection: 'DOWN',
      sourceType: 'L1_BIN_DB',
      lotId: preset.lotId,
      slotNo: slot,
      dies: slotDies,
      netDieCount: slotDies.length,
      goodDieCount: goodCount,
    });
  }

  return wafers;
}

/**
 * 외부 업로드 파일(.json, .csv, .txt)을 파싱하여 최대 25개의 L2/L3 WaferSpec 배열로 변환합니다.
 * - JSON 형식: { wafers: [...] } 또는 [{ id, dies: [{x, y, isGood/bin}] }] 또는 단일 웨이퍼 객체
 * - CSV 형식:
 *    a) wafer_id,x,y,is_good (또는 slot,x,y,bin) 다중 웨이퍼 통합 CSV
 *    b) x,y,is_good (또는 x,y,bin 또는 Good 칩만의 x,y 목록) 단일 웨이퍼 CSV
 */
export async function parseUploadedL2WaferFiles(
  files: File[]
): Promise<{ wafers: WaferSpec[]; truncatedFromCount: number | null }> {
  const parsedWafers: WaferSpec[] = [];

  for (const file of files) {
    const text = await file.text();
    const trimmed = text.trim();
    if (!trimmed) continue;

    if (file.name.toLowerCase().endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const jsonData = JSON.parse(trimmed);
      const rawList: unknown[] = Array.isArray(jsonData)
        ? jsonData
        : Array.isArray(jsonData?.wafers)
          ? jsonData.wafers
          : [jsonData];

      rawList.forEach((rawItem, idx) => {
        const w = normalizeJsonWaferObject(rawItem, file.name, idx + 1);
        if (w) parsedWafers.push(w);
      });
    } else {
      const fromCsv = parseCsvWaferText(trimmed, file.name);
      parsedWafers.push(...fromCsv);
    }
  }

  let truncatedFromCount: number | null = null;
  if (parsedWafers.length > MAX_L2_WAFERS) {
    truncatedFromCount = parsedWafers.length;
    parsedWafers.length = MAX_L2_WAFERS;
  }

  // Reassign sequential slot numbers 1..K
  const finalized = parsedWafers.map((w, i) => ({
    ...w,
    slotNo: w.slotNo ?? i + 1,
    name: w.name || `Slot #${String(i + 1).padStart(2, '0')}`,
  }));

  return { wafers: finalized, truncatedFromCount };
}

function normalizeJsonWaferObject(
  raw: unknown,
  fileName: string,
  fallbackIndex: number
): WaferSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawDies = Array.isArray(obj.dies)
    ? obj.dies
    : Array.isArray(obj.chips)
      ? obj.chips
      : Array.isArray(obj.coordinates)
        ? obj.coordinates
        : null;

  if (!rawDies || rawDies.length === 0) return null;

  const parsedDies: WaferDie[] = [];
  for (const item of rawDies) {
    if (Array.isArray(item) && item.length >= 2) {
      const x = Number(item[0]);
      const y = Number(item[1]);
      const isGood = item.length >= 3 ? Boolean(item[2]) && Number(item[2]) !== 0 : true;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        parsedDies.push({ x: Math.round(x), y: Math.round(y), isGood, bin: isGood ? 1 : 5 });
      }
    } else if (item && typeof item === 'object') {
      const d = item as Record<string, unknown>;
      const x = Number(d.x ?? d.X ?? d.col);
      const y = Number(d.y ?? d.Y ?? d.row);
      const isGood =
        d.isGood !== undefined
          ? Boolean(d.isGood)
          : d.good !== undefined
            ? Boolean(d.good)
            : d.bin !== undefined
              ? Number(d.bin) === 1
              : true;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        parsedDies.push({ x: Math.round(x), y: Math.round(y), isGood, bin: isGood ? 1 : 5 });
      }
    }
  }

  if (parsedDies.length === 0) return null;

  const completedDies = ensurePhysicalWaferSilhouette(parsedDies);
  const goodDieCount = completedDies.filter((d) => d.isGood).length;
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const idStr = String(obj.id ?? `${baseName}-W${String(fallbackIndex).padStart(2, '0')}`);
  const nameStr = String(obj.name ?? `Slot #${String(fallbackIndex).padStart(2, '0')} (${idStr})`);

  return {
    id: idStr,
    name: nameStr,
    productCode: String(obj.productCode ?? 'FILE-IMPORT'),
    diameterMm: 300,
    dieSizeXMm: 6.0,
    dieSizeYMm: 6.0,
    notchDirection: 'DOWN',
    sourceType: 'FILE_IMPORT',
    lotId: String(obj.lotId ?? baseName),
    slotNo: typeof obj.slotNo === 'number' ? obj.slotNo : fallbackIndex,
    dies: completedDies,
    netDieCount: completedDies.length,
    goodDieCount,
  };
}

function parseCsvWaferText(csvText: string, fileName: string): WaferSpec[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length === 0) return [];

  const firstTokens = lines[0].split(/[,\t;]+/).map((s) => s.trim().toLowerCase());
  const hasHeader = firstTokens.some((t) =>
    ['wafer', 'wafer_id', 'slot', 'x', 'y', 'col', 'row', 'bin', 'is_good', 'good'].includes(t)
  );

  let waferCol = -1;
  let xCol = 0;
  let yCol = 1;
  let goodCol = -1;
  let isBinFormat = false;

  if (hasHeader) {
    waferCol = firstTokens.findIndex((t) =>
      ['wafer', 'wafer_id', 'slot', 'waferid'].includes(t)
    );
    const fx = firstTokens.findIndex((t) => ['x', 'col', 'die_x'].includes(t));
    const fy = firstTokens.findIndex((t) => ['y', 'row', 'die_y'].includes(t));
    if (fx >= 0) xCol = fx;
    if (fy >= 0) yCol = fy;
    const fg = firstTokens.findIndex((t) =>
      ['is_good', 'good', 'pass', 'bin', 'status'].includes(t)
    );
    if (fg >= 0) {
      goodCol = fg;
      isBinFormat = firstTokens[fg] === 'bin';
    }
  } else if (firstTokens.length >= 4 && Number.isNaN(Number(firstTokens[0]))) {
    waferCol = 0;
    xCol = 1;
    yCol = 2;
    goodCol = 3;
  } else if (firstTokens.length >= 3) {
    xCol = 0;
    yCol = 1;
    goodCol = 2;
  }

  const grouped = new Map<string, WaferDie[]>();
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const startRow = hasHeader ? 1 : 0;

  for (let i = startRow; i < lines.length; i++) {
    const cols = lines[i].split(/[,\t;]+/).map((s) => s.trim());
    if (cols.length <= Math.max(xCol, yCol)) continue;

    const wKey = waferCol >= 0 && cols[waferCol] ? cols[waferCol] : baseName;
    const x = Number(cols[xCol]);
    const y = Number(cols[yCol]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    let isGood = true;
    if (goodCol >= 0 && cols[goodCol] !== undefined && cols[goodCol] !== '') {
      const rawVal = cols[goodCol].toLowerCase();
      if (isBinFormat) {
        isGood = Number(rawVal) === 1 || rawVal === 'good' || rawVal === 'pass';
      } else {
        isGood =
          rawVal === '1' ||
          rawVal === 'true' ||
          rawVal === 'good' ||
          rawVal === 'pass' ||
          rawVal === 'y';
      }
    }

    let arr = grouped.get(wKey);
    if (!arr) {
      arr = [];
      grouped.set(wKey, arr);
    }
    arr.push({ x: Math.round(x), y: Math.round(y), isGood, bin: isGood ? 1 : 5 });
  }

  const results: WaferSpec[] = [];
  let idx = 1;
  for (const [wKey, rawDies] of grouped.entries()) {
    const completedDies = ensurePhysicalWaferSilhouette(rawDies);
    const goodDieCount = completedDies.filter((d) => d.isGood).length;
    results.push({
      id: `${wKey}`,
      name: `Slot #${String(idx).padStart(2, '0')} (${wKey})`,
      productCode: 'CSV-IMPORT',
      diameterMm: 300,
      dieSizeXMm: 6.0,
      dieSizeYMm: 6.0,
      notchDirection: 'DOWN',
      sourceType: 'FILE_IMPORT',
      lotId: baseName,
      slotNo: idx,
      dies: completedDies,
      netDieCount: completedDies.length,
      goodDieCount,
    });
    idx++;
  }
  return results;
}

/**
 * 업로드된 파일에 Good 칩 좌표만 들어있는 경우(모든 칩이 isGood === true이고 중간 구멍이 비어 있는 경우),
 * 외곽 반경을 추정해 물리적 원형 웨이퍼 실루엣(Fail 칩 포함)을 자동 복원하여
 * '웨이퍼 내부 최소 진입 Para' 및 '외부 이탈 최소화' 제약이 실제 실리콘 웨이퍼 경계 기준으로 동작하게 합니다.
 */
function ensurePhysicalWaferSilhouette(dies: WaferDie[]): WaferDie[] {
  const hasExplicitFail = dies.some((d) => !d.isGood);
  if (hasExplicitFail || dies.length === 0) {
    return dies;
  }

  // Estimate center & max radius of provided good dies
  let maxR2 = 0;
  const goodMap = new Set<string>();
  for (const d of dies) {
    goodMap.add(`${d.x},${d.y}`);
    const r2 = (d.x + 0.5) * (d.x + 0.5) + (d.y + 0.5) * (d.y + 0.5);
    if (r2 > maxR2) maxR2 = r2;
  }

  const estCircleArea = Math.PI * maxR2;
  // If good dies already fill >= 92% of the circle, it's a full map; otherwise reconstruct fail background dies
  if (dies.length >= estCircleArea * 0.92) {
    return dies;
  }

  const maxC = Math.ceil(Math.sqrt(maxR2));
  const fullDies: WaferDie[] = [];
  for (let y = -maxC; y <= maxC; y++) {
    for (let x = -maxC; x <= maxC; x++) {
      const r2 = (x + 0.5) * (x + 0.5) + (y + 0.5) * (y + 0.5);
      if (r2 <= maxR2 + 0.25) {
        const isGood = goodMap.has(`${x},${y}`);
        fullDies.push({
          x,
          y,
          isGood,
          bin: isGood ? 1 : 5,
        });
      }
    }
  }
  return fullDies;
}

/**
 * 사용자가 파일 업로드를 즉시 테스트해 볼 수 있도록 샘플 L2 멀티 웨이퍼 JSON 문자열을 생성합니다.
 */
export function buildSampleL2UploadJson(waferCount = 12): string {
  const sampleLot = loadL2LotFromBinDb('LOT-FOUP-25-316').slice(0, waferCount);
  const payload = {
    lotId: 'SAMPLE-FILE-LOT-25',
    exportedAt: new Date().toISOString(),
    wafers: sampleLot.map((w) => ({
      id: w.id,
      name: w.name,
      slotNo: w.slotNo,
      dies: w.dies.map((d) => ({ x: d.x, y: d.y, isGood: d.isGood })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}
