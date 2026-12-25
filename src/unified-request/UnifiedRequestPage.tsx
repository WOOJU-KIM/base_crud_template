import { useMemo, useRef, useState } from 'react';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  Table,
  pixel,
  useTableStickyColumns,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import './unifiedRequest.css';

/**
 * 통합 의뢰 (메뉴 11) — DC 공정 측정 + 평가·분석 의뢰를 한 화면으로 합친 작성 화면.
 * 미리보기 Space에서 WOODY가 확정한 명세를 실제 앱으로 이식한 것이다.
 * - 탭 없음(현황·결재/기준정보 없음), 의뢰 작성만. 결재는 추후 통합 예정이라 별도 흐름 없음.
 * - 상단 유형 카드·제목 줄 없음. 조건 카드 헤더의 작은 토글로 유형 전환, 반대 유형 초안 보존.
 * - 조건은 처음부터 펼쳐진 하나의 그리드. 페이지 스크롤 없이 스프레드시트 내부만 스크롤.
 * - 맨 우측 sticky '유효성 체크' 컬럼이 셀 입력마다 자동 검증한다.
 * 디자인은 WOODY가 준 SEMI-FLOW Request & MDM Suite HTML의 디자인 언어
 * (slate 캔버스, 흰 rounded-xl 카드, 섹션 헤더 스트립+번호 배지, 3열 조건,
 * 메타 바, 스프레드시트 툴바/요약 바, 제출 도크)를 Astryx 컴포넌트/토큰으로 재현했다.
 * 데이터는 샘플(시뮬레이션)이다.
 */

type ReqType = 'dc' | 'eval';
type Row = Record<string, string> & { id: string };

let seq = 100;
const uid = () => `r${++seq}`;

const DC_CONDITIONS: { key: string; label: string; options: string[] }[] = [
  { key: 'purpose', label: '의뢰 목적', options: ['엔지니어링 소자평가', '불량·수율 원인분석 (FA)', '양산 PCM 정기모니터링', '스펙아웃 재측정 검증'] },
  { key: 'fab', label: 'Fab / 라인', options: ['FAB2 · 2nm GAA 개발라인', 'FAB1 · 3nm FinFET 라인', 'D-Line · TEG 전용평가동'] },
  { key: 'area', label: '공정 영역', options: ['FEOL · 트랜지스터 (Tr)', 'MOL · 컨택·게이트 저항', 'BEOL · 배선·Via RC', 'Final Pad · 통합 PCM/ET'] },
  { key: 'priority', label: '우선순위', options: ['일반 (24h 이내)', '긴급 Hot (8h 이내)', 'Super Hot (즉시 투입)'] },
  { key: 'post', label: '후처리', options: ['YMS / SPC 자동 적재', 'YMS 적재 + Raw CSV 추출', 'Raw CSV + 소자 요약리포트'] },
  { key: 'specOut', label: '스펙아웃 조치', options: ['중단 없이 전체 측정 진행', '바늘 재컨택 1회 후 진행', '즉시 중단 및 담당자 호출'] },
  { key: 'afterLot', label: 'Lot 후속 조치', options: ['자동 Track-Out (후속 진행)', '측정 후 엔지니어 확인 Hold'] },
  { key: 'route', label: '접수 경로', options: ['소자평가파트 자동 접수', '파트장 검토 후 설비 배정', '공정·소자 합동 승인'] },
];

const EVAL_CONDITIONS: { key: string; label: string; options: string[] }[] = [
  { key: 'fab', label: '사업부 / Fab', options: ['FAB2 · 2nm GAA', 'FAB1 · 3nm FinFET', 'D-Line · TEG 평가동'] },
  { key: 'category', label: '의뢰 대분류', options: ['신뢰성 평가', '소자 특성 분석', '불량 분석 (FA)', '공정 변경 검증'] },
  { key: 'subType', label: '세부 평가 유형', options: ['HTOL', 'TC / THB', 'ESD / Latch-up', 'TEM / EDS 분석', '전기적 특성 (DC/AC)'] },
  { key: 'milestone', label: '평가 목적 / 마일스톤', options: ['MP Qual', '공정 변경 승인', '고객 인증', '수율 개선 검증'] },
  { key: 'platform', label: '제품군 / 플랫폼', options: ['Logic 2nm GAA', 'Logic 3nm FinFET', 'DRAM HBM4'] },
  { key: 'sla', label: '긴급도 / SLA', options: ['일반 (5일)', '긴급 (48h)', 'Super Hot (24h)'] },
  { key: 'lab', label: '담당 분석 Lab', options: ['신뢰성 Lab', 'FA Lab', '소자분석 Lab'] },
  { key: 'dept', label: '요청 부서 / Cost Center', options: ['소자평가파트 · CC-2410', '공정개발파트 · CC-1180', '수율혁신파트 · CC-3050'] },
  { key: 'approver', label: '승인자', options: ['파트장', '그룹장', '공정·소자 합동'] },
];

