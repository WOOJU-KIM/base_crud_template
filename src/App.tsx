import { useState, useEffect, Component, type ReactNode } from 'react';
import { Theme, type ThemeMode } from '@astryxdesign/core/theme';
import { AppShell } from '@astryxdesign/core/AppShell';
import { TopNav, TopNavHeading, TopNavItem } from '@astryxdesign/core/TopNav';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { HStack } from '@astryxdesign/core/HStack';
import {
  Disc,
  Grid3X3,
  Cpu,
  Sun,
  Moon,
} from 'lucide-react';

import { themes, defaultThemeSlug } from '../astryx-themes';
import {
  EXTERNAL_DB_PROBE_CARDS,
  FullWaferSimulatorPage,
  L2MultiWaferSimulatorPage,
  type ProbeCardSpec,
} from './wafer-sim';
import { MasterDataCrudTemplate } from './templates/master-crud';
import { SpreadsheetCrudTemplate } from './templates/spreadsheet-crud';
import { SpecWorkbenchCrudTemplate } from './templates/spec-workbench-crud';
import { FlatTableCrudTemplate } from './templates/flat-table-crud';
import {
  analysisSpecDomainConfig,
  analysisSpreadsheetDomainConfig,
  specWorkbenchDomainConfig,
  flatDbTableDomainConfig,
} from './examples/mockMasterDomains';

type ActivePageTab =
  | 'wafer-full-sim'
  | 'wafer-l2-sim'
  | 'analysis-spec'
  | 'spreadsheet-io'
  | 'spec-workbench'
  | 'flat-db-table';

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24 }}>
          <Banner
            status="error"
            collapsible={false}
            title="화면 렌더링 중 예기치 않은 오류가 발생했습니다"
            description={this.state.error.message}
            endContent={
              <Button
                size="sm"
                variant="secondary"
                label="화면 복구"
                onClick={() => this.setState({ error: null })}
              />
            }
          />
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [activeTab, setActiveTab] = useState<ActivePageTab>('wafer-full-sim');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeMode);
  }, [themeMode]);

  // 전수 탭과 L2~L3 탭 간에 외부 DB 및 사용자가 직접 그린 커스텀 프로브카드 목록을 공유합니다.
  const [probeCards, setProbeCards] = useState<ProbeCardSpec[]>(
    EXTERNAL_DB_PROBE_CARDS
  );
  const [selectedProbeCardId, setSelectedProbeCardId] = useState<string>(
    EXTERNAL_DB_PROBE_CARDS[0].id
  );

  const handleAddCustomProbeCard = (newCard: ProbeCardSpec) => {
    setProbeCards((prev) => [newCard, ...prev]);
  };

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeMode}>
      <AppShell
        height="fill"
        variant="section"
        contentPadding={0}
        topNav={
          <TopNav
            label="Wafer Probe Card Shot Map 시뮬레이터 상단 내비게이션"
            heading={
              <TopNavHeading
                logo={<Cpu size={18} />}
                superheading="Meta Astryx · Sparse ILP/MIP Engine"
                heading="Wafer Shot Map Optimizer"
              />
            }
            startContent={
              <>
                <TopNavItem
                  label="1. 전수 테스트 Shot Map (Full Wafer)"
                  icon={<Disc size={15} />}
                  isSelected={activeTab === 'wafer-full-sim'}
                  onClick={() => setActiveTab('wafer-full-sim')}
                />
                <TopNavItem
                  label="2. 후속 테스트 Shot Map (L2~L3 · 5×5 Multi-Wafer)"
                  icon={<Grid3X3 size={15} />}
                  isSelected={activeTab === 'wafer-l2-sim'}
                  onClick={() => setActiveTab('wafer-l2-sim')}
                />
              </>
            }
            endContent={
              <HStack gap={2} vAlign="center">
                <Badge
                  variant="teal"
                  label="HiGHS WASM · 20K Net Dies CSC"
                />
                <Selector
                  label="기준정보 템플릿 전환"
                  isLabelHidden
                  variant="secondary"
                  placeholder="기준정보 템플릿 (4종)"
                  width={185}
                  value={
                    activeTab === 'wafer-full-sim' || activeTab === 'wafer-l2-sim'
                      ? undefined
                      : activeTab
                  }
                  options={[
                    { value: 'analysis-spec', label: '1. 트리 + Drawer 폼형' },
                    { value: 'spreadsheet-io', label: '2. 스프레드시트 I/O형' },
                    { value: 'spec-workbench', label: '3. 워크벤치 & 셔틀형' },
                    { value: 'flat-db-table', label: '4. 단순 DB 테이블형' },
                  ]}
                  onChange={(val) => {
                    if (val) setActiveTab(val as ActivePageTab);
                  }}
                />

                <SegmentedControl
                  label="테마 모드 전환"
                  size="sm"
                  value={themeMode}
                  onChange={(val) => setThemeMode(val as ThemeMode)}
                >
                  <SegmentedControlItem
                    value="light"
                    label="Light"
                    icon={<Sun size={13} />}
                  />
                  <SegmentedControlItem
                    value="dark"
                    label="Dark"
                    icon={<Moon size={13} />}
                  />
                </SegmentedControl>
              </HStack>
            }
          />
        }
      >
        <AppErrorBoundary key={activeTab}>
          {activeTab === 'wafer-full-sim' && (
            <FullWaferSimulatorPage
              probeCards={probeCards}
              selectedProbeCardId={selectedProbeCardId}
              onSelectProbeCardId={setSelectedProbeCardId}
              onAddCustomProbeCard={handleAddCustomProbeCard}
            />
          )}
          {activeTab === 'wafer-l2-sim' && (
            <L2MultiWaferSimulatorPage
              probeCards={probeCards}
              selectedProbeCardId={selectedProbeCardId}
              onSelectProbeCardId={setSelectedProbeCardId}
              onAddCustomProbeCard={handleAddCustomProbeCard}
            />
          )}
          {activeTab === 'analysis-spec' && (
            <MasterDataCrudTemplate
              key="analysis-spec"
              config={analysisSpecDomainConfig}
            />
          )}
          {activeTab === 'spreadsheet-io' && (
            <SpreadsheetCrudTemplate
              key="spreadsheet-io"
              config={analysisSpreadsheetDomainConfig}
            />
          )}
          {activeTab === 'spec-workbench' && (
            <SpecWorkbenchCrudTemplate
              key="spec-workbench"
              config={specWorkbenchDomainConfig}
            />
          )}
          {activeTab === 'flat-db-table' && (
            <FlatTableCrudTemplate
              key="flat-db-table"
              config={flatDbTableDomainConfig}
            />
          )}
        </AppErrorBoundary>
      </AppShell>
    </Theme>
  );
}

export default App;
