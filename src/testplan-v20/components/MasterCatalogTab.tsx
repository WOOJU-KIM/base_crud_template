import { useEffect, useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Popover } from '@astryxdesign/core/Popover';
import { Divider } from '@astryxdesign/core/Divider';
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
import { Plus, Copy, Trash2 } from 'lucide-react';
import { getItemsOfType, kvLines, nextUid, splitList } from '../engine';
import type { TpAlg, TpItem, TpState, TpType } from '../types';

export interface MasterCatalogTabProps {
  state: TpState;
  excelModeGlobal: boolean;
  onUpdateTypes: (updater: (prev: TpType[]) => TpType[]) => void;
  onUpdateItems: (updater: (prev: TpItem[]) => TpItem[]) => void;
  onUpdateAlgs: (updater: (prev: TpAlg[]) => TpAlg[]) => void;
}

type TypeRow = TpType & { rowNum: number } & Record<string, unknown>;
type ItemRow = TpItem & { rowNum: number } & Record<string, unknown>;
type AlgRow = TpAlg & { rowNum: number } & Record<string, unknown>;
type TableViewMode = 'click-edit' | 'inline-form' | 'excel';

const PARAM_TYPES = ['REAL', 'STRING', 'INTEGER', 'NUM_STRING', 'REAL_LIST'] as const;

interface AlgParamEntry {
  name: string;
  type: string;
  domain: 'device' | 'test';
  signed: boolean;
}

