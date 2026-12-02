import type { OrderingAlgorithmId, PlacedShot, SolverResult } from '../types';

export interface RawShotAnchor {
  id: number;
  sx: number;
  sy: number;
  centerX: number;
  centerY: number;
}

export interface OrderingAlgorithmMeta {
  id: OrderingAlgorithmId;
  name: string;
  shortLabel: string;
  badge: string;
  description: string;
  isDefault?: boolean;
}

/**
 * Shot 이동경로 정렬(인덱싱) 알고리즘 전략 레지스트리
 */
export const ORDERING_ALGORITHMS: OrderingAlgorithmMeta[] = [
  {
    id: 'tsp-2opt',
    name: 'TSP (최근접 이웃 + 2-Opt 최단 경로)',
    shortLabel: 'TSP 최단 경로',
    badge: '현재 기본값',
    description:
      '외판원 순회(TSP) 휴리스틱과 2-Opt 교차 제거를 결합해 프로버 스테이지 이동 거리를 최소화합니다.',
    isDefault: true,
  },
  {
    id: 'zigzag-horizontal',
    name: '가로 지그재그 (좌↔우 행 스네이크)',
    shortLabel: '가로 지그재그',
    badge: '이동경로',
    description:
      '상단 행부터 하단 행으로 내려가며 좌→우, 우→좌 수평 지그재그(Boustrophedon) 방향으로 스캔합니다.',
  },
  {
    id: 'zigzag-vertical',
    name: '세로 지그재그 (상↕하 열 스네이크)',
    shortLabel: '세로 지그재그',
    badge: '이동경로',
    description:
      '좌측 열부터 우측 열로 이동하며 상→하, 하→상 수직 지그재그 방향으로 스테이지를 스윕합니다.',
  },
  {
    id: 'row-major',
    name: '단방향 래스터 (좌→우 행 순차)',
    shortLabel: '단방향 래스터',
    badge: '비교 기준선',
    description:
      '매 행마다 좌측 끝으로 복귀하며 좌→우 단방향으로 정렬합니다 (이동 거리 비교 기준선).',
  },
];

function dist(a: RawShotAnchor, b: RawShotAnchor): number {
  return Math.hypot(a.centerX - b.centerX, a.centerY - b.centerY);
}

/**
 * TSP (Nearest Neighbor from top-left-most shot + Bounded 2-Opt Local Search)
 */
function orderByTsp2Opt(shots: RawShotAnchor[]): RawShotAnchor[] {
  const n = shots.length;
  if (n <= 2) return [...shots];

  let startIdx = 0;
  let bestStartScore = Infinity;
  for (let i = 0; i < n; i++) {
    const score = shots[i].centerY * 2 + shots[i].centerX;
    if (score < bestStartScore) {
      bestStartScore = score;
      startIdx = i;
    }
  }

  const visited = new Uint8Array(n);
  const tour = new Int32Array(n);
  tour[0] = startIdx;
  visited[startIdx] = 1;

  for (let step = 1; step < n; step++) {
    const prev = shots[tour[step - 1]];
    let bestNext = -1;
    let bestD2 = Infinity;
    for (let j = 0; j < n; j++) {
      if (visited[j]) continue;
      const dx = prev.centerX - shots[j].centerX;
      const dy = prev.centerY - shots[j].centerY;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestNext = j;
      }
    }
    tour[step] = bestNext;
    visited[bestNext] = 1;
  }

  const maxPasses = n <= 600 ? 12 : n <= 1800 ? 5 : 3;
  const windowSize = n <= 800 ? n : 140;

  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;
    for (let i = 0; i < n - 2; i++) {
      const a = shots[tour[i]];
      const b = shots[tour[i + 1]];
      const dab = dist(a, b);
      const kLimit = Math.min(n - 1, i + 2 + windowSize);

      for (let k = i + 2; k <= kLimit; k++) {
        const c = shots[tour[k]];
        if (k === n - 1) {
          const dac = dist(a, c);
          if (dac + 1e-6 < dab) {
            let l = i + 1;
            let r = k;
            while (l < r) {
              const tmp = tour[l];
              tour[l] = tour[r];
              tour[r] = tmp;
              l++;
              r--;
            }
            improved = true;
          }
        } else {
          const d = shots[tour[k + 1]];
          const currentLen = dab + dist(c, d);
          const swappedLen = dist(a, c) + dist(b, d);
          if (swappedLen + 1e-6 < currentLen) {
            let l = i + 1;
            let r = k;
            while (l < r) {
              const tmp = tour[l];
              tour[l] = tour[r];
              tour[r] = tmp;
              l++;
              r--;
            }
            improved = true;
            break;
          }
        }
      }
    }
    if (!improved) break;
  }

  const ordered: RawShotAnchor[] = new Array(n);
  for (let i = 0; i < n; i++) {
    ordered[i] = shots[tour[i]];
  }
  return ordered;
}

/**
 * 1차원 축(행 또는 열) 기준 자연스러운 밴드 간격(Pitch)을 추정하여 밴드 그룹핑 허용오차를 계산합니다.
 */
function estimateAxisBandTolerance(sortedCoords: number[]): number {
  const diffs: number[] = [];
  for (let i = 1; i < sortedCoords.length; i++) {
    const d = sortedCoords[i] - sortedCoords[i - 1];
    if (d > 0.45) {
      diffs.push(d);
    }
  }
  if (diffs.length === 0) return 0.9;
  diffs.sort((a, b) => a - b);
  const stride = diffs[Math.floor(diffs.length * 0.6)];
  return Math.max(0.85, Math.min(3.2, stride * 0.48));
}

