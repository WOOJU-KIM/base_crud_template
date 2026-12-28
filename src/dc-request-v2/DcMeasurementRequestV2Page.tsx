import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Layers,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import './dcRequestV2.css';

/**
 * DC공정 측정의뢰 (메뉴 12) — 미리보기 Space 12번과 같은 구조·토큰.
 * 상단 단계 현황판 → 컬럼 비율 바 → 세로로 긴 컬럼 3개 가로 배치 → 하단 도크.
 *   1번: Lot 조회 + 웨이퍼 선택 (대상만 다룬다)
 *   2번: 그룹 목록 (묶음 + 그룹별 측정 스텝·온도, 우측 작은 맵 없음)
 *   3번: 선택 그룹의 map/측정포인트(상단)와 pgm/측정 plan(하단)
 * 비율은 3.3 균등 기본, 3:4:3, 4:4:2·4.5:4.5:1은 인접 2개만 넓게 여는
 * 슬라이딩(미사용 컬럼은 그래픽 요약 레일). 웨이퍼는 여러 그룹에 동시 소속 가능.
 * 데이터는 샘플(시뮬레이션)이다.
 */

type DcLine = 'DC 1' | 'DC 2' | 'DC 3';
const DC_LINES: DcLine[] = ['DC 1', 'DC 2', 'DC 3'];

type RatioMode = 'equal' | 'group' | 'slide442' | 'slide451';
type FocusPair = '12' | '23';
const RATIO_MODES: { id: RatioMode; label: string; parts: [number, number, number] }[] = [
  { id: 'equal', label: '3.3 : 3.3 : 3.3', parts: [3.3, 3.3, 3.3] },
  { id: 'group', label: '3 : 4 : 3', parts: [3, 4, 3] },
  { id: 'slide442', label: '4 : 4 : 2', parts: [4, 4, 2] },
  { id: 'slide451', label: '4.5 : 4.5 : 1', parts: [4.5, 4.5, 1] },
];

interface LotInfo {
  id: string;
  line: DcLine;
  product: string;
  step: string;
  slots: number[];
}

interface Group {
  id: string;
  name: string;
  color: number;
  waferIds: string[];
  step: string;
  pgm: string;
  /** Map 파일 이름 */
  mapFile: string;
  /** 측정포인트 map 프리셋 id (std-1 등). ''이면 미지정 */
  mapPreset: string;
  /** 온도(℃) 정수 문자열 — 음수 가능, 예: '-40' */
  temp: string;
  /** Bake 여부 */
  bake: boolean;
  probe: string;
  /** 요청 STEP */
  requestStep: string;
  /** SPC HOLD 여부 */
  spcHold: boolean;
  /** 그룹 카드 구성안 비교용 — C: 라벨 그리드, D: 요약 칩 접기/펼치기 */
  variant: 'C' | 'D';
  /** 선택한 test 조건 — 항목 id + 파라미터 값(기본값에서 바꾼 값 포함) */
  testConds: SelectedTestCond[];
}

interface SelectedTestCond {
  id: string;
  params: Record<string, string>;
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const LOT_CATALOG: Record<string, LotInfo> = {
  'N2P-2612-01': { id: 'N2P-2612-01', line: 'DC 1', product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: range(1, 25) },
  'N2P-2612-02': { id: 'N2P-2612-02', line: 'DC 1', product: 'PRD-N2P-GAA01', step: 'M4_BEOL_DC', slots: range(1, 25) },
  'N3E-2612-08': { id: 'N3E-2612-08', line: 'DC 2', product: 'PRD-N3E-SOC04', step: 'M1_PCM_DC', slots: range(1, 25) },
  'N3E-2612-09': { id: 'N3E-2612-09', line: 'DC 2', product: 'PRD-N3E-SOC04', step: 'FINAL_ET', slots: range(1, 13) },
  'HBM-2612-03': { id: 'HBM-2612-03', line: 'DC 3', product: 'PRD-HBM4-CELL', step: 'CELL_DC', slots: range(1, 25) },
  'N2P-2612-07': { id: 'N2P-2612-07', line: 'DC 3', product: 'PRD-N2P-GAA02', step: 'M1_PCM_DC', slots: range(1, 19) },
};

const MEASURE_STEPS = ['M1_PCM_DC', 'M4_BEOL_DC', 'FINAL_ET', 'CELL_DC'];
const PGM_OPTIONS = ['PGM_N2P_PCM_V12', 'PGM_N2P_BEOL_V07', 'PGM_ET_FULL_V03', 'PGM_CELL_DC_V05'];
const PROBE_OPTIONS = ['PC-N2P-A01', 'PC-N3E-B02', 'PC-HBM4-C01'];
const REQUEST_STEPS = ['M1_PCM_REQ', 'M4_BEOL_REQ', 'FINAL_ET_REQ', 'CELL_DC_REQ'];
/**
 * test 조건 카탈로그 — 모듈 → DUT → Category 계층.
 * 모달 트리 하나에서 각 레벨 체크로 모듈전체/DUT전체/카테고리를 선택하고,
 * 항목마다 파라미터 기본값을 수정할 수 있다.
 */
interface TestCondParam {
  key: string;
  def: string;
  unit?: string;
}
interface TestCondItem {
  id: string;
  module: string;
  dut: string;
  category: string;
  params: TestCondParam[];
}

const tc = (
  module: string, dut: string, category: string, params: [string, string, string?][],
): TestCondItem => ({
  id: `${module}/${dut}/${category}`,
  module, dut, category,
  params: params.map(([key, def, unit]) => ({ key, def, unit })),
});

const TEST_COND_CATALOG: TestCondItem[] = [
  tc('FET', 'NFET_01', 'VT_LIN', [['VDS', '0.05', 'V'], ['I_TARGET', '100', 'nA'], ['VGS_START', '0', 'V'], ['VGS_STOP', '1.2', 'V']]),
  tc('FET', 'NFET_01', 'VT_SAT', [['VDS', '0.9', 'V'], ['I_TARGET', '100', 'nA']]),
  tc('FET', 'NFET_01', 'IDD', [['VGS', '0.9', 'V'], ['VDS', '0.9', 'V'], ['AVG_N', '5']]),
  tc('FET', 'NFET_01', 'I_OFF', [['VGS', '0', 'V'], ['VDS', '0.9', 'V'], ['SETTLE', '10', 'ms']]),
  tc('FET', 'NFET_02', 'VT_LIN', [['VDS', '0.05', 'V'], ['I_TARGET', '50', 'nA']]),
  tc('FET', 'NFET_02', 'BV', [['I_FORCE', '1', 'uA'], ['V_LIMIT', '3.0', 'V']]),
  tc('FET', 'NFET_02', 'CRES', [['I_FORCE', '100', 'uA'], ['REPEAT', '3']]),
  tc('FET', 'PFET_01', 'VT_LIN', [['VDS', '-0.05', 'V'], ['I_TARGET', '-100', 'nA'], ['VGS_START', '0', 'V'], ['VGS_STOP', '-1.2', 'V']]),
  tc('FET', 'PFET_01', 'VT_SAT', [['VDS', '-0.9', 'V'], ['I_TARGET', '-100', 'nA']]),
  tc('FET', 'PFET_01', 'I_OFF', [['VGS', '0', 'V'], ['VDS', '-0.9', 'V']]),
  tc('CAP', 'MIM_01', 'CAP_DENSITY', [['V_BIAS', '0', 'V'], ['FREQ', '100', 'kHz'], ['AC_LEVEL', '30', 'mV']]),
  tc('CAP', 'MIM_01', 'LEAKAGE', [['V_BIAS', '1.8', 'V'], ['SETTLE', '100', 'ms']]),
  tc('CAP', 'MIM_01', 'BV', [['RAMP', '0.1', 'V/s'], ['I_LIMIT', '1', 'uA']]),
  tc('CAP', 'MOSCAP_01', 'CV_SWEEP', [['V_START', '-1.5', 'V'], ['V_STOP', '1.5', 'V'], ['FREQ', '100', 'kHz']]),
  tc('CAP', 'MOSCAP_01', 'LEAKAGE', [['V_BIAS', '0.9', 'V'], ['SETTLE', '50', 'ms']]),
  tc('CAP', 'MOSCAP_01', 'CAP_DENSITY', [['V_BIAS', '0.9', 'V'], ['FREQ', '1', 'MHz']]),
  tc('CAP', 'MOM_01', 'CAP_DENSITY', [['V_BIAS', '0', 'V'], ['FREQ', '100', 'kHz']]),
  tc('CAP', 'MOM_01', 'Q_FACTOR', [['FREQ', '1', 'GHz'], ['POWER', '-10', 'dBm']]),
  tc('CAP', 'MOM_01', 'LEAKAGE', [['V_BIAS', '2.5', 'V'], ['SETTLE', '100', 'ms']]),
  tc('RES', 'POLY_01', 'SHEET_R', [['I_FORCE', '100', 'uA'], ['REPEAT', '5']]),
  tc('RES', 'POLY_01', 'TCR', [['TEMP_LOW', '-40', '°C'], ['TEMP_HIGH', '125', '°C'], ['I_FORCE', '10', 'uA']]),
  tc('RES', 'POLY_01', 'VCR', [['V_SWEEP', '0.1~1.0', 'V'], ['STEP', '10']]),
  tc('RES', 'METAL_01', 'SHEET_R', [['I_FORCE', '1', 'mA'], ['REPEAT', '5']]),
  tc('RES', 'METAL_01', 'EM_STRESS', [['J_DENSITY', '1', 'MA/cm²'], ['DURATION', '60', 's']]),
  tc('RES', 'METAL_01', 'TCR', [['TEMP_LOW', '25', '°C'], ['TEMP_HIGH', '125', '°C']]),
  tc('RES', 'NWELL_01', 'SHEET_R', [['I_FORCE', '10', 'uA'], ['REPEAT', '3']]),
  tc('RES', 'NWELL_01', 'VCR', [['V_SWEEP', '0.1~2.5', 'V'], ['STEP', '10']]),
  tc('RES', 'NWELL_01', 'LEAKAGE', [['V_BIAS', '2.5', 'V'], ['SETTLE', '50', 'ms']]),
  tc('DIODE', 'PN_01', 'VF', [['I_FORCE', '1', 'mA'], ['REPEAT', '3']]),
  tc('DIODE', 'PN_01', 'IR', [['V_REV', '-2.5', 'V'], ['SETTLE', '10', 'ms']]),
  tc('DIODE', 'PN_01', 'BV', [['I_FORCE', '-10', 'uA'], ['V_LIMIT', '-10', 'V']]),
  tc('DIODE', 'ESD_01', 'VF', [['I_FORCE', '10', 'mA'], ['REPEAT', '3']]),
  tc('DIODE', 'ESD_01', 'IR', [['V_REV', '-3.3', 'V'], ['SETTLE', '10', 'ms']]),
  tc('DIODE', 'ESD_01', 'CRES', [['I_FORCE', '100', 'uA'], ['REPEAT', '3']]),
  tc('DIODE', 'ZENER_01', 'VZ', [['I_FORCE', '1', 'mA'], ['REPEAT', '3']]),
  tc('DIODE', 'ZENER_01', 'IR', [['V_REV', '-3.0', 'V'], ['SETTLE', '10', 'ms']]),
  tc('DIODE', 'ZENER_01', 'BV', [['I_FORCE', '-100', 'uA'], ['V_LIMIT', '-8', 'V']]),
];

const testCondOf = (id: string) => TEST_COND_CATALOG.find((item) => item.id === id);
const defaultParams = (item: TestCondItem): Record<string, string> =>
  Object.fromEntries(item.params.map((param) => [param.key, param.def]));
const modifiedParamCount = (sel: SelectedTestCond): number => {
  const item = testCondOf(sel.id);
  if (!item) return 0;
  return item.params.filter((param) => (sel.params[param.key] ?? param.def) !== param.def).length;
};
const pickTestCond = (id: string, overrides: Record<string, string> = {}): SelectedTestCond => {
  const item = testCondOf(id);
  return { id, params: { ...(item ? defaultParams(item) : {}), ...overrides } };
};


/**
 * 측정포인트 map 프리셋 — 좌표는 웨이퍼 중심 (0,0) 기준 mm.
 * std: 표준 분포, edge: 엣지 위주, full: 전면 격자.
 */
const ringMm = (r: number, n: number, offsetDeg = 0): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((offsetDeg + (360 / n) * i) * Math.PI) / 180;
    return [Math.round(r * Math.cos(a)), Math.round(r * Math.sin(a))] as [number, number];
  });

