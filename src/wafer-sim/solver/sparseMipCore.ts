import type { Highs } from 'highs';
import type {
  PlacedShot,
  ProbeCardSpec,
  ShotDutContactDetail,
  SolverParameters,
  SolverResult,
  SparseMatrixStats,
  WaferDie,
} from '../types';
import { orderPlacedShots, type RawShotAnchor } from './shotOrdering';

interface CandidateShotCol {
  sx: number;
  sy: number;
  inWaferCount: number;
  outWaferCount: number;
  targetCoveredCount: number;
  cost: number;
}

/**
 * 2D 정수 좌표 (x, y)를 충돌 없는 32비트 정수 키로 인코딩 (-4000..+4000 범위 안전)
 */
function coordKey(x: number, y: number): number {
  return (x + 4096) * 16384 + (y + 4096);
}

/**
 * CSC 희소행렬(Sparse Matrix) 위에서 동작하는 고속 Inward-Priority 그리디 + 잉여 샷 제거 Warm-Start 생성기
 * rowLower[i] <= activity[i] <= rowUpper[i] 제약을 엄격히 준수하는 유효 초기 정수해를 도출합니다.
 */
function buildSparseWarmStart(
  numRows: number,
  numCols: number,
  starts: Int32Array,
  indices: Int32Array,
  colCost: Float64Array,
  rowLower: Float64Array,
  rowUpper: Float64Array
): Float64Array | null {
  if (numRows === 0 || numCols === 0) return null;

  // Build CSR row -> cols for fast uncovered-die lookup
  const rowCounts = new Int32Array(numRows);
  for (let p = 0; p < indices.length; p++) {
    rowCounts[indices[p]]++;
  }
  const rowPtr = new Int32Array(numRows + 1);
  for (let i = 0; i < numRows; i++) {
    rowPtr[i + 1] = rowPtr[i] + rowCounts[i];
  }
  const rowCols = new Int32Array(indices.length);
  const writeCursor = new Int32Array(rowPtr);
  for (let j = 0; j < numCols; j++) {
    for (let p = starts[j]; p < starts[j + 1]; p++) {
      const r = indices[p];
      rowCols[writeCursor[r]++] = j;
    }
  }

  // Sort uncovered target rows (rowLower >= 1) by ascending degree (hardest-to-cover edge dies first!)
  const targetRows: number[] = [];
  for (let i = 0; i < numRows; i++) {
    if (rowLower[i] >= 1) {
      if (rowCounts[i] === 0) return null;
      targetRows.push(i);
    }
  }
  targetRows.sort((a, b) => rowCounts[a] - rowCounts[b]);

  const activity = new Int32Array(numRows);
  const chosen = new Uint8Array(numCols);
  const chosenList: number[] = [];

  for (let idx = 0; idx < targetRows.length; idx++) {
    const r = targetRows[idx];
    if (activity[r] >= rowLower[r]) continue;

    let bestCol = -1;
    let bestScore = Infinity;

    for (let rp = rowPtr[r]; rp < rowPtr[r + 1]; rp++) {
      const col = rowCols[rp];
      if (chosen[col]) continue;

      // Check rowUpper feasibility if we pick `col`
      let feasible = true;
      let newlyCovered = 0;
      let dupAdded = 0;
      for (let cp = starts[col]; cp < starts[col + 1]; cp++) {
        const rr = indices[cp];
        if (activity[rr] + 1 > rowUpper[rr]) {
          feasible = false;
          break;
        }
        if (rowLower[rr] >= 1 && activity[rr] === 0) {
          newlyCovered++;
        } else {
          dupAdded++;
        }
      }
      if (!feasible || newlyCovered === 0) continue;

      // Minimize colCost per newly covered die, strongly preferring 0-overhang shots
      const score = colCost[col] / newlyCovered + dupAdded * 4.5;
      if (score < bestScore) {
        bestScore = score;
        bestCol = col;
      }
    }

    if (bestCol < 0) {
      // Greedy couldn't complete without violating rowUpper -> let exact HiGHS MILP try!
      return null;
    }

    chosen[bestCol] = 1;
    chosenList.push(bestCol);
    for (let cp = starts[bestCol]; cp < starts[bestCol + 1]; cp++) {
      activity[indices[cp]]++;
    }
  }

  // Backward redundancy pruning (remove any chosen shot whose covered target dies all have activity >= 2)
  // Process highest-cost (e.g. overhanging) shots first!
  chosenList.sort((a, b) => colCost[b] - colCost[a]);
  for (const col of chosenList) {
    let removable = true;
    for (let cp = starts[col]; cp < starts[col + 1]; cp++) {
      const rr = indices[cp];
      if (activity[rr] - 1 < rowLower[rr]) {
        removable = false;
        break;
      }
    }
    if (removable) {
      chosen[col] = 0;
      for (let cp = starts[col]; cp < starts[col + 1]; cp++) {
        activity[indices[cp]]--;
      }
    }
  }

  const colValue = new Float64Array(numCols);
  for (let j = 0; j < numCols; j++) {
    colValue[j] = chosen[j];
  }
  return colValue;
}

