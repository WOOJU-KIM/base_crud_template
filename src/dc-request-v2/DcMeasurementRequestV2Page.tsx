import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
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
  Copy,
  Layers,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import './dcRequestV2.css';

/**
 * DC공정 측정의뢰 (메뉴 12) — 미리보기 Space 12번과 같은 구조·토큰.
 * 상단 기본정보 → 컬럼 비율 바 → 세로로 긴 컬럼 3개 가로 배치 → 하단 도크.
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
  /** 측정포인트 map 프리셋 id (std-1 등). ''이면 미지정 */
  mapPreset: string;
  /** 온도(℃) 정수 문자열 — 음수 가능, 예: '-40' */
  temp: string;
  /** Bake 여부 */
  bake: boolean;
  voltage: string;
  repeat: string;
  probe: string;
  priority: string;
  measureItems: string;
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

const mapPresetOf = (id: string) => MAP_PRESETS.find((m) => m.id === id);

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

/** 미리보기와 같은 샘플 — Lot 2개 · 그룹 3개, G2 활성·측정포인트 미지정 */
const initialGroups = (): Group[] => [
  {
    id: 'g1', name: '센터 대표', color: 0,
    waferIds: [1, 2, 3, 4, 5].map((s) => wid('N2P-2612-01', s)),
    step: 'M1_PCM_DC', pgm: 'PGM_N2P_PCM_V12', mapPreset: 'std-2',
    temp: '25', bake: false, voltage: 'VDD 0.75V', repeat: '1회',
    probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
    measureItems: 'VT · IDD / Ioff · Ig 누설',
  },
  {
    id: 'g2', name: '엣지 비교', color: 1,
    waferIds: [6, 7, 8, 9, 10].map((s) => wid('N2P-2612-01', s)),
    step: 'M1_PCM_DC', pgm: 'PGM_N2P_PCM_V12', mapPreset: '',
    temp: '85', bake: true, voltage: 'VDD 0.75V', repeat: '1회',
    probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
    measureItems: 'VT · IDD / Ioff · Ig 누설',
  },
  {
    id: 'g3', name: '중복 확인', color: 2,
    // #03–#05는 G1에도 속한다 (다중 소속 예시)
    waferIds: [
      ...[3, 4, 5].map((s) => wid('N2P-2612-01', s)),
      ...[11, 12, 13].map((s) => wid('N2P-2612-02', s)),
    ],
    step: 'M4_BEOL_DC', pgm: 'PGM_N2P_BEOL_V07', mapPreset: 'edge-1',
    temp: '25', bake: false, voltage: 'VDD 0.85V', repeat: '2회',
    probe: 'PC-N2P-A01', priority: '긴급 Hot (8h 이내)',
    measureItems: 'Cres 접촉저항 / VBD · BV',
  },
];

const blankGroup = (index: number, waferIds: string[]): Group => ({
  id: uid(),
  name: `그룹 ${index + 1}`,
  color: index % GROUP_COLORS.length,
  waferIds,
  step: '', pgm: '', mapPreset: '',
  temp: '25', bake: false, voltage: 'VDD 0.75V', repeat: '1회',
  probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
  measureItems: 'VT · IDD / Ioff · Ig 누설',
});

