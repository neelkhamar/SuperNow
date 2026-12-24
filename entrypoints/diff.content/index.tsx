import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { createInstanceSearch } from '@/core/instance';
import type { Message } from '@/core/messaging';
import { readAnswer } from '@/core/messaging';
import { createClient } from '@/core/servicenow/client';
import { SessionExpired } from '@/core/servicenow/errors';
import { DiffEditor } from '@/features/diff-editor/DiffEditor';
import { createDiffView } from '@/features/diff-editor/editor';
import { findOtherEditor, HIDE_PAGE, settled } from '@/features/diff-editor/page';
import { loadFailureText, loadScript } from '@/features/diff-editor/load';
import '@/ui/theme.css';

/** Each request while loading a script: the search's own lookups, then the record. */
const LOAD_TIMEOUT_MS = 15_000;

/** The diff editor, drawn over the instance's `/diff-editor.do` address (PLAN.md section 8.7). */
export default defineContentScript({
  matches: ['https://*.service-now.com/diff-editor.do*'],
  runAt: 'document_start',
  cssInjectionMode: 'ui',

  async main(ctx) {
    // Hide the page as it loads, so its "not found" text never shows.
    const hide = document.createElement('style');
    hide.textContent = HIDE_PAGE;
    document.documentElement.append(hide);
    ctx.onInvalidated(() => hide.remove());
    await settled();
    // Another extension drew its own editor here: show the page and draw nothing.
    if (findOtherEditor(document)) return void hide.remove();

    const { host, origin } = location;
    const ask = <T extends Message['type']>(message: Extract<Message, { type: T }>) => readAnswer<T>(browser.runtime.sendMessage(message));
    const readToken = async () => (await ask({ type: 'token.get' })).token;
    const client = createClient({ origin, readToken });
    const { search } = createInstanceSearch(host, client);
    const load = async (sysId: string, signal: AbortSignal, onFullSearch: () => void) => {
      try {
        return await loadScript(
          { client, search },
          sysId,
          AbortSignal.any([signal, AbortSignal.timeout(LOAD_TIMEOUT_MS * 8)]),
          onFullSearch,
        );
      } catch (error) {
        // Without a token on this page every read is refused, which looks like an expired session.
        if (error instanceof SessionExpired && !(await readToken().catch(() => null))) {
          throw new Error('This page has no session token, so records cannot be read here. Paste the scripts instead.', { cause: error });
        }
        throw new Error(loadFailureText(error), { cause: error });
      }
    };

    document.title = 'SuperNow diff editor';
    const ui = await createShadowRootUi(ctx, {
      name: 'supernow-diff',
      position: 'inline',
      anchor: 'body',
      append: 'last',
      onMount(container) {
        const root = createRoot(container);
        root.render(<DiffEditor createView={createDiffView} load={load} copyText={(text) => navigator.clipboard.writeText(text)} />);
        return root;
      },
      onRemove: (root) => root?.unmount(),
    });
    ui.mount();
  },
});