/**
 * 구글 OR-Tools 스타일의 ILP/MIP 최적화 솔버 (HiGHS WebAssembly + CSC 희소행렬 엔진)
 * - 20,000개 넷다이 규모도 브라우저 Web Worker에서 1~2초 내외로 고속 최적화
 * - 웨이퍼 외부 이탈(Overhang) 최소화 + 최소 내부 진입 Para 하드 제약 + 중복콘택 상한 제약 반영
 */
export function solveWaferShotMapWithHighs(
  highs: Highs,
  waferDies: WaferDie[],
  probeCard: ProbeCardSpec,
  params: SolverParameters
): SolverResult {
  const tStart = performance.now();
  const duts = probeCard.duts;
  const para = duts.length;

  if (para === 0) {
    return createEmptyOrErrorResult(
      'error',
      '프로브카드에 활성화된 DUT가 없습니다. 최소 1개 이상의 DUT를 배치해 주세요.',
      0
    );
  }

  const clampedMinPara = Math.max(1, Math.min(para, Math.round(params.minParaInWafer)));
  const maxDup = Math.max(0, Math.round(params.maxDuplicateContacts));

  // 1. Wafer 전체 물리 다이 맵(W) 및 최적화 타겟 Good 다이(T) 인덱싱
  const waferKeySet = new Set<number>();
  const targetDieKeyToRow = new Map<number, number>();
  const targetDies: WaferDie[] = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < waferDies.length; i++) {
    const d = waferDies[i];
    const k = coordKey(d.x, d.y);
    waferKeySet.add(k);
    if (d.x < minX) minX = d.x;
    if (d.x > maxX) maxX = d.x;
    if (d.y < minY) minY = d.y;
    if (d.y > maxY) maxY = d.y;

    if (d.isGood) {
      if (!targetDieKeyToRow.has(k)) {
        targetDieKeyToRow.set(k, targetDies.length);
        targetDies.push(d);
      }
    }
  }

  const numRows = targetDies.length;
  if (numRows === 0) {
    return {
      status: 'optimal',
      message: '테스트 대상 Good Chip이 0개이므로 추가 Shot이 필요하지 않습니다.',
      shots: [],
      dieContactCounts: {},
      totalShots: 0,
      totalTargetDies: 0,
      coveredTargetDies: 0,
      coveragePercent: 100,
      totalDuplicateContacts: 0,
      maxContactsOnSingleDie: 0,
      totalOutWaferNeedles: 0,
      outWaferShotsCount: 0,
      stageTravelDistancePitch: 0,
      solveTimeMs: performance.now() - tStart,
      orderingTimeMs: 0,
      matrixStats: {
        numRows: 0,
        numCols: 0,
        nnz: 0,
        sparsityPercent: 100,
        denseMemoryMb: 0,
        sparseMemoryMb: 0,
      },
      solverEngineLabel: `HiGHS ${highs.version.string} WASM (MILP)`,
    };
  }

  // Probe card offset bounds & visual centroid offset
  let minDx = Infinity;
  let maxDx = -Infinity;
  let minDy = Infinity;
  let maxDy = -Infinity;
  let sumDx = 0;
  let sumDy = 0;
  for (let k = 0; k < para; k++) {
    const { dx, dy } = duts[k];
    if (dx < minDx) minDx = dx;
    if (dx > maxDx) maxDx = dx;
    if (dy < minDy) minDy = dy;
    if (dy > maxDy) maxDy = dy;
    sumDx += dx;
    sumDy += dy;
  }
  const avgDx = sumDx / para;
  const avgDy = sumDy / para;
  const spanX = Math.max(1, maxDx - minDx + 1);
  const spanY = Math.max(1, maxDy - minDy + 1);

  // 2. CSC(Compressed Sparse Column) 후보 샷 행렬 생성
  // 제약 반영: 웨이퍼 내부 안착 Para 수 >= clampedMinPara 인 후보 샷만 열(Column)로 허용
  const startsList: number[] = [0];
  const indicesList: number[] = [];
  const candidates: CandidateShotCol[] = [];
  const rowDegree = new Int32Array(numRows);
  const tempCoveredRows: number[] = [];

  for (let sy = minY - maxDy; sy <= maxY - minDy; sy++) {
    for (let sx = minX - maxDx; sx <= maxX - minDx; sx++) {
      let inWaferCount = 0;
      tempCoveredRows.length = 0;

      for (let k = 0; k < para; k++) {
        const key = coordKey(sx + duts[k].dx, sy + duts[k].dy);
        if (waferKeySet.has(key)) {
          inWaferCount++;
          const tRow = targetDieKeyToRow.get(key);
          if (tRow !== undefined) {
            tempCoveredRows.push(tRow);
          }
        }
      }

      if (inWaferCount >= clampedMinPara && tempCoveredRows.length > 0) {
        tempCoveredRows.sort((a, b) => a - b);
        // Deduplicate just in case custom probe card had overlapping offsets
        let prev = -1;
        let uniqueTargetCount = 0;
        for (let c = 0; c < tempCoveredRows.length; c++) {
          const r = tempCoveredRows[c];
          if (r !== prev) {
            indicesList.push(r);
            rowDegree[r]++;
            prev = r;
            uniqueTargetCount++;
          }
        }
        startsList.push(indicesList.length);

        const outWaferCount = para - inWaferCount;
        const nonTargetInWafer = inWaferCount - uniqueTargetCount;
        // Objective:
        // 1순위: 바깥으로 나가는 니들(outWaferCount) 강력 페널티 (니들 1개 이탈 비용 = 2,500 vs 샷 1회 비용 = 100)
        // 2순위: 총 샷 횟수 최소화 (+100/shot)
        // 3순위: L2/L3에서 불량 칩 불필요 터치 미세 타이브레이커 (+0.05)
        const cost = 100 + outWaferCount * 2500 + nonTargetInWafer * 0.05;

        candidates.push({
          sx,
          sy,
          inWaferCount,
          outWaferCount,
          targetCoveredCount: uniqueTargetCount,
          cost,
        });
      }
    }
  }

  const numCols = candidates.length;
  const nnz = indicesList.length;
  const starts = new Int32Array(startsList);
  const indices = new Int32Array(indicesList);

  const denseEntries = numRows * Math.max(1, numCols);
  const sparsityPercent =
    denseEntries > 0 ? Math.max(0, (1 - nnz / denseEntries) * 100) : 100;
  const denseMemoryMb = (numRows * numCols * 8) / (1024 * 1024);
  const sparseMemoryMb =
    ((starts.byteLength + indices.byteLength + nnz * 8) / (1024 * 1024));

  const matrixStats: SparseMatrixStats = {
    numRows,
    numCols,
    nnz,
    sparsityPercent,
    denseMemoryMb,
    sparseMemoryMb,
  };

  // 3. 즉각적인 커버 불가(Zero-degree) 칩 검출 -> 최적해 없음 반환
  let zeroDegreeCount = 0;
  let sampleUncoveredCoord = '';
  for (let i = 0; i < numRows; i++) {
    if (rowDegree[i] === 0) {
      if (zeroDegreeCount === 0) {
        sampleUncoveredCoord = `(${targetDies[i].x}, ${targetDies[i].y})`;
      }
      zeroDegreeCount++;
    }
  }

  if (zeroDegreeCount > 0) {
    return buildInfeasibleResult(
      `최소 웨이퍼 내부 진입 Para 조건(${clampedMinPara}/${para} Para 이상)을 만족하는 어떤 후보 샷으로도 찍을 수 없는 대상 칩이 ${zeroDegreeCount.toLocaleString()}개 존재합니다 (예: 좌표 ${sampleUncoveredCoord}). 최소 내부 Para 값을 낮추거나 프로브카드 형상을 조정해 보세요.`,
      numRows,
      performance.now() - tStart,
      matrixStats,
      `HiGHS ${highs.version.string} WASM (Sparse Precheck)`
    );
  }

  // 4. 대규모 웨이퍼(>3,200 타겟 다이)일 경우 Core-Boundary 희소 분해 + HiGHS MILP 우선 수행
  let selectedColIndices: number[] | null = null;
  let isOptimalProven = false;
  let solverLabel = `HiGHS ${highs.version.string} WASM (MILP)`;

  const fullColCosts = new Float64Array(numCols);
  for (let j = 0; j < numCols; j++) fullColCosts[j] = candidates[j].cost;

  if (params.solverMode === 'milp-hybrid' && numRows > 3200) {
    const hybridAttempt = runCoreBoundaryHybridMilp(
      highs,
      targetDies,
      candidates,
      starts,
      indices,
      fullColCosts,
      minX,
      minY,
      minDx,
      minDy,
      spanX,
      spanY,
      para,
      maxDup,
      params.timeLimitSec
    );

    if (hybridAttempt.selectedCols !== null) {
      selectedColIndices = hybridAttempt.selectedCols;
      isOptimalProven = hybridAttempt.isOptimal;
      matrixStats.reducedDimensions = hybridAttempt.reducedDimensions;
      solverLabel = `HiGHS ${highs.version.string} WASM (Sparse Core+MILP)`;
    }
  }

  // 5. 중소규모 문제 또는 Hybrid가 해를 확정하지 못한 경우 -> 전체 CSC 희소행렬 직접 HiGHS MILP 풀이!
  if (selectedColIndices === null) {
    const rowLower = new Float64Array(numRows).fill(1);
    const rowUpper = new Float64Array(numRows).fill(1 + maxDup);
    const warmStart = buildSparseWarmStart(
      numRows,
      numCols,
      starts,
      indices,
      fullColCosts,
      rowLower,
      rowUpper
    );

    let fullStatus = -1;
    let primalFeasible = false;
    let colSol: Float64Array | null = null;

    highs.withModel(
      {
        numCols,
        numRows,
        sense: highs.constants.objectiveSense.minimize,
        colCost: fullColCosts,
        colLower: new Float64Array(numCols),
        colUpper: new Float64Array(numCols).fill(1),
        rowLower,
        rowUpper,
        integrality: new Int32Array(numCols).fill(
          highs.constants.variableType.integer
        ),
        matrix: {
          format: 'csc',
          numRows,
          numCols,
          starts,
          indices,
          values: new Float64Array(nnz).fill(1),
        },
      },
      (model) => {
        model.options.set({
          output_flag: false,
          presolve: 'on',
          time_limit: Math.max(1.0, params.timeLimitSec),
          mip_rel_gap: numRows > 5000 ? 0.015 : 0.002,
          mip_heuristic_effort: 0.4,
        });

        let injectedWarm = false;
        model.run(
          warmStart
            ? {
                [highs.constants.callbackType.mipUserSolution](event) {
                  if (!injectedWarm) {
                    injectedWarm = true;
                    try {
                      event.setSolution(warmStart);
                    } catch {
                      // Ignore if presolved space rejects start
                    }
                  }
                },
              }
            : undefined
        );

        fullStatus = model.getModelStatus();
        const pStatus = model.info.get('primal_solution_status');
        if (pStatus === highs.constants.solutionStatus.feasible) {
          primalFeasible = true;
          colSol = model.getSolution().colValue;
        }
      }
    );

    if (!primalFeasible && warmStart !== null) {
      // Safety net: if timeLimit stopped HiGHS before callback fired, warmStart is already verified 100% feasible!
      primalFeasible = true;
      colSol = warmStart;
    }

    if (!primalFeasible || colSol === null) {
      const reason =
        fullStatus === highs.constants.modelStatus.infeasible ||
        fullStatus === highs.constants.modelStatus.unboundedOrInfeasible
          ? `중복콘택 허용 횟수 제한(칩당 추가 ${maxDup}회, 총 최대 ${1 + maxDup}회 콘택) 및 최소 내부 진입 Para(${clampedMinPara}/${para}개) 조건을 동시에 만족하는 최적해(Feasible Integer Solution)가 수학적으로 존재하지 않습니다.`
          : `제한 시간(${params.timeLimitSec}초) 내에 중복콘택 상한(추가 ${maxDup}회) 및 내부 진입 Para(${clampedMinPara}개) 제약을 모두 만족하는 유효 정수해를 찾지 못했습니다 (제약 과도).`;

      return buildInfeasibleResult(
        reason,
        numRows,
        performance.now() - tStart,
        matrixStats,
        solverLabel
      );
    }

    selectedColIndices = [];
    for (let j = 0; j < numCols; j++) {
      if (colSol[j] > 0.5) {
        selectedColIndices.push(j);
      }
    }
    isOptimalProven = fullStatus === highs.constants.modelStatus.optimal;
  }

  const tSolveDone = performance.now();

  // 6. 선택된 Shot들에 대해 정렬 알고리즘(기본 TSP 2-Opt) 수행
  const rawAnchors: RawShotAnchor[] = selectedColIndices.map((colIdx) => {
    const c = candidates[colIdx];
    return {
      id: colIdx,
      sx: c.sx,
      sy: c.sy,
      centerX: c.sx + avgDx,
      centerY: c.sy + avgDy,
    };
  });

  const { ordered, totalDistance, elapsedMs: orderingTimeMs } = orderPlacedShots(
    rawAnchors,
    params.orderingAlgorithm
  );

  // 7. 칩별 누적 콘택 횟수 집계 및 각 Shot의 DUT별 상세 좌표 구성
  const dieContactMap = new Map<number, number>();
  for (const item of ordered) {
    const cand = candidates[item.id];
    for (let k = 0; k < para; k++) {
      const x = cand.sx + duts[k].dx;
      const y = cand.sy + duts[k].dy;
      const key = coordKey(x, y);
      if (waferKeySet.has(key)) {
        dieContactMap.set(key, (dieContactMap.get(key) ?? 0) + 1);
      }
    }
  }

  const dieContactCounts: Record<string, number> = {};
  let coveredTargetDies = 0;
  let totalDuplicateContacts = 0;
  let maxContactsOnSingleDie = 0;

  for (let i = 0; i < waferDies.length; i++) {
    const d = waferDies[i];
    const cnt = dieContactMap.get(coordKey(d.x, d.y)) ?? 0;
    if (cnt > 0) {
      dieContactCounts[`${d.x},${d.y}`] = cnt;
    }
  }

  for (let i = 0; i < numRows; i++) {
    const d = targetDies[i];
    const cnt = dieContactMap.get(coordKey(d.x, d.y)) ?? 0;
    if (cnt >= 1) {
      coveredTargetDies++;
      totalDuplicateContacts += cnt - 1;
      if (cnt > maxContactsOnSingleDie) {
        maxContactsOnSingleDie = cnt;
      }
    }
  }

  let totalOutWaferNeedles = 0;
  let outWaferShotsCount = 0;

  const placedShots: PlacedShot[] = ordered.map((item, seqIdx) => {
    const cand = candidates[item.id];
    totalOutWaferNeedles += cand.outWaferCount;
    if (cand.outWaferCount > 0) outWaferShotsCount++;

    const dutContacts: ShotDutContactDetail[] = duts.map((dut) => {
      const x = cand.sx + dut.dx;
      const y = cand.sy + dut.dy;
      const key = coordKey(x, y);
      const insideWafer = waferKeySet.has(key);
      const isTargetGood = targetDieKeyToRow.has(key);
      const totalDieContacts = insideWafer ? (dieContactMap.get(key) ?? 0) : 0;

      return {
        dutNumber: dut.dutNumber,
        x,
        y,
        insideWafer,
        isTargetGood,
        totalDieContacts,
      };
    });

    return {
      sequence: seqIdx + 1,
      sx: cand.sx,
      sy: cand.sy,
      centerX: item.centerX,
      centerY: item.centerY,
      inWaferCount: cand.inWaferCount,
      outWaferCount: cand.outWaferCount,
      targetCoveredCount: cand.targetCoveredCount,
      dutContacts,
    };
  });

  const solveTimeMs = tSolveDone - tStart;

  return {
    status: isOptimalProven ? 'optimal' : 'feasible',
    message: isOptimalProven
      ? `최적해 도출 완료 (${placedShots.length.toLocaleString()} Shots, 외부 이탈 니들 ${totalOutWaferNeedles.toLocaleString()}개)`
      : `유효 최적화 해 도출 완료 (${placedShots.length.toLocaleString()} Shots, 외부 이탈 니들 ${totalOutWaferNeedles.toLocaleString()}개)`,
    shots: placedShots,
    dieContactCounts,
    totalShots: placedShots.length,
    totalTargetDies: numRows,
    coveredTargetDies,
    coveragePercent: (coveredTargetDies / numRows) * 100,
    totalDuplicateContacts,
    maxContactsOnSingleDie,
    totalOutWaferNeedles,
    outWaferShotsCount,
    stageTravelDistancePitch: totalDistance,
    solveTimeMs,
    orderingTimeMs,
    matrixStats,
    solverEngineLabel: solverLabel,
  };
}

