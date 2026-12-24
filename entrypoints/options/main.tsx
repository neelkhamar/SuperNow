import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RunCheck } from '@/features/run-check/RunCheck';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { PageHeader } from '@/ui/PageHeader';
import '@/ui/theme.css';
import '@/ui/page-header.css';
import '@/ui/page.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <PageHeader />
    <main>
      <RunCheck />
      <SettingsPage />
    </main>
  </StrictMode>,
);