// DC 호환 체인: 프로브카드 → 프로그램 → 모듈 → 파라미터
const DC_CHAIN: Record<string, Record<string, Record<string, string[]>>> = {
  'PC-N2P-A01': {
    'PGM_N2P_PCM_V12': { NFET_01: ['VT_LIN', 'VT_SAT', 'ID_LIN'], PFET_01: ['VT_LIN', 'ID_SAT'] },
    'PGM_N2P_BEOL_V07': { RC_VIA_01: ['VIA_R', 'LINE_R'] },
  },
  'PC-N3E-B02': {
    'PGM_N3E_PCM_V09': { NFET_02: ['VT_LIN', 'IOFF'], SRAM_01: ['SNM', 'VDD_MIN'] },
  },
  'PC-HBM4-C01': {
    'PGM_HBM4_CELL_V05': { CELL_01: ['IDD', 'VBD'], PERI_01: ['VT_LIN'] },
  },
};

const DC_LOTS: Record<string, { product: string; step: string; slots: string }> = {
  'N2P-2612-01': { product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: '1-25' },
  'N2P-2612-02': { product: 'PRD-N2P-GAA01', step: 'M4_BEOL_DC', slots: '1-20' },
  'N3E-2612-08': { product: 'PRD-N3E-SOC04', step: 'M1_PCM_DC', slots: '1-25' },
  'N3E-2612-09': { product: 'PRD-N3E-SOC04', step: 'FINAL_ET_DC', slots: '홀수 13매' },
  'HBM4-2612-04': { product: 'PRD-HBM4-CORE2', step: 'CELL_PERI_DC', slots: '1-25' },
};

const DC_EQUIP = ['DC-4082-01', 'DC-4082-02', 'DC-B1500-01', 'DC-4073-03'];

// 평가·분석 기준정보 (Enter 검색·자동완성 대상)
const EVAL_MASTER: Record<string, Partial<Row>> = {
  'DEV-N2P-001': { product: 'Logic 2nm GAA / N2P', spec: 'REL-HTOL-001', condition: '125°C, 1.1Vdd, 1000h', criteria: '불량 0건 (77ea)', equip: 'HTOL-CH-01' },
  'DEV-N3E-004': { product: 'Logic 3nm FinFET / N3E', spec: 'REL-TC-002', condition: '-65~150°C, 1000cycle', criteria: '불량 0건 (77ea)', equip: 'TC-CH-03' },
  'DEV-HBM4-002': { product: 'DRAM HBM4 / Core2', spec: 'FA-TEM-010', condition: 'FIB 단면 + TEM', criteria: '결함 원인 특정', equip: 'TEM-02' },
};

const DC_COLS = [
  { key: 'lot', label: 'Lot ID', w: 150, required: true },
  { key: 'product', label: '제품', w: 150, required: true },
  { key: 'step', label: '공정 스텝', w: 128, required: true },
  { key: 'slots', label: 'Wafer / Slot', w: 112, required: true },
  { key: 'card', label: '프로브카드', w: 162, required: true },
  { key: 'program', label: '프로그램', w: 228, required: true },
  { key: 'module', label: '모듈', w: 142, required: true },
  { key: 'param', label: '파라미터', w: 132, required: true },
  { key: 'equip', label: '설비', w: 152, required: false },
  { key: 'note', label: '비고', w: 194, required: false },
] as const;

const EVAL_COLS = [
  { key: 'device', label: '디바이스 / 품목코드', w: 168, required: true },
  { key: 'product', label: '제품명 / 공정노드', w: 192, required: true },
  { key: 'lot', label: 'Lot ID', w: 138, required: true },
  { key: 'slots', label: 'Wafer / Slot', w: 108, required: true },
  { key: 'spec', label: '평가규격코드', w: 148, required: true },
  { key: 'condition', label: '시험조건', w: 218, required: true },
  { key: 'criteria', label: '합격기준', w: 168, required: true },
  { key: 'equip', label: '배정설비', w: 128, required: false },
  { key: 'qty', label: '시료수', w: 82, required: true },
  { key: 'note', label: '분석포인트 / 비고', w: 200, required: false },
] as const;

const emptyRow = (cols: readonly { key: string }[]): Row =>
  Object.assign({ id: uid() }, Object.fromEntries(cols.map((c) => [c.key, ''])));

