import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { createInstanceSearch } from '@/core/instance';
import type { Message, OpenMode } from '@/core/messaging';
import { answerMessage, readAnswer } from '@/core/messaging';
import { BUNDLED_TABLES } from '@/core/servicenow/bundled-tables';
import { createClient } from '@/core/servicenow/client';
import { searchCode } from '@/core/servicenow/code-search';
import { failureText } from '@/core/servicenow/errors';
import type { MenuPage } from '@/core/servicenow/menu';
import { createMenuSource } from '@/core/servicenow/menu';
import type { TableInfo } from '@/core/servicenow/tables';
import { recordPath } from '@/core/servicenow/urls';
import { envFor } from '@/core/settings';
import { store } from '@/core/storage';
import { Palette } from '@/features/palette/Palette';
import { createActions } from '@/features/palette/actions';
import { createPaletteControl } from '@/features/palette/control';
import { readPageContext } from '@/features/palette/page-context';
import { createShortcutSearch } from '@/features/palette/shortcut-search';
import { createDataStore } from '@/features/palette/view';
import { createChecks } from '@/features/run-check/checks';
import { createOpenSysId } from '@/features/sysid/open-sysid';
import { XmlPanel } from '@/features/xml-viewer/XmlPanel';
import type { CreateEditor } from '@/features/xml-viewer/editor-api';
import { EDITOR_GLOBAL } from '@/features/xml-viewer/editor-api';
import type { LoadedRecord } from '@/features/xml-viewer/load';
import { loadRecord } from '@/features/xml-viewer/load';
import { createXmlPanelStore } from '@/features/xml-viewer/panel-store';
import { Toasts } from '@/ui/Toasts';
import { createToastStore } from '@/ui/toast-store';
import '@/ui/theme.css';
import '@/ui/toast.css';
import '@/features/palette/palette.css';

/** Each request for a record's XML. There are up to three: two XML addresses, then the Table API. */
const XML_TIMEOUT_MS = 15_000;
/** Each request of a code search: the API, then the five script tables at once. */
const CODE_SEARCH_TIMEOUT_MS = 30_000;

