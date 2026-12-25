import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Check, RotateCcw, Search } from 'lucide-react';
import {
  buildParamsForProgramAndModules,
  DC_MODULE_CATALOG,
  DC_PROBECARD_CATALOG,
  DC_PROGRAM_CATALOG,
  DC_SITE_CATALOG,
} from '../mockCatalog';
import type {
  DcActiveCellModal,
  DcModuleCatalogItem,
  DcParamSetting,
  DcProbeCardItem,
  DcProgramItem,
  DcRequestRow,
  DcSiteCoordItem,
} from '../types';

export interface DcCellPickerDialogProps {
  modal: DcActiveCellModal | null;
  row: DcRequestRow | null;
  onClose: () => void;
  onApplyWafer: (rowId: string, slots: number[]) => void;
  onApplySite: (rowId: string, siteIds: string[]) => void;
  onApplyProbeCard: (rowId: string, cardId: string) => void;
  onApplyProgram: (rowId: string, programId: string) => void;
  onApplyModules: (rowId: string, moduleIds: string[]) => void;
  onApplyParams: (rowId: string, params: DcParamSetting[]) => void;
}

type SiteTableRow = DcSiteCoordItem & Record<string, unknown>;
type ProbeCardTableRow = DcProbeCardItem & Record<string, unknown>;
type ProgramTableRow = DcProgramItem & Record<string, unknown>;
type ModuleTableRow = DcModuleCatalogItem & Record<string, unknown>;
type ParamTableRow = DcParamSetting & Record<string, unknown>;

