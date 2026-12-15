import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Divider } from '@astryxdesign/core/Divider';
import { useToast } from '@astryxdesign/core/Toast';
import {
  Download,
  FileJson,
  FileSpreadsheet,
  RotateCcw,
  Plus,
  ArrowRight,
  Database,
  Save,
} from 'lucide-react';
import {
  buildBundleJsonPayload,
  buildItemsJsonPayload,
  buildPlanCsv,
  buildTestplan,
  createInitialState,
  triggerFileDownload,
} from './engine';
import type { TpState } from './types';
import { DutSpecTab } from './components/DutSpecTab';
import { MasterCatalogTab } from './components/MasterCatalogTab';
import { FinalPlanTab } from './components/FinalPlanTab';

export type TestplanSection = 'master' | 'dut-spec';
type DutSubPaneId = 'p1' | 'p3';
type DbStatus = 'loading' | 'connected' | 'saving' | 'offline';

export interface TestplanV20PageProps {
  section?: TestplanSection;
  onSelectSection?: (section: TestplanSection) => void;
}

/**
 * [Testplan v20 — 원본 testplan_v20_final.html 양식 그대로, 100% Pure Meta Astryx + 실 DB 연동]
 * - 사이드바 중메뉴로 [기준정보] / [모듈·DUT·스펙 정보]를 분리 제공
 * - Lumos 스타일 SQLite3 (Oracle 호환 스키마) 백엔드(/api/testplan/*)와 실시간 자동 동기화
 */