interface MapPreset {
  id: string;
  label: string;
  desc: string;
  coords: [number, number][];
}

const MAP_PRESETS: MapPreset[] = [
  {
    id: 'std-1', label: 'std-1', desc: '표준 5pt · 센터+중간',
    coords: [[0, 0], ...ringMm(70, 4)],
  },
  {
    id: 'std-2', label: 'std-2', desc: '표준 9pt · 3×3 격자',
    coords: [-90, 0, 90].flatMap((y) => [-90, 0, 90].map((x) => [x, y] as [number, number])),
  },
  {
    id: 'std-3', label: 'std-3', desc: '표준 13pt · 2링',
    coords: [[0, 0], ...ringMm(55, 4), ...ringMm(105, 8, 22.5)],
  },
  {
    id: 'edge-1', label: 'edge-1', desc: '엣지 8pt · 최외곽 링',
    coords: ringMm(132, 8),
  },
  {
    id: 'edge-2', label: 'edge-2', desc: '엣지 18pt · 외곽 2링',
    coords: [...ringMm(132, 12), ...ringMm(102, 6, 30)],
  },
  {
    id: 'full-1', label: 'full-1', desc: '전면 21pt · 격자',
    coords: [-120, -60, 0, 60, 120].flatMap((y) =>
      [-120, -60, 0, 60, 120]
        .filter((x) => x * x + y * y <= 135 * 135)
        .map((x) => [x, y] as [number, number]),
    ),
  },
  // 프리셋은 실제로 수십 개까지 늘어날 수 있다 — 목록 창 안에서만 스크롤된다
  { id: 'std-4', label: 'std-4', desc: '표준 17pt · 3링', coords: [[0, 0], ...ringMm(45, 4), ...ringMm(90, 8, 22.5), ...ringMm(130, 4)] },
  { id: 'std-5', label: 'std-5', desc: '표준 25pt · 5×5 격자', coords: [-110, -55, 0, 55, 110].flatMap((y) => [-110, -55, 0, 55, 110].filter((x) => x * x + y * y <= 135 * 135).map((x) => [x, y] as [number, number])) },
  { id: 'std-6', label: 'std-6', desc: '표준 9pt · 십자', coords: [[0, 0], ...ringMm(65, 4), ...ringMm(125, 4)] },
  { id: 'std-7', label: 'std-7', desc: '표준 13pt · 대각', coords: [[0, 0], ...ringMm(60, 4, 45), ...ringMm(120, 8)] },
  { id: 'std-8', label: 'std-8', desc: '표준 21pt · 3링', coords: [[0, 0], ...ringMm(40, 4), ...ringMm(85, 8, 22.5), ...ringMm(128, 8)] },
  { id: 'edge-3', label: 'edge-3', desc: '엣지 12pt · 최외곽 링', coords: ringMm(132, 12) },
  { id: 'edge-4', label: 'edge-4', desc: '엣지 16pt · 외곽 링', coords: ringMm(130, 16, 11.25) },
  { id: 'edge-5', label: 'edge-5', desc: '엣지 24pt · 외곽 2링', coords: [...ringMm(132, 16), ...ringMm(105, 8, 22.5)] },
  { id: 'edge-6', label: 'edge-6', desc: '엣지 10pt · 상하 집중', coords: [...ringMm(132, 6, 90), ...ringMm(100, 4, 90)] },
  { id: 'center-1', label: 'center-1', desc: '센터 5pt', coords: [[0, 0], ...ringMm(35, 4)] },
  { id: 'center-2', label: 'center-2', desc: '센터 9pt · 3×3', coords: [-40, 0, 40].flatMap((y) => [-40, 0, 40].map((x) => [x, y] as [number, number])) },
  { id: 'center-3', label: 'center-3', desc: '센터 13pt · 2링', coords: [[0, 0], ...ringMm(30, 4), ...ringMm(60, 8, 22.5)] },
  { id: 'full-2', label: 'full-2', desc: '전면 33pt · 격자', coords: [-125, -85, -45, 0, 45, 85, 125].flatMap((y) => [-125, -85, -45, 0, 45, 85, 125].filter((x) => x * x + y * y <= 135 * 135).map((x) => [x, y] as [number, number])) },
  { id: 'full-3', label: 'full-3', desc: '전면 17pt · 링', coords: [[0, 0], ...ringMm(50, 8), ...ringMm(110, 8, 22.5)] },
  { id: 'quad-1', label: 'quad-1', desc: '사분면 12pt', coords: [45, 135, 225, 315].flatMap((a) => ringMm(70, 1, a).concat(ringMm(115, 2, a - 20))) },
  { id: 'diag-1', label: 'diag-1', desc: '대각 9pt', coords: [-120, -90, -60, -30, 0, 30, 60, 90, 120].map((v) => [v, v] as [number, number]) },
  { id: 'diag-2', label: 'diag-2', desc: '대각 교차 17pt', coords: [...[-120, -90, -60, -30, 30, 60, 90, 120].map((v) => [v, v] as [number, number]), ...[-120, -90, -60, -30, 0, 30, 60, 90, 120].map((v) => [v, -v] as [number, number])] },
  { id: 'notch-1', label: 'notch-1', desc: '노치 주변 7pt', coords: [[0, -130], [-35, -118], [35, -118], [-65, -95], [65, -95], [0, -95], [0, -60]] },
];

/**
 * Map 파일 — 파일마다 들어 있는 측정포인트 프리셋 구성과 좌표가 다르다.
 * 같은 프리셋 이름이라도 파일에 따라 좌표(반경·회전)가 달라진다.
 */
interface MapFile {
  name: string;
  presets: MapPreset[];
}

const pickPresets = (ids: string[], scale = 1, rotateDeg = 0): MapPreset[] => {
  const rad = (rotateDeg * Math.PI) / 180;
  return ids.flatMap((id) => {
    const base = MAP_PRESETS.find((m) => m.id === id);
    if (!base) return [];
    return [{
      ...base,
      coords: base.coords.map(([x, y]) => [
        Math.round((x * Math.cos(rad) - y * Math.sin(rad)) * scale),
        Math.round((x * Math.sin(rad) + y * Math.cos(rad)) * scale),
      ] as [number, number]),
    }];
  });
};

const MAP_FILES: MapFile[] = [
  {
    name: 'MAP_N2P_STD_V3.map',
    presets: pickPresets([
      'std-1', 'std-2', 'std-3', 'std-4', 'std-5', 'std-6', 'std-7', 'std-8',
      'edge-1', 'edge-2', 'edge-3', 'edge-4', 'center-1', 'center-2',
      'full-1', 'quad-1', 'diag-1', 'notch-1',
    ]),
  },
  {
    name: 'MAP_N3E_EDGE_V1.map',
    presets: pickPresets([
      'edge-1', 'edge-2', 'edge-3', 'edge-4', 'edge-5', 'edge-6',
      'std-2', 'std-3', 'std-6', 'std-7', 'center-2', 'full-3', 'notch-1', 'diag-1',
    ], 0.95, 15),
  },
  {
    name: 'MAP_HBM_CELL_V2.map',
    presets: pickPresets([
      'center-1', 'center-2', 'center-3', 'full-1', 'full-2', 'full-3',
      'quad-1', 'diag-1', 'diag-2', 'std-1', 'std-2', 'std-5', 'edge-3',
    ], 0.9, -10),
  },
  {
    name: 'MAP_ET_FULL_V1.map',
    presets: pickPresets([
      'full-1', 'full-2', 'full-3', 'std-3', 'std-4', 'std-5', 'std-7', 'std-8',
      'edge-2', 'edge-4', 'edge-5', 'center-3', 'quad-1', 'diag-2',
    ], 1, 22.5),
  },
];

