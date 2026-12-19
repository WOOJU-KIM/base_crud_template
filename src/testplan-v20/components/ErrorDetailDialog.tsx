import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Layout, LayoutContent, LayoutFooter, LayoutHeader } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { AlertTriangle, ArrowRight, ExternalLink } from 'lucide-react';
import {
  findTypeDef,
  getItemsOfType,
  getPinSlots,
  kvLines,
  splitList,
} from '../engine';
import type {
  MasterFocusTarget,
  PlanErrorMeta,
  PlanErrorScope,
  TpAlg,
  TpDut,
  TpItem,
  TpState,
} from '../types';

export interface ErrorDetailTarget {
  dut: TpDut;
  errors: string[];
  errMeta: PlanErrorMeta[];
  /** Drawer 플랜 행에서 연 경우 그 행의 meas_code (예: VT, VT_100E-9) */
  focusMeasCode?: string;
}

interface ErrorDetailDialogProps {
  state: TpState;
  target: ErrorDetailTarget | null;
  onClose: () => void;
  /** DUT 입력 오류(scope=dut)를 모달 안에서 바로 수정 */
  onPatchDut?: (dutId: string, patch: Partial<TpDut>) => void;
  /** 기준정보 오류(scope=type/category/algorithm)는 해당 기준정보로 이동 */
  onGoMaster?: (section: MasterFocusTarget['section'], key: string) => void;
}

