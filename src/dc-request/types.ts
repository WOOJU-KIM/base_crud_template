export interface DcSelectorOption {
  value: string;
  label: string;
}

export interface DcRequestHeaderState {
  purpose: string;
  fabLine: string;
  processArea: string;
  priority: string;
  postProcess: string;
  specOutAction: string;
  afterLotAction: string;
  approvalRoute: string;
}

export interface DcLotCatalogItem {
  lotId: string;
  productCode: string;
  deviceFamily: string;
  processStep: string;
  availableSlots: number[];
  lotStatus: '측정대기' | '진행대기' | '엔지니어Hold';
}

export interface DcTesterEquipItem {
  equipId: string;
  equipName: string;
  model: string;
  supportedSteps: string[];
  tempRange: string;
  queueLots: number;
}

export interface DcSiteCoordItem {
  siteId: string;
  coord: string;
  zone: 'Center' | 'Mid' | 'Edge';
  description: string;
  presets: Array<'5PT' | '9PT' | '13PT'>;
}

export interface DcProbeCardItem {
  cardId: string;
  cardName: string;
  pinCount: number;
  compatibleProducts: string[];
  compatibleSteps: string[];
  supportedModules: string[];
  needleHealth: string;
}

export interface DcModuleCatalogItem {
  moduleId: string;
  moduleName: string;
  category: 'Transistor' | 'Interconnect' | 'Passive' | 'Reliability';
  padPinGroup: string;
  dutCount: number;
}

export interface DcParamTemplateItem {
  paramId: string;
  moduleId: string;
  itemName: string;
  defaultBias: string;
  defaultCompliance: string;
  unit: string;
}

export interface DcParamSetting {
  paramId: string;
  moduleId: string;
  itemName: string;
  enabled: boolean;
  forceBias: string;
  compliance: string;
  isModified: boolean;
  unit: string;
}

export interface DcProgramItem {
  programId: string;
  programName: string;
  rev: string;
  compatibleProducts: string[];
  compatibleSteps: string[];
  compatibleProbeCards: string[];
  supportedModules: string[];
  estMinutesPerWafer: number;
  paramTemplates: DcParamTemplateItem[];
}

export interface DcRequestRow {
  id: string;
  lotIdInput: string;
  resolvedLotId: string | null;
  lookupError?: string;
  productCode: string;
  deviceFamily: string;
  processStep: string;
  availableSlots: number[];
  selectedWafers: number[];
  equipId: string;
  chuckTemp: string;
  siteIds: string[];
  probeCardId: string;
  programId: string;
  moduleIds: string[];
  params: DcParamSetting[];
  remark: string;
}

export type DcPopupModalKind =
  | 'wafer'
  | 'site'
  | 'probeCard'
  | 'program'
  | 'module'
  | 'param';

export interface DcActiveCellModal {
  rowId: string;
  kind: DcPopupModalKind;
}

export interface DcSavedRequestSnapshot {
  id: string;
  title: string;
  savedAt: string;
  author: string;
  tag: '최근제출' | '임시저장' | '부서표준';
  summary: string;
  header: DcRequestHeaderState;
  rows: DcRequestRow[];
}
