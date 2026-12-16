import { useEffect, useMemo, useState } from 'react';
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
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
import { Divider } from '@astryxdesign/core/Divider';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  Table,
  pixel,
  proportional,
  useTableStickyColumns,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Plus,
  Copy,
  Trash2,
  Sparkles,
  PanelRightOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Layers,
  AlertCircle,
  Folder,
  RotateCcw,
  Upload,
  ClipboardPaste,
  FileSpreadsheet,
  Undo2,
  Lock,
} from 'lucide-react';
import { buildLockMap, dutEntityKey, lockMapKey } from '../changeSetEngine';
import {
  downloadImportTemplate,
  mergeDutImport,
  type ImportMode,
  type ImportValidationResult,
} from '../importEngine';
import { SmartImportDialog } from './SmartImportDialog';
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
import type { ApprovalLock, BuildPlanResult, TpDut, TpSpec, TpState } from '../types';

export interface DutSpecTabProps {
  state: TpState;
  plan: BuildPlanResult;
  excelModeGlobal: boolean;
  locks?: ApprovalLock[];
  onOpenApprovalRequest?: (requestId: number) => void;
  onUpdateDuts: (updater: (prev: TpDut[]) => TpDut[]) => void;
  onUpdateSpecs: (updater: (prev: TpSpec[]) => TpSpec[]) => void;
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
  onOpenApprovalRequest,
  onUpdateDuts,
  onUpdateSpecs,
}: DutSpecTabProps) {
  const toast = useToast();
  const lockMap = useMemo(() => buildLockMap(locks ?? []), [locks]);
  const [selectedDutId, setSelectedDutId] = useState<string>(
    state.duts[0]?.id ?? ''
  );
  const [viewMode, setViewMode] = useState<DutViewMode>('click-edit');
  const [activeCell, setActiveCell] = useState<string | null>(null);
  const [excelLocalS, setExcelLocalS] = useState(false);

  // Filters & variant UI states
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [filterModule, setFilterModule] = useState('ALL');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [isLeftPanelOpen, setIsLeftPanelOpen] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<'paste' | 'file'>('paste');
  const [importPasteText, setImportPasteText] = useState('');
  const [undoDutsSnapshot, setUndoDutsSnapshot] = useState<TpDut[] | null>(null);

  // Type이 선택된 상태에서 입력창 외 영역에 Ctrl+V 시 스마트 가져오기 모달 자동 오픈
  useEffect(() => {
    if (filterType === 'ALL' || importOpen) return;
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
    if (filterType === 'ALL') return;
    setUndoDutsSnapshot(state.duts);
    const merged = mergeDutImport(state.duts, filterType, result, mode, skipErrorRows);
    onUpdateDuts(() => merged.next);
    toast({
      body: `[${filterType}] 가져오기 완료 — 추가 ${merged.added}건, 덮어쓰기 ${merged.updated}건${
        merged.skipped > 0 ? `, 오류 제외 ${merged.skipped}건` : ''
      }`,
    });
  };

  const effectiveMode: DutViewMode = excelModeGlobal ? 'excel' : viewMode;
  const isExcelD = effectiveMode === 'excel';
  const isClickEdit = effectiveMode === 'click-edit';
  const isExcelS = excelModeGlobal || excelLocalS;

  const dutStickyPlugin = useTableStickyColumns<DutRow>({
    startKeys: ['rowNum', 'module', 'dut', 'group', 'type', 'subtype'],
  });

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

  const patchDut = (id: string, patch: Partial<TpDut>) => {
    const cur = state.duts.find((d) => d.id === id);
    if (cur) {
      const lk = lockMap.get(lockMapKey('dut', dutEntityKey(cur)));
      if (lk) {
        toast({ body: `'${cur.dut}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.` });
        return;
      }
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
    const refDut =
      position === 'below'
        ? state.duts.find((d) => d.id === selectedDutId)
        : state.duts[state.duts.length - 1];
    const slotCount = getPinSlots(state, defaultType).slots.length;
    const newDut: TpDut = {
      id: nextUid('dut'),
      module: refDut?.module || 'TEG_M01',
      dut: '',
      group: '',
      type: defaultType,
      subtype: 'DEFAULT',
      pins: Array.from({ length: slotCount }, () => ''),
      items: defaultCats,
      specValues: {},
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
    if (isClickEdit) {
      setActiveCell(`${newDut.id}::dut`);
    }
    toast({
      body:
        position === 'below'
          ? '현재 행 아래에 새 DUT(FET)를 추가했습니다.'
          : '맨 아래 행에 새 DUT(FET)를 추가했습니다.',
    });
  };

  const handleCopyDut = (position: 'below' | 'bottom') => {
    const target = state.duts.find((d) => d.id === selectedDutId) ?? state.duts[0];
    if (!target) return;
    const copy: TpDut = {
      ...target,
      id: nextUid('dut'),
      dut: `${target.dut}_COPY`,
      pins: [...target.pins],
      specValues: { ...target.specValues },
    };
    onUpdateDuts((prev) => {
      if (position === 'below') {
        const idx = prev.findIndex((d) => d.id === selectedDutId);
        if (idx >= 0) {
          return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
        }
      }
      return [...prev, copy];
    });
    setSelectedDutId(copy.id);
    toast({
      body:
        position === 'below'
          ? `DUT [${target.dut}]를 현재 행 아래에 복사했습니다.`
          : `DUT [${target.dut}]를 맨 아래 행에 복사했습니다.`,
    });
  };

  const handleDeleteDut = () => {
    if (!selectedDutId) return;
    const cur = state.duts.find((d) => d.id === selectedDutId);
    if (cur) {
      const lk = lockMap.get(lockMapKey('dut', dutEntityKey(cur)));
      if (lk) {
        toast({ body: `'${cur.dut}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 삭제할 수 없습니다.` });
        return;
      }
    }
    onUpdateDuts((prev) => prev.filter((d) => d.id !== selectedDutId));
    toast({ body: '선택된 DUT를 삭제했습니다.' });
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
    const q = searchQuery.trim().toLowerCase();
    return state.duts
      .map((d, idx) => ({ ...d, rowNum: idx + 1 }))
      .filter((d) => {
        if (filterType !== 'ALL' && d.type !== filterType) return false;
        if (filterModule !== 'ALL' && d.module !== filterModule) return false;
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
  }, [filterModule, filterType, onlyErrors, plan.dutInfoMap, searchQuery, state.duts]);

  const moduleCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of state.duts) {
      const k = d.module || '(미지정)';
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return Array.from(m.entries());
  }, [state.duts]);

  const typeCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of state.duts) {
      const k = d.type || '(미지정)';
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return Array.from(m.entries());
  }, [state.duts]);

  const errorDutCount = useMemo(
    () =>
      state.duts.filter((d) => {
        const info = plan.dutInfoMap[d.id];
        return Boolean(info && (info.errs.length > 0 || info.errorRowCount > 0));
      }).length,
    [plan.dutInfoMap, state.duts]
  );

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
    () => state.duts.find((d) => d.id === selectedDutId) ?? state.duts[0] ?? null,
    [selectedDutId, state.duts]
  );

  const selectedDutPlanRows = useMemo(
    () => (selectedDut ? plan.rows.filter((r) => r.dutId === selectedDut.id) : []),
    [plan.rows, selectedDut]
  );

  const passPct =
    plan.rows.length > 0
      ? Math.round((plan.okCount / plan.rows.length) * 100)
      : 100;

  const hasActiveFilter =
    filterModule !== 'ALL' ||
    filterType !== 'ALL' ||
    onlyErrors ||
    searchQuery.trim().length > 0;

  const clearAllFilters = () => {
    setFilterModule('ALL');
    setFilterType('ALL');
    setOnlyErrors(false);
    setSearchQuery('');
  };

  const specRows: SpecRow[] = useMemo(
    () => state.specs.map((s, idx) => ({ ...s, rowNum: idx + 1 })),
    [state.specs]
  );

  const dutColumns: TableColumn<DutRow>[] = useMemo(() => {
    const renderTextField = (
      item: DutRow,
      field: 'module' | 'dut' | 'group'
    ) => {
      if (isExcelD) return <Text type="code">{item[field]}</Text>;
      if (isClickEdit) {
        const ck = `${item.id}::${field}`;
        if (activeCell === ck) {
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
        renderCell: (item) => (
          <Button
            size="sm"
            variant={selectedDutId === item.id ? 'primary' : 'ghost'}
            aria-pressed={selectedDutId === item.id}
            tooltip="행 선택 (복사·삭제·아래 행 추가 대상)"
            label={`${item.rowNum}`}
            onClick={() => setSelectedDutId(item.id)}
          />
        ),
      },
      {
        key: 'rev_no',
        header: '버전',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          const lk = lockMap.get(lockMapKey('dut', dutEntityKey(item)));
          if (lk) {
            return (
              <Button
                size="sm"
                variant="secondary"
                icon={<Lock size={13} />}
                label="결재중"
                isIconOnly
                tooltip={`결재중 (#${lk.request_id} · ${lk.locked_by}) — 클릭하여 확인`}
                onClick={() => onOpenApprovalRequest?.(lk.request_id)}
              />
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
        width: isClickEdit ? proportional(1, { minWidth: 74 }) : pixel(104),
        renderCell: (item) => renderTextField(item, 'module'),
      },
      {
        key: 'dut',
        header: 'DUT 이름',
        width: isClickEdit ? proportional(1.2, { minWidth: 88 }) : pixel(136),
        renderCell: (item) => renderTextField(item, 'dut'),
      },
      {
        key: 'group',
        header: 'group',
        width: isClickEdit ? proportional(0.9, { minWidth: 68 }) : pixel(108),
        renderCell: (item) => renderTextField(item, 'group'),
      },
      {
        key: 'type',
        header: 'type',
        width: isClickEdit ? proportional(1.1, { minWidth: 86 }) : pixel(148),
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
        width: isClickEdit ? proportional(1, { minWidth: 78 }) : pixel(136),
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
          ? proportional(1.5, { minWidth: 96 })
          : pixel(pinsColWidth),
        renderCell: (item) => {
          const { slots, requiredCount } = getPinSlots(state, item.type);
          const summary =
            slots.map((s, i) => `${s}=${item.pins[i] ?? ''}`).join(', ') || '-';
          if (isExcelD) return <Text type="code">{summary}</Text>;

          if (isClickEdit) {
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
            const specLabels = fields.map((f) =>
              f.name === 'polarity' && polOpts.length > 0
                ? 'polarity *'
                : `${f.name}${f.unit ? `(${f.unit})` : ''}${f.req ? ' *' : ''}`
            );
            return (
              <Popover
                width={280}
                padding={3}
                placement="below"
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
        width: isClickEdit
          ? proportional(1.6, { minWidth: 108 })
          : pixel(catsColWidth),
        renderCell: (item) => {
          const typeItems = getItemsOfType(state, item.type);
          const activeSet = new Set(splitList(item.items));
          if (isExcelD) return <Text type="code">{item.items || '-'}</Text>;

          if (isClickEdit) {
            return (
              <Popover
                width={260}
                padding={3}
                placement="below"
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
        width: pixel(isClickEdit ? 84 : 160),
        renderCell: (item) => {
          const info = plan.dutInfoMap[item.id];
          if (!info || (info.errs.length === 0 && info.errorRowCount === 0)) {
            return <Badge variant="green" label="OK" />;
          }
          return (
            <Badge
              variant="red"
              label={info.errs[0] || `오류 ${info.errorRowCount}건`}
            />
          );
        },
      },
    ];
  }, [
    activeCell,
    catsColWidth,
    inlinePinW,
    inlineSpecW,
    isClickEdit,
    isExcelD,
    maxPinCount,
    pinsColWidth,
    plan.dutInfoMap,
    selectedDutId,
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

  const toolbarBlock = (
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <HStack gap={1.5} vAlign="center" wrap="wrap">
        <Button
          size="sm"
          variant="ghost"
          icon={
            isLeftPanelOpen ? (
              <PanelLeftClose size={14} />
            ) : (
              <PanelLeftOpen size={14} />
            )
          }
          label={isLeftPanelOpen ? '필터 패널 접기' : '필터 패널 열기'}
          isIconOnly
          onClick={() => setIsLeftPanelOpen((v) => !v)}
        />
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
        <Button
          size="sm"
          variant="destructive"
          icon={<Trash2 size={13} />}
          label="삭제"
          onClick={handleDeleteDut}
        />
        {(() => {
          const selIdx = state.duts.findIndex((d) => d.id === selectedDutId);
          return selIdx >= 0 ? (
            <Badge variant="blue" label={`#${selIdx + 1} 선택됨`} />
          ) : null;
        })()}
        {filterType === 'ALL' ? (
          <Button
            size="sm"
            variant="secondary"
            icon={<Upload size={13} />}
            label="가져오기 (Type 선택)"
            isDisabled
            tooltip="좌측 패널에서 Type을 선택하면 해당 Type 전용 엑셀 업로드·붙여넣기가 활성화됩니다"
          />
        ) : (
          <DropdownMenu
            button={{
              size: 'sm',
              variant: 'secondary',
              icon: <Upload size={13} />,
              label: `${filterType} 가져오기`,
            }}
            items={[
              {
                id: 'paste-dut',
                label: `${filterType} 엑셀 붙여넣기 (Ctrl+V)`,
                icon: <ClipboardPaste size={13} />,
                onClick: () => {
                  setImportSource('paste');
                  setImportPasteText('');
                  setImportOpen(true);
                },
              },
              {
                id: 'upload-dut',
                label: `${filterType} 엑셀/CSV 업로드 (.xlsx · .csv)`,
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
                label: `${filterType} 전용 양식 다운로드 (.xlsx)`,
                icon: <FileSpreadsheet size={13} />,
                onClick: () =>
                  downloadImportTemplate(state, {
                    kind: 'dut',
                    typeName: filterType,
                  }),
              },
            ]}
          />
        )}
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

      <HStack gap={1.5} vAlign="center" wrap="wrap">
        <Button
          size="sm"
          variant={isInspectorOpen ? 'primary' : 'secondary'}
          icon={<PanelRightOpen size={13} />}
          label="상세 인스펙터"
          onClick={() => setIsInspectorOpen((v) => !v)}
        />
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
      </HStack>
    </HStack>
  );

  const activeFilterStrip = hasActiveFilter ? (
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <HStack gap={1} vAlign="center" wrap="wrap">
        <Text type="supporting" color="secondary">
          필터 적용:
        </Text>
        {filterModule !== 'ALL' && (
          <Token
            size="sm"
            color="blue"
            label={`Module: ${filterModule}`}
            onRemove={() => setFilterModule('ALL')}
          />
        )}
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
          표시 {dutRows.length} / 전체 {state.duts.length} DUT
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
      <Layout
        defaultHasDividers
        start={
          isLeftPanelOpen ? (
            <LayoutPanel width={224} padding={3}>
              <ScrollableArea
                label="Module 및 Type 필터 패널"
                axis="block"
                height="100%"
              >
                <VStack gap={3}>
                  {/* 검증 요약 카드 (Astryx ProgressBar + 상태 배지) */}
                  <Card variant="muted" padding={3}>
                    <VStack gap={1.5}>
                      <HStack hAlign="between" vAlign="center">
                        <Text type="supporting" weight="semibold">
                          테스트플랜 검증
                        </Text>
                        <Badge
                          variant={plan.errCount > 0 ? 'red' : 'green'}
                          label={
                            plan.errCount > 0
                              ? `오류 ${plan.errCount}`
                              : '모두 정상'
                          }
                        />
                      </HStack>
                      <ProgressBar
                        label="검증 통과율"
                        isLabelHidden
                        value={passPct}
                        max={100}
                        variant={plan.errCount > 0 ? 'warning' : 'success'}
                      />
                      <HStack hAlign="between" vAlign="center">
                        <Text type="supporting" color="secondary">
                          정상 {plan.okCount} / {plan.rows.length}행
                        </Text>
                        <Text type="supporting" weight="semibold">
                          {passPct}%
                        </Text>
                      </HStack>
                    </VStack>
                  </Card>

                  {/* 빠른 보기 (List + ListItem) */}
                  <VStack gap={1}>
                    <HStack hAlign="between" vAlign="center">
                      <Text type="supporting" weight="semibold" color="secondary">
                        빠른 보기
                      </Text>
                      {hasActiveFilter && (
                        <Button
                          size="sm"
                          variant="ghost"
                          label="초기화"
                          onClick={clearAllFilters}
                        />
                      )}
                    </HStack>
                    <List density="compact">
                      <ListItem
                        label="전체 DUT"
                        startContent={<Layers size={14} />}
                        endContent={
                          <Badge
                            variant={
                              filterModule === 'ALL' &&
                              filterType === 'ALL' &&
                              !onlyErrors
                                ? 'blue'
                                : 'neutral'
                            }
                            label={`${state.duts.length}`}
                          />
                        }
                        isSelected={
                          filterModule === 'ALL' &&
                          filterType === 'ALL' &&
                          !onlyErrors
                        }
                        onClick={() => {
                          setFilterModule('ALL');
                          setFilterType('ALL');
                          setOnlyErrors(false);
                        }}
                      />
                      <ListItem
                        label="오류 DUT만"
                        startContent={<AlertCircle size={14} />}
                        endContent={
                          <Badge
                            variant={errorDutCount > 0 ? 'red' : 'green'}
                            label={`${errorDutCount}`}
                          />
                        }
                        isSelected={onlyErrors}
                        onClick={() => setOnlyErrors((v) => !v)}
                      />
                    </List>
                  </VStack>

                  <Divider />

                  {/* Module별 필터 */}
                  <VStack gap={1}>
                    <HStack hAlign="between" vAlign="center">
                      <Text type="supporting" weight="semibold" color="secondary">
                        Module
                      </Text>
                      <Text type="supporting" color="secondary">
                        {moduleCounts.length}
                      </Text>
                    </HStack>
                    <List density="compact">
                      {moduleCounts.map(([mod, cnt]) => (
                        <ListItem
                          key={mod}
                          label={mod}
                          startContent={<Folder size={13} />}
                          endContent={
                            <Badge
                              variant={
                                filterModule === mod ? 'blue' : 'neutral'
                              }
                              label={`${cnt}`}
                            />
                          }
                          isSelected={filterModule === mod}
                          onClick={() =>
                            setFilterModule((cur) =>
                              cur === mod ? 'ALL' : mod
                            )
                          }
                        />
                      ))}
                    </List>
                  </VStack>

                  <Divider />

                  {/* Type별 필터 */}
                  <VStack gap={1}>
                    <HStack hAlign="between" vAlign="center">
                      <Text type="supporting" weight="semibold" color="secondary">
                        Type
                      </Text>
                      <Text type="supporting" color="secondary">
                        {typeCounts.length}
                      </Text>
                    </HStack>
                    <List density="compact">
                      {typeCounts.map(([tp, cnt]) => {
                        const hasErr = typeErrorSet.has(tp);
                        return (
                          <ListItem
                            key={tp}
                            label={tp}
                            endContent={
                              <Badge
                                variant={
                                  filterType === tp
                                    ? 'blue'
                                    : hasErr
                                    ? 'red'
                                    : 'neutral'
                                }
                                label={`${cnt}`}
                              />
                            }
                            isSelected={filterType === tp}
                            onClick={() =>
                              setFilterType((cur) => (cur === tp ? 'ALL' : tp))
                            }
                          />
                        );
                      })}
                    </List>
                  </VStack>
                </VStack>
              </ScrollableArea>
            </LayoutPanel>
          ) : undefined
        }
        content={
          <LayoutContent padding={0}>
            <VStack gap={2} padding={3} height="100%" minHeight={0} width="100%">
              {toolbarBlock}
              {activeFilterStrip}

              {/* 메인 DUT 스프레드: 남은 화면 높이를 꽉 채우고 내부 세로·가로 스크롤 */}
              <StackItem size="fill" isScrollable>
                <Card padding={0} variant="default" height="100%" width="100%">
                  <Table
                    idKey="id"
                    data={dutRows}
                    columns={dutColumns}
                    density={isExcelD || isClickEdit ? 'compact' : 'balanced'}
                    dividers={isExcelD ? 'grid' : 'rows'}
                    textOverflow="truncate"
                    plugins={
                      isClickEdit
                        ? undefined
                        : { stickyColumns: dutStickyPlugin }
                    }
                  />
                </Card>
              </StackItem>

              {/* 하단 접이식: 스펙 단위·기본값 */}
              <Collapsible
                defaultIsOpen={false}
                trigger={
                  <Text type="supporting" weight="semibold">
                    스펙 단위·기본값 ({state.specs.length})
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
                  <Table
                    idKey="id"
                    data={specRows}
                    columns={specColumns}
                    density={isExcelS ? 'compact' : 'balanced'}
                    dividers={isExcelS ? 'grid' : 'rows'}
                  />
                </VStack>
              </Collapsible>
            </VStack>
          </LayoutContent>
        }
      />

      {/* 우측 상세 인스펙터 Drawer (선택 DUT 빠른 편집 + 실시간 생성 플랜 미리보기) */}
      {selectedDut && (
        <Drawer
          isOpen={isInspectorOpen}
          onOpenChange={setIsInspectorOpen}
          side="end"
          width={440}
          hasScrim={false}
          label="DUT 상세 인스펙터"
        >
          <Layout
            defaultHasDividers
            header={
              <DrawerHeader
                title={`${selectedDut.dut || '(새 DUT)'} 상세 인스펙터`}
                subtitle={`${selectedDut.module} · ${selectedDut.type} / ${selectedDut.subtype || 'DEFAULT'}`}
                onOpenChange={setIsInspectorOpen}
              />
            }
            content={
              <LayoutContent>
                <VStack gap={3}>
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
                      return (
                        <Badge
                          variant={hasErr ? 'red' : 'green'}
                          label={hasErr ? info?.errs[0] || '오류 있음' : '검증 정상'}
                        />
                      );
                    })()}
                  </HStack>

                  {/* 핀 번호 빠른 편집 */}
                  <VStack gap={1.5}>
                    <Text type="supporting" weight="semibold">
                      핀 번호 배정
                    </Text>
                    {(() => {
                      const { slots, requiredCount } = getPinSlots(
                        state,
                        selectedDut.type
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
                      <Text type="supporting" weight="semibold">
                        소자 스펙 값
                      </Text>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Sparkles size={12} />}
                        label="기본값 채우기"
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
                      return (
                        <Grid columns={2} gap={1.5}>
                          {fields.map((f) =>
                            f.name === 'polarity' && polOpts.length > 0 ? (
                              <Selector
                                key={f.name}
                                label="polarity *"
                                size="sm"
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
                    <Text type="supporting" weight="semibold">
                      실시간 생성 테스트플랜 ({selectedDutPlanRows.length}행)
                    </Text>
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
                                <Badge
                                  variant={
                                    row.errs.length > 0 ? 'red' : 'green'
                                  }
                                  label={
                                    row.errs.length > 0 ? '오류' : 'OK'
                                  }
                                />
                              </HStack>
                              <Text type="supporting" color="secondary">
                                {row.sdk_algorithm}
                              </Text>
                            </VStack>
                          </Card>
                        ))}
                      </VStack>
                    )}
                  </VStack>
                </VStack>
              </LayoutContent>
            }
          />
        </Drawer>
      )}
      {/* Type 전용 스마트 가져오기 모달 (붙여넣기 / .xlsx 업로드 / 사전 검증) */}
      {filterType !== 'ALL' && (
        <SmartImportDialog
          isOpen={importOpen}
          onOpenChange={setImportOpen}
          state={state}
          target={{ kind: 'dut', typeName: filterType }}
          initialSource={importSource}
          initialPasteText={importPasteText}
          onApplyDut={handleApplyDutImport}
        />
      )}
    </>
  );
}