/** DUT 입력값 인라인 수정 — 저장하면 오류가 재계산돼 모달에 바로 반영된다 */
function InlineFixEditor({
  label,
  initialValue,
  placeholder,
  onSave,
}: {
  label: string;
  initialValue: string;
  placeholder?: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(initialValue);
  const save = () => onSave(draft.trim());
  return (
    <span className="tp-error-fix-editor">
      <span className="tp-error-fix-input">
        <TextInput
          label={label}
          isLabelHidden
          size="sm"
          placeholder={placeholder ?? `${label} 입력`}
          value={draft}
          onChange={setDraft}
          onEnter={save}
        />
      </span>
      <Button
        size="sm"
        variant="primary"
        label="저장"
        isDisabled={draft.trim() === initialValue.trim()}
        onClick={save}
      />
    </span>
  );
}

function GoMasterButton({
  onClick,
}: {
  onClick?: () => void;
}) {
  if (!onClick) return null;
  return (
    <span className="tp-error-go-master">
      <Button
        size="sm"
        variant="secondary"
        icon={<ExternalLink size={13} />}
        label="수정하러 가기"
        onClick={onClick}
      />
    </span>
  );
}

const SCOPE_LABEL: Record<PlanErrorScope, string> = {
  dut: 'Test Plan',
  type: 'Type',
  category: 'Category',
  algorithm: 'Algorithm',
};

/** 모달 안에서는 DUT 표기를 Test Plan으로 통일해 보여준다 (원본 오류 문자열은 유지). */
function displayErrorMessage(message: string): string {
  return message.replace(/\bDUT\b/g, 'Test Plan');
}

function sameName(a?: string, b?: string): boolean {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

function ProblemMark() {
  return (
    <span className="tp-error-problem-mark">
      <AlertTriangle size={12} aria-hidden="true" />
      오류 지점
    </span>
  );
}

function FieldRow({
  label,
  value,
  isProblem = false,
}: {
  label: string;
  value: ReactNode;
  isProblem?: boolean;
}) {
  return (
    <div className={`tp-error-field${isProblem ? ' is-problem' : ''}`}>
      <span className="tp-error-field-key">{label}</span>
      <span className="tp-error-field-val">{value || '-'}</span>
      {isProblem && <ProblemMark />}
    </div>
  );
}

function ChipList({
  values,
  problemValues,
  emptyLabel = '없음',
}: {
  values: string[];
  problemValues?: Set<string>;
  emptyLabel?: string;
}) {
  if (values.length === 0) return <span>{emptyLabel}</span>;
  return (
    <span className="tp-error-chip-list">
      {values.map((value, idx) => {
        const isProblem = problemValues?.has(value.trim().toLowerCase()) ?? false;
        return (
          <span
            key={`${value}-${idx}`}
            className={`tp-error-chip${isProblem ? ' is-problem' : ''}`}
          >
            {isProblem && <AlertTriangle size={11} aria-hidden="true" />}
            {value}
          </span>
        );
      })}
    </span>
  );
}

function KvList({
  entries,
  problemKeys,
  problemValues,
}: {
  entries: Array<[string, string]>;
  problemKeys?: Set<string>;
  problemValues?: Set<string>;
}) {
  if (entries.length === 0) return <span>없음</span>;
  return (
    <span className="tp-error-kv-list">
      {entries.map(([key, value], idx) => {
        // 값 쪽은 식(예: abc*2) 안 변수 토큰까지 매칭한다
        const valueTokens = (value.match(/(?<![\w.])[A-Za-z_]\w*/g) ?? []).map(
          (token) => token.toLowerCase()
        );
        const isProblem =
          (problemKeys?.has(key.trim().toLowerCase()) ?? false) ||
          (problemValues?.has(value.trim().toLowerCase()) ?? false) ||
          valueTokens.some((token) => problemValues?.has(token));
        return (
          <span
            key={`${key}-${idx}`}
            className={`tp-error-kv${isProblem ? ' is-problem' : ''}`}
          >
            {isProblem && <AlertTriangle size={11} aria-hidden="true" />}
            <strong>{key}</strong>
            <span>= {value || '-'}</span>
          </span>
        );
      })}
    </span>
  );
}

function ChainCard({
  scope,
  title,
  subtitle,
  isProblem,
  action,
  children,
}: {
  scope: PlanErrorScope;
  title: string;
  subtitle?: string;
  isProblem: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className={`tp-error-chain-card${isProblem ? ' is-problem' : ''}`}
      aria-label={`${SCOPE_LABEL[scope]} ${title}`}
    >
      <div className="tp-error-chain-head">
        <Badge
          variant={isProblem ? 'red' : 'blue'}
          label={SCOPE_LABEL[scope]}
        />
        <span className="tp-error-chain-title">{title}</span>
        {isProblem && <ProblemMark />}
        {action}
      </div>
      {subtitle && <div className="tp-error-chain-subtitle">{subtitle}</div>}
      <div className="tp-error-chain-body">{children}</div>
    </section>
  );
}

export function ErrorDetailDialog({ state, target, onClose, onPatchDut, onGoMaster }: ErrorDetailDialogProps) {
  const dut = target?.dut ?? null;
  const errors = target?.errors ?? [];
  const allErrMeta = target?.errMeta ?? [];
  // 상단 목록에서 고른 오류 1건만 아래에 보여준다.
  // 1건이면 자동 선택되고, 여러 건이면 첫 건이 기본 선택이다.
  // 선택한 오류가 수정으로 사라지면 남은 첫 오류로 넘어간다.
  const [selection, setSelection] = useState<{ key: string; message: string } | null>(null);
  const selectionKey = dut ? `${dut.id}\0${target?.focusMeasCode ?? ''}` : '';
  const selectedMessage =
    selection?.key === selectionKey && errors.includes(selection.message)
      ? selection.message
      : (errors[0] ?? null);
  const errMeta = selectedMessage
    ? allErrMeta.filter((meta) => meta.message === selectedMessage)
    : [];
  const handleClose = () => {
    setSelection(null);
    onClose();
  };
  // 모달을 열 때마다 스크롤은 맨 위에서 시작한다 (닫을 때 위치를 기억하지 않음)
  // 실제 스크롤러는 본문을 감싼 LayoutContent 하나뿐이다.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    const reset = () => {
      const body = bodyRef.current;
      if (!body) return;
      body.scrollTop = 0;
      const scroller = body.closest('.astryx-layout-content');
      if (scroller) scroller.scrollTop = 0;
      const dialog = body.closest('dialog');
      if (dialog) dialog.scrollTop = 0;
    };
    reset();
    const raf = requestAnimationFrame(reset);
    return () => cancelAnimationFrame(raf);
    // selectionKey가 바뀔 때(열기/대상 변경)만 초기화 — 오류 수정 중에는 위치 유지
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey]);
  const typeDef = dut ? findTypeDef(state, dut.type) : null;
  const { slots, requiredCount } = dut
    ? getPinSlots(state, dut.type)
    : { slots: [], requiredCount: 0 };

  const selectedNames = dut ? splitList(dut.items) : [];
  const typeItems = dut ? getItemsOfType(state, dut.type) : [];
  let categories = typeItems.filter((item) =>
    selectedNames.includes(item.item.trim())
  );
  if (target?.focusMeasCode) {
    const focus = target.focusMeasCode;
    const focused = categories.filter((item) => {
      const name = item.item.trim();
      return focus === name || focus.startsWith(`${name}_`);
    });
    if (focused.length > 0) categories = focused;
  }
  // 선택한 오류와 연결된 Category만 아래 사슬에 보여준다.
  const selectedCategoryNames = Array.from(
    new Set(
      errMeta
        .map((meta) => meta.category?.trim())
        .filter((category): category is string => !!category)
    )
  );
  const matchesCategory = (metaCategory: string, category: string): boolean =>
    sameName(metaCategory, category) ||
    metaCategory.trim().toLowerCase().startsWith(`${category.trim().toLowerCase()}_`);
  if (selectedCategoryNames.length > 0) {
    categories = categories.filter((item) =>
      selectedCategoryNames.some((name) => matchesCategory(name, item.item))
    );
  }
  const showCategoryChain =
    selectedCategoryNames.length > 0 ||
    errMeta.some((meta) => meta.scope === 'category' || meta.scope === 'algorithm');
  // module/Test Plan 이름 같은 입력 오류는 Type 사슬과 무관하므로 Test Plan 입력값만 보여준다.
  const showTypeCard =
    errMeta.length === 0 ||
    errMeta.some(
      (meta) =>
        meta.scope !== 'dut' ||
        !['module', 'dut'].includes(meta.field?.trim().toLowerCase() ?? '')
    );

  const metaFor = (
    scope: PlanErrorScope,
    category?: string
  ): PlanErrorMeta[] =>
    errMeta.filter(
      (meta) =>
        meta.scope === scope &&
        (!category || !meta.category || matchesCategory(meta.category, category))
    );
  const fieldSet = (metas: PlanErrorMeta[]): Set<string> =>
    new Set(
      metas
        .map((meta) => meta.field?.trim().toLowerCase())
        .filter((field): field is string => !!field)
    );
  const hasField = (metas: PlanErrorMeta[], field: string): boolean =>
    fieldSet(metas).has(field.trim().toLowerCase());

  const dutMeta = metaFor('dut');
  const typeMeta = metaFor('type');
  const dutProblemFields = fieldSet(dutMeta);
  const typeProblemFields = fieldSet(typeMeta);
  // 형변환/계산 실패 오류는 식이 참조한 스펙까지 연결해 강조한다.
  // 엔진 메타(specFields)가 있으면 그걸 쓰고, 없으면 오류 문장의 식에서 뽑는다.
  // 강조·연결 표시만 하고, 스펙 값 수정 UI는 여기서 열지 않는다(scope 규칙 유지).
  const linkedSpecFields = Array.from(
    new Set(
      errMeta.flatMap((meta) => {
        if (meta.specFields && meta.specFields.length > 0) return meta.specFields;
        if (!meta.message.includes('계산 실패')) return [];
        const expr = meta.message.match(/식='([^']*)'/)?.[1] ?? '';
        return (expr.match(/(?<![\w.])[A-Za-z_]\w*/g) ?? []).filter(
          (token) => token.toLowerCase() !== 'sign'
        );
      })
    )
  );
  const linkedSpecLower = new Set(
    linkedSpecFields.map((field) => field.trim().toLowerCase())
  );
  const specProblemFields = new Set([...dutProblemFields, ...linkedSpecLower]);
  const pinProblemFields = new Set([
    ...dutProblemFields,
    ...typeProblemFields,
  ]);
  // scope=dut 오류 중 모달에서 바로 고칠 수 있는 입력 필드
  const dutFieldNames = Array.from(
    new Set(
      dutMeta
        .map((meta) => meta.field?.trim())
        .filter((field): field is string => !!field)
    )
  );
  const slotLower = new Set(slots.map((slot) => slot.toLowerCase()));
  const pinFixFields = dutFieldNames.filter((field) =>
    slotLower.has(field.toLowerCase())
  );
  const specFixFields = dutFieldNames.filter(
    (field) =>
      !['module', 'dut', 'polarity'].includes(field.toLowerCase()) &&
      !slotLower.has(field.toLowerCase())
  );
  const specValueOf = (field: string): string => {
    if (!dut) return '';
    const entry = Object.entries(dut.specValues).find(
      ([key]) => key.trim().toLowerCase() === field.trim().toLowerCase()
    );
    return entry?.[1] ?? '';
  };
  const saveSpec = (field: string, value: string) => {
    if (!dut || !onPatchDut) return;
    const existingKey = Object.keys(dut.specValues).find(
      (key) => key.trim().toLowerCase() === field.trim().toLowerCase()
    );
    onPatchDut(dut.id, {
      specValues: { ...dut.specValues, [existingKey ?? field]: value },
    });
  };
  const savePin = (slot: string, value: string) => {
    if (!dut || !onPatchDut) return;
    const idx = slots.findIndex(
      (name) => name.toLowerCase() === slot.toLowerCase()
    );
    if (idx < 0) return;
    const pins = [...dut.pins];
    while (pins.length <= idx) pins.push('');
    pins[idx] = value;
    onPatchDut(dut.id, { pins });
  };

  const algorithmOf = (item: TpItem): TpAlg | null =>
    state.algs.find((alg) => alg.algorithm.trim() === item.algorithm.trim()) ??
    null;

  return (
    <Dialog
      isOpen={!!target}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      width={960}
      purpose="info"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader
            title={
              dut
                ? `오류 상세 — ${dut.module || '(module 없음)'} · ${dut.dut || '(Test Plan 없음)'}`
                : '오류 상세'
            }
            subtitle={
              dut
                ? `${dut.type || '(type 없음)'} / ${dut.subtype || 'DEFAULT'} · 빨간색으로 표시된 곳이 문제 지점입니다`
                : undefined
            }
            onOpenChange={(open) => {
              if (!open) handleClose();
            }}
          />
        }
        content={
          <LayoutContent>
            <div className="tp-error-dialog-body" ref={bodyRef}>
              <VStack gap={3}>
                <section aria-label="오류 목록">
                  <HStack gap={1.5} vAlign="center">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <Text type="body" weight="semibold">
                      오류 {errors.length}건
                    </Text>
                  </HStack>
                  <div className="tp-error-message-list" role="listbox" aria-label="오류 선택">
                    {errors.length === 0 ? (
                      <div className="tp-error-message">오류가 해결됐어요</div>
                    ) : (
                      errors.map((message, idx) => {
                        const metas = allErrMeta.filter(
                          (meta) => meta.message === message
                        );
                        const scopes = Array.from(
                          new Set(metas.map((meta) => SCOPE_LABEL[meta.scope]))
                        );
                        const isSelected = message === selectedMessage;
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            className={`tp-error-message tp-error-message-button${
                              isSelected ? ' is-selected' : ''
                            }`}
                            key={`${message}-${idx}`}
                            onClick={() =>
                              setSelection({ key: selectionKey, message })
                            }
                          >
                            <AlertTriangle size={14} aria-hidden="true" />
                            <span className="tp-error-message-text">
                              {displayErrorMessage(message)}
                            </span>
                            {scopes.map((scope) => (
                              <Badge key={scope} variant="red" label={scope} />
                            ))}
                          </button>
                        );
                      })
                    )}
                  </div>
                </section>

                {dut && errors.length > 0 && (
                  <>
                    <section
                      className={`tp-error-dut-strip${
                        dutMeta.length > 0 ? ' is-problem' : ''
                      }`}
                      aria-label="Test Plan 입력값"
                    >
                      <div className="tp-error-chain-head">
                        <Badge
                          variant={dutMeta.length > 0 ? 'red' : 'neutral'}
                          label="Test Plan"
                        />
                        <span className="tp-error-chain-title">
                          {dut.dut || '(Test Plan 없음)'}
                        </span>
                        {dutMeta.length > 0 && <ProblemMark />}
                      </div>
                      <div className="tp-error-dut-grid">
                        <FieldRow
                          label="module"
                          value={
                            hasField(dutMeta, 'module') && onPatchDut ? (
                              <InlineFixEditor
                                key={`module-${dut.module}`}
                                label="module"
                                initialValue={dut.module}
                                onSave={(value) =>
                                  onPatchDut(dut.id, { module: value })
                                }
                              />
                            ) : (
                              dut.module
                            )
                          }
                          isProblem={hasField(dutMeta, 'module')}
                        />
                        <FieldRow
                          label="Test Plan"
                          value={
                            hasField(dutMeta, 'dut') && onPatchDut ? (
                              <InlineFixEditor
                                key={`dut-${dut.dut}`}
                                label="Test Plan"
                                initialValue={dut.dut}
                                onSave={(value) =>
                                  onPatchDut(dut.id, { dut: value })
                                }
                              />
                            ) : (
                              dut.dut
                            )
                          }
                          isProblem={hasField(dutMeta, 'dut')}
                        />
                        <FieldRow label="group" value={dut.group} />
                        <FieldRow label="subtype" value={dut.subtype} />
                      </div>
                    </section>

                    {showTypeCard && (
                    <div className="tp-error-chain" aria-label="Type Category Algorithm 연결">
                      <ChainCard
                        scope="type"
                        title={dut.type || '(type 없음)'}
                        subtitle={
                          typeDef
                            ? '기준정보 정의와 Test Plan 입력값'
                            : '기준정보(Type)에 등록되지 않음'
                        }
                        isProblem={typeMeta.length > 0}
                        action={
                          typeMeta.length > 0 ? (
                            <GoMasterButton
                              onClick={
                                onGoMaster
                                  ? () => onGoMaster('type', dut.type)
                                  : undefined
                              }
                            />
                          ) : undefined
                        }
                      >
                        {typeDef ? (
                          <>
                            <FieldRow
                              label="pin_order"
                              value={
                                <ChipList
                                  values={splitList(typeDef.pin_order)}
                                  problemValues={pinProblemFields}
                                />
                              }
                              isProblem={splitList(typeDef.pin_order).some((pin) =>
                                pinProblemFields.has(pin.toLowerCase())
                              )}
                            />
                            <FieldRow
                              label="optional_pins"
                              value={
                                <ChipList
                                  values={splitList(typeDef.optional_pins)}
                                  problemValues={pinProblemFields}
                                />
                              }
                              isProblem={splitList(typeDef.optional_pins).some(
                                (pin) => pinProblemFields.has(pin.toLowerCase())
                              )}
                            />
                            <FieldRow
                              label="Test Plan 핀 배정"
                              value={
                                slots.length === 0 ? (
                                  '없음'
                                ) : (
                                  <ChipList
                                    values={slots.map(
                                      (slot, idx) =>
                                        `${slot}${idx < requiredCount ? ' *' : ''} = ${
                                          dut.pins[idx]?.trim() || '(미입력)'
                                        }`
                                    )}
                                    problemValues={
                                      new Set(
                                        slots
                                          .filter((slot) =>
                                            pinProblemFields.has(slot.toLowerCase())
                                          )
                                          .map(
                                            (slot) =>
                                              `${slot}${
                                                slots.indexOf(slot) < requiredCount
                                                  ? ' *'
                                                  : ''
                                              } = ${
                                                dut.pins[slots.indexOf(slot)]?.trim() ||
                                                '(미입력)'
                                              }`.toLowerCase()
                                          )
                                      )
                                    }
                                  />
                                )
                              }
                              isProblem={slots.some((slot) =>
                                pinProblemFields.has(slot.toLowerCase())
                              )}
                            />
                            {onPatchDut &&
                              pinFixFields.map((slot) => {
                                const idx = slots.findIndex(
                                  (name) =>
                                    name.toLowerCase() === slot.toLowerCase()
                                );
                                const current = dut.pins[idx] ?? '';
                                return (
                                  <FieldRow
                                    key={`pin-fix-${slot}`}
                                    label={`${slot} 수정`}
                                    value={
                                      <InlineFixEditor
                                        key={`${slot}-${current}`}
                                        label={`${slot} 핀 번호`}
                                        initialValue={current}
                                        placeholder="핀 번호 입력 (예: 12, 복수는 12_13)"
                                        onSave={(value) => savePin(slot, value)}
                                      />
                                    }
                                    isProblem
                                  />
                                );
                              })}
                            <FieldRow
                              label="categories"
                              value={
                                <ChipList
                                  values={splitList(typeDef.categories)}
                                  problemValues={
                                    new Set(
                                      errMeta
                                        .map((meta) => meta.category?.toLowerCase())
                                        .filter(
                                          (category): category is string => !!category
                                        )
                                    )
                                  }
                                />
                              }
                            />
                            <FieldRow
                              label="polarity"
                              value={
                                hasField(dutMeta, 'polarity') && onPatchDut ? (
                                  <span className="tp-error-fix-stack">
                                    <span>
                                      {`허용 ${typeDef.polarity || '-'} · 입력 ${
                                        dut.specValues.polarity || '(미입력)'
                                      }`}
                                    </span>
                                    <InlineFixEditor
                                      key={`polarity-${dut.specValues.polarity ?? ''}`}
                                      label="polarity"
                                      initialValue={dut.specValues.polarity ?? ''}
                                      placeholder="polarity 입력"
                                      onSave={(value) => saveSpec('polarity', value)}
                                    />
                                  </span>
                                ) : (
                                  `${typeDef.polarity || '-'} · 입력 ${
                                    dut.specValues.polarity || '(미입력)'
                                  }`
                                )
                              }
                              isProblem={
                                hasField(dutMeta, 'polarity') ||
                                hasField(typeMeta, 'polarity')
                              }
                            />
                            <FieldRow
                              label="specs"
                              value={
                                <ChipList
                                  values={[
                                    ...splitList(typeDef.specs),
                                    // 식이 참조했지만 Type specs에 선언이 없는 스펙도
                                    // 사슬이 끊기지 않게 '(선언 없음)'으로 강조해 보여준다
                                    ...linkedSpecFields
                                      .filter(
                                        (field) =>
                                          !splitList(typeDef.specs).some(
                                            (spec) =>
                                              spec.trim().toLowerCase() ===
                                              field.trim().toLowerCase()
                                          )
                                      )
                                      .map((field) => `${field} (선언 없음)`),
                                  ]}
                                  problemValues={
                                    new Set([
                                      ...specProblemFields,
                                      ...linkedSpecFields.map((field) =>
                                        `${field} (선언 없음)`.toLowerCase()
                                      ),
                                    ])
                                  }
                                />
                              }
                              isProblem={
                                splitList(typeDef.specs).some((spec) =>
                                  specProblemFields.has(spec.toLowerCase())
                                ) || linkedSpecFields.length > 0
                              }
                            />
                            <FieldRow
                              label="Test Plan spec 값"
                              value={
                                <KvList
                                  entries={[
                                    ...Object.entries(dut.specValues),
                                    // 값이 없어도 연결된 스펙은 '(미입력)'으로 강조해 보여준다
                                    // (표시만 — 수정 입력칸은 열지 않는다)
                                    ...Array.from(
                                      new Set([...specFixFields, ...linkedSpecFields])
                                    )
                                      .filter(
                                        (field) =>
                                          !Object.keys(dut.specValues).some(
                                            (key) =>
                                              key.trim().toLowerCase() ===
                                              field.trim().toLowerCase()
                                          )
                                      )
                                      .map(
                                        (field) =>
                                          [field, '(미입력)'] as [string, string]
                                      ),
                                  ]}
                                  problemKeys={specProblemFields}
                                />
                              }
                              isProblem={
                                specFixFields.length > 0 ||
                                linkedSpecFields.length > 0
                              }
                            />
                            {onPatchDut &&
                              specFixFields.map((field) => (
                                <FieldRow
                                  key={`spec-fix-${field}`}
                                  label={`${field} 수정`}
                                  value={
                                    <InlineFixEditor
                                      key={`${field}-${specValueOf(field)}`}
                                      label={field}
                                      initialValue={specValueOf(field)}
                                      placeholder={`${field} 값 입력`}
                                      onSave={(value) => saveSpec(field, value)}
                                    />
                                  }
                                  isProblem
                                />
                              ))}
                          </>
                        ) : (
                          <FieldRow
                            label="type"
                            value={dut.type || '(미지정)'}
                            isProblem
                          />
                        )}
                      </ChainCard>

                      {showCategoryChain && (categories.length === 0 ? (
                        <>
                          <div className="tp-error-chain-arrow" aria-hidden="true">
                            <ArrowRight size={18} />
                          </div>
                          <ChainCard
                            scope="category"
                            title="(선택된 Category 없음)"
                            subtitle="Test Plan에 선택된 측정 항목이 없습니다"
                            isProblem={errMeta.some(
                              (meta) => meta.scope === 'category'
                            )}
                            action={
                              errMeta.some((meta) => meta.scope === 'category') ? (
                                <GoMasterButton
                                  onClick={
                                    onGoMaster
                                      ? () => onGoMaster('category', '')
                                      : undefined
                                  }
                                />
                              ) : undefined
                            }
                          >
                            <FieldRow label="items" value={dut.items} />
                          </ChainCard>
                        </>
                      ) : (
                        categories.map((item) => {
                          const categoryName = item.item.trim();
                          const categoryMeta = metaFor('category', categoryName);
                          const algorithmMeta = metaFor('algorithm', categoryName);
                          const categoryFields = fieldSet(categoryMeta);
                          const algorithmFields = fieldSet(algorithmMeta);
                          const alg = algorithmOf(item);
                          return (
                            <div className="tp-error-category-chain" key={item.id}>
                              <div className="tp-error-chain-arrow" aria-hidden="true">
                                <ArrowRight size={18} />
                              </div>
                              <ChainCard
                                scope="category"
                                title={categoryName}
                                subtitle="기준정보 정의"
                                isProblem={categoryMeta.length > 0}
                                action={
                                  categoryMeta.length > 0 ? (
                                    <GoMasterButton
                                      onClick={
                                        onGoMaster
                                          ? () =>
                                              onGoMaster('category', categoryName)
                                          : undefined
                                      }
                                    />
                                  ) : undefined
                                }
                              >
                                <FieldRow
                                  label="use_pins"
                                  value={
                                    <ChipList
                                      values={splitList(item.use_pins)}
                                      problemValues={categoryFields}
                                    />
                                  }
                                  isProblem={splitList(item.use_pins).some((pin) =>
                                    categoryFields.has(pin.toLowerCase())
                                  )}
                                />
                                <FieldRow
                                  label="required_specs"
                                  value={
                                    <ChipList
                                      values={splitList(item.required_specs)}
                                      problemValues={specProblemFields}
                                    />
                                  }
                                  isProblem={splitList(item.required_specs).some(
                                    (spec) => specProblemFields.has(spec.toLowerCase())
                                  )}
                                />
                                <FieldRow
                                  label="optional_specs"
                                  value={
                                    <ChipList
                                      values={splitList(item.optional_specs)}
                                      problemValues={specProblemFields}
                                    />
                                  }
                                  isProblem={splitList(item.optional_specs).some(
                                    (spec) => specProblemFields.has(spec.toLowerCase())
                                  )}
                                />
                                <FieldRow
                                  label="algorithm"
                                  value={item.algorithm}
                                  isProblem={hasField(algorithmMeta, 'algorithm')}
                                />
                                <FieldRow
                                  label="params"
                                  value={
                                    <KvList
                                      entries={kvLines(item.params)}
                                      problemKeys={
                                        new Set([
                                          ...algorithmFields,
                                          ...linkedSpecLower,
                                        ])
                                      }
                                      problemValues={linkedSpecLower}
                                    />
                                  }
                                  isProblem={kvLines(item.params).some(
                                    ([key, value]) =>
                                      algorithmFields.has(key.toLowerCase()) ||
                                      linkedSpecLower.has(key.toLowerCase()) ||
                                      (value.match(/(?<![\w.])[A-Za-z_]\w*/g) ?? []).some(
                                        (token) =>
                                          linkedSpecLower.has(token.toLowerCase())
                                      )
                                  )}
                                />
                                <FieldRow
                                  label="pin_map"
                                  value={
                                    <KvList
                                      entries={kvLines(item.pin_map)}
                                      problemValues={categoryFields}
                                    />
                                  }
                                  isProblem={kvLines(item.pin_map).some(
                                    ([, value]) =>
                                      categoryFields.has(value.toLowerCase())
                                  )}
                                />
                                <FieldRow
                                  label="output_map"
                                  value={<KvList entries={kvLines(item.output_map)} />}
                                  isProblem={hasField(categoryMeta, 'output_map')}
                                />
                              </ChainCard>

                              <div className="tp-error-chain-arrow" aria-hidden="true">
                                <ArrowRight size={18} />
                              </div>
                              <ChainCard
                                scope="algorithm"
                                title={item.algorithm || '(미지정)'}
                                subtitle={
                                  alg
                                    ? '기준정보 정의'
                                    : '기준정보(Algorithm)에 등록되지 않음'
                                }
                                isProblem={algorithmMeta.length > 0}
                                action={
                                  algorithmMeta.length > 0 ? (
                                    <GoMasterButton
                                      onClick={
                                        onGoMaster
                                          ? () =>
                                              onGoMaster('algorithm', item.algorithm)
                                          : undefined
                                      }
                                    />
                                  ) : undefined
                                }
                              >
                                {alg ? (
                                  <>
                                    <FieldRow
                                      label="pins"
                                      value={<ChipList values={splitList(alg.pins)} />}
                                    />
                                    <FieldRow
                                      label="params"
                                      value={
                                        <KvList
                                          entries={String(alg.params ?? '')
                                            .split(/\r?\n/)
                                            .map((line) => line.trim())
                                            .filter(
                                              (line) =>
                                                line && !line.startsWith('[')
                                            )
                                            .map((line) => {
                                              const idx = line.indexOf(':');
                                              return idx > 0
                                                ? [
                                                    line.slice(0, idx).trim(),
                                                    line.slice(idx + 1).trim(),
                                                  ]
                                                : [line, ''];
                                            })}
                                          problemKeys={
                                            new Set([
                                              ...algorithmFields,
                                              ...linkedSpecLower,
                                            ])
                                          }
                                        />
                                      }
                                      isProblem={Array.from(
                                        new Set([
                                          ...algorithmFields,
                                          ...linkedSpecLower,
                                        ])
                                      ).some((field) =>
                                        String(alg.params ?? '')
                                          .toLowerCase()
                                          .includes(field)
                                      )}
                                    />
                                    <FieldRow
                                      label="outputs"
                                      value={
                                        <ChipList values={splitList(alg.outputs)} />
                                      }
                                    />
                                  </>
                                ) : (
                                  <FieldRow
                                    label="algorithm"
                                    value={item.algorithm || '(미지정)'}
                                    isProblem
                                  />
                                )}
                              </ChainCard>
                            </div>
                          );
                        })
                      ))}
                    </div>
                    )}
                  </>
                )}
              </VStack>
            </div>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end">
              <Button size="sm" variant="primary" label="닫기" onClick={handleClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