function splitTokens(s: string): string[] {
  return String(s || '')
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function parseAlgParams(text: string): AlgParamEntry[] {
  let dom: 'device' | 'test' = 'test';
  const out: AlgParamEntry[] = [];
  String(text || '')
    .split(/\r?\n/)
    .forEach((raw) => {
      const l = raw.trim();
      if (!l) return;
      if (l === '[소자]') {
        dom = 'device';
        return;
      }
      if (l === '[테스트]') {
        dom = 'test';
        return;
      }
      const idx = l.indexOf(':');
      const nm = (idx > 0 ? l.slice(0, idx) : l).trim();
      const rest = idx > 0 ? l.slice(idx + 1).split(':') : [''];
      const ty = (rest[0] || '').trim() || 'STRING';
      const signed = (rest[1] || '').trim() === '±';
      if (nm) {
        out.push({ name: nm, type: ty, domain: dom, signed });
      }
    });
  return out;
}

function serializeAlgParams(list: AlgParamEntry[]): string {
  const lines: string[] = [];
  const groups: Array<{ domain: 'device' | 'test'; header: string }> = [
    { domain: 'device', header: '[소자]' },
    { domain: 'test', header: '[테스트]' },
  ];
  for (const g of groups) {
    const items = list.filter((p) => p.domain === g.domain && p.name.trim());
    if (items.length > 0) {
      lines.push(g.header);
      for (const p of items) {
        lines.push(`${p.name.trim()}:${p.type || 'STRING'}${p.signed ? ':±' : ''}`);
      }
    }
  }
  return lines.join('\n');
}

interface ListEditPopoverProps {
  title: string;
  value: string;
  emptyText?: string;
  placeholder?: string;
  onChange: (nextJoined: string) => void;
}

/**
 * 콤마+스페이스(", ")로 연결되는 다중 항목(pin_order, categories, specs, pin_keys, outputs 등)용
 * 세로 리스트 편집 팝오버 (행 추가 / 삭제 지원)
 */
function ListEditPopover({
  title,
  value,
  emptyText = '-',
  placeholder = '항목 입력',
  onChange,
}: ListEditPopoverProps) {
  const [drafts, setDrafts] = useState<string[]>(() => splitTokens(value));

  useEffect(() => {
    const incoming = splitTokens(value);
    const currentJoined = drafts
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ');
    if (incoming.join(', ') !== currentJoined) {
      setDrafts(incoming);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const normalizedDisplay = splitTokens(value).join(', ');
  const nonEmptyCount = drafts.filter((s) => s.trim().length > 0).length;

  const commit = (next: string[]) => {
    setDrafts(next);
    onChange(
      next
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ')
    );
  };

  return (
    <Popover
      width={290}
      padding={3}
      placement="below"
      label={`${title} 편집`}
      content={
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center">
            <Text type="supporting" weight="semibold">
              {title}
            </Text>
            <Badge variant="neutral" label={`${nonEmptyCount}개`} />
          </HStack>

          {drafts.length === 0 ? (
            <Text type="supporting" color="secondary">
              등록된 항목이 없습니다. 아래 [행 추가]를 눌러 입력하세요.
            </Text>
          ) : (
            <ScrollableArea
              label={`${title} 항목 목록`}
              axis="block"
              height={drafts.length > 6 ? 270 : undefined}
            >
              <VStack gap={1.5}>
                {drafts.map((entry, idx) => (
                  <HStack key={idx} gap={1} vAlign="center">
                    <Text type="supporting" color="secondary">
                      {idx + 1}
                    </Text>
                    <StackItem size="fill">
                      <TextInput
                        label={`${title} ${idx + 1}`}
                        isLabelHidden
                        size="sm"
                        placeholder={placeholder}
                        hasAutoFocus={idx === drafts.length - 1 && entry === ''}
                        value={entry}
                        onChange={(v) =>
                          commit(drafts.map((d, i) => (i === idx ? v : d)))
                        }
                      />
                    </StackItem>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={13} />}
                      label={`${idx + 1}번 항목 삭제`}
                      isIconOnly
                      onClick={() =>
                        commit(drafts.filter((_, i) => i !== idx))
                      }
                    />
                  </HStack>
                ))}
              </VStack>
            </ScrollableArea>
          )}

          <HStack hAlign="between" vAlign="center">
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus size={13} />}
              label="행 추가"
              onClick={() => setDrafts((prev) => [...prev, ''])}
            />
            <Text type="supporting" color="secondary">
              연결 구분자: &quot;, &quot;
            </Text>
          </HStack>
        </VStack>
      }
    >
      <Button
        size="sm"
        variant="ghost"
        label={normalizedDisplay || emptyText}
      />
    </Popover>
  );
}

interface AlgParamsEditPopoverProps {
  title: string;
  value: string;
  onChange: (nextSerialized: string) => void;
}

/**
 * C. Algorithm 파라미터([소자] / [테스트] 2그룹 + 이름·타입) 세로 편집 팝오버
 */
function AlgParamsEditPopover({
  title,
  value,
  onChange,
}: AlgParamsEditPopoverProps) {
  const [drafts, setDrafts] = useState<AlgParamEntry[]>(() =>
    parseAlgParams(value)
  );

  useEffect(() => {
    const incoming = parseAlgParams(value);
    if (serializeAlgParams(incoming) !== serializeAlgParams(drafts)) {
      setDrafts(incoming);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = (next: AlgParamEntry[]) => {
    setDrafts(next);
    onChange(serializeAlgParams(next));
  };

  const devCount = drafts.filter((p) => p.domain === 'device' && p.name.trim()).length;
  const testCount = drafts.filter((p) => p.domain === 'test' && p.name.trim()).length;
  const totalCount = devCount + testCount;

  const triggerLabel =
    totalCount === 0 ? '-' : `소자 ${devCount}개, 테스트 ${testCount}개`;

  const renderGroup = (domain: 'device' | 'test', label: string) => {
    const groupIndices = drafts
      .map((p, idx) => ({ p, idx }))
      .filter((x) => x.p.domain === domain);

    return (
      <VStack gap={1.5}>
        <HStack hAlign="between" vAlign="center">
          <Badge
            variant={domain === 'device' ? 'teal' : 'blue'}
            label={`${label} (${groupIndices.length})`}
          />
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus size={12} />}
            label={`${label} 추가`}
            onClick={() =>
              setDrafts((prev) => [
                ...prev,
                { name: '', type: 'REAL', domain, signed: false },
              ])
            }
          />
        </HStack>
        {groupIndices.length === 0 ? (
          <Text type="supporting" color="secondary">
            등록된 {label} 파라미터 없음
          </Text>
        ) : (
          <VStack gap={1}>
            {groupIndices.map(({ p, idx }) => {
              const typeOpts = (
                PARAM_TYPES.includes(p.type as (typeof PARAM_TYPES)[number])
                  ? [...PARAM_TYPES]
                  : [...PARAM_TYPES, p.type]
              ).map((t) => ({ value: t, label: t }));
              return (
                <HStack key={idx} gap={1} vAlign="center">
                  <StackItem size="fill">
                    <TextInput
                      label={`${label} 파라미터 이름`}
                      isLabelHidden
                      size="sm"
                      placeholder="파라미터명"
                      hasAutoFocus={p.name === ''}
                      value={p.name}
                      onChange={(v) =>
                        commit(
                          drafts.map((item, i) =>
                            i === idx ? { ...item, name: v } : item
                          )
                        )
                      }
                    />
                  </StackItem>
                  <Selector
                    label="타입"
                    isLabelHidden
                    size="sm"
                    width={120}
                    value={p.type}
                    options={typeOpts}
                    onChange={(v) =>
                      commit(
                        drafts.map((item, i) =>
                          i === idx ? { ...item, type: v } : item
                        )
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={13} />}
                    label={`${p.name || '파라미터'} 삭제`}
                    isIconOnly
                    onClick={() =>
                      commit(drafts.filter((_, i) => i !== idx))
                    }
                  />
                </HStack>
              );
            })}
          </VStack>
        )}
      </VStack>
    );
  };

  return (
    <Popover
      width={380}
      padding={3}
      placement="below"
      label={`${title} 파라미터 편집`}
      content={
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center">
            <Text type="supporting" weight="semibold">
              {title} · 파라미터
            </Text>
            <Badge variant="neutral" label={`총 ${totalCount}개`} />
          </HStack>
          <ScrollableArea
            label={`${title} 파라미터 목록`}
            axis="block"
            height={drafts.length > 6 ? 340 : undefined}
          >
            <VStack gap={2}>
              {renderGroup('device', '소자')}
              <Divider />
              {renderGroup('test', '테스트')}
            </VStack>
          </ScrollableArea>
        </VStack>
      }
    >
      <Button size="sm" variant="ghost" label={triggerLabel} />
    </Popover>
  );
}

interface CategoryPinMapPopoverProps {
  title: string;
  pinMap: string;
  algPinKeys: string[];
  hasAlg: boolean;
  onChange: (nextPinMap: string) => void;
}

function CategoryPinMapPopover({
  title,
  pinMap,
  algPinKeys,
  hasAlg,
  onChange,
}: CategoryPinMapPopoverProps) {
  const entries = useMemo(() => kvLines(pinMap), [pinMap]);
  const mappedCount = entries.filter(([, v]) => v.trim().length > 0).length;
  const usedKeys = useMemo(() => new Set(entries.map(([k]) => k)), [entries]);
  const remainingKeys = useMemo(
    () => algPinKeys.filter((k) => !usedKeys.has(k)),
    [algPinKeys, usedKeys]
  );

  const commit = (next: Array<[string, string]>) => {
    onChange(next.map(([k, v]) => `${k}=${v}`).join('\n'));
  };

  const triggerLabel = !hasAlg
    ? '(알고리즘 선택)'
    : mappedCount > 0
    ? `${mappedCount}개 매핑`
    : '-';

  return (
    <Popover
      width={300}
      padding={3}
      placement="below"
      label={`${title} 핀 맵핑 편집`}
      content={
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center">
            <Text type="supporting" weight="semibold">
              {title} · 핀 맵핑
            </Text>
            <Badge variant="neutral" label={`${mappedCount}개`} />
          </HStack>

          {!hasAlg ? (
            <Text type="supporting" color="secondary">
              algorithm을 먼저 선택하세요.
            </Text>
          ) : entries.length === 0 ? (
            <Text type="supporting" color="secondary">
              매핑된 핀이 없습니다. 아래 버튼으로 핀 키를 추가하세요.
            </Text>
          ) : (
            <ScrollableArea
              label={`${title} 핀 맵핑 목록`}
              axis="block"
              height={entries.length > 6 ? 290 : undefined}
            >
              <VStack gap={1.5}>
                {entries.map(([k, v], idx) => (
                  <HStack key={`${k}-${idx}`} gap={1} vAlign="end">
                    <StackItem size="fill">
                      <TextInput
                        label={k}
                        size="sm"
                        placeholder="예: DRAIN, P1"
                        value={v}
                        onChange={(val) =>
                          commit(
                            entries.map((pair, i) =>
                              i === idx ? [pair[0], val] : pair
                            )
                          )
                        }
                      />
                    </StackItem>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={13} />}
                      label={`${k} 삭제`}
                      isIconOnly
                      onClick={() =>
                        commit(entries.filter((_, i) => i !== idx))
                      }
                    />
                  </HStack>
                ))}
              </VStack>
            </ScrollableArea>
          )}

          {hasAlg && remainingKeys.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus size={13} />}
              label={`핀 추가 (${remainingKeys[0]})`}
              onClick={() => commit([...entries, [remainingKeys[0], '']])}
            />
          )}
        </VStack>
      }
    >
      <Button size="sm" variant="ghost" label={triggerLabel} />
    </Popover>
  );
}

interface CategoryParamsPopoverProps {
  title: string;
  domain: 'device' | 'test';
  paramsText: string;
  signedParams: string[];
  algParams: AlgParamEntry[];
  hasAlg: boolean;
  onChangeParams: (nextParams: string) => void;
  onChangeSigned: (nextSigned: string[]) => void;
}

function CategoryParamsPopover({
  title,
  domain,
  paramsText,
  signedParams,
  algParams,
  hasAlg,
  onChangeParams,
  onChangeSigned,
}: CategoryParamsPopoverProps) {
  const domainLabel = domain === 'device' ? '소자 파라미터' : '테스트 파라미터';
  const kvMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const [k, v] of kvLines(paramsText)) m[k] = v;
    return m;
  }, [paramsText]);

  const definedNames = useMemo(
    () => new Set(algParams.map((p) => p.name)),
    [algParams]
  );

  const targetFields = useMemo(() => {
    const base = algParams.filter((p) => p.domain === domain);
    if (domain === 'test') {
      const extras: AlgParamEntry[] = [];
      for (const [k] of kvLines(paramsText)) {
        if (!definedNames.has(k)) {
          extras.push({ name: k, type: 'STRING', domain: 'test', signed: false });
        }
      }
      return [...base, ...extras];
    }
    return base;
  }, [algParams, definedNames, domain, paramsText]);

  const filledCount = targetFields.filter(
    (f) => (kvMap[f.name] ?? '').trim().length > 0
  ).length;

  const updateKeyValue = (key: string, val: string) => {
    const pairs = kvLines(paramsText);
    const idx = pairs.findIndex(([k]) => k === key);
    let next: Array<[string, string]>;
    if (val.trim() === '') {
      next = pairs.filter(([k]) => k !== key);
    } else if (idx >= 0) {
      next = pairs.map((p, i) => (i === idx ? [key, val] : p));
    } else {
      next = [...pairs, [key, val]];
    }
    onChangeParams(next.map(([k, v]) => `${k}=${v}`).join('\n'));
  };

  const toggleSigned = (key: string, checked: boolean) => {
    const set = new Set(signedParams);
    if (checked) set.add(key);
    else set.delete(key);
    onChangeSigned(Array.from(set));
  };

  const triggerLabel = !hasAlg
    ? '(알고리즘 선택)'
    : targetFields.length === 0
    ? '-'
    : `${filledCount}/${targetFields.length}개`;

  return (
    <Popover
      width={330}
      padding={3}
      placement="below"
      label={`${title} ${domainLabel} 편집`}
      content={
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center">
            <Text type="supporting" weight="semibold">
              {title} · {domainLabel}
            </Text>
            <Badge
              variant={domain === 'device' ? 'teal' : 'blue'}
              label={`${filledCount}/${targetFields.length}`}
            />
          </HStack>

          {!hasAlg ? (
            <Text type="supporting" color="secondary">
              algorithm을 먼저 선택하세요.
            </Text>
          ) : targetFields.length === 0 ? (
            <Text type="supporting" color="secondary">
              해당 알고리즘에 정의된 {domainLabel}가 없습니다.
            </Text>
          ) : (
            <ScrollableArea
              label={`${title} ${domainLabel} 목록`}
              axis="block"
              height={targetFields.length > 6 ? 320 : undefined}
            >
              <VStack gap={1.5}>
                {targetFields.map((f) => {
                  const isSigned = signedParams.includes(f.name);
                  return (
                    <HStack key={f.name} gap={1.5} vAlign="end">
                      <StackItem size="fill">
                        <TextInput
                          label={`${f.name}${isSigned ? ' (±)' : ''}`}
                          size="sm"
                          placeholder={f.type}
                          value={kvMap[f.name] ?? ''}
                          onChange={(v) => updateKeyValue(f.name, v)}
                        />
                      </StackItem>
                      {domain === 'device' && (
                        <Switch
                          size="sm"
                          label="±"
                          value={isSigned}
                          onChange={(checked) => toggleSigned(f.name, checked)}
                        />
                      )}
                    </HStack>
                  );
                })}
              </VStack>
            </ScrollableArea>
          )}
        </VStack>
      }
    >
      <Button size="sm" variant="ghost" label={triggerLabel} />
    </Popover>
  );
}

