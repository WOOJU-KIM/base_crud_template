import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import {
  AlertTriangle,
  Check,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Layers,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import './dcRequestV2.css';

/**
 * DC공정 측정의뢰 (메뉴 12) — 그룹핑 중심 설계.
 *
 * 지저분해지기 쉬운 지점은 "웨이퍼 × 조건"을 행으로 펼치는 것이다.
 * 그래서 화면을 1~3번 섹션 세로 배치로 나눴다.
 *   1번: Lot 조회 + 웨이퍼 선택 (대상만 다룬다)
 *   2번: 그룹 목록 (묶음과 할당 요약만 다룬다)
 *   3번: 선택한 그룹 하나의 측정 조건 (조건만 다룬다)
 * 섹션이 완료되면 왼쪽 세로 레일로 접혀 번호·제목·요약만 남고,
 * 다음 섹션이 펼쳐진다. 접힌 섹션은 눌러서 다시 펼칠 수 있고,
 * 수동으로 펼친 섹션은 자동으로 다시 접지 않는다.
 * 웨이퍼 칩 색 = 그룹 색이라, 어느 웨이퍼가 어디에 속했는지가
 * 표를 읽지 않고도 보이고 미할당은 회색으로 남는다.
 * 데이터는 샘플(시뮬레이션)이다.
 */

interface LotInfo {
  id: string;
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
  points: string[];
  temp: string;
  voltage: string;
  repeat: string;
  probe: string;
  priority: string;
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const LOT_CATALOG: Record<string, LotInfo> = {
  'N2P-2612-01': { id: 'N2P-2612-01', product: 'PRD-N2P-GAA01', step: 'M1_PCM_DC', slots: range(1, 25) },
  'N2P-2612-02': { id: 'N2P-2612-02', product: 'PRD-N2P-GAA01', step: 'M4_BEOL_DC', slots: range(1, 25) },
  'N3E-2612-08': { id: 'N3E-2612-08', product: 'PRD-N3E-SOC04', step: 'M1_PCM_DC', slots: range(1, 25) },
  'N3E-2612-09': { id: 'N3E-2612-09', product: 'PRD-N3E-SOC04', step: 'FINAL_ET', slots: range(1, 13) },
  'HBM-2612-03': { id: 'HBM-2612-03', product: 'PRD-HBM4-CELL', step: 'CELL_DC', slots: range(1, 25) },
  'N2P-2612-07': { id: 'N2P-2612-07', product: 'PRD-N2P-GAA02', step: 'M1_PCM_DC', slots: range(1, 19) },
};

/** 측정 스텝 → PGM → 측정 Point 호환 체인 */
const STEP_CHAIN: Record<string, Record<string, string[]>> = {
  M1_PCM_DC: {
    PGM_N2P_PCM_V12: ['NFET_01 · VT_LIN', 'NFET_01 · VT_SAT', 'PFET_01 · VT_LIN', 'PFET_01 · ID_SAT', 'SRAM_01 · SNM'],
    PGM_N3E_PCM_V09: ['NFET_02 · VT_LIN', 'NFET_02 · IOFF', 'SRAM_01 · SNM', 'SRAM_01 · VDD_MIN'],
  },
  M4_BEOL_DC: {
    PGM_N2P_BEOL_V07: ['RC_VIA_01 · VIA_R', 'RC_VIA_01 · LINE_R', 'RC_M4_01 · SHEET_R'],
  },
  FINAL_ET: {
    PGM_ET_FULL_V03: ['ET_01 · IDDQ', 'ET_01 · VBD', 'ET_02 · LEAK'],
  },
  CELL_DC: {
    PGM_HBM4_CELL_V05: ['CELL_01 · IDD', 'CELL_01 · VBD', 'PERI_01 · VT_LIN'],
  },
};

const GROUP_COLORS = ['blue', 'teal', 'green', 'orange', 'purple', 'pink'] as const;

let seq = 10;
const uid = () => `g${++seq}`;
const wid = (lotId: string, slot: number) => `${lotId}#${slot}`;
const parseWid = (id: string) => {
  const [lotId, slot] = id.split('#');
  return { lotId, slot: Number(slot) };
};

const initialGroups = (): Group[] => [
  {
    id: 'g1', name: '센터 대표', color: 0,
    waferIds: [11, 12, 13, 14, 15].map((s) => wid('N2P-2612-01', s)),
    step: 'M1_PCM_DC', pgm: 'PGM_N2P_PCM_V12',
    points: ['NFET_01 · VT_LIN', 'PFET_01 · VT_LIN'],
    temp: '25℃ 상온', voltage: 'VDD 0.75V', repeat: '1회',
    probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
  },
  {
    id: 'g2', name: '엣지 비교', color: 1,
    waferIds: [1, 2, 3, 13, 23, 24, 25].map((s) => wid('N2P-2612-01', s)), // #13은 '센터 대표'에도 속함 (다중 소속 예시)
    step: 'M1_PCM_DC', pgm: 'PGM_N2P_PCM_V12',
    points: ['NFET_01 · VT_LIN'],
    temp: '85℃ 고온', voltage: 'VDD 0.75V', repeat: '1회',
    probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
  },
  {
    id: 'g3', name: 'BEOL 저항', color: 2,
    waferIds: [6, 13, 20].map((s) => wid('N2P-2612-02', s)),
    step: 'M4_BEOL_DC', pgm: 'PGM_N2P_BEOL_V07',
    points: ['RC_VIA_01 · VIA_R', 'RC_VIA_01 · LINE_R'],
    temp: '25℃ 상온', voltage: 'VDD 0.75V', repeat: '1회',
    probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
  },
  {
    id: 'g4', name: 'FINAL ET 전수', color: 3,
    waferIds: range(1, 13).map((s) => wid('N3E-2612-09', s)),
    step: 'FINAL_ET', pgm: 'PGM_ET_FULL_V03',
    points: ['ET_01 · IDDQ', 'ET_01 · VBD'],
    temp: '85℃ 고온', voltage: 'VDD 0.85V', repeat: '1회',
    probe: 'PC-N3E-B02', priority: '긴급 Hot (8h 이내)',
  },
  {
    id: 'g5', name: '홀수 슬롯 모니터링', color: 4,
    waferIds: range(1, 25).filter((s) => s % 2 === 1).map((s) => wid('N3E-2612-08', s)),
    step: 'M1_PCM_DC', pgm: '', points: [],
    temp: '25℃ 상온', voltage: 'VDD 0.75V', repeat: '2회',
    probe: 'PC-N3E-B02', priority: '일반 (24h 이내)',
  },
];

export function DcMeasurementRequestV2Page() {
  const [lotInput, setLotInput] = useState('N2P-2612-01, N2P-2612-02, N3E-2612-08, N3E-2612-09');
  const [lots, setLots] = useState<LotInfo[]>([
    LOT_CATALOG['N2P-2612-01'],
    LOT_CATALOG['N2P-2612-02'],
    LOT_CATALOG['N3E-2612-08'],
    LOT_CATALOG['N3E-2612-09'],
  ]);
  const [notFound, setNotFound] = useState<string[]>([]);
  const [groups, setGroups] = useState<Group[]>(initialGroups);
  const [activeGroupId, setActiveGroupId] = useState<string>('g1');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveTarget, setMoveTarget] = useState<string>('');
  const [copyTarget, setCopyTarget] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [submitOpen, setSubmitOpen] = useState(false);
  // 항상 인접한 2개 섹션이 열려 있다 (1+2 또는 2+3).
  // 미사용 섹션은 완전히 닫히지 않고 그래픽 요약 스트립으로 좁아진다.
  const [pair, setPair] = useState<'12' | '23'>('12');
  const pinnedRef = useRef(false);
  const lastClicked = useRef<string | null>(null);
  const paintValue = useRef<boolean | null>(null);

  const allWaferIds = useMemo(
    () => lots.flatMap((lot) => lot.slots.map((s) => wid(lot.id, s))),
    [lots],
  );
  // 한 웨이퍼는 여러 그룹에 동시에 속할 수 있다
  const groupsOf = useMemo(() => {
    const map = new Map<string, Group[]>();
    groups.forEach((g) => g.waferIds.forEach((id) => map.set(id, [...(map.get(id) ?? []), g])));
    return map;
  }, [groups]);
  const unassigned = allWaferIds.filter((id) => !groupsOf.has(id));
  const assignedCount = allWaferIds.length - unassigned.length;
  const groupWaferTotal = groups.reduce((n, g) => n + g.waferIds.length, 0);
  const overlapCount = groupWaferTotal - assignedCount;
  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0];

  const groupIssues = (g: Group): string[] => {
    const issues: string[] = [];
    if (g.waferIds.length === 0) issues.push('웨이퍼 없음');
    if (!g.step) issues.push('측정 스텝 미지정');
    if (!g.pgm) issues.push('PGM 미지정');
    if (g.points.length === 0) issues.push('측정 Point 미지정');
    return issues;
  };
  const readyGroups = groups.filter((g) => groupIssues(g).length === 0);
  const canSubmit =
    lots.length > 0 && unassigned.length === 0 && readyGroups.length === groups.length && groups.length > 0;

  /* ---------- 섹션 완료 판정과 창 쌍 슬라이딩 ---------- */
  const sectionDone = [
    lots.length > 0,
    lots.length > 0 && groups.length > 0 && unassigned.length === 0,
    groups.length > 0 && readyGroups.length === groups.length,
  ];
  const prevGroupingDoneRef = useRef(false);

  // 좁아진 섹션을 누르면 창 쌍이 그쪽으로 이동한다
  const focusSection = (n: number) => {
    if (n === 1) { pinnedRef.current = true; setPair('12'); }
    if (n === 3) { pinnedRef.current = false; setPair('23'); }
  };
  // 펼쳐진 1/3번을 좁히면 반대쪽 쌍으로 이동한다 (2번은 항상 열려 있다)
  const narrowSection = (n: number) => {
    if (n === 1) { pinnedRef.current = false; setPair('23'); }
    if (n === 3) { pinnedRef.current = true; setPair('12'); }
  };

  useEffect(() => {
    const groupingDone = sectionDone[1];
    if (groupingDone && !prevGroupingDoneRef.current && !pinnedRef.current) {
      // 그룹핑이 끝나면 2+3으로 슬라이딩해 조건 할당에 집중한다
      setPair('23');
    }
    prevGroupingDoneRef.current = groupingDone;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionDone[1]]);

  const sections = [
    {
      n: 1, title: 'Lot 조회 · 웨이퍼 선택', done: sectionDone[0],
      summary: `Lot ${lots.length}개 · 웨이퍼 ${allWaferIds.length}매 · 미할당 ${unassigned.length}매`,
    },
    {
      n: 2, title: '웨이퍼 그룹핑', done: sectionDone[1],
      summary: `그룹 ${groups.length}개 · 미할당 ${unassigned.length}매`,
    },
    {
      n: 3, title: '그룹별 조건 할당', done: sectionDone[2],
      summary: `조건 완료 ${readyGroups.length}/${groups.length} 그룹`,
    },
  ];
  const isNarrow = (n: number) => (pair === '12' ? n === 3 : n === 1);

  /* ---------- Lot 조회 ---------- */
  const queryLots = () => {
    const ids = [...new Set(lotInput.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
    const found = ids.map((id) => LOT_CATALOG[id]).filter(Boolean);
    const missing = ids.filter((id) => !LOT_CATALOG[id]);
    setLots(found);
    setNotFound(missing);
    setSelected(new Set());
    // 조회에서 빠진 Lot의 웨이퍼는 그룹에서도 정리한다
    const keep = new Set(found.flatMap((lot) => lot.slots.map((s) => wid(lot.id, s))));
    setGroups((prev) =>
      prev.map((g) => ({ ...g, waferIds: g.waferIds.filter((id) => keep.has(id)) })),
    );
    setMessage(
      found.length
        ? `Lot ${found.length}개, 웨이퍼 ${keep.size}매를 조회했습니다.`
        : '조회된 Lot이 없습니다. Lot ID를 확인해 주세요.',
    );
  };

  /* ---------- 웨이퍼 선택 ---------- */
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

  const onChipDown = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    if (e.shiftKey && lastClicked.current) {
      const { lotId } = parseWid(id);
      const lot = lots.find((l) => l.id === lotId);
      const last = parseWid(lastClicked.current);
      if (lot && last.lotId === lotId) {
        const [a, b] = [Math.min(last.slot, parseWid(id).slot), Math.max(last.slot, parseWid(id).slot)];
        applySelection(lot.slots.filter((s) => s >= a && s <= b).map((s) => wid(lotId, s)), 'add');
        return;
      }
    }
    const next = !selected.has(id);
    paintValue.current = next;
    setSelected((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(id); else copy.delete(id);
      return copy;
    });
    lastClicked.current = id;
  };
  const onChipEnter = (id: string, e: React.MouseEvent) => {
    if (e.buttons !== 1 || paintValue.current === null) return;
    setSelected((prev) => {
      if (prev.has(id) === paintValue.current) return prev;
      const copy = new Set(prev);
      if (paintValue.current) copy.add(id); else copy.delete(id);
      return copy;
    });
  };

  /* ---------- 그룹 조작 ---------- */
  const assignToGroup = (groupId: string, ids: string[]) => {
    if (!ids.length) return;
    // 다른 그룹 소속은 유지한 채 이 그룹에만 추가한다
    setGroups((prev) =>
      prev.map((g) =>
        g.id === groupId ? { ...g, waferIds: [...new Set([...g.waferIds, ...ids])] } : g,
      ),
    );
    setActiveGroupId(groupId);
    setSelected(new Set());
  };

  const createGroupFromSelection = () => {
    const ids = [...selected];
    const group: Group = {
      id: uid(),
      name: `그룹 ${groups.length + 1}`,
      color: groups.length % GROUP_COLORS.length,
      waferIds: [],
      step: '', pgm: '', points: [],
      temp: '25℃ 상온', voltage: 'VDD 0.75V', repeat: '1회',
      probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
    };
    setGroups((prev) => [...prev, { ...group, waferIds: ids }]);
    setActiveGroupId(group.id);
    setSelected(new Set());
    setMessage(`선택한 웨이퍼 ${ids.length}매로 새 그룹을 만들었습니다. 3번에서 측정 조건을 지정해 주세요.`);
  };

  const addEmptyGroup = () => {
    const group: Group = {
      id: uid(), name: `그룹 ${groups.length + 1}`,
      color: groups.length % GROUP_COLORS.length, waferIds: [],
      step: '', pgm: '', points: [],
      temp: '25℃ 상온', voltage: 'VDD 0.75V', repeat: '1회',
      probe: 'PC-N2P-A01', priority: '일반 (24h 이내)',
    };
    setGroups((prev) => [...prev, group]);
    setActiveGroupId(group.id);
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

  const updateGroup = (groupId: string, patch: Partial<Group>) =>
    setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, ...patch } : g)));

  const copyConditions = () => {
    if (!activeGroup || !copyTarget) return;
    const { step, pgm, points, temp, voltage, repeat, probe, priority } = activeGroup;
    updateGroup(copyTarget, { step, pgm, points: [...points], temp, voltage, repeat, probe, priority });
    const target = groups.find((g) => g.id === copyTarget);
    setMessage(`'${activeGroup.name}' 조건을 '${target?.name}' 그룹에 복사했습니다.`);
  };

  const lotBreakdown = (g: Group) => {
    const counts = new Map<string, number>();
    g.waferIds.forEach((id) => counts.set(parseWid(id).lotId, (counts.get(parseWid(id).lotId) ?? 0) + 1));
    return [...counts.entries()].map(([lot, n]) => `${lot} ${n}매`).join(' · ');
  };

  const stepOptions = Object.keys(STEP_CHAIN).map((s) => ({ value: s, label: s }));
  const pgmOptions = activeGroup?.step
    ? Object.keys(STEP_CHAIN[activeGroup.step]).map((p) => ({ value: p, label: p }))
    : [];
  const pointOptions =
    activeGroup?.step && activeGroup?.pgm
      ? STEP_CHAIN[activeGroup.step][activeGroup.pgm] ?? []
      : [];

  return (
    <div className="dc2-root">
      <div className="dc2-stack">
        {/* 1번 — Lot 조회와 웨이퍼 선택 */}
        <Card padding={0} variant="default"
          className={`dc2-section dc2-section-1 ${isNarrow(1) ? 'is-narrow' : ''}`}>
          <button type="button" className="dc2-strip" onClick={() => focusSection(1)}
            title="1번 Lot 조회 · 웨이퍼 선택 펼치기">
            <span className={`dc2-step-num ${sectionDone[0] ? 'is-done' : ''}`}>
              {sectionDone[0] ? <Check size={12} /> : 1}
            </span>
            <span className="dc2-strip-title">1번 Lot 조회 · 웨이퍼 선택</span>
            <span className="dc2-minimap">
              {lots.map((lot) => (
                <span key={lot.id} className="dc2-minimap-lot" title={lot.id}>
                  <span className="dc2-minimap-id">{lot.id}</span>
                  <span className="dc2-minimap-dots">
                    {lot.slots.map((slot) => {
                      const gs = groupsOf.get(wid(lot.id, slot)) ?? [];
                      return (
                        <span key={slot} className="dc2-mini-cell" title={gs.map((g) => g.name).join(' · ') || '미할당'}>
                          {gs.length === 0
                            ? <span className="dc2-mini-dot is-none" />
                            : gs.map((g) => <span key={g.id} className={`dc2-mini-dot dc2-dot-g${g.color}`} />)}
                        </span>
                      );
                    })}
                  </span>
                </span>
              ))}
            </span>
            <span className="dc2-strip-summary">{sections[0].summary}</span>
            <ChevronsRight size={14} className="dc2-rail-icon" />
          </button>

          <div className="dc2-panel">
            <div className="dc2-panel-head">
              <HStack gap={2} vAlign="center">
                <span className={`dc2-step-num ${sectionDone[0] ? 'is-done' : ''}`}>
                  {sectionDone[0] ? <Check size={12} /> : 1}
                </span>
                <Text type="supporting" weight="semibold">1번 Lot 조회 · 웨이퍼 선택</Text>
              </HStack>
              <HStack gap={2} vAlign="center">
                <Text type="supporting" color="secondary">
                  Lot {lots.length}개 · 웨이퍼 {allWaferIds.length}매 · 선택 {selected.size}매
                </Text>
                <button
                  type="button" className="dc2-collapse-btn"
                  onClick={() => narrowSection(1)}
                  title="1번 섹션 좁히고 2+3번 열기"
                >
                  <ChevronsLeft size={14} /> 좁히기
                </button>
              </HStack>
            </div>
            <div className="dc2-query">
              <TextArea
                label="Lot ID (쉼표 · 줄바꿈으로 복수 입력)"
                value={lotInput}
                onChange={setLotInput}
                placeholder={'예: N2P-2612-01, N2P-2612-02\n엑셀에서 붙여넣어도 됩니다'}
                rows={2}
                width="100%"
              />
              <HStack gap={2} vAlign="center">
                <Button size="sm" variant="primary" icon={<Search size={14} />} label="조회" onClick={queryLots} />
                <Text type="supporting" color="secondary">
                  샘플 Lot: N2P-2612-01/02/07, N3E-2612-08/09, HBM-2612-03
                </Text>
              </HStack>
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
                    <div className="dc2-chips" onMouseUp={() => { paintValue.current = null; }}>
                      {lot.slots.map((slot) => {
                        const id = wid(lot.id, slot);
                        const gs = groupsOf.get(id) ?? [];
                        const isSel = selected.has(id);
                        return (
                          <button
                            key={id}
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              const ids = isSel ? [...selected] : [id];
                              e.dataTransfer.setData('text/plain', JSON.stringify(ids));
                            }}
                            onMouseDown={(e) => onChipDown(id, e)}
                            onMouseEnter={(e) => onChipEnter(id, e)}
                            className={[
                              'dc2-chip',
                              gs.length ? 'is-assigned' : 'dc2-chip-none',
                              isSel ? 'is-selected' : '',
                            ].join(' ')}
                            title={gs.length ? `${lot.id} #${slot} — ${gs.map((g) => g.name).join(' · ')}` : `${lot.id} #${slot} — 미할당`}
                          >
                            <span>{slot}</span>
                            <span className="dc2-chip-dots">
                              {gs.map((g) => <span key={g.id} className={`dc2-chip-dot dc2-dot-g${g.color}`} />)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="dc2-assign">
              <Text type="supporting" weight="semibold">
                선택 {selected.size}매
              </Text>
              <Button
                size="sm" variant="primary" icon={<Plus size={14} />}
                label="새 그룹으로 묶기"
                isDisabled={selected.size === 0}
                onClick={createGroupFromSelection}
              />
              <Selector
                label="기존 그룹에 추가"
                size="sm"
                width={170}
                value={moveTarget}
                onChange={setMoveTarget}
                options={groups.map((g) => ({ value: g.id, label: g.name }))}
              />
              <Button
                size="sm" variant="secondary" label="추가"
                isDisabled={selected.size === 0 || !moveTarget}
                onClick={() => assignToGroup(moveTarget, [...selected])}
              />
              <Button
                size="sm" variant="ghost" label="모든 그룹에서 해제"
                isDisabled={selected.size === 0}
                onClick={unassignSelected}
              />
            </div>
            <Text type="supporting" color="secondary">
              한 웨이퍼가 여러 그룹에 속할 수 있습니다. 클릭·드래그 선택, Shift+클릭 범위 선택, 그룹 카드로 끌어다 놓으면 그 그룹에 추가됩니다.
            </Text>
          </div>
        </Card>

        <Card padding={0} variant="default"
          className={`dc2-section dc2-section-2 ${isNarrow(2) ? 'is-narrow' : ''}`}>
          <button type="button" className="dc2-strip" onClick={() => focusSection(2)}
            title="2번 웨이퍼 그룹핑">
            <span className={`dc2-step-num ${sectionDone[1] ? 'is-done' : ''}`}>
              {sectionDone[1] ? <Check size={12} /> : 2}
            </span>
            <span className="dc2-strip-title">2번 웨이퍼 그룹핑</span>
            <span className="dc2-strip-summary">{sections[1].summary}</span>
          </button>

          <div className="dc2-panel">
            <div className="dc2-panel-head">
              <HStack gap={2} vAlign="center">
                <span className={`dc2-step-num ${sectionDone[1] ? 'is-done' : ''}`}>
                  {sectionDone[1] ? <Check size={12} /> : 2}
                </span>
                <Text type="supporting" weight="semibold">2번 웨이퍼 그룹핑</Text>
              </HStack>
              <HStack gap={2} vAlign="center">
                <Text type="supporting" color="secondary">그룹 {groups.length}개</Text>
                {unassigned.length > 0 ? (
                  <Badge variant="orange" label={`미할당 ${unassigned.length}매`} />
                ) : (
                  <Badge variant="green" label="전 웨이퍼 할당" />
                )}
                <Button size="sm" variant="secondary" icon={<Plus size={14} />} label="그룹 추가" onClick={addEmptyGroup} />
              </HStack>
            </div>
            <div className="dc2-groups">
              {groups.map((g) => {
                const issues = groupIssues(g);
                return (
                  <div
                    key={g.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setActiveGroupId(g.id)}
                    onKeyDown={(e) => e.key === 'Enter' && setActiveGroupId(g.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      try {
                        assignToGroup(g.id, JSON.parse(e.dataTransfer.getData('text/plain')));
                      } catch { /* 드래그 데이터 없음 */ }
                    }}
                    className={`dc2-group dc2-group-g${g.color} ${g.id === activeGroup?.id ? 'is-active' : ''}`}
                  >
                    <div className="dc2-group-top">
                      <span className={`dc2-dot dc2-dot-g${g.color}`} />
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
                        type="button" className="dc2-icon-btn" aria-label="그룹 삭제"
                        onClick={(e) => { e.stopPropagation(); removeGroup(g.id); }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="dc2-group-lots">{lotBreakdown(g) || '웨이퍼를 선택해 묶어 주세요'}</div>
                    {g.step ? (
                      <div className="dc2-group-cond">
                        <span><em>스텝</em>{g.step}</span>
                        <span><em>PGM</em>{g.pgm || '미지정'}</span>
                        <span><em>Point</em>{g.points.length}개</span>
                        <span><em>조건</em>{g.temp} · {g.voltage}</span>
                      </div>
                    ) : (
                      <div className="dc2-group-cond dc2-cond-missing">측정 조건 미지정 — 눌러서 3번에서 지정해 주세요</div>
                    )}
                  </div>
                );
              })}
              {groups.length === 0 && (
                <Text type="supporting" color="secondary">
                  그룹이 없습니다. 웨이퍼를 선택해 새 그룹으로 묶어 주세요.
                </Text>
              )}
            </div>
          </div>
        </Card>

        <Card padding={0} variant="default"
          className={`dc2-section dc2-section-3 ${isNarrow(3) ? 'is-narrow' : ''}`}>
          <button type="button" className="dc2-strip" onClick={() => focusSection(3)}
            title="3번 그룹별 조건 할당 펼치기">
            <span className={`dc2-step-num ${sectionDone[2] ? 'is-done' : ''}`}>
              {sectionDone[2] ? <Check size={12} /> : 3}
            </span>
            <span className="dc2-strip-title">3번 그룹별 조건 할당</span>
            <span className="dc2-strip-groups">
              {groups.map((g) => (
                <span key={g.id} className="dc2-strip-group" title={`${g.name} — ${groupIssues(g).length === 0 ? '조건 완료' : groupIssues(g).join(' · ')}`}>
                  <span className={`dc2-dot dc2-dot-g${g.color}`} />
                  <span className="dc2-strip-group-name">{g.name}</span>
                  {groupIssues(g).length === 0
                    ? <Check size={12} className="dc2-strip-ok" />
                    : <AlertTriangle size={12} className="dc2-strip-warn" />}
                </span>
              ))}
            </span>
            <span className="dc2-progress" title={sections[2].summary}>
              <span className="dc2-progress-fill"
                style={{ width: `${groups.length ? (readyGroups.length / groups.length) * 100 : 0}%` }} />
            </span>
            <span className="dc2-strip-summary">{sections[2].summary}</span>
            <ChevronsLeft size={14} className="dc2-rail-icon" />
          </button>

          <div className="dc2-panel">
            <div className="dc2-panel-head">
              <HStack gap={2} vAlign="center">
                <span className={`dc2-step-num ${sectionDone[2] ? 'is-done' : ''}`}>
                  {sectionDone[2] ? <Check size={12} /> : 3}
                </span>
                <Text type="supporting" weight="semibold">3번 그룹 측정 조건</Text>
              </HStack>
              <HStack gap={2} vAlign="center">
                <Text type="supporting" color="secondary">
                  조건 완료 {readyGroups.length}/{groups.length} 그룹
                </Text>
                {activeGroup && (
                  <HStack gap={2} vAlign="center">
                    <span className={`dc2-dot dc2-dot-g${activeGroup.color}`} />
                    <Text type="supporting">{activeGroup.name} · {activeGroup.waferIds.length}매</Text>
                  </HStack>
                )}
                <button
                  type="button" className="dc2-collapse-btn"
                  onClick={() => narrowSection(3)}
                  title="3번 섹션 좁히고 1+2번 열기"
                >
                  좁히기 <ChevronsRight size={14} />
                </button>
              </HStack>
            </div>
            {activeGroup ? (
              <div className="dc2-inspector">
                <Selector
                  label="측정 스텝"
                  size="sm" width="100%"
                  value={activeGroup.step}
                  onChange={(step) => updateGroup(activeGroup.id, { step, pgm: '', points: [] })}
                  options={stepOptions}
                />
                <Selector
                  label="PGM"
                  size="sm" width="100%"
                  value={activeGroup.pgm}
                  onChange={(pgm) =>
                    updateGroup(activeGroup.id, {
                      pgm,
                      points: (STEP_CHAIN[activeGroup.step]?.[pgm] ?? []).slice(0, 2),
                    })
                  }
                  options={pgmOptions}
                />
                <VStack gap={1}>
                  <Text type="supporting" weight="semibold">
                    측정 Point {activeGroup.points.length > 0 && `(${activeGroup.points.length}개 선택)`}
                  </Text>
                  {pointOptions.length === 0 ? (
                    <Text type="supporting" color="secondary">
                      측정 스텝과 PGM을 먼저 지정해 주세요.
                    </Text>
                  ) : (
                    <div className="dc2-points">
                      {pointOptions.map((point) => {
                        const on = activeGroup.points.includes(point);
                        return (
                          <button
                            key={point} type="button"
                            className={`dc2-point ${on ? 'is-on' : ''}`}
                            onClick={() =>
                              updateGroup(activeGroup.id, {
                                points: on
                                  ? activeGroup.points.filter((p) => p !== point)
                                  : [...activeGroup.points, point],
                              })
                            }
                          >
                            {on && <Check size={12} />}
                            {point}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </VStack>
                <div className="dc2-cond-grid">
                  <Selector
                    label="Test 온도" size="sm" width="100%"
                    value={activeGroup.temp}
                    onChange={(temp) => updateGroup(activeGroup.id, { temp })}
                    options={['-40℃ 저온', '25℃ 상온', '85℃ 고온', '125℃ 고온'].map((v) => ({ value: v, label: v }))}
                  />
                  <Selector
                    label="Test 전압" size="sm" width="100%"
                    value={activeGroup.voltage}
                    onChange={(voltage) => updateGroup(activeGroup.id, { voltage })}
                    options={['VDD 0.65V', 'VDD 0.75V', 'VDD 0.85V', 'VDD ±10% 스윕'].map((v) => ({ value: v, label: v }))}
                  />
                  <Selector
                    label="반복 측정" size="sm" width="100%"
                    value={activeGroup.repeat}
                    onChange={(repeat) => updateGroup(activeGroup.id, { repeat })}
                    options={['1회', '2회', '3회'].map((v) => ({ value: v, label: v }))}
                  />
                </div>
                <div className="dc2-cond-grid dc2-cond-grid-2">
                  <Selector
                    label="프로브카드" size="sm" width="100%"
                    value={activeGroup.probe}
                    onChange={(probe) => updateGroup(activeGroup.id, { probe })}
                    options={['PC-N2P-A01', 'PC-N3E-B02', 'PC-HBM4-C01'].map((v) => ({ value: v, label: v }))}
                  />
                  <Selector
                    label="우선순위" size="sm" width="100%"
                    value={activeGroup.priority}
                    onChange={(priority) => updateGroup(activeGroup.id, { priority })}
                    options={['일반 (24h 이내)', '긴급 Hot (8h 이내)', 'Super Hot (즉시 투입)'].map((v) => ({ value: v, label: v }))}
                  />
                </div>
                {groupIssues(activeGroup).length > 0 && (
                  <div className="dc2-issues">
                    <AlertTriangle size={14} />
                    <span>{groupIssues(activeGroup).join(' · ')}</span>
                  </div>
                )}
                <div className="dc2-copy">
                  <Selector
                    label="이 조건을 복사할 그룹"
                    size="sm" width={190}
                    value={copyTarget}
                    onChange={setCopyTarget}
                    options={groups.filter((g) => g.id !== activeGroup.id).map((g) => ({ value: g.id, label: g.name }))}
                  />
                  <Button
                    size="sm" variant="secondary" icon={<Copy size={14} />}
                    label="조건 복사"
                    isDisabled={!copyTarget || !activeGroup.step}
                    onClick={copyConditions}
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
            ) : (
              <Text type="supporting" color="secondary">그룹을 먼저 만들어 주세요.</Text>
            )}
          </div>
        </Card>
      </div>

      {/* ④ 하단 도크 — 요약과 제출 */}
      <div className="dc2-dock">
        <Layers size={16} className="dc2-dock-icon" />
        <Badge variant="neutral" label="샘플 데이터" />
        <span>
          Lot {lots.length}개 · 웨이퍼 {allWaferIds.length}매 중 할당 {assignedCount}매
          {overlapCount > 0 && <> (그룹 합계 {groupWaferTotal}매 · 중복 소속 {overlapCount}매)</>}
          {unassigned.length > 0 && <strong className="dc2-warn"> · 미할당 {unassigned.length}매</strong>}
          {' '}· 그룹 {groups.length}개 ({readyGroups.length}개 완료)
        </span>
        <span className="dc2-flow-spacer" />
        {message && <span className="dc2-message">{message}</span>}
        <Button
          size="sm" variant="secondary" label="임시저장"
          onClick={() => setMessage('임시저장했습니다. (샘플 화면이라 실제로 저장되지는 않습니다)')}
        />
        <Button
          size="sm" variant="primary" label="측정의뢰 제출"
          isDisabled={!canSubmit}
          onClick={() => setSubmitOpen(true)}
        />
      </div>

      <Dialog isOpen={submitOpen} onOpenChange={setSubmitOpen} width={720} purpose="info">
        <Layout
          defaultHasDividers
          header={<DialogHeader title="측정의뢰 제출 확인" onOpenChange={setSubmitOpen} />}
          content={
            <LayoutContent>
              <VStack gap={2}>
                <Text type="supporting">
                  Lot {lots.length}개 · 웨이퍼 {allWaferIds.length}매(그룹 합계 {groupWaferTotal}매{overlapCount > 0 ? `, 중복 소속 ${overlapCount}매 포함` : ''}) · 그룹 {groups.length}개로 제출합니다.
                </Text>
                {groups.map((g) => (
                  <div key={g.id} className="dc2-submit-row">
                    <span className={`dc2-dot dc2-dot-g${g.color}`} />
                    <strong>{g.name}</strong>
                    <span>{g.waferIds.length}매</span>
                    <span className="dc2-submit-cond">
                      {g.step} · {g.pgm} · Point {g.points.length}개 · {g.temp} · {g.voltage} · {g.repeat}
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
