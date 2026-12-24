import type {
  DcLotCatalogItem,
  DcModuleCatalogItem,
  DcParamSetting,
  DcProbeCardItem,
  DcProgramItem,
  DcRequestHeaderState,
  DcRequestRow,
  DcSavedRequestSnapshot,
  DcSelectorOption,
  DcSiteCoordItem,
  DcTesterEquipItem,
} from './types';

export const PURPOSE_OPTIONS: DcSelectorOption[] = [
  { value: 'ENG_EVAL', label: '엔지니어링 소자평가' },
  { value: 'FA_ANALYSIS', label: '불량·수율 원인분석 (FA)' },
  { value: 'PCM_MONITOR', label: '양산 PCM 정기모니터링' },
  { value: 'RE_MEAS', label: '스펙아웃 재측정 검증' },
];

export const FAB_LINE_OPTIONS: DcSelectorOption[] = [
  { value: 'FAB2_N2', label: 'FAB2 · 2nm GAA 개발라인' },
  { value: 'FAB1_N3', label: 'FAB1 · 3nm FinFET 라인' },
  { value: 'DLINE_TEG', label: 'D-Line · TEG 전용평가동' },
];

export const PROCESS_AREA_OPTIONS: DcSelectorOption[] = [
  { value: 'FEOL_TR', label: 'FEOL · 트랜지스터 (Tr)' },
  { value: 'MOL_CNT', label: 'MOL · 컨택·게이트 저항' },
  { value: 'BEOL_RC', label: 'BEOL · 배선·Via RC' },
  { value: 'FINAL_PCM', label: 'Final Pad · 통합 PCM/ET' },
];

export const PRIORITY_OPTIONS: DcSelectorOption[] = [
  { value: 'NORMAL', label: '일반 (24h 이내)' },
  { value: 'HOT', label: '긴급 Hot (8h 이내)' },
  { value: 'SUPER_HOT', label: 'Super Hot (즉시 투입)' },
];

export const POST_PROCESS_OPTIONS: DcSelectorOption[] = [
  { value: 'YMS_AUTO', label: 'YMS / SPC 자동 적재' },
  { value: 'YMS_RAW_CSV', label: 'YMS 적재 + Raw CSV 추출' },
  { value: 'RAW_SUMMARY', label: 'Raw CSV + 소자 요약리포트' },
];

export const SPEC_OUT_OPTIONS: DcSelectorOption[] = [
  { value: 'CONTINUE', label: '중단 없이 전체 측정 진행' },
  { value: 'RECONTACT_1', label: '바늘 재컨택 1회 후 진행' },
  { value: 'HOLD_ALERT', label: '즉시 중단 및 담당자 호출' },
];

export const AFTER_LOT_OPTIONS: DcSelectorOption[] = [
  { value: 'AUTO_TRACKOUT', label: '자동 Track-Out (후속 진행)' },
  { value: 'ENG_HOLD', label: '측정 후 엔지니어 확인 Hold' },
];

export const APPROVAL_ROUTE_OPTIONS: DcSelectorOption[] = [
  { value: 'AUTO_DISPATCH', label: '소자평가파트 자동 접수' },
  { value: 'PART_LEAD', label: '파트장 검토 후 설비 배정' },
  { value: 'JOINT_REVIEW', label: '공정·소자 합동 승인' },
];

export const CHUCK_TEMP_OPTIONS: DcSelectorOption[] = [
  { value: '25C', label: '25°C (RT)' },
  { value: '85C', label: '85°C' },
  { value: '125C', label: '125°C (HT)' },
  { value: '-40C', label: '-40°C (LT)' },
];

export const DEFAULT_HEADER_STATE: DcRequestHeaderState = {
  purpose: 'ENG_EVAL',
  fabLine: 'FAB2_N2',
  processArea: 'FEOL_TR',
  priority: 'HOT',
  postProcess: 'YMS_RAW_CSV',
  specOutAction: 'RECONTACT_1',
  afterLotAction: 'ENG_HOLD',
  approvalRoute: 'AUTO_DISPATCH',
};

