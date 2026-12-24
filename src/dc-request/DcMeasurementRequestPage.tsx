import { useCallback, useMemo, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { useToast } from '@astryxdesign/core/Toast';
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  FolderClock,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import './dcRequest.css';

import {
  AFTER_LOT_OPTIONS,
  APPROVAL_ROUTE_OPTIONS,
  buildParamsForProgramAndModules,
  CHUCK_TEMP_OPTIONS,
  createEmptyDcRequestRow,
  createInitialDcRequestRows,
  DC_EQUIP_CATALOG,
  DC_LOT_CATALOG,
  DC_PROBECARD_CATALOG,
  DC_PROGRAM_CATALOG,
  DEFAULT_HEADER_STATE,
  FAB_LINE_OPTIONS,
  getRowMissingFields,
  INITIAL_SAVED_REQUESTS,
  lookupDcLotById,
  POST_PROCESS_OPTIONS,
  PRIORITY_OPTIONS,
  PROCESS_AREA_OPTIONS,
  PURPOSE_OPTIONS,
  SPEC_OUT_OPTIONS,
} from './mockCatalog';
import type {
  DcActiveCellModal,
  DcParamSetting,
  DcRequestHeaderState,
  DcRequestRow,
  DcSavedRequestSnapshot,
} from './types';
import { DcCellPickerDialog } from './components/DcCellPickerDialog';
import {
  DcSavedRequestsDialog,
  DcSubmitConfirmDialog,
} from './components/DcSavedRequestsDialog';

function formatWaferPrimary(slots: number[]): string {
  if (slots.length === 0) return 'Wafer 선택...';
  const sorted = [...slots].sort((a, b) => a - b);
  const head = sorted
    .slice(0, 2)
    .map((s) => `W${String(s).padStart(2, '0')}`)
    .join(',');
  return sorted.length > 2 ? `${head}..` : head;
}

function formatSitePrimary(siteIds: string[]): string {
  if (siteIds.length === 0) return 'Site 선택...';
  if (siteIds.length === 5) return '5-Point';
  if (siteIds.length === 9) return '9-Point';
  if (siteIds.length === 13) return '13-Point';
  return `${siteIds.slice(0, 2).join(',')}${siteIds.length > 2 ? '..' : ''}`;
}

function findOptionLabel(
  options: Array<{ value: string; label: string }>,
  val: string
): string {
  return options.find((o) => o.value === val)?.label ?? val;
}

export function DcMeasurementRequestPage() {
  const toast = useToast();

  // 1. 상단 8종 공통 헤더 상태 + 접기/펼치기
  const [header, setHeader] = useState<DcRequestHeaderState>(
    DEFAULT_HEADER_STATE
  );
  const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(false);

  // 2. 메인 스마트 스프레드시트 행 상태
  const [rows, setRows] = useState<DcRequestRow[]>(() =>
    createInitialDcRequestRows()
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // 3. 셀 팝업 및 상단 모달 상태
  const [activeCellModal, setActiveCellModal] =
    useState<DcActiveCellModal | null>(null);
  const [isSavedModalOpen, setIsSavedModalOpen] = useState(false);
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [savedSnapshots, setSavedSnapshots] = useState<
    DcSavedRequestSnapshot[]
  >(INITIAL_SAVED_REQUESTS);
  const [lastSubmittedNo, setLastSubmittedNo] = useState<string | null>(null);

  const updateHeaderField = useCallback(
    <K extends keyof DcRequestHeaderState>(
      key: K,
      value: DcRequestHeaderState[K]
    ) => {
      setHeader((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  // 1번 셀: Lot ID 입력 후 Enter 자동 조회 (뒤쪽 선택 셀은 비워두고 호환 후보군 필터만 세팅)
  const handleLookupLot = useCallback(
    (rowId: string, rawLotInput?: string) => {
      const targetRow = rows.find((r) => r.id === rowId);
      const inputVal = (rawLotInput ?? targetRow?.lotIdInput ?? '').trim();

      if (!inputVal) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === rowId
              ? { ...r, lookupError: 'Lot ID를 입력한 뒤 Enter를 누르세요.' }
              : r
          )
        );
        return;
      }

      const matched = lookupDcLotById(inputVal);
      if (!matched) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === rowId
              ? {
                  ...r,
                  lookupError: '3자리 이상 유효한 Lot 번호를 입력하세요.',
                }
              : r
          )
        );
        toast({ body: '유효한 Lot ID 형식이 아닙니다. (예: N2P-2612-01)' });
        return;
      }

      setRows((prev) =>
        prev.map((r) => {
          if (r.id !== rowId) return r;
          const isSameProductAndStep =
            r.productCode === matched.productCode &&
            r.processStep === matched.processStep;

          return {
            ...r,
            lotIdInput: matched.lotId,
            resolvedLotId: matched.lotId,
            lookupError: undefined,
            productCode: matched.productCode,
            deviceFamily: matched.deviceFamily,
            processStep: matched.processStep,
            availableSlots: matched.availableSlots,
            selectedWafers: isSameProductAndStep
              ? r.selectedWafers.filter((s) =>
                  matched.availableSlots.includes(s)
                )
              : [],
            equipId: isSameProductAndStep ? r.equipId : '',
            siteIds: isSameProductAndStep ? r.siteIds : [],
            probeCardId: isSameProductAndStep ? r.probeCardId : '',
            programId: isSameProductAndStep ? r.programId : '',
            moduleIds: isSameProductAndStep ? r.moduleIds : [],
            params: isSameProductAndStep ? r.params : [],
          };
        })
      );

      toast({
        body: `Lot 조회 완료: [${matched.lotId}] → ${matched.productCode} / ${matched.processStep} (${matched.availableSlots.length}매)`,
      });
    },
    [rows, toast]
  );

  const handleAddEmptyRow = useCallback(() => {
    const newId = `dc-row-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    setRows((prev) => [...prev, createEmptyDcRequestRow(newId)]);
  }, []);

  const handleSplitCloneRow = useCallback(
    (sourceRowId: string) => {
      setRows((prev) => {
        const idx = prev.findIndex((r) => r.id === sourceRowId);
        if (idx === -1) return prev;
        const src = prev[idx];
        const cloned: DcRequestRow = {
          ...src,
          id: `dc-split-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          params: src.params.map((p) => ({ ...p })),
          remark: src.resolvedLotId
            ? `${src.resolvedLotId} Split 추가 조건`
            : src.remark,
        };
        const next = [...prev];
        next.splice(idx + 1, 0, cloned);
        return next;
      });
      toast({
        body: '동일 Lot Split 행이 바로 아래에 복제되었습니다. Wafer·온도·프로그램을 조정하세요.',
      });
    },
    [toast]
  );

  const handleSplitCloneSelected = useCallback(() => {
    if (selectedIds.size === 0) {
      toast({ body: 'Split 복제할 행을 먼저 체크하세요.' });
      return;
    }
    setRows((prev) => {
      const next: DcRequestRow[] = [];
      for (const r of prev) {
        next.push(r);
        if (selectedIds.has(r.id)) {
          next.push({
            ...r,
            id: `dc-split-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 6)}`,
            params: r.params.map((p) => ({ ...p })),
            remark: r.resolvedLotId
              ? `${r.resolvedLotId} Split 조건`
              : r.remark,
          });
        }
      }
      return next;
    });
    toast({
      body: `선택한 ${selectedIds.size}개 행의 Split 복제본을 추가했습니다.`,
    });
  }, [selectedIds, toast]);

  const handleFillDownSettings = useCallback(() => {
    let copiedCount = 0;
    let skippedIncompatible = 0;

    setRows((prev) => {
      const targetFilter =
        selectedIds.size > 0
          ? (r: DcRequestRow) => selectedIds.has(r.id)
          : () => true;

      let lastSource: DcRequestRow | null = null;

      return prev.map((row) => {
        if (row.resolvedLotId && row.programId && row.probeCardId && !lastSource) {
          lastSource = row;
          return row;
        }

        if (!lastSource || !row.resolvedLotId || !targetFilter(row)) {
          return row;
        }

        if (row.id === lastSource.id) return row;

        const cardOk = DC_PROBECARD_CATALOG.some(
          (c) =>
            c.cardId === lastSource!.probeCardId &&
            c.compatibleProducts.includes(row.productCode) &&
            c.compatibleSteps.includes(row.processStep)
        );
        const pgmOk = DC_PROGRAM_CATALOG.some(
          (p) =>
            p.programId === lastSource!.programId &&
            p.compatibleProducts.includes(row.productCode) &&
            p.compatibleSteps.includes(row.processStep)
        );
        const equipOk = DC_EQUIP_CATALOG.some(
          (e) =>
            e.equipId === lastSource!.equipId &&
            e.supportedSteps.includes(row.processStep)
        );

        if (!cardOk || !pgmOk) {
          skippedIncompatible += 1;
          return {
            ...row,
            chuckTemp: lastSource.chuckTemp,
            siteIds: [...lastSource.siteIds],
            equipId: equipOk ? lastSource.equipId : row.equipId,
          };
        }

        copiedCount += 1;
        return {
          ...row,
          equipId: equipOk ? lastSource.equipId : row.equipId,
          chuckTemp: lastSource.chuckTemp,
          siteIds: [...lastSource.siteIds],
          probeCardId: lastSource.probeCardId,
          programId: lastSource.programId,
          moduleIds: [...lastSource.moduleIds],
          params: lastSource.params.map((p) => ({ ...p })),
        };
      });
    });

    if (copiedCount === 0 && skippedIncompatible === 0) {
      toast({
        body: '기준이 될 완성된 윗줄과 Lot 조회가 완료된 대상 행이 필요합니다.',
      });
    } else if (skippedIncompatible > 0) {
      toast({
        body: `호환 행 ${copiedCount}건 전체 채움 완료 (제품·스텝이 다른 ${skippedIncompatible}건은 온도·Site만 복사됨)`,
      });
    } else {
      toast({
        body: `윗줄의 측정 설정을 ${copiedCount}개 행에 일괄 채웠습니다.`,
      });
    }
  }, [selectedIds, toast]);

  const handleDeleteRow = useCallback((rowId: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== rowId);
      return next.length > 0
        ? next
        : [createEmptyDcRequestRow(`dc-row-${Date.now()}`)];
    });
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(rowId);
      return next;
    });
  }, []);

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    setRows((prev) => {
      const next = prev.filter((r) => !selectedIds.has(r.id));
      return next.length > 0
        ? next
        : [createEmptyDcRequestRow(`dc-row-${Date.now()}`)];
    });
    setSelectedIds(new Set());
  }, [selectedIds]);

  const handleApplyWafer = useCallback((rowId: string, slots: number[]) => {
    setRows((prev) =>
      prev.map((r) => (r.id === rowId ? { ...r, selectedWafers: slots } : r))
    );
  }, []);

  const handleApplySite = useCallback((rowId: string, siteIds: string[]) => {
    setRows((prev) =>
      prev.map((r) => (r.id === rowId ? { ...r, siteIds } : r))
    );
  }, []);

  const handleApplyProbeCard = useCallback(
    (rowId: string, cardId: string) => {
      const card = DC_PROBECARD_CATALOG.find((c) => c.cardId === cardId);
      if (!card) return;

      let didResetDownstream = false;
      setRows((prev) =>
        prev.map((r) => {
          if (r.id !== rowId || r.probeCardId === cardId) return r;

          const currentPgm = DC_PROGRAM_CATALOG.find(
            (p) => p.programId === r.programId
          );
          const pgmStillValid =
            currentPgm && currentPgm.compatibleProbeCards.includes(cardId);

          const nextProgramId = pgmStillValid ? r.programId : '';
          const nextModules = pgmStillValid
            ? r.moduleIds.filter((m) => card.supportedModules.includes(m))
            : [];
          const nextParams =
            nextProgramId && nextModules.length > 0
              ? buildParamsForProgramAndModules(
                  nextProgramId,
                  nextModules,
                  r.params
                )
              : [];

          if (
            nextProgramId !== r.programId ||
            nextModules.length !== r.moduleIds.length
          ) {
            didResetDownstream = true;
          }

          return {
            ...r,
            probeCardId: cardId,
            programId: nextProgramId,
            moduleIds: nextModules,
            params: nextParams,
          };
        })
      );

      if (didResetDownstream) {
        toast({
          body: '프로브카드 변경에 따라 비호환 프로그램·모듈 선택이 재설정되었습니다.',
        });
      }
    },
    [toast]
  );

  const handleApplyProgram = useCallback(
    (rowId: string, programId: string) => {
      let didResetModules = false;
      setRows((prev) =>
        prev.map((r) => {
          if (r.id !== rowId || r.programId === programId) return r;
          if (r.moduleIds.length > 0) didResetModules = true;
          return {
            ...r,
            programId,
            moduleIds: [],
            params: [],
          };
        })
      );
      if (didResetModules) {
        toast({
          body: '측정 프로그램이 변경되어 하위 Shot 내 모듈 및 파라미터가 초기화되었습니다.',
        });
      }
    },
    [toast]
  );

  const handleApplyModules = useCallback(
    (rowId: string, moduleIds: string[]) => {
      setRows((prev) =>
        prev.map((r) => {
          if (r.id !== rowId) return r;
          const nextParams = buildParamsForProgramAndModules(
            r.programId,
            moduleIds,
            r.params
          );
          return {
            ...r,
            moduleIds,
            params: nextParams,
          };
        })
      );
    },
    []
  );

  const handleApplyParams = useCallback(
    (rowId: string, params: DcParamSetting[]) => {
      setRows((prev) =>
        prev.map((r) => (r.id === rowId ? { ...r, params } : r))
      );
    },
    []
  );

  const handleSaveDraft = useCallback(() => {
    const activeRows = rows.filter(
      (r) => r.resolvedLotId || r.lotIdInput.trim() !== ''
    );
    if (activeRows.length === 0) {
      toast({ body: '임시저장할 입력 행이 없습니다.' });
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const savedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate()
    )} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const firstLot = activeRows[0].resolvedLotId ?? activeRows[0].lotIdInput;

    const snap: DcSavedRequestSnapshot = {
      id: `DRAFT-${Date.now()}`,
      title: `${firstLot} 외 DC 측정의뢰 임시저장`,
      savedAt,
      author: '차보람 선임',
      tag: '임시저장',
      summary: `총 ${activeRows.length}행 · ${header.fabLine} · ${header.priority}`,
      header: { ...header },
      rows: activeRows.map((r) => ({
        ...r,
        params: r.params.map((p) => ({ ...p })),
      })),
    };
    setSavedSnapshots((prev) => [snap, ...prev]);
    toast({ body: '현재 의뢰 내용이 임시저장 목록에 보관되었습니다.' });
  }, [header, rows, toast]);

  const nonEmptyRows = useMemo(
    () =>
      rows.filter(
        (r) => Boolean(r.resolvedLotId) || r.lotIdInput.trim().length > 0
      ),
    [rows]
  );

  const completedRows = useMemo(
    () => nonEmptyRows.filter((r) => getRowMissingFields(r).length === 0),
    [nonEmptyRows]
  );

  const overlapWarnings = useMemo(() => {
    const lotSlotMap = new Map<string, Set<number>>();
    const warnings: string[] = [];
    for (const r of nonEmptyRows) {
      if (!r.resolvedLotId || r.selectedWafers.length === 0) continue;
      const seen = lotSlotMap.get(r.resolvedLotId) ?? new Set<number>();
      const overlapped = r.selectedWafers.filter((s) => seen.has(s));
      if (overlapped.length > 0) {
        warnings.push(
          `${r.resolvedLotId}: ${overlapped
            .map((s) => `W${String(s).padStart(2, '0')}`)
            .join(', ')} 중복 Split`
        );
      }
      for (const s of r.selectedWafers) seen.add(s);
      lotSlotMap.set(r.resolvedLotId, seen);
    }
    return warnings;
  }, [nonEmptyRows]);

  const handleOpenSubmitCheck = useCallback(() => {
    if (nonEmptyRows.length === 0) {
      toast({ body: '최소 1개 이상의 Lot 행을 입력하고 조회해 주세요.' });
      return;
    }
    const incomplete = nonEmptyRows.find(
      (r) => getRowMissingFields(r).length > 0
    );
    if (incomplete) {
      const missing = getRowMissingFields(incomplete);
      toast({
        body: `[${
          incomplete.resolvedLotId ?? (incomplete.lotIdInput || '미조회 행')
        }] 미입력 항목: ${missing.join(', ')}`,
      });
      return;
    }
    setIsSubmitModalOpen(true);
  }, [nonEmptyRows, toast]);

  const handleConfirmSubmit = useCallback(() => {
    const reqNo = `REQ-DC-261224-${String(
      Math.floor(100 + Math.random() * 900)
    )}`;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const savedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate()
    )} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const submittedSnap: DcSavedRequestSnapshot = {
      id: reqNo,
      title: `[${reqNo}] ${completedRows[0]?.resolvedLotId ?? ''} DC 측정의뢰`,
      savedAt,
      author: '차보람 선임',
      tag: '최근제출',
      summary: `${completedRows.length}행 · 누적 Wafer ${completedRows.reduce(
        (a, r) => a + r.selectedWafers.length,
        0
      )}매`,
      header: { ...header },
      rows: completedRows.map((r) => ({
        ...r,
        params: r.params.map((p) => ({ ...p })),
      })),
    };

    setSavedSnapshots((prev) => [submittedSnap, ...prev]);
    setLastSubmittedNo(reqNo);
    setIsSubmitModalOpen(false);
    toast({
      body: `측정의뢰 [${reqNo}] 접수가 완료되었습니다.`,
    });
  }, [completedRows, header, toast]);

  const activeModalRow = useMemo(
    () =>
      activeCellModal
        ? rows.find((r) => r.id === activeCellModal.rowId) ?? null
        : null,
    [activeCellModal, rows]
  );

  const allChecked =
    rows.length > 0 && rows.every((r) => selectedIds.has(r.id));

  const totalWafers = nonEmptyRows.reduce(
    (acc, r) => acc + r.selectedWafers.length,
    0
  );

  return (
    <div className="dc-page">
      {/* 1. 상단 타이틀 및 주요 액션 바 */}
      <header className="dc-topbar">
        <div className="dc-topbar-left">
          <h2 className="dc-topbar-title">DC 공정 측정의뢰 작성</h2>
          <Badge variant="purple" label="소자평가 전용" />
          <span className="dc-topbar-sub">
            Lot 입력(Enter 조회) → 셀 클릭 팝업으로 순차 조건 지정
          </span>
        </div>

        <div className="dc-topbar-actions">
          <Button
            size="sm"
            variant="secondary"
            icon={<FolderClock size={14} />}
            label={`최근 의뢰 (${savedSnapshots.length})`}
            onClick={() => setIsSavedModalOpen(true)}
          />
          <Button
            size="sm"
            variant="secondary"
            icon={<Save size={14} />}
            label="임시저장"
            onClick={handleSaveDraft}
          />
          <Button
            size="sm"
            variant="ghost"
            icon={<RotateCcw size={14} />}
            label="초기화"
            onClick={() => {
              setHeader(DEFAULT_HEADER_STATE);
              setRows([createEmptyDcRequestRow(`dc-row-${Date.now()}`)]);
              setSelectedIds(new Set());
              setLastSubmittedNo(null);
            }}
          />
          <Button
            size="sm"
            variant="primary"
            icon={<Send size={14} />}
            label="측정의뢰 제출"
            onClick={handleOpenSubmitCheck}
          />
        </div>
      </header>

      {/* 2. 상단 8종 의뢰 공통 Selector 패널 (접기/펼치기 지원) */}
      <section
        className={`dc-header-panel ${
          isHeaderCollapsed ? 'is-collapsed' : ''
        }`}
      >
        <div className="dc-header-panel-bar">
          <div className="dc-header-panel-title">
            <span>의뢰 공통 헤더 조건 (8종)</span>
          </div>
          {isHeaderCollapsed && (
            <span className="dc-header-collapsed-summary">
              {findOptionLabel(PURPOSE_OPTIONS, header.purpose)} ·{' '}
              {findOptionLabel(FAB_LINE_OPTIONS, header.fabLine)} ·{' '}
              {findOptionLabel(PRIORITY_OPTIONS, header.priority)} ·{' '}
              {findOptionLabel(POST_PROCESS_OPTIONS, header.postProcess)}
            </span>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={
              isHeaderCollapsed ? (
                <ChevronDown size={14} />
              ) : (
                <ChevronUp size={14} />
              )
            }
            label={isHeaderCollapsed ? '헤더 펼치기' : '헤더 접기'}
            onClick={() => setIsHeaderCollapsed((prev) => !prev)}
          />
        </div>

        {!isHeaderCollapsed && (
          <div className="dc-header-grid">
            <label className="dc-selector-field">
              <span className="dc-selector-label">1. 측정 목적</span>
              <select
                className="dc-native-select"
                value={header.purpose}
                onChange={(e) => updateHeaderField('purpose', e.target.value)}
              >
                {PURPOSE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">2. 대상 Fab / 라인</span>
              <select
                className="dc-native-select"
                value={header.fabLine}
                onChange={(e) => updateHeaderField('fabLine', e.target.value)}
              >
                {FAB_LINE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">3. 공정 영역</span>
              <select
                className="dc-native-select"
                value={header.processArea}
                onChange={(e) =>
                  updateHeaderField('processArea', e.target.value)
                }
              >
                {PROCESS_AREA_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">4. 우선순위 (긴급도)</span>
              <select
                className="dc-native-select"
                value={header.priority}
                onChange={(e) => updateHeaderField('priority', e.target.value)}
              >
                {PRIORITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">5. 데이터 후처리</span>
              <select
                className="dc-native-select"
                value={header.postProcess}
                onChange={(e) =>
                  updateHeaderField('postProcess', e.target.value)
                }
              >
                {POST_PROCESS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">
                6. Spec-Out 발생 시 조치
              </span>
              <select
                className="dc-native-select"
                value={header.specOutAction}
                onChange={(e) =>
                  updateHeaderField('specOutAction', e.target.value)
                }
              >
                {SPEC_OUT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">7. 완료 후 Lot 처리</span>
              <select
                className="dc-native-select"
                value={header.afterLotAction}
                onChange={(e) =>
                  updateHeaderField('afterLotAction', e.target.value)
                }
              >
                {AFTER_LOT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="dc-selector-field">
              <span className="dc-selector-label">8. 담당 파트 / 승인선</span>
              <select
                className="dc-native-select"
                value={header.approvalRoute}
                onChange={(e) =>
                  updateHeaderField('approvalRoute', e.target.value)
                }
              >
                {APPROVAL_ROUTE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </section>

      {/* 접수 완료 / 중복 Split 안내 배너 */}
      {lastSubmittedNo && (
        <div className="dc-banner-wrap">
          <Banner
            status="success"
            isDismissable
            onDismiss={() => setLastSubmittedNo(null)}
            collapsible={false}
            title={`측정의뢰 [${lastSubmittedNo}] 접수가 완료되었습니다`}
            description="설비 디스패치 큐에 등록되었으며, 상단 '최근 의뢰'에서 언제든 동일 조건을 다시 불러올 수 있습니다."
          />
        </div>
      )}

      {overlapWarnings.length > 0 && (
        <div className="dc-banner-wrap">
          <Banner
            status="info"
            collapsible={false}
            title="동일 Lot 중복 Wafer Split 측정 안내"
            description={`${overlapWarnings.join(
              ' · '
            )} — 의도된 다중 조건 비교 측정이면 그대로 제출할 수 있습니다.`}
          />
        </div>
      )}

      {/* 3. 그리드 액션 툴바 */}
      <div className="dc-toolbar">
        <div className="dc-toolbar-group">
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus size={14} />}
            label="행 추가"
            onClick={handleAddEmptyRow}
          />
          <Button
            size="sm"
            variant="secondary"
            icon={<CopyPlus size={14} />}
            label="Split 복제"
            isDisabled={selectedIds.size === 0}
            onClick={handleSplitCloneSelected}
          />
          <Button
            size="sm"
            variant="secondary"
            icon={<ArrowDownToLine size={14} />}
            label="윗줄 설정 채우기"
            onClick={handleFillDownSettings}
          />
          {selectedIds.size > 0 && (
            <Button
              size="sm"
              variant="destructive"
              icon={<Trash2 size={14} />}
              label={`선택 삭제 (${selectedIds.size})`}
              onClick={handleDeleteSelected}
            />
          )}
        </div>

        <div className="dc-toolbar-group">
          <span className="dc-sample-label">샘플 Lot 빠른 입력:</span>
          {DC_LOT_CATALOG.slice(0, 4).map((lot) => (
            <button
              key={lot.lotId}
              type="button"
              className="dc-sample-chip"
              title={`${lot.productCode} · ${lot.processStep} (${lot.availableSlots.length}매)`}
              onClick={() => {
                const emptyTarget = rows.find(
                  (r) => !r.resolvedLotId && r.lotIdInput.trim() === ''
                );
                if (emptyTarget) {
                  handleLookupLot(emptyTarget.id, lot.lotId);
                } else {
                  const newId = `dc-row-${Date.now()}`;
                  setRows((prev) => [
                    ...prev,
                    {
                      ...createEmptyDcRequestRow(newId),
                      lotIdInput: lot.lotId,
                      resolvedLotId: lot.lotId,
                      productCode: lot.productCode,
                      deviceFamily: lot.deviceFamily,
                      processStep: lot.processStep,
                      availableSlots: lot.availableSlots,
                    },
                  ]);
                  toast({
                    body: `새 행에 [${lot.lotId}] (${lot.productCode} / ${lot.processStep}) 조회 결과를 추가했습니다.`,
                  });
                }
              }}
            >
              {lot.lotId}
            </button>
          ))}
        </div>
      </div>

      {/* 4. 메인 스마트 스프레드시트 (단일 스크롤, 잘림 0건, 좌우 Sticky 고정) */}
      <div className="dc-grid-scroll">
        <table className="dc-sheet">
          <colgroup>
            <col style={{ width: 42 }} />
            <col style={{ width: 114 }} />
            <col style={{ width: 124 }} />
            <col style={{ width: 42 }} />
            <col style={{ width: 96 }} />
            <col style={{ width: 106 }} />
            <col style={{ width: 66 }} />
            <col style={{ width: 84 }} />
            <col style={{ width: 104 }} />
            <col style={{ width: 142 }} />
            <col style={{ width: 106 }} />
            <col style={{ width: 98 }} />
            <col style={{ width: 104 }} />
            <col style={{ width: 114 }} />
          </colgroup>

          <thead>
            <tr className="dc-group-row">
              <th colSpan={2} className="dc-sticky-left-0">
                1. Lot 입력 (Enter)
              </th>
              <th colSpan={2}>자동 조회 (MES)</th>
              <th colSpan={4}>2. 대상 · 설비 · 온도 · Site</th>
              <th colSpan={4} className="is-chain-group">
                3. 순차 종속 레시피 체인 (카드·프로그램 → 모듈 → 파라미터)
              </th>
              <th>메모</th>
              <th className="dc-sticky-right">상태 · 작업</th>
            </tr>
            <tr className="dc-col-row">
              <th className="dc-sticky-left-0 is-center">
                <input
                  type="checkbox"
                  aria-label="전체 행 선택"
                  checked={allChecked}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedIds(new Set(rows.map((r) => r.id)));
                    } else {
                      setSelectedIds(new Set());
                    }
                  }}
                />
              </th>
              <th className="dc-sticky-left-1">Lot ID</th>
              <th>제품 / 공정스텝</th>
              <th className="is-center">보유</th>
              <th>대상 Wafer</th>
              <th>설비 호기</th>
              <th>온도</th>
              <th>측정 Site</th>
              <th>프로브카드</th>
              <th>측정 프로그램</th>
              <th>Shot 내 모듈</th>
              <th>세부 파라미터</th>
              <th>비고 (Split 메모)</th>
              <th className="dc-sticky-right">상태 / 복제</th>
            </tr>
          </thead>

          <tbody>
            {rows.map((row, idx) => {
              const isSelected = selectedIds.has(row.id);
              const isResolved = Boolean(row.resolvedLotId);
              const isDirtyLot =
                row.lotIdInput.trim() !== '' &&
                row.lotIdInput.trim().toUpperCase() !== row.resolvedLotId;
              const isBlank =
                !isResolved && row.lotIdInput.trim().length === 0;
              const missing = getRowMissingFields(row);
              const canOpenModule = Boolean(
                isResolved && row.probeCardId && row.programId
              );
              const canOpenParam = Boolean(
                isResolved && row.programId && row.moduleIds.length > 0
              );
              const activeParamCount = row.params.filter((p) => p.enabled).length;
              const modParamCount = row.params.filter(
                (p) => p.enabled && p.isModified
              ).length;

              const compatibleEquips = DC_EQUIP_CATALOG.filter(
                (e) =>
                  !row.processStep ||
                  e.supportedSteps.includes(row.processStep)
              );

              return (
                <tr
                  key={row.id}
                  className={isSelected ? 'is-selected' : undefined}
                >
                  {/* # & 체크박스 (Sticky Left 0) */}
                  <td className="dc-sticky-left-0">
                    <div className="dc-row-idx">
                      <input
                        type="checkbox"
                        aria-label={`${idx + 1}번 행 선택`}
                        checked={isSelected}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (checked) next.add(row.id);
                            else next.delete(row.id);
                            return next;
                          });
                        }}
                      />
                      <span>{idx + 1}</span>
                    </div>
                  </td>

                  {/* 1. Lot ID 입력 + Enter (Sticky Left 1) */}
                  <td className="dc-sticky-left-1">
                    <div className="dc-cell-input-wrap">
                      <input
                        type="text"
                        className={[
                          'dc-cell-input',
                          'is-mono',
                          row.lookupError ? 'is-error' : '',
                          isDirtyLot ? 'is-dirty' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        placeholder="Lot 입력 + ↵"
                        value={row.lotIdInput}
                        title={
                          row.lookupError ??
                          'Lot ID 입력 후 Enter 키로 제품·스텝 조회'
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((r) =>
                              r.id === row.id
                                ? {
                                    ...r,
                                    lotIdInput: val,
                                    lookupError: undefined,
                                  }
                                : r
                            )
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            handleLookupLot(row.id, row.lotIdInput);
                          }
                        }}
                      />
                      {isDirtyLot && <span className="dc-enter-hint">↵</span>}
                    </div>
                  </td>

                  {/* 2~3. 자동 조회: 제품 코드 & 공정 스텝 */}
                  <td>
                    <div className="dc-cell-readonly">
                      {isResolved ? (
                        <>
                          <span
                            className="dc-cell-mono-main"
                            title={`${row.productCode} (${row.deviceFamily})`}
                          >
                            {row.productCode}
                          </span>
                          <div className="dc-cell-sub-row">
                            <span className="dc-step-tag">
                              {row.processStep}
                            </span>
                          </div>
                        </>
                      ) : (
                        <span className="dc-muted-text">Enter 자동채움</span>
                      )}
                    </div>
                  </td>

                  {/* 4. 보유 매수 */}
                  <td className="is-center">
                    <span className={isResolved ? '' : 'dc-muted-text'}>
                      {isResolved ? `${row.availableSlots.length}매` : '-'}
                    </span>
                  </td>

                  {/* 5. 대상 Wafer (셀 클릭 팝업) */}
                  <td>
                    <button
                      type="button"
                      className="dc-picker-cell"
                      disabled={!isResolved}
                      title={
                        row.selectedWafers.length > 0
                          ? row.selectedWafers
                              .map((s) => `W${String(s).padStart(2, '0')}`)
                              .join(', ')
                          : '클릭하여 측정 대상 Wafer 슬롯 선택'
                      }
                      onClick={() =>
                        setActiveCellModal({ rowId: row.id, kind: 'wafer' })
                      }
                    >
                      <div className="dc-picker-text">
                        <span
                          className={`dc-picker-primary is-mono ${
                            row.selectedWafers.length === 0
                              ? 'is-placeholder'
                              : ''
                          }`}
                        >
                          {isResolved
                            ? formatWaferPrimary(row.selectedWafers)
                            : 'Lot 선행'}
                        </span>
                        {isResolved && row.selectedWafers.length > 0 && (
                          <span className="dc-picker-secondary">
                            총 {row.selectedWafers.length}매 선택
                          </span>
                        )}
                      </div>
                      <span className="dc-picker-icon">
                        {isResolved ? (
                          <ChevronDown size={13} />
                        ) : (
                          <Lock size={12} />
                        )}
                      </span>
                    </button>
                  </td>

                  {/* 6. 설비 호기 (행 단위 인라인 선택) */}
                  <td>
                    <div className="dc-cell-select-wrap">
                      <select
                        className="dc-cell-select"
                        aria-label={`${idx + 1}행 설비 호기`}
                        disabled={!isResolved}
                        value={row.equipId}
                        onChange={(e) => {
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((r) =>
                              r.id === row.id ? { ...r, equipId: val } : r
                            )
                          );
                        }}
                      >
                        <option value="">
                          {isResolved ? '설비 선택' : '-'}
                        </option>
                        {compatibleEquips.map((eq) => (
                          <option key={eq.equipId} value={eq.equipId}>
                            {eq.equipId}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>

                  {/* 7. 측정 온도 (행 단위 인라인 선택) */}
                  <td>
                    <div className="dc-cell-select-wrap">
                      <select
                        className="dc-cell-select"
                        aria-label={`${idx + 1}행 측정 온도`}
                        disabled={!isResolved}
                        value={row.chuckTemp}
                        onChange={(e) => {
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((r) =>
                              r.id === row.id ? { ...r, chuckTemp: val } : r
                            )
                          );
                        }}
                      >
                        {CHUCK_TEMP_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label.split(' ')[0]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>

                  {/* 8. 측정 Site (셀 클릭 팝업) */}
                  <td>
                    <button
                      type="button"
                      className="dc-picker-cell"
                      disabled={!isResolved}
                      title={
                        row.siteIds.length > 0
                          ? `선택 Site: ${row.siteIds.join(', ')}`
                          : '클릭하여 측정 Site(Shot 좌표) 선택'
                      }
                      onClick={() =>
                        setActiveCellModal({ rowId: row.id, kind: 'site' })
                      }
                    >
                      <div className="dc-picker-text">
                        <span
                          className={`dc-picker-primary ${
                            row.siteIds.length === 0 ? 'is-placeholder' : ''
                          }`}
                        >
                          {isResolved
                            ? formatSitePrimary(row.siteIds)
                            : 'Lot 선행'}
                        </span>
                        {isResolved && row.siteIds.length > 0 && (
                          <span className="dc-picker-secondary">
                            {row.siteIds.length}개 Shot
                          </span>
                        )}
                      </div>
                      <span className="dc-picker-icon">
                        {isResolved ? (
                          <ChevronDown size={13} />
                        ) : (
                          <Lock size={12} />
                        )}
                      </span>
                    </button>
                  </td>

                  {/* 9. 프로브카드 (제품·스텝 호환 팝업) */}
                  <td>
                    <button
                      type="button"
                      className="dc-picker-cell"
                      disabled={!isResolved}
                      title={
                        row.probeCardId || '클릭하여 호환 프로브카드 선택'
                      }
                      onClick={() =>
                        setActiveCellModal({
                          rowId: row.id,
                          kind: 'probeCard',
                        })
                      }
                    >
                      <div className="dc-picker-text">
                        <span
                          className={`dc-picker-primary is-mono ${
                            !row.probeCardId ? 'is-placeholder' : ''
                          }`}
                        >
                          {!isResolved
                            ? 'Lot 선행'
                            : row.probeCardId || '카드 선택...'}
                        </span>
                      </div>
                      <span className="dc-picker-icon">
                        {isResolved ? (
                          <ChevronDown size={13} />
                        ) : (
                          <Lock size={12} />
                        )}
                      </span>
                    </button>
                  </td>

                  {/* 10. 측정 프로그램 (제품·스텝·카드 호환 팝업) */}
                  <td>
                    <button
                      type="button"
                      className="dc-picker-cell"
                      disabled={!isResolved}
                      title={
                        row.programId || '클릭하여 호환 측정 프로그램 선택'
                      }
                      onClick={() =>
                        setActiveCellModal({ rowId: row.id, kind: 'program' })
                      }
                    >
                      <div className="dc-picker-text">
                        <span
                          className={`dc-picker-primary is-mono ${
                            !row.programId ? 'is-placeholder' : ''
                          }`}
                        >
                          {!isResolved
                            ? 'Lot 선행'
                            : row.programId || '프로그램 선택...'}
                        </span>
                      </div>
                      <span className="dc-picker-icon">
                        {isResolved ? (
                          <ChevronDown size={13} />
                        ) : (
                          <Lock size={12} />
                        )}
                      </span>
                    </button>
                  </td>

                  {/* 11. Shot 내 모듈 (순차 종속: 카드+프로그램 선택 후 활성화) */}
                  <td>
                    <button
                      type="button"
                      className="dc-picker-cell"
                      disabled={!canOpenModule}
                      title={
                        !canOpenModule
                          ? '먼저 프로브카드와 측정 프로그램을 선택하세요'
                          : row.moduleIds.join(', ') || '클릭하여 모듈 선택'
                      }
                      onClick={() =>
                        setActiveCellModal({ rowId: row.id, kind: 'module' })
                      }
                    >
                      <div className="dc-picker-text">
                        <span
                          className={`dc-picker-primary is-mono ${
                            row.moduleIds.length === 0 ? 'is-placeholder' : ''
                          }`}
                        >
                          {!canOpenModule
                            ? '카드·PGM 선행'
                            : row.moduleIds.length === 0
                            ? '모듈 선택...'
                            : row.moduleIds[0].replace('MOD_', '')}
                        </span>
                        {canOpenModule && row.moduleIds.length > 0 && (
                          <span className="dc-picker-secondary">
                            {row.moduleIds.length > 1
                              ? `외 ${row.moduleIds.length - 1}개 (총 ${
                                  row.moduleIds.length
                                })`
                              : '1개 모듈'}
                          </span>
                        )}
                      </div>
                      <span className="dc-picker-icon">
                        {canOpenModule ? (
                          <ChevronDown size={13} />
                        ) : (
                          <Lock size={12} />
                        )}
                      </span>
                    </button>
                  </td>

                  {/* 12. 세부 파라미터 (순차 종속: 모듈 선택 후 활성화) */}
                  <td>
                    <button
                      type="button"
                      className="dc-picker-cell"
                      disabled={!canOpenParam}
                      title={
                        !canOpenParam
                          ? '먼저 Shot 내 모듈을 선택하세요'
                          : '클릭하여 DC 측정항목 및 Bias·Compliance 조건 조정'
                      }
                      onClick={() =>
                        setActiveCellModal({ rowId: row.id, kind: 'param' })
                      }
                    >
                      <div className="dc-picker-text">
                        <span
                          className={`dc-picker-primary ${
                            !canOpenParam ? 'is-placeholder' : ''
                          }`}
                        >
                          {!canOpenParam
                            ? '모듈 선행'
                            : `${activeParamCount}/${row.params.length} 항목`}
                        </span>
                        {canOpenParam && (
                          <span
                            className={`dc-picker-secondary ${
                              modParamCount > 0 ? 'is-accent' : ''
                            }`}
                          >
                            {modParamCount > 0
                              ? `오버라이드 ${modParamCount}건`
                              : '표준 조건'}
                          </span>
                        )}
                      </div>
                      <span className="dc-picker-icon">
                        {canOpenParam ? (
                          <SlidersHorizontal size={12} />
                        ) : (
                          <Lock size={12} />
                        )}
                      </span>
                    </button>
                  </td>

                  {/* 13. 비고 (Split 메모) */}
                  <td>
                    <div className="dc-cell-input-wrap">
                      <input
                        type="text"
                        className="dc-cell-input"
                        placeholder="Split 메모 입력..."
                        value={row.remark}
                        title={row.remark}
                        onChange={(e) => {
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((r) =>
                              r.id === row.id ? { ...r, remark: val } : r
                            )
                          );
                        }}
                      />
                    </div>
                  </td>

                  {/* 14. 상태 & 행 작업 (Sticky Right) */}
                  <td className="dc-sticky-right">
                    <div className="dc-status-actions">
                      {isBlank ? (
                        <span className="dc-status-pill is-idle">대기</span>
                      ) : missing.length === 0 ? (
                        <span className="dc-status-pill is-done">완료</span>
                      ) : (
                        <span
                          className="dc-status-pill is-missing"
                          title={`미입력: ${missing.join(', ')}`}
                        >
                          미입력 {missing.length}
                        </span>
                      )}

                      <div className="dc-row-btns">
                        <button
                          type="button"
                          className="dc-row-icon-btn"
                          disabled={!isResolved}
                          title="이 행을 바로 아래에 Split 복제"
                          aria-label="동일 Lot Split 행 복제"
                          onClick={() => handleSplitCloneRow(row.id)}
                        >
                          <CopyPlus size={14} />
                        </button>
                        <button
                          type="button"
                          className="dc-row-icon-btn is-danger"
                          title="행 삭제"
                          aria-label="행 삭제"
                          onClick={() => handleDeleteRow(row.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 5. 하단 요약 푸터 */}
      <footer className="dc-footer">
        <div className="dc-footer-stats">
          <span>
            완료 <strong>{completedRows.length}</strong> / 작성중{' '}
            <strong>{nonEmptyRows.length}</strong>행
          </span>
          <span>
            누적 측정 Wafer <strong>{totalWafers}매</strong>
          </span>
        </div>
        <span>
          순차 종속: [Lot Enter 조회] → [Wafer·설비·Site·카드·프로그램] → [Shot
          내 모듈] → [세부 파라미터]
        </span>
      </footer>

      {/* 셀 클릭 선택 팝업 */}
      <DcCellPickerDialog
        modal={activeCellModal}
        row={activeModalRow}
        onClose={() => setActiveCellModal(null)}
        onApplyWafer={handleApplyWafer}
        onApplySite={handleApplySite}
        onApplyProbeCard={handleApplyProbeCard}
        onApplyProgram={handleApplyProgram}
        onApplyModules={handleApplyModules}
        onApplyParams={handleApplyParams}
      />

      {/* 최근 의뢰 / 임시저장 불러오기 모달 */}
      <DcSavedRequestsDialog
        isOpen={isSavedModalOpen}
        onOpenChange={setIsSavedModalOpen}
        snapshots={savedSnapshots}
        onLoadSnapshot={(snap) => {
          setHeader({ ...snap.header });
          setRows([
            ...snap.rows.map((r, i) => ({
              ...r,
              id: `loaded-${Date.now()}-${i}`,
              params: r.params.map((p) => ({ ...p })),
            })),
            createEmptyDcRequestRow(`loaded-empty-${Date.now()}`),
          ]);
          setSelectedIds(new Set());
          toast({ body: `[${snap.title}] 구성을 그리드에 불러왔습니다.` });
        }}
        onDeleteSnapshot={(id) =>
          setSavedSnapshots((prev) => prev.filter((s) => s.id !== id))
        }
      />

      {/* 의뢰 제출 최종 확인 모달 */}
      <DcSubmitConfirmDialog
        isOpen={isSubmitModalOpen}
        onOpenChange={setIsSubmitModalOpen}
        header={header}
        validRows={completedRows}
        overlapWarnings={overlapWarnings}
        onConfirmSubmit={handleConfirmSubmit}
      />
    </div>
  );
}