/**
 * 가로 지그재그: 상단 행 → 하단 행 순으로 내려가며 좌→우 / 우→좌 교번 스캔
 */
function orderByHorizontalZigzag(shots: RawShotAnchor[]): RawShotAnchor[] {
  if (shots.length <= 1) return [...shots];
  const sortedY = [...shots].sort((a, b) =>
    a.centerY !== b.centerY ? a.centerY - b.centerY : a.centerX - b.centerX
  );
  const tolY = estimateAxisBandTolerance(sortedY.map((s) => s.centerY));

  const bands: RawShotAnchor[][] = [];
  let currentBand: RawShotAnchor[] = [sortedY[0]];
  let bandMeanY = sortedY[0].centerY;

  for (let i = 1; i < sortedY.length; i++) {
    const s = sortedY[i];
    if (Math.abs(s.centerY - bandMeanY) <= tolY) {
      currentBand.push(s);
      bandMeanY =
        (bandMeanY * (currentBand.length - 1) + s.centerY) / currentBand.length;
    } else {
      bands.push(currentBand);
      currentBand = [s];
      bandMeanY = s.centerY;
    }
  }
  bands.push(currentBand);

  const result: RawShotAnchor[] = [];
  bands.forEach((band, idx) => {
    band.sort((a, b) =>
      idx % 2 === 0 ? a.centerX - b.centerX : b.centerX - a.centerX
    );
    result.push(...band);
  });
  return result;
}

/**
 * 세로 지그재그: 좌측 열 → 우측 열 순으로 이동하며 상→하 / 하→상 교번 스캔
 */
function orderByVerticalZigzag(shots: RawShotAnchor[]): RawShotAnchor[] {
  if (shots.length <= 1) return [...shots];
  const sortedX = [...shots].sort((a, b) =>
    a.centerX !== b.centerX ? a.centerX - b.centerX : a.centerY - b.centerY
  );
  const tolX = estimateAxisBandTolerance(sortedX.map((s) => s.centerX));

  const cols: RawShotAnchor[][] = [];
  let currentCol: RawShotAnchor[] = [sortedX[0]];
  let colMeanX = sortedX[0].centerX;

  for (let i = 1; i < sortedX.length; i++) {
    const s = sortedX[i];
    if (Math.abs(s.centerX - colMeanX) <= tolX) {
      currentCol.push(s);
      colMeanX =
        (colMeanX * (currentCol.length - 1) + s.centerX) / currentCol.length;
    } else {
      cols.push(currentCol);
      currentCol = [s];
      colMeanX = s.centerX;
    }
  }
  cols.push(currentCol);

  const result: RawShotAnchor[] = [];
  cols.forEach((col, idx) => {
    col.sort((a, b) =>
      idx % 2 === 0 ? a.centerY - b.centerY : b.centerY - a.centerY
    );
    result.push(...col);
  });
  return result;
}

function orderByRowMajor(shots: RawShotAnchor[]): RawShotAnchor[] {
  return [...shots].sort((a, b) =>
    a.sy !== b.sy ? a.sy - b.sy : a.sx - b.sx
  );
}

export function orderPlacedShots(
  shots: RawShotAnchor[],
  algorithm: OrderingAlgorithmId
): { ordered: RawShotAnchor[]; totalDistance: number; elapsedMs: number } {
  const t0 = performance.now();
  let ordered: RawShotAnchor[];

  switch (algorithm) {
    case 'zigzag-horizontal':
      ordered = orderByHorizontalZigzag(shots);
      break;
    case 'zigzag-vertical':
      ordered = orderByVerticalZigzag(shots);
      break;
    case 'row-major':
      ordered = orderByRowMajor(shots);
      break;
    case 'tsp-2opt':
    default:
      ordered = orderByTsp2Opt(shots);
      break;
  }

  let totalDistance = 0;
  for (let i = 1; i < ordered.length; i++) {
    totalDistance += dist(ordered[i - 1], ordered[i]);
  }

  return {
    ordered,
    totalDistance,
    elapsedMs: performance.now() - t0,
  };
}

/**
 * 이미 최적화가 완료된 SolverResult가 있을 때, MILP 재계산 없이
 * 선택한 이동경로 알고리즘으로 즉시 Shot 순서(1..N)와 총 이동 거리를 재계산합니다.
 */
export function reorderSolverResult(
  prevResult: SolverResult,
  algorithm: OrderingAlgorithmId
): SolverResult {
  if (
    prevResult.shots.length <= 1 ||
    prevResult.status === 'infeasible' ||
    prevResult.status === 'error'
  ) {
    return prevResult;
  }

  const rawAnchors: RawShotAnchor[] = prevResult.shots.map((s, idx) => ({
    id: idx,
    sx: s.sx,
    sy: s.sy,
    centerX: s.centerX,
    centerY: s.centerY,
  }));

  const { ordered, totalDistance, elapsedMs } = orderPlacedShots(
    rawAnchors,
    algorithm
  );

  const resequencedShots: PlacedShot[] = ordered.map((anchor, newIdx) => ({
    ...prevResult.shots[anchor.id],
    sequence: newIdx + 1,
  }));

  return {
    ...prevResult,
    shots: resequencedShots,
    stageTravelDistancePitch: totalDistance,
    orderingTimeMs: elapsedMs,
  };
}