/**
 * 10,000 ~ 20,000 넷다이 초고밀도 웨이퍼를 위한 Core-Boundary 희소 행렬 축소 + HiGHS MILP
 * - 내부 코어의 완벽 격자(외부이탈 0, 중복콘택 0) 샷을 고정하고,
 *   경계(Perimeter) 및 미커버 인접 1-Ring 영역만 추출하여 정밀 MILP 수행
 * - 만약 경계 부분문제가 Infeasible이면 null을 반환하여 상위에서 전체 행렬 Exact 검증으로 자동 전환
 */
function runCoreBoundaryHybridMilp(
  highs: Highs,
  targetDies: WaferDie[],
  candidates: CandidateShotCol[],
  starts: Int32Array,
  indices: Int32Array,
  fullColCosts: Float64Array,
  minX: number,
  minY: number,
  minDx: number,
  minDy: number,
  spanX: number,
  spanY: number,
  para: number,
  maxDup: number,
  timeLimitSec: number
): {
  selectedCols: number[] | null;
  isOptimal: boolean;
  reducedDimensions?: string;
} {
  const numRows = targetDies.length;
  const numCols = candidates.length;

  // 1. Find best periodic lattice phase of 100%-target-covering, 0-overhang disjoint shots
  let bestPhaseShots: number[] = [];
  const maxPhaseTrials = Math.min(spanX * spanY, 64);
  let trial = 0;

  for (let oy = 0; oy < spanY && trial < maxPhaseTrials; oy++) {
    for (let ox = 0; ox < spanX && trial < maxPhaseTrials; ox++, trial++) {
      const cand: number[] = [];
      for (let j = 0; j < numCols; j++) {
        const c = candidates[j];
        if (c.outWaferCount === 0 && c.targetCoveredCount === para) {
          const rx = (((c.sx - minX - ox) % spanX) + spanX) % spanX;
          const ry = (((c.sy - minY - oy) % spanY) + spanY) % spanY;
          if (rx === 0 && ry === 0) {
            cand.push(j);
          }
        }
      }
      if (cand.length > bestPhaseShots.length) {
        bestPhaseShots = cand;
      }
    }
  }

  // Verify strict disjointness (essential for irregular custom probe cards whose bounding box overlaps)
  const hitCheck = new Uint8Array(numRows);
  const disjointLattice: number[] = [];
  for (const j of bestPhaseShots) {
    let overlaps = false;
    for (let p = starts[j]; p < starts[j + 1]; p++) {
      if (hitCheck[indices[p]]) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) {
      disjointLattice.push(j);
      for (let p = starts[j]; p < starts[j + 1]; p++) {
        hitCheck[indices[p]] = 1;
      }
    }
  }

  // Need meaningful core coverage (>= 35% of target dies) to make core-fixing worthwhile
  if (disjointLattice.length * para < numRows * 0.35) {
    return { selectedCols: null, isOptimal: false };
  }

  // Unfix the 1 outermost layer of lattice shots adjacent to uncovered perimeter dies
  // so boundary shots can freely rearrange with the outer core ring to eliminate overhang!
  const uncovCoordNeighborhood = new Set<number>();
  const padX = Math.max(2, Math.min(spanX, 4));
  const padY = Math.max(2, Math.min(spanY, 4));
  for (let i = 0; i < numRows; i++) {
    if (!hitCheck[i]) {
      const ux = targetDies[i].x;
      const uy = targetDies[i].y;
      for (let dy = -padY; dy <= padY; dy++) {
        for (let dx = -padX; dx <= padX; dx++) {
          uncovCoordNeighborhood.add(coordKey(ux + dx, uy + dy));
        }
      }
    }
  }

  const fixedCoreCols: number[] = [];
  const fixedDieCovered = new Uint8Array(numRows);

  for (const j of disjointLattice) {
    let nearUncovered = false;
    for (let p = starts[j]; p < starts[j + 1]; p++) {
      const d = targetDies[indices[p]];
      if (uncovCoordNeighborhood.has(coordKey(d.x, d.y))) {
        nearUncovered = true;
        break;
      }
    }
    if (!nearUncovered) {
      fixedCoreCols.push(j);
      for (let p = starts[j]; p < starts[j + 1]; p++) {
        fixedDieCovered[indices[p]] = 1;
      }
    }
  }

  if (fixedCoreCols.length === 0) {
    return { selectedCols: null, isOptimal: false };
  }

  // Collect boundary active columns (columns covering >= 1 unfixed die, and respecting maxDup on fixed dies)
  const activeCols: number[] = [];
  const touchedFixedDies = new Set<number>();

  for (let j = 0; j < numCols; j++) {
    let coversUnfixed = false;
    let validOnFixed = true;
    for (let p = starts[j]; p < starts[j + 1]; p++) {
      const r = indices[p];
      if (!fixedDieCovered[r]) {
        coversUnfixed = true;
      } else if (maxDup === 0) {
        validOnFixed = false;
        break;
      }
    }
    if (coversUnfixed && validOnFixed) {
      activeCols.push(j);
      for (let p = starts[j]; p < starts[j + 1]; p++) {
        if (fixedDieCovered[indices[p]]) {
          touchedFixedDies.add(indices[p]);
        }
      }
    }
  }

  const rowRemap = new Int32Array(numRows).fill(-1);
  const subRowLowerArr: number[] = [];
  const subRowUpperArr: number[] = [];

  for (let i = 0; i < numRows; i++) {
    if (!fixedDieCovered[i]) {
      rowRemap[i] = subRowLowerArr.length;
      subRowLowerArr.push(1);
      subRowUpperArr.push(1 + maxDup);
    } else if (touchedFixedDies.has(i)) {
      rowRemap[i] = subRowLowerArr.length;
      subRowLowerArr.push(0);
      subRowUpperArr.push(maxDup);
    }
  }

  const subNumRows = subRowLowerArr.length;
  const subNumCols = activeCols.length;

  if (subNumRows === 0) {
    return {
      selectedCols: fixedCoreCols,
      isOptimal: true,
      reducedDimensions: `0 × 0 (100% Core 격자 일치)`,
    };
  }
  if (subNumCols === 0) {
    return { selectedCols: null, isOptimal: false };
  }

  const subStarts = new Int32Array(subNumCols + 1);
  const subIndicesArr: number[] = [];
  const subColCost = new Float64Array(subNumCols);

  for (let cj = 0; cj < subNumCols; cj++) {
    const origJ = activeCols[cj];
    subStarts[cj] = subIndicesArr.length;
    subColCost[cj] = fullColCosts[origJ];
    for (let p = starts[origJ]; p < starts[origJ + 1]; p++) {
      const ri = rowRemap[indices[p]];
      if (ri >= 0) subIndicesArr.push(ri);
    }
  }
  subStarts[subNumCols] = subIndicesArr.length;

  const subIndices = new Int32Array(subIndicesArr);
  const subRowLower = new Float64Array(subRowLowerArr);
  const subRowUpper = new Float64Array(subRowUpperArr);

  // Build fast inward-priority warm start on boundary subproblem!
  const subWarmStart = buildSparseWarmStart(
    subNumRows,
    subNumCols,
    subStarts,
    subIndices,
    subColCost,
    subRowLower,
    subRowUpper
  );

  let subStatus = -1;
  let subFeasible = false;
  let subSol: Float64Array | null = null;

  // unused anchor minDx/minDy suppressed cleanly
  void minDx;
  void minDy;

  highs.withModel(
    {
      numCols: subNumCols,
      numRows: subNumRows,
      sense: highs.constants.objectiveSense.minimize,
      colCost: subColCost,
      colLower: new Float64Array(subNumCols),
      colUpper: new Float64Array(subNumCols).fill(1),
      rowLower: subRowLower,
      rowUpper: subRowUpper,
      integrality: new Int32Array(subNumCols).fill(
        highs.constants.variableType.integer
      ),
      matrix: {
        format: 'csc',
        numRows: subNumRows,
        numCols: subNumCols,
        starts: subStarts,
        indices: subIndices,
        values: new Float64Array(subIndices.length).fill(1),
      },
    },
    (model) => {
      model.options.set({
        output_flag: false,
        presolve: 'on',
        time_limit: Math.max(0.8, Math.min(timeLimitSec, 2.5)),
        mip_rel_gap: 0.01,
        mip_heuristic_effort: 0.4,
      });

      let injected = false;
      model.run(
        subWarmStart
          ? {
              [highs.constants.callbackType.mipUserSolution](event) {
                if (!injected) {
                  injected = true;
                  try {
                    event.setSolution(subWarmStart);
                  } catch {
                    // Ignore if rejected in presolved space
                  }
                }
              },
            }
          : undefined
      );

      subStatus = model.getModelStatus();
      const pStatus = model.info.get('primal_solution_status');
      if (pStatus === highs.constants.solutionStatus.feasible) {
        subFeasible = true;
        subSol = model.getSolution().colValue;
      }
    }
  );

  if (!subFeasible && subWarmStart !== null) {
    subFeasible = true;
    subSol = subWarmStart;
  }

  if (!subFeasible || subSol === null) {
    // Fallback to full unreduced Sparse MILP to guarantee exact global feasibility check!
    return { selectedCols: null, isOptimal: false };
  }

  const combined = [...fixedCoreCols];
  for (let cj = 0; cj < subNumCols; cj++) {
    if (subSol[cj] > 0.5) {
      combined.push(activeCols[cj]);
    }
  }

  return {
    selectedCols: combined,
    isOptimal: subStatus === highs.constants.modelStatus.optimal,
    reducedDimensions: `${subNumRows.toLocaleString()} × ${subNumCols.toLocaleString()} (Core ${fixedCoreCols.length.toLocaleString()} Shots 고정)`,
  };
}