const ALL_25_SLOTS = Array.from({ length: 25 }, (_, i) => i + 1);
const ODD_13_SLOTS = ALL_25_SLOTS.filter((n) => n % 2 === 1);

export const DC_LOT_CATALOG: DcLotCatalogItem[] = [
  {
    lotId: 'N2P-2612-01',
    productCode: 'PRD-N2P-GAA01',
    deviceFamily: 'Logic 2nm GAA',
    processStep: 'M1_PCM_DC',
    availableSlots: ALL_25_SLOTS,
    lotStatus: '측정대기',
  },
  {
    lotId: 'N2P-2612-02',
    productCode: 'PRD-N2P-GAA01',
    deviceFamily: 'Logic 2nm GAA',
    processStep: 'M4_BEOL_DC',
    availableSlots: Array.from({ length: 20 }, (_, i) => i + 1),
    lotStatus: '측정대기',
  },
  {
    lotId: 'N3E-2612-08',
    productCode: 'PRD-N3E-SOC04',
    deviceFamily: 'Logic 3nm FinFET',
    processStep: 'M1_PCM_DC',
    availableSlots: ALL_25_SLOTS,
    lotStatus: '측정대기',
  },
  {
    lotId: 'N3E-2612-09',
    productCode: 'PRD-N3E-SOC04',
    deviceFamily: 'Logic 3nm FinFET',
    processStep: 'FINAL_ET_DC',
    availableSlots: ODD_13_SLOTS,
    lotStatus: '엔지니어Hold',
  },
  {
    lotId: 'HBM4-2612-04',
    productCode: 'PRD-HBM4-CORE2',
    deviceFamily: 'DRAM HBM4',
    processStep: 'CELL_PERI_DC',
    availableSlots: ALL_25_SLOTS,
    lotStatus: '측정대기',
  },
];

/**
 * MES Lot 조회 시뮬레이터:
 * - 등록된 샘플 Lot ID는 정확히 매칭
 * - 임의의 테스트용 Lot 번호(3자 이상)를 입력하고 Enter를 쳐도 부서 기본 제품·스텝으로 자연스럽게 조회 지원
 */
export function lookupDcLotById(rawInput: string): DcLotCatalogItem | null {
  const normalized = rawInput.trim().toUpperCase();
  if (!normalized) return null;

  const exact = DC_LOT_CATALOG.find(
    (item) => item.lotId.toUpperCase() === normalized
  );
  if (exact) return exact;

  const partial = DC_LOT_CATALOG.find((item) =>
    item.lotId.toUpperCase().includes(normalized)
  );
  if (partial && normalized.length >= 4) {
    return partial;
  }

  if (normalized.length >= 3) {
    if (normalized.startsWith('N3')) {
      return {
        lotId: normalized,
        productCode: 'PRD-N3E-SOC04',
        deviceFamily: 'Logic 3nm FinFET',
        processStep: 'M1_PCM_DC',
        availableSlots: ALL_25_SLOTS,
        lotStatus: '측정대기',
      };
    }
    if (normalized.startsWith('HBM')) {
      return {
        lotId: normalized,
        productCode: 'PRD-HBM4-CORE2',
        deviceFamily: 'DRAM HBM4',
        processStep: 'CELL_PERI_DC',
        availableSlots: ALL_25_SLOTS,
        lotStatus: '측정대기',
      };
    }
    return {
      lotId: normalized,
      productCode: 'PRD-N2P-GAA01',
      deviceFamily: 'Logic 2nm GAA',
      processStep: 'M1_PCM_DC',
      availableSlots: ALL_25_SLOTS,
      lotStatus: '측정대기',
    };
  }

  return null;
}

