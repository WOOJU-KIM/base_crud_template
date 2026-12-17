import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Token } from '@astryxdesign/core/Token';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Popover } from '@astryxdesign/core/Popover';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Divider } from '@astryxdesign/core/Divider';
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
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Layers,
  Tag,
  Cpu,
  RotateCcw,
  Upload,
  ClipboardPaste,
  FileSpreadsheet,
  Undo2,
  Lock,
} from 'lucide-react';
import { buildLockMap, lockMapKey } from '../changeSetEngine';
import { computeMultiRowSelection } from '../rowSelection';
import { kvLines, nextUid, splitList } from '../engine';
import {
  downloadImportTemplate,
  mergeMasterImport,
  type ImportMode,
  type ImportValidationResult,
} from '../importEngine';
import { SmartImportDialog } from './SmartImportDialog';
import type { ApprovalLock, TpAlg, TpItem, TpState, TpType } from '../types';

type MasterSectionId = 'type' | 'category' | 'algorithm';

export interface MasterCatalogTabProps {
  state: TpState;
  excelModeGlobal: boolean;
  locks?: ApprovalLock[];
  onOpenApprovalRequest?: (requestId: number) => void;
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
    .forEach((rawLine) => {
      rawLine.split(/[;,]/).forEach((raw) => {
        let l = raw.trim();
        if (!l) return;
        const hdrMatch = l.match(/^(\[(?:소자|테스트|device|test)\])\s*(.*)$/i);
        if (hdrMatch) {
          const h = hdrMatch[1].toLowerCase();
          dom = h === '[소자]' || h === '[device]' ? 'device' : 'test';
          l = hdrMatch[2].trim();
          if (!l) return;
        }
        const colonIdx = l.indexOf(':');
        const eqIdx = colonIdx < 0 ? l.indexOf('=') : -1;
        const sepIdx = colonIdx > 0 ? colonIdx : eqIdx > 0 ? eqIdx : -1;
        const nm = (sepIdx > 0 ? l.slice(0, sepIdx) : l).trim();
        const rest = sepIdx > 0 ? l.slice(sepIdx + 1).split(':') : [''];
        const ty = (rest[0] || '').trim() || 'STRING';
        const signed = (rest[1] || '').trim() === '±';
        if (nm) {
          out.push({ name: nm, type: ty, domain: dom, signed });
        }
      });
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
  onBlocked?: () => void;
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
  onBlocked,
}: ListEditPopoverProps) {
  const [open, setOpen] = useState(false);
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

  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={normalizedDisplay || emptyText}
        onClick={() => {
          if (onBlocked) {
            onBlocked();
            return;
          }
          setOpen(true);
        }}
      />
    );
  }

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      width={290}
      padding={3}
      placement="start"
      alignment="start"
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
        width="100%"
        label={normalizedDisplay || emptyText}
      />
    </Popover>
  );
}

interface AlgParamsEditPopoverProps {
  title: string;
  value: string;
  onChange: (nextSerialized: string) => void;
  onBlocked?: () => void;
}

/**
 * C. Algorithm 파라미터([소자] / [테스트] 2그룹 + 이름·타입) 세로 편집 팝오버
 */
function AlgParamsEditPopover({
  title,
  value,
  onChange,
  onBlocked,
}: AlgParamsEditPopoverProps) {
  const [open, setOpen] = useState(false);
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

  const previewNames = drafts
    .map((p) => p.name.trim())
    .filter(Boolean)
    .join(', ');
  const triggerLabel = totalCount === 0 ? '-' : previewNames;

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

  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
        onClick={() => {
          if (onBlocked) {
            onBlocked();
            return;
          }
          setOpen(true);
        }}
      />
    );
  }

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      width={380}
      padding={3}
      placement="start"
      alignment="start"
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
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
      />
    </Popover>
  );
}

interface CategoryPinMapPopoverProps {
  title: string;
  pinMap: string;
  algPinKeys: string[];
  hasAlg: boolean;
  onChange: (nextPinMap: string) => void;
  onBlocked?: () => void;
}

function CategoryPinMapPopover({
  title,
  pinMap,
  algPinKeys,
  hasAlg,
  onChange,
  onBlocked,
}: CategoryPinMapPopoverProps) {
  const [open, setOpen] = useState(false);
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

  const previewText = entries
    .filter(([, v]) => v.trim().length > 0)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');

  const triggerLabel = !hasAlg
    ? '(알고리즘 선택)'
    : previewText || '-';

  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
        onClick={() => {
          if (onBlocked) {
            onBlocked();
            return;
          }
          setOpen(true);
        }}
      />
    );
  }

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      width={300}
      padding={3}
      placement="start"
      alignment="start"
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
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
      />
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
  onBlocked?: () => void;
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
  onBlocked,
}: CategoryParamsPopoverProps) {
  const [open, setOpen] = useState(false);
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

  const previewText = targetFields
    .filter((f) => (kvMap[f.name] ?? '').trim().length > 0)
    .map((f) => `${f.name}=${kvMap[f.name]}`)
    .join(', ');

  const triggerLabel = !hasAlg
    ? '(알고리즘 선택)'
    : targetFields.length === 0
    ? '-'
    : previewText || '(미입력)';

  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
        onClick={() => {
          if (onBlocked) {
            onBlocked();
            return;
          }
          setOpen(true);
        }}
      />
    );
  }

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      width={330}
      padding={3}
      placement="start"
      alignment="start"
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
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
      />
    </Popover>
  );
}

interface CategoryOutputMapPopoverProps {
  title: string;
  outputMap: string;
  algOutKeys: string[];
  hasAlg: boolean;
  onChange: (nextOutputMap: string) => void;
  onBlocked?: () => void;
}

function CategoryOutputMapPopover({
  title,
  outputMap,
  algOutKeys,
  hasAlg,
  onChange,
  onBlocked,
}: CategoryOutputMapPopoverProps) {
  const [open, setOpen] = useState(false);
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

  const previewText = allKeys
    .filter((k) => (grouped[k]?.length ?? 0) > 0)
    .map((k) => `${k}=${grouped[k].join(',')}`)
    .join(', ');

  const triggerLabel = !hasAlg
    ? '(알고리즘 선택)'
    : previewText || '-';

  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
        onClick={() => {
          if (onBlocked) {
            onBlocked();
            return;
          }
          setOpen(true);
        }}
      />
    );
  }

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      width={320}
      padding={3}
      placement="start"
      alignment="start"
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
      <Button
        size="sm"
        variant="ghost"
        width="100%"
        label={triggerLabel}
      />
    </Popover>
  );
}

/**
 * ② 기준정보 (Pure Meta Astryx — 좌측 패널형 + 풀높이 가로스크롤 0 테이블)
 */
