import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { readAnswer } from '@/core/messaging';
import { CodeSearch } from '@/features/code-search/CodeSearch';
import { PageHeader } from '@/ui/PageHeader';
import '@/ui/theme.css';
import '@/ui/page-header.css';
import '@/ui/page.css';

// The instance tab that opened this page (PLAN.md section 8.6).
const tab = Number(new URLSearchParams(location.search).get('tab'));
const readTab = (tabId: number) => browser.tabs.get(tabId).catch(() => null);
const search = (tabId: number, term: string) =>
  readAnswer<'code.search'>(browser.runtime.sendMessage({ type: 'code.search', tabId, term }));

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <PageHeader />
    <main>
      <CodeSearch tabId={Number.isInteger(tab) && tab > 0 ? tab : null} readTab={readTab} search={search} />
    </main>
  </StrictMode>,
);