export const DC_EQUIP_CATALOG: DcTesterEquipItem[] = [
  {
    equipId: 'DC-4082-01',
    equipName: '4082F 고속 파라메트릭 #1',
    model: 'Keysight 4082F',
    supportedSteps: ['M1_PCM_DC', 'M4_BEOL_DC', 'FINAL_ET_DC', 'CELL_PERI_DC'],
    tempRange: '25°C ~ 125°C',
    queueLots: 1,
  },
  {
    equipId: 'DC-4082-02',
    equipName: '4082F 고속 파라메트릭 #2',
    model: 'Keysight 4082F',
    supportedSteps: ['M1_PCM_DC', 'M4_BEOL_DC', 'FINAL_ET_DC'],
    tempRange: '25°C ~ 125°C',
    queueLots: 0,
  },
  {
    equipId: 'DC-B1500-01',
    equipName: 'B1500A 정밀 소자분석 #1',
    model: 'Keysight B1500A',
    supportedSteps: ['M1_PCM_DC', 'CELL_PERI_DC', 'FINAL_ET_DC'],
    tempRange: '-40°C ~ 150°C',
    queueLots: 0,
  },
  {
    equipId: 'DC-4073-03',
    equipName: '4073A BEOL/RC 전용 #3',
    model: 'Agilent 4073A',
    supportedSteps: ['M4_BEOL_DC', 'FINAL_ET_DC'],
    tempRange: '25°C ~ 125°C',
    queueLots: 2,
  },
];

export const DC_SITE_CATALOG: DcSiteCoordItem[] = [
  {
    siteId: 'S01',
    coord: '(0, 0)',
    zone: 'Center',
    description: '웨이퍼 정중앙 기준 Shot',
    presets: ['5PT', '9PT', '13PT'],
  },
  {
    siteId: 'S02',
    coord: '(0, 2)',
    zone: 'Mid',
    description: '상단 중간 반경 Shot',
    presets: ['9PT', '13PT'],
  },
  {
    siteId: 'S03',
    coord: '(0, -2)',
    zone: 'Mid',
    description: '하단 중간 반경 Shot',
    presets: ['9PT', '13PT'],
  },
  {
    siteId: 'S04',
    coord: '(-2, 0)',
    zone: 'Mid',
    description: '좌측 중간 반경 Shot',
    presets: ['9PT', '13PT'],
  },
  {
    siteId: 'S05',
    coord: '(2, 0)',
    zone: 'Mid',
    description: '우측 중간 반경 Shot',
    presets: ['9PT', '13PT'],
  },
  {
    siteId: 'S06',
    coord: '(0, 3)',
    zone: 'Edge',
    description: 'Top Edge (12시 외곽)',
    presets: ['5PT', '9PT', '13PT'],
  },
  {
    siteId: 'S07',
    coord: '(0, -3)',
    zone: 'Edge',
    description: 'Bottom Edge (6시 외곽, Notch 상단)',
    presets: ['5PT', '9PT', '13PT'],
  },
  {
    siteId: 'S08',
    coord: '(-3, 0)',
    zone: 'Edge',
    description: 'Left Edge (9시 외곽)',
    presets: ['5PT', '9PT', '13PT'],
  },
  {
    siteId: 'S09',
    coord: '(3, 0)',
    zone: 'Edge',
    description: 'Right Edge (3시 외곽)',
    presets: ['5PT', '9PT', '13PT'],
  },
  {
    siteId: 'S10',
    coord: '(-2, 2)',
    zone: 'Edge',
    description: '좌상단 대각 외곽 Shot',
    presets: ['13PT'],
  },
  {
    siteId: 'S11',
    coord: '(2, 2)',
    zone: 'Edge',
    description: '우상단 대각 외곽 Shot',
    presets: ['13PT'],
  },
  {
    siteId: 'S12',
    coord: '(-2, -2)',
    zone: 'Edge',
    description: '좌하단 대각 외곽 Shot',
    presets: ['13PT'],
  },
  {
    siteId: 'S13',
    coord: '(2, -2)',
    zone: 'Edge',
    description: '우하단 대각 외곽 Shot',
    presets: ['13PT'],
  },
];

