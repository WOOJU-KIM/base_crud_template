import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme, type ThemeMode } from '@astryxdesign/core/theme';
import { AppShell } from '@astryxdesign/core/AppShell';
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav';
import {
  SideNav,
  SideNavHeading,
  SideNavItem,
  SideNavCollapseButton,
} from '@astryxdesign/core/SideNav';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { HStack } from '@astryxdesign/core/HStack';
import { Database, FlaskConical, Stamp, Sun, Moon } from 'lucide-react';
import { themes, defaultThemeSlug } from '../astryx-themes';
import {
  TestplanV20Page,
  type TestplanSection,
} from './testplan-v20/TestplanV20Page';
import { installOfflineTestplanApi } from './testplan-v20/offlineApiShim';
import './index.css';

// Install self-contained offline API shim before React mounts
installOfflineTestplanApi();

const TESTPLAN_NAV_ITEMS: Array<{
  id: TestplanSection;
  label: string;
  icon: typeof Database;
}> = [
  {
    id: 'dut-spec',
    label: 'Test Plan',
    icon: FlaskConical,
  },
  {
    id: 'master',
    label: 'Test 기준정보',
    icon: Database,
  },
  {
    id: 'approvals',
    label: '결재함',
    icon: Stamp,
  },
];

function StandaloneTestplanApp() {
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [section, setSection] = useState<TestplanSection>('dut-spec');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeMode);
  }, [themeMode]);

  const activeItem =
    TESTPLAN_NAV_ITEMS.find((it) => it.id === section) ?? TESTPLAN_NAV_ITEMS[1];

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeMode}>
      <AppShell
        variant="section"
        contentPadding={0}
        topNav={
          <TopNav
            label="Testplan 상단 내비게이션"
            heading={
              <TopNavHeading
                superheading="Testplan v20"
                heading={activeItem.label}
              />
            }
            endContent={
              <HStack gap={2} vAlign="center">
                <SegmentedControl
                  label="테마 전환"
                  size="sm"
                  value={themeMode}
                  onChange={(v) => setThemeMode(v as ThemeMode)}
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
        sideNav={
          <SideNav
            aria-label="Testplan 섹션"
            collapsible
            header={
              <SideNavHeading
                heading="Testplan"
                subheading="기준정보 · DUT 스펙 · 결재"
              />
            }
            footerIcons={<SideNavCollapseButton />}
          >
            {TESTPLAN_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <SideNavItem
                  key={item.id}
                  label={item.label}
                  icon={<Icon size={16} />}
                  isSelected={section === item.id}
                  onClick={() => setSection(item.id)}
                />
              );
            })}
          </SideNav>
        }
      >
        <TestplanV20Page section={section} onSelectSection={setSection} />
      </AppShell>
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StandaloneTestplanApp />
  </StrictMode>
);