interface CategoryOutputMapPopoverProps {
  title: string;
  outputMap: string;
  algOutKeys: string[];
  hasAlg: boolean;
  onChange: (nextOutputMap: string) => void;
}

function CategoryOutputMapPopover({
  title,
  outputMap,
  algOutKeys,
  hasAlg,
  onChange,
}: CategoryOutputMapPopoverProps) {
  const grouped = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const [src, code] of kvLines(outputMap)) {
      if (!map[src]) map[src] = [];
      if (code) map[src].push(code);
    }
    return map;
  }, [outputMap]);

  const allKeys = useMemo(() => {
    const list = [...algOutKeys];
    for (const [src] of kvLines(outputMap)) {
      if (!list.includes(src)) list.push(src);
    }
    return list;
  }, [algOutKeys, outputMap]);

  const mappedCount = allKeys.filter((k) => (grouped[k]?.length ?? 0) > 0).length;

  const updateSrcCodes = (srcKey: string, val: string) => {
    const codes = splitTokens(val);
    const nextMap: Record<string, string[]> = { ...grouped };
    if (codes.length === 0) {
      delete nextMap[srcKey];
    } else {
      nextMap[srcKey] = codes;
    }
    const lines: string[] = [];
    for (const k of allKeys) {
      for (const c of nextMap[k] ?? []) {
        lines.push(`${k}=${c}`);
      }
    }
    onChange(lines.join('\n'));
  };

  const triggerLabel = !hasAlg
    ? '(알고리즘 선택)'
    : mappedCount > 0
    ? `${mappedCount}개 매핑`
    : '-';

  return (
    <Popover
      width={320}
      padding={3}
      placement="below"
      label={`${title} output 맵핑 편집`}
      content={
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center">
            <Text type="supporting" weight="semibold">
              {title} · output 맵핑
            </Text>
            <Badge variant="neutral" label={`${mappedCount}개`} />
          </HStack>

          {!hasAlg ? (
            <Text type="supporting" color="secondary">
              algorithm을 먼저 선택하세요.
            </Text>
          ) : allKeys.length === 0 ? (
            <Text type="supporting" color="secondary">
              알고리즘에 정의된 출력 키가 없습니다.
            </Text>
          ) : (
            <ScrollableArea
              label={`${title} output 맵핑 목록`}
              axis="block"
              height={allKeys.length > 6 ? 320 : undefined}
            >
              <VStack gap={1.5}>
                {allKeys.map((k) => (
                  <TextInput
                    key={k}
                    label={k}
                    size="sm"
                    placeholder="예: IDOFF (복수는 콤마)"
                    value={(grouped[k] ?? []).join(', ')}
                    onChange={(v) => updateSrcCodes(k, v)}
                  />
                ))}
              </VStack>
            </ScrollableArea>
          )}
        </VStack>
      }
    >
      <Button size="sm" variant="ghost" label={triggerLabel} />
    </Popover>
  );
}