export const DC_MODULE_CATALOG: DcModuleCatalogItem[] = [
  {
    moduleId: 'MOD_NMOS_ULVT',
    moduleName: 'TEG_NMOS_ULVT_CORE',
    category: 'Transistor',
    padPinGroup: 'PAD_G1 (Pin 1~24)',
    dutCount: 16,
  },
  {
    moduleId: 'MOD_PMOS_ULVT',
    moduleName: 'TEG_PMOS_ULVT_CORE',
    category: 'Transistor',
    padPinGroup: 'PAD_G2 (Pin 1~24)',
    dutCount: 16,
  },
  {
    moduleId: 'MOD_SRAM_6T',
    moduleName: 'TEG_SRAM_HD_BITCELL',
    category: 'Transistor',
    padPinGroup: 'PAD_G3 (Pin 1~24)',
    dutCount: 12,
  },
  {
    moduleId: 'MOD_CNT_KELVIN',
    moduleName: 'TEG_MOL_KELVIN_RES',
    category: 'Interconnect',
    padPinGroup: 'PAD_G4 (Pin 1~24)',
    dutCount: 10,
  },
  {
    moduleId: 'MOD_VIA_CHAIN',
    moduleName: 'TEG_VIA1_M4_CHAIN_100K',
    category: 'Interconnect',
    padPinGroup: 'PAD_G5 (Pin 1~24)',
    dutCount: 14,
  },
  {
    moduleId: 'MOD_COMB_LEAK',
    moduleName: 'TEG_BEOL_COMB_SERP',
    category: 'Interconnect',
    padPinGroup: 'PAD_G6 (Pin 1~24)',
    dutCount: 8,
  },
  {
    moduleId: 'MOD_MIM_CAP',
    moduleName: 'TEG_MIM_GATE_CAP',
    category: 'Passive',
    padPinGroup: 'PAD_G7 (Pin 1~24)',
    dutCount: 8,
  },
  {
    moduleId: 'MOD_GOI_TDDB',
    moduleName: 'TEG_GATE_OX_BREAKDOWN',
    category: 'Reliability',
    padPinGroup: 'PAD_G8 (Pin 1~24)',
    dutCount: 10,
  },
];

export const DC_PROBECARD_CATALOG: DcProbeCardItem[] = [
  {
    cardId: 'PC-N2-PCM01',
    cardName: '2nm 1x24 Pad 표준 DC 카드 #1',
    pinCount: 24,
    compatibleProducts: ['PRD-N2P-GAA01'],
    compatibleSteps: ['M1_PCM_DC', 'M4_BEOL_DC'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_SRAM_6T',
      'MOD_CNT_KELVIN',
      'MOD_VIA_CHAIN',
      'MOD_COMB_LEAK',
      'MOD_GOI_TDDB',
    ],
    needleHealth: '양호 (잔여 84%)',
  },
  {
    cardId: 'PC-N2-HT02',
    cardName: '2nm 고온 내열 Cantilever 카드 #2',
    pinCount: 24,
    compatibleProducts: ['PRD-N2P-GAA01'],
    compatibleSteps: ['M1_PCM_DC'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_SRAM_6T',
      'MOD_GOI_TDDB',
    ],
    needleHealth: '최상 (잔여 95%)',
  },
  {
    cardId: 'PC-N3-STD01',
    cardName: '3nm FinFET 통합 PCM/ET 카드 #1',
    pinCount: 24,
    compatibleProducts: ['PRD-N3E-SOC04'],
    compatibleSteps: ['M1_PCM_DC', 'FINAL_ET_DC'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_CNT_KELVIN',
      'MOD_VIA_CHAIN',
      'MOD_MIM_CAP',
    ],
    needleHealth: '양호 (잔여 78%)',
  },
  {
    cardId: 'PC-HBM-DC01',
    cardName: 'HBM4 Cell/Peri Low-Leak 카드 #1',
    pinCount: 32,
    compatibleProducts: ['PRD-HBM4-CORE2'],
    compatibleSteps: ['CELL_PERI_DC'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_MIM_CAP',
      'MOD_GOI_TDDB',
    ],
    needleHealth: '양호 (잔여 91%)',
  },
];

