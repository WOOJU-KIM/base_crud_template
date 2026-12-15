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
}

export interface TpAlg {
  id: string;
  algorithm: string;
  pins: string;
  params: string;
  outputs: string;
  memo: string;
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
}

export interface TpState {
  types: TpType[];
  items: TpItem[];
  algs: TpAlg[];
  specs: TpSpec[];
  duts: TpDut[];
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
  resolved_values: Record<string, string | number>;
  param_owners: Record<string, string>;
  errs: string[];
  warns: string[];
  notes: string[];
}

export interface DutValidationInfo {
  errs: string[];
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