export function TestplanV20Page({
  section = 'dut-spec',
  onSelectSection,
}: TestplanV20PageProps) {
  const toast = useToast();
  const [state, setState] = useState<TpState>(() => createInitialState());
  const [dutSubPane, setDutSubPane] = useState<DutSubPaneId>('p1');
  const [excelAll, setExcelAll] = useState<boolean>(false);
  const [dbStatus, setDbStatus] = useState<DbStatus>('loading');
  const [lastSavedAt, setLastSavedAt] = useState<string>('');
  const hydratedRef = useRef<boolean>(false);
  const skipNextSyncRef = useRef<boolean>(false);

  // Load initial state from SQLite DB API
  useEffect(() => {
    let active = true;
    fetch('/api/testplan/state')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        if (data?.state) {
          skipNextSyncRef.current = true;
          setState(data.state as TpState);
        }
        hydratedRef.current = true;
        setDbStatus('connected');
      })
      .catch(() => {
        if (!active) return;
        hydratedRef.current = true;
        setDbStatus('offline');
      });
    return () => {
      active = false;
    };
  }, []);

  // Auto-sync edits to SQLite DB (debounced 500ms)
  useEffect(() => {
    if (!hydratedRef.current || dbStatus === 'offline') return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setDbStatus('saving');
      fetch('/api/testplan/state/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((res) => {
          setDbStatus('connected');
          if (res?.saved_at) setLastSavedAt(String(res.saved_at));
        })
        .catch(() => {
          setDbStatus('offline');
        });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [state]);

  const plan = useMemo(() => buildTestplan(state), [state]);

  const masterCount =
    state.types.length + state.items.length + state.algs.length;

  const handleManualDbSave = () => {
    setDbStatus('saving');
    fetch('/api/testplan/state/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((res) => {
        setDbStatus('connected');
        setLastSavedAt(String(res?.saved_at ?? ''));
        toast({
          body: `DB 저장 완료 (DUT ${res?.duts ?? state.duts.length}건 · 플랜 ${
            res?.plan_items ?? plan.rows.length
          }건)`,
        });
      })
      .catch(() => {
        setDbStatus('offline');
        toast({ body: 'DB API 서버에 연결할 수 없습니다 (포트 8090 확인).' });
      });
  };

  const handleExportCsv = () => {
    const csv = '\uFEFF' + buildPlanCsv(plan);
    triggerFileDownload(
      'testplan_v20_final.csv',
      csv,
      'text/csv;charset=utf-8'
    );
    toast({ body: 'testplan_v20_final.csv 저장 완료' });
  };

  const handleExportItemsJson = () => {
    triggerFileDownload(
      'testplan_items.json',
      JSON.stringify(buildItemsJsonPayload(plan), null, 2)
    );
    toast({ body: 'testplan_items.json 저장 완료' });
  };

  const handleExportBundleJson = () => {
    triggerFileDownload(
      'testplan_items_bundle.json',
      JSON.stringify(buildBundleJsonPayload(state, plan), null, 2)
    );
    toast({ body: 'testplan_items_bundle.json 저장 완료' });
  };

  const handleReset = () => {
    fetch('/api/testplan/reset', { method: 'POST' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (data?.state) {
          skipNextSyncRef.current = true;
          setState(data.state as TpState);
        }
        setDbStatus('connected');
        toast({ body: 'SQLite DB와 화면을 초기 시드 데이터로 복원했습니다.' });
      })
      .catch(() => {
        setState(createInitialState());
        toast({ body: '로컬 초기 데이터로 복원했습니다.' });
      });
  };

  return (
    <Layout
      defaultHasDividers
      header={
        <LayoutHeader padding={3}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            <HStack gap={1.5} vAlign="center" wrap="wrap">
              <Heading level={4}>
                {section === 'master'
                  ? 'Testplan · 기준정보'
                  : 'Testplan · 모듈·DUT·스펙 정보'}
              </Heading>
              <Badge
                variant={
                  dbStatus === 'connected'
                    ? 'green'
                    : dbStatus === 'saving'
                    ? 'blue'
                    : dbStatus === 'loading'
                    ? 'neutral'
                    : 'orange'
                }
                icon={<Database size={12} />}
                label={
                  dbStatus === 'connected'
                    ? lastSavedAt
                      ? `DB 저장됨 (${lastSavedAt.slice(11)})`
                      : 'DB 연결됨 (SQLite·Oracle 호환)'
                    : dbStatus === 'saving'
                    ? 'DB 저장 중...'
                    : dbStatus === 'loading'
                    ? 'DB 불러오는 중...'
                    : '오프라인 (로컬 모드)'
                }
              />
              <Badge variant="neutral" label={`DUT ${state.duts.length}`} />
              <Badge variant="blue" label={`플랜 ${plan.rows.length}`} />
              <Badge variant="green" label={`정상 ${plan.okCount}`} />
              {plan.errCount > 0 && (
                <Badge variant="red" label={`오류 ${plan.errCount}`} />
              )}
              {plan.warnCount > 0 && (
                <Badge variant="orange" label={`경고 ${plan.warnCount}`} />
              )}
            </HStack>

            <HStack gap={1.5} vAlign="center" wrap="wrap">
              <Button
                size="sm"
                variant="primary"
                icon={<Save size={13} />}
                label="DB 저장"
                onClick={handleManualDbSave}
              />
              <Button
                size="sm"
                variant="secondary"
                icon={<FileSpreadsheet size={13} />}
                label="엑셀(CSV)로 저장"
                onClick={handleExportCsv}
              />
              <Button
                size="sm"
                variant="secondary"
                icon={<FileJson size={13} />}
                label="testplan_items.json으로 저장"
                onClick={handleExportItemsJson}
              />
              <Button
                size="sm"
                variant="secondary"
                icon={<Download size={13} />}
                label="testplan_items_bundle.json으로 저장"
                onClick={handleExportBundleJson}
              />
              <HStack gap={1} vAlign="center">
                <Switch
                  label="엑셀 보기 (전체)"
                  isLabelHidden
                  size="sm"
                  value={excelAll}
                  onChange={setExcelAll}
                />
                <Text type="supporting" color="secondary">
                  엑셀 보기 (전체)
                </Text>
              </HStack>
              <Button
                size="sm"
                variant="secondary"
                icon={<RotateCcw size={13} />}
                label="초기화"
                onClick={handleReset}
              />
            </HStack>
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={0}>
          <VStack gap={2} padding={3} height="100%" minHeight={0} width="100%">
            {/* 상단 플로우 바 + 서브 탭 (기준정보 / 모듈·DUT·스펙 분리) */}
            <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
              <HStack gap={1.5} vAlign="center" wrap="wrap">
                <ClickableCard
                  label="① 모듈·DUT·스펙 정보로 이동"
                  padding={1.5}
                  variant={
                    section === 'dut-spec' && dutSubPane === 'p1'
                      ? 'blue'
                      : 'muted'
                  }
                  onClick={() => {
                    onSelectSection?.('dut-spec');
                    setDutSubPane('p1');
                  }}
                >
                  <HStack gap={1.5} vAlign="center">
                    <Text type="supporting" weight="semibold">
                      ① 모듈·DUT·스펙
                    </Text>
                    <Badge variant="neutral" label={`${state.duts.length}행`} />
                  </HStack>
                </ClickableCard>

                <Plus size={15} />

                <ClickableCard
                  label="② 기준정보로 이동"
                  padding={1.5}
                  variant={section === 'master' ? 'teal' : 'muted'}
                  onClick={() => onSelectSection?.('master')}
                >
                  <HStack gap={1.5} vAlign="center">
                    <Text type="supporting" weight="semibold">
                      ② 기준정보
                    </Text>
                    <Badge
                      variant="neutral"
                      label={`T${state.types.length}·C${state.items.length}·A${state.algs.length}`}
                    />
                  </HStack>
                </ClickableCard>

                <ArrowRight size={16} />

                <ClickableCard
                  label="③ 최종 테스트플랜으로 이동"
                  padding={1.5}
                  variant={
                    section === 'dut-spec' && dutSubPane === 'p3'
                      ? 'blue'
                      : 'muted'
                  }
                  onClick={() => {
                    onSelectSection?.('dut-spec');
                    setDutSubPane('p3');
                  }}
                >
                  <HStack gap={1.5} vAlign="center">
                    <Text type="supporting" weight="semibold">
                      ③ 최종 테스트플랜
                    </Text>
                    <Badge variant="blue" label={`${plan.rows.length}행`} />
                  </HStack>
                </ClickableCard>
              </HStack>

              {section === 'dut-spec' ? (
                <SegmentedControl
                  label="모듈·DUT·스펙 보기 전환"
                  size="sm"
                  value={dutSubPane}
                  onChange={(v) => setDutSubPane(v as DutSubPaneId)}
                >
                  <SegmentedControlItem
                    value="p1"
                    label={`모듈·DUT·스펙 (${state.duts.length})`}
                  />
                  <SegmentedControlItem
                    value="p3"
                    label={`최종 테스트플랜 (${plan.rows.length})`}
                  />
                </SegmentedControl>
              ) : (
                <HStack gap={1.5} vAlign="center">
                  <Badge variant="teal" label={`A. Type ${state.types.length}`} />
                  <Badge variant="blue" label={`B. Category ${state.items.length}`} />
                  <Badge variant="neutral" label={`C. Algorithm ${state.algs.length}`} />
                  <Badge variant="neutral" label={`총 ${masterCount}건`} />
                </HStack>
              )}
            </HStack>

            <Divider />

            {/* 활성 섹션 본문: 남은 화면 높이를 100% 차지하며 내부 스프레드만 스크롤 */}
            <StackItem size="fill" isScrollable={false}>
              {section === 'master' ? (
                <MasterCatalogTab
                  state={state}
                  excelModeGlobal={excelAll}
                  onUpdateTypes={(updater) =>
                    setState((prev) => ({
                      ...prev,
                      types: updater(prev.types),
                    }))
                  }
                  onUpdateItems={(updater) =>
                    setState((prev) => ({
                      ...prev,
                      items: updater(prev.items),
                    }))
                  }
                  onUpdateAlgs={(updater) =>
                    setState((prev) => ({ ...prev, algs: updater(prev.algs) }))
                  }
                />
              ) : dutSubPane === 'p1' ? (
                <DutSpecTab
                  state={state}
                  plan={plan}
                  excelModeGlobal={excelAll}
                  onUpdateDuts={(updater) =>
                    setState((prev) => ({ ...prev, duts: updater(prev.duts) }))
                  }
                  onUpdateSpecs={(updater) =>
                    setState((prev) => ({
                      ...prev,
                      specs: updater(prev.specs),
                    }))
                  }
                />
              ) : (
                <FinalPlanTab plan={plan} excelModeGlobal={excelAll} />
              )}
            </StackItem>
          </VStack>
        </LayoutContent>
      }
    />
  );
}
