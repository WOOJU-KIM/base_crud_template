import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout, LayoutContent, LayoutFooter, LayoutHeader } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { Token } from '@astryxdesign/core/Token';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Popover } from '@astryxdesign/core/Popover';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Banner } from '@astryxdesign/core/Banner';
import { Divider } from '@astryxdesign/core/Divider';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { VirtualTable } from './VirtualTable';
import { useSelectedChipScroll } from './useSelectedChipScroll';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Plus,
  Copy,
  Trash2,
  Sparkles,
  PanelRightOpen,
  RotateCcw,
  Upload,
  ClipboardPaste,
  FileSpreadsheet,
  Undo2,
  Lock,
  Download,
} from 'lucide-react';
import { buildLockMap, lockMapKey } from '../changeSetEngine';
import { computeMultiRowSelection } from '../rowSelection';
import {
  downloadImportTemplate,
  mergeDutImport,
  type ImportMode,
  type ImportValidationResult,
} from '../importEngine';
import { SmartImportDialog } from './SmartImportDialog';
import { downloadTestPlanExcel } from '../exportEngine';
import { ErrorDetailDialog, type ErrorDetailTarget } from './ErrorDetailDialog';
import { ScopeQueryBar } from './ScopeQueryBar';
import {
  fillMissingSpecDefaults,
  getItemsOfType,
  getPinSlots,
  getPolarityOptions,
  getSpecFieldsForDut,
  getSubtypeOptions,
  nextUid,
  splitList,
} from '../engine';
import type {
  ApprovalLock,
  BuildPlanResult,
  PartCompareResponse,
  PartMasterRecord,
  PlanErrorMeta,
  ProcessRecord,
  TpDut,
  TpSpec,
  TpState,
} from '../types';

export interface DutSpecTabProps {
  state: TpState;
  plan: BuildPlanResult;
  excelModeGlobal: boolean;
  locks?: ApprovalLock[];
  processes?: ProcessRecord[];
  parts?: PartMasterRecord[];
  /** 아래 테이블에 조회돼 있는 대상(applied) — 조회 전이면 null, 표는 틀만 있고 비어 있다 */
  selectedPartId?: string | null;
  /** 셀렉터의 공법 조회 조건(pending) */
  pendingProcessId?: string | null;
  /** 셀렉터의 대상 조회 조건(pending) — 조회 버튼을 눌러야 applied가 된다 */
  pendingPartId?: string | null;
  onPendingProcessChange?: (processId: string) => void;
  onPendingPartChange?: (partId: string) => void;
  onQueryScope?: () => void | Promise<void>;
  onCreatePartMaster?: (payload: {
    process_id: string;
    part_code: string;
    source_part_id: string;
    memo?: string;
  }) => Promise<void>;
  onCreateProcess?: (payload: {
    process_id: string;
    process_desc?: string;
  }) => Promise<void>;
  onOpenApprovalRequest?: (requestId: number) => void;
  /** 오류 모달 '수정하러 가기' → 기준정보 화면·탭·행으로 이동 */
  onOpenMaster?: (
    section: 'type' | 'category' | 'algorithm',
    key: string
  ) => void;
  onUpdateDuts: (updater: (prev: TpDut[]) => TpDut[]) => void;
  onUpdateSpecs: (updater: (prev: TpSpec[]) => TpSpec[]) => void;
}

/**
 * 상세편집 category 쉼표 직접 입력 — 아래 ON/OFF 토글과 양방향 싱크.
 * 입력 중 쉼표·공백이 사라지지 않도록 표시 텍스트는 로컬로 들고,
 * 토글·type 변경 같은 외부 변경이 오면 표시를 다시 맞춘다.
 */
function CategoryCommaInput({
  value,
  isDisabled,
  onChange,
}: {
  value: string;
  isDisabled?: boolean;
  onChange: (items: string) => void;
}) {
  const [text, setText] = useState(() => splitList(value).join(', '));
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setText(splitList(value).join(', '));
    }
  }, [value]);
  return (
    <TextInput
      label="category 직접 입력 (쉼표 구분)"
      size="sm"
      isDisabled={isDisabled}
      placeholder="예: VT, IOFF, SS"
      value={text}
      onChange={(v) => {
        setText(v);
        const stored = splitList(v).join(',');
        lastEmitted.current = stored;
        onChange(stored);
      }}
    />
  );
}

type DutViewMode = 'click-edit' | 'inline-form' | 'excel';
type DutRow = TpDut & { rowNum: number } & Record<string, unknown>;
type SpecRow = TpSpec & { rowNum: number } & Record<string, unknown>;

/**
 * ① 모듈·DUT·스펙 (Pure Meta Astryx)
 * - 기본('클릭 편집'): 평소엔 입력창 없이 깨끗한 텍스트 표로 눈이 편하고, 클릭한 1개 셀에서만
 *   실수를 방지하는 구조화된 입력 UI(Selector / 핀·스펙 가이드 Popover / ON·OFF Switch)가 열림.
 * - 필요 시 상단 토글로 '전체 입력 폼' 또는 '엑셀 보기'로 즉시 전환 가능.
 */