const mapFileOf = (name: string) => MAP_FILES.find((f) => f.name === name) ?? MAP_FILES[0];
const mapPresetOf = (fileName: string, id: string) =>
  mapFileOf(fileName).presets.find((m) => m.id === id);

/** 웨이퍼 맵 SVG 148px — 프리셋 좌표(mm)를 번호 점으로 찍는다 */
function WaferMapSvg({ preset, color }: { preset?: MapPreset; color: number }) {
  const c = 74;
  const R = 68;
  const scale = R / 150;
  return (
    <svg className="dc2-wafermap" viewBox="0 0 148 148" role="img"
      aria-label={preset ? `${preset.label} 측정포인트 ${preset.coords.length}개` : '측정포인트 미선택'}>
      <circle cx={c} cy={c} r={R} className="dc2-wafermap-wafer" />
      {[0.33, 0.66].map((f) => (
        <circle key={f} cx={c} cy={c} r={R * f} className="dc2-wafermap-ring" />
      ))}
      <line x1={c - R} y1={c} x2={c + R} y2={c} className="dc2-wafermap-axis" />
      <line x1={c} y1={c - R} x2={c} y2={c + R} className="dc2-wafermap-axis" />
      <path d={`M ${c - 5} ${c + R - 1} L ${c} ${c + R - 7} L ${c + 5} ${c + R - 1}`} className="dc2-wafermap-notch" />
      {preset?.coords.map(([x, y], i) => (
        <g key={i}>
          <circle
            cx={c + x * scale}
            cy={c - y * scale}
            r={preset.coords.length > 13 ? 7 : 8.5}
            className={`dc2-wafermap-pt dc2-wafermap-pt-g${color}`}
          />
          <text x={c + x * scale} y={c - y * scale} className="dc2-wafermap-num">
            {i + 1}
          </text>
        </g>
      ))}
    </svg>
  );
}

const GROUP_COLORS = ['blue', 'teal', 'green', 'orange', 'purple', 'pink'] as const;

let seq = 10;
const uid = () => `g${++seq}`;
const wid = (lotId: string, slot: number) => `${lotId}#${slot}`;
const parseWid = (id: string) => {
  const [lotId, slot] = id.split('#');
  return { lotId, slot: Number(slot) };
};
const pad2 = (n: number) => String(n).padStart(2, '0');

/** 그룹 웨이퍼를 Lot별 연속 범위로 요약한다 (예: N2P-2612-01 #01–#05) */
const waferRanges = (g: Group): string[] => {
  const byLot = new Map<string, number[]>();
  g.waferIds.forEach((id) => {
    const { lotId, slot } = parseWid(id);
    byLot.set(lotId, [...(byLot.get(lotId) ?? []), slot]);
  });
  const out: string[] = [];
  byLot.forEach((slots, lotId) => {
    const sorted = [...slots].sort((a, b) => a - b);
    let start = sorted[0];
    let prev = sorted[0];
    const flush = () =>
      out.push(start === prev ? `${lotId} #${pad2(start)}` : `${lotId} #${pad2(start)}–#${pad2(prev)}`);
    sorted.slice(1).forEach((s) => {
      if (s === prev + 1) { prev = s; return; }
      flush();
      start = s;
      prev = s;
    });
    flush();
  });
  return out;
};

/** 샘플 — Lot 2개 · 그룹 2개(G1 C안·G2 D안 비교), G2 활성·측정포인트 미지정 */
const initialGroups = (): Group[] => [
  {
    id: 'g1', name: '센터 대표', color: 0,
    waferIds: [1, 2, 3, 4, 5].map((s) => wid('N2P-2612-01', s)),
    step: 'M1_PCM_DC', pgm: 'PGM_N2P_PCM_V12', mapFile: 'MAP_N2P_STD_V3.map', mapPreset: 'std-2',
    temp: '25', bake: false,
    probe: 'PC-N2P-A01',
    requestStep: 'M1_PCM_REQ', spcHold: false, variant: 'C',
    testConds: [
      pickTestCond('FET/NFET_01/VT_LIN'),
      pickTestCond('FET/NFET_01/IDD', { VGS: '0.8' }),
      pickTestCond('CAP/MIM_01/CAP_DENSITY'),
    ],
  },
  {
    id: 'g2', name: '엣지 비교', color: 1,
    waferIds: [6, 7, 8, 9, 10].map((s) => wid('N2P-2612-01', s)),
    step: 'M1_PCM_DC', pgm: 'PGM_N2P_PCM_V12', mapFile: 'MAP_N2P_STD_V3.map', mapPreset: '',
    temp: '85', bake: true,
    probe: 'PC-N2P-A01',
    requestStep: 'M1_PCM_REQ', spcHold: true, variant: 'D',
    testConds: [pickTestCond('FET/NFET_01/I_OFF')],
  },
];

const blankGroup = (index: number, waferIds: string[]): Group => ({
  id: uid(),
  name: `그룹 ${index + 1}`,
  color: index % GROUP_COLORS.length,
  waferIds,
  step: '', pgm: '', mapFile: MAP_FILES[0].name, mapPreset: '',
  temp: '25', bake: false,
  probe: 'PC-N2P-A01',
  requestStep: '', spcHold: false, variant: 'C',
  testConds: [],
});