export const DC_PROGRAM_CATALOG: DcProgramItem[] = [
  {
    programId: 'PGM-N2-M1-STD-V4',
    programName: '2nm GAA M1 표준 Tr+Kelvin 풀스위트',
    rev: 'v4.2',
    compatibleProducts: ['PRD-N2P-GAA01'],
    compatibleSteps: ['M1_PCM_DC'],
    compatibleProbeCards: ['PC-N2-PCM01', 'PC-N2-HT02'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_SRAM_6T',
      'MOD_CNT_KELVIN',
    ],
    estMinutesPerWafer: 14,
    paramTemplates: [
      {
        paramId: 'P_NMOS_VTH',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'Vth_lin (NMOS)',
        defaultBias: 'Vd=0.05V, Vg=0~0.85V',
        defaultCompliance: '1mA',
        unit: 'mV',
      },
      {
        paramId: 'P_NMOS_IDSAT',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'Idsat_nom (NMOS)',
        defaultBias: 'Vd=0.75V, Vg=0.75V',
        defaultCompliance: '10mA',
        unit: 'uA/um',
      },
      {
        paramId: 'P_NMOS_IOFF',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'Ioff_leak (NMOS)',
        defaultBias: 'Vd=0.75V, Vg=0V',
        defaultCompliance: '100uA',
        unit: 'pA/um',
      },
      {
        paramId: 'P_PMOS_VTH',
        moduleId: 'MOD_PMOS_ULVT',
        itemName: 'Vth_lin (PMOS)',
        defaultBias: 'Vd=-0.05V, Vg=0~-0.85V',
        defaultCompliance: '1mA',
        unit: 'mV',
      },
      {
        paramId: 'P_PMOS_IDSAT',
        moduleId: 'MOD_PMOS_ULVT',
        itemName: 'Idsat_nom (PMOS)',
        defaultBias: 'Vd=-0.75V, Vg=-0.75V',
        defaultCompliance: '10mA',
        unit: 'uA/um',
      },
      {
        paramId: 'P_SRAM_SNM',
        moduleId: 'MOD_SRAM_6T',
        itemName: 'SRAM_Hold_SNM',
        defaultBias: 'Vdd=0.75V Butterfly Sweep',
        defaultCompliance: '1mA',
        unit: 'mV',
      },
      {
        paramId: 'P_CNT_RC',
        moduleId: 'MOD_CNT_KELVIN',
        itemName: 'Rc_Kelvin_4W',
        defaultBias: 'Iforce=100uA 4-Wire',
        defaultCompliance: '2.0V',
        unit: 'Ohm',
      },
    ],
  },
  {
    programId: 'PGM-N2-M1-HTOL-V2',
    programName: '2nm GAA 고온 Leakage & BVDSS 집중 평가',
    rev: 'v2.1',
    compatibleProducts: ['PRD-N2P-GAA01'],
    compatibleSteps: ['M1_PCM_DC'],
    compatibleProbeCards: ['PC-N2-PCM01', 'PC-N2-HT02'],
    supportedModules: ['MOD_NMOS_ULVT', 'MOD_PMOS_ULVT', 'MOD_GOI_TDDB'],
    estMinutesPerWafer: 18,
    paramTemplates: [
      {
        paramId: 'P_HT_IOFF_N',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'Ioff_HT (NMOS)',
        defaultBias: 'Vd=0.85V, Vg=0V',
        defaultCompliance: '100uA',
        unit: 'nA/um',
      },
      {
        paramId: 'P_HT_BVDSS_N',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'BVDSS_Drain (NMOS)',
        defaultBias: 'Vg=0V, Vd=0~3.2V Sweep',
        defaultCompliance: '500uA',
        unit: 'V',
      },
      {
        paramId: 'P_HT_IOFF_P',
        moduleId: 'MOD_PMOS_ULVT',
        itemName: 'Ioff_HT (PMOS)',
        defaultBias: 'Vd=-0.85V, Vg=0V',
        defaultCompliance: '100uA',
        unit: 'nA/um',
      },
      {
        paramId: 'P_GOI_VBD',
        moduleId: 'MOD_GOI_TDDB',
        itemName: 'Vbd_GateOx_Ramp',
        defaultBias: 'Vg=0~3.6V Ramp (0.1V/s)',
        defaultCompliance: '1mA',
        unit: 'V',
      },
    ],
  },
  {
    programId: 'PGM-N2-BEOL-RC-V3',
    programName: '2nm M4 BEOL Via Chain & Comb Leakage',
    rev: 'v3.0',
    compatibleProducts: ['PRD-N2P-GAA01'],
    compatibleSteps: ['M4_BEOL_DC'],
    compatibleProbeCards: ['PC-N2-PCM01'],
    supportedModules: ['MOD_VIA_CHAIN', 'MOD_COMB_LEAK'],
    estMinutesPerWafer: 11,
    paramTemplates: [
      {
        paramId: 'P_VIA_RES',
        moduleId: 'MOD_VIA_CHAIN',
        itemName: 'R_ViaChain_100K',
        defaultBias: 'Vf=0.5V Sense I',
        defaultCompliance: '5mA',
        unit: 'Ohm/Via',
      },
      {
        paramId: 'P_COMB_ILEAK',
        moduleId: 'MOD_COMB_LEAK',
        itemName: 'Ileak_Comb_2V',
        defaultBias: 'Vf=2.0V Hold 50ms',
        defaultCompliance: '10uA',
        unit: 'pA',
      },
    ],
  },
  {
    programId: 'PGM-N3-PCM-ALL-V5',
    programName: '3nm FinFET M1/Final 통합 PCM 표준',
    rev: 'v5.4',
    compatibleProducts: ['PRD-N3E-SOC04'],
    compatibleSteps: ['M1_PCM_DC', 'FINAL_ET_DC'],
    compatibleProbeCards: ['PC-N3-STD01'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_CNT_KELVIN',
      'MOD_VIA_CHAIN',
      'MOD_MIM_CAP',
    ],
    estMinutesPerWafer: 15,
    paramTemplates: [
      {
        paramId: 'P_N3_VTH_N',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'Vth_sat (FinFET N)',
        defaultBias: 'Vd=0.75V, Vg=0~0.85V',
        defaultCompliance: '2mA',
        unit: 'mV',
      },
      {
        paramId: 'P_N3_IDSAT_P',
        moduleId: 'MOD_PMOS_ULVT',
        itemName: 'Idsat (FinFET P)',
        defaultBias: 'Vd=-0.75V, Vg=-0.75V',
        defaultCompliance: '10mA',
        unit: 'uA/um',
      },
      {
        paramId: 'P_N3_KELVIN',
        moduleId: 'MOD_CNT_KELVIN',
        itemName: 'Rc_Contact_Kelvin',
        defaultBias: 'If=100uA 4W',
        defaultCompliance: '2.0V',
        unit: 'Ohm',
      },
      {
        paramId: 'P_N3_VIA',
        moduleId: 'MOD_VIA_CHAIN',
        itemName: 'R_ViaChain_N3',
        defaultBias: 'Vf=0.5V',
        defaultCompliance: '5mA',
        unit: 'Ohm',
      },
      {
        paramId: 'P_N3_CAP',
        moduleId: 'MOD_MIM_CAP',
        itemName: 'Leak_MIM_Cap_1V',
        defaultBias: 'Vf=1.0V',
        defaultCompliance: '10uA',
        unit: 'pA',
      },
    ],
  },
  {
    programId: 'PGM-HBM4-PERI-V1',
    programName: 'HBM4 Cell/Peri Low-Leakage & GOI',
    rev: 'v1.8',
    compatibleProducts: ['PRD-HBM4-CORE2'],
    compatibleSteps: ['CELL_PERI_DC'],
    compatibleProbeCards: ['PC-HBM-DC01'],
    supportedModules: [
      'MOD_NMOS_ULVT',
      'MOD_PMOS_ULVT',
      'MOD_MIM_CAP',
      'MOD_GOI_TDDB',
    ],
    estMinutesPerWafer: 16,
    paramTemplates: [
      {
        paramId: 'P_HBM_VTH',
        moduleId: 'MOD_NMOS_ULVT',
        itemName: 'Vth_Peri_N',
        defaultBias: 'Vd=0.1V, Vg=0~1.1V',
        defaultCompliance: '1mA',
        unit: 'mV',
      },
      {
        paramId: 'P_HBM_ILEAK',
        moduleId: 'MOD_PMOS_ULVT',
        itemName: 'Ioff_Peri_P',
        defaultBias: 'Vd=-1.0V, Vg=0V',
        defaultCompliance: '50uA',
        unit: 'pA/um',
      },
      {
        paramId: 'P_HBM_CAP',
        moduleId: 'MOD_MIM_CAP',
        itemName: 'Cell_Cap_Leakage',
        defaultBias: 'Vp=0.8V Hold 100ms',
        defaultCompliance: '1uA',
        unit: 'fA',
      },
      {
        paramId: 'P_HBM_GOI',
        moduleId: 'MOD_GOI_TDDB',
        itemName: 'GOI_Vbd_Ramp',
        defaultBias: 'Vg=0~4.0V',
        defaultCompliance: '1mA',
        unit: 'V',
      },
    ],
  },
];