function parseWaferRangeExpression(expr: string, available: Set<number>): number[] {
  const result = new Set<number>();
  const tokens = expr
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const tok of tokens) {
    const cleaned = tok.replace(/^W/i, '');
    if (cleaned.includes('-') || cleaned.includes('~')) {
      const parts = cleaned.split(/[-~]/).map((n) => Number(n));
      if (
        parts.length === 2 &&
        Number.isInteger(parts[0]) &&
        Number.isInteger(parts[1])
      ) {
        const start = Math.min(parts[0], parts[1]);
        const end = Math.max(parts[0], parts[1]);
        for (let s = start; s <= end; s++) {
          if (available.has(s)) result.add(s);
        }
      }
    } else {
      const num = Number(cleaned);
      if (Number.isInteger(num) && available.has(num)) {
        result.add(num);
      }
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

export function DcCellPickerDialog({
  modal,
  row,
  onClose,
  onApplyWafer,
  onApplySite,
  onApplyProbeCard,
  onApplyProgram,
  onApplyModules,
  onApplyParams,
}: DcCellPickerDialogProps) {
  const [query, setQuery] = useState('');
  const [waferExpr, setWaferExpr] = useState('');
  const [draftWafers, setDraftWafers] = useState<number[]>([]);
  const [draftSites, setDraftSites] = useState<string[]>([]);
  const [draftCardId, setDraftCardId] = useState<string>('');
  const [draftProgramId, setDraftProgramId] = useState<string>('');
  const [draftModules, setDraftModules] = useState<string[]>([]);
  const [draftParams, setDraftParams] = useState<DcParamSetting[]>([]);

  useEffect(() => {
    if (!modal || !row) return;
    setQuery('');
    setWaferExpr('');
    setDraftWafers(row.selectedWafers);
    setDraftSites(row.siteIds);
    setDraftCardId(row.probeCardId);
    setDraftProgramId(row.programId);
    setDraftModules(row.moduleIds);
    setDraftParams(
      row.params.length > 0
        ? row.params.map((p) => ({ ...p }))
        : buildParamsForProgramAndModules(row.programId, row.moduleIds)
    );
  }, [modal, row]);

  const availableSlotSet = useMemo(
    () => new Set(row?.availableSlots ?? []),
    [row]
  );

  const compatibleProbeCards = useMemo(() => {
    if (!row) return [];
    const q = query.trim().toLowerCase();
    return DC_PROBECARD_CATALOG.filter((card) => {
      const matchesProduct = card.compatibleProducts.includes(row.productCode);
      const matchesStep = card.compatibleSteps.includes(row.processStep);
      if (!matchesProduct || !matchesStep) return false;
      if (!q) return true;
      return (
        card.cardId.toLowerCase().includes(q) ||
        card.cardName.toLowerCase().includes(q)
      );
    });
  }, [row, query]);

  const compatiblePrograms = useMemo(() => {
    if (!row) return [];
    const q = query.trim().toLowerCase();
    return DC_PROGRAM_CATALOG.filter((pgm) => {
      const matchesProduct = pgm.compatibleProducts.includes(row.productCode);
      const matchesStep = pgm.compatibleSteps.includes(row.processStep);
      const matchesCard =
        !row.probeCardId || pgm.compatibleProbeCards.includes(row.probeCardId);
      if (!matchesProduct || !matchesStep || !matchesCard) return false;
      if (!q) return true;
      return (
        pgm.programId.toLowerCase().includes(q) ||
        pgm.programName.toLowerCase().includes(q)
      );
    });
  }, [row, query]);

  const compatibleModules = useMemo(() => {
    if (!row) return [];
    const pgm = DC_PROGRAM_CATALOG.find((p) => p.programId === row.programId);
    const card = DC_PROBECARD_CATALOG.find((c) => c.cardId === row.probeCardId);
    const allowedSet = new Set(
      (pgm?.supportedModules ?? []).filter(
        (mId) => !card || card.supportedModules.includes(mId)
      )
    );
    const q = query.trim().toLowerCase();
    return DC_MODULE_CATALOG.filter((mod) => {
      if (!allowedSet.has(mod.moduleId)) return false;
      if (!q) return true;
      return (
        mod.moduleId.toLowerCase().includes(q) ||
        mod.moduleName.toLowerCase().includes(q) ||
        mod.category.toLowerCase().includes(q)
      );
    });
  }, [row, query]);

  const filteredSites = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DC_SITE_CATALOG;
    return DC_SITE_CATALOG.filter(
      (s) =>
        s.siteId.toLowerCase().includes(q) ||
        s.coord.toLowerCase().includes(q) ||
        s.zone.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
    );
  }, [query]);

  const filteredParams = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return draftParams;
    return draftParams.filter(
      (p) =>
        p.itemName.toLowerCase().includes(q) ||
        p.moduleId.toLowerCase().includes(q) ||
        p.forceBias.toLowerCase().includes(q)
    );
  }, [draftParams, query]);

  const siteColumns: TableColumn<SiteTableRow>[] = useMemo(
    () => [
      {
        key: 'checked',
        header: '선택',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => {
          const checked = draftSites.includes(item.siteId);
          return (
            <CheckboxInput
              label={`${item.siteId} 선택`}
              isLabelHidden
              size="sm"
              value={checked}
              onChange={(next) => {
                setDraftSites((prev) =>
                  next
                    ? Array.from(new Set([...prev, item.siteId]))
                    : prev.filter((id) => id !== item.siteId)
                );
              }}
            />
          );
        },
      },
      {
        key: 'siteId',
        header: 'Site 코드',
        width: pixel(90),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.siteId}
          </Text>
        ),
      },
      {
        key: 'coord',
        header: 'Shot 좌표',
        width: pixel(105),
        renderCell: (item) => <Text type="supporting">{item.coord}</Text>,
      },
      {
        key: 'zone',
        header: '영역',
        width: pixel(90),
        renderCell: (item) => (
          <Badge
            variant={
              item.zone === 'Center'
                ? 'blue'
                : item.zone === 'Mid'
                ? 'teal'
                : 'purple'
            }
            label={item.zone}
          />
        ),
      },
      {
        key: 'description',
        header: '위치 설명',
        width: proportional(1, { minWidth: 180 }),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.description}
          </Text>
        ),
      },
    ],
    [draftSites]
  );

  const probeCardColumns: TableColumn<ProbeCardTableRow>[] = useMemo(
    () => [
      {
        key: 'cardId',
        header: '프로브카드 ID',
        width: pixel(124),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.cardId}
          </Text>
        ),
      },
      {
        key: 'cardName',
        header: '카드 명칭',
        width: proportional(1, { minWidth: 200 }),
        renderCell: (item) => <Text type="supporting">{item.cardName}</Text>,
      },
      {
        key: 'pinCount',
        header: '핀 수',
        width: pixel(74),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.pinCount}Pin
          </Text>
        ),
      },
      {
        key: 'modules',
        header: '지원 모듈',
        width: pixel(92),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.supportedModules.length}개
          </Text>
        ),
      },
      {
        key: 'needleHealth',
        header: '바늘 상태',
        width: pixel(132),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.needleHealth}
          </Text>
        ),
      },
      {
        key: 'pick',
        header: '지정',
        width: pixel(92),
        align: 'center',
        renderCell: (item) => {
          const isCurrent = draftCardId === item.cardId;
          return (
            <div className="dc-modal-pick-cell">
              <button
                type="button"
                className={`dc-modal-pick-btn ${isCurrent ? 'is-selected' : ''}`}
                onClick={() => setDraftCardId(item.cardId)}
              >
                {isCurrent && <Check size={12} />}
                <span>{isCurrent ? '선택됨' : '선택'}</span>
              </button>
            </div>
          );
        },
      },
    ],
    [draftCardId]
  );

  const programColumns: TableColumn<ProgramTableRow>[] = useMemo(
    () => [
      {
        key: 'programId',
        header: '프로그램 ID',
        width: pixel(162),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.programId}
          </Text>
        ),
      },
      {
        key: 'programName',
        header: '레시피 명칭',
        width: proportional(1, { minWidth: 220 }),
        renderCell: (item) => (
          <VStack gap={0.5}>
            <Text type="supporting" weight="medium">
              {item.programName}
            </Text>
            <Text type="supporting" color="secondary">
              Rev {item.rev} · 기본 항목 {item.paramTemplates.length}종
            </Text>
          </VStack>
        ),
      },
      {
        key: 'supportedModules',
        header: '지원 모듈',
        width: pixel(94),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.supportedModules.length}개
          </Text>
        ),
      },
      {
        key: 'estMinutesPerWafer',
        header: '예상 시간',
        width: pixel(96),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.estMinutesPerWafer}분/매
          </Text>
        ),
      },
      {
        key: 'pick',
        header: '지정',
        width: pixel(92),
        align: 'center',
        renderCell: (item) => {
          const isCurrent = draftProgramId === item.programId;
          return (
            <div className="dc-modal-pick-cell">
              <button
                type="button"
                className={`dc-modal-pick-btn ${isCurrent ? 'is-selected' : ''}`}
                onClick={() => setDraftProgramId(item.programId)}
              >
                {isCurrent && <Check size={12} />}
                <span>{isCurrent ? '선택됨' : '선택'}</span>
              </button>
            </div>
          );
        },
      },
    ],
    [draftProgramId]
  );

  const moduleColumns: TableColumn<ModuleTableRow>[] = useMemo(
    () => [
      {
        key: 'checked',
        header: '선택',
        width: pixel(52),
        align: 'center',
        renderCell: (item) => {
          const checked = draftModules.includes(item.moduleId);
          return (
            <CheckboxInput
              label={`${item.moduleName} 선택`}
              isLabelHidden
              size="sm"
              value={checked}
              onChange={(next) => {
                setDraftModules((prev) =>
                  next
                    ? Array.from(new Set([...prev, item.moduleId]))
                    : prev.filter((id) => id !== item.moduleId)
                );
              }}
            />
          );
        },
      },
      {
        key: 'moduleId',
        header: '모듈 ID',
        width: pixel(136),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.moduleId}
          </Text>
        ),
      },
      {
        key: 'moduleName',
        header: 'Photo Shot 내 모듈명',
        width: proportional(1, { minWidth: 175 }),
        renderCell: (item) => <Text type="supporting">{item.moduleName}</Text>,
      },
      {
        key: 'category',
        header: '소자 분류',
        width: pixel(104),
        renderCell: (item) => (
          <Badge
            variant={
              item.category === 'Transistor'
                ? 'blue'
                : item.category === 'Interconnect'
                ? 'teal'
                : item.category === 'Reliability'
                ? 'orange'
                : 'purple'
            }
            label={item.category}
          />
        ),
      },
      {
        key: 'padPinGroup',
        header: 'Pad / Pin',
        width: pixel(130),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.padPinGroup}
          </Text>
        ),
      },
      {
        key: 'dutCount',
        header: 'DUT 수',
        width: pixel(68),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.dutCount}개
          </Text>
        ),
      },
    ],
    [draftModules]
  );

  const paramColumns: TableColumn<ParamTableRow>[] = useMemo(
    () => [
      {
        key: 'enabled',
        header: '측정',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => (
          <CheckboxInput
            label={`${item.itemName} 활성화`}
            isLabelHidden
            size="sm"
            value={item.enabled}
            onChange={(checked) => {
              setDraftParams((prev) =>
                prev.map((p) =>
                  p.paramId === item.paramId ? { ...p, enabled: checked } : p
                )
              );
            }}
          />
        ),
      },
      {
        key: 'moduleId',
        header: '모듈',
        width: pixel(135),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.moduleId}
          </Text>
        ),
      },
      {
        key: 'itemName',
        header: 'DC 측정항목',
        width: pixel(155),
        renderCell: (item) => (
          <HStack gap={1} vAlign="center">
            <Text type="supporting" weight="semibold">
              {item.itemName}
            </Text>
            {item.isModified && <Badge variant="orange" label="변경" />}
          </HStack>
        ),
      },
      {
        key: 'forceBias',
        header: '인가 조건 (Force / Sweep Bias)',
        width: proportional(1, { minWidth: 210 }),
        renderCell: (item) => (
          <TextInput
            label={`${item.itemName} 인가 조건`}
            isLabelHidden
            size="sm"
            isDisabled={!item.enabled}
            value={item.forceBias}
            onChange={(val) => {
              setDraftParams((prev) =>
                prev.map((p) =>
                  p.paramId === item.paramId
                    ? { ...p, forceBias: val, isModified: true }
                    : p
                )
              );
            }}
          />
        ),
      },
      {
        key: 'compliance',
        header: 'Compliance',
        width: pixel(120),
        renderCell: (item) => (
          <TextInput
            label={`${item.itemName} Compliance`}
            isLabelHidden
            size="sm"
            isDisabled={!item.enabled}
            value={item.compliance}
            onChange={(val) => {
              setDraftParams((prev) =>
                prev.map((p) =>
                  p.paramId === item.paramId
                    ? { ...p, compliance: val, isModified: true }
                    : p
                )
              );
            }}
          />
        ),
      },
      {
        key: 'unit',
        header: '단위',
        width: pixel(74),
        align: 'center',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.unit}
          </Text>
        ),
      },
    ],
    []
  );

  if (!modal || !row) return null;

  const titleByKind: Record<DcActiveCellModal['kind'], string> = {
    wafer: `대상 Wafer 슬롯 지정 (${row.resolvedLotId})`,
    site: `측정 Site · Shot 좌표 선택 (${row.resolvedLotId})`,
    probeCard: `호환 프로브카드 선택 (${row.productCode} · ${row.processStep})`,
    program: `측정 프로그램 선택 (${row.productCode} · ${row.processStep})`,
    module: `Photo Shot 내 측정 모듈 선택 (${row.programId})`,
    param: `세부 DC 측정항목 · 파라미터 조정 (${row.programId})`,
  };

  const subtitleByKind: Record<DcActiveCellModal['kind'], string> = {
    wafer: `해당 Lot 보유 ${row.availableSlots.length}매 중 측정할 Wafer 슬롯을 선택하세요.`,
    site: '빠른 프리셋 버튼 또는 텍스트 검색으로 측정할 Shot 좌표를 지정하세요.',
    probeCard: '현재 행의 제품·공정 스텝에 물리적으로 호환되는 프로브카드만 표시됩니다.',
    program: '제품·공정 스텝 및 선택한 프로브카드에 호환되는 측정 레시피만 필터링됩니다.',
    module: '앞단에서 지정한 프로브카드와 측정 프로그램이 공통으로 지원하는 모듈만 표시됩니다.',
    param: '선택한 모듈의 기본 DC 항목을 켜고 끄거나 Force Bias·Compliance 조건을 조정합니다.',
  };

  const handleConfirm = () => {
    if (modal.kind === 'wafer') {
      onApplyWafer(row.id, [...draftWafers].sort((a, b) => a - b));
    } else if (modal.kind === 'site') {
      onApplySite(row.id, draftSites);
    } else if (modal.kind === 'probeCard') {
      if (draftCardId) onApplyProbeCard(row.id, draftCardId);
    } else if (modal.kind === 'program') {
      if (draftProgramId) onApplyProgram(row.id, draftProgramId);
    } else if (modal.kind === 'module') {
      onApplyModules(row.id, draftModules);
    } else if (modal.kind === 'param') {
      onApplyParams(row.id, draftParams);
    }
    onClose();
  };

  const isConfirmDisabled =
    (modal.kind === 'probeCard' && !draftCardId) ||
    (modal.kind === 'program' && !draftProgramId);

  return (
    <Dialog
      isOpen={Boolean(modal)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      width={
        modal.kind === 'param'
          ? 920
          : modal.kind === 'probeCard' ||
            modal.kind === 'program' ||
            modal.kind === 'module'
          ? 820
          : 720
      }
      purpose="form"
    >
      <Layout
        defaultHasDividers
        header={
          <DialogHeader
            title={titleByKind[modal.kind]}
            subtitle={subtitleByKind[modal.kind]}
            onOpenChange={(open) => {
              if (!open) onClose();
            }}
          />
        }
        content={
          <LayoutContent padding={3}>
            {modal.kind === 'wafer' && (
              <VStack gap={3}>
                <HStack gap={1.5} vAlign="center">
                  <Button
                    size="sm"
                    variant="secondary"
                    label={`보유 전체 (${row.availableSlots.length}매)`}
                    onClick={() => setDraftWafers([...row.availableSlots])}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="홀수 슬롯"
                    onClick={() =>
                      setDraftWafers(
                        row.availableSlots.filter((s) => s % 2 === 1)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="짝수 슬롯"
                    onClick={() =>
                      setDraftWafers(
                        row.availableSlots.filter((s) => s % 2 === 0)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="대표 5매 (1·7·13·19·25)"
                    onClick={() =>
                      setDraftWafers(
                        [1, 7, 13, 19, 25].filter((s) =>
                          availableSlotSet.has(s)
                        )
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    label="전체 해제"
                    onClick={() => setDraftWafers([])}
                  />
                </HStack>

                <TextInput
                  label="슬롯 구간 빠른 입력 (Enter 적용)"
                  size="sm"
                  placeholder="예: 1-5, 13, 20-25 입력 후 Enter"
                  value={waferExpr}
                  onChange={setWaferExpr}
                  hasClear
                  hasAutoFocus
                  onEnter={() => {
                    const parsed = parseWaferRangeExpression(
                      waferExpr,
                      availableSlotSet
                    );
                    if (parsed.length > 0) {
                      setDraftWafers(parsed);
                    }
                  }}
                />

                <Grid columns={{ minWidth: 110, max: 5, repeat: 'fit' }} gap={2}>
                  {Array.from({ length: 25 }, (_, i) => i + 1).map((slot) => {
                    const isAvailable = availableSlotSet.has(slot);
                    const isChecked = draftWafers.includes(slot);
                    const slotLabel = `W${String(slot).padStart(2, '0')}`;
                    return (
                      <CheckboxInput
                        key={slot}
                        label={
                          isAvailable ? slotLabel : `${slotLabel} (미보유)`
                        }
                        size="sm"
                        isDisabled={!isAvailable}
                        disabledMessage="현재 Lot에 존재하지 않는 빈 슬롯입니다."
                        value={isChecked}
                        onChange={(checked) => {
                          setDraftWafers((prev) =>
                            checked
                              ? [...prev, slot].sort((a, b) => a - b)
                              : prev.filter((s) => s !== slot)
                          );
                        }}
                      />
                    );
                  })}
                </Grid>
              </VStack>
            )}

            {modal.kind === 'site' && (
              <VStack gap={3}>
                <HStack gap={1.5} vAlign="center">
                  <Button
                    size="sm"
                    variant="secondary"
                    label="5-Point 표준"
                    onClick={() =>
                      setDraftSites(
                        DC_SITE_CATALOG.filter((s) =>
                          s.presets.includes('5PT')
                        ).map((s) => s.siteId)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="9-Point 정밀"
                    onClick={() =>
                      setDraftSites(
                        DC_SITE_CATALOG.filter((s) =>
                          s.presets.includes('9PT')
                        ).map((s) => s.siteId)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="13-Point 전영역"
                    onClick={() =>
                      setDraftSites(DC_SITE_CATALOG.map((s) => s.siteId))
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Center + Mid"
                    onClick={() =>
                      setDraftSites(
                        DC_SITE_CATALOG.filter(
                          (s) => s.zone === 'Center' || s.zone === 'Mid'
                        ).map((s) => s.siteId)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    label="초기화"
                    onClick={() => setDraftSites([])}
                  />
                </HStack>

                <TextInput
                  label="Site 코드 또는 좌표 검색"
                  isLabelHidden
                  size="sm"
                  startIcon={Search}
                  placeholder="Site 코드(S01), 좌표(0, 0), 영역(Center/Edge) 검색..."
                  value={query}
                  onChange={setQuery}
                  hasClear
                  hasAutoFocus
                />

                <div className="dc-modal-table-wrap">
                  <ScrollableArea label="Site 좌표 목록" height={300}>
                    <Table
                      idKey="siteId"
                      data={filteredSites.map((s) => ({ ...s }))}
                      columns={siteColumns}
                      density="compact"
                      dividers="rows"
                    />
                  </ScrollableArea>
                </div>
              </VStack>
            )}

            {modal.kind === 'probeCard' && (
              <VStack gap={3}>
                {row.probeCardId &&
                  draftCardId &&
                  draftCardId !== row.probeCardId &&
                  row.moduleIds.length > 0 && (
                    <Banner
                      status="warning"
                      collapsible={false}
                      title="프로브카드 변경 시 하위 모듈·파라미터가 재검증됩니다"
                      description="새 프로브카드가 지원하지 않는 모듈 및 프로그램 선택은 자동으로 해제됩니다."
                    />
                  )}
                <TextInput
                  label="프로브카드 검색"
                  isLabelHidden
                  size="sm"
                  startIcon={Search}
                  placeholder="프로브카드 ID 또는 명칭 검색..."
                  value={query}
                  onChange={setQuery}
                  hasClear
                  hasAutoFocus
                />
                {compatibleProbeCards.length === 0 ? (
                  <EmptyState
                    title="호환되는 프로브카드가 없습니다"
                    description={`${row.productCode} / ${row.processStep} 조건과 일치하는 카드를 찾을 수 없습니다.`}
                  />
                ) : (
                  <div className="dc-modal-table-wrap">
                    <Table
                      idKey="cardId"
                      data={compatibleProbeCards.map((c) => ({ ...c }))}
                      columns={probeCardColumns}
                      density="balanced"
                      dividers="rows"
                    />
                  </div>
                )}
              </VStack>
            )}

            {modal.kind === 'program' && (
              <VStack gap={3}>
                {row.programId &&
                  draftProgramId &&
                  draftProgramId !== row.programId &&
                  row.moduleIds.length > 0 && (
                    <Banner
                      status="warning"
                      collapsible={false}
                      title="프로그램 변경 시 뒤쪽 모듈·세부 파라미터가 초기화됩니다"
                      description="선택한 레시피가 지원하는 모듈 목록이 달라지므로 반영 후 11~12번 셀을 다시 지정해 주세요."
                    />
                  )}
                <TextInput
                  label="측정 프로그램 검색"
                  isLabelHidden
                  size="sm"
                  startIcon={Search}
                  placeholder="프로그램 ID 또는 레시피 명칭 검색..."
                  value={query}
                  onChange={setQuery}
                  hasClear
                  hasAutoFocus
                />
                {compatiblePrograms.length === 0 ? (
                  <EmptyState
                    title="호환되는 측정 프로그램이 없습니다"
                    description="현재 선택된 제품·공정 스텝·프로브카드 조합을 지원하는 프로그램이 없습니다."
                  />
                ) : (
                  <div className="dc-modal-table-wrap">
                    <Table
                      idKey="programId"
                      data={compatiblePrograms.map((p) => ({ ...p }))}
                      columns={programColumns}
                      density="balanced"
                      dividers="rows"
                    />
                  </div>
                )}
              </VStack>
            )}

            {modal.kind === 'module' && (
              <VStack gap={3}>
                <HStack gap={1.5} vAlign="center">
                  <Button
                    size="sm"
                    variant="secondary"
                    label={`지원 모듈 전체 (${compatibleModules.length}개)`}
                    onClick={() =>
                      setDraftModules(compatibleModules.map((m) => m.moduleId))
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Transistor만"
                    onClick={() =>
                      setDraftModules(
                        compatibleModules
                          .filter((m) => m.category === 'Transistor')
                          .map((m) => m.moduleId)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Interconnect만"
                    onClick={() =>
                      setDraftModules(
                        compatibleModules
                          .filter((m) => m.category === 'Interconnect')
                          .map((m) => m.moduleId)
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    label="전체 해제"
                    onClick={() => setDraftModules([])}
                  />
                </HStack>

                <TextInput
                  label="모듈 검색"
                  isLabelHidden
                  size="sm"
                  startIcon={Search}
                  placeholder="모듈 ID, 모듈명, 소자 분류 검색..."
                  value={query}
                  onChange={setQuery}
                  hasClear
                  hasAutoFocus
                />

                <div className="dc-modal-table-wrap">
                  <ScrollableArea label="지원 모듈 목록" height={300}>
                    <Table
                      idKey="moduleId"
                      data={compatibleModules.map((m) => ({ ...m }))}
                      columns={moduleColumns}
                      density="compact"
                      dividers="rows"
                    />
                  </ScrollableArea>
                </div>
              </VStack>
            )}

            {modal.kind === 'param' && (
              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center" gap={2}>
                  <HStack gap={1.5} vAlign="center">
                    <Button
                      size="sm"
                      variant="secondary"
                      label="전체 항목 켜기"
                      onClick={() =>
                        setDraftParams((prev) =>
                          prev.map((p) => ({ ...p, enabled: true }))
                        )
                      }
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<RotateCcw size={13} />}
                      label="표준 기본값 복원"
                      onClick={() =>
                        setDraftParams(
                          buildParamsForProgramAndModules(
                            row.programId,
                            row.moduleIds
                          )
                        )
                      }
                    />
                  </HStack>
                  <StackItem size="fill">
                    <TextInput
                      label="측정항목 검색"
                      isLabelHidden
                      size="sm"
                      startIcon={Search}
                      placeholder="측정항목명(Vth, Idsat, Ioff), 모듈 ID 검색..."
                      value={query}
                      onChange={setQuery}
                      hasClear
                    />
                  </StackItem>
                </HStack>

                <div className="dc-modal-table-wrap">
                  <ScrollableArea label="세부 DC 측정 파라미터 목록" height={320}>
                    <Table
                      idKey="paramId"
                      data={filteredParams.map((p) => ({ ...p }))}
                      columns={paramColumns}
                      density="compact"
                      dividers="rows"
                    />
                  </ScrollableArea>
                </div>
              </VStack>
            )}
          </LayoutContent>
        }
        footer={
          <LayoutFooter padding={3}>
            <HStack hAlign="between" vAlign="center">
              <Text type="supporting" color="secondary">
                {modal.kind === 'wafer' &&
                  `선택된 Wafer: ${draftWafers.length}매`}
                {modal.kind === 'site' &&
                  `선택된 Site: ${draftSites.length}개 Shot`}
                {modal.kind === 'probeCard' &&
                  (draftCardId
                    ? `선택 카드: ${draftCardId}`
                    : '프로브카드를 선택하세요')}
                {modal.kind === 'program' &&
                  (draftProgramId
                    ? `선택 프로그램: ${draftProgramId}`
                    : '측정 프로그램을 선택하세요')}
                {modal.kind === 'module' &&
                  `선택된 모듈: ${draftModules.length}개`}
                {modal.kind === 'param' &&
                  `활성 항목: ${
                    draftParams.filter((p) => p.enabled).length
                  }/${draftParams.length}건 (변경 ${
                    draftParams.filter((p) => p.isModified).length
                  }건)`}
              </Text>
              <HStack gap={2}>
                <Button
                  size="sm"
                  variant="secondary"
                  label="취소"
                  onClick={onClose}
                />
                <Button
                  size="sm"
                  variant="primary"
                  isDisabled={isConfirmDisabled}
                  label="셀에 반영"
                  onClick={handleConfirm}
                />
              </HStack>
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
