import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Popover } from '@astryxdesign/core/Popover';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Collapsible } from '@astryxdesign/core/Collapsible';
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
import { useToast } from '@astryxdesign/core/Toast';
import { Plus, Copy, Trash2, Sparkles } from 'lucide-react';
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
import type { BuildPlanResult, TpDut, TpSpec, TpState } from '../types';

export interface DutSpecTabProps {
  state: TpState;
  plan: BuildPlanResult;
  excelModeGlobal: boolean;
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
  onUpdateDuts,
  onUpdateSpecs,
}: DutSpecTabProps) {
  const toast = useToast();
  const [selectedDutId, setSelectedDutId] = useState<string>(
    state.duts[0]?.id ?? ''
  );
  const [viewMode, setViewMode] = useState<DutViewMode>('click-edit');
  const [activeCell, setActiveCell] = useState<string | null>(null);
  const [excelLocalS, setExcelLocalS] = useState(false);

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

  const handleCopyDut = () => {
    const target = state.duts.find((d) => d.id === selectedDutId) ?? state.duts[0];
    if (!target) return;
    const copy: TpDut = {
      ...target,
      id: nextUid('dut'),
      dut: `${target.dut}_COPY`,
      pins: [...target.pins],
      specValues: { ...target.specValues },
    };
    onUpdateDuts((prev) => [...prev, copy]);
    setSelectedDutId(copy.id);
    toast({ body: `DUT [${target.dut}] 복사` });
  };

  const handleDeleteDut = () => {
    if (!selectedDutId) return;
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

  const dutRows: DutRow[] = useMemo(
    () => state.duts.map((d, idx) => ({ ...d, rowNum: idx + 1 })),
    [state.duts]
  );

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
        width: pixel(64),
        align: 'center',
        renderCell: (item) => (
          <Button
            size="sm"
            variant={selectedDutId === item.id ? 'primary' : 'ghost'}
            label={`${item.rowNum}`}
            onClick={() => setSelectedDutId(item.id)}
          />
        ),
      },
      {
        key: 'module',
        header: 'module',
        width: pixel(104),
        renderCell: (item) => renderTextField(item, 'module'),
      },
      {
        key: 'dut',
        header: 'DUT 이름',
        width: pixel(136),
        renderCell: (item) => renderTextField(item, 'dut'),
      },
      {
        key: 'group',
        header: 'group',
        width: pixel(108),
        renderCell: (item) => renderTextField(item, 'group'),
      },
      {
        key: 'type',
        header: 'type',
        width: pixel(148),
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
        width: pixel(136),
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
          ? '핀 번호 배정 (클릭 편집)'
          : `핀 번호 배정 (최대 ${maxPinCount})`,
        width: pixel(isClickEdit ? 280 : pinsColWidth),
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
                <Button size="sm" variant="ghost" label={summary} />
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
        header: isClickEdit ? '스펙 값 (클릭 편집)' : '스펙 값',
        width: pixel(isClickEdit ? 380 : specsColWidth),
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
                <Button size="sm" variant="ghost" label={summary} />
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
        header: isClickEdit ? 'category (클릭 토글)' : 'category',
        width: pixel(isClickEdit ? 230 : catsColWidth),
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
                label={`${item.dut} Category 토글`}
                content={
                  <VStack gap={1.5}>
                    <Text type="supporting" weight="semibold">
                      {item.dut} · 측정 항목 (ON/OFF)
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
        width: pixel(160),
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

  return (
    <VStack gap={2} height="100%" minHeight={0} width="100%">
      {/* 상단 툴바: DUT CRUD + 보기/편집 모드 전환 */}
      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <HStack gap={1.5} vAlign="center" wrap="wrap">
          <Badge variant="blue" label="DUT 1개 = 1행" />
          <DropdownMenu
            button={{
              size: 'sm',
              variant: 'secondary',
              icon: <Plus size={13} />,
              label: 'DUT 추가',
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
          <Button
            size="sm"
            variant="secondary"
            icon={<Copy size={13} />}
            label="DUT 복사"
            onClick={handleCopyDut}
          />
          <Button
            size="sm"
            variant="destructive"
            icon={<Trash2 size={13} />}
            label="DUT 삭제"
            onClick={handleDeleteDut}
          />
        </HStack>

        <SegmentedControl
          label="DUT 테이블 편집 모드"
          size="sm"
          value={effectiveMode}
          onChange={(v) => {
            setViewMode(v as DutViewMode);
            setActiveCell(null);
          }}
        >
          <SegmentedControlItem value="click-edit" label="클릭 편집 (기본)" />
          <SegmentedControlItem value="inline-form" label="전체 입력 폼" />
          <SegmentedControlItem value="excel" label="엑셀 보기" />
        </SegmentedControl>
      </HStack>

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
            plugins={{ stickyColumns: dutStickyPlugin }}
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
  );
}
