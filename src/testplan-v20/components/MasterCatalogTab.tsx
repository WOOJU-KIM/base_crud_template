import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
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
import { kvLines, nextUid, splitList } from '../engine';
import {
  downloadImportTemplate,
  mergeMasterImport,
  type ImportMode,
  type ImportValidationResult,
} from '../importEngine';
import { SmartImportDialog } from './SmartImportDialog';
import { downloadMasterExcel } from '../exportEngine';
import type { ApprovalLock, MasterFocusTarget, TpAlg, TpItem, TpState, TpType } from '../types';

export type MasterSectionId = 'type' | 'category' | 'algorithm';

export interface MasterCatalogTabProps {
  state: TpState;
  /** 종류 카드 탭은 본문 맨 위에서 렌더링 — 상태는 페이지가 소유 */
  activeSection: MasterSectionId;
  onSectionChange: (section: MasterSectionId) => void;
  /** 오류 모달에서 넘어온 포커스 대상 — 해당 탭·행을 선택하고 편집 Drawer를 연다 */
  focusTarget?: MasterFocusTarget | null;
  /** 포커스 요청을 소비했음을 부모에 알린다 — 재진입 시 Drawer가 다시 열리지 않도록 부모가 focusTarget을 비운다 */
  onFocusHandled?: () => void;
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

/** 쉼표/줄바꿈 구분 a=b 목록 분리 — 따옴표·괄호 안 쉼표는 구분자로 보지 않는다 */
function splitKvEntries(text: string, colonAsEquals = false): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < text.length) cur += text[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === '\n' || ch === '\r')) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    if (depth === 0 && ch === ',') {
      // 다음 조각이 key= 형태일 때만 구분자로 본다.
      // MEAS_VALUE02=IDDA_13,IDDA_14 처럼 값 자체가 쉼표 목록인 경우를 깨지 않기 위함.
      const rest = text.slice(i + 1);
      const nextSep = rest.search(/[,\n\r]/);
      const nextSeg = nextSep >= 0 ? rest.slice(0, nextSep) : rest;
      const nextKeyRe = colonAsEquals
        ? /^\s*[A-Za-z_][\w.\-"]*\s*[=:]/
        : /^\s*[A-Za-z_][\w.\-"]*\s*=/;
      if (nextKeyRe.test(nextSeg) || !nextSeg.trim()) {
        if (cur.trim()) out.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Category 슬라이드 편집용 쉼표 입력 + 바로 아래 a = b 행 편집.
 * 위 쉼표 입력창과 아래 행(키/값 입력칸)은 어느 쪽을 고쳐도 서로 즉시 싱크된다.
 * 입력은 쉼표/쉼표+공백(줄바꿈도 허용), 내부 저장 형식은 기존 줄바꿈 구분 그대로 유지한다.
 */
type KvRow = { id: number; k: string; v: string; hasEq: boolean };

function parseKvRows(
  text: string,
  prev: KvRow[],
  nextId: () => number,
  colonAsEquals = false
): KvRow[] {
  return splitKvEntries(text, colonAsEquals).map((entry, i) => {
    const eqIdx = entry.indexOf('=');
    const colonIdx = colonAsEquals ? entry.indexOf(':') : -1;
    const eq =
      eqIdx >= 0 && colonIdx >= 0
        ? Math.min(eqIdx, colonIdx)
        : Math.max(eqIdx, colonIdx);
    return {
      id: prev[i]?.id ?? nextId(),
      k: eq >= 0 ? entry.slice(0, eq).trim() : entry,
      v: eq >= 0 ? entry.slice(eq + 1).trim() : '',
      hasEq: eq >= 0,
    };
  });
}

function serializeKvRow(row: KvRow): string {
  const k = row.k.trim();
  const v = row.v.trim();
  if (!k && !v) return '';
  if (!k) return `=${v}`;
  return row.hasEq || v ? `${k}=${v}` : k;
}

function CommaKvField({
  label,
  value,
  isDisabled,
  placeholder,
  emptyHint,
  colonAsEquals = false,
  onChange,
}: {
  label: string;
  value: string;
  isDisabled?: boolean;
  placeholder?: string;
  emptyHint?: string;
  /** Algorithm 파라미터 정의용: 기존 NAME:TYPE 입력도 NAME=TYPE으로 읽는다 */
  colonAsEquals?: boolean;
  onChange: (v: string) => void;
}) {
  const idSeq = useRef(0);
  const nextId = () => ++idSeq.current;
  const [text, setText] = useState(() =>
    splitKvEntries(value, colonAsEquals).join(', ')
  );
  const [rows, setRows] = useState<KvRow[]>(() =>
    parseKvRows(value, [], nextId, colonAsEquals)
  );
  const [focusRowId, setFocusRowId] = useState<number | null>(null);
  const lastEmitted = useRef(value);

  const emit = (entries: string[]) => {
    const stored = entries.join('\n');
    lastEmitted.current = stored;
    onChange(stored);
  };

  useEffect(() => {
    // 자기 입력으로 인한 변경이 아니면(행 전환·외부 반영) 표시를 다시 맞춘다
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setText(splitKvEntries(value, colonAsEquals).join(', '));
      setRows((prev) => parseKvRows(value, prev, nextId, colonAsEquals));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // 위 쉼표 입력창 편집 → 아래 행 즉시 반영 (입력 중인 빈 행은 유지)
  const applyText = (v: string) => {
    setText(v);
    setRows((prev) => {
      const parsed = parseKvRows(v, prev, nextId, colonAsEquals);
      const empties = prev.filter((r) => !r.k.trim() && !r.v.trim());
      return [...parsed, ...empties];
    });
    emit(splitKvEntries(v, colonAsEquals));
  };

  // 아래 행 편집/삭제 → 위 쉼표 입력창 즉시 반영
  const applyRows = (next: KvRow[]) => {
    setRows(next);
    const entries = next.map(serializeKvRow).filter(Boolean);
    setText(entries.join(', '));
    emit(entries);
  };

  const updateRow = (id: number, patch: Partial<KvRow>) =>
    applyRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const addRow = () => {
    const row: KvRow = { id: nextId(), k: '', v: '', hasEq: true };
    setRows([...rows, row]);
    setFocusRowId(row.id);
  };

  return (
    <VStack gap={1}>
      <TextArea
        label={label}
        rows={2}
        isDisabled={isDisabled}
        placeholder={placeholder}
        value={text}
        onChange={applyText}
      />
      <div className="tp-kv-preview" aria-label={`${label} 행 편집`}>
        {rows.length === 0 && (
          <div className="tp-kv-preview-empty">
            {emptyHint ?? '쉼표로 구분해 입력해 주세요. 예: a=1, b=2'}
          </div>
        )}
        {rows.map((row) => (
          <div className="tp-kv-preview-row" key={row.id}>
            <input
              className="tp-kv-input tp-kv-input-key"
              aria-label={`${label} 키`}
              placeholder="키"
              disabled={isDisabled}
              autoFocus={row.id === focusRowId}
              value={row.k}
              onChange={(e) => updateRow(row.id, { k: e.target.value })}
            />
            <span className="tp-kv-preview-eq">=</span>
            <input
              className="tp-kv-input tp-kv-input-val"
              aria-label={`${label} 값`}
              placeholder="(값 없음)"
              disabled={isDisabled}
              value={row.v}
              onChange={(e) => updateRow(row.id, { v: e.target.value, hasEq: true })}
            />
            {!isDisabled && (
              <button
                type="button"
                className="tp-kv-row-del"
                aria-label={`${label} 행 삭제`}
                title="행 삭제"
                onClick={() => applyRows(rows.filter((r) => r.id !== row.id))}
              >
                ×
              </button>
            )}
          </div>
        ))}
        {!isDisabled && (
          <button type="button" className="tp-kv-row-add" onClick={addRow}>
            + 행 추가
          </button>
        )}
      </div>
    </VStack>
  );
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
        const eqIdx = l.indexOf('=');
        // NAME:TYPE / NAME=TYPE / NAME=TYPE:± 모두 첫 구분자 기준으로 읽는다
        const sepIdx =
          colonIdx > 0 && eqIdx > 0
            ? Math.min(colonIdx, eqIdx)
            : Math.max(colonIdx, eqIdx);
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

/**
 * Algorithm 파라미터 정의 슬라이드 편집.
 * 표시·입력은 NAME=TYPE 쉼표 구분 + 아래 a=b 행 편집(양방향 싱크)이고,
 * 소자/테스트 그룹을 나눠 보여준다. ±(signed)는 값 뒤에 붙여 표시한다(예: FORCE_VALUE=REAL_LIST±).
 * 내부 저장 형식은 기존 canonical([소자]/[테스트] 헤더 + NAME:TYPE[:±]) 그대로 유지한다 —
 * 프론트 엔진(engine.ts)·Go 서버(expr.go)·import 정규화가 모두 콜론 형식을 기준으로 파싱하기 때문이다.
 */
function algParamsToDisplay(list: AlgParamEntry[]): string {
  return list
    .map((p) => `${p.name}=${p.type || 'STRING'}${p.signed ? '±' : ''}`)
    .join('\n');
}

/** 슬라이드 상단 요약 표시용: 저장 콜론 형식을 NAME=TYPE 쉼표 표기로 바꾼다 */
function algParamsDisplaySummary(text: string): string {
  const list = parseAlgParams(text);
  if (list.length === 0) return '-';
  const parts: string[] = [];
  const groups: Array<{ domain: 'device' | 'test'; header: string }> = [
    { domain: 'device', header: '[소자]' },
    { domain: 'test', header: '[테스트]' },
  ];
  for (const g of groups) {
    const items = list.filter((p) => p.domain === g.domain);
    if (items.length > 0) {
      parts.push(
        `${g.header} ${algParamsToDisplay(items).split('\n').join(', ')}`
      );
    }
  }
  return parts.join(' ');
}

function displayToAlgParams(
  text: string,
  domain: 'device' | 'test'
): AlgParamEntry[] {
  const out: AlgParamEntry[] = [];
  for (const entry of splitKvEntries(text, true)) {
    const m = entry.match(/^([^=:]+)[=:](.*)$/);
    const name = (m ? m[1] : entry).trim();
    if (!name) continue;
    const rawType = (m ? m[2] : '').trim();
    const signed = rawType.includes('±');
    let type = rawType.replace(/±/g, '').replace(/:\s*$/, '').trim();
    const known = PARAM_TYPES.find(
      (t) => t.toLowerCase() === type.toLowerCase()
    );
    if (known) type = known;
    out.push({ name, type: type || 'STRING', domain, signed });
  }
  return out;
}

function AlgParamsCommaField({
  value,
  isDisabled,
  onChange,
}: {
  value: string;
  isDisabled?: boolean;
  onChange: (v: string) => void;
}) {
  const toDisplays = (v: string) => {
    const list = parseAlgParams(v);
    return {
      device: algParamsToDisplay(list.filter((p) => p.domain === 'device')),
      test: algParamsToDisplay(list.filter((p) => p.domain === 'test')),
    };
  };
  const [displays, setDisplays] = useState(() => toDisplays(value));
  const lastEmitted = useRef(value);

  useEffect(() => {
    // 자기 입력으로 인한 변경이 아니면(외부 반영) 표시를 다시 맞춘다.
    // 입력 중에는 ABC= 같은 미완성 표시가 ABC=STRING으로 강제 정규화되지 않게 한다.
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setDisplays(toDisplays(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const apply = (domain: 'device' | 'test', displayText: string) => {
    const next = { ...displays, [domain]: displayText };
    setDisplays(next);
    const stored = serializeAlgParams([
      ...displayToAlgParams(next.device, 'device'),
      ...displayToAlgParams(next.test, 'test'),
    ]);
    lastEmitted.current = stored;
    onChange(stored);
  };

  return (
    <VStack gap={2}>
      <CommaKvField
        label="소자 파라미터 정의 (params)"
        isDisabled={isDisabled}
        colonAsEquals
        placeholder="예: I_TARGET=REAL, VB=NUM_STRING"
        emptyHint="쉼표로 구분해 입력해 주세요. 예: I_TARGET=REAL, VB=NUM_STRING"
        value={displays.device}
        onChange={(v) => apply('device', v)}
      />
      <CommaKvField
        label="테스트 파라미터 정의 (params)"
        isDisabled={isDisabled}
        colonAsEquals
        placeholder="예: DELAY_S=REAL, MODE=STRING"
        emptyHint="쉼표로 구분해 입력해 주세요. 예: DELAY_S=REAL, MODE=STRING"
        value={displays.test}
        onChange={(v) => apply('test', v)}
      />
    </VStack>
  );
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

  const totalCount = drafts.filter((p) => p.name.trim()).length;

  const previewNames = drafts
    .map((p) => p.name.trim())
    .filter(Boolean)
    .join(', ');
  const triggerLabel = totalCount === 0 ? '-' : previewNames;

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
            <Badge variant="neutral" label={`${totalCount}개`} />
          </HStack>
          {drafts.length === 0 ? (
            <Text type="supporting" color="secondary">
              등록된 파라미터가 없습니다.
            </Text>
          ) : (
            <ScrollableArea
              label={`${title} 파라미터 목록`}
              axis="block"
              height={drafts.length > 7 ? 320 : undefined}
            >
              <VStack gap={1}>
                {drafts.map((p, idx) => {
                  const typeOpts = (
                    PARAM_TYPES.includes(p.type as (typeof PARAM_TYPES)[number])
                      ? [...PARAM_TYPES]
                      : [...PARAM_TYPES, p.type]
                  ).map((t) => ({ value: t, label: t }));
                  return (
                    <HStack key={idx} gap={1} vAlign="center">
                      <Text type="supporting" color="secondary">
                        {idx + 1}
                      </Text>
                      <StackItem size="fill">
                        <TextInput
                          label={`파라미터 ${idx + 1} 이름`}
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
            </ScrollableArea>
          )}
          <HStack hAlign="start" vAlign="center">
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus size={12} />}
              label="행 추가"
              onClick={() =>
                setDrafts((prev) => [
                  ...prev,
                  { name: '', type: 'REAL', domain: 'test', signed: false },
                ])
              }
            />
          </HStack>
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
  paramsText,
  signedParams,
  algParams,
  hasAlg,
  onChangeParams,
  onChangeSigned,
  onBlocked,
}: CategoryParamsPopoverProps) {
  const [open, setOpen] = useState(false);
  const domainLabel = '파라미터';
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
    const extras: AlgParamEntry[] = [];
    for (const [k] of kvLines(paramsText)) {
      if (!definedNames.has(k)) {
        extras.push({ name: k, type: 'STRING', domain: 'test', signed: false });
      }
    }
    return [...algParams, ...extras];
  }, [algParams, definedNames, paramsText]);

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
              variant="blue"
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
                      {(isSigned || /REAL|INT/i.test(f.type)) && (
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
  activeSection,
  onSectionChange,
  focusTarget,
  onFocusHandled,
  excelModeGlobal,
  onUpdateTypes,
  onUpdateItems,
  onUpdateAlgs,
  locks,
  onOpenApprovalRequest,
}: MasterCatalogTabProps) {
  const toast = useToast();
  const lockMap = useMemo(() => buildLockMap(locks ?? []), [locks]);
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
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [catFilterType, setCatFilterType] = useState('ALL');
  const [catFilterAlg, setCatFilterAlg] = useState('ALL');
  const [algUsedFilter, setAlgUsedFilter] = useState<'ALL' | 'USED' | 'UNUSED'>('ALL');
  const catTypeFilterRowRef = useSelectedChipScroll([activeSection, catFilterType]);
  const catAlgFilterRowRef = useSelectedChipScroll([activeSection, catFilterAlg]);
  const algUsedFilterRowRef = useSelectedChipScroll([activeSection, algUsedFilter]);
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

  // 오류 모달 '수정하러 가기' 포커스: 탭 전환 + 필터 초기화 + 행 선택 + 편집 Drawer 오픈
  const handledFocusNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusTarget || handledFocusNonceRef.current === focusTarget.nonce) {
      return;
    }
    handledFocusNonceRef.current = focusTarget.nonce;
    // 요청을 소비했으므로 부모의 focusTarget을 비운다. 안 비우면 화면을 떠났다가
    // 기준정보로 재진입할 때(컴포넌트 재마운트) 같은 요청이 다시 실행돼
    // 상세편집 Drawer가 계속 다시 열린다.
    onFocusHandled?.();
    onSectionChange(focusTarget.section);
    setSearchQuery('');
    setCatFilterType('ALL');
    setCatFilterAlg('ALL');
    setAlgUsedFilter('ALL');
    const key = focusTarget.key.trim().toLowerCase();
    if (!key) {
      setIsEditOpen(false);
      return;
    }
    const match = (value: string) => value.trim().toLowerCase() === key;
    if (focusTarget.section === 'type') {
      const row = state.types.find((t) => match(t.type));
      if (row) {
        setSelTypeId(row.id);
        setSelTypeIds(new Set([row.id]));
        setIsEditOpen(true);
        return;
      }
    } else if (focusTarget.section === 'category') {
      const row = state.items.find((i) => match(i.item));
      if (row) {
        setSelItemId(row.id);
        setSelItemIds(new Set([row.id]));
        setIsEditOpen(true);
        return;
      }
    } else {
      const row = state.algs.find((a) => match(a.algorithm));
      if (row) {
        setSelAlgId(row.id);
        setSelAlgIds(new Set([row.id]));
        setIsEditOpen(true);
        return;
      }
    }
    setIsEditOpen(false);
    toast({
      body: `'${focusTarget.key}' 기준정보가 아직 등록되지 않았습니다. 이 탭에서 새로 추가해 주세요.`,
    });
    // 마운트/포커스 요청 시점의 state로 한 번만 처리한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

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
                e.stopPropagation();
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
                onClick={(e) => { e.stopPropagation(); patchType(item.id, { _pendingDelete: false }); }}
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
                e.stopPropagation();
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
                onClick={(e) => { e.stopPropagation(); patchItem(item.id, { _pendingDelete: false }); }}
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
        key: 'params',
        header: '파라미터',
        width: isClickEditI ? proportional(1.5, { minWidth: 110 }) : pixel(280),
        renderCell: (item) => {
          const alg = algByKey.get(item.algorithm.trim());
          const algPars = parseAlgParams(alg?.params ?? '');
          if (isExcelI) {
            const txt = kvLines(item.params)
              .map(([k, v]) => `${k}=${v}`)
              .join('; ');
            return <Text type="code">{txt || '-'}</Text>;
          }
          const blocked = getItemBlocked(item.item);
          if (isClickEditI) {
            return (
              <CategoryParamsPopover
                title={item.item || 'Category'}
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
              label="파라미터"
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
                e.stopPropagation();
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
                onClick={(e) => { e.stopPropagation(); patchAlg(item.id, { _pendingDelete: false }); }}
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

  // 종류 탭 전환 시 검색·필터 초기화 (탭 UI는 본문 맨 위)
  useEffect(() => {
    clearFilters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection]);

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

  const selTypeRow = state.types.find((t) => t.id === selTypeId) ?? state.types[0];
  const selItemRow = state.items.find((i) => i.id === selItemId) ?? state.items[0];
  const selAlgRow = state.algs.find((a) => a.id === selAlgId) ?? state.algs[0];
  const handleExportMasterExcel = () => {
    const total =
      activeSection === 'type'
        ? state.types.length
        : activeSection === 'category'
        ? state.items.length
        : state.algs.length;
    if (total === 0) {
      toast({ body: '내보낼 기준정보 행이 없습니다.' });
      return;
    }
    const result = downloadMasterExcel(state, activeSection);
    toast({ body: `${result.fileName} 저장 완료 (${result.rowCount}행)` });
  };

  const mainContent = (
    <VStack
      gap={2}
      padding={3}
      height="100%"
      minHeight={0}
      width="100%"
    >
      {/* 종류 선택 카드: 전역 제목과 중복되는 섹션 제목 없이 맨 위에 둔다 */}
      <div className="tp-master-tabs" role="tablist" aria-label="Test 기준정보 종류">
        {([
          { id: 'type', label: 'Type', count: state.types.length, desc: '소자 타입 기준정보' },
          { id: 'category', label: 'Category', count: state.items.length, desc: '측정 항목 기준정보' },
          { id: 'algorithm', label: 'Algorithm', count: state.algs.length, desc: 'SDK 알고리즘 기준정보' },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeSection === tab.id}
            className={`tp-master-tab${activeSection === tab.id ? ' is-selected' : ''}`}
            onClick={() => onSectionChange(tab.id)}
          >
            <span className="tp-master-tab-main">
              <span className="tp-master-tab-label">{tab.label}</span>
              <span className="tp-master-tab-count">{tab.count}</span>
            </span>
            <span className="tp-master-tab-desc">{tab.desc}</span>
          </button>
        ))}
      </div>
      {/* 섹션별 연관 필터 칩 */}
      {activeSection === 'category' && (
        <>
          <div className="tp-filter-row"><span className="tp-filter-label">Type</span><div ref={catTypeFilterRowRef} className="tp-chip-row" aria-label="Type별 필터">
            <button type="button" className={`tp-filter-chip${catFilterType === 'ALL' ? ' is-selected' : ''}`} onClick={() => setCatFilterType('ALL')}>전체 Type</button>
            {state.types.map((t) => {
              const cnt = splitList(t.categories).length;
              if (cnt === 0) return null;
              return (
                <button key={t.id} type="button" className={`tp-filter-chip${catFilterType === t.type ? ' is-selected' : ''}`} onClick={() => setCatFilterType((cur) => (cur === t.type ? 'ALL' : t.type))}>
                  {t.type} <span className="tp-chip-count">{cnt}</span>
                </button>
              );
            })}
          </div></div>
          <div className="tp-filter-row"><span className="tp-filter-label">Algorithm</span><div ref={catAlgFilterRowRef} className="tp-chip-row" aria-label="Algorithm별 필터">
            <button type="button" className={`tp-filter-chip${catFilterAlg === 'ALL' ? ' is-selected' : ''}`} onClick={() => setCatFilterAlg('ALL')}>전체 Algorithm</button>
            {state.algs.map((a) => {
              const cnt = algUsageMap.get(a.algorithm.trim()) ?? 0;
              if (cnt === 0) return null;
              return (
                <button key={a.id} type="button" className={`tp-filter-chip${catFilterAlg === a.algorithm ? ' is-selected' : ''}`} onClick={() => setCatFilterAlg((cur) => (cur === a.algorithm ? 'ALL' : a.algorithm))}>
                  {a.algorithm} <span className="tp-chip-count">{cnt}</span>
                </button>
              );
            })}
          </div></div>
        </>
      )}
      {activeSection === 'algorithm' && (
        <div className="tp-filter-row"><span className="tp-filter-label">사용</span><div ref={algUsedFilterRowRef} className="tp-chip-row" aria-label="사용 상태 필터">
          <button type="button" className={`tp-filter-chip${algUsedFilter === 'ALL' ? ' is-selected' : ''}`} onClick={() => setAlgUsedFilter('ALL')}>
            전체 <span className="tp-chip-count">{state.algs.length}</span>
          </button>
          <button type="button" className={`tp-filter-chip${algUsedFilter === 'USED' ? ' is-selected' : ''}`} onClick={() => setAlgUsedFilter('USED')}>
            사용 중 <span className="tp-chip-count">{algUsedCount}</span>
          </button>
          <button type="button" className={`tp-filter-chip${algUsedFilter === 'UNUSED' ? ' is-selected' : ''}`} onClick={() => setAlgUsedFilter('UNUSED')}>
            미사용 <span className="tp-chip-count">{state.algs.length - algUsedCount}</span>
          </button>
        </div></div>
      )}
      {/* 상단 1줄 툴바 */}
      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <HStack gap={1.5} vAlign="center" wrap="wrap">

          <TextInput
            label="Test 기준정보 검색"
            isLabelHidden
            size="sm"
            width={200}
            placeholder={
              activeSection === 'type'
                ? 'Type · 핀 · 스펙 검색'
                : activeSection === 'category'
                ? 'Category · Algorithm 검색'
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
                      label: '전용 양식 다운로드 (.xlsx)',
                      icon: <FileSpreadsheet size={13} />,
                      onClick: () =>
                        downloadImportTemplate(state, { kind: activeSection }),
                    },
                  ]
                : []),
            ]}
          />
          <Button
            size="sm"
            variant="secondary"
            icon={<Download size={13} />}
            label={
              activeSection === 'type'
                ? 'Type 내보내기'
                : activeSection === 'category'
                ? 'Category 내보내기'
                : 'Algorithm 내보내기'
            }
            onClick={handleExportMasterExcel}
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
            variant={isEditOpen ? 'primary' : 'secondary'}
            icon={<PanelRightOpen size={13} />}
            label="상세 편집"
            onClick={() => setIsEditOpen((v) => !v)}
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
            <VirtualTable
              idKey="id"
              data={typeRows}
              columns={typeColumns}
              density={isExcelT || isClickEditT ? 'compact' : 'balanced'}
              dividers={isExcelT ? 'grid' : 'rows'}
              stickyStartKeys={isClickEditT ? undefined : ['rowNum', 'type']}
              ariaLabel="Type 기준정보 표"
              isRowSelected={(item) => selTypeIds.has(item.id)}
              onRowClick={(item, e) => {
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
          )}
          {activeSection === 'category' && (
            <VirtualTable
              idKey="id"
              data={itemRows}
              columns={itemColumns}
              density={isExcelI || isClickEditI ? 'compact' : 'balanced'}
              dividers={isExcelI ? 'grid' : 'rows'}
              stickyStartKeys={isClickEditI ? undefined : ['rowNum', 'item']}
              ariaLabel="Category 기준정보 표"
              isRowSelected={(item) => selItemIds.has(item.id)}
              onRowClick={(item, e) => {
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
          )}
          {activeSection === 'algorithm' && (
            <VirtualTable
              idKey="id"
              data={algRows}
              columns={algColumns}
              density={isExcelA || isClickEditA ? 'compact' : 'balanced'}
              dividers={isExcelA ? 'grid' : 'rows'}
              stickyStartKeys={
                isClickEditA ? undefined : ['rowNum', 'algorithm']
              }
              ariaLabel="Algorithm 기준정보 표"
              isRowSelected={(item) => selAlgIds.has(item.id)}
              onRowClick={(item, e) => {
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
          )}
        </Card>
      </StackItem>
    </VStack>
  );

  return (
    <>
    {mainContent}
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
    {/* 우측 기준정보 상세 편집 Drawer (Type / Category / Algorithm) */}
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

      const isLockedEdit = Boolean(activeLock);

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
          ? `${selT?.type || '(새 Type)'} 상세 편집`
          : activeSection === 'category'
          ? `${selI?.item || '(새 Category)'} 상세 편집`
          : `${selA?.algorithm || '(새 Algorithm)'} 상세 편집`;

      const drawerSubtitle =
        activeSection === 'type'
          ? `Type · v${selT?.rev_no ?? 1}`
          : activeSection === 'category'
          ? `Category · ${selI?.algorithm || '알고리즘 미지정'} · v${selI?.rev_no ?? 1}`
          : `Algorithm · 사용 Category ${algUsageMap.get(selA?.algorithm ?? '') ?? 0}개 · v${selA?.rev_no ?? 1}`;

      return (
        <Drawer
          isOpen={isEditOpen}
          onOpenChange={setIsEditOpen}
          label={drawerTitle}
          side="end"
          width={460}
          hasScrim={false}
        >
          <Layout
            defaultHasDividers
            header={
              <DrawerHeader
                title={drawerTitle}
                subtitle={drawerSubtitle}
                onOpenChange={setIsEditOpen}
              />
            }
            content={
              <LayoutContent>
                <div className="tp-edit-panel">
                <VStack gap={3}>
                  {/* 선택 행 요약 (기존 인라인 인스펙터 정보 흡수) */}
                  <div className="tp-edit-summary">
                    {(activeSection === 'type' && selT
                      ? [['subtypes', selT.subtypes || '-'], ['pin_order', selT.pin_order || '-'], ['optional_pins', selT.optional_pins || '-'], ['categories', selT.categories || '-'], ['polarity', selT.polarity || '-'], ['specs', selT.specs || '-'], ['버전', selT.rev_no === 0 ? '신규' : `v${selT.rev_no ?? 1}`]]
                      : activeSection === 'category' && selI
                      ? [['use_pins', selI.use_pins || '-'], ['required_specs', selI.required_specs || '-'], ['optional_specs', selI.optional_specs || '-'], ['algorithm', selI.algorithm || '-'], ['params', selI.params || '-'], ['버전', selI.rev_no === 0 ? '신규' : `v${selI.rev_no ?? 1}`]]
                      : selA
                      ? [['pins', selA.pins || '-'], ['params', algParamsDisplaySummary(selA.params)], ['outputs', selA.outputs || '-'], ['사용 Category', `${algUsageMap.get(selA.algorithm.trim()) ?? 0}건`], ['버전', selA.rev_no === 0 ? '신규' : `v${selA.rev_no ?? 1}`]]
                      : [] as Array<[string, string]>).map(([k, v]) => (
                      <div className="tp-kv-row" key={k}>
                        <span className="tp-kv-key">{k}</span>
                        <span className="tp-kv-val">{v}</span>
                      </div>
                    ))}
                  </div>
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
                            setIsEditOpen(false);
                            onOpenApprovalRequest?.(activeLock.request_id);
                          }}
                        />
                      }
                    />
                  )}

                  {activeSection === 'type' && selT && (
                    <VStack gap={2}>
                      <div className="tp-edit-section-title">Type 편집</div>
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
                            isDisabled={isLockedEdit}
                            value={selT.type}
                            onChange={(v) => safePatchType({ type: v })}
                          />
                        </StackItem>
                        <TextInput
                          label="Subtype"
                          size="sm"
                          width={160}
                          isDisabled={isLockedEdit}
                          value={selT.subtypes}
                          onChange={(v) => safePatchType({ subtypes: v })}
                        />
                      </HStack>
                      <TextInput
                        label="Polarity 규칙"
                        size="sm"
                        isDisabled={isLockedEdit}
                        value={selT.polarity}
                        onChange={(v) => safePatchType({ polarity: v })}
                      />
                      <TextInput
                        label="필수 핀 (pin_order)"
                        size="sm"
                        isDisabled={isLockedEdit}
                        value={selT.pin_order}
                        onChange={(v) => safePatchType({ pin_order: v })}
                      />
                      <TextInput
                        label="옵션 핀 (optional_pins)"
                        size="sm"
                        isDisabled={isLockedEdit}
                        value={selT.optional_pins}
                        onChange={(v) => safePatchType({ optional_pins: v })}
                      />
                      <TextArea
                        label="연결 Categories"
                        rows={3}
                        isDisabled={isLockedEdit}
                        value={selT.categories}
                        onChange={(v) => safePatchType({ categories: v })}
                      />
                      <TextArea
                        label="스펙 목록 (specs)"
                        rows={3}
                        isDisabled={isLockedEdit}
                        value={selT.specs}
                        onChange={(v) => safePatchType({ specs: v })}
                      />
                      <TextArea
                        label="메모"
                        rows={2}
                        isDisabled={isLockedEdit}
                        value={selT.memo}
                        onChange={(v) => safePatchType({ memo: v })}
                      />
                    </VStack>
                  )}

                  {activeSection === 'category' && selI && (
                    <VStack gap={2}>
                      <div className="tp-edit-section-title">Category 편집</div>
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
                            isDisabled={isLockedEdit}
                            value={selI.item}
                            onChange={(v) => safePatchItem({ item: v })}
                          />
                        </StackItem>
                        <Selector
                          label="Algorithm"
                          size="sm"
                          width={240}
                          isDisabled={isLockedEdit}
                          value={selI.algorithm}
                          options={algOptions}
                          onChange={(v) => safePatchItem({ algorithm: v })}
                        />
                      </HStack>
                      <TextInput
                        label="사용 핀 (use_pins)"
                        size="sm"
                        isDisabled={isLockedEdit}
                        value={selI.use_pins}
                        onChange={(v) => safePatchItem({ use_pins: v })}
                      />
                      <TextInput
                        label="필수 스펙 (required_specs)"
                        size="sm"
                        isDisabled={isLockedEdit}
                        value={selI.required_specs}
                        onChange={(v) => safePatchItem({ required_specs: v })}
                      />
                      <TextInput
                        label="선택 스펙 (optional_specs)"
                        size="sm"
                        isDisabled={isLockedEdit}
                        value={selI.optional_specs}
                        onChange={(v) => safePatchItem({ optional_specs: v })}
                      />
                      <CommaKvField
                        key={`${selI.id}-pin_map`}
                        label="핀 맵핑 (pin_map)"
                        isDisabled={isLockedEdit}
                        placeholder="예: gate=1, drain=2, source=3"
                        value={selI.pin_map}
                        onChange={(v) => safePatchItem({ pin_map: v })}
                      />
                      <CommaKvField
                        key={`${selI.id}-params`}
                        label="파라미터 수식 (params)"
                        isDisabled={isLockedEdit}
                        placeholder="예: VGS=vdd, VDS=0.1, GEOMETRY=&quot;width 0 length 0 num&quot;"
                        value={selI.params}
                        onChange={(v) => safePatchItem({ params: v })}
                      />
                      <CommaKvField
                        key={`${selI.id}-output_map`}
                        label="출력 맵핑 (output_map)"
                        isDisabled={isLockedEdit}
                        placeholder="예: VT_LIN=VTLIN, IDSAT=IDSAT"
                        value={selI.output_map}
                        onChange={(v) => safePatchItem({ output_map: v })}
                      />
                      <TextArea
                        label="메모"
                        rows={2}
                        isDisabled={isLockedEdit}
                        value={selI.memo}
                        onChange={(v) => safePatchItem({ memo: v })}
                      />
                    </VStack>
                  )}

                  {activeSection === 'algorithm' && selA && (
                    <VStack gap={2}>
                      <div className="tp-edit-section-title">Algorithm 편집</div>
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
                        isDisabled={isLockedEdit}
                        value={selA.algorithm}
                        onChange={(v) => safePatchAlg({ algorithm: v })}
                      />
                      <TextArea
                        label="지원 핀 (pins)"
                        rows={2}
                        isDisabled={isLockedEdit}
                        value={selA.pins}
                        onChange={(v) => safePatchAlg({ pins: v })}
                      />
                      <AlgParamsCommaField
                        key={`${selA.id}-params`}
                        isDisabled={isLockedEdit}
                        value={selA.params}
                        onChange={(v) => safePatchAlg({ params: v })}
                      />
                      <TextArea
                        label="출력 키 (outputs)"
                        rows={3}
                        isDisabled={isLockedEdit}
                        value={selA.outputs}
                        onChange={(v) => safePatchAlg({ outputs: v })}
                      />
                      <TextArea
                        label="메모"
                        rows={2}
                        isDisabled={isLockedEdit}
                        value={selA.memo}
                        onChange={(v) => safePatchAlg({ memo: v })}
                      />
                    </VStack>
                  )}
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
      );
    })()}
    </>
  );
}