const initialDcRows = (): Row[] => [
  { id: uid(), lot: 'N2P-2612-01', product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: '1-25', card: 'PC-N2P-A01', program: 'PGM_N2P_PCM_V12', module: 'NFET_01', param: 'VT_LIN', equip: 'DC-4082-01', note: '' },
  { id: uid(), lot: 'N3E-2612-08', product: 'PRD-N3E-SOC04', step: 'M1_PCM_DC', slots: '1-25', card: 'PC-N3E-B02', program: 'PGM_N3E_PCM_V09', module: 'NFET_02', param: 'IOFF', equip: 'DC-4082-02', note: '' },
  { id: uid(), lot: 'N2P-2612-02', product: 'PRD-N2P-GAA01', step: 'M4_BEOL_DC', slots: '1-20', card: 'PC-N2P-A01', program: 'PGM_N2P_BEOL_V07', module: 'RC_VIA_01', param: 'VIA_R', equip: 'DC-B1500-01', note: 'BEOL RC 우선' },
  { id: uid(), lot: 'HBM4-2612-04', product: 'PRD-HBM4-CORE2', step: 'CELL_PERI_DC', slots: '1-25', card: 'PC-HBM4-C01', program: 'PGM_HBM4_CELL_V05', module: 'CELL_01', param: 'IDD', equip: 'DC-4073-03', note: '' },
  { id: uid(), lot: 'N3E-2612-09', product: 'PRD-N3E-SOC04', step: 'FINAL_ET_DC', slots: '홀수 13매', card: 'PC-N3E-B02', program: 'PGM_N3E_PCM_V09', module: 'SRAM_01', param: 'SNM', equip: 'DC-4082-02', note: '최종 ET' },
  { id: uid(), lot: 'N2P-2612-01', product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: '1-25', card: 'PC-N2P-A01', program: 'PGM_N2P_PCM_V12', module: 'PFET_01', param: 'ID_SAT', equip: 'DC-4082-01', note: 'PFET 추가' },
  { id: uid(), lot: 'HBM4-2612-04', product: 'PRD-HBM4-CORE2', step: 'CELL_PERI_DC', slots: '1-25', card: 'PC-HBM4-C01', program: 'PGM_HBM4_CELL_V05', module: 'PERI_01', param: 'VT_LIN', equip: 'DC-4073-03', note: 'PERI Vt' },
  { id: uid(), lot: 'N3E-2612-08', product: 'PRD-N3E-SOC04', step: 'M1_PCM_DC', slots: '1-25', card: 'PC-N3E-B02', program: 'PGM_N3E_PCM_V09', module: 'NFET_02', param: 'VT_LIN', equip: 'DC-4082-02', note: '' },
  { id: uid(), lot: 'N2P-2612-01', product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: '1-25', card: 'PC-N2P-A01', program: 'PGM_N2P_PCM_V12', module: 'NFET_01', param: 'VT_SAT', equip: 'DC-4082-01', note: 'VT_SAT 추가' },
  { id: uid(), lot: 'N3E-2612-09', product: 'PRD-N3E-SOC04', step: 'FINAL_ET_DC', slots: '짝수 12매', card: 'PC-N3E-B02', program: 'PGM_N3E_PCM_V09', module: 'SRAM_01', param: 'VDD_MIN', equip: 'DC-4082-02', note: '' },
  { id: uid(), lot: 'HBM4-2612-04', product: 'PRD-HBM4-CORE2', step: 'CELL_PERI_DC', slots: '1-25', card: 'PC-HBM4-C01', program: 'PGM_HBM4_CELL_V05', module: 'CELL_01', param: 'VBD', equip: 'DC-4073-03', note: 'VBD 산포 확인' },
  { id: uid(), lot: 'N2P-2612-99', product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: '1-10', card: 'PC-N2P-A01', program: 'PGM_N2P_PCM_V12', module: 'PFET_01', param: 'VT_LIN', equip: 'DC-4082-01', note: '신규 Lot' },
  emptyRow(DC_COLS),
];