export function DcMeasurementRequestV2Page() {
  /* 기본정보 */
  const [reqTitle, setReqTitle] = useState('N2P PCM DC 측정 의뢰');
  const [reqPurpose, setReqPurpose] = useState('엔지니어링 소자평가');
  const [reqPriority, setReqPriority] = useState('일반 (24h 이내)');
  const [lotAction, setLotAction] = useState('자동 Track-Out (후속 진행)');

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
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveTarget, setMoveTarget] = useState<string>('');
  const [copyTarget, setCopyTarget] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [submitOpen, setSubmitOpen] = useState(false);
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
    if (!/^-?\d+$/.test(g.temp)) issues.push('온도 미입력');
    if (!g.mapPreset) issues.push('측정포인트 미지정');
    if (!g.pgm) issues.push('PGM ID 미지정');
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

  const copyConditions = () => {
    if (!activeGroup || !copyTarget) return;
    const { step, pgm, mapPreset, temp, bake, voltage, repeat, probe, priority, measureItems } = activeGroup;
    updateGroup(copyTarget, { step, pgm, mapPreset, temp, bake, voltage, repeat, probe, priority, measureItems });
    const target = groups.find((g) => g.id === copyTarget);
    setMessage(`'${activeGroup.name}' 조건을 '${target?.name}' 그룹에 복사했습니다.`);
  };

  const lotBreakdown = (g: Group) => {
    const counts = new Map<string, number>();
    g.waferIds.forEach((id) => counts.set(parseWid(id).lotId, (counts.get(parseWid(id).lotId) ?? 0) + 1));
    return [...counts.entries()].map(([lot, n]) => `${lot} ${n}매`).join(' · ');
  };

  const stepOptions = MEASURE_STEPS.map((s) => ({ value: s, label: s }));
  const tempLabel = (g: Group) => `${g.temp || '—'}°C${g.bake ? ' · Bake' : ''}`;
  const activePreset = activeGroup ? mapPresetOf(activeGroup.mapPreset) : undefined;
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
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateGroup(g.id, { name: e.target.value })}
                    aria-label="그룹 이름"
                  />
                  <span className="dc2-group-count">{g.waferIds.length}매</span>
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
                {/* 측정 스텝·온도는 그룹 카드에서 바로 지정한다 (우측 작은 맵 없음) */}
                <div
                  className="dc2-group-selects"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <Selector
                    label="측정 스텝" isLabelHidden size="sm" width="100%"
                    value={g.step}
                    placeholder="측정 스텝"
                    onChange={(step) => updateGroup(g.id, { step, pgm: '' })}
                    options={stepOptions}
                  />
                  {/* 온도+Bake는 한 세트 — 줄바꿈 없이 항상 붙어 있다 */}
                  <span className="dc2-temp-bake">
                  <label className="dc2-temp-input">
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
                  <CheckboxInput
                    label="Bake" size="sm"
                    value={g.bake}
                    onChange={(bake) => updateGroup(g.id, { bake })}
                  />
                  </span>
                  <Selector
                    label="probe card" isLabelHidden size="sm" width="100%"
                    value={g.probe}
                    placeholder="probe card"
                    onChange={(probe) => updateGroup(g.id, { probe })}
                    options={PROBE_OPTIONS.map((v) => ({ value: v, label: v }))}
                  />
                </div>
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
            <div className="dc2-map-body">
              <div className="dc2-map-presets">
                {MAP_PRESETS.map((preset) => {
                  const on = activeGroup.mapPreset === preset.id;
                  return (
                    <button
                      key={preset.id} type="button"
                      className={`dc2-map-preset ${on ? 'is-on' : ''}`}
                      onClick={() => updateGroup(activeGroup.id, { mapPreset: preset.id })}
                      title={preset.desc}
                    >
                      <span className="dc2-map-preset-name">
                        {on && <Check size={12} />}
                        {preset.label}
                      </span>
                      <span className="dc2-map-preset-count">{preset.coords.length}pt</span>
                    </button>
                  );
                })}
              </div>
              <div className="dc2-map-view">
                <WaferMapSvg preset={activePreset} color={activeGroup.color} />
                <Text type="supporting" color="secondary">
                  {activePreset ? activePreset.desc : '프리셋을 선택해 주세요'}
                </Text>
              </div>
            </div>
            <div className="dc2-coord-list">
              {activePreset
                ? activePreset.coords.map(([x, y], i) => (
                    <span key={i} className="dc2-coord-chip">{i + 1}({x},{y})</span>
                  ))
                : <span className="dc2-coord-empty">프리셋을 선택하면 좌표가 wafer map에 찍힙니다.</span>}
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
              <div className="dc2-pgm-wide">
                <Selector
                  label="측정 항목" size="md" width="100%"
                  value={activeGroup.measureItems}
                  onChange={(measureItems) => updateGroup(activeGroup.id, { measureItems })}
                  options={[
                    'VT · IDD / Ioff · Ig 누설',
                    'Cres 접촉저항 / VBD · BV',
                    'IDDQ · Standby / Full DC',
                  ].map((v) => ({ value: v, label: v }))}
                />
              </div>
              <Selector
                label="바이어스" size="md" width="100%"
                value={activeGroup.voltage}
                onChange={(voltage) => updateGroup(activeGroup.id, { voltage })}
                options={['VDD 0.65V', 'VDD 0.75V', 'VDD 0.85V', 'VDD ±10% 스윕'].map((v) => ({ value: v, label: v }))}
              />
              <Selector
                label="Retest" size="md" width="100%"
                value={activeGroup.repeat}
                onChange={(repeat) => updateGroup(activeGroup.id, { repeat })}
                options={['1회', '2회', '3회'].map((v) => ({ value: v, label: v }))}
              />
            </div>
          </div>

          <div className="dc2-col3-foot">
            {groupIssues(activeGroup).length > 0 && (
              <div className="dc2-issues">
                <AlertTriangle size={14} />
                <span>{groupIssues(activeGroup).join(' · ')}</span>
              </div>
            )}
            <div className="dc2-copy">
              <Selector
                label="이 조건을 복사할 그룹" isLabelHidden size="md" width={200}
                value={copyTarget}
                onChange={setCopyTarget}
                placeholder="조건 복사할 그룹"
                options={groups.filter((g) => g.id !== activeGroup.id).map((g) => ({ value: g.id, label: g.name }))}
              />
              <Button
                size="md" variant="secondary" icon={<Copy size={14} />}
                label="조건 복사"
                isDisabled={!copyTarget || !activeGroup.step}
                onClick={copyConditions}
              />
              <Selector
                label="우선순위" isLabelHidden size="md" width={180}
                value={activeGroup.priority}
                onChange={(priority) => updateGroup(activeGroup.id, { priority })}
                options={['일반 (24h 이내)', '긴급 Hot (8h 이내)', 'Super Hot (즉시 투입)'].map((v) => ({ value: v, label: v }))}
              />
            </div>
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
      {/* 상단 기본정보 */}
      <Card padding={0} variant="default" className="dc2-card dc2-basic">
        <div className="dc2-basic-grid">
          <TextInput
            label="의뢰 제목" size="md" width="100%"
            value={reqTitle} onChange={setReqTitle}
          />
          <Selector
            label="의뢰 목적" size="md" width="100%"
            value={reqPurpose} onChange={setReqPurpose}
            options={['엔지니어링 소자평가', '양산 모니터링', '불량 분석', 'Qual · 신뢰성'].map((v) => ({ value: v, label: v }))}
          />
          <Selector
            label="우선순위" size="md" width={190}
            value={reqPriority} onChange={setReqPriority}
            options={['일반 (24h 이내)', '긴급 Hot (8h 이내)', 'Super Hot (즉시 투입)'].map((v) => ({ value: v, label: v }))}
          />
          <Selector
            label="측정 후 Lot 조치" size="md" width="100%"
            value={lotAction} onChange={setLotAction}
            options={['자동 Track-Out (후속 진행)', 'Hold 후 담당자 확인', 'Scrap 검토'].map((v) => ({ value: v, label: v }))}
          />
        </div>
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

      <Dialog isOpen={submitOpen} onOpenChange={setSubmitOpen} width={720} purpose="info">
        <Layout
          defaultHasDividers
          header={<DialogHeader title="측정의뢰 제출 확인" onOpenChange={setSubmitOpen} />}
          content={
            <LayoutContent>
              <VStack gap={2}>
                <Text type="supporting">
                  {reqTitle} · {reqPurpose} · {reqPriority} · 측정 후 {lotAction}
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
                      {g.step} · {tempLabel(g)} · {g.probe} · map {g.mapPreset} ({mapPresetOf(g.mapPreset)?.coords.length ?? 0}pt) · {g.pgm} · {g.voltage} · {g.repeat}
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