export function buildParamsForProgramAndModules(
  programId: string,
  moduleIds: string[],
  existingParams: DcParamSetting[] = []
): DcParamSetting[] {
  const program = DC_PROGRAM_CATALOG.find((p) => p.programId === programId);
  if (!program || moduleIds.length === 0) return [];

  const moduleSet = new Set(moduleIds);
  const existingMap = new Map(existingParams.map((p) => [p.paramId, p]));

  return program.paramTemplates
    .filter((tpl) => moduleSet.has(tpl.moduleId))
    .map((tpl) => {
      const prev = existingMap.get(tpl.paramId);
      if (prev) return prev;
      return {
        paramId: tpl.paramId,
        moduleId: tpl.moduleId,
        itemName: tpl.itemName,
        enabled: true,
        forceBias: tpl.defaultBias,
        compliance: tpl.defaultCompliance,
        isModified: false,
        unit: tpl.unit,
      };
    });
}

export function createEmptyDcRequestRow(id: string): DcRequestRow {
  return {
    id,
    lotIdInput: '',
    resolvedLotId: null,
    productCode: '',
    deviceFamily: '',
    processStep: '',
    availableSlots: [],
    selectedWafers: [],
    equipId: '',
    chuckTemp: '25C',
    siteIds: [],
    probeCardId: '',
    programId: '',
    moduleIds: [],
    params: [],
    remark: '',
  };
}