/**
 * ② 기준정보 (원본 testplan_v20_final.html 양식 그대로 — Pure Astryx)
 * - A. Type / B. Category / C. Algorithm 3개 인라인 편집 테이블을 세로로 배치
 */
export function MasterCatalogTab({
  state,
  excelModeGlobal,
  onUpdateTypes,
  onUpdateItems,
  onUpdateAlgs,
}: MasterCatalogTabProps) {
  const toast = useToast();

  const [selTypeId, setSelTypeId] = useState<string>(state.types[0]?.id ?? '');
  const [selItemId, setSelItemId] = useState<string>(state.items[0]?.id ?? '');
  const [selAlgId, setSelAlgId] = useState<string>(state.algs[0]?.id ?? '');

  const [typeViewMode, setTypeViewMode] = useState<TableViewMode>('click-edit');
  const [activeTypeCell, setActiveTypeCell] = useState<string | null>(null);
  const [itemViewMode, setItemViewMode] = useState<TableViewMode>('click-edit');
  const [activeItemCell, setActiveItemCell] = useState<string | null>(null);
  const [algViewMode, setAlgViewMode] = useState<TableViewMode>('click-edit');
  const [activeAlgCell, setActiveAlgCell] = useState<string | null>(null);

  const effectiveTypeMode: TableViewMode = excelModeGlobal ? 'excel' : typeViewMode;
  const isExcelT = effectiveTypeMode === 'excel';
  const isClickEditT = effectiveTypeMode === 'click-edit';
  const effectiveItemMode: TableViewMode = excelModeGlobal ? 'excel' : itemViewMode;
  const isExcelI = effectiveItemMode === 'excel';
  const isClickEditI = effectiveItemMode === 'click-edit';
  const effectiveAlgMode: TableViewMode = excelModeGlobal ? 'excel' : algViewMode;
  const isExcelA = effectiveAlgMode === 'excel';
  const isClickEditA = effectiveAlgMode === 'click-edit';

  const typeStickyPlugin = useTableStickyColumns<TypeRow>({
    startKeys: ['rowNum', 'type'],
  });
  const itemStickyPlugin = useTableStickyColumns<ItemRow>({
    startKeys: ['rowNum', 'item'],
  });
  const algStickyPlugin = useTableStickyColumns<AlgRow>({
    startKeys: ['rowNum', 'algorithm'],
  });

  const algOptions = useMemo(
    () => state.algs.map((a) => ({ value: a.algorithm, label: a.algorithm })),
    [state.algs]
  );

  // A. Type handlers
  const handleAddType = () => {
    const rec: TpType = {
      id: nextUid('type'),
      type: `TYPE_${state.types.length + 1}`,
      subtypes: '',
      pin_order: 'P1,P2',
      optional_pins: '',
      categories: '',
      polarity: '',
      specs: '',
      memo: '',
    };
    onUpdateTypes((prev) => [...prev, rec]);
    setSelTypeId(rec.id);
    toast({ body: `Type [${rec.type}] 추가` });
  };
  const handleCopyType = () => {
    const t = state.types.find((x) => x.id === selTypeId) ?? state.types[0];
    if (!t) return;
    const copy: TpType = { ...t, id: nextUid('type'), type: `${t.type}_COPY` };
    onUpdateTypes((prev) => [...prev, copy]);
    setSelTypeId(copy.id);
  };
  const handleDeleteType = () => {
    if (!selTypeId) return;
    onUpdateTypes((prev) => prev.filter((x) => x.id !== selTypeId));
  };

  // B. Category handlers
  const handleAddItem = () => {
    const rec: TpItem = {
      id: nextUid('item'),
      item: `CAT_${state.items.length + 1}`,
      use_pins: '',
      required_specs: '',
      optional_specs: '',
      algorithm: state.algs[0]?.algorithm ?? '',
      params: '',
      pin_map: '',
      output_map: '',
      memo: '',
    };
    onUpdateItems((prev) => [...prev, rec]);
    setSelItemId(rec.id);
    toast({ body: `Category [${rec.item}] 추가` });
  };
  const handleCopyItem = () => {
    const it = state.items.find((x) => x.id === selItemId) ?? state.items[0];
    if (!it) return;
    const copy: TpItem = { ...it, id: nextUid('item'), item: `${it.item}_COPY` };
    onUpdateItems((prev) => [...prev, copy]);
    setSelItemId(copy.id);
  };
  const handleDeleteItem = () => {
    if (!selItemId) return;
    onUpdateItems((prev) => prev.filter((x) => x.id !== selItemId));
  };

  // C. Algorithm handlers
  const handleAddAlg = () => {
    const rec: TpAlg = {
      id: nextUid('alg'),
      algorithm: `alg_${state.algs.length + 1}`,
      pins: '',
      params: '',
      outputs: '',
      memo: '',
    };
    onUpdateAlgs((prev) => [...prev, rec]);
    setSelAlgId(rec.id);
    toast({ body: `Algorithm [${rec.algorithm}] 추가` });
  };
  const handleCopyAlg = () => {
    const a = state.algs.find((x) => x.id === selAlgId) ?? state.algs[0];
    if (!a) return;
    const copy: TpAlg = {
      ...a,
      id: nextUid('alg'),
      algorithm: `${a.algorithm}_copy`,
    };
    onUpdateAlgs((prev) => [...prev, copy]);
    setSelAlgId(copy.id);
  };
  const handleDeleteAlg = () => {
    if (!selAlgId) return;
    onUpdateAlgs((prev) => prev.filter((x) => x.id !== selAlgId));
  };

  const typeRows: TypeRow[] = useMemo(
    () => state.types.map((t, i) => ({ ...t, rowNum: i + 1 })),
    [state.types]
  );
  const itemRows: ItemRow[] = useMemo(
    () => state.items.map((it, i) => ({ ...it, rowNum: i + 1 })),
    [state.items]
  );
  const algRows: AlgRow[] = useMemo(
    () => state.algs.map((a, i) => ({ ...a, rowNum: i + 1 })),
    [state.algs]
  );

  const typeColumns: TableColumn<TypeRow>[] = useMemo(() => {
    const patchType = (id: string, patch: Partial<TpType>) => {
      onUpdateTypes((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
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
            variant={selTypeId === item.id ? 'primary' : 'ghost'}
            label={`${item.rowNum}`}
            onClick={() => setSelTypeId(item.id)}
          />
        ),
      },
      {
        key: 'type',
        header: 'type',
        width: pixel(140),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{item.type}</Text>;
          if (isClickEditT) {
            const ck = `${item.id}::type`;
            if (activeTypeCell === ck) {
              return (
                <TextInput
                  label="type"
                  isLabelHidden
                  size="sm"
                  hasAutoFocus
                  value={item.type}
                  onChange={(v) => patchType(item.id, { type: v })}
                  onBlur={() => setActiveTypeCell(null)}
                  onEnter={() => setActiveTypeCell(null)}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                label={item.type || '(비어있음)'}
                onClick={() => {
                  setSelTypeId(item.id);
                  setActiveTypeCell(ck);
                }}
              />
            );
          }
          return (
            <TextInput
              label="type"
              isLabelHidden
              size="sm"
              value={item.type}
              onChange={(v) => patchType(item.id, { type: v })}
            />
          );
        },
      },
      {
        key: 'subtypes',
        header: 'subtype',
        width: pixel(130),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{item.subtypes || '-'}</Text>;
          if (isClickEditT) {
            const ck = `${item.id}::subtypes`;
            if (activeTypeCell === ck) {
              return (
                <TextInput
                  label="subtype"
                  isLabelHidden
                  size="sm"
                  placeholder="예: IO"
                  hasAutoFocus
                  value={item.subtypes}
                  onChange={(v) => patchType(item.id, { subtypes: v })}
                  onBlur={() => setActiveTypeCell(null)}
                  onEnter={() => setActiveTypeCell(null)}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                label={item.subtypes || '-'}
                onClick={() => {
                  setSelTypeId(item.id);
                  setActiveTypeCell(ck);
                }}
              />
            );
          }
          return (
            <TextInput
              label="subtype"
              isLabelHidden
              size="sm"
              value={item.subtypes}
              onChange={(v) => patchType(item.id, { subtypes: v })}
            />
          );
        },
      },
      {
        key: 'pin_order',
        header: 'pin_order',
        width: pixel(240),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.pin_order).join(', ') || '미정'}</Text>;
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · pin_order`}
                value={item.pin_order}
                emptyText="미정"
                placeholder="예: DRAIN, GATE"
                onChange={(v) => patchType(item.id, { pin_order: v })}
              />
            );
          }
          return (
            <TextInput
              label="pin_order"
              isLabelHidden
              size="sm"
              value={item.pin_order}
              onChange={(v) => patchType(item.id, { pin_order: v })}
            />
          );
        },
      },
      {
        key: 'optional_pins',
        header: 'optional_pins',
        width: pixel(140),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.optional_pins).join(', ') || '-'}</Text>;
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · optional_pins`}
                value={item.optional_pins}
                placeholder="예: GUARD"
                onChange={(v) => patchType(item.id, { optional_pins: v })}
              />
            );
          }
          return (
            <TextInput
              label="optional_pins"
              isLabelHidden
              size="sm"
              value={item.optional_pins}
              onChange={(v) => patchType(item.id, { optional_pins: v })}
            />
          );
        },
      },
      {
        key: 'categories',
        header: 'categories',
        width: pixel(240),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.categories).join(', ') || '-'}</Text>;
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · categories`}
                value={item.categories}
                placeholder="예: IOFF, VT"
                onChange={(v) => patchType(item.id, { categories: v })}
              />
            );
          }
          return (
            <TextInput
              label="categories"
              isLabelHidden
              size="sm"
              value={item.categories}
              onChange={(v) => patchType(item.id, { categories: v })}
            />
          );
        },
      },
      {
        key: 'specs',
        header: '스펙',
        width: pixel(320),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.specs).join(', ') || '-'}</Text>;
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · 스펙`}
                value={item.specs}
                placeholder="예: vdd, width"
                onChange={(v) => patchType(item.id, { specs: v })}
              />
            );
          }
          return (
            <TextArea
              label="스펙"
              isLabelHidden
              rows={2}
              value={item.specs}
              onChange={(v) => patchType(item.id, { specs: v })}
            />
          );
        },
      },
      {
        key: 'catCount',
        header: 'category 수',
        width: pixel(108),
        align: 'center',
        renderCell: (item) => {
          const cnt = getItemsOfType(state, item.type).length;
          return (
            <Badge
              variant={cnt > 0 ? 'blue' : 'neutral'}
              label={`${cnt}`}
            />
          );
        },
      },
    ];
  }, [activeTypeCell, isClickEditT, isExcelT, onUpdateTypes, selTypeId, state]);

  const algByKey = useMemo(() => {
    const m = new Map<string, TpAlg>();
    for (const a of state.algs) {
      const k = a.algorithm.trim();
      if (k) m.set(k, a);
    }
    return m;
  }, [state.algs]);

  const itemColumns: TableColumn<ItemRow>[] = useMemo(() => {
    const patchItem = (id: string, patch: Partial<TpItem>) => {
      onUpdateItems((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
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
            variant={selItemId === item.id ? 'primary' : 'ghost'}
            label={`${item.rowNum}`}
            onClick={() => setSelItemId(item.id)}
          />
        ),
      },
      {
        key: 'item',
        header: 'category',
        width: pixel(136),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{item.item}</Text>;
          if (isClickEditI) {
            const ck = `${item.id}::item`;
            if (activeItemCell === ck) {
              return (
                <TextInput
                  label="category"
                  isLabelHidden
                  size="sm"
                  hasAutoFocus
                  value={item.item}
                  onChange={(v) => patchItem(item.id, { item: v })}
                  onBlur={() => setActiveItemCell(null)}
                  onEnter={() => setActiveItemCell(null)}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                label={item.item || '(비어있음)'}
                onClick={() => {
                  setSelItemId(item.id);
                  setActiveItemCell(ck);
                }}
              />
            );
          }
          return (
            <TextInput
              label="category"
              isLabelHidden
              size="sm"
              value={item.item}
              onChange={(v) => patchItem(item.id, { item: v })}
            />
          );
        },
      },
      {
        key: 'use_pins',
        header: '사용 핀',
        width: pixel(150),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{splitList(item.use_pins).join(', ') || '전체'}</Text>;
          if (isClickEditI) {
            return (
              <ListEditPopover
                title={`${item.item} · 사용 핀`}
                value={item.use_pins}
                emptyText="전체"
                placeholder="예: RAMP, BASE"
                onChange={(v) => patchItem(item.id, { use_pins: v })}
              />
            );
          }
          return (
            <TextInput
              label="사용 핀"
              isLabelHidden
              size="sm"
              placeholder="전체"
              value={item.use_pins}
              onChange={(v) => patchItem(item.id, { use_pins: v })}
            />
          );
        },
      },
      {
        key: 'required_specs',
        header: 'required_specs',
        width: pixel(210),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{splitList(item.required_specs).join(', ') || '-'}</Text>;
          if (isClickEditI) {
            return (
              <ListEditPopover
                title={`${item.item} · required_specs`}
                value={item.required_specs}
                placeholder="예: polarity, vdd"
                onChange={(v) => patchItem(item.id, { required_specs: v })}
              />
            );
          }
          return (
            <TextArea
              label="required_specs"
              isLabelHidden
              rows={2}
              value={item.required_specs}
              onChange={(v) => patchItem(item.id, { required_specs: v })}
            />
          );
        },
      },
      {
        key: 'optional_specs',
        header: 'optional_specs',
        width: pixel(210),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{splitList(item.optional_specs).join(', ') || '-'}</Text>;
          if (isClickEditI) {
            return (
              <ListEditPopover
                title={`${item.item} · optional_specs`}
                value={item.optional_specs}
                placeholder="예: i_force"
                onChange={(v) => patchItem(item.id, { optional_specs: v })}
              />
            );
          }
          return (
            <TextArea
              label="optional_specs"
              isLabelHidden
              rows={2}
              value={item.optional_specs}
              onChange={(v) => patchItem(item.id, { optional_specs: v })}
            />
          );
        },
      },
      {
        key: 'algorithm',
        header: 'algorithm',
        width: pixel(230),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{item.algorithm || '-'}</Text>;
          if (isClickEditI) {
            const ck = `${item.id}::algorithm`;
            if (activeItemCell === ck) {
              return (
                <Selector
                  label="algorithm"
                  isLabelHidden
                  size="sm"
                  value={item.algorithm}
                  options={algOptions}
                  hasSearch
                  onChange={(v) => {
                    patchItem(item.id, { algorithm: v });
                    setActiveItemCell(null);
                  }}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                label={item.algorithm || '(선택)'}
                onClick={() => {
                  setSelItemId(item.id);
                  setActiveItemCell(ck);
                }}
              />
            );
          }
          return (
            <Selector
              label="algorithm"
              isLabelHidden
              size="sm"
              value={item.algorithm}
              options={algOptions}
              onChange={(v) => patchItem(item.id, { algorithm: v })}
              hasSearch
            />
          );
        },
      },
      {
        key: 'pin_map',
        header: '핀 맵핑',
        width: pixel(isClickEditI ? 140 : 210),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{item.pin_map.replace(/\n/g, ', ') || '-'}</Text>;
          const alg = algByKey.get(item.algorithm.trim());
          if (isClickEditI) {
            return (
              <CategoryPinMapPopover
                title={item.item || 'Category'}
                pinMap={item.pin_map}
                algPinKeys={splitTokens(alg?.pins ?? '')}
                hasAlg={Boolean(alg)}
                onChange={(v) => patchItem(item.id, { pin_map: v })}
              />
            );
          }
          return (
            <TextArea
              label="핀 맵핑"
              isLabelHidden
              rows={3}
              value={item.pin_map}
              onChange={(v) => patchItem(item.id, { pin_map: v })}
            />
          );
        },
      },
      {
        key: 'params_dev',
        header: '소자 파라미터',
        width: pixel(isClickEditI ? 140 : 220),
        renderCell: (item) => {
          const alg = algByKey.get(item.algorithm.trim());
          const algPars = parseAlgParams(alg?.params ?? '');
          if (isExcelI) {
            const devNames = new Set(
              algPars.filter((p) => p.domain === 'device').map((p) => p.name)
            );
            const txt = kvLines(item.params)
              .filter(([k]) => devNames.has(k))
              .map(([k, v]) => `${k}=${v}`)
              .join('; ');
            return <Text type="code">{txt || '-'}</Text>;
          }
          if (isClickEditI) {
            return (
              <CategoryParamsPopover
                title={item.item || 'Category'}
                domain="device"
                paramsText={item.params}
                signedParams={item.signedParams ?? []}
                algParams={algPars}
                hasAlg={Boolean(alg)}
                onChangeParams={(v) => patchItem(item.id, { params: v })}
                onChangeSigned={(sg) => patchItem(item.id, { signedParams: sg })}
              />
            );
          }
          return (
            <TextArea
              label="소자 파라미터"
              isLabelHidden
              rows={3}
              value={item.params}
              onChange={(v) => patchItem(item.id, { params: v })}
            />
          );
        },
      },
      {
        key: 'params_test',
        header: '테스트 파라미터',
        width: pixel(isClickEditI ? 140 : 220),
        renderCell: (item) => {
          const alg = algByKey.get(item.algorithm.trim());
          const algPars = parseAlgParams(alg?.params ?? '');
          if (isExcelI) {
            const devNames = new Set(
              algPars.filter((p) => p.domain === 'device').map((p) => p.name)
            );
            const txt = kvLines(item.params)
              .filter(([k]) => !devNames.has(k))
              .map(([k, v]) => `${k}=${v}`)
              .join('; ');
            return <Text type="code">{txt || '-'}</Text>;
          }
          if (isClickEditI) {
            return (
              <CategoryParamsPopover
                title={item.item || 'Category'}
                domain="test"
                paramsText={item.params}
                signedParams={item.signedParams ?? []}
                algParams={algPars}
                hasAlg={Boolean(alg)}
                onChangeParams={(v) => patchItem(item.id, { params: v })}
                onChangeSigned={(sg) => patchItem(item.id, { signedParams: sg })}
              />
            );
          }
          return (
            <Text type="supporting" color="secondary">
              (좌측 params 통합 편집)
            </Text>
          );
        },
      },
      {
        key: 'output_map',
        header: 'output 맵핑',
        width: pixel(isClickEditI ? 140 : 230),
        renderCell: (item) => {
          if (isExcelI) {
            return (
              <Text type="code">
                {item.output_map.replace(/\n/g, ', ') || '-'}
              </Text>
            );
          }
          const alg = algByKey.get(item.algorithm.trim());
          if (isClickEditI) {
            return (
              <CategoryOutputMapPopover
                title={item.item || 'Category'}
                outputMap={item.output_map}
                algOutKeys={splitTokens(alg?.outputs ?? '')}
                hasAlg={Boolean(alg)}
                onChange={(v) => patchItem(item.id, { output_map: v })}
              />
            );
          }
          return (
            <TextArea
              label="output 맵핑"
              isLabelHidden
              rows={3}
              value={item.output_map}
              onChange={(v) => patchItem(item.id, { output_map: v })}
            />
          );
        },
      },
    ];
  }, [activeItemCell, algByKey, algOptions, isClickEditI, isExcelI, onUpdateItems, selItemId]);

  const algColumns: TableColumn<AlgRow>[] = useMemo(() => {
    const patchAlg = (id: string, patch: Partial<TpAlg>) => {
      onUpdateAlgs((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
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
            variant={selAlgId === item.id ? 'primary' : 'ghost'}
            label={`${item.rowNum}`}
            onClick={() => setSelAlgId(item.id)}
          />
        ),
      },
      {
        key: 'algorithm',
        header: 'algorithm',
        width: pixel(250),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{item.algorithm}</Text>;
          if (isClickEditA) {
            const ck = `${item.id}::algorithm`;
            if (activeAlgCell === ck) {
              return (
                <TextInput
                  label="algorithm"
                  isLabelHidden
                  size="sm"
                  hasAutoFocus
                  value={item.algorithm}
                  onChange={(v) => patchAlg(item.id, { algorithm: v })}
                  onBlur={() => setActiveAlgCell(null)}
                  onEnter={() => setActiveAlgCell(null)}
                />
              );
            }
            return (
              <Button
                size="sm"
                variant="ghost"
                label={item.algorithm || '(비어있음)'}
                onClick={() => {
                  setSelAlgId(item.id);
                  setActiveAlgCell(ck);
                }}
              />
            );
          }
          return (
            <TextInput
              label="algorithm"
              isLabelHidden
              size="sm"
              value={item.algorithm}
              onChange={(v) => patchAlg(item.id, { algorithm: v })}
            />
          );
        },
      },
      {
        key: 'pins',
        header: 'pin_keys',
        width: pixel(230),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{splitTokens(item.pins).join(', ') || '-'}</Text>;
          if (isClickEditA) {
            return (
              <ListEditPopover
                title={`${item.algorithm} · pin_keys`}
                value={item.pins}
                placeholder="예: DRAIN_PIN, PIN01"
                onChange={(v) => patchAlg(item.id, { pins: v })}
              />
            );
          }
          return (
            <TextArea
              label="pin_keys"
              isLabelHidden
              rows={3}
              value={item.pins}
              onChange={(v) => patchAlg(item.id, { pins: v })}
            />
          );
        },
      },
      {
        key: 'params',
        header: '파라미터',
        width: pixel(isClickEditA ? 200 : 360),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{item.params.replace(/\n/g, '; ') || '-'}</Text>;
          if (isClickEditA) {
            return (
              <AlgParamsEditPopover
                title={item.algorithm || 'Algorithm'}
                value={item.params}
                onChange={(v) => patchAlg(item.id, { params: v })}
              />
            );
          }
          return (
            <TextArea
              label="파라미터"
              isLabelHidden
              rows={3}
              value={item.params}
              onChange={(v) => patchAlg(item.id, { params: v })}
            />
          );
        },
      },
      {
        key: 'outputs',
        header: '출력 키',
        width: pixel(250),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{splitTokens(item.outputs).join(', ') || '-'}</Text>;
          if (isClickEditA) {
            return (
              <ListEditPopover
                title={`${item.algorithm} · 출력 키`}
                value={item.outputs}
                placeholder="예: VT_LIN, MEAS_VALUE01"
                onChange={(v) => patchAlg(item.id, { outputs: v })}
              />
            );
          }
          return (
            <TextArea
              label="출력 키"
              isLabelHidden
              rows={3}
              value={item.outputs}
              onChange={(v) => patchAlg(item.id, { outputs: v })}
            />
          );
        },
      },
      {
        key: 'usedCatCount',
        header: '사용 category 수',
        width: pixel(130),
        align: 'center',
        renderCell: (item) => {
          const key = item.algorithm.trim();
          const cnt = key
            ? state.items.filter((it) => it.algorithm.trim() === key).length
            : 0;
          return (
            <Badge variant={cnt > 0 ? 'blue' : 'neutral'} label={`${cnt}`} />
          );
        },
      },
    ];
  }, [activeAlgCell, isClickEditA, isExcelA, onUpdateAlgs, selAlgId, state.items]);

  return (
    <ScrollableArea label="기준정보 Type·Category·Algorithm 스크롤" axis="block">
      <VStack gap={4} padding={1}>
      {/* A. Type */}
      <VStack gap={2}>
        <Heading level={5}>A. Type ({state.types.length})</Heading>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <HStack gap={1.5}>
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus size={13} />}
              label="type 추가"
              onClick={handleAddType}
            />
            <Button
              size="sm"
              variant="secondary"
              icon={<Copy size={13} />}
              label="type 복사"
              onClick={handleCopyType}
            />
            <Button
              size="sm"
              variant="destructive"
              icon={<Trash2 size={13} />}
              label="type 삭제"
              onClick={handleDeleteType}
            />
          </HStack>
          <SegmentedControl
            label="Type 테이블 편집 모드"
            size="sm"
            value={effectiveTypeMode}
            onChange={(v) => {
              setTypeViewMode(v as TableViewMode);
              setActiveTypeCell(null);
            }}
          >
            <SegmentedControlItem value="click-edit" label="클릭 편집 (기본)" />
            <SegmentedControlItem value="inline-form" label="전체 입력 폼" />
            <SegmentedControlItem value="excel" label="엑셀 보기" />
          </SegmentedControl>
        </HStack>
        <Card padding={0} variant="default" width="100%">
          <Table
            idKey="id"
            data={typeRows}
            columns={typeColumns}
            density={isExcelT || isClickEditT ? 'compact' : 'balanced'}
            dividers={isExcelT ? 'grid' : 'rows'}
            textOverflow="truncate"
            plugins={{ stickyColumns: typeStickyPlugin }}
          />
        </Card>
      </VStack>

      <Divider />

      {/* B. Category */}
      <VStack gap={2}>
        <Heading level={5}>B. Category ({state.items.length})</Heading>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <HStack gap={1.5}>
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus size={13} />}
              label="category 추가"
              onClick={handleAddItem}
            />
            <Button
              size="sm"
              variant="secondary"
              icon={<Copy size={13} />}
              label="category 복사"
              onClick={handleCopyItem}
            />
            <Button
              size="sm"
              variant="destructive"
              icon={<Trash2 size={13} />}
              label="category 삭제"
              onClick={handleDeleteItem}
            />
          </HStack>
          <SegmentedControl
            label="Category 테이블 편집 모드"
            size="sm"
            value={effectiveItemMode}
            onChange={(v) => {
              setItemViewMode(v as TableViewMode);
              setActiveItemCell(null);
            }}
          >
            <SegmentedControlItem value="click-edit" label="클릭 편집 (기본)" />
            <SegmentedControlItem value="inline-form" label="전체 입력 폼" />
            <SegmentedControlItem value="excel" label="엑셀 보기" />
          </SegmentedControl>
        </HStack>
        <Text type="supporting" color="secondary">
          ± 표시 파라미터는 P형 DUT에서 자동으로 -1배가 적용됩니다. N형은 그대로입니다.
        </Text>
        <Card padding={0} variant="default" width="100%">
          <Table
            idKey="id"
            data={itemRows}
            columns={itemColumns}
            density={isExcelI || isClickEditI ? 'compact' : 'balanced'}
            dividers={isExcelI ? 'grid' : 'rows'}
            textOverflow="truncate"
            plugins={{ stickyColumns: itemStickyPlugin }}
          />
        </Card>
      </VStack>

      <Divider />

      {/* C. Algorithm */}
      <VStack gap={2}>
        <Heading level={5}>C. Algorithm ({state.algs.length})</Heading>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <HStack gap={1.5}>
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus size={13} />}
              label="algorithm 추가"
              onClick={handleAddAlg}
            />
            <Button
              size="sm"
              variant="secondary"
              icon={<Copy size={13} />}
              label="algorithm 복사"
              onClick={handleCopyAlg}
            />
            <Button
              size="sm"
              variant="destructive"
              icon={<Trash2 size={13} />}
              label="algorithm 삭제"
              onClick={handleDeleteAlg}
            />
          </HStack>
          <SegmentedControl
            label="Algorithm 테이블 편집 모드"
            size="sm"
            value={effectiveAlgMode}
            onChange={(v) => {
              setAlgViewMode(v as TableViewMode);
              setActiveAlgCell(null);
            }}
          >
            <SegmentedControlItem value="click-edit" label="클릭 편집 (기본)" />
            <SegmentedControlItem value="inline-form" label="전체 입력 폼" />
            <SegmentedControlItem value="excel" label="엑셀 보기" />
          </SegmentedControl>
        </HStack>
        <Text type="supporting" color="secondary">
          파라미터는 이름과 변수 타입만 정의합니다. 소자 또는 테스트 그룹은 B의 두 열에 대응합니다.
        </Text>
        <Card padding={0} variant="default" width="100%">
          <Table
            idKey="id"
            data={algRows}
            columns={algColumns}
            density={isExcelA || isClickEditA ? 'compact' : 'balanced'}
            dividers={isExcelA ? 'grid' : 'rows'}
            textOverflow="truncate"
            plugins={{ stickyColumns: algStickyPlugin }}
          />
        </Card>
      </VStack>
      </VStack>
    </ScrollableArea>
  );
}