const initialEvalRows = (): Row[] => [
  { id: uid(), device: 'DEV-N2P-001', product: 'Logic 2nm GAA / N2P', lot: 'N2P-2612-01', slots: '1-5', spec: 'REL-HTOL-001', condition: '125°C, 1.1Vdd, 1000h', criteria: '불량 0건 (77ea)', equip: 'HTOL-CH-01', qty: '77', note: 'MP Qual 본시험' },
  { id: uid(), device: 'DEV-N3E-004', product: 'Logic 3nm FinFET / N3E', lot: 'N3E-2612-08', slots: '6-10', spec: 'REL-TC-002', condition: '-65~150°C, 1000cycle', criteria: '불량 0건 (77ea)', equip: 'TC-CH-03', qty: '77', note: '' },
  { id: uid(), device: 'DEV-HBM4-002', product: 'DRAM HBM4 / Core2', lot: 'HBM4-2612-04', slots: '11-13', spec: 'FA-TEM-010', condition: 'FIB 단면 + TEM', criteria: '결함 원인 특정', equip: 'TEM-02', qty: '3', note: '불량 부위 3ea' },
  { id: uid(), device: 'DEV-N2P-001', product: 'Logic 2nm GAA / N2P', lot: 'N2P-2612-02', slots: '1-5', spec: 'REL-HTOL-001', condition: '125°C, 1.1Vdd, 500h', criteria: '불량 0건 (45ea)', equip: 'HTOL-CH-01', qty: '45', note: '중간 readout' },
  { id: uid(), device: 'DEV-N3E-004', product: 'Logic 3nm FinFET / N3E', lot: 'N3E-2612-09', slots: '11-15', spec: 'REL-TC-002', condition: '-65~150°C, 500cycle', criteria: '불량 0건 (45ea)', equip: 'TC-CH-03', qty: '45', note: '' },
  { id: uid(), device: 'DEV-HBM4-002', product: 'DRAM HBM4 / Core2', lot: 'HBM4-2612-04', slots: '14-15', spec: 'FA-TEM-010', condition: 'FIB 단면 + EDS', criteria: '결함 원인 특정', equip: 'TEM-02', qty: '2', note: 'EDS 추가' },
  { id: uid(), device: 'DEV-N2P-001', product: 'Logic 2nm GAA / N2P', lot: 'N2P-2612-01', slots: '6-10', spec: 'REL-HTOL-001', condition: '150°C, 1.2Vdd, 168h', criteria: '불량 0건 (45ea)', equip: 'HTOL-CH-01', qty: '45', note: '가속 조건' },
  { id: uid(), device: 'DEV-N3E-004', product: 'Logic 3nm FinFET / N3E', lot: 'N3E-2612-08', slots: '16-20', spec: 'REL-TC-002', condition: '-65~150°C, 1000cycle', criteria: '불량 0건 (77ea)', equip: 'TC-CH-03', qty: '77', note: 'TC 연장' },
  { id: uid(), device: 'DEV-HBM4-002', product: 'DRAM HBM4 / Core2', lot: 'HBM4-2612-04', slots: '16-18', spec: 'FA-TEM-010', condition: 'FIB 단면 + TEM', criteria: '결함 원인 특정', equip: 'TEM-02', qty: '3', note: '' },
  { id: uid(), device: 'DEV-N2P-001', product: 'Logic 2nm GAA / N2P', lot: 'N2P-2612-02', slots: '6-10', spec: 'REL-HTOL-001', condition: '125°C, 1.1Vdd, 1000h', criteria: '불량 0건 (77ea)', equip: 'HTOL-CH-01', qty: '77', note: '' },
  { id: uid(), device: 'DEV-N2P-999', product: 'Logic 2nm GAA / N2P', lot: 'N2P-2612-99', slots: '1-3', spec: 'REL-HTOL-001', condition: '125°C, 1.1Vdd, 168h', criteria: '불량 0건 (15ea)', equip: 'HTOL-CH-01', qty: '15', note: '신규 디바이스' },
  emptyRow(EVAL_COLS),
];

interface RowCheck {
  state: 'wait' | 'incomplete' | 'error' | 'warn' | 'ok';
  label: string;
  firstKey?: string;
}

function checkRow(type: ReqType, row: Row): RowCheck {
  const cols = type === 'dc' ? DC_COLS : EVAL_COLS;
  const filled = cols.filter((c) => (row[c.key] ?? '').trim() !== '');
  if (filled.length === 0) return { state: 'wait', label: '입력 대기' };

  const missing = cols.filter((c) => c.required && !(row[c.key] ?? '').trim());
  const errors: { key: string; msg: string }[] = [];
  const warns: string[] = [];

  if (type === 'dc') {
    if (row.lot && !DC_LOTS[row.lot.trim().toUpperCase()]) warns.push('기준정보에 없는 Lot입니다');
    if (row.card && !DC_CHAIN[row.card]) errors.push({ key: 'card', msg: '등록되지 않은 프로브카드입니다' });
    if (row.card && row.program && DC_CHAIN[row.card] && !DC_CHAIN[row.card][row.program])
      errors.push({ key: 'program', msg: '프로브카드와 호환되지 않는 프로그램입니다' });
    if (row.program && row.module && DC_CHAIN[row.card]?.[row.program] && !DC_CHAIN[row.card][row.program][row.module])
      errors.push({ key: 'module', msg: '프로그램에 없는 모듈입니다' });
    if (row.module && row.param && DC_CHAIN[row.card]?.[row.program]?.[row.module] && !DC_CHAIN[row.card][row.program][row.module].includes(row.param))
      errors.push({ key: 'param', msg: '모듈에 없는 파라미터입니다' });
  } else {
    if (row.device && !EVAL_MASTER[row.device.trim().toUpperCase()]) warns.push('기준정보에 없는 디바이스입니다');
    if (row.qty && (!/^\d+$/.test(row.qty.trim()) || Number(row.qty) < 1))
      errors.push({ key: 'qty', msg: '시료수를 1 이상 입력하세요' });
  }

  if (errors.length) return { state: 'error', label: `오류 ${errors.length}건 — ${errors[0].msg}`, firstKey: errors[0].key };
  if (missing.length)
    return { state: 'incomplete', label: `미완료 ${missing.length}건 · ${missing[0].label}`, firstKey: missing[0].key };
  if (warns.length) return { state: 'warn', label: '확인 필요' };
  return { state: 'ok', label: '통과' };
}