export default defineContentScript({
  matches: ['https://*.service-now.com/*'],
  cssInjectionMode: 'ui',

  async main(ctx) {
    const { host, origin } = location;
    const ask = <T extends Message['type']>(message: Extract<Message, { type: T }>) =>
      readAnswer<T>(browser.runtime.sendMessage(message));

    const readToken = () => ask({ type: 'token.get' });
    const client = createClient({ origin, readToken: async () => (await readToken()).token });
    const { tables, search } = createInstanceSearch(host, client);

    const menu = createMenuSource(client, { get: () => store.getMenu(host), set: (pages) => store.setMenu(host, pages) });

    // What the palette shows, read again whenever it changes in storage, from any tab. The settings
    // are small and read at once. The table list and menu can be large, so they are read when the
    // palette first opens, not on every page load.
    let lists: Promise<{ tables: readonly TableInfo[]; pages: MenuPage[] }> | null = null;
    const readLists = async () => {
      const [saved, savedMenu] = await Promise.all([store.getTables(host), store.getMenu(host)]);
      // The common tables until the instance's own list has been read.
      return { tables: saved?.tables ?? BUNDLED_TABLES, pages: savedMenu?.pages ?? [] };
    };
    const data = createDataStore(async () => {
      const [{ settings }, unreadable, read] = await Promise.all([store.getSettings(), store.getUnreadable(host), lists]);
      return { settings, env: envFor(settings, host), tables: read?.tables ?? BUNDLED_TABLES, pages: read?.pages ?? [], unreadable };
    });
    void data.reload();
    const wantLists = () => {
      lists = readLists();
      void data.reload();
    };
    ctx.onInvalidated(store.onChange(['settings', `unreadable:${host}`], () => void data.reload()));
    ctx.onInvalidated(
      store.onChange([`tables:${host}`, `menu:${host}`], () => {
        if (lists) wantLists();
      }),
    );

    const palette = createPaletteControl();
    // Read the token, and the table list and menu when they are missing or old, while the user types.
    palette.subscribe(() => {
      if (!palette.isOpen()) return;
      if (!lists) wantLists();
      client.prepare();
      tables.prepare();
      menu.prepare();
    });
    const toasts = createToastStore();
    const openTab = (path: string, mode: OpenMode) => ask({ type: 'tab.open', path, mode });
    const openSysId = createOpenSysId({ search, toasts, openTab });
    const live = createShortcutSearch({
      client,
      refused: (shortcut) => void store.markTables(host, { readable: [], unreadable: [shortcut.table] }),
    });
    const copyText = (text: string) => navigator.clipboard.writeText(text);
    // The editor is its own script, added by the worker the first time it is needed.
    const editorHere = () => (globalThis as Record<string, unknown>)[EDITOR_GLOBAL] as CreateEditor | undefined;
    const loadEditor = async (): Promise<CreateEditor> => {
      if (!editorHere()) await ask({ type: 'xml.editor' });
      const create = editorHere();
      if (!create) throw new Error('The XML viewer did not load.');
      return create;
    };
    const xmlPanel = createXmlPanelStore();
    // The record's own id opens it; any other id may be in any table (PLAN.md section 8.3).
    const openId = (id: string, record: LoadedRecord) => {
      if (id !== record.sysId) return void openSysId(id, 'new');
      openTab(recordPath(record.table, id), 'new').catch(() =>
        toasts.show({ kind: 'error', text: 'The page could not be opened. Reload this page and try again.' }),
      );
    };

    const handlers = createActions({
      origin,
      client,
      settings: async () => (await store.getSettings()).settings,
      toasts,
      openTab,
      openSysId,
      copy: (link) =>
        navigator.clipboard.write([
          new ClipboardItem({
            'text/html': link.then(({ html }) => new Blob([html], { type: 'text/html' })),
            'text/plain': link.then(({ text }) => new Blob([text], { type: 'text/plain' })),
          }),
        ]),
      refreshLists: async () => {
        const [tableList, menuList] = await Promise.all([tables.refresh(), menu.refresh()]);
        return { tables: tableList, menu: menuList };
      },
      page: () => readPageContext(),
      copyText,
      openCodeSearch: () => ask({ type: 'codeSearch.open' }),
      showXml: async (table, sysId) => {
        const [record, createEditor] = await Promise.all([loadRecord(client, table, sysId, { timeout: XML_TIMEOUT_MS }), loadEditor()]);
        xmlPanel.open(record, createEditor);
      },
    });
    const runCheck = createChecks({
      client,
      readToken,
      search,
      refreshTables: () => tables.refresh(),
      shortcuts: async () => (await store.getSettings()).settings.shortcuts,
      rememberTables: (found) => store.markTables(host, found),
    });

    const ui = await createShadowRootUi(ctx, {
      name: 'supernow-palette',
      position: 'inline',
      anchor: 'html',
      isolateEvents: true,
      onMount(container) {
        const app = document.createElement('div');
        app.className = 'app';
        container.append(app);
        const root = createRoot(app);
        root.render(
          <>
            <Palette control={palette} handlers={handlers} data={data} live={live} page={() => readPageContext()} />
            <XmlPanel store={xmlPanel} copyText={copyText} openId={openId} />
            <Toasts store={toasts} />
          </>,
        );
        return root;
      },
      onRemove: (root) => root?.unmount(),
    });
    ui.mount();

    const onMessage = (raw: unknown, _sender: unknown, respond: (answer: unknown) => void) => {
      void answerMessage<'palette.toggle' | 'sn.request' | 'code.search'>(raw, {
        'palette.toggle': () => {
          palette.toggle();
          return Promise.resolve(null);
        },
        'sn.request': ({ name }) => runCheck(name),
        // The code search page asks through the worker; the answer says what went wrong in words.
        async 'code.search'({ term }) {
          try {
            return await searchCode(client, term, { timeout: CODE_SEARCH_TIMEOUT_MS });
          } catch (error) {
            throw new Error(failureText(error), { cause: error });
          }
        },
      }).then(respond);
      return true;
    };
    browser.runtime.onMessage.addListener(onMessage);
    ctx.onInvalidated(() => browser.runtime?.onMessage?.removeListener(onMessage));
  },
});