export function MasterCatalogTab({
  state,
  excelModeGlobal,
  onUpdateTypes,
  onUpdateItems,
  onUpdateAlgs,
  locks,
  onOpenApprovalRequest,
}: MasterCatalogTabProps) {
  const toast = useToast();
  const lockMap = useMemo(() => buildLockMap(locks ?? []), [locks]);
  const [activeSection, setActiveSection] = useState<MasterSectionId>('type');
  const activeLockedKeys = useMemo(
    () =>
      new Set(
        (locks ?? [])
          .filter((lk) => lk.entity_type === activeSection)
          .map((lk) => lk.entity_key.trim())
          .filter(Boolean)
      ),
    [activeSection, locks]
  );
  const [isLeftPanelOpen, setIsLeftPanelOpen] = useState(true);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [catFilterType, setCatFilterType] = useState('ALL');
  const [catFilterAlg, setCatFilterAlg] = useState('ALL');
  const [algUsedFilter, setAlgUsedFilter] = useState<'ALL' | 'USED' | 'UNUSED'>('ALL');
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<'paste' | 'file'>('paste');
  const [importPasteText, setImportPasteText] = useState('');
  const [undoMaster, setUndoMaster] = useState<{
    section: MasterSectionId;
    types?: TpType[];
    items?: TpItem[];
    algs?: TpAlg[];
  } | null>(null);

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
  }, [importOpen]);

  const handleApplyMasterImport = (
    result: ImportValidationResult<TpType | TpItem | TpAlg>,
    mode: ImportMode,
    skipErrorRows: boolean
  ) => {
    if (activeSection === 'type') {
      setUndoMaster({ section: 'type', types: state.types });
      const merged = mergeMasterImport(
        state.types,
        result as ImportValidationResult<TpType>,
        mode,
        skipErrorRows,
        activeLockedKeys,
        (t) => t.type
      );
      onUpdateTypes(() => merged.next);
      toast({
        body: `[Type] 가져오기 완료 — 추가 ${merged.added}건, 덮어쓰기 ${merged.updated}건${
          merged.skipped > 0 ? `, 오류·잠금 제외 ${merged.skipped}건` : ''
        }`,
      });
    } else if (activeSection === 'category') {
      setUndoMaster({ section: 'category', items: state.items });
      const merged = mergeMasterImport(
        state.items,
        result as ImportValidationResult<TpItem>,
        mode,
        skipErrorRows,
        activeLockedKeys,
        (it) => it.item
      );
      onUpdateItems(() => merged.next);
      toast({
        body: `[Category] 가져오기 완료 — 추가 ${merged.added}건, 덮어쓰기 ${merged.updated}건${
          merged.skipped > 0 ? `, 오류·잠금 제외 ${merged.skipped}건` : ''
        }`,
      });
    } else {
      setUndoMaster({ section: 'algorithm', algs: state.algs });
      const merged = mergeMasterImport(
        state.algs,
        result as ImportValidationResult<TpAlg>,
        mode,
        skipErrorRows,
        activeLockedKeys,
        (a) => a.algorithm
      );
      onUpdateAlgs(() => merged.next);
      toast({
        body: `[Algorithm] 가져오기 완료 — 추가 ${merged.added}건, 덮어쓰기 ${merged.updated}건${
          merged.skipped > 0 ? `, 오류·잠금 제외 ${merged.skipped}건` : ''
        }`,
      });
    }
  };

  const [selTypeId, setSelTypeId] = useState<string>(state.types[0]?.id ?? '');
  const [selItemId, setSelItemId] = useState<string>(state.items[0]?.id ?? '');
  const [selAlgId, setSelAlgId] = useState<string>(state.algs[0]?.id ?? '');
  const [selTypeIds, setSelTypeIds] = useState<Set<string>>(() =>
    state.types[0]?.id ? new Set([state.types[0].id]) : new Set()
  );
  const [selItemIds, setSelItemIds] = useState<Set<string>>(() =>
    state.items[0]?.id ? new Set([state.items[0].id]) : new Set()
  );
  const [selAlgIds, setSelAlgIds] = useState<Set<string>>(() =>
    state.algs[0]?.id ? new Set([state.algs[0].id]) : new Set()
  );
  const selTypeIdsRef = useRef(selTypeIds);
  selTypeIdsRef.current = selTypeIds;
  const selTypeIdRef = useRef(selTypeId);
  selTypeIdRef.current = selTypeId;
  const selItemIdsRef = useRef(selItemIds);
  selItemIdsRef.current = selItemIds;
  const selItemIdRef = useRef(selItemId);
  selItemIdRef.current = selItemId;
  const selAlgIdsRef = useRef(selAlgIds);
  selAlgIdsRef.current = selAlgIds;
  const selAlgIdRef = useRef(selAlgId);
  selAlgIdRef.current = selAlgId;

  useEffect(() => {
    const validT = new Set(state.types.map((x) => x.id));
    setSelTypeIds((prev) => {
      const next = new Set([...prev].filter((id) => validT.has(id)));
      return next.size === prev.size ? prev : next;
    });
    const validI = new Set(state.items.map((x) => x.id));
    setSelItemIds((prev) => {
      const next = new Set([...prev].filter((id) => validI.has(id)));
      return next.size === prev.size ? prev : next;
    });
    const validA = new Set(state.algs.map((x) => x.id));
    setSelAlgIds((prev) => {
      const next = new Set([...prev].filter((id) => validA.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [state.types, state.items, state.algs]);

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

  const insertRow = <T extends { id: string }>(
    prev: T[],
    selectedId: string,
    rec: T,
    position: 'below' | 'bottom'
  ): T[] => {
    if (position === 'below') {
      const idx = prev.findIndex((x) => x.id === selectedId);
      if (idx >= 0) {
        return [...prev.slice(0, idx + 1), rec, ...prev.slice(idx + 1)];
      }
    }
    return [...prev, rec];
  };

  // A. Type handlers
  const handleAddType = (position: 'below' | 'bottom') => {
    const rec: TpType = {
      id: nextUid('type'),
      type: `TYPE_${state.types.length + 1}`,
      subtypes: '',
      pin_order: 'P1, P2',
      optional_pins: '',
      categories: '',
      polarity: '',
      specs: '',
      memo: '',
      rev_no: 0,
    };
    onUpdateTypes((prev) => insertRow(prev, selTypeId, rec, position));
    setSelTypeId(rec.id);
    toast({
      body:
        position === 'below'
          ? `Type [${rec.type}]를 현재 행 아래에 추가했습니다.`
          : `Type [${rec.type}]를 맨 아래 행에 추가했습니다.`,
    });
  };
  const handleCopyType = (position: 'below' | 'bottom') => {
    const t = state.types.find((x) => x.id === selTypeId) ?? state.types[0];
    if (!t) return;
    const copy: TpType = { ...t, id: nextUid('type'), type: `${t.type}_COPY`, rev_no: 0 };
    onUpdateTypes((prev) => insertRow(prev, selTypeId, copy, position));
    setSelTypeId(copy.id);
    toast({
      body:
        position === 'below'
          ? `Type [${t.type}]를 현재 행 아래에 복사했습니다.`
          : `Type [${t.type}]를 맨 아래 행에 복사했습니다.`,
    });
  };
  const handleDeleteType = () => {
    const ids = selTypeIds.size > 0 ? selTypeIds : selTypeId ? new Set([selTypeId]) : new Set<string>();
    if (ids.size === 0) return;
    const targets = state.types.filter((x) => ids.has(x.id));
    for (const target of targets) {
      const lk = lockMap.get(lockMapKey('type', target.type));
      if (lk) {
        toast({ body: `'${target.type}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 삭제할 수 없습니다.` });
        return;
      }
    }
    const nextFlag = !targets.some((t) => t._pendingDelete);
    onUpdateTypes((prev) =>
      prev.map((x) =>
        ids.has(x.id)
          ? nextFlag
            ? { ...x, _pendingDelete: true }
            : x._pendingDelete
            ? { ...x, _pendingDelete: false }
            : x
          : x
      )
    );
    toast({
      body: nextFlag
        ? `${targets.length}건 삭제 예정으로 표시했습니다. (결재 승인 시 반영)`
        : '선택된 삭제 예정 표시를 취소했습니다.',
    });
  };

  // B. Category handlers
  const handleAddItem = (position: 'below' | 'bottom') => {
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
      rev_no: 0,
    };
    onUpdateItems((prev) => insertRow(prev, selItemId, rec, position));
    setSelItemId(rec.id);
    toast({
      body:
        position === 'below'
          ? `Category [${rec.item}]를 현재 행 아래에 추가했습니다.`
          : `Category [${rec.item}]를 맨 아래 행에 추가했습니다.`,
    });
  };
  const handleCopyItem = (position: 'below' | 'bottom') => {
    const it = state.items.find((x) => x.id === selItemId) ?? state.items[0];
    if (!it) return;
    const copy: TpItem = { ...it, id: nextUid('item'), item: `${it.item}_COPY`, rev_no: 0 };
    onUpdateItems((prev) => insertRow(prev, selItemId, copy, position));
    setSelItemId(copy.id);
    toast({
      body:
        position === 'below'
          ? `Category [${it.item}]를 현재 행 아래에 복사했습니다.`
          : `Category [${it.item}]를 맨 아래 행에 복사했습니다.`,
    });
  };
  const handleDeleteItem = () => {
    const ids = selItemIds.size > 0 ? selItemIds : selItemId ? new Set([selItemId]) : new Set<string>();
    if (ids.size === 0) return;
    const targets = state.items.filter((x) => ids.has(x.id));
    for (const target of targets) {
      const lk = lockMap.get(lockMapKey('category', target.item));
      if (lk) {
        toast({ body: `'${target.item}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 삭제할 수 없습니다.` });
        return;
      }
    }
    const nextFlag = !targets.some((t) => t._pendingDelete);
    onUpdateItems((prev) =>
      prev.map((x) =>
        ids.has(x.id)
          ? nextFlag
            ? { ...x, _pendingDelete: true }
            : x._pendingDelete
            ? { ...x, _pendingDelete: false }
            : x
          : x
      )
    );
    toast({
      body: nextFlag
        ? `${targets.length}건 삭제 예정으로 표시했습니다. (결재 승인 시 반영)`
        : '선택된 삭제 예정 표시를 취소했습니다.',
    });
  };

  // C. Algorithm handlers
  const handleAddAlg = (position: 'below' | 'bottom') => {
    const rec: TpAlg = {
      id: nextUid('alg'),
      algorithm: `alg_${state.algs.length + 1}`,
      pins: '',
      params: '',
      outputs: '',
      memo: '',
      rev_no: 0,
    };
    onUpdateAlgs((prev) => insertRow(prev, selAlgId, rec, position));
    setSelAlgId(rec.id);
    toast({
      body:
        position === 'below'
          ? `Algorithm [${rec.algorithm}]를 현재 행 아래에 추가했습니다.`
          : `Algorithm [${rec.algorithm}]를 맨 아래 행에 추가했습니다.`,
    });
  };
  const handleCopyAlg = (position: 'below' | 'bottom') => {
    const a = state.algs.find((x) => x.id === selAlgId) ?? state.algs[0];
    if (!a) return;
    const copy: TpAlg = {
      ...a,
      id: nextUid('alg'),
      algorithm: `${a.algorithm}_copy`,
      rev_no: 0,
    };
    onUpdateAlgs((prev) => insertRow(prev, selAlgId, copy, position));
    setSelAlgId(copy.id);
    toast({
      body:
        position === 'below'
          ? `Algorithm [${a.algorithm}]를 현재 행 아래에 복사했습니다.`
          : `Algorithm [${a.algorithm}]를 맨 아래 행에 복사했습니다.`,
    });
  };
  const handleDeleteAlg = () => {
    const ids = selAlgIds.size > 0 ? selAlgIds : selAlgId ? new Set([selAlgId]) : new Set<string>();
    if (ids.size === 0) return;
    const targets = state.algs.filter((x) => ids.has(x.id));
    for (const target of targets) {
      const lk = lockMap.get(lockMapKey('algorithm', target.algorithm));
      if (lk) {
        toast({ body: `'${target.algorithm}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 삭제할 수 없습니다.` });
        return;
      }
    }
    const nextFlag = !targets.some((t) => t._pendingDelete);
    onUpdateAlgs((prev) =>
      prev.map((x) =>
        ids.has(x.id)
          ? nextFlag
            ? { ...x, _pendingDelete: true }
            : x._pendingDelete
            ? { ...x, _pendingDelete: false }
            : x
          : x
      )
    );
    toast({
      body: nextFlag
        ? `${targets.length}건 삭제 예정으로 표시했습니다. (결재 승인 시 반영)`
        : '선택된 삭제 예정 표시를 취소했습니다.',
    });
  };

  const algUsageMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of state.items) {
      const k = it.algorithm.trim();
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [state.items]);

  const typeRows: TypeRow[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.types
      .map((t, i) => ({ ...t, rowNum: i + 1 }))
      .filter((t) => {
        if (q) {
          const hay = `${t.type} ${t.subtypes} ${t.pin_order} ${t.categories} ${t.specs}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [searchQuery, state.types]);

  const itemRows: ItemRow[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const typeCatSet =
      catFilterType !== 'ALL'
        ? new Set(
            splitList(
              state.types.find((t) => t.type === catFilterType)?.categories ?? ''
            )
          )
        : null;
    return state.items
      .map((it, i) => ({ ...it, rowNum: i + 1 }))
      .filter((it) => {
        if (typeCatSet && !typeCatSet.has(it.item.trim())) return false;
        if (catFilterAlg !== 'ALL' && it.algorithm.trim() !== catFilterAlg) return false;
        if (q) {
          const hay = `${it.item} ${it.algorithm} ${it.required_specs} ${it.optional_specs} ${it.use_pins}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [catFilterAlg, catFilterType, searchQuery, state.items, state.types]);

  const algRows: AlgRow[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.algs
      .map((a, i) => ({ ...a, rowNum: i + 1 }))
      .filter((a) => {
        const usedCnt = algUsageMap.get(a.algorithm.trim()) ?? 0;
        if (algUsedFilter === 'USED' && usedCnt === 0) return false;
        if (algUsedFilter === 'UNUSED' && usedCnt > 0) return false;
        if (q) {
          const hay = `${a.algorithm} ${a.pins} ${a.outputs} ${a.params}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [algUsageMap, algUsedFilter, searchQuery, state.algs]);

  const typeColumns: TableColumn<TypeRow>[] = useMemo(() => {
    const getTypeBlocked = (typeKey: string) => {
      const lk = lockMap.get(lockMapKey('type', typeKey));
      if (!lk) return undefined;
      return () => {
        toast({
          body: `'${typeKey}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.`,
        });
      };
    };
    const patchType = (id: string, patch: Partial<TpType>) => {
      const cur = state.types.find((x) => x.id === id);
      if (cur) {
        const lk = lockMap.get(lockMapKey('type', cur.type));
        if (lk) {
          toast({ body: `'${cur.type}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.` });
          return;
        }
      }
      if (patch.type && patch.type.trim()) {
        const targetLk = lockMap.get(lockMapKey('type', patch.type.trim()));
        if (targetLk) {
          toast({ body: `'${patch.type.trim()}'은(는) 결재중(#${targetLk.request_id} · ${targetLk.locked_by})이어서 사용할 수 없습니다.` });
          return;
        }
      }
      onUpdateTypes((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    };

    return [
      {
        key: 'rowNum',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          const isSel = selTypeIds.has(item.id);
          return (
            <Button
              size="sm"
              variant={isSel ? 'primary' : 'ghost'}
              aria-pressed={isSel}
              label={`${item.rowNum}`}
              onClick={(e) => {
                const { nextIds, nextAnchorId } = computeMultiRowSelection(
                  typeRows.map((r) => r.id),
                  selTypeIdsRef.current,
                  selTypeIdRef.current,
                  item.id,
                  e
                );
                selTypeIdsRef.current = nextIds;
                selTypeIdRef.current = nextAnchorId;
                setSelTypeIds(nextIds);
                setSelTypeId(nextAnchorId);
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
                onClick={() => patchType(item.id, { _pendingDelete: false })}
              />
            );
          }
          const lk = lockMap.get(lockMapKey('type', item.type));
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
        key: 'type',
        header: 'type',
        width: isClickEditT ? proportional(1.1, { minWidth: 86 }) : pixel(140),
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
                  const blocked = getTypeBlocked(item.type);
                  if (blocked) {
                    blocked();
                    return;
                  }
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
              isDisabled={Boolean(getTypeBlocked(item.type))}
              value={item.type}
              onChange={(v) => patchType(item.id, { type: v })}
            />
          );
        },
      },
      {
        key: 'subtypes',
        header: 'subtype',
        width: isClickEditT ? proportional(0.9, { minWidth: 68 }) : pixel(130),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{item.subtypes || '-'}</Text>;
          const blocked = getTypeBlocked(item.type);
          if (isClickEditT) {
            const ck = `${item.id}::subtypes`;
            if (activeTypeCell === ck && !blocked) {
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
                  if (blocked) {
                    blocked();
                    return;
                  }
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
              isDisabled={Boolean(blocked)}
              value={item.subtypes}
              onChange={(v) => patchType(item.id, { subtypes: v })}
            />
          );
        },
      },
      {
        key: 'pin_order',
        header: 'pin_order',
        width: isClickEditT ? proportional(1.6, { minWidth: 104 }) : pixel(240),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.pin_order).join(', ') || '미정'}</Text>;
          const blocked = getTypeBlocked(item.type);
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · pin_order`}
                value={item.pin_order}
                emptyText="미정"
                placeholder="예: DRAIN, GATE"
                onBlocked={blocked}
                onChange={(v) => patchType(item.id, { pin_order: v })}
              />
            );
          }
          return (
            <TextInput
              label="pin_order"
              isLabelHidden
              size="sm"
              isDisabled={Boolean(blocked)}
              value={item.pin_order}
              onChange={(v) => patchType(item.id, { pin_order: v })}
            />
          );
        },
      },
      {
        key: 'optional_pins',
        header: 'optional_pins',
        width: isClickEditT ? proportional(1, { minWidth: 78 }) : pixel(140),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.optional_pins).join(', ') || '-'}</Text>;
          const blocked = getTypeBlocked(item.type);
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · optional_pins`}
                value={item.optional_pins}
                placeholder="예: GUARD"
                onBlocked={blocked}
                onChange={(v) => patchType(item.id, { optional_pins: v })}
              />
            );
          }
          return (
            <TextInput
              label="optional_pins"
              isLabelHidden
              size="sm"
              isDisabled={Boolean(blocked)}
              value={item.optional_pins}
              onChange={(v) => patchType(item.id, { optional_pins: v })}
            />
          );
        },
      },
      {
        key: 'categories',
        header: 'categories',
        width: isClickEditT ? proportional(1.6, { minWidth: 104 }) : pixel(240),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.categories).join(', ') || '-'}</Text>;
          const blocked = getTypeBlocked(item.type);
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · categories`}
                value={item.categories}
                placeholder="예: IOFF, VT"
                onBlocked={blocked}
                onChange={(v) => patchType(item.id, { categories: v })}
              />
            );
          }
          return (
            <TextInput
              label="categories"
              isLabelHidden
              size="sm"
              isDisabled={Boolean(blocked)}
              value={item.categories}
              onChange={(v) => patchType(item.id, { categories: v })}
            />
          );
        },
      },
      {
        key: 'specs',
        header: '스펙',
        width: isClickEditT ? proportional(2, { minWidth: 120 }) : pixel(320),
        renderCell: (item) => {
          if (isExcelT) return <Text type="code">{splitList(item.specs).join(', ') || '-'}</Text>;
          const blocked = getTypeBlocked(item.type);
          if (isClickEditT) {
            return (
              <ListEditPopover
                title={`${item.type} · 스펙`}
                value={item.specs}
                placeholder="예: vdd, width"
                onBlocked={blocked}
                onChange={(v) => patchType(item.id, { specs: v })}
              />
            );
          }
          return (
            <TextArea
              label="스펙"
              isLabelHidden
              rows={2}
              isDisabled={Boolean(blocked)}
              value={item.specs}
              onChange={(v) => patchType(item.id, { specs: v })}
            />
          );
        },
      },
    ];
  }, [activeTypeCell, isClickEditT, isExcelT, lockMap, onUpdateTypes, selTypeId, selTypeIds, typeRows]);

  const algByKey = useMemo(() => {
    const m = new Map<string, TpAlg>();
    for (const a of state.algs) {
      const k = a.algorithm.trim();
      if (k) m.set(k, a);
    }
    return m;
  }, [state.algs]);

  const itemColumns: TableColumn<ItemRow>[] = useMemo(() => {
    const getItemBlocked = (itemKey: string) => {
      const lk = lockMap.get(lockMapKey('category', itemKey));
      if (!lk) return undefined;
      return () => {
        toast({
          body: `'${itemKey}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.`,
        });
      };
    };
    const patchItem = (id: string, patch: Partial<TpItem>) => {
      const cur = state.items.find((x) => x.id === id);
      if (cur) {
        const lk = lockMap.get(lockMapKey('category', cur.item));
        if (lk) {
          toast({ body: `'${cur.item}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.` });
          return;
        }
      }
      if (patch.item && patch.item.trim()) {
        const targetLk = lockMap.get(lockMapKey('category', patch.item.trim()));
        if (targetLk) {
          toast({ body: `'${patch.item.trim()}'은(는) 결재중(#${targetLk.request_id} · ${targetLk.locked_by})이어서 사용할 수 없습니다.` });
          return;
        }
      }
      onUpdateItems((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    };

    return [
      {
        key: 'rowNum',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          const isSel = selItemIds.has(item.id);
          return (
            <Button
              size="sm"
              variant={isSel ? 'primary' : 'ghost'}
              aria-pressed={isSel}
              label={`${item.rowNum}`}
              onClick={(e) => {
                const { nextIds, nextAnchorId } = computeMultiRowSelection(
                  itemRows.map((r) => r.id),
                  selItemIdsRef.current,
                  selItemIdRef.current,
                  item.id,
                  e
                );
                selItemIdsRef.current = nextIds;
                selItemIdRef.current = nextAnchorId;
                setSelItemIds(nextIds);
                setSelItemId(nextAnchorId);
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
                onClick={() => patchItem(item.id, { _pendingDelete: false })}
              />
            );
          }
          const lk = lockMap.get(lockMapKey('category', item.item));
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
        key: 'item',
        header: 'category',
        width: isClickEditI ? proportional(1.1, { minWidth: 82 }) : pixel(136),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{item.item}</Text>;
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            const ck = `${item.id}::item`;
            if (activeItemCell === ck && !blocked) {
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
                  if (blocked) {
                    blocked();
                    return;
                  }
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
              isDisabled={Boolean(blocked)}
              value={item.item}
              onChange={(v) => patchItem(item.id, { item: v })}
            />
          );
        },
      },
      {
        key: 'use_pins',
        header: '사용 핀',
        width: isClickEditI ? proportional(0.85, { minWidth: 64 }) : pixel(150),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{splitList(item.use_pins).join(', ') || '전체'}</Text>;
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <ListEditPopover
                title={`${item.item} · 사용 핀`}
                value={item.use_pins}
                emptyText="전체"
                placeholder="예: RAMP, BASE"
                onBlocked={blocked}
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
              isDisabled={Boolean(blocked)}
              value={item.use_pins}
              onChange={(v) => patchItem(item.id, { use_pins: v })}
            />
          );
        },
      },
      {
        key: 'required_specs',
        header: 'required_specs',
        width: isClickEditI ? proportional(1.4, { minWidth: 96 }) : pixel(210),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{splitList(item.required_specs).join(', ') || '-'}</Text>;
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <ListEditPopover
                title={`${item.item} · required_specs`}
                value={item.required_specs}
                placeholder="예: polarity, vdd"
                onBlocked={blocked}
                onChange={(v) => patchItem(item.id, { required_specs: v })}
              />
            );
          }
          return (
            <TextArea
              label="required_specs"
              isLabelHidden
              rows={2}
              isDisabled={Boolean(blocked)}
              value={item.required_specs}
              onChange={(v) => patchItem(item.id, { required_specs: v })}
            />
          );
        },
      },
      {
        key: 'optional_specs',
        header: 'optional_specs',
        width: isClickEditI ? proportional(1.1, { minWidth: 82 }) : pixel(210),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{splitList(item.optional_specs).join(', ') || '-'}</Text>;
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <ListEditPopover
                title={`${item.item} · optional_specs`}
                value={item.optional_specs}
                placeholder="예: i_force"
                onBlocked={blocked}
                onChange={(v) => patchItem(item.id, { optional_specs: v })}
              />
            );
          }
          return (
            <TextArea
              label="optional_specs"
              isLabelHidden
              rows={2}
              isDisabled={Boolean(blocked)}
              value={item.optional_specs}
              onChange={(v) => patchItem(item.id, { optional_specs: v })}
            />
          );
        },
      },
      {
        key: 'algorithm',
        header: 'algorithm',
        width: isClickEditI ? proportional(1.6, { minWidth: 112 }) : pixel(230),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{item.algorithm || '-'}</Text>;
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            const ck = `${item.id}::algorithm`;
            if (activeItemCell === ck && !blocked) {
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
                  if (blocked) {
                    blocked();
                    return;
                  }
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
              isDisabled={Boolean(blocked)}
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
        width: isClickEditI ? proportional(0.85, { minWidth: 68 }) : pixel(210),
        renderCell: (item) => {
          if (isExcelI) return <Text type="code">{item.pin_map.replace(/\n/g, ', ') || '-'}</Text>;
          const alg = algByKey.get(item.algorithm.trim());
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <CategoryPinMapPopover
                title={item.item || 'Category'}
                pinMap={item.pin_map}
                algPinKeys={splitTokens(alg?.pins ?? '')}
                hasAlg={Boolean(alg)}
                onBlocked={blocked}
                onChange={(v) => patchItem(item.id, { pin_map: v })}
              />
            );
          }
          return (
            <TextArea
              label="핀 맵핑"
              isLabelHidden
              rows={3}
              isDisabled={Boolean(blocked)}
              value={item.pin_map}
              onChange={(v) => patchItem(item.id, { pin_map: v })}
            />
          );
        },
      },
      {
        key: 'params_dev',
        header: '소자 파라미터',
        width: isClickEditI ? proportional(0.85, { minWidth: 68 }) : pixel(220),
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
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <CategoryParamsPopover
                title={item.item || 'Category'}
                domain="device"
                paramsText={item.params}
                signedParams={item.signedParams ?? []}
                algParams={algPars}
                hasAlg={Boolean(alg)}
                onBlocked={blocked}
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
              isDisabled={Boolean(blocked)}
              value={item.params}
              onChange={(v) => patchItem(item.id, { params: v })}
            />
          );
        },
      },
      {
        key: 'params_test',
        header: '테스트 파라미터',
        width: isClickEditI ? proportional(0.85, { minWidth: 68 }) : pixel(220),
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
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <CategoryParamsPopover
                title={item.item || 'Category'}
                domain="test"
                paramsText={item.params}
                signedParams={item.signedParams ?? []}
                algParams={algPars}
                hasAlg={Boolean(alg)}
                onBlocked={blocked}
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
        width: isClickEditI ? proportional(0.85, { minWidth: 68 }) : pixel(230),
        renderCell: (item) => {
          if (isExcelI) {
            return (
              <Text type="code">
                {item.output_map.replace(/\n/g, ', ') || '-'}
              </Text>
            );
          }
          const alg = algByKey.get(item.algorithm.trim());
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <CategoryOutputMapPopover
                title={item.item || 'Category'}
                outputMap={item.output_map}
                algOutKeys={splitTokens(alg?.outputs ?? '')}
                hasAlg={Boolean(alg)}
                onBlocked={blocked}
                onChange={(v) => patchItem(item.id, { output_map: v })}
              />
            );
          }
          return (
            <TextArea
              label="output 맵핑"
              isLabelHidden
              rows={3}
              isDisabled={Boolean(blocked)}
              value={item.output_map}
              onChange={(v) => patchItem(item.id, { output_map: v })}
            />
          );
        },
      },
    ];
  }, [activeItemCell, algByKey, algOptions, isClickEditI, isExcelI, itemRows, lockMap, onUpdateItems, selItemId, selItemIds]);

  const algColumns: TableColumn<AlgRow>[] = useMemo(() => {
    const getAlgBlocked = (algKey: string) => {
      const lk = lockMap.get(lockMapKey('algorithm', algKey));
      if (!lk) return undefined;
      return () => {
        toast({
          body: `'${algKey}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.`,
        });
      };
    };
    const patchAlg = (id: string, patch: Partial<TpAlg>) => {
      const cur = state.algs.find((x) => x.id === id);
      if (cur) {
        const lk = lockMap.get(lockMapKey('algorithm', cur.algorithm));
        if (lk) {
          toast({ body: `'${cur.algorithm}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.` });
          return;
        }
      }
      if (patch.algorithm && patch.algorithm.trim()) {
        const targetLk = lockMap.get(lockMapKey('algorithm', patch.algorithm.trim()));
        if (targetLk) {
          toast({ body: `'${patch.algorithm.trim()}'은(는) 결재중(#${targetLk.request_id} · ${targetLk.locked_by})이어서 사용할 수 없습니다.` });
          return;
        }
      }
      onUpdateAlgs((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    };

    return [
      {
        key: 'rowNum',
        header: '#',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          const isSel = selAlgIds.has(item.id);
          return (
            <Button
              size="sm"
              variant={isSel ? 'primary' : 'ghost'}
              aria-pressed={isSel}
              label={`${item.rowNum}`}
              onClick={(e) => {
                const { nextIds, nextAnchorId } = computeMultiRowSelection(
                  algRows.map((r) => r.id),
                  selAlgIdsRef.current,
                  selAlgIdRef.current,
                  item.id,
                  e
                );
                selAlgIdsRef.current = nextIds;
                selAlgIdRef.current = nextAnchorId;
                setSelAlgIds(nextIds);
                setSelAlgId(nextAnchorId);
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
                onClick={() => patchAlg(item.id, { _pendingDelete: false })}
              />
            );
          }
          const lk = lockMap.get(lockMapKey('algorithm', item.algorithm));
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
        key: 'algorithm',
        header: 'algorithm',
        width: isClickEditA ? proportional(1.8, { minWidth: 130 }) : pixel(250),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{item.algorithm}</Text>;
          const blocked = getAlgBlocked(item.algorithm);
          if (isClickEditA) {
            const ck = `${item.id}::algorithm`;
            if (activeAlgCell === ck && !blocked) {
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
                  if (blocked) {
                    blocked();
                    return;
                  }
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
              isDisabled={Boolean(blocked)}
              value={item.algorithm}
              onChange={(v) => patchAlg(item.id, { algorithm: v })}
            />
          );
        },
      },
      {
        key: 'pins',
        header: 'pin_keys',
        width: isClickEditA ? proportional(1.8, { minWidth: 120 }) : pixel(230),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{splitTokens(item.pins).join(', ') || '-'}</Text>;
          const blocked = getAlgBlocked(item.algorithm);
          if (isClickEditA) {
            return (
              <ListEditPopover
                title={`${item.algorithm} · pin_keys`}
                value={item.pins}
                placeholder="예: DRAIN_PIN, PIN01"
                onBlocked={blocked}
                onChange={(v) => patchAlg(item.id, { pins: v })}
              />
            );
          }
          return (
            <TextArea
              label="pin_keys"
              isLabelHidden
              rows={3}
              isDisabled={Boolean(blocked)}
              value={item.pins}
              onChange={(v) => patchAlg(item.id, { pins: v })}
            />
          );
        },
      },
      {
        key: 'params',
        header: '파라미터',
        width: isClickEditA ? proportional(1.3, { minWidth: 110 }) : pixel(360),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{item.params.replace(/\n/g, '; ') || '-'}</Text>;
          const blocked = getAlgBlocked(item.algorithm);
          if (isClickEditA) {
            return (
              <AlgParamsEditPopover
                title={item.algorithm || 'Algorithm'}
                value={item.params}
                onBlocked={blocked}
                onChange={(v) => patchAlg(item.id, { params: v })}
              />
            );
          }
          return (
            <TextArea
              label="파라미터"
              isLabelHidden
              rows={3}
              isDisabled={Boolean(blocked)}
              value={item.params}
              onChange={(v) => patchAlg(item.id, { params: v })}
            />
          );
        },
      },
      {
        key: 'outputs',
        header: '출력 키',
        width: isClickEditA ? proportional(1.8, { minWidth: 120 }) : pixel(250),
        renderCell: (item) => {
          if (isExcelA) return <Text type="code">{splitTokens(item.outputs).join(', ') || '-'}</Text>;
          const blocked = getAlgBlocked(item.algorithm);
          if (isClickEditA) {
            return (
              <ListEditPopover
                title={`${item.algorithm} · 출력 키`}
                value={item.outputs}
                placeholder="예: VT_LIN, MEAS_VALUE01"
                onBlocked={blocked}
                onChange={(v) => patchAlg(item.id, { outputs: v })}
              />
            );
          }
          return (
            <TextArea
              label="출력 키"
              isLabelHidden
              rows={3}
              isDisabled={Boolean(blocked)}
              value={item.outputs}
              onChange={(v) => patchAlg(item.id, { outputs: v })}
            />
          );
        },
      },
      {
        key: 'usedCatCount',
        header: '사용 category 수',
        width: pixel(140),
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
  }, [activeAlgCell, algRows, isClickEditA, isExcelA, lockMap, onUpdateAlgs, selAlgId, selAlgIds, state.items]);

  const hasActiveFilter =
    searchQuery.trim().length > 0 ||
    (activeSection === 'category' &&
      (catFilterType !== 'ALL' || catFilterAlg !== 'ALL')) ||
    (activeSection === 'algorithm' && algUsedFilter !== 'ALL');

  const clearFilters = () => {
    setSearchQuery('');
    setCatFilterType('ALL');
    setCatFilterAlg('ALL');
    setAlgUsedFilter('ALL');
  };

  const activeTotalCount =
    activeSection === 'type'
      ? state.types.length
      : activeSection === 'category'
      ? state.items.length
      : state.algs.length;

  const activeVisibleCount =
    activeSection === 'type'
      ? typeRows.length
      : activeSection === 'category'
      ? itemRows.length
      : algRows.length;

  const currentMode: TableViewMode =
    activeSection === 'type'
      ? effectiveTypeMode
      : activeSection === 'category'
      ? effectiveItemMode
      : effectiveAlgMode;

  const handleModeChange = (mode: TableViewMode) => {
    if (activeSection === 'type') {
      setTypeViewMode(mode);
      setActiveTypeCell(null);
    } else if (activeSection === 'category') {
      setItemViewMode(mode);
      setActiveItemCell(null);
    } else {
      setAlgViewMode(mode);
      setActiveAlgCell(null);
    }
  };

  const handleAddCurrent = (position: 'below' | 'bottom') => {
    if (activeSection === 'type') handleAddType(position);
    else if (activeSection === 'category') handleAddItem(position);
    else handleAddAlg(position);
  };
  const handleCopyCurrent = (position: 'below' | 'bottom') => {
    if (activeSection === 'type') handleCopyType(position);
    else if (activeSection === 'category') handleCopyItem(position);
    else handleCopyAlg(position);
  };
  const handleDeleteCurrent = () => {
    if (activeSection === 'type') handleDeleteType();
    else if (activeSection === 'category') handleDeleteItem();
    else handleDeleteAlg();
  };

  const algUsedCount = useMemo(
    () =>
      state.algs.filter((a) => (algUsageMap.get(a.algorithm.trim()) ?? 0) > 0)
        .length,
    [algUsageMap, state.algs]
  );

  const mainContent = (
    <VStack
      gap={2}
      padding={3}
      height="100%"
      minHeight={0}
      width="100%"
    >
      {/* 상단 1줄 툴바 */}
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
            label="Test 기준정보 검색"
            isLabelHidden
            size="sm"
            width={200}
            placeholder={
              activeSection === 'type'
                ? 'Type · 핀 · 스펙 검색'
                : activeSection === 'category'
                ? 'Category · 알고리즘 검색'
                : 'Algorithm · 키 · 출력 검색'
            }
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
                id: 'add-below-current',
                label: '현재 행 아래',
                description: (() => {
                  const idx =
                    activeSection === 'type'
                      ? state.types.findIndex((t) => t.id === selTypeId)
                      : activeSection === 'category'
                      ? state.items.findIndex((i) => i.id === selItemId)
                      : state.algs.findIndex((a) => a.id === selAlgId);
                  return idx >= 0
                    ? `#${idx + 1} 행 바로 아래에 삽입`
                    : '선택된 행 아래에 삽입';
                })(),
                onClick: () => handleAddCurrent('below'),
              },
              {
                id: 'add-bottom-row',
                label: '맨 아래 행',
                description: `마지막(#${activeTotalCount + 1}) 행에 추가`,
                onClick: () => handleAddCurrent('bottom'),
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
                  const idx =
                    activeSection === 'type'
                      ? state.types.findIndex((t) => t.id === selTypeId)
                      : activeSection === 'category'
                      ? state.items.findIndex((i) => i.id === selItemId)
                      : state.algs.findIndex((a) => a.id === selAlgId);
                  return idx >= 0
                    ? `#${idx + 1} 행 바로 아래에 복사`
                    : '선택된 행 아래에 복사';
                })(),
                onClick: () => handleCopyCurrent('below'),
              },
              {
                id: 'copy-bottom-row',
                label: '맨 아래 행에 복사',
                description: `마지막(#${activeTotalCount + 1}) 행에 복사`,
                onClick: () => handleCopyCurrent('bottom'),
              },
            ]}
          />
          {(() => {
            const hasPendingDel =
              activeSection === 'type'
                ? state.types.some(
                    (t) =>
                      (selTypeIds.size > 0
                        ? selTypeIds.has(t.id)
                        : t.id === selTypeId) && t._pendingDelete
                  )
                : activeSection === 'category'
                ? state.items.some(
                    (i) =>
                      (selItemIds.size > 0
                        ? selItemIds.has(i.id)
                        : i.id === selItemId) && i._pendingDelete
                  )
                : state.algs.some(
                    (a) =>
                      (selAlgIds.size > 0
                        ? selAlgIds.has(a.id)
                        : a.id === selAlgId) && a._pendingDelete
                  );
            return (
              <Button
                size="sm"
                variant={hasPendingDel ? 'secondary' : 'destructive'}
                icon={hasPendingDel ? <RotateCcw size={13} /> : <Trash2 size={13} />}
                label={hasPendingDel ? '삭제 취소' : '삭제'}
                onClick={handleDeleteCurrent}
              />
            );
          })()}
          <DropdownMenu
            button={{
              size: 'sm',
              variant: 'secondary',
              icon: <Upload size={13} />,
              label:
                activeSection === 'type'
                  ? 'Type 가져오기'
                  : activeSection === 'category'
                  ? 'Category 가져오기'
                  : 'Algorithm 가져오기',
            }}
            items={[
              {
                id: 'paste-master',
                label:
                  activeSection === 'algorithm'
                    ? '.alg 내용 붙여넣기 (Ctrl+V)'
                    : '엑셀 붙여넣기 (Ctrl+V)',
                icon: <ClipboardPaste size={13} />,
                onClick: () => {
                  setImportSource('paste');
                  setImportPasteText('');
                  setImportOpen(true);
                },
              },
              {
                id: 'upload-master',
                label:
                  activeSection === 'algorithm'
                    ? '.alg 파일 첨부 (다중 가능)'
                    : '엑셀/CSV 파일 업로드 (.xlsx · .csv)',
                icon: <Upload size={13} />,
                onClick: () => {
                  setImportSource('file');
                  setImportPasteText('');
                  setImportOpen(true);
                },
              },
              ...(activeSection !== 'algorithm'
                ? [
                    { type: 'divider' as const },
                    {
                      id: 'download-master-tpl',
                      label:
                        activeSection === 'category'
                          ? '전용 양식 다운로드 (소자/테스트 분리 .xlsx)'
                          : '전용 양식 다운로드 (.xlsx)',
                      icon: <FileSpreadsheet size={13} />,
                      onClick: () =>
                        downloadImportTemplate(state, { kind: activeSection }),
                    },
                  ]
                : []),
              ...(activeSection === 'category'
                ? [
                    {
                      id: 'download-category-unified-tpl',
                      label: '전용 양식 다운로드 (인풋 파라미터 통합 .xlsx)',
                      icon: <FileSpreadsheet size={13} />,
                      onClick: () =>
                        downloadImportTemplate(state, {
                          kind: 'category',
                          unifiedParams: true,
                        }),
                    },
                  ]
                : []),
            ]}
          />
          {undoMaster && undoMaster.section === activeSection && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Undo2 size={13} />}
              label="되돌리기"
              onClick={() => {
                if (undoMaster.section === 'type' && undoMaster.types) {
                  onUpdateTypes(() => undoMaster.types!);
                } else if (
                  undoMaster.section === 'category' &&
                  undoMaster.items
                ) {
                  onUpdateItems(() => undoMaster.items!);
                } else if (
                  undoMaster.section === 'algorithm' &&
                  undoMaster.algs
                ) {
                  onUpdateAlgs(() => undoMaster.algs!);
                }
                setUndoMaster(null);
                toast({ body: '이전 Test 기준정보로 되돌렸습니다.' });
              }}
            />
          )}
        </HStack>

        <HStack gap={1.5} vAlign="center">
          <SegmentedControl
            label="Test 기준정보 테이블 편집 모드"
            size="sm"
            value={currentMode}
            onChange={(v) => handleModeChange(v as TableViewMode)}
          >
            <SegmentedControlItem value="click-edit" label="클릭 편집" />
            <SegmentedControlItem value="inline-form" label="전체 폼" />
            <SegmentedControlItem value="excel" label="엑셀 보기" />
          </SegmentedControl>
          <Button
            size="sm"
            variant={isInspectorOpen ? 'primary' : 'secondary'}
            icon={<PanelRightOpen size={13} />}
            label="상세 인스펙터"
            onClick={() => setIsInspectorOpen((v) => !v)}
          />
        </HStack>
      </HStack>

      {/* 활성 필터 칩 바 */}
      {hasActiveFilter && (
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <HStack gap={1} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">
              필터:
            </Text>
            {activeSection === 'category' && catFilterType !== 'ALL' && (
              <Token
                size="sm"
                color="teal"
                label={`Type: ${catFilterType}`}
                onRemove={() => setCatFilterType('ALL')}
              />
            )}
            {activeSection === 'category' && catFilterAlg !== 'ALL' && (
              <Token
                size="sm"
                color="blue"
                label={`Algorithm: ${catFilterAlg}`}
                onRemove={() => setCatFilterAlg('ALL')}
              />
            )}
            {activeSection === 'algorithm' && algUsedFilter !== 'ALL' && (
              <Token
                size="sm"
                color="blue"
                label={algUsedFilter === 'USED' ? '사용 중' : '미사용'}
                onRemove={() => setAlgUsedFilter('ALL')}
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
              표시 {activeVisibleCount} / 전체 {activeTotalCount}건
            </Text>
            <Button
              size="sm"
              variant="ghost"
              icon={<RotateCcw size={12} />}
              label="초기화"
              onClick={clearFilters}
            />
          </HStack>
        </HStack>
      )}

      {/* 섹션 보조 안내 (간결하게 1줄) */}
      {activeSection === 'category' && (
        <Text type="supporting" color="secondary">
          ± 표시 파라미터는 P형 DUT에서 자동으로 -1배가 적용됩니다. N형은 그대로입니다.
        </Text>
      )}
      {activeSection === 'algorithm' && (
        <Text type="supporting" color="secondary">
          파라미터는 이름과 변수 타입만 정의합니다. 소자 또는 테스트 그룹은 Category의 두 열에 대응합니다.
        </Text>
      )}

      {/* 풀 높이 단일 스프레드 (내부 세로 스크롤만, 클릭 편집 시 가로 스크롤 0) */}
      <StackItem size="fill" isScrollable>
        <Card padding={0} variant="default" height="100%" width="100%">
          {activeSection === 'type' && (
            <Table
              idKey="id"
              data={typeRows}
              columns={typeColumns}
              density={isExcelT || isClickEditT ? 'compact' : 'balanced'}
              dividers={isExcelT ? 'grid' : 'rows'}
              textOverflow="truncate"
              plugins={
                isClickEditT ? undefined : { stickyColumns: typeStickyPlugin }
              }
            />
          )}
          {activeSection === 'category' && (
            <Table
              idKey="id"
              data={itemRows}
              columns={itemColumns}
              density={isExcelI || isClickEditI ? 'compact' : 'balanced'}
              dividers={isExcelI ? 'grid' : 'rows'}
              textOverflow="truncate"
              plugins={
                isClickEditI ? undefined : { stickyColumns: itemStickyPlugin }
              }
            />
          )}
          {activeSection === 'algorithm' && (
            <Table
              idKey="id"
              data={algRows}
              columns={algColumns}
              density={isExcelA || isClickEditA ? 'compact' : 'balanced'}
              dividers={isExcelA ? 'grid' : 'rows'}
              textOverflow="truncate"
              plugins={
                isClickEditA ? undefined : { stickyColumns: algStickyPlugin }
              }
            />
          )}
        </Card>
      </StackItem>
    </VStack>
  );

  // 좌측 패널형 (A/B/C 전환 + 섹션별 연관 필터)
  return (
    <>
    <Layout
      defaultHasDividers
      start={
        isLeftPanelOpen ? (
          <LayoutPanel width={224} padding={3}>
            <ScrollableArea
              label="Test 기준정보 섹션 및 연관 필터"
              axis="block"
              height="100%"
            >
              <VStack gap={3}>
                {/* A / B / C 마스터 섹션 전환 */}
                <VStack gap={1}>
                  <Text type="supporting" weight="semibold" color="secondary">
                    Test 기준정보 테이블
                  </Text>
                  <List density="compact">
                    <ListItem
                      label="Type"
                      startContent={<Layers size={14} />}
                      endContent={
                        <Badge
                          variant={activeSection === 'type' ? 'teal' : 'neutral'}
                          label={`${state.types.length}`}
                        />
                      }
                      isSelected={activeSection === 'type'}
                      onClick={() => {
                        setActiveSection('type');
                        clearFilters();
                      }}
                    />
                    <ListItem
                      label="Category"
                      startContent={<Tag size={14} />}
                      endContent={
                        <Badge
                          variant={
                            activeSection === 'category' ? 'blue' : 'neutral'
                          }
                          label={`${state.items.length}`}
                        />
                      }
                      isSelected={activeSection === 'category'}
                      onClick={() => {
                        setActiveSection('category');
                        clearFilters();
                      }}
                    />
                    <ListItem
                      label="Algorithm"
                      startContent={<Cpu size={14} />}
                      endContent={
                        <Badge
                          variant={
                            activeSection === 'algorithm' ? 'blue' : 'neutral'
                          }
                          label={`${state.algs.length}`}
                        />
                      }
                      isSelected={activeSection === 'algorithm'}
                      onClick={() => {
                        setActiveSection('algorithm');
                        clearFilters();
                      }}
                    />
                  </List>
                </VStack>

                {activeSection !== 'type' && <Divider />}

                {/* 섹션별 연관 필터 */}
                {activeSection === 'category' && (
                  <>
                    <VStack gap={1}>
                      <HStack hAlign="between" vAlign="center">
                        <Text
                          type="supporting"
                          weight="semibold"
                          color="secondary"
                        >
                          Type별 필터
                        </Text>
                        {catFilterType !== 'ALL' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            label="전체"
                            onClick={() => setCatFilterType('ALL')}
                          />
                        )}
                      </HStack>
                      <List density="compact">
                        {state.types.map((t) => {
                          const cnt = splitList(t.categories).length;
                          if (cnt === 0) return null;
                          return (
                            <ListItem
                              key={t.id}
                              label={t.type}
                              endContent={
                                <Badge
                                  variant={
                                    catFilterType === t.type ? 'blue' : 'neutral'
                                  }
                                  label={`${cnt}`}
                                />
                              }
                              isSelected={catFilterType === t.type}
                              onClick={() =>
                                setCatFilterType((cur) =>
                                  cur === t.type ? 'ALL' : t.type
                                )
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>

                    <Divider />

                    <VStack gap={1}>
                      <HStack hAlign="between" vAlign="center">
                        <Text
                          type="supporting"
                          weight="semibold"
                          color="secondary"
                        >
                          Algorithm별 필터
                        </Text>
                        {catFilterAlg !== 'ALL' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            label="전체"
                            onClick={() => setCatFilterAlg('ALL')}
                          />
                        )}
                      </HStack>
                      <List density="compact">
                        {state.algs.map((a) => {
                          const cnt = algUsageMap.get(a.algorithm.trim()) ?? 0;
                          if (cnt === 0) return null;
                          return (
                            <ListItem
                              key={a.id}
                              label={a.algorithm}
                              endContent={
                                <Badge
                                  variant={
                                    catFilterAlg === a.algorithm
                                      ? 'blue'
                                      : 'neutral'
                                  }
                                  label={`${cnt}`}
                                />
                              }
                              isSelected={catFilterAlg === a.algorithm}
                              onClick={() =>
                                setCatFilterAlg((cur) =>
                                  cur === a.algorithm ? 'ALL' : a.algorithm
                                )
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  </>
                )}

                {activeSection === 'algorithm' && (
                  <VStack gap={1}>
                    <Text type="supporting" weight="semibold" color="secondary">
                      사용 상태
                    </Text>
                    <List density="compact">
                      <ListItem
                        label="전체 Algorithm"
                        endContent={
                          <Badge variant="neutral" label={`${state.algs.length}`} />
                        }
                        isSelected={algUsedFilter === 'ALL'}
                        onClick={() => setAlgUsedFilter('ALL')}
                      />
                      <ListItem
                        label="Category에서 사용 중"
                        startContent={<StatusDot label="사용 중" variant="success" />}
                        endContent={
                          <Badge variant="blue" label={`${algUsedCount}`} />
                        }
                        isSelected={algUsedFilter === 'USED'}
                        onClick={() => setAlgUsedFilter('USED')}
                      />
                      <ListItem
                        label="미사용"
                        startContent={<StatusDot label="미사용" variant="neutral" />}
                        endContent={
                          <Badge
                            variant="neutral"
                            label={`${state.algs.length - algUsedCount}`}
                          />
                        }
                        isSelected={algUsedFilter === 'UNUSED'}
                        onClick={() => setAlgUsedFilter('UNUSED')}
                      />
                    </List>
                  </VStack>
                )}
              </VStack>
            </ScrollableArea>
          </LayoutPanel>
        ) : undefined
      }
      content={<LayoutContent padding={0}>{mainContent}</LayoutContent>}
    />
    <SmartImportDialog
      isOpen={importOpen}
      onOpenChange={setImportOpen}
      state={state}
      target={{ kind: activeSection }}
      lockedKeys={activeLockedKeys}
      initialSource={importSource}
      initialPasteText={importPasteText}
      onApplyMaster={handleApplyMasterImport}
    />
    {/* 우측 기준정보 상세 인스펙터 Drawer (Type / Category / Algorithm) */}
    {(() => {
      const selT =
        state.types.find((t) => t.id === selTypeId) ?? state.types[0];
      const selI =
        state.items.find((i) => i.id === selItemId) ?? state.items[0];
      const selA =
        state.algs.find((a) => a.id === selAlgId) ?? state.algs[0];

      const activeLock =
        activeSection === 'type' && selT
          ? lockMap.get(lockMapKey('type', selT.type))
          : activeSection === 'category' && selI
          ? lockMap.get(lockMapKey('category', selI.item))
          : activeSection === 'algorithm' && selA
          ? lockMap.get(lockMapKey('algorithm', selA.algorithm))
          : undefined;

      const isLockedInspector = Boolean(activeLock);

      const safePatchType = (patch: Partial<TpType>) => {
        if (!selT) return;
        const lk = lockMap.get(lockMapKey('type', selT.type));
        if (lk) {
          toast({
            body: `'${selT.type}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.`,
          });
          return;
        }
        if (patch.type && patch.type.trim()) {
          const tLk = lockMap.get(lockMapKey('type', patch.type.trim()));
          if (tLk) {
            toast({
              body: `'${patch.type.trim()}'은(는) 결재중(#${tLk.request_id} · ${tLk.locked_by})이어서 사용할 수 없습니다.`,
            });
            return;
          }
        }
        onUpdateTypes((p) =>
          p.map((x) => (x.id === selT.id ? { ...x, ...patch } : x))
        );
      };

      const safePatchItem = (patch: Partial<TpItem>) => {
        if (!selI) return;
        const lk = lockMap.get(lockMapKey('category', selI.item));
        if (lk) {
          toast({
            body: `'${selI.item}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.`,
          });
          return;
        }
        if (patch.item && patch.item.trim()) {
          const tLk = lockMap.get(lockMapKey('category', patch.item.trim()));
          if (tLk) {
            toast({
              body: `'${patch.item.trim()}'은(는) 결재중(#${tLk.request_id} · ${tLk.locked_by})이어서 사용할 수 없습니다.`,
            });
            return;
          }
        }
        onUpdateItems((p) =>
          p.map((x) => (x.id === selI.id ? { ...x, ...patch } : x))
        );
      };

      const safePatchAlg = (patch: Partial<TpAlg>) => {
        if (!selA) return;
        const lk = lockMap.get(lockMapKey('algorithm', selA.algorithm));
        if (lk) {
          toast({
            body: `'${selA.algorithm}'은(는) 결재중(#${lk.request_id} · ${lk.locked_by})이어서 수정할 수 없습니다.`,
          });
          return;
        }
        if (patch.algorithm && patch.algorithm.trim()) {
          const tLk = lockMap.get(lockMapKey('algorithm', patch.algorithm.trim()));
          if (tLk) {
            toast({
              body: `'${patch.algorithm.trim()}'은(는) 결재중(#${tLk.request_id} · ${tLk.locked_by})이어서 사용할 수 없습니다.`,
            });
            return;
          }
        }
        onUpdateAlgs((p) =>
          p.map((x) => (x.id === selA.id ? { ...x, ...patch } : x))
        );
      };

      const drawerTitle =
        activeSection === 'type'
          ? `${selT?.type || '(새 Type)'} 상세 인스펙터`
          : activeSection === 'category'
          ? `${selI?.item || '(새 Category)'} 상세 인스펙터`
          : `${selA?.algorithm || '(새 Algorithm)'} 상세 인스펙터`;

      const drawerSubtitle =
        activeSection === 'type'
          ? `Type · v${selT?.rev_no ?? 1}`
          : activeSection === 'category'
          ? `Category · ${selI?.algorithm || '알고리즘 미지정'} · v${selI?.rev_no ?? 1}`
          : `Algorithm · 사용 Category ${algUsageMap.get(selA?.algorithm ?? '') ?? 0}개 · v${selA?.rev_no ?? 1}`;

      return (
        <Drawer
          isOpen={isInspectorOpen}
          onOpenChange={setIsInspectorOpen}
          label={drawerTitle}
          side="end"
          width={480}
          hasScrim={false}
        >
          <Layout
            defaultHasDividers
            header={
              <DrawerHeader
                title={drawerTitle}
                subtitle={drawerSubtitle}
                onOpenChange={setIsInspectorOpen}
              />
            }
            content={
              <LayoutContent>
                <VStack gap={3}>
                  {activeLock && (
                    <Banner
                      status="warning"
                      collapsible={false}
                      title={`결재중 잠금 (#${activeLock.request_id} · ${activeLock.locked_by})`}
                      endContent={
                        <Button
                          size="sm"
                          variant="secondary"
                          label="결재함 보기"
                          onClick={() => {
                            setIsInspectorOpen(false);
                            onOpenApprovalRequest?.(activeLock.request_id);
                          }}
                        />
                      }
                    />
                  )}

                  {activeSection === 'type' && selT && (
                    <VStack gap={2}>
                      <HStack gap={1.5} vAlign="center" wrap="wrap">
                        <Badge
                          variant="blue"
                          label={`연결 DUT ${
                            state.duts.filter((d) => d.type === selT.type).length
                          }건`}
                        />
                        <Badge
                          variant="neutral"
                          label={`Category ${splitList(selT.categories).length}개`}
                        />
                      </HStack>
                      <HStack gap={2}>
                        <StackItem size="fill">
                          <TextInput
                            label="Type 코드"
                            size="sm"
                            isDisabled={isLockedInspector}
                            value={selT.type}
                            onChange={(v) => safePatchType({ type: v })}
                          />
                        </StackItem>
                        <TextInput
                          label="Subtype"
                          size="sm"
                          width={160}
                          isDisabled={isLockedInspector}
                          value={selT.subtypes}
                          onChange={(v) => safePatchType({ subtypes: v })}
                        />
                      </HStack>
                      <TextInput
                        label="Polarity 규칙"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selT.polarity}
                        onChange={(v) => safePatchType({ polarity: v })}
                      />
                      <TextInput
                        label="필수 핀 (pin_order)"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selT.pin_order}
                        onChange={(v) => safePatchType({ pin_order: v })}
                      />
                      <TextInput
                        label="옵션 핀 (optional_pins)"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selT.optional_pins}
                        onChange={(v) => safePatchType({ optional_pins: v })}
                      />
                      <TextArea
                        label="연결 Categories"
                        rows={3}
                        isDisabled={isLockedInspector}
                        value={selT.categories}
                        onChange={(v) => safePatchType({ categories: v })}
                      />
                      <TextArea
                        label="스펙 목록 (specs)"
                        rows={3}
                        isDisabled={isLockedInspector}
                        value={selT.specs}
                        onChange={(v) => safePatchType({ specs: v })}
                      />
                      <TextArea
                        label="메모"
                        rows={2}
                        isDisabled={isLockedInspector}
                        value={selT.memo}
                        onChange={(v) => safePatchType({ memo: v })}
                      />
                    </VStack>
                  )}

                  {activeSection === 'category' && selI && (
                    <VStack gap={2}>
                      <HStack gap={1} vAlign="center" wrap="wrap">
                        {state.types
                          .filter((t) =>
                            splitList(t.categories).includes(selI.item)
                          )
                          .map((t) => (
                            <Badge
                              key={t.id}
                              variant="blue"
                              label={`Type: ${t.type}`}
                            />
                          ))}
                      </HStack>
                      <HStack gap={2} vAlign="end">
                        <StackItem size="fill">
                          <TextInput
                            label="Category 코드"
                            size="sm"
                            isDisabled={isLockedInspector}
                            value={selI.item}
                            onChange={(v) => safePatchItem({ item: v })}
                          />
                        </StackItem>
                        <Selector
                          label="Algorithm"
                          size="sm"
                          width={240}
                          isDisabled={isLockedInspector}
                          value={selI.algorithm}
                          options={algOptions}
                          onChange={(v) => safePatchItem({ algorithm: v })}
                        />
                      </HStack>
                      <TextInput
                        label="사용 핀 (use_pins)"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selI.use_pins}
                        onChange={(v) => safePatchItem({ use_pins: v })}
                      />
                      <TextInput
                        label="필수 스펙 (required_specs)"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selI.required_specs}
                        onChange={(v) => safePatchItem({ required_specs: v })}
                      />
                      <TextInput
                        label="선택 스펙 (optional_specs)"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selI.optional_specs}
                        onChange={(v) => safePatchItem({ optional_specs: v })}
                      />
                      <TextArea
                        label="핀 맵핑 (pin_map)"
                        rows={3}
                        isDisabled={isLockedInspector}
                        value={selI.pin_map}
                        onChange={(v) => safePatchItem({ pin_map: v })}
                      />
                      <TextArea
                        label="파라미터 수식 (params)"
                        rows={5}
                        isDisabled={isLockedInspector}
                        value={selI.params}
                        onChange={(v) => safePatchItem({ params: v })}
                      />
                      <TextArea
                        label="출력 맵핑 (output_map)"
                        rows={3}
                        isDisabled={isLockedInspector}
                        value={selI.output_map}
                        onChange={(v) => safePatchItem({ output_map: v })}
                      />
                      <TextArea
                        label="메모"
                        rows={2}
                        isDisabled={isLockedInspector}
                        value={selI.memo}
                        onChange={(v) => safePatchItem({ memo: v })}
                      />
                    </VStack>
                  )}

                  {activeSection === 'algorithm' && selA && (
                    <VStack gap={2}>
                      <HStack gap={1} vAlign="center" wrap="wrap">
                        {state.items
                          .filter((it) => it.algorithm === selA.algorithm)
                          .map((it) => (
                            <Badge
                              key={it.id}
                              variant="blue"
                              label={it.item}
                            />
                          ))}
                      </HStack>
                      <TextInput
                        label="Algorithm ID"
                        size="sm"
                        isDisabled={isLockedInspector}
                        value={selA.algorithm}
                        onChange={(v) => safePatchAlg({ algorithm: v })}
                      />
                      <TextArea
                        label="지원 핀 (pins)"
                        rows={2}
                        isDisabled={isLockedInspector}
                        value={selA.pins}
                        onChange={(v) => safePatchAlg({ pins: v })}
                      />
                      <TextArea
                        label="파라미터 정의 (params)"
                        rows={6}
                        isDisabled={isLockedInspector}
                        value={selA.params}
                        onChange={(v) => safePatchAlg({ params: v })}
                      />
                      <TextArea
                        label="출력 키 (outputs)"
                        rows={3}
                        isDisabled={isLockedInspector}
                        value={selA.outputs}
                        onChange={(v) => safePatchAlg({ outputs: v })}
                      />
                      <TextArea
                        label="메모"
                        rows={2}
                        isDisabled={isLockedInspector}
                        value={selA.memo}
                        onChange={(v) => safePatchAlg({ memo: v })}
                      />
                    </VStack>
                  )}
                </VStack>
              </LayoutContent>
            }
          />
        </Drawer>
      );
    })()}
    </>
  );
}
