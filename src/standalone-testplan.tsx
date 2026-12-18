import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme, type ThemeMode } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes';
import {
  TestplanV20Page,
  type TestplanSection,
} from './testplan-v20/TestplanV20Page';
import { installOfflineTestplanApi } from './testplan-v20/offlineApiShim';
import './index.css';

// Install self-contained offline API shim before React mounts
installOfflineTestplanApi();

function StandaloneTestplanApp() {
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [section, setSection] = useState<TestplanSection>('dut-spec');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeMode);
  }, [themeMode]);

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeMode}>
      <TestplanV20Page
        section={section}
        onSelectSection={setSection}
        themeMode={themeMode}
        onThemeModeChange={setThemeMode}
      />
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StandaloneTestplanApp />
  </StrictMode>
);
