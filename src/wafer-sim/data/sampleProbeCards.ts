import type { ProbeCardDut, ProbeCardSpec } from '../types';

export type DutNumberingOrder = 'click-order' | 'row-major' | 'col-major' | 'snake';

/**
 * 임의의 (dx, dy) 좌표 목록을 좌상단 기준 (minDx=0, minDy=0)으로 정규화하고
 * 지정된 정렬 규칙에 따라 1..N 순차 DUT 번호를 부여합니다.
 */
export function buildNormalizedProbeCard(params: {
  id: string;
  name: string;
  description: string;
  source: 'EXTERNAL_DB' | 'CUSTOM_USER';
  rawCoords: Array<{ dx: number; dy: number }>;
  numberingOrder?: DutNumberingOrder;
}): ProbeCardSpec {
  const {
    id,
    name,
    description,
    source,
    rawCoords,
    numberingOrder = 'click-order',
  } = params;

  if (rawCoords.length === 0) {
    return {
      id,
      name,
      description,
      source,
      duts: [],
      width: 0,
      height: 0,
    };
  }

  // Deduplicate coordinates while preserving original click order
  const seen = new Set<string>();
  const unique: Array<{ dx: number; dy: number; origIdx: number }> = [];
  rawCoords.forEach((pt, idx) => {
    const key = `${pt.dx},${pt.dy}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push({ dx: pt.dx, dy: pt.dy, origIdx: idx });
    }
  });

  let minDx = Infinity;
  let maxDx = -Infinity;
  let minDy = Infinity;
  let maxDy = -Infinity;
  for (const pt of unique) {
    if (pt.dx < minDx) minDx = pt.dx;
    if (pt.dx > maxDx) maxDx = pt.dx;
    if (pt.dy < minDy) minDy = pt.dy;
    if (pt.dy > maxDy) maxDy = pt.dy;
  }

  const shifted = unique.map((pt) => ({
    dx: pt.dx - minDx,
    dy: pt.dy - minDy,
    origIdx: pt.origIdx,
  }));

  if (numberingOrder === 'row-major') {
    shifted.sort((a, b) => (a.dy !== b.dy ? a.dy - b.dy : a.dx - b.dx));
  } else if (numberingOrder === 'col-major') {
    shifted.sort((a, b) => (a.dx !== b.dx ? a.dx - b.dx : a.dy - b.dy));
  } else if (numberingOrder === 'snake') {
    shifted.sort((a, b) => {
      if (a.dy !== b.dy) return a.dy - b.dy;
      return a.dy % 2 === 0 ? a.dx - b.dx : b.dx - a.dx;
    });
  } else {
    shifted.sort((a, b) => a.origIdx - b.origIdx);
  }

  const duts: ProbeCardDut[] = shifted.map((pt, i) => ({
    dutNumber: i + 1,
    dx: pt.dx,
    dy: pt.dy,
  }));

  return {
    id,
    name,
    description,
    source,
    duts,
    width: maxDx - minDx + 1,
    height: maxDy - minDy + 1,
  };
}

function makeRectCoords(cols: number, rows: number): Array<{ dx: number; dy: number }> {
  const arr: Array<{ dx: number; dy: number }> = [];
  for (let dy = 0; dy < rows; dy++) {
    for (let dx = 0; dx < cols; dx++) {
      arr.push({ dx, dy });
    }
  }
  return arr;
}

/**
 * 외부 DB (TB_PROBECARD_MST)에서 로드되는 표준 프로브카드 목록
 * 모든 프로브카드는 1..N 순차 DUT 번호(dutNumber)를 포함합니다.
 */
export const EXTERNAL_DB_PROBE_CARDS: ProbeCardSpec[] = [
  buildNormalizedProbeCard({
    id: 'PC-DB-2X4-8P',
    name: 'PC-2x4-8P (8 Para · 2×4 표준 매트릭스)',
    description: '양산 범용 8-Para (2행 × 4열) 프로브카드 · DUT 1~8 행 우선 배치',
    source: 'EXTERNAL_DB',
    rawCoords: makeRectCoords(4, 2),
    numberingOrder: 'row-major',
  }),
  buildNormalizedProbeCard({
    id: 'PC-DB-1X4-4P',
    name: 'PC-1x4-4P (4 Para · 1×4 일자형)',
    description: '소형/에지 추종성이 우수한 4-Para 수평 1열 프로브카드 · DUT 1~4',
    source: 'EXTERNAL_DB',
    rawCoords: makeRectCoords(4, 1),
    numberingOrder: 'row-major',
  }),
  buildNormalizedProbeCard({
    id: 'PC-DB-DIAG-8P',
    name: 'PC-DIAG-8P (8 Para · 계단형 사선 에지 특화)',
    description: '원형 웨이퍼 곡률 에지 이탈을 줄이기 위한 2×2 계단형 8-Para · DUT 1~8',
    source: 'EXTERNAL_DB',
    rawCoords: [
      { dx: 0, dy: 0 },
      { dx: 1, dy: 0 },
      { dx: 1, dy: 1 },
      { dx: 2, dy: 1 },
      { dx: 2, dy: 2 },
      { dx: 3, dy: 2 },
      { dx: 3, dy: 3 },
      { dx: 4, dy: 3 },
    ],
    numberingOrder: 'click-order',
  }),
  buildNormalizedProbeCard({
    id: 'PC-DB-4X4-16P',
    name: 'PC-4x4-16P (16 Para · 4×4 정방 매트릭스)',
    description: '중·대용량 웨이퍼용 16-Para 정방형 프로브카드 · DUT 1~16 스네이크 배선',
    source: 'EXTERNAL_DB',
    rawCoords: makeRectCoords(4, 4),
    numberingOrder: 'snake',
  }),
  buildNormalizedProbeCard({
    id: 'PC-DB-SKIP-8P',
    name: 'PC-SKIP-8P (8 Para · 체스판 Skip-Die형)',
    description: '패드 간격 및 발열 분산을 위한 4×4 격자 내 징검다리 8-Para · DUT 1~8',
    source: 'EXTERNAL_DB',
    rawCoords: [
      { dx: 0, dy: 0 },
      { dx: 2, dy: 0 },
      { dx: 1, dy: 1 },
      { dx: 3, dy: 1 },
      { dx: 0, dy: 2 },
      { dx: 2, dy: 2 },
      { dx: 1, dy: 3 },
      { dx: 3, dy: 3 },
    ],
    numberingOrder: 'row-major',
  }),
  buildNormalizedProbeCard({
    id: 'PC-DB-4X8-32P',
    name: 'PC-4x8-32P (32 Para · 4×8 대용량 고속형)',
    description: '1만 ~ 2만 넷다이 고속 테스트용 32-Para 프로브카드 · DUT 1~32',
    source: 'EXTERNAL_DB',
    rawCoords: makeRectCoords(8, 4),
    numberingOrder: 'row-major',
  }),
  buildNormalizedProbeCard({
    id: 'PC-DB-8X8-64P',
    name: 'PC-8x8-64P (64 Para · 8×8 초고밀도 메모리용)',
    description: '1.5만 ~ 2만 넷다이 초고속 전수 테스트용 64-Para 프로브카드 · DUT 1~64',
    source: 'EXTERNAL_DB',
    rawCoords: makeRectCoords(8, 8),
    numberingOrder: 'snake',
  }),
];
