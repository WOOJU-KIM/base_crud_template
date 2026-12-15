import { useState, useMemo, useCallback } from 'react';
import {
  Layout,
  LayoutPanel,
  LayoutContent,
} from '@astryxdesign/core/Layout';
import { useResizable, ResizeHandle } from '@astryxdesign/core/Resizable';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { Card } from '@astryxdesign/core/Card';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Selector } from '@astryxdesign/core/Selector';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Stepper, Step } from '@astryxdesign/core/Stepper';
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Divider } from '@astryxdesign/core/Divider';
import { Banner } from '@astryxdesign/core/Banner';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Plus,
  Trash2,
  ArrowRight,
  ArrowLeft,
  Save,
  Crosshair,
  RotateCcw,
  CheckCircle2,
  ArrowUp,
  ArrowDown,
  Target,
  Layers,
} from 'lucide-react';

import {
  SAMPLE_WAFER_COORDS,
  INITIAL_SITES,
  createSampleModules,
  cloneModules,
} from '../sampleData';
import {
  computeFinalModuleRows,
  formatCoordsPipe,
  type DesignMasterRecord,
  type FinalModuleRow,
  type ModuleAngle,
  type ModuleItem,
  type SiteEntry,
} from '../types';
import { WaferCoordMapCanvas } from './WaferCoordMapCanvas';
import { ModuleOffsetCanvas } from './ModuleOffsetCanvas';

export interface DesignNewPageProps {
  onSaveDesignRecord: (record: DesignMasterRecord) => void;
}

type SiteRow = SiteEntry & Record<string, unknown>;
type ModuleRow = ModuleItem & Record<string, unknown>;
type FinalRow = FinalModuleRow & Record<string, unknown>;

