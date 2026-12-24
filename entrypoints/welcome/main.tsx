import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { FILE_NAME } from '@/features/settings/draft';
import { ImportSettings } from '@/features/settings/ImportSettings';
import { useSavedSettings } from '@/features/settings/saved';
import { OpenStep, ShortcutStep } from '@/features/welcome/Welcome';
import { PageHeader } from '@/ui/PageHeader';
import '@/ui/theme.css';
import '@/ui/page-header.css';
import '@/ui/page.css';

/** Opens once, after install (PLAN.md section 9). */
function Welcome() {
  const saved = useSavedSettings();
  return (
    <main>
      <p>SuperNow adds a command palette to ServiceNow pages. Three steps get you started.</p>
      <ol className="steps">
        <li>
          <section aria-labelledby="step-import">
            <h2 id="step-import">1. Import your team&apos;s settings</h2>
            <p>
              If your team gave you {FILE_NAME}, import it here. If not, go on to step 2. You can import it later on the
              Options page.
            </p>
            {saved && <ImportSettings current={saved.settings} />}
          </section>
        </li>
        <li>
          <ShortcutStep />
        </li>
        <li>
          <OpenStep instances={saved?.settings.instances ?? []} />
        </li>
      </ol>
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <PageHeader />
    <Welcome />
  </StrictMode>,
);