export function DcMeasurementRequestV2Page() {
  /* 컬럼 비율 */
  const [ratioMode, setRatioMode] = useState<RatioMode>('equal');
  const [focusPair, setFocusPair] = useState<FocusPair>('12');
  const isSliding = ratioMode === 'slide442' || ratioMode === 'slide451';
  const flexParts = useMemo<[number, number, number]>(() => {
    const base = RATIO_MODES.find((m) => m.id === ratioMode)?.parts ?? [3.3, 3.3, 3.3];
    if (!isSliding || focusPair === '12') return base;
    return [base[2], base[1], base[0]];
  }, [ratioMode, focusPair, isSliding]);
  const collapsedCol = isSliding ? (focusPair === '12' ? 3 : 1) : 0;

  /* Lot 조회 */
  const [lotInput, setLotInput] = useState('N2P-2612-01, N2P-2612-02');
  const [lots, setLots] = useState<LotInfo[]>([
    LOT_CATALOG['N2P-2612-01'],
    LOT_CATALOG['N2P-2612-02'],
  ]);
  const [notFound, setNotFound] = useState<string[]>([]);
  const [wrongLine, setWrongLine] = useState<string[]>([]);
  const [line, setLine] = useState<DcLine>('DC 1');
  const [queriedLine, setQueriedLine] = useState<DcLine>('DC 1');

  const [groups, setGroups] = useState<Group[]>(initialGroups);
  const [activeGroupId, setActiveGroupId] = useState<string>('g2');
  /* D안 그룹 카드 펼침 상태 — 기본은 접힌 요약 칩 */
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveTarget, setMoveTarget] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [submitOpen, setSubmitOpen] = useState(false);
  /* test 조건 모달 — 적용 전까지 초안(draft)으로 편집한다 */
  const [condModalOpen, setCondModalOpen] = useState(false);
  const [condDraft, setCondDraft] = useState<SelectedTestCond[]>([]);
  const [condSearch, setCondSearch] = useState('');
  const [condFocusId, setCondFocusId] = useState<string>('');
  const [condExpanded, setCondExpanded] = useState<Set<string>>(new Set());
  const [condAccordionId, setCondAccordionId] = useState<string>('');
  const lastClicked = useRef<string | null>(null);
  /* 러버밴드 네모 선택 — 드래그 중 네모 좌표(client 기준) */
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const marqueeRef = useRef<{
    lotId: string; startId: string | null;
    startX: number; startY: number; moved: boolean;
  } | null>(null);

  const allWaferIds = useMemo(
    () => lots.flatMap((lot) => lot.slots.map((s) => wid(lot.id, s))),
    [lots],
  );
  const groupsOf = useMemo(() => {
    const map = new Map<string, Group[]>();
    groups.forEach((g) => g.waferIds.forEach((id) => map.set(id, [...(map.get(id) ?? []), g])));
    return map;
  }, [groups]);
  const groupIndex = useMemo(
    () => new Map(groups.map((g, i) => [g.id, i])),
    [groups],
  );
  const unassigned = allWaferIds.filter((id) => !groupsOf.has(id));
  const assignedCount = allWaferIds.length - unassigned.length;
  const groupWaferTotal = groups.reduce((n, g) => n + g.waferIds.length, 0);
  const overlapCount = groupWaferTotal - assignedCount;
  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0];

  const groupIssues = (g: Group): string[] => {
    const issues: string[] = [];
    if (g.waferIds.length === 0) issues.push('웨이퍼 없음');
    if (!g.step) issues.push('측정 스텝 미지정');
    if (!g.requestStep) issues.push('요청STEP 미지정');
    if (!/^-?\d+$/.test(g.temp)) issues.push('온도 미입력');
    if (!g.mapFile) issues.push('Map 파일 미지정');
    if (!mapPresetOf(g.mapFile, g.mapPreset)) issues.push('측정포인트 미지정');
    if (!g.pgm) issues.push('PGM ID 미지정');
    if (g.testConds.length === 0) issues.push('test 조건 미지정');
    return issues;
  };
  const readyGroups = groups.filter((g) => groupIssues(g).length === 0);
  const canSubmit =
    lots.length > 0 && unassigned.length === 0 && readyGroups.length === groups.length && groups.length > 0;
  const sectionDone = [
    lots.length > 0,
    lots.length > 0 && groups.length > 0 && unassigned.length === 0,
    groups.length > 0 && readyGroups.length === groups.length,
  ];
  /* 상단 단계 현황판 — 완료 판정은 실제 상태 기준 */
  const boardSteps = [
    {
      label: 'Lot 조회',
      done: sectionDone[0],
      detail: lots.length > 0
        ? `${queriedLine} · Lot ${lots.length}개 · 웨이퍼 ${allWaferIds.length}매`
        : '조회된 Lot이 없습니다',
    },
    {
      label: '그룹 지정',
      done: sectionDone[1],
      detail: groups.length > 0
        ? `그룹 ${groups.length}개 · 할당 ${assignedCount}/${allWaferIds.length}매${unassigned.length > 0 ? ` · 미할당 ${unassigned.length}매` : ''}`
        : '그룹이 없습니다',
    },
    {
      label: '조건 지정',
      done: sectionDone[2],
      detail: `Map · PGM · Test 조건 — 완료 그룹 ${readyGroups.length}/${groups.length}개`,
    },
    {
      label: '제출',
      done: canSubmit,
      detail: canSubmit ? '제출할 수 있습니다' : '앞 단계를 완료해 주세요',
    },
  ];
  const currentStep = boardSteps.findIndex((step) => !step.done);

  const queryLots = () => {
    const ids = [...new Set(lotInput.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
    const catalogued = ids.map((id) => LOT_CATALOG[id]).filter(Boolean);
    const found = catalogued.filter((lot) => lot.line === line);
    const otherLine = catalogued.filter((lot) => lot.line !== line);
    const missing = ids.filter((id) => !LOT_CATALOG[id]);
    setLots(found);
    setQueriedLine(line);
    setNotFound(missing);
    setWrongLine(otherLine.map((lot) => `${lot.id} (${lot.line})`));
    setSelected(new Set());
    const keep = new Set(found.flatMap((lot) => lot.slots.map((s) => wid(lot.id, s))));
    setGroups((prev) =>
      prev.map((g) => ({ ...g, waferIds: g.waferIds.filter((id) => keep.has(id)) })),
    );
    setMessage(
      found.length
        ? `${line}에서 Lot ${found.length}개, 웨이퍼 ${keep.size}매를 조회했습니다.`
        : `${line}에서 조회된 Lot이 없습니다. 라인과 Lot ID를 확인해 주세요.`,
    );
  };

  /* 웨이퍼 선택 — 클릭, 같은 Lot 안 네모(러버밴드) 드래그, Shift 범위 */
  const applySelection = (ids: string[], mode: 'replace' | 'add') =>
    setSelected((prev) => (mode === 'replace' ? new Set(ids) : new Set([...prev, ...ids])));

  const quickSelect = (kind: string) => {
    const bySlot = (fn: (slot: number) => boolean) =>
      allWaferIds.filter((id) => fn(parseWid(id).slot));
    switch (kind) {
      case 'all': applySelection(allWaferIds, 'replace'); break;
      case 'unassigned': applySelection(unassigned, 'replace'); break;
      case 'odd': applySelection(bySlot((s) => s % 2 === 1), 'replace'); break;
      case 'even': applySelection(bySlot((s) => s % 2 === 0), 'replace'); break;
      case 'center': applySelection(bySlot((s) => s >= 11 && s <= 15), 'replace'); break;
      case 'edge': applySelection(bySlot((s) => s <= 3 || s >= 23), 'replace'); break;
      case 'clear': setSelected(new Set()); break;
    }
  };

  const setChipSelected = (id: string, value: boolean) =>
    setSelected((prev) => {
      if (prev.has(id) === value) return prev;
      const copy = new Set(prev);
      if (value) copy.add(id); else copy.delete(id);
      return copy;
    });

  /* 네모 안에 (부분이라도) 겹치는, 시작 Lot의 웨이퍼만 선택 */
  const selectInRect = (lotId: string, x1: number, y1: number, x2: number, y2: number) => {
    const [left, right] = [Math.min(x1, x2), Math.max(x1, x2)];
    const [top, bottom] = [Math.min(y1, y2), Math.max(y1, y2)];
    const ids: string[] = [];
    document.querySelectorAll<HTMLElement>('[data-wafer-id]').forEach((el) => {
      const id = el.dataset.waferId;
      if (!id || parseWid(id).lotId !== lotId) return;
      const r = el.getBoundingClientRect();
      if (r.left < right && r.right > left && r.top < bottom && r.bottom > top) ids.push(id);
    });
    setSelected(new Set(ids));
  };

  const onChipsDown = (lotId: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const chipEl = (e.target as HTMLElement).closest<HTMLElement>('[data-wafer-id]');
    const id = chipEl?.dataset.waferId ?? null;
    if (e.shiftKey && id && lastClicked.current) {
      const lot = lots.find((l) => l.id === lotId);
      const last = parseWid(lastClicked.current);
      if (lot && last.lotId === lotId) {
        e.preventDefault();
        const [a, b] = [Math.min(last.slot, parseWid(id).slot), Math.max(last.slot, parseWid(id).slot)];
        applySelection(lot.slots.filter((s) => s >= a && s <= b).map((s) => wid(lotId, s)), 'add');
        return;
      }
    }
    e.preventDefault();
    marqueeRef.current = { lotId, startId: id, startX: e.clientX, startY: e.clientY, moved: false };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const current = marqueeRef.current;
      if (!current) return;
      if (e.buttons !== 1) { marqueeRef.current = null; setMarquee(null); return; }
      if (!current.moved
        && Math.hypot(e.clientX - current.startX, e.clientY - current.startY) < 4) return;
      current.moved = true;
      setMarquee({ x1: current.startX, y1: current.startY, x2: e.clientX, y2: e.clientY });
      selectInRect(current.lotId, current.startX, current.startY, e.clientX, e.clientY);
    };
    const onUp = () => {
      const current = marqueeRef.current;
      marqueeRef.current = null;
      setMarquee(null);
      if (!current) return;
      if (!current.moved && current.startId) {
        /* 짧은 드래그 = 클릭 토글 */
        const id = current.startId;
        setSelected((prev) => {
          const copy = new Set(prev);
          if (copy.has(id)) copy.delete(id); else copy.add(id);
          return copy;
        });
        lastClicked.current = id;
      } else if (current.startId) {
        lastClicked.current = current.startId;
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, []);

  /* 그룹 조작 */
  const updateGroup = (groupId: string, patch: Partial<Group>) =>
    setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, ...patch } : g)));

  const assignToGroup = (groupId: string, ids: string[]) => {
    if (!ids.length) return;
    setGroups((prev) =>
      prev.map((g) =>
        g.id === groupId ? { ...g, waferIds: [...new Set([...g.waferIds, ...ids])] } : g,
      ),
    );
    setActiveGroupId(groupId);
    setSelected(new Set());
  };

  const createGroupFromSelection = () => {
    const group = blankGroup(groups.length, [...selected]);
    setGroups((prev) => [...prev, group]);
    setActiveGroupId(group.id);
    setSelected(new Set());
    if (isSliding) setFocusPair('23');
    setMessage(`선택한 웨이퍼 ${group.waferIds.length}매로 새 그룹을 만들었습니다. 2번 카드에서 스텝·온도를, 3번에서 map을 지정해 주세요.`);
  };

  const addEmptyGroup = () => {
    const group = blankGroup(groups.length, []);
    setGroups((prev) => [...prev, group]);
    setActiveGroupId(group.id);
    if (isSliding) setFocusPair('23');
  };

  const duplicateGroup = (g: Group) => {
    const copy: Group = {
      ...g,
      id: uid(),
      name: `${g.name} 복사`,
      color: groups.length % GROUP_COLORS.length,
      waferIds: [...g.waferIds],
      testConds: g.testConds.map((sel) => ({ id: sel.id, params: { ...sel.params } })),
    };
    setGroups((prev) => [...prev, copy]);
    setActiveGroupId(copy.id);
  };

  const removeGroup = (groupId: string) => {
    setGroups((prev) => {
      const next = prev.filter((g) => g.id !== groupId);
      if (activeGroupId === groupId && next[0]) setActiveGroupId(next[0].id);
      return next;
    });
  };

  const unassignSelected = () => {
    const ids = [...selected];
    setGroups((prev) =>
      prev.map((g) => ({ ...g, waferIds: g.waferIds.filter((id) => !ids.includes(id)) })),
    );
    setSelected(new Set());
  };


  /* test 조건 — 그룹별 선택 목록 + 모달 초안 */
  const setGroupTestConds = (groupId: string, testConds: SelectedTestCond[]) =>
    updateGroup(groupId, { testConds });

  const openCondModal = () => {
    if (!activeGroup) return;
    setCondDraft(activeGroup.testConds.map((sel) => ({ id: sel.id, params: { ...sel.params } })));
    setCondFocusId(activeGroup.testConds[0]?.id ?? TEST_COND_CATALOG[0].id);
    setCondSearch('');
    setCondExpanded(new Set());
    setCondModalOpen(true);
  };

  const draftIds = new Set(condDraft.map((sel) => sel.id));
  const toggleDraftItems = (ids: string[], on: boolean) =>
    setCondDraft((prev) => {
      if (!on) return prev.filter((sel) => !ids.includes(sel.id));
      const have = new Set(prev.map((sel) => sel.id));
      return [...prev, ...ids.filter((id) => !have.has(id)).map((id) => pickTestCond(id))];
    });

  const setDraftParam = (id: string, key: string, value: string) =>
    setCondDraft((prev) =>
      prev.map((sel) => (sel.id === id ? { ...sel, params: { ...sel.params, [key]: value } } : sel)));

  const setGroupParam = (groupId: string, id: string, key: string, value: string) =>
    setGroups((prev) =>
      prev.map((g) =>
        g.id === groupId
          ? {
              ...g,
              testConds: g.testConds.map((sel) =>
                sel.id === id ? { ...sel, params: { ...sel.params, [key]: value } } : sel),
            }
          : g));

  interface CondTreeNode {
    key: string;
    label: string;
    sub?: string;
    itemId?: string;
    itemIds: string[];
    children: CondTreeNode[];
  }

  /* 트리 하나 — 모듈 → DUT → Category. 검색 시 매칭 항목과 상위 경로만 남는다 */
  const condTree = useMemo<CondTreeNode[]>(() => {
    const q = condSearch.trim().toLowerCase();
    const items = TEST_COND_CATALOG.filter(
      (item) => !q || item.id.toLowerCase().includes(q),
    );
    const groupBy = (list: TestCondItem[], keyOf: (item: TestCondItem) => string) => {
      const map = new Map<string, TestCondItem[]>();
      list.forEach((item) => map.set(keyOf(item), [...(map.get(keyOf(item)) ?? []), item]));
      return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
    };
    const leaf = (item: TestCondItem): CondTreeNode => ({
      key: item.id, label: item.category, itemId: item.id, itemIds: [item.id], children: [],
    });
    const branch = (key: string, label: string, children: CondTreeNode[]): CondTreeNode => ({
      key, label, children,
      itemIds: children.flatMap((child) => child.itemIds),
    });
    return groupBy(items, (i) => i.module).map(([module, list]) =>
      branch(`m:${module}`, module,
        groupBy(list, (i) => i.dut).map(([dut, dutList]) =>
          branch(`m:${module}/${dut}`, dut, dutList.map(leaf)))));
  }, [condSearch]);

  const renderParamInputs = (
    item: TestCondItem,
    values: Record<string, string>,
    onChange: (key: string, value: string) => void,
  ) => (
    <div className="dc2-cond-params">
      {item.params.map((param) => {
        const value = values[param.key] ?? param.def;
        const modified = value !== param.def;
        return (
          <label key={param.key} className={`dc2-cond-param ${modified ? 'is-modified' : ''}`}>
            <span className="dc2-cond-param-key">{param.key}</span>
            <span className="dc2-cond-param-input">
              <input
                type="text" value={value} aria-label={`${item.id} ${param.key}`}
                onChange={(e) => onChange(param.key, e.target.value)}
              />
              {param.unit && <span className="dc2-cond-param-unit">{param.unit}</span>}
            </span>
            <span className="dc2-cond-param-def">기본 {param.def}{param.unit ?? ''}</span>
            {modified && (
              <button
                type="button" className="dc2-cond-param-reset" aria-label={`${param.key} 기본값으로`}
                title="기본값으로 되돌리기"
                onClick={() => onChange(param.key, param.def)}
              >
                <RotateCcw size={12} />
              </button>
            )}
          </label>
        );
      })}
    </div>
  );

  const lotBreakdown = (g: Group) => {
    const counts = new Map<string, number>();
    g.waferIds.forEach((id) => counts.set(parseWid(id).lotId, (counts.get(parseWid(id).lotId) ?? 0) + 1));
    return [...counts.entries()].map(([lot, n]) => `${lot} ${n}매`).join(' · ');
  };

  const stepOptions = MEASURE_STEPS.map((s) => ({ value: s, label: s }));
  const tempLabel = (g: Group) => `${g.temp || '—'}°C${g.bake ? ' · Bake' : ''}`;
  const activeMapFile = activeGroup ? mapFileOf(activeGroup.mapFile) : MAP_FILES[0];
  const activePreset = activeGroup ? mapPresetOf(activeGroup.mapFile, activeGroup.mapPreset) : undefined;
  const recentLots = Object.values(LOT_CATALOG).filter((lot) => lot.line === line);

  const panelHead = (num: number, title: string, right: React.ReactNode) => (
    <div className="dc2-panel-head">
      <HStack gap={2} vAlign="center">
        <span className={`dc2-step-num ${sectionDone[num - 1] ? 'is-done' : ''}`}>
          {sectionDone[num - 1] ? <Check size={12} /> : num}
        </span>
        <Text type="supporting" weight="semibold">{title}</Text>
      </HStack>
      <HStack gap={2} vAlign="center">{right}</HStack>
    </div>
  );

  /* 접힌 레일 — 그래픽 요약만 남기고 클릭하면 창 쌍이 이동한다 */
  const renderRail1 = () => (
    <button type="button" className="dc2-rail" onClick={() => setFocusPair('12')}
      aria-label="1번 Lot 조회 · 웨이퍼 선택 펼치기">
      <span className="dc2-rail-num">1</span>
      <span className="dc2-rail-title">Lot 조회 · 웨이퍼 선택</span>
      <span className="dc2-rail-minimaps">
        {lots.map((lot) => (
          <span key={lot.id} className="dc2-rail-minimap">
            <span className="dc2-rail-lot">{lot.id}</span>
            <span className="dc2-rail-dots">
              {lot.slots.map((slot) => {
                const gs = groupsOf.get(wid(lot.id, slot)) ?? [];
                return (
                  <span
                    key={slot}
                    className={`dc2-rail-dot ${gs.length ? `dc2-dot-g${gs[0].color}` : 'is-none'} ${gs.length > 1 ? 'is-multi' : ''}`}
                  />
                );
              })}
            </span>
          </span>
        ))}
      </span>
      <span className="dc2-rail-summary">
        {queriedLine} · Lot {lots.length}개 · 미할당 {unassigned.length}매
      </span>
    </button>
  );

  const renderRail3 = () => (
    <button type="button" className="dc2-rail" onClick={() => setFocusPair('23')}
      aria-label="3번 그룹 측정 조건 펼치기">
      <span className="dc2-rail-num">3</span>
      <span className="dc2-rail-title">그룹 측정 조건</span>
      <span className="dc2-rail-groups">
        {groups.map((g, i) => (
          <span key={g.id} className="dc2-rail-group">
            <span className={`dc2-dot dc2-dot-g${g.color}`} />
            <span className="dc2-rail-group-name">G{i + 1} {g.name}</span>
            {groupIssues(g).length === 0
              ? <Check size={13} className="dc2-rail-ok" />
              : <AlertTriangle size={13} className="dc2-rail-warn" />}
          </span>
        ))}
      </span>
      <span className="dc2-rail-bar">
        <span style={{ width: `${groups.length ? (readyGroups.length / groups.length) * 100 : 0}%` }} />
      </span>
      <span className="dc2-rail-summary">조건 완료 {readyGroups.length}/{groups.length} 그룹</span>
    </button>
  );

  const renderCol1 = () => (
    <div className="dc2-panel">
      {panelHead(1, '1번 Lot 조회 · 웨이퍼 선택',
        <Text type="supporting" color="secondary">
          {queriedLine} · Lot {lots.length}개 · 웨이퍼 {allWaferIds.length}매 · 선택 {selected.size}매
        </Text>)}
      <div className="dc2-body">
        <div className="dc2-query">
          <div className="dc2-query-row">
            <Selector
              label="라인" isLabelHidden size="md" width={118}
              value={line}
              onChange={(v) => setLine(v as DcLine)}
              options={DC_LINES.map((v) => ({ value: v, label: `${v}라인` }))}
            />
            <div className="dc2-query-input">
              <TextInput
                label="Lot ID" isLabelHidden size="md" width="100%"
                value={lotInput}
                onChange={setLotInput}
                placeholder="Lot ID (쉼표 · 줄바꿈으로 복수 입력)"
              />
            </div>
            <Button size="md" variant="primary" icon={<Search size={14} />} label="조회" onClick={queryLots} />
          </div>
          <div className="dc2-recent">
            <span className="dc2-recent-label">최근</span>
            {recentLots.map((lot) => (
              <button
                key={lot.id} type="button" className="dc2-quick-btn"
                onClick={() => setLotInput((prev) =>
                  prev.includes(lot.id) ? prev : prev ? `${prev}, ${lot.id}` : lot.id)}
              >
                {lot.id}
              </button>
            ))}
          </div>
          {wrongLine.length > 0 && (
            <span className="dc2-notfound">
              {queriedLine} 소속이 아니라 제외됨: {wrongLine.join(', ')}
            </span>
          )}
          {notFound.length > 0 && (
            <span className="dc2-notfound">조회 안 됨: {notFound.join(', ')}</span>
          )}
          <div className="dc2-quick">
            {[
              ['all', '전체'], ['unassigned', '미할당만'], ['odd', '홀수'],
              ['even', '짝수'], ['center', '센터 11–15'], ['edge', '엣지 1–3·23–25'],
              ['clear', '선택 해제'],
            ].map(([kind, label]) => (
              <button key={kind} type="button" className="dc2-quick-btn" onClick={() => quickSelect(kind)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="dc2-lots">
          {lots.length === 0 && (
            <Text type="supporting" color="secondary">
              Lot ID를 입력하고 조회 버튼을 눌러 주세요.
            </Text>
          )}
          {lots.map((lot) => {
            const assigned = lot.slots.filter((s) => groupsOf.has(wid(lot.id, s))).length;
            return (
              <div key={lot.id} className="dc2-lot">
                <div className="dc2-lot-head">
                  <span className="dc2-lot-id">{lot.id}</span>
                  <Badge variant="neutral" label={`${lot.line}라인`} />
                  <span className="dc2-lot-meta">{lot.product} · {lot.step}</span>
                  <span className="dc2-lot-count">{assigned}/{lot.slots.length}매 할당</span>
                  <button
                    type="button"
                    className="dc2-quick-btn"
                    onClick={() => applySelection(lot.slots.map((s) => wid(lot.id, s)), 'add')}
                  >
                    Lot 전체 선택
                  </button>
                </div>
                <div className="dc2-chips" onPointerDown={(e) => onChipsDown(lot.id, e)}>
                  {lot.slots.map((slot) => {
                    const id = wid(lot.id, slot);
                    const gs = groupsOf.get(id) ?? [];
                    const isSel = selected.has(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        data-wafer-id={id}
                        onClick={(e) => {
                          if (e.detail !== 0) return;
                          setChipSelected(id, !selected.has(id));
                          lastClicked.current = id;
                        }}
                        className={[
                          'dc2-chip',
                          gs.length ? 'is-assigned' : 'dc2-chip-none',
                          isSel ? 'is-selected' : '',
                        ].join(' ')}
                        title={gs.length ? `${lot.id} #${slot} — ${gs.map((g) => g.name).join(' · ')}` : `${lot.id} #${slot} — 미할당`}
                      >
                        <span className="dc2-chip-slot">#{pad2(slot)}</span>
                        <span className="dc2-chip-tags">
                          {gs.map((g) => (
                            <span key={g.id} className={`dc2-chip-tag dc2-tag-g${g.color}`}>
                              G{(groupIndex.get(g.id) ?? 0) + 1}
                            </span>
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="dc2-tray">
          <div className="dc2-tray-head">
            <Text type="supporting" weight="semibold">선택 {selected.size}매</Text>
            <Text type="supporting" color="secondary">드래그로 네모 선택 · Shift 범위</Text>
          </div>
          <div className="dc2-tray-grid">
            <Button
              size="md" variant="primary" icon={<Plus size={14} />}
              label="새 그룹으로 묶기"
              isDisabled={selected.size === 0}
              onClick={createGroupFromSelection}
            />
            <Selector
              label="기존 그룹에 추가" isLabelHidden size="md" width="100%"
              value={moveTarget}
              onChange={setMoveTarget}
              placeholder="기존 그룹 선택"
              options={groups.map((g, i) => ({ value: g.id, label: `G${i + 1} ${g.name}` }))}
            />
            <Button
              size="md" variant="secondary" label="선택 그룹에 추가"
              isDisabled={selected.size === 0 || !moveTarget}
              onClick={() => assignToGroup(moveTarget, [...selected])}
            />
            <Button
              size="md" variant="ghost" label="모든 그룹에서 해제"
              isDisabled={selected.size === 0}
              onClick={unassignSelected}
            />
          </div>
        </div>
      </div>
    </div>
  );

  const renderCol2 = () => (
    <div className="dc2-panel">
      {panelHead(2, '2번 웨이퍼 그룹핑', (
        <>
          <Text type="supporting" color="secondary">그룹 {groups.length}개</Text>
          {unassigned.length > 0 ? (
            <Badge variant="orange" label={`미할당 ${unassigned.length}매`} />
          ) : (
            <Badge variant="green" label="전 웨이퍼 할당" />
          )}
          {isSliding && (
            <Button
              size="sm" variant="secondary"
              label={focusPair === '12' ? '조건 지정 →' : '← 웨이퍼 배정'}
              onClick={() => setFocusPair(focusPair === '12' ? '23' : '12')}
            />
          )}
          <Button size="sm" variant="secondary" icon={<Plus size={14} />} label="그룹 추가" onClick={addEmptyGroup} />
        </>
      ))}
      <div className="dc2-body">
        <div className="dc2-groups">
          {groups.map((g, i) => {
            const issues = groupIssues(g);
            return (
              <div
                key={g.id}
                role="button"
                tabIndex={0}
                onClick={() => setActiveGroupId(g.id)}
                onKeyDown={(e) => e.key === 'Enter' && setActiveGroupId(g.id)}
                className={`dc2-group dc2-group-g${g.color} ${g.id === activeGroup?.id ? 'is-active' : ''}`}
              >
                <div className="dc2-group-top">
                  <span className={`dc2-group-chip dc2-tag-g${g.color}`}>G{i + 1}</span>
                  <input
                    className="dc2-group-name"
                    value={g.name}
                    onChange={(e) => updateGroup(g.id, { name: e.target.value })}
                    aria-label="그룹 이름"
                  />
                  <span className="dc2-group-count">{g.waferIds.length}매</span>
                  <span className="dc2-variant-tag">{g.variant}안</span>
                  {g.id === activeGroup?.id && <span className="dc2-selected-badge">선택됨</span>}
                  {issues.length === 0 ? (
                    <Badge variant="green" label="완료" />
                  ) : (
                    <Badge variant="orange" label={issues[0]} />
                  )}
                  <button
                    type="button" className="dc2-icon-btn" aria-label="그룹 복제"
                    onClick={(e) => { e.stopPropagation(); duplicateGroup(g); }}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button" className="dc2-icon-btn" aria-label="그룹 삭제"
                    onClick={(e) => { e.stopPropagation(); removeGroup(g.id); }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="dc2-group-ranges">
                  {waferRanges(g).length
                    ? waferRanges(g).map((r) => <span key={r} className="dc2-range-chip">{r}</span>)
                    : <span className="dc2-range-empty">웨이퍼를 선택해 묶어 주세요</span>}
                </div>
                {/* 그룹 정보 구성안 비교 — G1 C안(라벨 그리드) / G2 D안(요약 칩 접기) */}
                {(() => {
                  const stepControl = (
                    <Selector
                      label="측정 스텝" isLabelHidden size="sm" width="100%"
                      value={g.step}
                      placeholder="측정 스텝"
                      onChange={(step) => updateGroup(g.id, { step, pgm: '' })}
                      options={stepOptions}
                    />
                  );
                  const tempControl = (
                    <label className="dc2-temp-input dc2-temp-flat">
                      <input
                        type="text" inputMode="numeric" aria-label="온도(℃)"
                        value={g.temp}
                        placeholder="25"
                        onChange={(e) => {
                          const v = e.target.value;
                          if (/^-?\d*$/.test(v)) updateGroup(g.id, { temp: v });
                        }}
                      />
                      <span>°C</span>
                    </label>
                  );
                  const bakeControl = (
                    <button
                      type="button" role="switch" aria-checked={g.bake}
                      aria-label="Bake 여부"
                      className={`dc2-flat-switch ${g.bake ? 'is-on' : ''}`}
                      onClick={() => updateGroup(g.id, { bake: !g.bake })}
                    >
                      <span className="dc2-spc-track"><span className="dc2-spc-thumb" /></span>
                      {g.bake ? 'ON' : 'OFF'}
                    </button>
                  );
                  const probeControl = (
                    <Selector
                      label="probe card" isLabelHidden size="sm" width="100%"
                      value={g.probe}
                      placeholder="probe card"
                      onChange={(probe) => updateGroup(g.id, { probe })}
                      options={PROBE_OPTIONS.map((v) => ({ value: v, label: v }))}
                    />
                  );
                  const requestStepControl = (
                    <Selector
                      label="요청STEP" isLabelHidden size="sm" width="100%"
                      value={g.requestStep}
                      placeholder="요청STEP"
                      onChange={(requestStep) => updateGroup(g.id, { requestStep })}
                      options={REQUEST_STEPS.map((v) => ({ value: v, label: v }))}
                    />
                  );
                  const spcHoldControl = (
                    <button
                      type="button" role="switch" aria-checked={g.spcHold}
                      aria-label="SPC HOLD 여부"
                      className={`dc2-flat-switch dc2-flat-switch-spc ${g.spcHold ? 'is-on' : ''}`}
                      onClick={() => updateGroup(g.id, { spcHold: !g.spcHold })}
                    >
                      <span className="dc2-spc-track"><span className="dc2-spc-thumb" /></span>
                      {g.spcHold ? 'ON' : 'OFF'}
                    </button>
                  );
                  const field = (label: string, control: React.ReactNode) => (
                    <div className="dc2-field">
                      <span className="dc2-field-label">{label}</span>
                      {control}
                    </div>
                  );
                  /* C안 본체 — D안 펼침에서도 같은 라벨 그리드로 편집한다 */
                  const fieldGrid = (
                    <div className="dc2-field-grid">
                      {field('측정스텝', stepControl)}
                      {field('온도', tempControl)}
                      {field('Bake', bakeControl)}
                      {field('probe card', probeControl)}
                      {field('요청STEP', requestStepControl)}
                      {field('SPC HOLD', spcHoldControl)}
                    </div>
                  );
                  if (g.variant === 'C') return fieldGrid;
                  const expanded = expandedGroups.has(g.id);
                  const toggleExpanded = () =>
                    setExpandedGroups((prev) => {
                      const next = new Set(prev);
                      if (next.has(g.id)) next.delete(g.id);
                      else next.add(g.id);
                      return next;
                    });
                  return (
                    <div className="dc2-summary-wrap">
                      <button
                        type="button" className="dc2-summary-strip"
                        aria-expanded={expanded}
                        aria-label={expanded ? '그룹 정보 접기' : '그룹 정보 펼치기'}
                        onClick={toggleExpanded}
                      >
                        <span className="dc2-summary-chip">{g.step || '스텝 미지정'}</span>
                        <span className="dc2-summary-chip">
                          {g.temp === '' ? '온도 미입력' : `${g.temp}°C`}{g.bake ? ' · Bake' : ''}
                        </span>
                        <span className="dc2-summary-chip">{g.probe || 'probe card 미지정'}</span>
                        <span className="dc2-summary-chip">요청 {g.requestStep || '미지정'}</span>
                        <span className={`dc2-summary-chip ${g.spcHold ? 'is-hold' : ''}`}>
                          SPC {g.spcHold ? 'HOLD' : 'OFF'}
                        </span>
                        <span className="dc2-summary-toggle">
                          {expanded ? '접기' : '편집'}
                          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </span>
                      </button>
                      {expanded && fieldGrid}
                    </div>
                  );
                })()}
              </div>
            );
          })}
          {groups.length === 0 && (
            <Text type="supporting" color="secondary">
              그룹이 없습니다. 웨이퍼를 선택해 새 그룹으로 묶어 주세요.
            </Text>
          )}
        </div>

        {/* 배정 현황 — 컬럼 하단에 고정돼 세 컬럼 하단선이 같은 y에서 끝난다 */}
        <div className="dc2-status">
          <div className="dc2-status-head">
            <Text type="supporting" weight="semibold">배정 현황</Text>
            <Text type="supporting" color="secondary">
              할당 {assignedCount}/{allWaferIds.length}매
              {overlapCount > 0 && ` · 중복 소속 ${overlapCount}매`}
            </Text>
          </div>
          {groups.map((g, i) => (
            <div key={g.id} className="dc2-status-row">
              <span className={`dc2-dot dc2-dot-g${g.color}`} />
              <span className="dc2-status-name">G{i + 1} {g.name}</span>
              <span className="dc2-status-bar">
                <span
                  className={`dc2-status-fill dc2-fill-g${g.color}`}
                  style={{ width: `${allWaferIds.length ? (g.waferIds.length / allWaferIds.length) * 100 : 0}%` }}
                />
              </span>
              <span className="dc2-status-count">{g.waferIds.length}매</span>
            </div>
          ))}
          <div className="dc2-status-row">
            <span className="dc2-dot dc2-dot-none" />
            <span className="dc2-status-name">미할당</span>
            <span className="dc2-status-bar">
              <span
                className="dc2-status-fill dc2-fill-none"
                style={{ width: `${allWaferIds.length ? (unassigned.length / allWaferIds.length) * 100 : 0}%` }}
              />
            </span>
            <span className="dc2-status-count">{unassigned.length}매</span>
          </div>
        </div>
      </div>
    </div>
  );

  const renderCol3 = () => (
    <div className="dc2-panel">
      {panelHead(3, '3번 그룹 측정 조건', (
        <>
          <Text type="supporting" color="secondary">
            조건 완료 {readyGroups.length}/{groups.length} 그룹
          </Text>
          {activeGroup && (
            <HStack gap={2} vAlign="center">
              <span className={`dc2-dot dc2-dot-g${activeGroup.color}`} />
              <Text type="supporting">
                G{(groupIndex.get(activeGroup.id) ?? 0) + 1} {activeGroup.name} · {activeGroup.waferIds.length}매
              </Text>
            </HStack>
          )}
        </>
      ))}
      {activeGroup ? (
        <div className="dc2-inspector">
          {/* 상단 — map / 측정포인트 */}
          <div className="dc2-sub dc2-sub-map">
            <div className="dc2-sub-head">
              <Text type="supporting" weight="semibold">Map · 측정포인트</Text>
              <Text type="supporting" color="secondary">
                {activePreset
                  ? `${activePreset.label} · ${activePreset.coords.length}pt`
                  : '미선택'}
              </Text>
            </div>
            <div className="dc2-map-file">
              <Selector
                label="Map 파일" isLabelHidden size="md" width="100%"
                value={activeGroup.mapFile}
                placeholder="Map 파일 선택"
                onChange={(mapFile) =>
                  updateGroup(activeGroup.id, {
                    mapFile,
                    // 파일을 바꾸면 그 파일의 첫 프리셋을 자동 선택한다
                    mapPreset: mapFileOf(mapFile).presets[0]?.id ?? '',
                  })
                }
                options={MAP_FILES.map((f) => ({ value: f.name, label: f.name }))}
              />
            </div>
            <div className="dc2-map-body">
              <div className="dc2-map-presets">
                {activeMapFile.presets.map((preset) => {
                  const on = activeGroup.mapPreset === preset.id;
                  return (
                    <button
                      key={preset.id} type="button"
                      className={`dc2-map-preset ${on ? 'is-on' : ''}`}
                      onClick={() => updateGroup(activeGroup.id, { mapPreset: preset.id })}
                    >
                      {on && <Check size={12} />}
                      <span className="dc2-map-preset-name">{preset.label} · {preset.coords.length}pt</span>
                    </button>
                  );
                })}
              </div>
              <div className="dc2-map-view">
                <WaferMapSvg preset={activePreset} color={activeGroup.color} />
              </div>
            </div>
          </div>

          {/* 하단 — pgm 관련 */}
          <div className="dc2-sub dc2-sub-pgm">
            <div className="dc2-sub-head">
              <Text type="supporting" weight="semibold">PGM · 측정 Plan</Text>
              <Text type="supporting" color="secondary">
                {activeGroup.step || '스텝 미지정'} · {tempLabel(activeGroup)}
              </Text>
            </div>
            <div className="dc2-pgm-grid">
              <div className="dc2-pgm-wide">
                <Selector
                  label="PGM ID" size="md" width="100%"
                  value={activeGroup.pgm}
                  placeholder="PGM ID 선택"
                  onChange={(pgm) => updateGroup(activeGroup.id, { pgm })}
                  options={PGM_OPTIONS.map((v) => ({ value: v, label: v }))}
                />
              </div>
            </div>
            {/* pgm id 아래 — 선택된 test 조건 목록만 compact하게, 추가/편집은 모달 */}
            <div className="dc2-cond-head">
              <Text type="supporting" weight="semibold">
                Test 조건 {activeGroup.testConds.length}건
              </Text>
              <Button
                size="sm" variant="secondary" icon={<Plus size={14} />}
                label="조건 추가" onClick={openCondModal}
              />
            </div>
            <div className="dc2-cond-list">
              {activeGroup.testConds.length === 0 && (
                <span className="dc2-cond-empty">
                  선택된 test 조건이 없습니다. 조건 추가를 눌러 주세요.
                </span>
              )}
              {activeGroup.testConds.map((sel) => {
                const item = testCondOf(sel.id);
                if (!item) return null;
                const modified = modifiedParamCount(sel);
                const open = condAccordionId === sel.id;
                return (
                  <div key={sel.id} className={`dc2-cond-row ${open ? 'is-open' : ''}`}>
                    <div
                      className="dc2-cond-row-head" role="button" tabIndex={0}
                      onClick={() => setCondAccordionId(open ? '' : sel.id)}
                      onKeyDown={(e) => e.key === 'Enter' && setCondAccordionId(open ? '' : sel.id)}
                    >
                      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span className="dc2-cond-row-name">
                        {item.module} · {item.dut} · <strong>{item.category}</strong>
                      </span>
                      {modified > 0 && (
                        <span className="dc2-cond-modified">파라미터 {modified}개 수정</span>
                      )}
                      <button
                        type="button" className="dc2-icon-btn" aria-label={`${sel.id} 제거`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setGroupTestConds(
                            activeGroup.id,
                            activeGroup.testConds.filter((c) => c.id !== sel.id),
                          );
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {open && renderParamInputs(item, sel.params, (key, value) =>
                      setGroupParam(activeGroup.id, sel.id, key, value))}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="dc2-col3-foot">
            {groupIssues(activeGroup).length > 0 && (
              <div className="dc2-issues">
                <AlertTriangle size={14} />
                <span>{groupIssues(activeGroup).join(' · ')}</span>
              </div>
            )}
            <div className="dc2-group-wafers">
              <Text type="supporting" weight="semibold">이 그룹 웨이퍼</Text>
              <Text type="supporting" color="secondary">
                {lotBreakdown(activeGroup) || '없음'}
              </Text>
              <div className="dc2-mini-chips">
                {activeGroup.waferIds.map((id) => {
                  const { lotId, slot } = parseWid(id);
                  return (
                    <span key={id} className={`dc2-mini dc2-chip-g${activeGroup.color}`} title={lotId}>
                      {lotId.slice(-2)}#{slot}
                      <button
                        type="button" aria-label={`${id} 그룹에서 해제`}
                        onClick={() =>
                          updateGroup(activeGroup.id, {
                            waferIds: activeGroup.waferIds.filter((w) => w !== id),
                          })
                        }
                      >
                        <X size={10} />
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="dc2-body">
          <Text type="supporting" color="secondary">그룹을 먼저 만들어 주세요.</Text>
        </div>
      )}
    </div>
  );


  /* test 조건 모달 트리 — 체크는 선택, 행 클릭은 오른쪽 파라미터 포커스 */
  const renderCondNode = (node: CondTreeNode, depth: number): React.ReactNode => {
    const checkedCount = node.itemIds.filter((id) => draftIds.has(id)).length;
    const allChecked = checkedCount === node.itemIds.length && node.itemIds.length > 0;
    const searching = condSearch.trim().length > 0;
    /* 기본 전부 펼침 — condExpanded는 접은 노드 집합 */
    const expanded = searching || !condExpanded.has(node.key);
    const isLeaf = Boolean(node.itemId);
    return (
      <div key={node.key} className="dc2-cond-node">
        <div
          className={`dc2-cond-tree-row ${isLeaf && condFocusId === node.itemId ? 'is-focus' : ''}`}
          style={{ paddingLeft: 8 + depth * 20 }}
          onClick={() => { if (node.itemId) setCondFocusId(node.itemId); }}
        >
          {node.children.length > 0 ? (
            <button
              type="button" className="dc2-cond-toggle" aria-label={`${node.label} 펼치기/접기`}
              onClick={(e) => {
                e.stopPropagation();
                setCondExpanded((prev) => {
                  const copy = new Set(prev);
                  if (copy.has(node.key)) copy.delete(node.key); else copy.add(node.key);
                  return copy;
                });
              }}
            >
              {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="dc2-cond-toggle-spacer" />
          )}
          <input
            type="checkbox"
            className="dc2-cond-check"
            aria-label={`${node.label} 선택`}
            checked={allChecked}
            ref={(el) => { if (el) el.indeterminate = checkedCount > 0 && !allChecked; }}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => toggleDraftItems(node.itemIds, e.target.checked)}
          />
          <span className={`dc2-cond-tree-label ${isLeaf ? '' : 'is-branch'}`}>{node.label}</span>
          {node.sub && <span className="dc2-cond-tree-sub">{node.sub}</span>}
          {!isLeaf && (
            <span className="dc2-cond-tree-count">{checkedCount}/{node.itemIds.length}</span>
          )}
          {isLeaf && node.itemId && draftIds.has(node.itemId) && (() => {
            const sel = condDraft.find((c) => c.id === node.itemId);
            const modified = sel ? modifiedParamCount(sel) : 0;
            return modified > 0
              ? <span className="dc2-cond-modified">파라미터 {modified}개 수정</span>
              : null;
          })()}
        </div>
        {expanded && node.children.map((child) => renderCondNode(child, depth + 1))}
      </div>
    );
  };

  const condFocusItem = testCondOf(condFocusId);
  const condFocusSel = condDraft.find((sel) => sel.id === condFocusId);

  return (
    <div className="dc2-root">
      {marquee && (
        <div
          className="dc2-marquee"
          style={{
            left: Math.min(marquee.x1, marquee.x2),
            top: Math.min(marquee.y1, marquee.y2),
            width: Math.abs(marquee.x2 - marquee.x1),
            height: Math.abs(marquee.y2 - marquee.y1),
          }}
        />
      )}
      {/* 상단 단계 현황판 */}
      <Card padding={0} variant="default" className="dc2-card dc2-stepboard">
        <ol className="dc2-stepboard-list">
          {boardSteps.map((step, i) => {
            const state = step.done ? 'is-done' : i === currentStep ? 'is-current' : 'is-waiting';
            return (
              <li key={step.label} className={`dc2-stepboard-item ${state}`}>
                <span className="dc2-stepboard-num">
                  {step.done ? <Check size={14} /> : i + 1}
                </span>
                <span className="dc2-stepboard-text">
                  <span className="dc2-stepboard-title">
                    {i + 1}. {step.label}
                    {step.done
                      ? <Badge variant="green" label="완료" />
                      : i === currentStep
                        ? <span className="dc2-stepboard-badge is-current">진행 중</span>
                        : <span className="dc2-stepboard-badge">대기</span>}
                  </span>
                  <span className="dc2-stepboard-detail">{step.detail}</span>
                </span>
                {i < boardSteps.length - 1 && (
                  <ChevronRight size={18} className="dc2-stepboard-arrow" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ol>
      </Card>

      {/* 컬럼 비율 전환 바 */}
      <div className="dc2-ratio-bar">
        <span className="dc2-ratio-label">컬럼 비율</span>
        {RATIO_MODES.map((mode) => {
          const parts = isSliding && mode.id === ratioMode && focusPair === '23'
            ? [mode.parts[2], mode.parts[1], mode.parts[0]]
            : mode.parts;
          return (
            <button
              key={mode.id} type="button"
              className={`dc2-ratio-btn ${ratioMode === mode.id ? 'is-on' : ''}`}
              onClick={() => setRatioMode(mode.id)}
            >
              <span className="dc2-ratio-mini" aria-hidden="true">
                {parts.map((p, i) => (
                  <span key={i} style={{ flexGrow: p }} className={i === 1 ? 'is-mid' : ''} />
                ))}
              </span>
              {mode.label}
            </button>
          );
        })}
        <span className="dc2-flow-spacer" />
        <span className="dc2-ratio-state">
          {isSliding
            ? focusPair === '12' ? '1+2 열림 · 3번 요약 레일' : '2+3 열림 · 1번 요약 레일'
            : '세 컬럼 모두 열림'}
        </span>
        <Badge variant="neutral" label="샘플 데이터" />
      </div>

      {/* 세로로 긴 컬럼 3개 가로 배치 */}
      <div className="dc2-stack">
        <Card padding={0} variant="default" className="dc2-card dc2-section"
          style={{ flexGrow: flexParts[0] }}>
          {collapsedCol === 1 ? renderRail1() : renderCol1()}
        </Card>
        <Card padding={0} variant="default" className="dc2-card dc2-section"
          style={{ flexGrow: flexParts[1] }}>
          {renderCol2()}
        </Card>
        <Card padding={0} variant="default" className="dc2-card dc2-section"
          style={{ flexGrow: flexParts[2] }}>
          {collapsedCol === 3 ? renderRail3() : renderCol3()}
        </Card>
      </div>

      {/* 하단 도크 — 좌우 끝선이 본문과 일치 */}
      <div className="dc2-dock">
        <Layers size={16} className="dc2-dock-icon" />
        <span className="dc2-dock-summary">
          {queriedLine} · Lot {lots.length}개 · 웨이퍼 {allWaferIds.length}매 중 할당 {assignedCount}매
          {overlapCount > 0 && <> (그룹 합계 {groupWaferTotal}매 · 중복 소속 {overlapCount}매)</>}
          {unassigned.length > 0 && <strong className="dc2-warn"> · 미할당 {unassigned.length}매</strong>}
          {' '}· 그룹 {groups.length}개 ({readyGroups.length}개 완료)
        </span>
        <span className="dc2-flow-spacer" />
        {message && <span className="dc2-message">{message}</span>}
        <Button
          size="md" variant="secondary" label="임시저장"
          onClick={() => setMessage('임시저장했습니다. (샘플 화면이라 실제로 저장되지는 않습니다)')}
        />
        <span className="dc2-submit-btn">
          <Button
            size="lg" variant="primary" label="측정의뢰 제출"
            isDisabled={!canSubmit}
            onClick={() => setSubmitOpen(true)}
          />
        </span>
      </div>


      {/* test 조건 추가/편집 모달 — 왼쪽 목록(60%) + 오른쪽 파라미터(40%) */}
      <Dialog isOpen={condModalOpen} onOpenChange={setCondModalOpen} width={1200} purpose="info">
        <Layout
          defaultHasDividers
          header={
            <DialogHeader
              title={activeGroup
                ? `Test 조건 선택 — G${(groupIndex.get(activeGroup.id) ?? 0) + 1} ${activeGroup.name}`
                : 'Test 조건 선택'}
              onOpenChange={setCondModalOpen}
            />
          }
          content={
            <LayoutContent>
              <div className="dc2-cond-modal">
                <div className="dc2-cond-modal-left">
                  <div className="dc2-cond-modal-tools">
                    <div className="dc2-cond-search">
                      <TextInput
                        label="검색" isLabelHidden size="md" width="100%"
                        value={condSearch} onChange={setCondSearch}
                        placeholder="모듈 · DUT · Category 검색"
                      />
                    </div>
                  </div>
                  <div className="dc2-cond-tree">
                    {condTree.length === 0 && (
                      <span className="dc2-cond-empty">검색 결과가 없습니다.</span>
                    )}
                    {condTree.map((node) => renderCondNode(node, 0))}
                  </div>
                </div>
                <div className="dc2-cond-modal-right">
                  {condFocusItem ? (
                    <>
                      <div className="dc2-cond-focus-head">
                        <span className="dc2-cond-focus-path">
                          {condFocusItem.module} · {condFocusItem.dut}
                        </span>
                        <strong>{condFocusItem.category}</strong>
                        {condFocusSel ? (
                          <Badge variant="green" label="선택됨" />
                        ) : (
                          <Badge variant="neutral" label="미선택" />
                        )}
                      </div>
                      {condFocusSel ? (
                        renderParamInputs(condFocusItem, condFocusSel.params, (key, value) =>
                          setDraftParam(condFocusItem.id, key, value))
                      ) : (
                        <div className="dc2-cond-focus-empty">
                          <span>아직 선택되지 않은 조건입니다. 선택하면 파라미터를 수정할 수 있습니다.</span>
                          <Button
                            size="sm" variant="secondary" icon={<Plus size={14} />}
                            label="이 조건 선택"
                            onClick={() => toggleDraftItems([condFocusItem.id], true)}
                          />
                          {renderParamInputs(condFocusItem, defaultParams(condFocusItem), () => {})}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="dc2-cond-empty">왼쪽에서 항목을 눌러 주세요.</span>
                  )}
                </div>
              </div>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="between" vAlign="center">
                <Text type="supporting">
                  선택 {condDraft.length}건
                  {condDraft.some((sel) => modifiedParamCount(sel) > 0) &&
                    ` · 파라미터 수정 ${condDraft.filter((sel) => modifiedParamCount(sel) > 0).length}건`}
                </Text>
                <HStack gap={2}>
                  <Button size="sm" variant="secondary" label="취소" onClick={() => setCondModalOpen(false)} />
                  <Button
                    size="sm" variant="primary" label="적용"
                    onClick={() => {
                      if (activeGroup) setGroupTestConds(activeGroup.id, condDraft);
                      setCondModalOpen(false);
                    }}
                  />
                </HStack>
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>

      <Dialog isOpen={submitOpen} onOpenChange={setSubmitOpen} width={720} purpose="info">
        <Layout
          defaultHasDividers
          header={<DialogHeader title="측정의뢰 제출 확인" onOpenChange={setSubmitOpen} />}
          content={
            <LayoutContent>
              <VStack gap={2}>
                <Text type="supporting">
                  DC공정 측정의뢰 · {queriedLine}
                </Text>
                <Text type="supporting">
                  {queriedLine} · Lot {lots.length}개 · 웨이퍼 {allWaferIds.length}매(그룹 합계 {groupWaferTotal}매{overlapCount > 0 ? `, 중복 소속 ${overlapCount}매 포함` : ''}) · 그룹 {groups.length}개로 제출합니다.
                </Text>
                {groups.map((g, i) => (
                  <div key={g.id} className="dc2-submit-row">
                    <span className={`dc2-dot dc2-dot-g${g.color}`} />
                    <strong>G{i + 1} {g.name}</strong>
                    <span>{g.waferIds.length}매</span>
                    <span className="dc2-submit-cond">
                      {g.step} · 요청STEP {g.requestStep || '미지정'} · SPC HOLD {g.spcHold ? 'ON' : 'OFF'} · {tempLabel(g)} · {g.probe} · {g.mapFile} · {g.mapPreset} ({mapPresetOf(g.mapFile, g.mapPreset)?.coords.length ?? 0}pt) · {g.pgm}
                    </span>
                    <span className="dc2-submit-cond dc2-submit-conds">
                      test 조건 {g.testConds.length}건
                      {g.testConds.length > 0 &&
                        `: ${g.testConds.map((sel) => sel.id + (modifiedParamCount(sel) > 0 ? ` (파라미터 ${modifiedParamCount(sel)}개 수정)` : '')).join(', ')}`}
                    </span>
                  </div>
                ))}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="end">
                <Button size="sm" variant="secondary" label="취소" onClick={() => setSubmitOpen(false)} />
                <Button
                  size="sm" variant="primary" label="제출"
                  onClick={() => {
                    setSubmitOpen(false);
                    setMessage('측정의뢰가 접수됐습니다. (샘플 화면)');
                  }}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </div>
  );
}