export function getRowMissingFields(row: DcRequestRow): string[] {
  if (!row.resolvedLotId) {
    return ['Lot 조회(Enter)'];
  }
  const missing: string[] = [];
  if (row.selectedWafers.length === 0) missing.push('Wafer');
  if (!row.equipId) missing.push('설비');
  if (!row.chuckTemp) missing.push('온도');
  if (row.siteIds.length === 0) missing.push('Site');
  if (!row.probeCardId) missing.push('프로브카드');
  if (!row.programId) missing.push('프로그램');
  if (row.moduleIds.length === 0) missing.push('모듈');
  if (row.params.filter((p) => p.enabled).length === 0) missing.push('파라미터');
  return missing;
}

export function createInitialDcRequestRows(): DcRequestRow[] {
  const r1Modules = ['MOD_NMOS_ULVT', 'MOD_PMOS_ULVT', 'MOD_CNT_KELVIN'];
  const r2Modules = ['MOD_NMOS_ULVT', 'MOD_GOI_TDDB'];
  const r2Params = buildParamsForProgramAndModules(
    'PGM-N2-M1-HTOL-V2',
    r2Modules
  ).map((p, idx) =>
    idx === 0
      ? {
          ...p,
          forceBias: 'Vd=0.95V, Vg=0V (Overdrive)',
          isModified: true,
        }
      : p
  );

  return [
    {
      id: 'dc-row-1',
      lotIdInput: 'N2P-2612-01',
      resolvedLotId: 'N2P-2612-01',
      productCode: 'PRD-N2P-GAA01',
      deviceFamily: 'Logic 2nm GAA',
      processStep: 'M1_PCM_DC',
      availableSlots: ALL_25_SLOTS,
      selectedWafers: [1, 7, 13, 19, 25],
      equipId: 'DC-4082-02',
      chuckTemp: '25C',
      siteIds: ['S01', 'S06', 'S07', 'S08', 'S09'],
      probeCardId: 'PC-N2-PCM01',
      programId: 'PGM-N2-M1-STD-V4',
      moduleIds: r1Modules,
      params: buildParamsForProgramAndModules('PGM-N2-M1-STD-V4', r1Modules),
      remark: '기준 상온(RT) 5매 평가',
    },
    {
      id: 'dc-row-2',
      lotIdInput: 'N2P-2612-01',
      resolvedLotId: 'N2P-2612-01',
      productCode: 'PRD-N2P-GAA01',
      deviceFamily: 'Logic 2nm GAA',
      processStep: 'M1_PCM_DC',
      availableSlots: ALL_25_SLOTS,
      selectedWafers: [2, 14],
      equipId: 'DC-B1500-01',
      chuckTemp: '125C',
      siteIds: ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09'],
      probeCardId: 'PC-N2-HT02',
      programId: 'PGM-N2-M1-HTOL-V2',
      moduleIds: r2Modules,
      params: r2Params,
      remark: '동일 Lot 고온(125°C) Split 비교',
    },
    createEmptyDcRequestRow('dc-row-3'),
  ];
}