const defaultCond = (defs: typeof DC_CONDITIONS) =>
  Object.fromEntries(defs.map((d) => [d.key, d.options[d.key === 'priority' ? 1 : 0]]));

export function UnifiedRequestPage() {
  const [type, setType] = useState<ReqType>('dc');
  const [dcCond, setDcCond] = useState(() => defaultCond(DC_CONDITIONS));
  const [evalCond, setEvalCond] = useState(() => defaultCond(EVAL_CONDITIONS));
  const [dcRows, setDcRows] = useState<Row[]>(initialDcRows);
  const [evalRows, setEvalRows] = useState<Row[]>(initialEvalRows);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const cellRefs = useRef(new Map<string, HTMLElement>());

  const isDc = type === 'dc';
  const cols = isDc ? DC_COLS : EVAL_COLS;
  const rows = isDc ? dcRows : evalRows;
  const setRows = isDc ? setDcRows : setEvalRows;
  const condDefs = isDc ? DC_CONDITIONS : EVAL_CONDITIONS;
  const cond = isDc ? dcCond : evalCond;
  const setCond = isDc ? setDcCond : setEvalCond;

  const checks = useMemo(() => rows.map((r) => checkRow(type, r)), [rows, type]);
  const activeCount = checks.filter((c) => c.state !== 'wait').length;
  const badCount = checks.filter((c) => c.state === 'error' || c.state === 'incomplete').length;
  const evalCost = evalRows.reduce((s, r) => s + (Number(r.qty) || 0) * 43000, 0);
  const dcWafers = dcRows.reduce((s, r) => {
    const m = r.slots?.match(/(\d+)\s*-\s*(\d+)/);
    return s + (m ? Math.max(0, Number(m[2]) - Number(m[1]) + 1) : 0);
  }, 0);

  const patchRow = (id: string, patch: Record<string, string>) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const onCellChange = (row: Row, key: string, value: string) => {
    const patch: Record<string, string> = { [key]: value };
    if (isDc) {
      // 호환 체인: 상위 선택이 바뀌면 하위 선택 초기화
      if (key === 'card') Object.assign(patch, { program: '', module: '', param: '' });
      if (key === 'program') Object.assign(patch, { module: '', param: '' });
      if (key === 'module') Object.assign(patch, { param: '' });
    }
    patchRow(row.id, patch);
  };

  const onCellEnter = (row: Row, key: string, value: string) => {
    const v = value.trim().toUpperCase();
    if (isDc && key === 'lot' && v.length >= 3) {
      const hit = DC_LOTS[v] ?? { product: v.startsWith('N3') ? 'PRD-N3E-SOC04' : v.startsWith('HBM') ? 'PRD-HBM4-CORE2' : 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: '1-25' };
      patchRow(row.id, { lot: v, product: hit.product, step: hit.step, slots: hit.slots });
    }
    if (!isDc && key === 'device' && EVAL_MASTER[v]) patchRow(row.id, { device: v, ...(EVAL_MASTER[v] as Record<string, string>) });
  };

  const focusCell = (rowId: string, key?: string) => {
    if (!key) return;
    const el = cellRefs.current.get(`${rowId}:${key}`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const trySubmit = () => {
    if (activeCount === 0) { setNotice('입력된 항목이 없습니다. 한 행 이상 입력해 주세요.'); return; }
    if (badCount > 0) {
      const i = checks.findIndex((c) => c.state === 'error' || c.state === 'incomplete');
      setNotice(`미완료·오류 ${badCount}건이 있습니다. 유효성 체크 칸을 눌러 확인해 주세요.`);
      focusCell(rows[i].id, checks[i].firstKey);
      return;
    }
    setNotice('');
    setConfirmOpen(true);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes('\t') && !text.includes('\n')) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
    const pasted = lines.map((line) => {
      const cells = line.split('\t');
      const row = emptyRow(cols);
      cols.forEach((c, i) => { if (cells[i] !== undefined) row[c.key] = cells[i].trim(); });
      return row;
    });
    setRows((prev) => [...prev.filter((r) => cols.some((c) => (r[c.key] ?? '').trim())), ...pasted, emptyRow(cols)]);
  };

  const optionsFor = (row: Row, key: string): string[] | null => {
    if (!isDc) return key === 'device' ? Object.keys(EVAL_MASTER) : null;
    if (key === 'card') return Object.keys(DC_CHAIN);
    if (key === 'program') return row.card && DC_CHAIN[row.card] ? Object.keys(DC_CHAIN[row.card]) : [];
    if (key === 'module') return row.program && DC_CHAIN[row.card]?.[row.program] ? Object.keys(DC_CHAIN[row.card][row.program]) : [];
    if (key === 'param') return row.module && DC_CHAIN[row.card]?.[row.program]?.[row.module] ? DC_CHAIN[row.card][row.program][row.module] : [];
    if (key === 'equip') return DC_EQUIP;
    if (key === 'lot') return Object.keys(DC_LOTS);
    return null;
  };

  const typeVariant = isDc ? 'blue' : 'teal';
  // SEMI-FLOW 원본의 메타 바(선택 완료도·예상 TAT) 계산
  const filledCond = condDefs.filter((d) => (cond[d.key] ?? '').trim()).length;
  const slaLabel = isDc ? cond.priority : cond.sla;
  const okCount = checks.filter((c) => c.state === 'ok').length;

  const stickyColumns = useTableStickyColumns<Row>({ endKeys: ['__check'] });
  const otherRows = isDc ? evalRows : dcRows;
  const otherCount = otherRows.filter((r) =>
    Object.entries(r).some(([k, v]) => k !== 'id' && v),
  ).length;

  const columns: TableColumn<Row>[] = [
    {
      key: '__num',
      header: '#',
      width: pixel(44),
      align: 'center',
      resizable: false,
      renderCell: (row) => (
        <Text type="supporting" color="secondary">
          {rows.findIndex((r) => r.id === row.id) + 1}
        </Text>
      ),
    },
    ...cols.map((c): TableColumn<Row> => ({
      key: c.key,
      header: `${c.label}${c.required ? ' *' : ''}`,
      width: pixel(c.w),
      renderCell: (row) => {
        const ri = rows.findIndex((r) => r.id === row.id);
        const check = checks[ri];
        const bad =
          check?.firstKey === c.key &&
          (check.state === 'error' || check.state === 'incomplete');
        const opts = optionsFor(row, c.key);
        const refCb = (el: HTMLElement | null) => {
          if (el) cellRefs.current.set(`${row.id}:${c.key}`, el);
        };
        if (opts && isDc && c.key !== 'lot') {
          return (
            <Selector
              ref={refCb}
              label={c.label}
              isLabelHidden
              size="sm"
              width="100%"
              placeholder="선택"
              value={row[c.key] || undefined}
              status={bad ? { type: 'error' } : undefined}
              options={opts.map((o) => ({ value: o, label: o }))}
              onChange={(v) => onCellChange(row, c.key, v)}
            />
          );
        }
        return (
          <TextInput
            ref={refCb}
            label={c.label}
            isLabelHidden
            size="sm"
            width="100%"
            placeholder={
              !row[c.key] && ((isDc && c.key === 'lot') || (!isDc && c.key === 'device'))
                ? isDc
                  ? 'Lot ID + Enter'
                  : '코드 입력 + Enter'
                : undefined
            }
            value={row[c.key] ?? ''}
            status={bad ? { type: 'error' } : undefined}
            // 자동완성 후보(datalist) — Astryx TextInput에 후보 목록 prop이 없어 네이티브 list로 연결
            {...(opts ? { list: `ur-${c.key}-list` } : {})}
            onChange={(v) => onCellChange(row, c.key, v)}
            onEnter={() => onCellEnter(row, c.key, row[c.key] ?? '')}
          />
        );
      },
    })),
    {
      key: '__check',
      header: '유효성 체크',
      width: pixel(158),
      resizable: false,
      renderCell: (row) => {
        const ri = rows.findIndex((r) => r.id === row.id);
        const check = checks[ri];
        const icon =
          check.state === 'ok' ? '✓' : check.state === 'error' ? '✕' : check.state === 'wait' ? '·' : '!';
        return (
          <button
            type="button"
            className={`ur-check ur-check-${check.state}`}
            title={check.label}
            onClick={() => focusCell(row.id, check.firstKey)}
          >
            <span className="ur-check-icon" aria-hidden>
              {check.state === 'ok' ? (
                <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1.5 5.5 4 8 8.5 2" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
              ) : check.state === 'error' ? (
                <svg width="9" height="9" viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>
              ) : (
                icon
              )}
            </span>
            <span className="ur-check-text">{check.label}</span>
          </button>
        );
      },
    },
  ];

  return (
    <div
      className="ur-root"
      data-req-type={type}
      onKeyDown={(e) => {
        if (e.ctrlKey && e.key === 'Enter') {
          e.preventDefault();
          trySubmit();
        }
      }}
    >
      <Layout
        content={
          <LayoutContent padding={3}>
            <VStack gap={2} height="100%" minHeight={0}>
              <Card padding={0} className="ur-card ur-cond-card">
                <div className="ur-sec-head">
                  <HStack gap={2} vAlign="center">
                    <span className="ur-step ur-step-1">1</span>
                    <span className="ur-sec-title">의뢰 기본 조건 설정</span>
                    <span className="ur-sec-sub">
                      {condDefs.length}개 조건 · 선택 즉시 SLA·TAT 계산
                    </span>
                    <Badge variant="neutral" label="샘플 데이터" />
                  </HStack>
                  <HStack gap={2} vAlign="center">
                    {otherCount > 0 && (
                      <Badge
                        variant={isDc ? 'teal' : 'blue'}
                        label={`${isDc ? '평가·분석' : 'DC 공정 측정'} 초안 ${otherCount}행`}
                      />
                    )}
                    <SegmentedControl
                      label="의뢰 유형"
                      size="sm"
                      value={type}
                      onChange={(v) => setType(v as ReqType)}
                    >
                      <SegmentedControlItem value="dc" label="DC 공정 측정" />
                      <SegmentedControlItem value="eval" label="평가·분석" />
                    </SegmentedControl>
                  </HStack>
                </div>
                <div className="ur-cond-body">
                  <Grid columns={isDc ? 4 : 3} gap={2}>
                    {condDefs.map((d, i) => (
                      <VStack key={d.key} gap={1}>
                        <span className="ur-cond-label">
                          <span className="ur-num">
                            {String(i + 1).padStart(2, '0')}
                          </span>
                          {d.label}
                          <span className="ur-req">*</span>
                        </span>
                        <Selector
                          label={d.label}
                          isLabelHidden
                          size="sm"
                          width="100%"
                          value={cond[d.key]}
                          options={d.options.map((o) => ({
                            value: o,
                            label: o,
                          }))}
                          onChange={(v) =>
                            setCond((prev) => ({ ...prev, [d.key]: v }))
                          }
                        />
                      </VStack>
                    ))}
                  </Grid>
                </div>
                <div className="ur-meta-bar">
                  <HStack gap={4} vAlign="center">
                    <span>
                      적용 SLA <strong>{slaLabel || '미선택'}</strong>
                    </span>
                    <span className="ur-meta-sep" aria-hidden />
                    <span>
                      {isDc ? '접수 경로' : '담당 Lab'}{' '}
                      <strong>{isDc ? cond.route : cond.lab}</strong>
                    </span>
                  </HStack>
                  <HStack gap={2} vAlign="center">
                    <span className="ur-meta-label">선택 완료도</span>
                    <span className="ur-progress">
                      <span
                        style={{
                          width: `${(filledCond / condDefs.length) * 100}%`,
                        }}
                      />
                    </span>
                    <strong className="ur-meta-ok">
                      {filledCond}/{condDefs.length}
                    </strong>
                  </HStack>
                </div>
              </Card>

              <StackItem size="fill">
                <Card padding={0} height="100%" className="ur-card">
                  <VStack gap={0} height="100%" minHeight={0}>
                    <div className="ur-sec-head ur-toolbar">
                      <HStack gap={1} vAlign="center">
                        <span className="ur-step ur-step-2">2</span>
                        <span className="ur-sec-title">의뢰 항목 입력</span>
                        <Button
                          label="+ 행 추가"
                          size="sm"
                          variant="primary"
                          className="ur-btn-add"
                          onClick={() =>
                            setRows((prev) => [...prev, emptyRow(cols)])
                          }
                        />
                        <Button
                          label="⧉ 행 복제"
                          size="sm"
                          variant="secondary"
                          className="ur-btn-outline"
                          onClick={() =>
                            setRows((prev) => [
                              ...prev,
                              { ...prev[prev.length - 1], id: uid() },
                            ])
                          }
                        />
                        <Button
                          label="− 행 삭제"
                          size="sm"
                          variant="secondary"
                          className="ur-btn-outline ur-btn-danger"
                          onClick={() =>
                            setRows((prev) =>
                              prev.length > 1 ? prev.slice(0, -1) : prev,
                            )
                          }
                        />
                        <span className="ur-vdiv" aria-hidden />
                        <Badge variant={typeVariant} label={`입력 ${activeCount}행`} />
                        {badCount > 0 ? (
                          <Badge variant="red" label={`미완료·오류 ${badCount}건`} />
                        ) : activeCount > 0 ? (
                          <Badge variant="green" label="제출 가능" />
                        ) : null}
                      </HStack>
                      <HStack gap={1} vAlign="center">
                        <span className="ur-hint ur-hint-blue">
                          {isDc
                            ? 'Enter: Lot 자동 조회'
                            : 'Enter: 기준정보 검색/불러오기'}
                        </span>
                        <span className="ur-hint">Tab: 셀 이동</span>
                        <span className="ur-hint">Ctrl+V: 엑셀 붙여넣기</span>
                      </HStack>
                    </div>
                    {/* 스프레드시트 내부 스크롤 전용 영역 (페이지 스크롤 없음) */}
                    <div className="ur-scroll" onPaste={onPaste}>
                      <Table
                        idKey="id"
                        data={rows}
                        columns={columns}
                        density="compact"
                        dividers="grid"
                        plugins={{ stickyColumns }}
                      />
                      {cols.map((c) => {
                        const opts = optionsFor(rows[0] ?? emptyRow(cols), c.key);
                        return opts && !(isDc && c.key !== 'lot') ? (
                          <datalist key={c.key} id={`ur-${c.key}-list`}>
                            {opts.map((o) => (
                              <option key={o} value={o} />
                            ))}
                          </datalist>
                        ) : null;
                      })}
                    </div>
                  </VStack>
                </Card>
              </StackItem>

              <Card padding={3} className="ur-card ur-dock">
                <HStack hAlign="between" vAlign="center" gap={2}>
                  <HStack gap={3} vAlign="center">
                    <span className="ur-dock-summary">
                      의뢰 항목 <strong>{activeCount}건</strong>
                      <span className="ur-meta-sep" aria-hidden />
                      유효성 통과{' '}
                      <strong className="ur-meta-ok">{okCount}행</strong>
                      {checks.some((c) => c.state === 'warn') && (
                        <>
                          <span className="ur-meta-sep" aria-hidden />
                          확인 필요{' '}
                          <strong className="ur-meta-warn">
                            {checks.filter((c) => c.state === 'warn').length}행
                          </strong>
                        </>
                      )}
                      {badCount > 0 && (
                        <>
                          <span className="ur-meta-sep" aria-hidden />
                          <strong className="ur-meta-bad">
                            미완료·오류 {badCount}건
                          </strong>
                        </>
                      )}
                    </span>
                    <span className="ur-dock-total">
                      {isDc ? '누적 측정 Wafer' : '예상 비용'}{' '}
                      <strong>
                        {isDc
                          ? `${dcWafers}매`
                          : `₩${evalCost.toLocaleString()}`}
                      </strong>
                    </span>
                    {notice ? <Text type="supporting">{notice}</Text> : null}
                  </HStack>
                  <HStack gap={1}>
                    <Button
                      label="초기화"
                      size="sm"
                      variant="secondary"
                      className="ur-btn-outline"
                      onClick={() => {
                        setRows([emptyRow(cols)]);
                        setNotice('');
                      }}
                    />
                    <Button
                      label="최종 의뢰 제출하기"
                      size="sm"
                      variant="primary"
                      className={`ur-submit-btn${isDc ? '' : ' ur-submit-eval'}`}
                      onClick={trySubmit}
                    />
                  </HStack>
                </HStack>
              </Card>
            </VStack>
          </LayoutContent>
        }
      />

      <Dialog
        isOpen={confirmOpen}
        onOpenChange={setConfirmOpen}
        width={560}
        purpose="form"
      >
        <Layout
          defaultHasDividers
          header={
            <DialogHeader
              title={`${isDc ? 'DC 공정 측정' : '평가·분석'} 의뢰를 제출하시겠습니까?`}
              onOpenChange={setConfirmOpen}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={2}>
                {condDefs.map((d) => (
                  <HStack key={d.key} gap={3}>
                    <StackItem size="static">
                      <Text type="supporting" color="secondary">
                        {d.label}
                      </Text>
                    </StackItem>
                    <Text type="supporting">{cond[d.key]}</Text>
                  </HStack>
                ))}
                <HStack gap={3}>
                  <Text type="supporting" color="secondary">
                    항목
                  </Text>
                  <Text type="supporting">
                    {activeCount}행
                    {isDc
                      ? ` · 누적 측정 Wafer ${dcWafers}매`
                      : ` · 예상 비용 ₩${evalCost.toLocaleString()}`}
                  </Text>
                </HStack>
                {checks.some((c) => c.state === 'warn') && (
                  <HStack gap={3}>
                    <Text type="supporting" color="secondary">
                      확인 필요
                    </Text>
                    <Badge
                      variant="warning"
                      label={`${checks.filter((c) => c.state === 'warn').length}건 (기준정보에 없는 값 포함)`}
                    />
                  </HStack>
                )}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="end">
                <Button
                  label="취소"
                  variant="secondary"
                  onClick={() => setConfirmOpen(false)}
                />
                <Button
                  label="제출"
                  variant="primary"
                  className={`ur-submit-btn${isDc ? '' : ' ur-submit-eval'}`}
                  onClick={() => {
                    setConfirmOpen(false);
                    setNotice(
                      `접수 완료 — ${isDc ? 'DC 공정 측정' : '평가·분석'} 의뢰 ${activeCount}행이 접수됐습니다. (시뮬레이션)`,
                    );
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
