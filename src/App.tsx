import { useState, useEffect, useCallback, Component, type ReactNode } from 'react';
import { Theme, type ThemeMode } from '@astryxdesign/core/theme';
import { AppShell } from '@astryxdesign/core/AppShell';
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Card } from '@astryxdesign/core/Card';
import {
  Layers,
  Code2,
  Sun,
  Moon,
} from 'lucide-react';

import { themes, defaultThemeSlug } from '../astryx-themes';
import {
  FloatingNavMenu,
  NAV_MENU_ITEMS,
  NAV_MENU_GROUPS,
  type ActivePageTab,
} from './components/FloatingNavMenu';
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
import { DesignMasterPage } from './design-master';
import { MainDashboardPage } from './main-dashboard/MainDashboardPage';
import { Dashboard2Page } from './dashboard2/Dashboard2Page';
import { TestplanV20Page, type TestplanShellStatus } from './testplan-v20';
import { UnifiedRequestPage } from './unified-request/UnifiedRequestPage';
import {
  analysisSpecDomainConfig,
  analysisSpreadsheetDomainConfig,
  specWorkbenchDomainConfig,
  flatDbTableDomainConfig,
} from './examples/mockMasterDomains';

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
  const [activeTab, setActiveTab] = useState<ActivePageTab>('main-dashboard');
  const [isNavExpanded, setIsNavExpanded] = useState<boolean>(false);
  const [isNavPinned, setIsNavPinned] = useState<boolean>(false);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [testplanStatus, setTestplanStatus] = useState<TestplanShellStatus | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeMode);
  }, [themeMode]);

  // Alt + 1~N 단축키로 번호 매겨진 메뉴 즉시 전환
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const num = Number(event.key);
      if (Number.isInteger(num) && num >= 1 && num <= NAV_MENU_ITEMS.length) {
        const targetItem = NAV_MENU_ITEMS[num - 1];
        if (targetItem) {
          event.preventDefault();
          setActiveTab(targetItem.id);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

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

  const handleToggleNavExpanded = useCallback(() => {
    setIsNavExpanded((prev) => {
      const next = !prev;
      if (!next) {
        setIsNavPinned(false);
      }
      return next;
    });
  }, []);

  const handleCollapseNav = useCallback(() => {
    setIsNavExpanded(false);
  }, []);

  const handleToggleNavPinned = useCallback(() => {
    setIsNavPinned((prev) => !prev);
    setIsNavExpanded(true);
  }, []);

  const activeMenuItem =
    NAV_MENU_ITEMS.find((item) => item.id === activeTab) ?? NAV_MENU_ITEMS[0];
  const activeMenuGroup =
    NAV_MENU_GROUPS.find((g) => g.id === activeMenuItem.group) ??
    NAV_MENU_GROUPS[0];
  const isWaferTab = activeMenuItem.group === 'wafer-sim';
  const isTestplanTab = activeTab.startsWith('testplan-');

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeMode}>
      <AppShell
        height="fill"
        variant="section"
        contentPadding={0}
        topNav={
          <TopNav
            label="통합 기준정보 & Wafer Shot Map 상단 내비게이션"
            heading={
              <TopNavHeading
                logo={<Layers size={18} />}
                superheading={activeMenuGroup.label}
                heading={`${String(activeMenuItem.number).padStart(2, '0')}. ${activeMenuItem.label}`}
              />
            }
            endContent={
              <HStack gap={2} vAlign="center">
                {!isWaferTab &&
                  activeTab !== 'main-dashboard' &&
                  activeTab !== 'dashboard-2' &&
                  activeTab !== 'unified-request' && (
                  <Button
                    label="가이드"
                    size="sm"
                    variant="secondary"
                    icon={<Code2 size={14} />}
                    onClick={() => setIsGuideOpen(true)}
                  />
                )}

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
        <div
          className={`app-workspace-frame ${
            isNavExpanded && isNavPinned ? 'is-nav-pinned' : ''
          }`}
        >
          <AppErrorBoundary
            key={activeTab.startsWith('testplan-') ? 'testplan' : activeTab}
          >
            {activeTab === 'main-dashboard' && <MainDashboardPage />}
            {activeTab === 'dashboard-2' && <Dashboard2Page />}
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
            {activeTab === 'design-master' && <DesignMasterPage />}
            {activeTab === 'unified-request' && <UnifiedRequestPage />}
            {activeTab.startsWith('testplan-') && (
              <TestplanV20Page
                onStatusChange={setTestplanStatus}
                section={
                  activeTab === 'testplan-master'
                    ? 'master'
                    : activeTab === 'testplan-approvals'
                    ? 'approvals'
                    : 'dut-spec'
                }
                onSelectSection={(sec) =>
                  setActiveTab(
                    sec === 'master'
                      ? 'testplan-master'
                      : sec === 'approvals'
                      ? 'testplan-approvals'
                      : 'testplan-dut-spec'
                  )
                }
              />
            )}
          </AppErrorBoundary>
        </div>
      </AppShell>

      {/* 좌측 플로팅 번호 메뉴 (Base CRUD 1~4 + Wafer Shot Map 5~6) */}
      <FloatingNavMenu
        itemBadges={
          testplanStatus
            ? {
                'testplan-dut-spec': testplanStatus.dutCount,
                'testplan-master': testplanStatus.masterCount,
                'testplan-approvals': testplanStatus.pendingApprovalCount,
              }
            : undefined
        }
        footerStatus={
          isTestplanTab && testplanStatus
            ? { label: testplanStatus.dbLabel, tone: testplanStatus.dbTone }
            : null
        }
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isExpanded={isNavExpanded}
        onToggleExpanded={handleToggleNavExpanded}
        onCollapse={handleCollapseNav}
        isPinned={isNavPinned}
        onTogglePinned={handleToggleNavPinned}
        onOpenGuide={() => setIsGuideOpen(true)}
      />

      {/* 공용 템플릿 4종 사용 가이드 모달 */}
      <Dialog
        isOpen={isGuideOpen}
        onOpenChange={setIsGuideOpen}
        width={760}
        purpose="info"
      >
        <Layout
          defaultHasDividers
          header={
            <DialogHeader
              title="공용 기준정보 CRUD 템플릿 4종 재사용 가이드"
              subtitle="성격이 다른 4가지 화면 형식 중 필요한 템플릿을 골라 config만 주입하여 사용하세요"
              onOpenChange={setIsGuideOpen}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={3}>
                <HStack gap={1.5} style={{ flexWrap: 'wrap' }}>
                  <Badge variant="blue" label="1. MasterDataCrudTemplate (트리+Drawer형)" />
                  <Badge variant="purple" label="2. SpreadsheetCrudTemplate (트리+엑셀 I/O형)" />
                  <Badge variant="teal" label="3. SpecWorkbenchCrudTemplate (상하분할+셔틀형)" />
                  <Badge variant="orange" label="4. FlatTableCrudTemplate (단순 DB 테이블형)" />
                </HStack>
                <Card variant="muted" padding={3}>
                  <pre
                    style={{
                      margin: 0,
                      fontSize: 12,
                      lineHeight: 1.5,
                      overflowX: 'auto',
                      fontFamily: 'monospace',
                    }}
                  >
                    {`// [1번 형식] N단 트리 + 대용량 조회 테이블 + 행 클릭 시 우측 Slide-over Drawer 상세 폼
import { MasterDataCrudTemplate } from '@/templates/master-crud';
<MasterDataCrudTemplate config={myDrawerDomainConfig} />

// [2번 형식] N단 트리 + 메인 화면에서 엑셀처럼 셀 직접 수정 + Ctrl+C/V 대량 입출력
import { SpreadsheetCrudTemplate } from '@/templates/spreadsheet-crud';
<SpreadsheetCrudTemplate config={mySpreadsheetDomainConfig} />

// [3번 형식] 좌측 규격 카탈로그 + 상단 마스터(분석기법/USL/LSL) 폼 & 스펙 게이지 + 하단 좌↔우 아이템 셔틀 매핑
import { SpecWorkbenchCrudTemplate } from '@/templates/spec-workbench-crud';
<SpecWorkbenchCrudTemplate config={myWorkbenchDomainConfig} />

// [4번 형식] 트리 없이 단순 RDB 테이블 다중 조건 조회 + 페이지네이션/가상스크롤 + Slide-over Drawer CRUD
import { FlatTableCrudTemplate } from '@/templates/flat-table-crud';
<FlatTableCrudTemplate config={myFlatDbTableConfig} />`}
                  </pre>
                </Card>
                <VStack gap={1}>
                  <Text type="supporting" weight="semibold">
                    폴더별 독립 모듈화 구조
                  </Text>
                  <Text type="supporting" color="secondary">
                    • <code>src/templates/master-crud/</code> : 1번 템플릿 (N단 트리 + 가상화 테이블 + Slide-over Drawer)
                  </Text>
                  <Text type="supporting" color="secondary">
                    • <code>src/templates/spreadsheet-crud/</code> : 2번 템플릿 (N단 트리 + 인라인 스프레드시트 + 엑셀 붙여넣기/CSV)
                  </Text>
                  <Text type="supporting" color="secondary">
                    • <code>src/templates/spec-workbench-crud/</code> : 3번 템플릿 (카탈로그 + 상단 마스터 규격 폼/게이지 + 하단 Dual-List 셔틀 매핑)
                  </Text>
                  <Text type="supporting" color="secondary">
                    • <code>src/templates/flat-table-crud/</code> : 4번 템플릿 (트리 없는 단일 DB 테이블 다중 필터 조회 + 페이징/가상스크롤 전환 + Drawer CRUD)
                  </Text>
                </VStack>
              </VStack>
            </LayoutContent>
          }
        />
      </Dialog>
    </Theme>
  );
}

export default App;