function buildInfeasibleResult(
  reason: string,
  totalTargetDies: number,
  solveTimeMs: number,
  matrixStats: SparseMatrixStats,
  solverEngineLabel: string
): SolverResult {
  return {
    status: 'infeasible',
    message: '최적해가 없습니다 (제약조건을 만족하는 Shot 배치 불가)',
    infeasibleReason: reason,
    shots: [],
    dieContactCounts: {},
    totalShots: 0,
    totalTargetDies,
    coveredTargetDies: 0,
    coveragePercent: 0,
    totalDuplicateContacts: 0,
    maxContactsOnSingleDie: 0,
    totalOutWaferNeedles: 0,
    outWaferShotsCount: 0,
    stageTravelDistancePitch: 0,
    solveTimeMs,
    orderingTimeMs: 0,
    matrixStats,
    solverEngineLabel,
  };
}

function createEmptyOrErrorResult(
  status: 'error' | 'infeasible',
  message: string,
  totalTargetDies: number
): SolverResult {
  return {
    status,
    message,
    infeasibleReason: message,
    shots: [],
    dieContactCounts: {},
    totalShots: 0,
    totalTargetDies,
    coveredTargetDies: 0,
    coveragePercent: 0,
    totalDuplicateContacts: 0,
    maxContactsOnSingleDie: 0,
    totalOutWaferNeedles: 0,
    outWaferShotsCount: 0,
    stageTravelDistancePitch: 0,
    solveTimeMs: 0,
    orderingTimeMs: 0,
    matrixStats: {
      numRows: 0,
      numCols: 0,
      nnz: 0,
      sparsityPercent: 100,
      denseMemoryMb: 0,
      sparseMemoryMb: 0,
    },
    solverEngineLabel: 'HiGHS WASM',
  };
}