export function DesignNewPage({ onSaveDesignRecord }: DesignNewPageProps) {
  const toast = useToast();

  // Resizable panels: Left (coordinate list) & Right (module 3-step panel)
  const leftCoordPanel = useResizable({
    axis: 'horizontal',
    defaultSize: 196,
    minSize: 164,
    maxSize: 280,
  });

  const rightModulePanel = useResizable({
    axis: 'horizontal',
    defaultSize: 740,
    minSize: 560,
    maxSize: 1040,
  });

  // 1) Coordinate selection & focus state
  const [coordSearch, setCoordSearch] = useState('');
  const [selectedCoordIds, setSelectedCoordIds] = useState<Set<string>>(
    () => new Set(['0,0', '1,0', '-1,0'])
  );
  const [focusedCoordId, setFocusedCoordId] = useState<string>('0,0');

  // 2) Site table state (x,y|x,y format)
  const [sites, setSites] = useState<SiteEntry[]>(INITIAL_SITES);
  const [newSiteName, setNewSiteName] = useState('');

  // 3) Per-coordinate module configurations (50 sample modules per coordinate)
  const [coordModulesMap, setCoordModulesMap] = useState<
    Record<string, ModuleItem[]>
  >(() => ({
    '0,0': createSampleModules(),
    '1,0': createSampleModules(),
    '-1,0': createSampleModules(),
  }));

  // Track which coordinates have explicit saved offsets
  const [configuredCoordIds, setConfiguredCoordIds] = useState<Set<string>>(
    () => new Set()
  );
  // Track which (coordId::moduleId) pairs have explicitly saved offsets
  const [savedOffsetKeys, setSavedOffsetKeys] = useState<Set<string>>(
    () => new Set()
  );

  // 4) 3-step wizard state (0: 모듈·Ref·각도, 1: Offset 설정, 2: 최종좌표 확인)
  const [activeStep, setActiveStep] = useState<number>(0);
  const [moduleSearch, setModuleSearch] = useState('');

  // Step 2 offset editor state
  const [editingModuleId, setEditingModuleId] = useState<string>('MOD_01');
  const [draftOffsetX, setDraftOffsetX] = useState<number>(0);
  const [draftOffsetY, setDraftOffsetY] = useState<number>(0);
  const [moveStepX, setMoveStepX] = useState<number>(10);
  const [canvasViewMode, setCanvasViewMode] = useState<'overview' | 'zoomed'>(
    'overview'
  );
  const [step2ListFilter, setStep2ListFilter] = useState<'all' | 'used'>('used');
  const [step2Search, setStep2Search] = useState('');
  const [applyScope, setApplyScope] = useState<'single' | 'all-selected'>(
    'single'
  );

  // Step 3 save metadata
  const [designName, setDesignName] = useState('신규 TEG 디자인 기준정보');

  // Ensure focused coordinate always has 50 modules
  const activeModules: ModuleItem[] = useMemo(() => {
    return coordModulesMap[focusedCoordId] ?? createSampleModules();
  }, [coordModulesMap, focusedCoordId]);

  const updateModulesForCoords = useCallback(
    (targetCoordIds: string[], updater: (prev: ModuleItem[]) => ModuleItem[]) => {
      setCoordModulesMap((prevMap) => {
        const nextMap = { ...prevMap };
        for (const cid of targetCoordIds) {
          const base = nextMap[cid] ?? createSampleModules();
          nextMap[cid] = updater(cloneModules(base));
        }
        return nextMap;
      });
    },
    []
  );

  // Toggle wafer coordinate selection
  const handleToggleCoord = useCallback((coordId: string) => {
    setSelectedCoordIds((prev) => {
      const next = new Set(prev);
      if (next.has(coordId)) {
        next.delete(coordId);
      } else {
        next.add(coordId);
      }
      return next;
    });
  }, []);

  // Focus a coordinate for inspecting/editing its 50 modules
  const handleFocusCoord = useCallback(
    (coordId: string) => {
      setFocusedCoordId(coordId);
      const mods = coordModulesMap[coordId] ?? createSampleModules();
      const targetMod = mods.find((m) => m.id === editingModuleId) ?? mods[0];
      if (targetMod) {
        setDraftOffsetX(targetMod.offsetX);
        setDraftOffsetY(targetMod.offsetY);
      }
    },
    [coordModulesMap, editingModuleId]
  );

  // Filtered wafer coordinates for left vertical list
  const filteredCoords = useMemo(() => {
    const q = coordSearch.trim().toLowerCase();
    if (!q) return SAMPLE_WAFER_COORDS;
    return SAMPLE_WAFER_COORDS.filter(
      (c) =>
        c.id.includes(q) ||
        `(${c.x},${c.y})`.includes(q) ||
        c.zone.toLowerCase().includes(q)
    );
  }, [coordSearch]);

  // Add Site using currently selected coordinates in x,y|x,y format
  const handleAddSite = () => {
    if (selectedCoordIds.size === 0) {
      toast({ body: '좌표 목록 또는 Wafer Map에서 1개 이상의 좌표를 먼저 선택하세요.' });
      return;
    }
    const chosen = SAMPLE_WAFER_COORDS.filter((c) => selectedCoordIds.has(c.id));
    const coordsText = formatCoordsPipe(chosen);
    const nextIndex = sites.length + 1;
    const entry: SiteEntry = {
      id: `site-${Date.now()}`,
      name: newSiteName.trim() || `Site ${nextIndex}`,
      coordsText,
      coordIds: chosen.map((c) => c.id),
      description: `${chosen.length}개 좌표 묶음`,
    };
    setSites((prev) => [...prev, entry]);
    setNewSiteName('');
    toast({ body: `${entry.name} 추가 완료 (${coordsText})` });
  };

  // Load a Site's coordinates into current selection
  const handleLoadSiteCoords = useCallback(
    (site: SiteEntry) => {
      setSelectedCoordIds(new Set(site.coordIds));
      if (site.coordIds.length > 0) {
        handleFocusCoord(site.coordIds[0]);
      }
      toast({ body: `${site.name}의 좌표 ${site.coordIds.length}개를 선택했습니다.` });
    },
    [handleFocusCoord, toast]
  );

  // Overwrite an existing Site with currently selected coordinates
  const handleBindSelectedToSite = useCallback(
    (siteId: string) => {
      if (selectedCoordIds.size === 0) {
        toast({ body: '반영할 선택 좌표가 없습니다.' });
        return;
      }
      const chosen = SAMPLE_WAFER_COORDS.filter((c) => selectedCoordIds.has(c.id));
      const coordsText = formatCoordsPipe(chosen);
      setSites((prev) =>
        prev.map((s) =>
          s.id === siteId
            ? {
                ...s,
                coordsText,
                coordIds: chosen.map((c) => c.id),
              }
            : s
        )
      );
      toast({ body: `선택 좌표(${coordsText})를 Site에 반영했습니다.` });
    },
    [selectedCoordIds, toast]
  );

  const handleDeleteSite = useCallback(
    (siteId: string) => {
      setSites((prev) => prev.filter((s) => s.id !== siteId));
      toast({ body: 'Site가 삭제되었습니다.' });
    },
    [toast]
  );

  // Step 1 handlers: toggle usage, set Ref, change angle (0 | 270)
  const handleToggleModuleUsed = useCallback(
    (moduleId: string, checked: boolean) => {
      updateModulesForCoords([focusedCoordId], (mods) =>
        mods.map((m) =>
          m.id === moduleId
            ? { ...m, isUsed: checked, isRef: checked ? m.isRef : false }
            : m
        )
      );
    },
    [focusedCoordId, updateModulesForCoords]
  );

  const handleSetRefModule = useCallback(
    (moduleId: string) => {
      updateModulesForCoords([focusedCoordId], (mods) =>
        mods.map((m) => ({
          ...m,
          isRef: m.id === moduleId,
          isUsed: m.id === moduleId ? true : m.isUsed,
        }))
      );
    },
    [focusedCoordId, updateModulesForCoords]
  );

  const handleChangeModuleAngle = useCallback(
    (moduleId: string, angle: ModuleAngle) => {
      updateModulesForCoords([focusedCoordId], (mods) =>
        mods.map((m) => (m.id === moduleId ? { ...m, angle } : m))
      );
    },
    [focusedCoordId, updateModulesForCoords]
  );

  // Step 1 -> Step 2 transition validation
  const usedModules = useMemo(
    () => activeModules.filter((m) => m.isUsed),
    [activeModules]
  );
  const refModule = useMemo(
    () => usedModules.find((m) => m.isRef) ?? null,
    [usedModules]
  );

  const handleGoToStep2 = () => {
    if (usedModules.length === 0) {
      toast({ body: '최소 1개 이상의 사용할 모듈을 선택하세요.' });
      return;
    }
    if (!refModule) {
      toast({ body: '기준이 될 Ref 모듈을 1개 지정하세요.' });
      return;
    }
    const firstMod = usedModules[0];
    setEditingModuleId(firstMod.id);
    setDraftOffsetX(firstMod.offsetX);
    setDraftOffsetY(firstMod.offsetY);
    setCanvasViewMode('overview');
    setActiveStep(1);
  };

  // Step 2: Select a module from list or canvas -> zooms directly into it
  const handleSelectEditingModule = useCallback(
    (moduleId: string, autoZoom = true) => {
      setEditingModuleId(moduleId);
      const found = activeModules.find((m) => m.id === moduleId);
      if (found) {
        setDraftOffsetX(found.offsetX);
        setDraftOffsetY(found.offsetY);
      }
      if (autoZoom) {
        setCanvasViewMode('zoomed');
      }
    },
    [activeModules]
  );

  // Step 2: Directional movement by user-specified step x (µm)
  const handleMoveDirection = useCallback(
    (dir: 'up' | 'down' | 'left' | 'right') => {
      const delta = Math.abs(moveStepX || 0);
      if (delta === 0) return;
      const targetMod =
        activeModules.find((m) => m.id === editingModuleId) ?? activeModules[0];
      const isVert = targetMod?.angle === 270;

      if (dir === 'right') {
        setDraftOffsetX((v) => v + delta);
      } else if (dir === 'left') {
        setDraftOffsetX((v) => v - delta);
      } else if (dir === 'up') {
        // 0°: +Y is UP; 270°: +Y is DOWN (so moving UP decreases offsetY)
        setDraftOffsetY((v) => (isVert ? v - delta : v + delta));
      } else if (dir === 'down') {
        // 0°: -Y is DOWN; 270°: +Y is DOWN (so moving DOWN increases offsetY)
        setDraftOffsetY((v) => (isVert ? v + delta : v - delta));
      }
    },
    [activeModules, editingModuleId, moveStepX]
  );

  const step2FilteredModules = useMemo(() => {
    const q = step2Search.trim().toLowerCase();
    return activeModules.filter((m) => {
      if (step2ListFilter === 'used' && !m.isUsed) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        `${m.x},${m.y}`.includes(q)
      );
    });
  }, [activeModules, step2ListFilter, step2Search]);

  const editingModule = useMemo(
    () => activeModules.find((m) => m.id === editingModuleId) ?? activeModules[0],
    [activeModules, editingModuleId]
  );

  // Step 2: Save Offset to 1 or N coordinates (always includes focusedCoordId & marks module as used)
  const commitModuleOffset = useCallback(
    (silent = false) => {
      if (!editingModule) return;
      const targetCoords =
        applyScope === 'all-selected' && selectedCoordIds.size > 0
          ? Array.from(new Set([focusedCoordId, ...selectedCoordIds]))
          : [focusedCoordId];

      updateModulesForCoords(targetCoords, (mods) =>
        mods.map((m) =>
          m.id === editingModule.id
            ? {
                ...m,
                offsetX: draftOffsetX,
                offsetY: draftOffsetY,
                angle: editingModule.angle,
                isUsed: true,
              }
            : m
        )
      );

      setConfiguredCoordIds((prev) => {
        const next = new Set(prev);
        for (const cid of targetCoords) {
          next.add(cid);
        }
        return next;
      });

      setSavedOffsetKeys((prev) => {
        const next = new Set(prev);
        for (const cid of targetCoords) {
          next.add(`${cid}::${editingModule.id}`);
        }
        return next;
      });

      if (!silent) {
        toast({
          body: `${editingModule.name} Offset (${draftOffsetX}, ${draftOffsetY})을(를) ${targetCoords.length}개 좌표에 저장했습니다.`,
        });
      }
    },
    [
      applyScope,
      draftOffsetX,
      draftOffsetY,
      editingModule,
      focusedCoordId,
      selectedCoordIds,
      toast,
      updateModulesForCoords,
    ]
  );

  const handleSaveModuleOffset = () => {
    commitModuleOffset(false);
  };

  const handleGoToStep3 = () => {
    if (
      editingModule &&
      (draftOffsetX !== editingModule.offsetX ||
        draftOffsetY !== editingModule.offsetY)
    ) {
      commitModuleOffset(true);
    }
    setActiveStep(2);
  };

  // Step 3: Final relative coordinates (Ref = 0,0)
  const finalRows: FinalRow[] = useMemo(
    () =>
      computeFinalModuleRows(activeModules).map((r) => ({
        ...r,
      })),
    [activeModules]
  );

  // Save entire Design Master record -> sends to 조회·결재 & 매핑
  const handleFinalSaveDesign = () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const createdAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate()
    )} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const record: DesignMasterRecord = {
      id: `dsn-${Date.now()}`,
      designCode: `DSN-${now.getFullYear()}-${String(
        Math.floor(100 + Math.random() * 899)
      )}`,
      designName: designName.trim() || '신규 디자인 기준정보',
      author: '현재 사용자',
      createdAt,
      status: '결재대기',
      siteCount: sites.length,
      coordCount: selectedCoordIds.size || 1,
      usedModuleCount: finalRows.length,
      refModuleName: refModule?.name ?? finalRows[0]?.name ?? '-',
      sitesSummary:
        sites.map((s) => s.coordsText).join(' / ') || focusedCoordId,
      comment: `좌표 ${selectedCoordIds.size || 1}개, 모듈 ${finalRows.length}개 상대좌표 계산 완료`,
    };
    onSaveDesignRecord(record);
    toast({
      body: `[${record.designCode}] 디자인 기준정보가 저장되어 조회·결재 목록에 등록되었습니다.`,
    });
  };

  // Filtered 50 modules for Step 1 table
  const step1ModuleRows: ModuleRow[] = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    const list = q
      ? activeModules.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            `${m.x},${m.y}`.includes(q)
        )
      : activeModules;
    return list.map((m) => ({ ...m }));
  }, [activeModules, moduleSearch]);

  // Site table columns
  const siteColumns: TableColumn<SiteRow>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Site 명',
        width: pixel(120),
        renderCell: (item) => (
          <Text type="supporting" weight="semibold">
            {item.name}
          </Text>
        ),
      },
      {
        key: 'coordsText',
        header: '좌표 (x,y|x,y)',
        width: proportional(1, { minWidth: 150 }),
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.coordsText}
          </Text>
        ),
      },
      {
        key: 'count',
        header: '수량',
        width: pixel(56),
        align: 'center',
        renderCell: (item) => (
          <Badge variant="neutral" label={`${item.coordIds.length}`} />
        ),
      },
      {
        key: 'actions',
        header: '작업',
        width: pixel(116),
        align: 'end',
        renderCell: (item) => (
          <HStack gap={1} hAlign="end" vAlign="center">
            <IconButton
              size="sm"
              variant="ghost"
              label="Site 좌표 선택 불러오기"
              icon={<Target size={13} />}
              onClick={() => handleLoadSiteCoords(item)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              label="현재 선택 좌표를 Site에 덮어쓰기"
              icon={<Crosshair size={13} />}
              onClick={() => handleBindSelectedToSite(item.id)}
            />
            <IconButton
              size="sm"
              variant="ghost"
              label="Site 삭제"
              icon={<Trash2 size={13} />}
              onClick={() => handleDeleteSite(item.id)}
            />
          </HStack>
        ),
      },
    ],
    [handleBindSelectedToSite, handleDeleteSite, handleLoadSiteCoords]
  );

  // Step 1 Table columns (ONLY name, coords, use checkbox, ref, angle 0/270)
  const step1Columns: TableColumn<ModuleRow>[] = useMemo(
    () => [
      {
        key: 'isUsed',
        header: '사용',
        width: pixel(52),
        align: 'center',
        renderCell: (item) => (
          <CheckboxInput
            label={`${item.name} 사용`}
            isLabelHidden
            size="sm"
            value={item.isUsed}
            onChange={(checked) => handleToggleModuleUsed(item.id, checked)}
          />
        ),
      },
      {
        key: 'name',
        header: '모듈 이름',
        width: proportional(1, { minWidth: 135 }),
        renderCell: (item) => (
          <Text
            type="supporting"
            weight={item.isRef ? 'semibold' : undefined}
            color={item.isUsed ? 'primary' : 'secondary'}
          >
            {item.name}
          </Text>
        ),
      },
      {
        key: 'coords',
        header: '좌표 (X, Y)',
        width: pixel(118),
        align: 'end',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.x}, {item.y}
          </Text>
        ),
      },
      {
        key: 'isRef',
        header: 'Ref',
        width: pixel(74),
        align: 'center',
        renderCell: (item) => (
          <Button
            size="sm"
            variant={item.isRef ? 'primary' : 'secondary'}
            label={item.isRef ? 'REF' : '지정'}
            onClick={() => handleSetRefModule(item.id)}
          />
        ),
      },
      {
        key: 'angle',
        header: '각도',
        width: pixel(112),
        align: 'center',
        renderCell: (item) => (
          <SegmentedControl
            label={`${item.name} 각도`}
            size="sm"
            value={String(item.angle)}
            onChange={(val) =>
              handleChangeModuleAngle(item.id, Number(val) as ModuleAngle)
            }
          >
            <SegmentedControlItem value="0" label="0°" />
            <SegmentedControlItem value="270" label="270°" />
          </SegmentedControl>
        ),
      },
    ],
    [handleChangeModuleAngle, handleSetRefModule, handleToggleModuleUsed]
  );

  // Step 3 Table columns (이름, 좌표, Ref여부, 각도, Offset, 최종좌표)
  const step3Columns: TableColumn<FinalRow>[] = useMemo(
    () => [
      {
        key: 'name',
        header: '모듈 이름',
        width: proportional(1, { minWidth: 120 }),
        renderCell: (item) => (
          <Text type="supporting" weight={item.isRef ? 'semibold' : undefined}>
            {item.name}
          </Text>
        ),
      },
      {
        key: 'origCoord',
        header: '원본 좌표',
        width: pixel(102),
        align: 'end',
        renderCell: (item) => (
          <Text type="supporting" color="secondary">
            {item.x}, {item.y}
          </Text>
        ),
      },
      {
        key: 'isRef',
        header: 'Ref',
        width: pixel(62),
        align: 'center',
        renderCell: (item) =>
          item.isRef ? (
            <Badge variant="orange" label="REF" />
          ) : (
            <Text type="supporting" color="secondary">
              -
            </Text>
          ),
      },
      {
        key: 'angle',
        header: '각도',
        width: pixel(60),
        align: 'center',
        renderCell: (item) => (
          <Badge
            variant={item.angle === 270 ? 'purple' : 'teal'}
            label={`${item.angle}°`}
          />
        ),
      },
      {
        key: 'offset',
        header: 'Offset',
        width: pixel(96),
        align: 'end',
        renderCell: (item) =>
          item.offsetX !== 0 || item.offsetY !== 0 ? (
            <Badge
              variant="green"
              label={`${item.offsetX}, ${item.offsetY}`}
            />
          ) : (
            <Text type="supporting" color="secondary">
              0, 0
            </Text>
          ),
      },
      {
        key: 'finalCoord',
        header: '최종좌표 (상대)',
        width: pixel(116),
        align: 'end',
        renderCell: (item) => (
          <Badge
            variant={item.isRef ? 'green' : 'blue'}
            label={`${item.finalX}, ${item.finalY}`}
          />
        ),
      },
    ],
    []
  );

  // Options for switching focused coordinate in right panel
  const coordSelectorOptions = useMemo(() => {
    const ids = Array.from(
      new Set([focusedCoordId, ...Array.from(selectedCoordIds)])
    );
    return ids.map((id) => ({
      value: id,
      label: `좌표 (${id})${configuredCoordIds.has(id) ? ' · 반영됨' : ''}`,
    }));
  }, [focusedCoordId, selectedCoordIds, configuredCoordIds]);

  const siteRows: SiteRow[] = useMemo(
    () => sites.map((s) => ({ ...s })),
    [sites]
  );

  const isVerticalEditing = editingModule?.angle === 270;

  return (
    <Layout
      defaultHasDividers
      start={
        <>
          {/* 1열: 왼쪽 세로 좌표 목록 */}
          <LayoutPanel
            resizable={leftCoordPanel}
            isScrollable={false}
            padding={3}
            label="Wafer 좌표 목록"
          >
            <VStack gap={2} height="100%" minHeight={0}>
              <HStack hAlign="between" vAlign="center">
                <Heading level={5}>좌표 목록</Heading>
                <Badge
                  variant="blue"
                  label={`${selectedCoordIds.size}/${SAMPLE_WAFER_COORDS.length}`}
                />
              </HStack>

              <TextInput
                label="좌표 검색"
                isLabelHidden
                size="sm"
                placeholder="예: 0,0 또는 Edge"
                value={coordSearch}
                onChange={setCoordSearch}
                hasClear
              />

              <HStack gap={1}>
                <Button
                  size="sm"
                  variant="secondary"
                  label="초기화"
                  onClick={() => setSelectedCoordIds(new Set())}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  label="중앙 5점"
                  onClick={() =>
                    setSelectedCoordIds(
                      new Set(['0,0', '1,0', '-1,0', '0,1', '0,-1'])
                    )
                  }
                />
              </HStack>

              <Divider />

              <StackItem size="fill" isScrollable>
                <ScrollableArea label="Wafer X,Y 좌표 스크롤 목록" axis="block">
                  <VStack gap={1}>
                    {filteredCoords.map((coord) => {
                      const isChecked = selectedCoordIds.has(coord.id);
                      const isFocused = focusedCoordId === coord.id;
                      const isConfigured = configuredCoordIds.has(coord.id);
                      return (
                        <HStack
                          key={coord.id}
                          gap={1.5}
                          vAlign="center"
                          hAlign="between"
                          padding={1}
                        >
                          <CheckboxInput
                            label={`(${coord.x}, ${coord.y})`}
                            size="sm"
                            value={isChecked}
                            onChange={() => {
                              handleToggleCoord(coord.id);
                              handleFocusCoord(coord.id);
                            }}
                          />
                          <HStack gap={1} vAlign="center">
                            {isConfigured && (
                              <Badge variant="green" label="O" />
                            )}
                            <Button
                              size="sm"
                              variant={isFocused ? 'primary' : 'ghost'}
                              label={isFocused ? '편집중' : '선택'}
                              onClick={() => handleFocusCoord(coord.id)}
                            />
                          </HStack>
                        </HStack>
                      );
                    })}
                  </VStack>
                </ScrollableArea>
              </StackItem>
            </VStack>
          </LayoutPanel>
          <ResizeHandle
            resizable={leftCoordPanel}
            direction="horizontal"
            hasDivider
            label="좌표 목록 패널 너비 조절"
          />
        </>
      }
      content={
        /* 2열: 가운데 상단 Wafer Map + 하단 Site 추가 테이블 */
        <LayoutContent padding={3}>
          <VStack gap={3} height="100%" minHeight={0}>
            {/* 상단 Wafer Map */}
            <Card padding={3} variant="default">
              <WaferCoordMapCanvas
                coords={SAMPLE_WAFER_COORDS}
                selectedCoordIds={selectedCoordIds}
                focusedCoordId={focusedCoordId}
                sites={sites}
                configuredCoordIds={configuredCoordIds}
                onToggleCoord={handleToggleCoord}
                onFocusCoord={handleFocusCoord}
              />
            </Card>

            {/* 하단 Site 관리 테이블 (x,y|x,y) */}
            <StackItem size="fill" isScrollable>
              <Card padding={3} variant="default">
                <VStack gap={2} height="100%" minHeight={0}>
                  <HStack hAlign="between" vAlign="center" gap={2}>
                    <HStack gap={1.5} vAlign="center">
                      <Heading level={5}>Site 구성표</Heading>
                      <Badge
                        variant="teal"
                        label={`${sites.length} Sites`}
                      />
                    </HStack>
                    <Text type="supporting" color="secondary">
                      선택 좌표 → x,y|x,y 형식으로 결합
                    </Text>
                  </HStack>

                  <HStack gap={2} vAlign="end">
                    <StackItem size="fill">
                      <TextInput
                        label="신규 Site 이름"
                        isLabelHidden
                        size="sm"
                        placeholder={`Site ${sites.length + 1} 이름 입력 (선택)`}
                        value={newSiteName}
                        onChange={setNewSiteName}
                      />
                    </StackItem>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Plus size={14} />}
                      label="Site 추가"
                      onClick={handleAddSite}
                    />
                  </HStack>

                  <Table
                    idKey="id"
                    data={siteRows}
                    columns={siteColumns}
                    density="compact"
                    dividers="rows"
                  />
                </VStack>
              </Card>
            </StackItem>
          </VStack>
        </LayoutContent>
      }
      end={
        <>
          <ResizeHandle
            resizable={rightModulePanel}
            direction="horizontal"
            hasDivider
            label="모듈 설정 패널 너비 조절"
          />
          {/* 3열: 우측 선택 좌표 내부 모듈 3단계 설정 */}
          <LayoutPanel
            resizable={rightModulePanel}
            isScrollable={false}
            padding={3}
            label="모듈 설정 및 Offset 위자드"
          >
            <VStack gap={3} height="100%" minHeight={0}>
              {/* 상단 헤더 + 기준 좌표 전환 */}
              <HStack hAlign="between" vAlign="center" gap={2}>
                <HStack gap={1.5} vAlign="center">
                  <Layers size={16} />
                  <Heading level={5}>모듈 좌표 · Offset 설정</Heading>
                  <Badge
                    variant="purple"
                    label="50 Modules"
                  />
                </HStack>
                <Selector
                  label="편집 좌표 선택"
                  isLabelHidden
                  size="sm"
                  width={185}
                  options={coordSelectorOptions}
                  value={focusedCoordId}
                  onChange={handleFocusCoord}
                />
              </HStack>

              {/* 3단계 Stepper */}
              <Stepper
                activeStep={activeStep}
                onStepClick={(idx) => {
                  if (idx === 0) setActiveStep(0);
                  if (idx === 1) handleGoToStep2();
                  if (idx === 2) {
                    if (usedModules.length > 0 && refModule) {
                      handleGoToStep3();
                    } else {
                      handleGoToStep2();
                    }
                  }
                }}
              >
                <Step step={0} label="모듈·Ref·각도" />
                <Step step={1} label="Offset 시각화" />
                <Step step={2} label="최종 상대좌표" />
              </Stepper>

              <Divider />

              {/* STEP 1: 모듈 이름 / 좌표 / 사용 / Ref / 각도(0 or 270) */}
              {activeStep === 0 && (
                <VStack gap={2} height="100%" minHeight={0}>
                  <HStack hAlign="between" vAlign="center" gap={2}>
                    <StackItem size="fill">
                      <TextInput
                        label="모듈 검색"
                        isLabelHidden
                        size="sm"
                        placeholder="모듈 이름 또는 좌표 검색 (총 50개)"
                        value={moduleSearch}
                        onChange={setModuleSearch}
                        hasClear
                      />
                    </StackItem>
                    <HStack gap={1.5} vAlign="center">
                      <Badge
                        variant="blue"
                        label={`사용 ${usedModules.length}개`}
                      />
                      <Badge
                        variant={refModule ? 'orange' : 'red'}
                        label={
                          refModule ? `Ref: ${refModule.name}` : 'Ref 미지정'
                        }
                      />
                    </HStack>
                  </HStack>

                  <StackItem size="fill" isScrollable>
                    <ScrollableArea label="Step 1 모듈 선택 테이블" axis="block">
                      <Table
                        idKey="id"
                        data={step1ModuleRows}
                        columns={step1Columns}
                        density="compact"
                        dividers="rows"
                      />
                    </ScrollableArea>
                  </StackItem>

                  <Divider />
                  <HStack hAlign="between" vAlign="center">
                    <Text type="supporting" color="secondary">
                      사용할 모듈, 기준 Ref, 각도(0°/270°)를 선택한 뒤 다음으로 넘어가세요.
                    </Text>
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<ArrowRight size={14} />}
                      label="다음 (Offset 설정)"
                      onClick={handleGoToStep2}
                    />
                  </HStack>
                </VStack>
              )}

              {/* STEP 2: 좌측 모듈 리스트 + 우측 상단 확대 좌표 그림 + 우측 하단 상하좌우 x 이동 컨트롤 */}
              {activeStep === 1 && (
                <VStack gap={2} height="100%" minHeight={0}>
                  <StackItem size="fill" isScrollable>
                    <HStack gap={2} height="100%" minHeight={0} vAlign="stretch">
                      {/* 좌측: 모듈 리스트 */}
                      <VStack gap={1.5} width={212} height="100%" minHeight={0}>
                        <HStack hAlign="between" vAlign="center">
                          <Text type="supporting" weight="semibold">
                            모듈 리스트
                          </Text>
                          <Badge
                            variant="neutral"
                            label={`${step2FilteredModules.length}개`}
                          />
                        </HStack>

                        <SegmentedControl
                          label="모듈 필터"
                          size="sm"
                          value={step2ListFilter}
                          onChange={(v) =>
                            setStep2ListFilter(v as 'all' | 'used')
                          }
                        >
                          <SegmentedControlItem value="all" label="전체 50" />
                          <SegmentedControlItem value="used" label="사용만" />
                        </SegmentedControl>

                        <TextInput
                          label="모듈 검색"
                          isLabelHidden
                          size="sm"
                          placeholder="모듈명 검색"
                          value={step2Search}
                          onChange={setStep2Search}
                          hasClear
                        />

                        <StackItem size="fill" isScrollable>
                          <ScrollableArea label="Step 2 모듈 리스트" axis="block">
                            <VStack gap={1}>
                              {step2FilteredModules.map((mod) => {
                                const isSelected = mod.id === editingModuleId;
                                const isSaved =
                                  savedOffsetKeys.has(
                                    `${focusedCoordId}::${mod.id}`
                                  ) ||
                                  mod.offsetX !== 0 ||
                                  mod.offsetY !== 0;

                                const cardVariant = isSelected
                                  ? 'blue'
                                  : isSaved
                                  ? 'green'
                                  : 'default';

                                return (
                                  <ClickableCard
                                    key={mod.id}
                                    label={`${mod.name} 선택`}
                                    padding={1.5}
                                    variant={cardVariant}
                                    onClick={() =>
                                      handleSelectEditingModule(mod.id, true)
                                    }
                                  >
                                    <VStack gap={0.5}>
                                      <HStack hAlign="between" vAlign="center" gap={1}>
                                        <Text
                                          type="supporting"
                                          weight={
                                            isSelected || isSaved
                                              ? 'semibold'
                                              : undefined
                                          }
                                        >
                                          {mod.name}
                                        </Text>
                                        {mod.isRef && (
                                          <Badge variant="orange" label="REF" />
                                        )}
                                      </HStack>
                                      <HStack hAlign="between" vAlign="center" gap={1}>
                                        <Text type="supporting" color="secondary">
                                          {mod.angle}° · {mod.x},{mod.y}
                                        </Text>
                                        {isSaved && (
                                          <Badge
                                            variant="green"
                                            label={`${mod.offsetX},${mod.offsetY}`}
                                          />
                                        )}
                                      </HStack>
                                    </VStack>
                                  </ClickableCard>
                                );
                              })}
                            </VStack>
                          </ScrollableArea>
                        </StackItem>
                      </VStack>

                      {/* 우측: 상단 확대형 좌표 그림 + 하단 상하좌우 x 이동 컨트롤 */}
                      <StackItem size="fill" isScrollable>
                        <ScrollableArea
                          label="우측 좌표 그림 및 Offset 이동 패널"
                          axis="block"
                        >
                          <VStack gap={2}>
                            {/* 우측 상단: 50개 좌표 그림 -> 리스트 선택 시 자체 확대되어 상세 모듈 & 4개 패드 표시 */}
                            <ModuleOffsetCanvas
                              modules={activeModules}
                              selectedModuleId={editingModuleId}
                              draftOffsetX={draftOffsetX}
                              draftOffsetY={draftOffsetY}
                              viewMode={canvasViewMode}
                              onViewModeChange={setCanvasViewMode}
                              onSelectModule={(id) =>
                                handleSelectEditingModule(id, true)
                              }
                            />

                            {/* 우측 하단: 상하좌우 이동량(x) D-Pad + Offset 직접 입력 + N개 좌표 저장 */}
                            <Card padding={3} variant="muted">
                              <VStack gap={2}>
                                <HStack
                                  gap={3}
                                  vAlign="center"
                                  hAlign="between"
                                  wrap="wrap"
                                >
                                  {/* 좌측 블록: 이동량 x + 상하좌우 방향 패드 */}
                                  <VStack gap={1.5} hAlign="center">
                                    <HStack gap={1.5} vAlign="end">
                                      <NumberInput
                                        label="이동량 x (µm)"
                                        size="sm"
                                        width={116}
                                        min={1}
                                        value={moveStepX}
                                        onChange={(val) =>
                                          setMoveStepX(Math.max(1, val ?? 1))
                                        }
                                        step={5}
                                        hasNumberSteppers
                                      />
                                      <HStack gap={0.5}>
                                        {[1, 5, 10, 50].map((preset) => (
                                          <Button
                                            key={preset}
                                            size="sm"
                                            variant={
                                              moveStepX === preset
                                                ? 'primary'
                                                : 'secondary'
                                            }
                                            label={`${preset}`}
                                            onClick={() => setMoveStepX(preset)}
                                          />
                                        ))}
                                      </HStack>
                                    </HStack>

                                    {/* 3x3 상하좌우 D-Pad */}
                                    <VStack gap={1} hAlign="center">
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        icon={<ArrowUp size={14} />}
                                        label={`상 (${moveStepX})`}
                                        onClick={() =>
                                          handleMoveDirection('up')
                                        }
                                      />
                                      <HStack gap={1} vAlign="center">
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          icon={<ArrowLeft size={14} />}
                                          label={`좌 (${moveStepX})`}
                                          onClick={() =>
                                            handleMoveDirection('left')
                                          }
                                        />
                                        <IconButton
                                          size="sm"
                                          variant="ghost"
                                          label="Offset (0, 0) 초기화"
                                          icon={<RotateCcw size={14} />}
                                          onClick={() => {
                                            setDraftOffsetX(0);
                                            setDraftOffsetY(0);
                                          }}
                                        />
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          icon={<ArrowRight size={14} />}
                                          label={`우 (${moveStepX})`}
                                          onClick={() =>
                                            handleMoveDirection('right')
                                          }
                                        />
                                      </HStack>
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        icon={<ArrowDown size={14} />}
                                        label={`하 (${moveStepX})`}
                                        onClick={() =>
                                          handleMoveDirection('down')
                                        }
                                      />
                                    </VStack>
                                  </VStack>

                                  {/* 우측 블록: 현재 Offset X/Y 수치 확인 및 직접 입력 */}
                                  <StackItem size="fill">
                                    <VStack gap={2}>
                                      <HStack gap={1.5} vAlign="center" wrap="wrap">
                                        <Text type="supporting" weight="semibold">
                                          {editingModule?.name ?? '-'}
                                        </Text>
                                        <Badge
                                          variant={
                                            isVerticalEditing ? 'orange' : 'teal'
                                          }
                                          label={
                                            isVerticalEditing
                                              ? '270° (아래가 +Y)'
                                              : '0° (위가 +Y)'
                                          }
                                        />
                                      </HStack>

                                      <HStack gap={2} vAlign="end">
                                        <StackItem size="fill">
                                          <NumberInput
                                            label="Offset X (µm)"
                                            size="sm"
                                            value={draftOffsetX}
                                            onChange={(val) =>
                                              setDraftOffsetX(val ?? 0)
                                            }
                                            step={moveStepX}
                                            hasNumberSteppers
                                          />
                                        </StackItem>
                                        <StackItem size="fill">
                                          <NumberInput
                                            label={
                                              isVerticalEditing
                                                ? 'Offset Y (↓+)'
                                                : 'Offset Y (↑+)'
                                            }
                                            size="sm"
                                            value={draftOffsetY}
                                            onChange={(val) =>
                                              setDraftOffsetY(val ?? 0)
                                            }
                                            step={moveStepX}
                                            hasNumberSteppers
                                          />
                                        </StackItem>
                                      </HStack>
                                    </VStack>
                                  </StackItem>
                                </HStack>

                                <Divider />

                                {/* N개 좌표 반영 선택 및 저장 */}
                                <HStack
                                  hAlign="between"
                                  vAlign="center"
                                  gap={2}
                                  wrap="wrap"
                                >
                                  <SegmentedControl
                                    label="Offset 반영 범위"
                                    size="sm"
                                    value={applyScope}
                                    onChange={(val) =>
                                      setApplyScope(
                                        val as 'single' | 'all-selected'
                                      )
                                    }
                                  >
                                    <SegmentedControlItem
                                      value="single"
                                      label={`현재 좌표 (${focusedCoordId})`}
                                    />
                                    <SegmentedControlItem
                                      value="all-selected"
                                      label={`선택된 ${
                                        selectedCoordIds.size || 1
                                      }개 좌표 일괄`}
                                    />
                                  </SegmentedControl>

                                  <Button
                                    size="sm"
                                    variant="primary"
                                    icon={<Save size={14} />}
                                    label="Offset 저장"
                                    onClick={handleSaveModuleOffset}
                                  />
                                </HStack>
                              </VStack>
                            </Card>
                          </VStack>
                        </ScrollableArea>
                      </StackItem>
                    </HStack>
                  </StackItem>

                  <Divider />
                  <HStack hAlign="between" vAlign="center">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<ArrowLeft size={14} />}
                      label="이전 (모듈 선택)"
                      onClick={() => setActiveStep(0)}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<ArrowRight size={14} />}
                      label="다음 (최종 상대좌표)"
                      onClick={handleGoToStep3}
                    />
                  </HStack>
                </VStack>
              )}

              {/* STEP 3: 최종좌표 확인 (이름, 좌표, Ref여부, 각도, Offset, 최종좌표[Ref=0,0 상대거리]) */}
              {activeStep === 2 && (
                <VStack gap={2} height="100%" minHeight={0}>
                  <Banner
                    status="info"
                    collapsible={false}
                    title={`Ref 기준 상대좌표 계산 완료 (${refModule?.name ?? '-'} = 0, 0)`}
                    description="각 모듈의 각도(0°: Y↑+, 270°: Y↓+)와 Offset을 반영한 뒤 Ref 모듈로부터의 상대거리(ΔX, ΔY)를 산출했습니다."
                  />

                  <StackItem size="fill" isScrollable>
                    <ScrollableArea label="Step 3 최종 상대좌표 테이블" axis="block">
                      <Table
                        idKey="id"
                        data={finalRows}
                        columns={step3Columns}
                        density="compact"
                        dividers="rows"
                      />
                    </ScrollableArea>
                  </StackItem>

                  <Divider />

                  <HStack gap={2} vAlign="end">
                    <StackItem size="fill">
                      <TextInput
                        label="디자인 기준정보 명칭"
                        size="sm"
                        value={designName}
                        onChange={setDesignName}
                        placeholder="저장할 디자인 명칭을 입력하세요"
                      />
                    </StackItem>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<ArrowLeft size={14} />}
                      label="이전"
                      onClick={() => setActiveStep(1)}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<CheckCircle2 size={14} />}
                      label="기준정보 저장"
                      onClick={handleFinalSaveDesign}
                    />
                  </HStack>
                </VStack>
              )}
            </VStack>
          </LayoutPanel>
        </>
      }
    />
  );
}
