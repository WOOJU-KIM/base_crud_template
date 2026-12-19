export interface TpType {
  id: string;
  type: string;
  subtypes: string;
  pin_order: string;
  optional_pins: string;
  categories: string;
  polarity: string;
  specs: string;
  memo: string;
  rev_no?: number;
  _pendingDelete?: boolean;
}

export interface TpItem {
  id: string;
  item: string;
  use_pins: string;
  required_specs: string;
  optional_specs: string;
  algorithm: string;
  params: string;
  pin_map: string;
  output_map: string;
  memo: string;
  signedParams?: string[];
  rev_no?: number;
  _pendingDelete?: boolean;
}

export interface TpAlg {
  id: string;
  algorithm: string;
  pins: string;
  params: string;
  outputs: string;
  memo: string;
  rev_no?: number;
  _pendingDelete?: boolean;
}

export interface TpSpec {
  id: string;
  name: string;
  unit: string;
  def: string;
}

export interface TpDut {
  id: string;
  module: string;
  dut: string;
  group: string;
  type: string;
  subtype: string;
  pins: string[];
  items: string;
  specValues: Record<string, string>;
  rev_no?: number;
  _pendingDelete?: boolean;
}

export interface TpState {
  types: TpType[];
  items: TpItem[];
  algs: TpAlg[];
  specs: TpSpec[];
  duts: TpDut[];
}

export type PlanErrorScope = 'dut' | 'type' | 'category' | 'algorithm';

/** 오류 문자열과 함께 전달되는 위치 정보 (오류 상세 모달 하이라이트용, 프론트 전용) */
/** 오류 모달 '수정하러 가기' → 기준정보 화면 포커스 대상 */
export interface MasterFocusTarget {
  section: 'type' | 'category' | 'algorithm';
  key: string;
  nonce: number;
}

export interface PlanErrorMeta {
  message: string;
  scope: PlanErrorScope;
  category?: string;
  algorithm?: string;
  field?: string;
  /** 계산 실패 식이 참조한 Test Plan 스펙 이름들 (Type specs·스펙 값 연결 강조용) */
  specFields?: string[];
}

export interface PlanOutput {
  code: string;
  name: string;
  source_key: string;
  enabled: boolean;
}

export interface PlanRow {
  id: string;
  seq: number;
  dutId: string;
  item_key: string;
  module: string;
  dut: string;
  group: string;
  dut_type: string;
  subtype: string | null;
  polarity: string;
  meas_code: string;
  sdk_algorithm: string;
  outputs: PlanOutput[];
  /** pin_map 매핑 결과만 (알고리즘 핀 키 = DUT 핀 번호) */
  pins: Record<string, string | number>;
  /** params 식 평가 + 변수 연결 결과만 */
  params: Record<string, string | number>;
  /** pins + params 합본 (기존 화면·오류 모달용, params 우선) */
  resolved_values: Record<string, string | number>;
  param_owners: Record<string, string>;
  errs: string[];
  errMeta: PlanErrorMeta[];
  warns: string[];
  notes: string[];
}

export interface DutValidationInfo {
  errs: string[];
  errMeta: PlanErrorMeta[];
  warns: string[];
  errorRowCount: number;
}

export interface BuildPlanResult {
  rows: PlanRow[];
  dutInfoMap: Record<string, DutValidationInfo>;
  okCount: number;
  errCount: number;
  warnCount: number;
}

export interface SpecFieldDef {
  name: string;
  req: boolean;
  unit: string;
}

export interface DiffEntry {
  section: 'type' | 'category' | 'algorithm' | 'spec' | 'module' | 'dut';
  action: 'add' | 'modify' | 'delete';
  key: string;
  field: string;
  beforeVal: string;
  afterVal: string;
}

export interface DiffSummary {
  added: number;
  modified: number;
  deleted: number;
  total: number;
  scope: 'NONE' | 'MASTER' | 'DUT_SPEC' | 'BOTH';
  entries: DiffEntry[];
}

export interface ApprovalStep {
  step_id: number;
  request_id: number;
  step_order: number;
  role_label: string;
  approver_name: string;
  status: 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED';
  comment: string;
  decided_at: string;
}

export type EntityType = 'type' | 'category' | 'algorithm' | 'module';

export interface ApprovalLock {
  entity_type: EntityType;
  entity_key: string;
  part_id?: string;
  request_id: number;
  locked_by: string;
  locked_at: string;
  title?: string;
}

export interface ApprovalChangeInput {
  entity_type: EntityType;
  entity_key: string;
  op: 'ADD' | 'MODIFY' | 'DELETE';
  base_rev: number;
  after?: unknown;
}

export interface ApprovalChange {
  change_id: number;
  request_id: number;
  entity_type: EntityType;
  entity_key: string;
  op: 'ADD' | 'MODIFY' | 'DELETE';
  base_rev: number;
  new_rev: number;
  before_json?: string;
  after_json?: string;
}

export interface ApprovalRequest {
  request_id: number;
  title: string;
  reason: string;
  scope: 'MASTER' | 'DUT_SPEC' | 'BOTH' | 'NONE';
  requester: string;
  part_id?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELED';
  current_step: number;
  total_steps: number;
  diff: DiffSummary;
  steps: ApprovalStep[];
  changes?: ApprovalChange[];
  created_at: string;
  updated_at?: string;
  decided_at: string;
}

export interface ProcessRecord {
  process_id: string;
  process_desc: string;
  created_at?: string;
  updated_at?: string;
}

export interface PartMasterRecord {
  part_id: string;
  process_id: string;
  part_code: string;
  part_label: string;
  is_base: boolean;
  source_part_id?: string;
  rev_id: number;
  dut_count: number;
  module_count: number;
  memo?: string;
  created_at?: string;
  updated_at?: string;
}

export interface PartDiffEntry {
  module: string;
  dut: string;
  group: string;
  action: 'add' | 'modify' | 'delete';
  field: string;
  before_val: string;
  after_val: string;
}

export interface PartCompareResponse {
  base_part_id: string;
  target_part_id: string;
  base_dut_count: number;
  target_dut_count: number;
  added_count: number;
  modified_count: number;
  deleted_count: number;
  entries: PartDiffEntry[];
}

/** 최종 Test Plan 표시·내보내기 행: outputs 1개당 1행으로 펼친 형태 */
export interface FinalPlanRow {
  id: string;
  module: string;
  dut: string;
  group: string;
  type: string;
  category: string;
  algorithm: string;
  item_out: string;
  output_slot: string;
  variant: string;
  pins: Record<string, string | number>;
  params: Record<string, string | number>;
}