export function DutSpecTab({
  state,
  plan,
  excelModeGlobal,
  locks,
  processes = [],
  parts = [],
  selectedPartId,
  pendingProcessId,
  pendingPartId,
  onPendingProcessChange,
  onPendingPartChange,
  onQueryScope,
  onCreatePartMaster,
  onCreateProcess,
  onOpenApprovalRequest,
  onOpenMaster,
  onUpdateDuts,
  onUpdateSpecs,
}: DutSpecTabProps) {
  const toast = useToast();
  const lockMap = useMemo(() => buildLockMap(locks ?? []), [locks]);
  const [selectedDutId, setSelectedDutId] = useState<string>(
    state.duts[0]?.id ?? ''
  );
  const [selectedDutIds, setSelectedDutIds] = useState<Set<string>>(() =>
    state.duts[0]?.id ? new Set([state.duts[0].id]) : new Set()
  );
  const selectedDutIdsRef = useRef(selectedDutIds);
  selectedDutIdsRef.current = selectedDutIds;
  const selectedDutIdRef = useRef(selectedDutId);
  selectedDutIdRef.current = selectedDutId;

  // Prune stale IDs after DB hydration or deletion
  useEffect(() => {
    const valid = new Set(state.duts.map((d) => d.id));
    setSelectedDutIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    if (selectedDutId && !valid.has(selectedDutId)) {
      setSelectedDutId(state.duts[0]?.id ?? '');
    }
  }, [state.duts, selectedDutId]);
  const [viewMode, setViewMode] = useState<DutViewMode>('click-edit');
  const [activeCell, setActiveCell] = useState<string | null>(null);
  const [excelLocalS, setExcelLocalS] = useState(false);

  // Filters & variant UI states
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const typeFilterRowRef = useSelectedChipScroll([filterType, onlyErrors]);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [errorDetailRef, setErrorDetailRef] = useState<{
    dutId: string;
    focusMeasCode?: string;
  } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<'paste' | 'file'>('paste');
  const [importPasteText, setImportPasteText] = useState('');
  const [undoDutsSnapshot, setUndoDutsSnapshot] = useState<TpDut[] | null>(null);

  // Process ID -> 기본 / Part Master 실제 DB 연동 상태 + 복제/생성/비교 모달
  // 조회 전(selectedPartId 없음)에는 어떤 대상도 선택된 것으로 보지 않는다
  const hasQueriedScope = !!selectedPartId;
  const selectedPart = useMemo(
    () => parts.find((p) => p.part_id === selectedPartId) ?? null,
    [parts, selectedPartId]
  );
  const selectedProcessId = selectedPart?.process_id ?? pendingProcessId ?? '';

  const partsOfSelectedProcess = useMemo(
    () => parts.filter((p) => p.process_id === selectedProcessId),
    [parts, selectedProcessId]
  );

  // 외부 기준 DB(PROCESS_ID, PART_MASTER 컬럼 보유 테이블) DISTINCT 조회 원본 샘플
  // (사내 백엔드 연동 시 이 배열만 API 응답으로 교체하면, 아래 로직이 공법별 '기본 (표준)' 행을 자동 합성함)
  const EXTERNAL_RAW_ROWS = useMemo(
    () => [
      { process_id: 'N2_LOGIC', part_code: 'PART_A_LP' },
      { process_id: 'N2_LOGIC', part_code: 'PART_B_HP' },
      { process_id: 'N2_LOGIC', part_code: 'PART_C_ULP' },
      { process_id: 'N3E_MOBILE', part_code: 'PART_M1_AP' },
      { process_id: 'N3E_MOBILE', part_code: 'PART_M2_MODEM' },
      { process_id: 'SF4X_AUTO', part_code: 'PART_AU_MCU' },
      { process_id: 'N2P_HPC', part_code: 'PART_H1_GPU' },
      { process_id: 'SF2Z_BSPDN', part_code: 'PART_Z1_SOC' },
    ],
    []
  );

  // 각 DISTINCT PROCESS_ID마다 '기본 (표준)'(__BASE__) 행을 1개씩 자동 보장하여 추가 선택 단계에서 기본을 직접 추가 가능
  const EXTERNAL_MASTER_ROWS = useMemo(() => {
    const out: Array<{
      process_id: string;
      part_code: string;
      part_label: string;
      isBase: boolean;
    }> = [];
    const seenProcs = new Set<string>();
    const seenPairs = new Set<string>();
    for (const r of EXTERNAL_RAW_ROWS) {
      const pid = r.process_id.trim();
      const pcode = r.part_code.trim();
      if (!pid) continue;
      if (!seenProcs.has(pid)) {
        seenProcs.add(pid);
        out.push({
          process_id: pid,
          part_code: '__BASE__',
          part_label: '기본 (표준)',
          isBase: true,
        });
      }
      if (pcode && pcode !== '__BASE__') {
        const pairKey = `${pid}::${pcode}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          out.push({
            process_id: pid,
            part_code: pcode,
            part_label: pcode,
            isBase: false,
          });
        }
      }
    }
    return out;
  }, [EXTERNAL_RAW_ROWS]);

  // 공법+대상 추가 (외부 DB DISTINCT 선택) Dialog 상태
  const [addMasterOpen, setAddMasterOpen] = useState(false);
  const [extSearch, setExtSearch] = useState('');
  const [extProcFilter, setExtProcFilter] = useState('ALL');
  const [extOnlyUnregistered, setExtOnlyUnregistered] = useState(true);
  const [extSelectedKey, setExtSelectedKey] = useState('');
  const [extCloneSourceId, setExtCloneSourceId] = useState('');
  const [addingMaster, setAddingMaster] = useState(false);
  const [addMasterErr, setAddMasterErr] = useState('');

  // 기본과 비교 Dialog 상태
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareResult, setCompareResult] = useState<PartCompareResponse | null>(null);
  const [compareErr, setCompareErr] = useState('');

  const registeredPartIds = useMemo(
    () => new Set(parts.map((p) => p.part_id)),
    [parts]
  );

  const extDistinctProcs = useMemo(() => {
    const set = new Set(EXTERNAL_MASTER_ROWS.map((r) => r.process_id));
    return [
      { value: 'ALL', label: '전체 공법' },
      ...Array.from(set).map((pid) => ({ value: pid, label: pid })),
    ];
  }, [EXTERNAL_MASTER_ROWS]);

  const extFilteredRows = useMemo(() => {
    const q = extSearch.trim().toLowerCase();
    return EXTERNAL_MASTER_ROWS.map((r) => {
      const partId = `${r.process_id}::${r.part_code}`;
      const isRegistered = registeredPartIds.has(partId);
      return {
        id: partId,
        ...r,
        isRegistered,
      };
    }).filter((r) => {
      if (extProcFilter !== 'ALL' && r.process_id !== extProcFilter) return false;
      if (extOnlyUnregistered && r.isRegistered) return false;
      if (q) {
        const hay = `${r.process_id} ${r.part_label} ${r.part_code}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [EXTERNAL_MASTER_ROWS, extOnlyUnregistered, extProcFilter, extSearch, registeredPartIds]);

  const extSelectedRow = useMemo(
    () => extFilteredRows.find((r) => r.id === extSelectedKey) ?? null,
    [extFilteredRows, extSelectedKey]
  );

  const cloneSourceOptions = useMemo(() => {
    const list = parts.map((p) => ({
      value: p.part_id,
      label: `${p.process_id} / ${p.part_label} (${p.dut_count} DUT)`,
    }));
    return list;
  }, [parts]);

  const handleOpenAddMaster = () => {
    setExtSearch('');
    setExtProcFilter('ALL');
    setExtOnlyUnregistered(true);
    setExtSelectedKey('');
    const basePart = partsOfSelectedProcess.find((p) => p.is_base) ?? selectedPart ?? parts[0];
    setExtCloneSourceId(basePart?.part_id ?? selectedPartId ?? parts[0]?.part_id ?? '');
    setAddMasterErr('');
    setAddMasterOpen(true);
  };

  const handleConfirmAddMaster = async () => {
    if (!extSelectedRow) return;
    setAddingMaster(true);
    setAddMasterErr('');
    try {
      const procExists = processes.some((p) => p.process_id === extSelectedRow.process_id);
      if (!procExists && onCreateProcess) {
        await onCreateProcess({
          process_id: extSelectedRow.process_id,
          process_desc: '',
        });
      }
      if (extSelectedRow.part_code !== '__BASE__' && onCreatePartMaster) {
        await onCreatePartMaster({
          process_id: extSelectedRow.process_id,
          part_code: extSelectedRow.part_code,
          source_part_id: extCloneSourceId || `${extSelectedRow.process_id}::__BASE__`,
          memo: '',
        });
      }
      setAddMasterOpen(false);
    } catch (e) {
      setAddMasterErr(e instanceof Error ? e.message : String(e));
    } finally {
      setAddingMaster(false);
    }
  };

  const handleOpenCompareWithBase = async () => {
    if (!selectedPart || selectedPart.is_base) return;
    const basePart = partsOfSelectedProcess.find((p) => p.is_base);
    if (!basePart) return;
    setCompareOpen(true);
    setCompareLoading(true);
    setCompareErr('');
    setCompareResult(null);
    try {
      const qs = new URLSearchParams({
        base_part_id: basePart.part_id,
        target_part_id: selectedPart.part_id,
      });
      const res = await fetch(`/api/testplan/parts/compare?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setCompareResult(data as PartCompareResponse);
    } catch (e) {
      setCompareErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCompareLoading(false);
    }
  };

  const lockedModules = useMemo(
    () =>
      new Set(
        (locks ?? [])
          .filter((lk) => lk.entity_type === 'module')
          .map((lk) => lk.entity_key)
      ),
    [locks]
  );

  // 입력창 외 영역에 Ctrl+V 시 스마트 가져오기 모달 자동 오픈 (Type 미선택 전체 모듈 포함)
  useEffect(() => {
    if (importOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName?.toUpperCase() ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }
      const txt = e.clipboardData?.getData('text/plain') ?? '';
      if (!txt.trim()) return;
      e.preventDefault();
      setImportSource('paste');
      setImportPasteText(txt);
      setImportOpen(true);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [filterType, importOpen]);

  const handleApplyDutImport = (
    result: ImportValidationResult<TpDut>,
    mode: ImportMode,
    skipErrorRows: boolean
  ) => {
    setUndoDutsSnapshot(state.duts);
    const merged = mergeDutImport(
      state.duts,
      filterType,
      result,
      mode,
      skipErrorRows,
      lockedModules
    );
    onUpdateDuts(() => merged.next);
    toast({
      body: `[${filterType === 'ALL' ? '전체 모듈' : filterType}] 가져오기 완료 — 추가 ${merged.added}건, 덮어쓰기 ${merged.updated}건${
        merged.skipped > 0 ? `, 오류·잠금 제외 ${merged.skipped}건` : ''
      }`,
    });
  };

  const effectiveMode: DutViewMode = excelModeGlobal ? 'excel' : viewMode;
  const isExcelD = effectiveMode === 'excel';
  const isClickEdit = effectiveMode === 'click-edit';
  const isExcelS = excelModeGlobal || excelLocalS;


  // Dynamic column widths & uniform label-safe input widths for inline-form mode
  const { pinsColWidth, specsColWidth, catsColWidth, maxPinCount, inlinePinW, inlineSpecW } = useMemo(() => {
    let maxP = 1;
    let maxS = 1;
    let maxC = 1;
    let maxPLabel = 6;
    let maxSLabel = 10;
    for (const d of state.duts) {
      const pSlots = getPinSlots(state, d.type).slots;
      const sFields = getSpecFieldsForDut(state, d);
      const cLen = getItemsOfType(state, d.type).length;
      if (pSlots.length > maxP) maxP = pSlots.length;
      if (sFields.length > maxS) maxS = sFields.length;
      if (cLen > maxC) maxC = cLen;
      for (const s of pSlots) {
        if (s.length > maxPLabel) maxPLabel = s.length;
      }
      for (const f of sFields) {
        const lbl = `${f.name}${f.unit ? `(${f.unit})` : ''}`;
        if (lbl.length > maxSLabel) maxSLabel = lbl.length;
      }
    }
    const pinW = Math.max(96, Math.ceil(maxPLabel * 9 + 24));
    const specW = Math.max(122, Math.ceil(maxSLabel * 8.5 + 26));
    return {
      maxPinCount: maxP,
      inlinePinW: pinW,
      inlineSpecW: specW,
      pinsColWidth: maxP * (pinW + 6) + 24,
      specsColWidth: maxS * (specW + 6) + 24,
      catsColWidth: Math.max(160, maxC * 94 + 24),
    };
  }, [state]);

  const typeOptions = useMemo(
    () => state.types.map((t) => ({ value: t.type, label: t.type })),
    [state.types]
  );

  // DB 모듈 마스터 연동 대비: 기존 모듈 + 등록 가능 모듈 후보 리스트
  const moduleOptions = useMemo(() => {
    const set = new Set<string>([
      'TEG_M01',
      'TEG_M02',
      'TEG_M03',
      'TEG_M04',
      'TEG_M05',
    ]);
    for (const d of state.duts) {
      const m = (d.module ?? '').trim();
      if (m) set.add(m);
    }
    return Array.from(set)
      .sort()
      .map((m) => ({
        value: m,
        label: lockMap.has(lockMapKey('module', m)) ? `${m} (결재중)` : m,
      }));
  }, [lockMap, state.duts]);

  const checkModuleLock = (modName: string, actionLabel: string): boolean => {
    const lk = lockMap.get(lockMapKey('module', (modName ?? '').trim()));
    if (lk) {
      toast({
        body: `'${modName}' 모듈은 결재중(#${lk.request_id} · ${lk.locked_by})이어서 ${actionLabel}할 수 없습니다.`,
      });
      return true;
    }
    return false;
  };

  const patchDut = (id: string, patch: Partial<TpDut>) => {
    const cur = state.duts.find((d) => d.id === id);
    if (cur && checkModuleLock(cur.module, '수정')) return;
    if (patch.module && cur && patch.module !== cur.module) {
      if (checkModuleLock(patch.module, '이동')) return;
    }
    onUpdateDuts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, ...patch } : d))
    );
  };

  const handleAddDut = (position: 'below' | 'bottom') => {
    const fetType =
      state.types.find((t) => t.type === 'FET') ?? state.types[0];
    const defaultType = fetType?.type ?? 'FET';
    const defaultCats = fetType?.categories ?? '';

    // 추가 대상 Module: 선택 행(아래에 추가) 또는 마지막 행(맨 아래 추가)의 모듈.
    let targetMod: string;
    if (position === 'below') {
      const refDut = state.duts.find((d) => d.id === selectedDutId);
      const refMod = (refDut?.module ?? '').trim();
      // 전체 DUT 보기에서는 선택 행 모듈이 결재중이면 모듈명을 비워 새 모듈로 추가 허용
      targetMod =
        refMod && !lockMap.has(lockMapKey('module', refMod)) ? refMod : '';
    } else {
      // 맨 아래 행 추가: 마지막 행 모듈이 잠겨있으면 새 모듈로 비워서 추가
      const lastMod = (state.duts[state.duts.length - 1]?.module ?? '').trim();
      targetMod =
        lastMod && !lockMap.has(lockMapKey('module', lastMod)) ? lastMod : '';
    }

    const slotCount = getPinSlots(state, defaultType).slots.length;
    const newDut: TpDut = {
      id: nextUid('dut'),
      module: targetMod,
      dut: '',
      group: '',
      type: defaultType,
      subtype: 'DEFAULT',
      pins: Array.from({ length: slotCount }, () => ''),
      items: defaultCats,
      specValues: {},
      rev_no: 0,
    };
    newDut.specValues = fillMissingSpecDefaults(state, newDut);
    onUpdateDuts((prev) => {
      if (position === 'below') {
        const idx = prev.findIndex((d) => d.id === selectedDutId);
        if (idx >= 0) {
          return [...prev.slice(0, idx + 1), newDut, ...prev.slice(idx + 1)];
        }
      }
      return [...prev, newDut];
    });
    setSelectedDutId(newDut.id);
    setSelectedDutIds(new Set([newDut.id]));
    if (isClickEdit) {
      setActiveCell(targetMod ? `${newDut.id}::dut` : `${newDut.id}::module`);
    }
    toast({
      body:
        position === 'below'
          ? '현재 행 아래에 새 DUT(FET)를 추가했습니다.'
          : '맨 아래 행에 새 DUT(FET)를 추가했습니다.',
    });
  };

  const handleCopyDut = (position: 'below' | 'bottom') => {
    const targets = state.duts.filter((d) =>
      selectedDutIds.size > 0 ? selectedDutIds.has(d.id) : d.id === selectedDutId
    );
    const list = targets.length > 0 ? targets : state.duts[0] ? [state.duts[0]] : [];
    if (list.length === 0) return;
    for (const t of list) {
      if (checkModuleLock(t.module, '복사')) return;
    }
    const copies: TpDut[] = list.map((t) => ({
      ...t,
      id: nextUid('dut'),
      dut: `${t.dut}_COPY`,
      pins: [...t.pins],
      specValues: { ...t.specValues },
      rev_no: 0,
    }));
    const anchorId = list[list.length - 1].id;
    onUpdateDuts((prev) => {
      if (position === 'below') {
        const idx = prev.findIndex((d) => d.id === anchorId);
        if (idx >= 0) {
          return [...prev.slice(0, idx + 1), ...copies, ...prev.slice(idx + 1)];
        }
      }
      return [...prev, ...copies];
    });
    setSelectedDutId(copies[0].id);
    setSelectedDutIds(new Set(copies.map((c) => c.id)));
    toast({
      body:
        copies.length === 1
          ? position === 'below'
            ? `DUT [${list[0].dut}]를 현재 행 아래에 복사했습니다.`
            : `DUT [${list[0].dut}]를 맨 아래 행에 복사했습니다.`
          : `${copies.length}개 DUT를 ${
              position === 'below' ? '현재 행 아래' : '맨 아래 행'
            }에 복사했습니다.`,
    });
  };

  const handleDeleteDut = () => {
    const targetIds =
      selectedDutIds.size > 0
        ? selectedDutIds
        : selectedDutId
        ? new Set([selectedDutId])
        : new Set<string>();
    if (targetIds.size === 0) return;
    const targets = state.duts.filter((d) => targetIds.has(d.id));
    for (const cur of targets) {
      if (checkModuleLock(cur.module, '삭제')) return;
    }
    const hasMarked = targets.some((t) => t._pendingDelete);
    const nextFlag = !hasMarked;
    onUpdateDuts((prev) =>
      prev.map((d) =>
        targetIds.has(d.id)
          ? nextFlag
            ? { ...d, _pendingDelete: true }
            : d._pendingDelete
            ? { ...d, _pendingDelete: false }
            : d
          : d
      )
    );
    toast({
      body: nextFlag
        ? targets.length > 1
          ? `${targets.length}개 DUT를 삭제 예정으로 표시했습니다. (결재 승인 시 반영)`
          : '삭제 예정으로 표시했습니다. (결재 승인 시 반영)'
        : '선택된 삭제 예정 표시를 취소했습니다.',
    });
  };

  const handleAddSpec = () => {
    const rec: TpSpec = {
      id: nextUid('spec'),
      name: `spec_${state.specs.length + 1}`,
      unit: 'V',
      def: '1',
    };
    onUpdateSpecs((prev) => [...prev, rec]);
  };

  const dutRows: DutRow[] = useMemo(() => {
    // 조회 전에는 표 틀(헤더)만 있고 데이터 행은 없다
    if (!hasQueriedScope) return [];
    const q = searchQuery.trim().toLowerCase();
    return state.duts
      .map((d, idx) => ({ ...d, rowNum: idx + 1 }))
      .filter((d) => {
        if (filterType !== 'ALL' && d.type !== filterType) return false;
        if (onlyErrors) {
          const info = plan.dutInfoMap[d.id];
          if (!info || (info.errs.length === 0 && info.errorRowCount === 0)) {
            return false;
          }
        }
        if (q) {
          const hay = `${d.module} ${d.dut} ${d.group} ${d.type} ${d.subtype} ${d.items}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [filterType, hasQueriedScope, onlyErrors, plan.dutInfoMap, searchQuery, state.duts]);

  const typeCounts = useMemo(() => {
    if (!hasQueriedScope) return [] as Array<[string, number]>;
    const m = new Map<string, number>();
    for (const d of state.duts) {
      const k = d.type || '(미지정)';
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    // Type 필터 칩: 전체 type → 오류 DUT만 → Type별 칩 abc 순서
    return Array.from(m.entries()).sort(([a], [b]) =>
      a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
    );
  }, [hasQueriedScope, state.duts]);

  const openErrorDetail = (dutId: string, focusMeasCode?: string) => {
    setSelectedDutId(dutId);
    setErrorDetailRef({ dutId, focusMeasCode });
  };

  const errorDetailTarget = useMemo<ErrorDetailTarget | null>(() => {
    if (!errorDetailRef) return null;
    const dut = state.duts.find((d) => d.id === errorDetailRef.dutId);
    if (!dut) return null;

    if (errorDetailRef.focusMeasCode) {
      const row = plan.rows.find(
        (r) => r.dutId === dut.id && r.meas_code === errorDetailRef.focusMeasCode
      );
      if (row) {
        return {
          dut,
          errors: [...row.errs],
          errMeta: [...row.errMeta],
          focusMeasCode: row.meas_code,
        };
      }
    }

    const errors: string[] = [];
    const errMeta: PlanErrorMeta[] = [];
    const addErrors = (messages: string[], metas: PlanErrorMeta[]) => {
      for (const message of messages) {
        if (!errors.includes(message)) errors.push(message);
      }
      for (const meta of metas) {
        const exists = errMeta.some(
          (m) =>
            m.message === meta.message &&
            m.scope === meta.scope &&
            m.category === meta.category &&
            m.algorithm === meta.algorithm &&
            m.field === meta.field
        );
        if (!exists) errMeta.push(meta);
      }
    };
    const info = plan.dutInfoMap[dut.id];
    if (info) addErrors(info.errs, info.errMeta);
    for (const row of plan.rows) {
      if (row.dutId === dut.id) addErrors(row.errs, row.errMeta);
    }
    return { dut, errors, errMeta };
  }, [errorDetailRef, plan.dutInfoMap, plan.rows, state.duts]);

  const errorDutCount = useMemo(
    () =>
      !hasQueriedScope
        ? 0
        : state.duts.filter((d) => {
            const info = plan.dutInfoMap[d.id];
            return Boolean(info && (info.errs.length > 0 || info.errorRowCount > 0));
          }).length,
    [hasQueriedScope, plan.dutInfoMap, state.duts]
  );

  // 상태 배지용 오류 건수 — 오류 모달 목록과 같은 기준(DUT 오류 + 플랜 행 오류, 중복 제거)
  const errorCountByDut = useMemo(() => {
    const sets = new Map<string, Set<string>>();
    const add = (dutId: string, messages: string[]) => {
      if (messages.length === 0) return;
      let set = sets.get(dutId);
      if (!set) {
        set = new Set<string>();
        sets.set(dutId, set);
      }
      for (const message of messages) set.add(message);
    };
    for (const [dutId, info] of Object.entries(plan.dutInfoMap)) {
      add(dutId, info.errs);
    }
    for (const row of plan.rows) add(row.dutId, row.errs);
    const counts = new Map<string, number>();
    for (const [dutId, set] of sets) counts.set(dutId, set.size);
    return counts;
  }, [plan.dutInfoMap, plan.rows]);

  const typeErrorSet = useMemo(() => {
    const s = new Set<string>();
    for (const d of state.duts) {
      const info = plan.dutInfoMap[d.id];
      if (info && (info.errs.length > 0 || info.errorRowCount > 0)) {
        s.add(d.type);
      }
    }
    return s;
  }, [plan.dutInfoMap, state.duts]);

  const selectedDut = useMemo(
    () =>
      hasQueriedScope
        ? state.duts.find((d) => d.id === selectedDutId) ?? state.duts[0] ?? null
        : null,
    [hasQueriedScope, selectedDutId, state.duts]
  );

  const selectedDutPlanRows = useMemo(
    () => (selectedDut ? plan.rows.filter((r) => r.dutId === selectedDut.id) : []),
    [plan.rows, selectedDut]
  );

  const passPctRaw =
    plan.rows.length > 0 ? (plan.okCount / plan.rows.length) * 100 : 100;
  const passPctRounded = Math.round(passPctRaw * 10) / 10;
  const passPct =
    plan.errCount > 0 ? Math.min(passPctRounded, 99.9) : passPctRounded;

  const hasActiveFilter =
    filterType !== 'ALL' ||
    onlyErrors ||
    searchQuery.trim().length > 0;

  const clearAllFilters = () => {
    setFilterType('ALL');
    setOnlyErrors(false);
    setSearchQuery('');
  };

  const specRows: SpecRow[] = useMemo(
    () =>
      hasQueriedScope
        ? state.specs.map((s, idx) => ({ ...s, rowNum: idx + 1 }))
        : [],
    [hasQueriedScope, state.specs]
  );

  const dutColumns: TableColumn<DutRow>[] = useMemo(() => {
    const renderTextField = (
      item: DutRow,
      field: 'dut' | 'group'
    ) => {
      if (isExcelD) return <Text type="code">{item[field]}</Text>;
      const isModLocked = lockMap.has(lockMapKey('module', (item.module ?? '').trim()));
      if (isClickEdit) {
        const ck = `${item.id}::${field}`;
        if (activeCell === ck && !isModLocked) {
          return (
            <TextInput
              label={field}
              isLabelHidden
              size="sm"
              hasAutoFocus
              value={item[field]}
              onChange={(v) => patchDut(item.id, { [field]: v })}
              onBlur={() => setActiveCell(null)}
              onEnter={() => setActiveCell(null)}
            />
          );
        }
        return (
          <Button
            size="sm"
            variant="ghost"
            width="100%"
            label={item[field] || '(비어있음)'}
            onClick={() => {
              if (checkModuleLock(item.module, '수정')) return;
              setSelectedDutId(item.id);
              setActiveCell(ck);
            }}
          />
        );
      }
      return (
        <TextInput
          label={field}
          isLabelHidden
          size="sm"
          isDisabled={isModLocked}
          value={item[field]}
          onChange={(v) => patchDut(item.id, { [field]: v })}
        />
      );
    };

    return [
      {
        key: 'rowNum',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          const isSel = selectedDutIds.has(item.id);
          return (
            <Button
              size="sm"
              variant={isSel ? 'primary' : 'ghost'}
              aria-pressed={isSel}
              label={`${item.rowNum}`}
              onClick={(e) => {
                e.stopPropagation();
                const { nextIds, nextAnchorId } = computeMultiRowSelection(
                  dutRows.map((r) => r.id),
                  selectedDutIdsRef.current,
                  selectedDutIdRef.current,
                  item.id,
                  e
                );
                selectedDutIdsRef.current = nextIds;
                selectedDutIdRef.current = nextAnchorId;
                setSelectedDutIds(nextIds);
                setSelectedDutId(nextAnchorId);
              }}
            />
          );
        },
      },
      {
        key: 'rev_no',
        header: '버전',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          if (item._pendingDelete) {
            return (
              <Button
                size="sm"
                variant="ghost"
                aria-label="삭제예정"
                label="삭제"
                tooltip="삭제 예정 (클릭하여 취소)"
                onClick={(e) => { e.stopPropagation(); patchDut(item.id, { _pendingDelete: false }); }}
              />
            );
          }
          const lk = lockMap.get(lockMapKey('module', (item.module ?? '').trim()));
          if (lk) {
            return (
              <Button
                size="sm"
                variant="secondary"
                icon={<Lock size={13} />}
                label="결재중"
                isIconOnly
                tooltip={`'${item.module}' 모듈 결재중 (#${lk.request_id} · ${lk.locked_by}) — 클릭하여 확인`}
                onClick={(e) => { e.stopPropagation(); onOpenApprovalRequest?.(lk.request_id); }}
              />
            );
          }
          if (item.rev_no === 0) {
            return (
              <Badge variant="green" label="신규" aria-label="신규추가" />
            );
          }
          return (
            <Text type="supporting" color="secondary">
              {`v${item.rev_no ?? 1}`}
            </Text>
          );
        },
      },
      {
        key: 'module',
        header: 'module',
        width: isClickEdit ? proportional(1, { minWidth: 100 }) : pixel(124),
        renderCell: (item) => {
          if (isExcelD) return <Text type="code">{item.module}</Text>;
          if (isClickEdit) {
            const ck = `${item.id}::module`;
            if (activeCell === ck) {
              return (
                <Selector
                  label="module"
                  isLabelHidden
                  size="sm"
                  value={item.module}
                  options={moduleOptions}
                  onChange={(newMod) => {
                    patchDut(item.id, { module: newMod });
                    setActiveCell(null);
                  }}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                label={item.module || '모듈 선택'}
                onClick={() => {
                  if (checkModuleLock(item.module, '수정')) return;
                  setSelectedDutId(item.id);
                  setActiveCell(ck);
                }}
              />
            );
          }
          return (
            <Selector
              label="module"
              isLabelHidden
              size="sm"
              isDisabled={lockMap.has(lockMapKey('module', (item.module ?? '').trim()))}
              value={item.module}
              options={moduleOptions}
              onChange={(newMod) => patchDut(item.id, { module: newMod })}
            />
          );
        },
      },
      {
        key: 'dut',
        header: 'DUT 이름',
        width: isClickEdit ? proportional(1.2, { minWidth: 116 }) : pixel(136),
        renderCell: (item) => renderTextField(item, 'dut'),
      },
      {
        key: 'group',
        header: 'group',
        width: isClickEdit ? proportional(0.9, { minWidth: 80 }) : pixel(108),
        renderCell: (item) => renderTextField(item, 'group'),
      },
      {
        key: 'type',
        header: 'type',
        width: isClickEdit ? proportional(1.1, { minWidth: 108 }) : pixel(148),
        renderCell: (item) => {
          if (isExcelD) return <Text type="code">{item.type}</Text>;
          if (isClickEdit) {
            const ck = `${item.id}::type`;
            if (activeCell === ck) {
              return (
                <Selector
                  label="type"
                  isLabelHidden
                  size="sm"
                  value={item.type}
                  options={typeOptions}
                  onChange={(newType) => {
                    const td = state.types.find((t) => t.type === newType);
                    patchDut(item.id, {
                      type: newType,
                      subtype: 'DEFAULT',
                      items: td?.categories ?? '',
                    });
                    setActiveCell(null);
                  }}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                width="100%"
                label={item.type}
                onClick={() => {
                  if (checkModuleLock(item.module, '수정')) return;
                  setSelectedDutId(item.id);
                  setActiveCell(ck);
                }}
              />
            );
          }
          return (
            <Selector
              label="type"
              isLabelHidden
              size="sm"
              isDisabled={lockMap.has(lockMapKey('module', (item.module ?? '').trim()))}
              value={item.type}
              options={typeOptions}
              onChange={(newType) => {
                const td = state.types.find((t) => t.type === newType);
                patchDut(item.id, {
                  type: newType,
                  subtype: 'DEFAULT',
                  items: td?.categories ?? '',
                });
              }}
            />
          );
        },
      },
      {
        key: 'subtype',
        header: 'subtype',
        width: isClickEdit ? proportional(1, { minWidth: 100 }) : pixel(136),
        renderCell: (item) => {
          const subs = getSubtypeOptions(state, item.type);
          if (isExcelD) return <Text type="code">{item.subtype || 'DEFAULT'}</Text>;
          if (isClickEdit) {
            const ck = `${item.id}::subtype`;
            if (activeCell === ck) {
              return (
                <Selector
                  label="subtype"
                  isLabelHidden
                  size="sm"
                  value={item.subtype || 'DEFAULT'}
                  options={subs.map((s) => ({ value: s, label: s }))}
                  onChange={(v) => {
                    patchDut(item.id, { subtype: v });
                    setActiveCell(null);
                  }}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                width="100%"
                label={item.subtype || 'DEFAULT'}
                onClick={() => {
                  if (checkModuleLock(item.module, '수정')) return;
                  setSelectedDutId(item.id);
                  setActiveCell(ck);
                }}
              />
            );
          }
          return (
            <Selector
              label="subtype"
              isLabelHidden
              size="sm"
              isDisabled={lockMap.has(lockMapKey('module', (item.module ?? '').trim()))}
              value={item.subtype || 'DEFAULT'}
              options={subs.map((s) => ({ value: s, label: s }))}
              onChange={(v) => patchDut(item.id, { subtype: v })}
            />
          );
        },
      },
      {
        key: 'pins',
        header: isClickEdit
          ? '핀 번호'
          : `핀 번호 배정 (최대 ${maxPinCount})`,
        width: isClickEdit
          ? proportional(1.5, { minWidth: 160 })
          : pixel(pinsColWidth),
        renderCell: (item) => {
          const { slots, requiredCount } = getPinSlots(state, item.type);
          const summary =
            slots.map((s, i) => `${s}=${item.pins[i] ?? ''}`).join(', ') || '-';
          if (isExcelD) return <Text type="code">{summary}</Text>;

          if (isClickEdit) {
            if (lockMap.has(lockMapKey('module', (item.module ?? '').trim()))) {
              return (
                <Button
                  size="sm"
                  variant="ghost"
                  width="100%"
                  label={summary}
                  onClick={() => checkModuleLock(item.module, '수정')}
                />
              );
            }
            const pinLabels = slots.map((slotName, idx) =>
              idx < requiredCount ? `${slotName} *` : slotName
            );
            return (
              <Popover
                width={260}
                padding={3}
                placement="below"
                label={`${item.dut || '새 DUT'} 핀 번호 배정`}
                content={
                  <VStack gap={2}>
                    <HStack hAlign="between" vAlign="center">
                      <Text type="supporting" weight="semibold">
                        {item.dut || '(새 DUT)'} · 핀 번호 배정
                      </Text>
                      <Badge variant="teal" label={`${item.type} (${slots.length}핀)`} />
                    </HStack>
                    {slots.length === 0 ? (
                      <Text type="supporting" color="secondary">
                        지정된 핀 슬롯이 없습니다.
                      </Text>
                    ) : (
                      <ScrollableArea
                        label={`${item.dut || '새 DUT'} 핀 입력`}
                        axis="block"
                        height={slots.length > 6 ? 320 : undefined}
                      >
                        <VStack gap={1.5}>
                          {slots.map((slotName, idx) => (
                            <TextInput
                              key={slotName}
                              label={pinLabels[idx]}
                              size="sm"
                              value={item.pins[idx] ?? ''}
                              onChange={(v) => {
                                const nextPins = [...item.pins];
                                nextPins[idx] = v;
                                patchDut(item.id, { pins: nextPins });
                              }}
                            />
                          ))}
                        </VStack>
                      </ScrollableArea>
                    )}
                  </VStack>
                }
              >
                <Button
                  size="sm"
                  variant="ghost"
                  width="100%"
                  label={summary}
                />
              </Popover>
            );
          }

          if (slots.length === 0) {
            return (
              <Text type="supporting" color="secondary">
                -
              </Text>
            );
          }
          return (
            <HStack gap={1.5} vAlign="end">
              {slots.map((slotName, idx) => (
                <TextInput
                  key={slotName}
                  label={slotName}
                  size="sm"
                  width={inlinePinW}
                  value={item.pins[idx] ?? ''}
                  onChange={(v) => {
                    const nextPins = [...item.pins];
                    nextPins[idx] = v;
                    patchDut(item.id, { pins: nextPins });
                  }}
                />
              ))}
            </HStack>
          );
        },
      },
      {
        key: 'specs',
        header: '스펙 값',
        width: isClickEdit
          ? proportional(1.8, { minWidth: 110 })
          : pixel(specsColWidth),
        renderCell: (item) => {
          const fields = getSpecFieldsForDut(state, item);
          const polOpts = getPolarityOptions(state, item.type);
          const summary =
            fields
              .map((f) => `${f.name}=${item.specValues[f.name] ?? ''}`)
              .join('; ') || '-';
          if (isExcelD) return <Text type="code">{summary}</Text>;

          if (isClickEdit) {
            if (lockMap.has(lockMapKey('module', (item.module ?? '').trim()))) {
              return (
                <Button
                  size="sm"
                  variant="ghost"
                  width="100%"
                  label={summary}
                  onClick={() => checkModuleLock(item.module, '수정')}
                />
              );
            }
            const specLabels = fields.map((f) =>
              f.name === 'polarity' && polOpts.length > 0
                ? 'polarity *'
                : `${f.name}${f.unit ? `(${f.unit})` : ''}${f.req ? ' *' : ''}`
            );
            return (
              <Popover
                width={280}
                padding={3}
                placement="start"
                alignment="start"
                label={`${item.dut || '새 DUT'} 스펙 값 편집`}
                content={
                  <VStack gap={2}>
                    <HStack hAlign="between" vAlign="center">
                      <Text type="supporting" weight="semibold">
                        {item.dut || '(새 DUT)'} · 소자 스펙 값
                      </Text>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Sparkles size={12} />}
                        label="기본값 채우기"
                        onClick={() => {
                          const filled = fillMissingSpecDefaults(state, item);
                          patchDut(item.id, { specValues: filled });
                        }}
                      />
                    </HStack>
                    {fields.length === 0 ? (
                      <Text type="supporting" color="secondary">
                        편집할 스펙 항목이 없습니다.
                      </Text>
                    ) : (
                      <ScrollableArea
                        label={`${item.dut || '새 DUT'} 스펙 입력`}
                        axis="block"
                        height={fields.length > 6 ? 340 : undefined}
                      >
                        <VStack gap={1.5}>
                          {fields.map((f, fIdx) =>
                            f.name === 'polarity' && polOpts.length > 0 ? (
                              <Selector
                                key={f.name}
                                label="polarity *"
                                size="sm"
                                value={item.specValues.polarity || polOpts[0]}
                                options={polOpts.map((p) => ({
                                  value: p,
                                  label: p === 'P' ? 'P (-1×)' : 'N (+1×)',
                                }))}
                                onChange={(v) =>
                                  patchDut(item.id, {
                                    specValues: { ...item.specValues, polarity: v },
                                  })
                                }
                              />
                            ) : (
                              <TextInput
                                key={f.name}
                                label={specLabels[fIdx]}
                                size="sm"
                                value={item.specValues[f.name] ?? ''}
                                onChange={(v) =>
                                  patchDut(item.id, {
                                    specValues: {
                                      ...item.specValues,
                                      [f.name]: v,
                                    },
                                  })
                                }
                              />
                            )
                          )}
                        </VStack>
                      </ScrollableArea>
                    )}
                  </VStack>
                }
              >
                <Button
                  size="sm"
                  variant="ghost"
                  width="100%"
                  label={summary}
                />
              </Popover>
            );
          }

          return (
            <HStack gap={1.5} vAlign="end">
              {fields.map((f) => {
                if (f.name === 'polarity' && polOpts.length > 0) {
                  return (
                    <Selector
                      key={f.name}
                      label="polarity"
                      size="sm"
                      width={inlineSpecW}
                      value={item.specValues.polarity || polOpts[0]}
                      options={polOpts.map((p) => ({ value: p, label: p }))}
                      onChange={(v) =>
                        patchDut(item.id, {
                          specValues: { ...item.specValues, polarity: v },
                        })
                      }
                    />
                  );
                }
                return (
                  <TextInput
                    key={f.name}
                    label={`${f.name}${f.unit ? `(${f.unit})` : ''}`}
                    size="sm"
                    width={inlineSpecW}
                    value={item.specValues[f.name] ?? ''}
                    onChange={(v) =>
                      patchDut(item.id, {
                        specValues: { ...item.specValues, [f.name]: v },
                      })
                    }
                  />
                );
              })}
            </HStack>
          );
        },
      },
      {
        key: 'items',
        header: 'category',
        width: pixel(isClickEdit ? 180 : catsColWidth),
        renderCell: (item) => {
          const typeItems = getItemsOfType(state, item.type);
          const activeSet = new Set(splitList(item.items));
          if (isExcelD) return <Text type="code">{item.items || '-'}</Text>;

          if (isClickEdit) {
            if (lockMap.has(lockMapKey('module', (item.module ?? '').trim()))) {
              return (
                <Button
                  size="sm"
                  variant="ghost"
                  width="100%"
                  label={item.items || '-'}
                  onClick={() => checkModuleLock(item.module, '수정')}
                />
              );
            }
            return (
              <Popover
                width={260}
                padding={3}
                placement="start"
                alignment="start"
                label={`${item.dut || '새 DUT'} Category 토글`}
                content={
                  <VStack gap={1.5}>
                    <Text type="supporting" weight="semibold">
                      {item.dut || '(새 DUT)'} · 측정 항목 (ON/OFF)
                    </Text>
                    {typeItems.map((it) => {
                      const code = it.item.trim();
                      const isOn = activeSet.has(code);
                      return (
                        <Switch
                          key={it.id}
                          size="sm"
                          label={code}
                          value={isOn}
                          onChange={(checked) => {
                            const cur = splitList(item.items);
                            const next = checked
                              ? cur.includes(code)
                                ? cur
                                : [...cur, code]
                              : cur.filter((x) => x !== code);
                            patchDut(item.id, { items: next.join(',') });
                          }}
                        />
                      );
                    })}
                  </VStack>
                }
              >
                <Button
                  size="sm"
                  variant="ghost"
                  width="100%"
                  label={item.items || '(미선택)'}
                />
              </Popover>
            );
          }

          return (
            <HStack gap={1.5} vAlign="end">
              {typeItems.map((it) => {
                const code = it.item.trim();
                const isOn = activeSet.has(code);
                return (
                  <VStack key={it.id} gap={1} width={88} hAlign="start">
                    <Text
                      type="supporting"
                      color={isOn ? 'primary' : 'secondary'}
                      weight={isOn ? 'semibold' : undefined}
                    >
                      {code}
                    </Text>
                    <Switch
                      label={`${item.dut} ${code}`}
                      isLabelHidden
                      size="sm"
                      value={isOn}
                      onChange={(checked) => {
                        const cur = splitList(item.items);
                        const next = checked
                          ? cur.includes(code)
                            ? cur
                            : [...cur, code]
                          : cur.filter((x) => x !== code);
                        patchDut(item.id, { items: next.join(',') });
                      }}
                    />
                  </VStack>
                );
              })}
            </HStack>
          );
        },
      },
      {
        key: 'status',
        header: '상태',
        width: pixel(104),
        renderCell: (item) => {
          const info = plan.dutInfoMap[item.id];
          if (!info || (info.errs.length === 0 && info.errorRowCount === 0)) {
            return <Badge variant="green" label="OK" />;
          }
          const label = `오류 ${errorCountByDut.get(item.id) ?? info.errorRowCount}건`;
          return (
            <button
              type="button"
              className="tp-error-badge-button"
              aria-label={`${item.dut || 'DUT'} 오류 상세 보기`}
              onClick={(event) => {
                event.stopPropagation();
                openErrorDetail(item.id);
              }}
            >
              <Badge variant="red" label={label} />
            </button>
          );
        },
      },
    ];
  }, [
    activeCell,
    catsColWidth,
    errorCountByDut,
    inlinePinW,
    inlineSpecW,
    isClickEdit,
    isExcelD,
    maxPinCount,
    pinsColWidth,
    plan.dutInfoMap,
    selectedDutId,
    selectedDutIds,
    dutRows,
    lockMap,
    moduleOptions,
    specsColWidth,
    state,
    typeOptions,
  ]);

  const specColumns: TableColumn<SpecRow>[] = useMemo(
    () => [
      {
        key: 'rowNum',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.rowNum}
          </Text>
        ),
      },
      {
        key: 'name',
        header: 'spec 이름',
        width: pixel(180),
        renderCell: (item) =>
          isExcelS ? (
            <Text type="code">{item.name}</Text>
          ) : (
            <TextInput
              label="spec 이름"
              isLabelHidden
              size="sm"
              value={item.name}
              onChange={(v) =>
                onUpdateSpecs((prev) =>
                  prev.map((s) => (s.id === item.id ? { ...s, name: v } : s))
                )
              }
            />
          ),
      },
      {
        key: 'unit',
        header: '단위',
        width: pixel(120),
        renderCell: (item) =>
          isExcelS ? (
            <Text type="code">{item.unit}</Text>
          ) : (
            <TextInput
              label="단위"
              isLabelHidden
              size="sm"
              value={item.unit}
              onChange={(v) =>
                onUpdateSpecs((prev) =>
                  prev.map((s) => (s.id === item.id ? { ...s, unit: v } : s))
                )
              }
            />
          ),
      },
      {
        key: 'def',
        header: '기본값',
        width: pixel(160),
        renderCell: (item) =>
          isExcelS ? (
            <Text type="code">{item.def}</Text>
          ) : (
            <TextInput
              label="기본값"
              isLabelHidden
              size="sm"
              value={item.def}
              onChange={(v) =>
                onUpdateSpecs((prev) =>
                  prev.map((s) => (s.id === item.id ? { ...s, def: v } : s))
                )
              }
            />
          ),
      },
    ],
    [isExcelS, onUpdateSpecs]
  );

  const handleExportTestPlanExcel = () => {
    if (!hasQueriedScope || state.duts.length === 0) {
      toast({ body: '내보낼 Test Plan 행이 없습니다. 공법과 대상을 조회해 주세요.' });
      return;
    }
    const result = downloadTestPlanExcel(state, errorCountByDut);
    toast({ body: `${result.fileName} 저장 완료 (${result.rowCount}행)` });
  };

  const toolbarBlock = (
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <HStack gap={1.5} vAlign="center" wrap="wrap">
        <TextInput
          label="DUT 검색"
          isLabelHidden
          size="sm"
          width={210}
          placeholder="DUT · Module · 항목 검색"
          value={searchQuery}
          onChange={setSearchQuery}
        />
        <DropdownMenu
          button={{
            size: 'sm',
            variant: 'secondary',
            icon: <Plus size={13} />,
            label: '추가',
          }}
          items={[
            {
              id: 'below-current',
              label: '현재 행 아래',
              description: (() => {
                const idx = state.duts.findIndex(
                  (d) => d.id === selectedDutId
                );
                return idx >= 0
                  ? `#${idx + 1} 행 바로 아래에 삽입`
                  : '선택된 행 아래에 삽입';
              })(),
              onClick: () => handleAddDut('below'),
            },
            {
              id: 'bottom-row',
              label: '맨 아래 행',
              description: `마지막(#${state.duts.length + 1}) 행에 추가`,
              onClick: () => handleAddDut('bottom'),
            },
          ]}
        />
        <DropdownMenu
          button={{
            size: 'sm',
            variant: 'secondary',
            icon: <Copy size={13} />,
            label: '복사',
          }}
          items={[
            {
              id: 'copy-below-current',
              label: '현재 행 아래에 복사',
              description: (() => {
                const idx = state.duts.findIndex((d) => d.id === selectedDutId);
                return idx >= 0
                  ? `#${idx + 1} 행 바로 아래에 복사`
                  : '선택된 행 아래에 복사';
              })(),
              onClick: () => handleCopyDut('below'),
            },
            {
              id: 'copy-bottom-row',
              label: '맨 아래 행에 복사',
              description: `마지막(#${state.duts.length + 1}) 행에 복사`,
              onClick: () => handleCopyDut('bottom'),
            },
          ]}
        />
        {(() => {
          const targetIds =
            selectedDutIds.size > 0
              ? selectedDutIds
              : selectedDutId
              ? new Set([selectedDutId])
              : new Set<string>();
          const hasPendingDel = state.duts.some(
            (d) => targetIds.has(d.id) && d._pendingDelete
          );
          return (
            <Button
              size="sm"
              variant={hasPendingDel ? 'secondary' : 'destructive'}
              icon={hasPendingDel ? <RotateCcw size={13} /> : <Trash2 size={13} />}
              label={hasPendingDel ? '삭제 취소' : '삭제'}
              onClick={handleDeleteDut}
            />
          );
        })()}
        {selectedDutIds.size > 1 ? (
          <Badge variant="blue" label={`${selectedDutIds.size}행 선택됨`} />
        ) : null}
        <DropdownMenu
          button={{
            size: 'sm',
            variant: 'secondary',
            icon: <Upload size={13} />,
            label: filterType === 'ALL' ? '가져오기' : `${filterType} 가져오기`,
          }}
          items={[
            {
              id: 'paste-dut',
              label:
                filterType === 'ALL'
                  ? '모듈 데이터 붙여넣기 (Ctrl+V)'
                  : `${filterType} 엑셀 붙여넣기 (Ctrl+V)`,
              icon: <ClipboardPaste size={13} />,
              onClick: () => {
                setImportSource('paste');
                setImportPasteText('');
                setImportOpen(true);
              },
            },
            {
              id: 'upload-dut',
              label:
                filterType === 'ALL'
                  ? '모듈 데이터 엑셀/CSV 업로드 (.xlsx · .csv)'
                  : `${filterType} 엑셀/CSV 업로드 (.xlsx · .csv)`,
              icon: <Upload size={13} />,
              onClick: () => {
                setImportSource('file');
                setImportPasteText('');
                setImportOpen(true);
              },
            },
            { type: 'divider' },
            {
              id: 'download-dut-tpl',
              label:
                filterType === 'ALL'
                  ? '전체 모듈 양식 다운로드 (.xlsx)'
                  : `${filterType} 전용 양식 다운로드 (.xlsx)`,
              icon: <FileSpreadsheet size={13} />,
              onClick: () =>
                downloadImportTemplate(state, {
                  kind: 'dut',
                  typeName: filterType,
                }),
            },
          ]}
        />
        <Button
          size="sm"
          variant="secondary"
          icon={<Download size={13} />}
          label="test plan 엑셀 내보내기"
          onClick={handleExportTestPlanExcel}
        />
        {undoDutsSnapshot && (
          <Button
            size="sm"
            variant="ghost"
            icon={<Undo2 size={13} />}
            label="가져오기 되돌리기"
            onClick={() => {
              onUpdateDuts(() => undoDutsSnapshot);
              setUndoDutsSnapshot(null);
              toast({ body: '이전 DUT 목록으로 되돌렸습니다.' });
            }}
          />
        )}
      </HStack>

      <HStack gap={1.5} vAlign="center">
        <SegmentedControl
          label="DUT 테이블 편집 모드"
          size="sm"
          value={effectiveMode}
          onChange={(v) => {
            setViewMode(v as DutViewMode);
            setActiveCell(null);
          }}
        >
          <SegmentedControlItem value="click-edit" label="클릭 편집" />
          <SegmentedControlItem value="inline-form" label="전체 폼" />
          <SegmentedControlItem value="excel" label="엑셀 보기" />
        </SegmentedControl>
        <Button
          size="sm"
          variant={isEditOpen ? 'primary' : 'secondary'}
          icon={<PanelRightOpen size={13} />}
          label="상세 편집"
          onClick={() => setIsEditOpen((v) => !v)}
        />
      </HStack>
    </HStack>
  );

  const activeFilterStrip = hasActiveFilter ? (
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <HStack gap={1} vAlign="center" wrap="wrap">
        <Text type="supporting" color="secondary">
          필터 적용:
        </Text>
        {filterType !== 'ALL' && (
          <Token
            size="sm"
            color="teal"
            label={`Type: ${filterType}`}
            onRemove={() => setFilterType('ALL')}
          />
        )}
        {onlyErrors && (
          <Token
            size="sm"
            color="red"
            label="오류 DUT만"
            onRemove={() => setOnlyErrors(false)}
          />
        )}
        {searchQuery.trim() && (
          <Token
            size="sm"
            label={`검색: "${searchQuery.trim()}"`}
            onRemove={() => setSearchQuery('')}
          />
        )}
      </HStack>
      <HStack gap={1.5} vAlign="center">
        <Text type="supporting" color="secondary">
          표시 {dutRows.length} / 전체 {hasQueriedScope ? state.duts.length : 0} DUT
        </Text>
        <Button
          size="sm"
          variant="ghost"
          icon={<RotateCcw size={12} />}
          label="초기화"
          onClick={clearAllFilters}
        />
      </HStack>
    </HStack>
  ) : null;

  return (
    <>
      <VStack gap={2} padding={3} height="100%" minHeight={0} width="100%">
        {/* 최상위 조회 조건: 공법 → 대상. 아래 테이블은 이 조회 결과 */}
        <ScopeQueryBar
          processes={processes}
          parts={parts}
          pendingProcessId={pendingProcessId}
          pendingPartId={pendingPartId}
          appliedPartId={selectedPartId}
          onPendingProcessChange={onPendingProcessChange}
          onPendingPartChange={onPendingPartChange}
          onQuery={() => {
            // 필터 초기화는 셀렉터 변경이 아니라 조회 시점에 한다
            setFilterType('ALL');
            setSearchQuery('');
            setOnlyErrors(false);
            return onQueryScope?.();
          }}
          onOpenAddMaster={handleOpenAddMaster}
          onOpenCompareWithBase={() => void handleOpenCompareWithBase()}
        />

        <div className="tp-section-head" style={{ justifyContent: 'flex-end' }}>
          <div className="tp-result-metrics" aria-label="조회 결과 요약">
            <span>전체 DUT<strong>{hasQueriedScope ? state.duts.length : 0}</strong></span>
            <span>표시<strong>{dutRows.length}</strong></span>
            <span>오류<strong className={errorDutCount > 0 ? 'is-bad' : undefined}>{errorDutCount}</strong></span>
            <span>검증 통과율<strong className={hasQueriedScope && plan.errCount > 0 ? 'is-bad' : undefined}>{hasQueriedScope ? `${passPct.toFixed(1)}%` : '-'}</strong></span>
          </div>
        </div>

        <div
          aria-disabled={!hasQueriedScope}
          style={hasQueriedScope ? undefined : { opacity: 0.55, pointerEvents: 'none' }}
        >
          {toolbarBlock}
        </div>

        {/* type 필터 칩 */}
        <div
          className="tp-filter-row"
          aria-disabled={!hasQueriedScope}
          style={hasQueriedScope ? undefined : { opacity: 0.55, pointerEvents: 'none' }}
        >
          <span className="tp-filter-label">Type</span>
          <div ref={typeFilterRowRef} className="tp-chip-row" aria-label="Type 필터">
          <button
            type="button"
            className={`tp-filter-chip${filterType === 'ALL' ? ' is-selected' : ''}`}
            onClick={() => setFilterType('ALL')}
          >
            전체 type
          </button>
          <button
            type="button"
            className={`tp-filter-chip${onlyErrors ? ' is-selected' : ''}`}
            onClick={() => setOnlyErrors((v) => !v)}
          >
            오류 DUT만 <span className="tp-chip-count">{errorDutCount}</span>
          </button>
          {typeCounts.map(([tp, cnt]) => (
            <button
              key={tp}
              type="button"
              className={`tp-filter-chip${filterType === tp ? ' is-selected' : ''}`}
              onClick={() => setFilterType((cur) => (cur === tp ? 'ALL' : tp))}
            >
              {tp} <span className="tp-chip-count">{cnt}</span>
            </button>
          ))}
          </div>
        </div>
        {activeFilterStrip}

        {/* DUT 테이블 (전체 폭) */}
        <StackItem size="fill" isScrollable>
          <Card padding={0} variant="default" height="100%" width="100%">
            <VirtualTable
              idKey="id"
              data={dutRows}
              columns={dutColumns}
              density={isExcelD || isClickEdit ? 'compact' : 'balanced'}
              dividers={isExcelD ? 'grid' : 'rows'}
              stickyStartKeys={
                isClickEdit
                  ? undefined
                  : ['rowNum', 'module', 'dut', 'group', 'type', 'subtype']
              }
              ariaLabel="Test Plan 표"
              isRowSelected={(item) => selectedDutIds.has(item.id)}
              onRowClick={(item, e) => {
                const { nextIds, nextAnchorId } = computeMultiRowSelection(
                  dutRows.map((r) => r.id),
                  selectedDutIdsRef.current,
                  selectedDutIdRef.current,
                  item.id,
                  e
                );
                selectedDutIdsRef.current = nextIds;
                selectedDutIdRef.current = nextAnchorId;
                setSelectedDutIds(nextIds);
                setSelectedDutId(nextAnchorId);
              }}
            />
          </Card>
        </StackItem>

        {/* 하단 스펙 기본값 카드 */}
        <Card padding={3} variant="default" className="tp-spec-defaults">
          <Collapsible
            defaultIsOpen={false}
            trigger={
              <Text type="supporting" weight="semibold">
                스펙 단위·기본값 ({hasQueriedScope ? state.specs.length : 0})
              </Text>
            }
          >
            <VStack gap={2} padding={2}>
              <HStack hAlign="between" vAlign="center">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Plus size={13} />}
                  label="스펙 추가"
                  onClick={handleAddSpec}
                />
                <HStack gap={1.5} vAlign="center">
                  <Text type="supporting" color="secondary">
                    엑셀 보기
                  </Text>
                  <Switch
                    label="스펙 엑셀 보기"
                    isLabelHidden
                    size="sm"
                    value={isExcelS}
                    onChange={setExcelLocalS}
                  />
                </HStack>
              </HStack>
              <VirtualTable
                idKey="id"
                data={specRows}
                columns={specColumns}
                density={isExcelS ? 'compact' : 'balanced'}
                dividers={isExcelS ? 'grid' : 'rows'}
                ariaLabel="스펙 단위·기본값 표"
              />
            </VStack>
          </Collapsible>
        </Card>
      </VStack>

      {/* 우측 상세 편집 Drawer (선택 DUT 빠른 편집 + 실시간 생성 플랜 미리보기) */}
      {selectedDut && (
        <Drawer
          isOpen={isEditOpen}
          onOpenChange={setIsEditOpen}
          side="end"
          width={460}
          hasScrim={false}
          label="DUT 상세 편집"
        >
          <Layout
            defaultHasDividers
            header={
              <DrawerHeader
                title={`${selectedDut.dut || '(새 DUT)'} 상세 편집`}
                subtitle={`${selectedDut.module} · ${selectedDut.type} / ${selectedDut.subtype || 'DEFAULT'}`}
                onOpenChange={setIsEditOpen}
              />
            }
            content={
              <LayoutContent>
                <div className="tp-edit-panel">
                <VStack gap={3}>
                  {/* 선택 DUT 요약 (기존 인라인 인스펙터 정보 흡수) */}
                  <div className="tp-edit-summary">
                    {([
                      ['module', selectedDut.module],
                      ['type / subtype', `${selectedDut.type} / ${selectedDut.subtype || 'DEFAULT'}`],
                      ['group', selectedDut.group],
                      ['버전', selectedDut.rev_no === 0 ? '신규' : `v${selectedDut.rev_no ?? 1}`],
                      ['category', selectedDut.items || '-'],
                      ['생성 플랜', `${selectedDutPlanRows.length}행`],
                    ] as Array<[string, string]>).map(([k, v]) => (
                      <div className="tp-kv-row" key={k}>
                        <span className="tp-kv-key">{k}</span>
                        <span className="tp-kv-val">{v}</span>
                      </div>
                    ))}
                  </div>
                  {/* 기본 상태 요약 */}
                  <HStack gap={1.5} wrap="wrap">
                    <Badge variant="blue" label={selectedDut.type} />
                    <Badge
                      variant="neutral"
                      label={`생성 플랜 ${selectedDutPlanRows.length}행`}
                    />
                    {(() => {
                      const info = plan.dutInfoMap[selectedDut.id];
                      const hasErr = Boolean(
                        info && (info.errs.length > 0 || info.errorRowCount > 0)
                      );
                      return hasErr ? (
                        <button
                          type="button"
                          className="tp-error-badge-button"
                          aria-label={`${selectedDut.dut || 'DUT'} 오류 상세 보기`}
                          onClick={() => openErrorDetail(selectedDut.id)}
                        >
                          <Badge
                            variant="red"
                            label={`오류 ${errorCountByDut.get(selectedDut.id) ?? info?.errorRowCount ?? 0}건`}
                          />
                        </button>
                      ) : (
                        <Badge variant="green" label="검증 정상" />
                      );
                    })()}
                  </HStack>

                  {/* 기본 정보 편집 (module·DUT·group·type·subtype·category 전 항목) */}
                  <VStack gap={1.5}>
                    <div className="tp-edit-section-title">기본 정보</div>
                    {(() => {
                      const isSelLocked = lockMap.has(
                        lockMapKey('module', (selectedDut.module ?? '').trim())
                      );
                      const modOpts = moduleOptions.some(
                        (o) => o.value === selectedDut.module
                      )
                        ? moduleOptions
                        : [
                            {
                              value: selectedDut.module,
                              label: selectedDut.module || '(미지정)',
                            },
                            ...moduleOptions,
                          ];
                      const typeOpts = typeOptions.some(
                        (o) => o.value === selectedDut.type
                      )
                        ? typeOptions
                        : [
                            { value: selectedDut.type, label: selectedDut.type },
                            ...typeOptions,
                          ];
                      const subs = getSubtypeOptions(state, selectedDut.type);
                      const subOpts = (
                        subs.includes(selectedDut.subtype || 'DEFAULT')
                          ? subs
                          : [selectedDut.subtype || 'DEFAULT', ...subs]
                      ).map((s) => ({ value: s, label: s }));
                      const typeItems = getItemsOfType(state, selectedDut.type);
                      const activeSet = new Set(splitList(selectedDut.items));
                      return (
                        <VStack gap={1.5}>
                          <Grid columns={2} gap={1.5}>
                            <Selector
                              label="module"
                              size="sm"
                              isDisabled={isSelLocked}
                              value={selectedDut.module}
                              options={modOpts}
                              onChange={(newMod) =>
                                patchDut(selectedDut.id, { module: newMod })
                              }
                            />
                            <TextInput
                              label="DUT 이름"
                              size="sm"
                              isDisabled={isSelLocked}
                              value={selectedDut.dut}
                              onChange={(v) =>
                                patchDut(selectedDut.id, { dut: v })
                              }
                            />
                            <TextInput
                              label="group"
                              size="sm"
                              isDisabled={isSelLocked}
                              value={selectedDut.group}
                              onChange={(v) =>
                                patchDut(selectedDut.id, { group: v })
                              }
                            />
                            <Selector
                              label="type"
                              size="sm"
                              isDisabled={isSelLocked}
                              value={selectedDut.type}
                              options={typeOpts}
                              onChange={(newType) => {
                                const td = state.types.find(
                                  (t) => t.type === newType
                                );
                                patchDut(selectedDut.id, {
                                  type: newType,
                                  subtype: 'DEFAULT',
                                  items: td?.categories ?? '',
                                });
                              }}
                            />
                            <Selector
                              label="subtype"
                              size="sm"
                              isDisabled={isSelLocked}
                              value={selectedDut.subtype || 'DEFAULT'}
                              options={subOpts}
                              onChange={(v) =>
                                patchDut(selectedDut.id, { subtype: v })
                              }
                            />
                          </Grid>
                          <div className="tp-edit-section-title">category</div>
                          <CategoryCommaInput
                            key={selectedDut.id}
                            value={selectedDut.items}
                            isDisabled={isSelLocked}
                            onChange={(items) =>
                              patchDut(selectedDut.id, { items })
                            }
                          />
                          {typeItems.length === 0 &&
                          activeSet.size === 0 ? (
                            <Text type="supporting" color="secondary">
                              이 type에 연결된 category가 없습니다.
                            </Text>
                          ) : (
                            <Grid columns={2} gap={1.5}>
                              {[
                                ...typeItems.map((it) => it.item.trim()),
                                // 직접 입력한 type 외 category도 토글로 끌 수 있게 표시
                                ...[...activeSet].filter(
                                  (code) =>
                                    !typeItems.some(
                                      (it) => it.item.trim() === code
                                    )
                                ),
                              ].map((code) => {
                                return (
                                  <Switch
                                    key={code}
                                    size="sm"
                                    label={code}
                                    isDisabled={isSelLocked}
                                    value={activeSet.has(code)}
                                    onChange={(checked) => {
                                      const cur = splitList(selectedDut.items);
                                      const next = checked
                                        ? cur.includes(code)
                                          ? cur
                                          : [...cur, code]
                                        : cur.filter((x) => x !== code);
                                      patchDut(selectedDut.id, {
                                        items: next.join(','),
                                      });
                                    }}
                                  />
                                );
                              })}
                            </Grid>
                          )}
                        </VStack>
                      );
                    })()}
                  </VStack>

                  <Divider />

                  {/* 핀 번호 빠른 편집 */}
                  <VStack gap={1.5}>
                    <div className="tp-edit-section-title">핀 번호 배정</div>
                    {(() => {
                      const { slots, requiredCount } = getPinSlots(
                        state,
                        selectedDut.type
                      );
                      const isSelLocked = lockMap.has(
                        lockMapKey('module', (selectedDut.module ?? '').trim())
                      );
                      return slots.length === 0 ? (
                        <Text type="supporting" color="secondary">
                          핀 슬롯 없음
                        </Text>
                      ) : (
                        <Grid columns={2} gap={1.5}>
                          {slots.map((slotName, idx) => (
                            <TextInput
                              key={slotName}
                              label={
                                idx < requiredCount ? `${slotName} *` : slotName
                              }
                              size="sm"
                              isDisabled={isSelLocked}
                              value={selectedDut.pins[idx] ?? ''}
                              onChange={(v) => {
                                const nextPins = [...selectedDut.pins];
                                nextPins[idx] = v;
                                patchDut(selectedDut.id, { pins: nextPins });
                              }}
                            />
                          ))}
                        </Grid>
                      );
                    })()}
                  </VStack>

                  <Divider />

                  {/* 스펙 빠른 편집 */}
                  <VStack gap={1.5}>
                    <HStack hAlign="between" vAlign="center">
                      <div className="tp-edit-section-title">소자 스펙 값</div>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Sparkles size={12} />}
                        label="기본값 채우기"
                        isDisabled={lockMap.has(
                          lockMapKey('module', (selectedDut.module ?? '').trim())
                        )}
                        onClick={() => {
                          const filled = fillMissingSpecDefaults(
                            state,
                            selectedDut
                          );
                          patchDut(selectedDut.id, { specValues: filled });
                        }}
                      />
                    </HStack>
                    {(() => {
                      const fields = getSpecFieldsForDut(state, selectedDut);
                      const polOpts = getPolarityOptions(state, selectedDut.type);
                      const isSelLocked = lockMap.has(
                        lockMapKey('module', (selectedDut.module ?? '').trim())
                      );
                      return (
                        <Grid columns={2} gap={1.5}>
                          {fields.map((f) =>
                            f.name === 'polarity' && polOpts.length > 0 ? (
                              <Selector
                                key={f.name}
                                label="polarity *"
                                size="sm"
                                isDisabled={isSelLocked}
                                value={
                                  selectedDut.specValues.polarity || polOpts[0]
                                }
                                options={polOpts.map((p) => ({
                                  value: p,
                                  label: p === 'P' ? 'P (-1×)' : 'N (+1×)',
                                }))}
                                onChange={(v) =>
                                  patchDut(selectedDut.id, {
                                    specValues: {
                                      ...selectedDut.specValues,
                                      polarity: v,
                                    },
                                  })
                                }
                              />
                            ) : (
                              <TextInput
                                key={f.name}
                                label={`${f.name}${f.unit ? `(${f.unit})` : ''}${
                                  f.req ? ' *' : ''
                                }`}
                                size="sm"
                                isDisabled={isSelLocked}
                                value={selectedDut.specValues[f.name] ?? ''}
                                onChange={(v) =>
                                  patchDut(selectedDut.id, {
                                    specValues: {
                                      ...selectedDut.specValues,
                                      [f.name]: v,
                                    },
                                  })
                                }
                              />
                            )
                          )}
                        </Grid>
                      );
                    })()}
                  </VStack>

                  <Divider />

                  {/* 실시간 생성 테스트플랜 미리보기 */}
                  <VStack gap={1.5}>
                    <div className="tp-edit-section-title">실시간 생성 테스트플랜 ({selectedDutPlanRows.length}행)</div>
                    {selectedDutPlanRows.length === 0 ? (
                      <Text type="supporting" color="secondary">
                        생성된 플랜 항목이 없습니다.
                      </Text>
                    ) : (
                      <VStack gap={1.5}>
                        {selectedDutPlanRows.map((row) => (
                          <Card key={row.seq} padding={2} variant="muted">
                            <VStack gap={0.5}>
                              <HStack hAlign="between" vAlign="center">
                                <Text type="code" weight="semibold">
                                  {row.meas_code}
                                </Text>
                                {row.errs.length > 0 ? (
                                  <button
                                    type="button"
                                    className="tp-error-badge-button"
                                    aria-label={`${row.meas_code} 오류 상세 보기`}
                                    onClick={() =>
                                      openErrorDetail(row.dutId, row.meas_code)
                                    }
                                  >
                                    <Badge
                                      variant="red"
                                      label={`오류 ${row.errs.length}건`}
                                    />
                                  </button>
                                ) : (
                                  <Badge variant="green" label="OK" />
                                )}
                              </HStack>
                              <Text type="supporting" color="secondary">
                                {row.sdk_algorithm || '(알고리즘 미지정)'}
                              </Text>
                              {row.errs.length > 0 && (
                                <VStack gap={0.5} hAlign="start">
                                  {row.errs.map((err, i) => (
                                    <Badge
                                      key={i}
                                      variant="red"
                                      label={err}
                                    />
                                  ))}
                                </VStack>
                              )}
                            </VStack>
                          </Card>
                        ))}
                      </VStack>
                    )}
                  </VStack>
                </VStack>
                </div>
              </LayoutContent>
            }
            footer={
              <LayoutFooter>
                <HStack hAlign="between" vAlign="center" gap={2}>
                  <Text type="supporting" color="secondary">변경은 즉시 반영됩니다</Text>
                  <Button size="sm" variant="primary" label="닫기" onClick={() => setIsEditOpen(false)} />
                </HStack>
              </LayoutFooter>
            }
          />
        </Drawer>
      )}
      <ErrorDetailDialog
        state={state}
        target={errorDetailTarget}
        onClose={() => setErrorDetailRef(null)}
        onPatchDut={(dutId, patch) => patchDut(dutId, patch)}
        onGoMaster={(section, key) => {
          setErrorDetailRef(null);
          onOpenMaster?.(section, key);
        }}
      />

      {/* 스마트 가져오기 모달 (전체 모듈 또는 Type 전용 — 붙여넣기 / .xlsx 업로드 / 사전 검증 + 모듈 잠금 인터락) */}
      <SmartImportDialog
        isOpen={importOpen}
        onOpenChange={setImportOpen}
        state={state}
        target={{ kind: 'dut', typeName: filterType }}
        lockedModules={lockedModules}
        initialSource={importSource}
        initialPasteText={importPasteText}
        onApplyDut={handleApplyDutImport}
      />

      {/* 공법+대상 추가 Dialog (별도 마스터 DB의 PROCESS_ID / PART_MASTER DISTINCT 조회·선택 와꾸) */}
      <Dialog
        isOpen={addMasterOpen}
        onOpenChange={setAddMasterOpen}
        width={620}
        purpose="info"
      >
        <Layout
          defaultHasDividers
          header={
            <DialogHeader
              title="공법 + 대상 추가"
              onOpenChange={setAddMasterOpen}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={2}>
                {addMasterErr && (
                  <Banner status="error" collapsible={false} title={addMasterErr} />
                )}

                {/* 조회 필터 바 */}
                <HStack gap={1.5} vAlign="center" wrap="wrap">
                  <Selector
                    label="공법 필터"
                    isLabelHidden
                    size="sm"
                    width={190}
                    hasSearch
                    value={extProcFilter}
                    options={extDistinctProcs}
                    onChange={setExtProcFilter}
                  />
                  <StackItem size="fill">
                    <TextInput
                      label="PROCESS_ID / PART_MASTER 검색"
                      isLabelHidden
                      size="sm"
                      placeholder="PROCESS_ID, PART_MASTER 검색..."
                      value={extSearch}
                      onChange={setExtSearch}
                    />
                  </StackItem>
                  <Switch
                    label="미등록만"
                    size="sm"
                    value={extOnlyUnregistered}
                    onChange={setExtOnlyUnregistered}
                  />
                </HStack>

                {/* DISTINCT 목록 테이블 */}
                <Card padding={0} variant="default" height={280} width="100%">
                  <VirtualTable
                    idKey="id"
                    data={extFilteredRows}
                    columns={[
                      {
                        key: 'select',
                        header: '선택',
                        width: pixel(88),
                        align: 'center',
                        renderCell: (row) => (
                          <Button
                            size="sm"
                            variant={extSelectedKey === row.id ? 'primary' : 'ghost'}
                            isDisabled={row.isRegistered}
                            label={extSelectedKey === row.id ? '선택됨' : '선택'}
                            onClick={() => setExtSelectedKey(row.id)}
                          />
                        ),
                      },
                      {
                        key: 'process_id',
                        header: 'PROCESS_ID',
                        width: proportional(1.2, { minWidth: 130 }),
                        renderCell: (row) => (
                          <Text type="code" weight="semibold">
                            {row.process_id}
                          </Text>
                        ),
                      },
                      {
                        key: 'part_label',
                        header: 'PART_MASTER',
                        width: proportional(1.4, { minWidth: 140 }),
                        renderCell: (row) =>
                          row.isBase ? (
                            <Badge variant="blue" label={row.part_label} />
                          ) : (
                            <Text type="code">{row.part_label}</Text>
                          ),
                      },
                      {
                        key: 'status',
                        header: '상태',
                        width: pixel(76),
                        align: 'center',
                        renderCell: (row) => (
                          <Badge
                            variant={row.isRegistered ? 'neutral' : 'green'}
                            label={row.isRegistered ? '등록됨' : '미등록'}
                          />
                        ),
                      },
                    ]}
                    density="compact"
                    dividers="rows"
                    ariaLabel="외부 공법·대상 DISTINCT 목록 표"
                  />
                </Card>

                {/* 선택된 항목의 독립 복제 원본 선택 */}
                {extSelectedRow && extSelectedRow.part_code !== '__BASE__' && (
                  <Card variant="muted" padding={3}>
                    <VStack gap={1.5}>
                      <Text type="supporting" weight="semibold">
                        선택 대상: {extSelectedRow.process_id} / {extSelectedRow.part_label}
                      </Text>
                      <Selector
                        label="독립 복제 원본 Test Plan"
                        size="sm"
                        hasSearch
                        value={extCloneSourceId}
                        options={cloneSourceOptions}
                        onChange={setExtCloneSourceId}
                      />
                    </VStack>
                  </Card>
                )}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack hAlign="end" gap={1.5}>
                <Button
                  size="sm"
                  variant="secondary"
                  label="취소"
                  onClick={() => setAddMasterOpen(false)}
                />
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Plus size={13} />}
                  label={
                    addingMaster
                      ? '등록 중...'
                      : extSelectedRow
                      ? `${extSelectedRow.process_id} / ${extSelectedRow.part_label} 등록`
                      : '선택 항목 등록'
                  }
                  isDisabled={addingMaster || !extSelectedRow}
                  onClick={() => void handleConfirmAddMaster()}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>

      {/* 기본 vs Part Master 비교 Dialog */}
      <Dialog
        isOpen={compareOpen}
        onOpenChange={setCompareOpen}
        width={820}
        purpose="info"
      >
        <Layout
          defaultHasDividers
          header={
            <DialogHeader
              title={`기본 (표준) ↔ ${selectedPart?.part_label ?? ''} 비교`}
              onOpenChange={setCompareOpen}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={2}>
                {compareErr && (
                  <Banner status="error" collapsible={false} title={compareErr} />
                )}
                {compareLoading && (
                  <Text type="supporting" color="secondary">
                    비교 데이터를 불러오는 중...
                  </Text>
                )}
                {compareResult && (
                  <>
                    <HStack gap={1.5} vAlign="center" wrap="wrap">
                      <Badge
                        variant="neutral"
                        label={`기본 ${compareResult.base_dut_count} DUT`}
                      />
                      <Badge
                        variant="blue"
                        label={`${selectedPart?.part_label ?? ''} ${compareResult.target_dut_count} DUT`}
                      />
                      <Badge
                        variant="green"
                        label={`추가 ${compareResult.added_count}`}
                      />
                      <Badge
                        variant="blue"
                        label={`수정 ${compareResult.modified_count}`}
                      />
                      <Badge
                        variant="red"
                        label={`삭제 ${compareResult.deleted_count}`}
                      />
                    </HStack>
                    {compareResult.entries.length === 0 ? (
                      <Card variant="muted" padding={3}>
                        <Text type="supporting" color="secondary">
                          기본 (표준)과 완전히 동일한 Test Plan입니다.
                        </Text>
                      </Card>
                    ) : (
                      <Card padding={0} variant="default" height={340} width="100%">
                        <VirtualTable
                          idKey="id"
                          data={compareResult.entries.map((e, i) => ({
                            id: `cmp-${i}`,
                            ...e,
                          }))}
                          columns={[
                            {
                              key: 'action',
                              header: '구분',
                              width: pixel(70),
                              align: 'center',
                              renderCell: (r) => (
                                <Badge
                                  variant={
                                    r.action === 'add'
                                      ? 'green'
                                      : r.action === 'delete'
                                      ? 'red'
                                      : 'blue'
                                  }
                                  label={
                                    r.action === 'add'
                                      ? '추가'
                                      : r.action === 'delete'
                                      ? '삭제'
                                      : '수정'
                                  }
                                />
                              ),
                            },
                            {
                              key: 'module',
                              header: '모듈 / DUT',
                              width: proportional(1.4, { minWidth: 140 }),
                              renderCell: (r) => (
                                <Text type="code">{`${r.module}.${r.dut}`}</Text>
                              ),
                            },
                            {
                              key: 'field',
                              header: '필드',
                              width: pixel(96),
                              renderCell: (r) => (
                                <Text type="supporting">{r.field}</Text>
                              ),
                            },
                            {
                              key: 'before_val',
                              header: '기본 (표준)',
                              width: proportional(1.5, { minWidth: 140 }),
                              renderCell: (r) => (
                                <Text type="supporting" color="secondary">
                                  {r.before_val || '-'}
                                </Text>
                              ),
                            },
                            {
                              key: 'after_val',
                              header: selectedPart?.part_label ?? '대상',
                              width: proportional(1.5, { minWidth: 140 }),
                              renderCell: (r) => (
                                <Text type="supporting">
                                  {r.after_val || '-'}
                                </Text>
                              ),
                            },
                          ]}
                          density="compact"
                          dividers="rows"
                          ariaLabel="기본·대상 비교 결과 표"
                        />
                      </Card>
                    )}
                  </>
                )}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack hAlign="end">
                <Button
                  size="sm"
                  variant="secondary"
                  label="닫기"
                  onClick={() => setCompareOpen(false)}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
}
