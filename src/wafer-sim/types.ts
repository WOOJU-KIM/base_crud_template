export interface WaferDie {
  /** Die grid X coordinate (column index) */
  x: number;
  /** Die grid Y coordinate (row index) */
  y: number;
  /** Whether this die passed previous test (true for all dies in Full Wafer test; Good-only in L2/L3) */
  isGood: boolean;
  /** Optional bin code (1 = Good, >1 = Fail bin) */
  bin?: number;
}

export interface WaferSpec {
  id: string;
  name: string;
  productCode: string;
  diameterMm: number;
  dieSizeXMm: number;
  dieSizeYMm: number;
  notchDirection: 'DOWN' | 'UP' | 'LEFT' | 'RIGHT';
  sourceType: 'EXTERNAL_DB' | 'FILE_IMPORT' | 'L1_BIN_DB';
  lotId?: string;
  slotNo?: number;
  dies: WaferDie[];
  /** Cached counts for quick UI display */
  netDieCount: number;
  goodDieCount: number;
}

export interface ProbeCardDut {
  /** Sequential 1-based DUT number (1, 2, 3, ..., P) */
  dutNumber: number;
  /** X offset relative to probe card anchor (0, 0) */
  dx: number;
  /** Y offset relative to probe card anchor (0, 0) */
  dy: number;
}

export interface ProbeCardSpec {
  id: string;
  name: string;
  description: string;
  source: 'EXTERNAL_DB' | 'CUSTOM_USER';
  /** Active DUT list sorted by dutNumber (1..para) */
  duts: ProbeCardDut[];
  /** Bounding width in die pitches */
  width: number;
  /** Bounding height in die pitches */
  height: number;
}

export type OrderingAlgorithmId =
  | 'tsp-2opt'
  | 'zigzag-horizontal'
  | 'zigzag-vertical'
  | 'row-major';

export type SolverEngineMode = 'milp-hybrid' | 'milp-exact';

export interface SolverParameters {
  /** Minimum number of probe card DUTs (para) that MUST land inside the physical wafer boundary */
  minParaInWafer: number;
  /** Maximum allowed duplicate (extra) contacts per target die (0 = max 1 contact, 1 = max 2 contacts, etc.) */
  maxDuplicateContacts: number;
  /** Shot sequence sorting algorithm (currently TSP default, extensible) */
  orderingAlgorithm: OrderingAlgorithmId;
  /** Solver strategy */
  solverMode: SolverEngineMode;
  /** Solver time limit in seconds */
  timeLimitSec: number;
}

export interface ShotDutContactDetail {
  dutNumber: number;
  x: number;
  y: number;
  insideWafer: boolean;
  isTargetGood: boolean;
  /** Total number of times this die is contacted across the entire shot map */
  totalDieContacts: number;
}

export interface PlacedShot {
  /** 1-based sequence order after TSP / sorting algorithm */
  sequence: number;
  /** Anchor coordinate X */
  sx: number;
  /** Anchor coordinate Y */
  sy: number;
  /** Visual center X of this shot's probe card footprint (in die coordinates) */
  centerX: number;
  /** Visual center Y of this shot's probe card footprint (in die coordinates) */
  centerY: number;
  /** Number of DUTs inside the physical wafer */
  inWaferCount: number;
  /** Number of DUTs hanging outside the physical wafer */
  outWaferCount: number;
  /** Number of target (Good) dies covered by this shot */
  targetCoveredCount: number;
  /** Detailed per-DUT landing info for hover tooltips */
  dutContacts: ShotDutContactDetail[];
}

export interface SparseMatrixStats {
  numRows: number;
  numCols: number;
  nnz: number;
  /** Percentage of zero entries in dense equivalent (0~100) */
  sparsityPercent: number;
  /** Dense matrix equivalent memory in MB (8 bytes per float64) */
  denseMemoryMb: number;
  /** Actual CSC sparse structure memory in MB */
  sparseMemoryMb: number;
  /** Reduced subproblem dimensions if core-boundary decomposition was applied */
  reducedDimensions?: string;
}

export interface SolverResult {
  status: 'optimal' | 'feasible' | 'infeasible' | 'error';
  message: string;
  infeasibleReason?: string;
  shots: PlacedShot[];
  /** Per-die contact count keyed by `${x},${y}` for wafer die rendering & hover */
  dieContactCounts: Record<string, number>;
  /** Summary metrics */
  totalShots: number;
  totalTargetDies: number;
  coveredTargetDies: number;
  coveragePercent: number;
  totalDuplicateContacts: number;
  maxContactsOnSingleDie: number;
  totalOutWaferNeedles: number;
  outWaferShotsCount: number;
  /** Total prober stage travel distance in die-pitch units */
  stageTravelDistancePitch: number;
  solveTimeMs: number;
  orderingTimeMs: number;
  matrixStats: SparseMatrixStats;
  solverEngineLabel: string;
}

export type BatchWaferRunStatus =
  | 'waiting'
  | 'running'
  | 'completed'
  | 'infeasible'
  | 'error';

export interface L2WaferBatchItem {
  wafer: WaferSpec;
  runStatus: BatchWaferRunStatus;
  result: SolverResult | null;
}
