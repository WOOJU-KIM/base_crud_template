import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme, type ThemeMode } from '@astryxdesign/core/theme';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Sun, Moon } from 'lucide-react';
import { themes, defaultThemeSlug } from '../astryx-themes';
import {
  TestplanV20Page,
  type TestplanSection,
} from './testplan-v20/TestplanV20Page';
import { installOfflineTestplanApi } from './testplan-v20/offlineApiShim';
import './index.css';

// Install self-contained offline API shim before React mounts
installOfflineTestplanApi();

/**
 * 단독 실행 진입점: 전역 셸(App sidebar/TopNav)이 없으므로
 * 섹션 전환·테마만 최소 상단 바로 대체하고 본문은 페이지 그대로 쓴다.
 */
function StandaloneTestplanApp() {
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [section, setSection] = useState<TestplanSection>('dut-spec');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeMode);
  }, [themeMode]);

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeMode}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
        <header
          style={{
            flex: '0 0 46px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            padding: '0 16px',
            borderBottom: '1px solid var(--color-border, #e5e5e5)',
          }}
        >
          <SegmentedControl
            label="Testplan 섹션 전환"
            size="sm"
            value={section}
            onChange={(v) => setSection(v as TestplanSection)}
          >
            <SegmentedControlItem value="dut-spec" label="Test Plan" />
            <SegmentedControlItem value="master" label="Test 기준정보" />
            <SegmentedControlItem value="approvals" label="결재함" />
          </SegmentedControl>
          <SegmentedControl
            label="테마 전환"
            size="sm"
            value={themeMode}
            onChange={(v) => setThemeMode(v as ThemeMode)}
          >
            <SegmentedControlItem value="light" label="Light" icon={<Sun size={13} />} />
            <SegmentedControlItem value="dark" label="Dark" icon={<Moon size={13} />} />
          </SegmentedControl>
        </header>
        <div style={{ flex: 1, minHeight: 0 }}>
          <TestplanV20Page section={section} onSelectSection={setSection} />
        </div>
      </div>
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StandaloneTestplanApp />
  </StrictMode>
);