export const INITIAL_SAVED_REQUESTS: DcSavedRequestSnapshot[] = [
  {
    id: 'SNAP-2612-01',
    title: '2nm GAA M1 상온/125°C Split 소자평가 의뢰',
    savedAt: '2026-12-23 16:40',
    author: '차보람 선임',
    tag: '최근제출',
    summary: 'N2P-2612-01 (Split 2행 · 총 7매 · 4082F / B1500A)',
    header: DEFAULT_HEADER_STATE,
    rows: createInitialDcRequestRows().slice(0, 2),
  },
  {
    id: 'SNAP-2612-02',
    title: '3nm FinFET M1/Final 통합 PCM 정기 모니터링',
    savedAt: '2026-12-22 10:15',
    author: '정현우 선임',
    tag: '부서표준',
    summary: 'N3E-2612-08 외 1건 (2행 · 5-Point · PGM-N3-PCM-ALL-V5)',
    header: {
      ...DEFAULT_HEADER_STATE,
      purpose: 'PCM_MONITOR',
      fabLine: 'FAB1_N3',
      priority: 'NORMAL',
      afterLotAction: 'AUTO_TRACKOUT',
    },
    rows: [
      {
        id: 'snap2-r1',
        lotIdInput: 'N3E-2612-08',
        resolvedLotId: 'N3E-2612-08',
        productCode: 'PRD-N3E-SOC04',
        deviceFamily: 'Logic 3nm FinFET',
        processStep: 'M1_PCM_DC',
        availableSlots: ALL_25_SLOTS,
        selectedWafers: [1, 13, 25],
        equipId: 'DC-4082-01',
        chuckTemp: '25C',
        siteIds: ['S01', 'S06', 'S07', 'S08', 'S09'],
        probeCardId: 'PC-N3-STD01',
        programId: 'PGM-N3-PCM-ALL-V5',
        moduleIds: ['MOD_NMOS_ULVT', 'MOD_PMOS_ULVT', 'MOD_VIA_CHAIN'],
        params: buildParamsForProgramAndModules('PGM-N3-PCM-ALL-V5', [
          'MOD_NMOS_ULVT',
          'MOD_PMOS_ULVT',
          'MOD_VIA_CHAIN',
        ]),
        remark: '정기 PCM 대표 3매',
      },
    ],
  },
];
