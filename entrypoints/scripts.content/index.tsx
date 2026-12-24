import { createRoot } from 'react-dom/client';
import { envFor } from '@/core/settings';
import { store } from '@/core/storage';
import type { ScriptLibrary } from '@/features/script-editor/ScriptEditor';
import { ScriptEditor } from '@/features/script-editor/ScriptEditor';
import { createScriptEditor } from '@/features/script-editor/editor';
import { findScriptBox, startingText } from '@/features/script-editor/find-box';
import '@/ui/theme.css';

/** The background script page, in the tab or in a ServiceNow frame (PLAN.md section 8.5). */
export default defineContentScript({
  matches: ['https://*.service-now.com/sys.scripts.do*'],
  allFrames: true,
  cssInjectionMode: 'ui',

  async main(ctx) {
    const box = findScriptBox();
    if (!box) return;
    const { host } = location;
    const [saved, draft] = await Promise.all([store.getSettings(), store.getScriptDraft(host)]);
    const initialText = startingText(draft, box.value);
    box.value = initialText;

    const library: ScriptLibrary = {
      list: () => store.getScripts(),
      save: (name, text) => store.saveScript(name, text),
      rename: (from, to) => store.renameScript(from, to),
      remove: (name) => store.deleteScript(name),
      saveDraft: (text) => store.setScriptDraft(host, text),
      onChange: (listener) => store.onChange(['scripts'], listener),
    };

    const ui = await createShadowRootUi(ctx, {
      name: 'supernow-scripts',
      position: 'inline',
      anchor: box,
      append: 'after',
      isolateEvents: true,
      onMount(container) {
        const root = createRoot(container);
        root.render(
          <ScriptEditor
            box={box}
            env={envFor(saved.settings, host)}
            library={library}
            createEditor={createScriptEditor}
            initialText={initialText}
          />,
        );
        return root;
      },
      onRemove: (root) => root?.unmount(),
    });
    ui.mount();
    // The box stays in the form, so the page's own button sends the editor's text.
    const display = box.style.display;
    box.style.display = 'none';
    ctx.onInvalidated(() => {
      box.style.display = display;
    });
  },
});
