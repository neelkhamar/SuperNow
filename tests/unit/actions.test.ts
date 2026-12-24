import { describe, expect, it, vi } from 'vitest';
import type { OpenMode } from '@/core/messaging';
import type { ActionContext, ActionId } from '@/core/registry';
import { ACTIONS } from '@/core/registry';
import { RecordNotFound, SessionExpired } from '@/core/servicenow/errors';
import type { Settings } from '@/core/settings';
import { defaultSettings } from '@/core/settings';
import { createActions } from '@/features/palette/actions';
import { createPaletteControl } from '@/features/palette/control';
import { CLEAR_CACHE, linkQuestion } from '@/features/palette/questions';
import type { PageContext } from '@/features/palette/page-context';
import type { PaletteData } from '@/features/palette/view';
import { createDataStore, paletteView } from '@/features/palette/view';
import { createToastStore } from '@/ui/toast-store';
import type { MockOptions } from '../mock/instance';
import { HOST, IDS, ORIGIN } from '../mock/instance';
import { setup } from './helpers';

interface Options {
  mock?: Partial<MockOptions>;
  settings?: Partial<Settings>;
  answer?: boolean;
  openTab?: (path: string, mode: OpenMode) => Promise<unknown>;
  copy?: (link: Promise<{ html: string; text: string }>) => Promise<void>;
  openSysId?: () => Promise<void>;
  page?: () => PageContext;
  copyText?: (text: string) => Promise<void>;
  showXml?: (table: string, sysId: string) => Promise<void>;
  openCodeSearch?: () => Promise<unknown>;
}

function actions({ mock = {}, settings = {}, answer = true, ...deps }: Options = {}) {
  const parts = setup(mock);
  const toasts = createToastStore();
  const opened: Array<[string, OpenMode]> = [];
  const questions: unknown[] = [];
  const context = (mode: OpenMode = 'new') => ({
    mode,
    close: vi.fn(),
    scope: vi.fn(),
    filter: vi.fn(),
    ask: vi.fn((question: unknown) => {
      questions.push(question);
      return Promise.resolve(answer);
    }),
  });
  const handlers = createActions({
    origin: ORIGIN,
    client: parts.client,
    settings: () => Promise.resolve({ ...defaultSettings(), ...settings }),
    toasts,
    openTab: (path, mode) => {
      opened.push([path, mode]);
      return Promise.resolve(null);
    },
    openSysId: () => Promise.resolve(),
    copy: () => Promise.resolve(),
    refreshLists: async () => ({ tables: await parts.tables.refresh(), menu: await parts.menu.refresh() }),
    page: () => ({ kind: 'other' }),
    copyText: () => Promise.resolve(),
    showXml: () => Promise.resolve(),
    openCodeSearch: () => Promise.resolve(),
    ...deps,
  });
  /** Runs one action the way the palette does, and returns its context. */
  const run = async (id: ActionId, input = '', mode: OpenMode = 'new') => {
    const own = context(mode);
    await handlers[id](input, own satisfies ActionContext);
    return own;
  };
  return { ...parts, toasts, opened, questions, run };
}

describe('pages', () => {
  it.each<[ActionId, string, string]>([
    ['table.open', 'incident', '/incident_list.do'],
    ['table.definition', 'incident', '/sys_db_object.do?sysparm_query=name=incident'],
    ['table.formBuilder', 'incident', '/now/build/form/main/params/table/incident/view/Default%20view/page/views'],
    ['table.configuration', 'incident', '/personalize_all.do?sysparm_rules_table=incident'],
    ['page.open', '/incident_list.do?sysparm_query=active%3Dtrue', '/incident_list.do?sysparm_query=active%3Dtrue'],
    ['shortcut.record', `/sys_script_include.do?sys_id=${IDS.scriptInclude}`, `/sys_script_include.do?sys_id=${IDS.scriptInclude}`],
    ['command.backgroundScripts', '', '/sys.scripts.do'],
    ['command.stats', '', '/stats.do'],
    ['command.cancelTransactions', '', '/transaction_cancelled.do?sysparm_direct=true'],
  ])('%s closes the palette and opens its address, in the tab the user chose', async (id, input, path) => {
    const { run, opened, toasts } = actions();
    expect((await run(id, input, 'new')).close).toHaveBeenCalledOnce();
    await run(id, input, 'current');
    expect(opened).toEqual([
      [path, 'new'],
      [path, 'current'],
    ]);
    expect(toasts.current()).toBeNull();
  });

  it('says so when a page cannot be opened', async () => {
    const { run, toasts } = actions({ openTab: () => Promise.reject(new Error('no answer')) });
    await run('table.open', 'incident');
    expect(toasts.current()).toEqual({ kind: 'error', text: 'The page could not be opened. Reload this page and try again.' });
  });
});

describe('a record number', () => {
  it('opens in the form of its own class', async () => {
    const { run, opened, toasts } = actions();
    await run('record.open', 'INC0010001');
    expect(opened).toEqual([[`/incident.do?sys_id=${IDS.incident}`, 'new']]);
    expect(toasts.current()).toBeNull();
  });

  it('shows a red toast when no record has it', async () => {
    const { run, opened, toasts } = actions();
    await run('record.open', 'INC0099999');
    expect(opened).toEqual([]);
    expect(toasts.current()).toEqual({ kind: 'error', text: 'No record found for INC0099999.' });
  });

  it('copies a link with the number and the short description', async () => {
    let copied: unknown;
    const { run, toasts } = actions({
      copy: async (link) => {
        copied = await link;
      },
    });
    const context = await run('record.copyLink', 'INC0010001');
    expect(context.close).toHaveBeenCalledOnce();
    const url = `${ORIGIN}/incident.do?sys_id=${IDS.incident}`;
    expect(copied).toEqual({ html: `<a href="${url}">INC0010001: Printer jammed</a>`, text: `INC0010001: Printer jammed ${url}` });
    expect(toasts.current()).toMatchObject({ kind: 'info', text: 'Link to INC0010001 copied.' });
  });

  it('says why a link was not copied', async () => {
    const missing = actions({ copy: (link) => link.then(() => undefined) });
    await missing.run('record.copyLink', 'INC0099999');
    expect(missing.toasts.current()).toEqual({ kind: 'error', text: 'No record found for INC0099999.' });
    const refused = actions({ copy: () => Promise.reject(new Error('not focused')) });
    await refused.run('record.copyLink', 'INC0010001');
    expect(refused.toasts.current()).toEqual({ kind: 'error', text: 'Could not copy. Click the page, then try again.' });
  });
});

describe('shortcuts and sys_ids', () => {
  it('limits the search to the shortcut, with the text after the colon', async () => {
    const { run } = actions();
    expect((await run('shortcut.scope', 'si:utils')).scope).toHaveBeenCalledWith('si', 'utils');
    expect((await run('shortcut.scope', 'si:')).scope).toHaveBeenCalledWith('si', '');
    expect((await run('shortcut.scope', 'si')).scope).toHaveBeenCalledWith('si', '');
  });

  it('closes the palette, then searches for the sys_id', async () => {
    const openSysId = vi.fn(() => Promise.resolve());
    const { run } = actions({ openSysId });
    expect((await run('sysid.open', IDS.user, 'current')).close).toHaveBeenCalledOnce();
    expect(openSysId).toHaveBeenCalledWith(IDS.user, 'current');
  });

  it('reports an unexpected error instead of failing silently', async () => {
    const { run, toasts } = actions({ openSysId: () => Promise.reject(new Error('bug')) });
    const context = await run('sysid.open', IDS.user);
    expect(context.close).toHaveBeenCalled();
    expect(toasts.current()).toEqual({ kind: 'error', text: 'Something went wrong. Reload this page and try again.' });
  });
});

describe('commands that ask first', () => {
  it('opens cache.do only after yes', async () => {
    const yes = actions();
    await yes.run('command.clearCache');
    expect(yes.questions).toEqual([CLEAR_CACHE]);
    expect(yes.opened).toEqual([['/cache.do', 'new']]);
    const no = actions({ answer: false });
    const context = await no.run('command.clearCache');
    expect(no.opened).toEqual([]);
    expect(context.close).not.toHaveBeenCalled();
  });

  it('changes the timeout only after yes, and closes the palette when there is nothing to ask', async () => {
    const yes = actions({ settings: { instances: [{ alias: 'Mock', host: HOST, env: 'dev' }] } });
    await yes.run('command.extendTimeout');
    expect(yes.questions).toHaveLength(1);
    expect(yes.instance.options.timeoutMinutes).toBe('1440');
    expect(yes.toasts.current()?.text).toBe('Session timeout is now 1 day. It was 30 minutes.');

    const already = actions({ mock: { timeoutMinutes: '1440' } });
    const context = await already.run('command.extendTimeout');
    expect(already.questions).toEqual([]);
    expect(context.close).toHaveBeenCalled();
    expect(already.toasts.current()?.text).toBe('The session timeout is already 1 day.');

    const no = actions({ answer: false });
    expect((await no.run('command.extendTimeout')).close).not.toHaveBeenCalled();
    expect(no.instance.options.timeoutMinutes).toBe('30');
  });

  it('opens a team link, asking first when it has a question', async () => {
    const settings = {
      linkCommands: [
        { label: 'Team page', path: '/team.do' },
        { label: 'Rebuild index', path: '/rebuild.do', confirm: 'This runs for everyone.' },
      ],
    };
    const { run, opened, questions, toasts } = actions({ settings });
    await run('link.open', 'Team page');
    expect(questions).toEqual([]);
    await run('link.open', 'Rebuild index', 'current');
    expect(questions).toEqual([linkQuestion('Rebuild index', 'This runs for everyone.')]);
    expect(opened).toEqual([
      ['/team.do', 'new'],
      ['/rebuild.do', 'current'],
    ]);
    await run('link.open', 'Gone');
    expect(toasts.current()).toEqual({ kind: 'error', text: '"Gone" is no longer in the settings.' });
  });
});

describe('Refresh', () => {
  it('reloads the table list and the menu, and says how many it read', async () => {
    const { run, toasts, instance, store } = actions();
    await run('palette.refresh');
    expect(toasts.current()).toMatchObject({
      kind: 'info',
      text: `Reloaded ${instance.options.tables.length} tables and 4 menu pages.`,
    });
    expect((await store.getTables(HOST))?.tables).toHaveLength(instance.options.tables.length);
    expect((await store.getMenu(HOST))?.pages).toHaveLength(4);
  });

  it.each<[string, Partial<MockOptions>, RegExp]>([
    [
      'the tables',
      { forbidden: ['sys_db_object'] },
      /^The table list could not be read, so the palette uses \d+ common tables\. Your role cannot do this/,
    ],
    ['the menu', { forbidden: ['sys_app_module'] }, /^The tables were reloaded, but the menu could not be read\. Your role cannot do this/],
    ['anything, as the session has ended', { loggedIn: false }, /^Your ServiceNow session has expired\./],
  ])('says why when it cannot read %s', async (_, mock, text) => {
    const { run, toasts } = actions({ mock });
    await run('palette.refresh');
    expect(toasts.current()?.kind).toBe('error');
    expect(toasts.current()?.text).toMatch(text);
  });
});

it('has a handler for every action in the registry, and no other', () => {
  const handlers = createActions({
    origin: ORIGIN,
    client: setup().client,
    settings: () => Promise.resolve(defaultSettings()),
    toasts: createToastStore(),
    openTab: () => Promise.resolve(),
    openSysId: () => Promise.resolve(),
    copy: () => Promise.resolve(),
    refreshLists: () => Promise.reject(new Error('unused')),
    page: () => ({ kind: 'other' }),
    copyText: () => Promise.resolve(),
    showXml: () => Promise.resolve(),
    openCodeSearch: () => Promise.resolve(),
  });
  expect(Object.keys(handlers).sort()).toEqual(Object.keys(ACTIONS).sort());
});

describe('Code search', () => {
  it('opens the code search page, or says it could not', async () => {
    const openCodeSearch = vi.fn(() => Promise.resolve());
    const ok = actions({ openCodeSearch });
    const context = await ok.run('command.codeSearch');
    expect(context.close).toHaveBeenCalled();
    expect(openCodeSearch).toHaveBeenCalledTimes(1);
    expect(ok.toasts.current()).toBeNull();
    const failed = actions({ openCodeSearch: () => Promise.reject(new Error('No answer')) });
    await failed.run('command.codeSearch');
    expect(failed.toasts.current()).toEqual({
      kind: 'error',
      text: 'The code search page could not be opened. Reload this page and try again.',
    });
  });
});

describe('View XML', () => {
  const form: PageContext = { kind: 'form', table: 'incident', sysId: IDS.incident, open: vi.fn() };

  it('shows the record of the page, then takes away the waiting message', async () => {
    const shown: string[][] = [];
    let seen: unknown;
    const { run, toasts } = actions({
      page: () => form,
      showXml: (table, sysId) => {
        seen = toasts.current();
        shown.push([table, sysId]);
        return Promise.resolve();
      },
    });
    const context = await run('record.xml', IDS.incident);
    expect(context.close).toHaveBeenCalled();
    expect(seen).toEqual({ kind: 'info', text: 'Loading the XML.' });
    expect(shown).toEqual([['incident', IDS.incident]]);
    expect(toasts.current()).toBeNull();
  });

  it.each<[string, Error, string]>([
    ['not found', new RecordNotFound(), 'The record was not found, or your role cannot read it.'],
    ['expired', new SessionExpired(), 'Your ServiceNow session has expired. Log in and try again.'],
    ['unknown', new Error('The XML viewer did not load.'), 'Something went wrong. Reload this page and try again.'],
  ])('says why it failed: %s', async (_name, error, text) => {
    const { run, toasts } = actions({ page: () => form, showXml: () => Promise.reject(error) });
    await run('record.xml', IDS.incident);
    expect(toasts.current()).toEqual({ kind: 'error', text });
  });

  it('says so when the page no longer shows a record', async () => {
    const showXml = vi.fn(() => Promise.resolve());
    const { run, toasts } = actions({ showXml });
    await run('record.xml', IDS.incident);
    expect(showXml).not.toHaveBeenCalled();
    expect(toasts.current()).toEqual({ kind: 'error', text: 'This page no longer shows a record. Open the record, then try again.' });
  });
});

describe('list tools', () => {
  const list = (query = 'active=true') => {
    const open = vi.fn();
    return { page: { kind: 'list' as const, table: 'incident', query, open }, open };
  };

  it('"Filter this list" puts the list\'s query in the search box', async () => {
    const { page } = list();
    const { run } = actions({ page: () => page });
    const context = await run('list.filter', 'incident');
    expect(context.filter).toHaveBeenCalledExactlyOnceWith('incident', 'active=true');
    expect(context.close).not.toHaveBeenCalled();
  });

  it.each([
    ['active=true^priority=1', '/incident_list.do?sysparm_query=active%3Dtrue%5Epriority%3D1'],
    ['  priority=1  ', '/incident_list.do?sysparm_query=priority%3D1'],
    // A pasted list address: its query.
    [
      'https://mock.service-now.com/incident_list.do?sysparm_query=active%3Dfalse&sysparm_view=ess',
      '/incident_list.do?sysparm_query=active%3Dfalse',
    ],
    ['sysparm_query=state=2', '/incident_list.do?sysparm_query=state%3D2'],
    // Nothing: the whole list.
    ['', '/incident_list.do'],
  ])('Enter on "%s" loads %s where the list is', async (text, path) => {
    const { page, open } = list();
    const { run } = actions({ page: () => page });
    const context = await run('list.applyQuery', text);
    expect(open).toHaveBeenCalledExactlyOnceWith(path);
    expect(context.close).toHaveBeenCalled();
  });

  it('says so when the page no longer shows a list', async () => {
    const { run, toasts } = actions();
    const context = await run('list.filter', 'incident');
    expect(context.filter).not.toHaveBeenCalled();
    expect(toasts.current()).toEqual({ kind: 'error', text: 'This page no longer shows a list. Open the list, then try again.' });
    await run('list.applyQuery', 'active=true');
    expect(toasts.current()?.text).toBe('This page no longer shows a list. Open the list, then try again.');
  });

  it('"Copy current query" copies it, or says why it could not', async () => {
    const copied: string[] = [];
    const ok = actions({ copyText: (text) => Promise.resolve(void copied.push(text)) });
    await ok.run('list.copyQuery', 'active=true^priority=1');
    expect(copied).toEqual(['active=true^priority=1']);
    expect(ok.toasts.current()).toEqual({ kind: 'info', text: 'Query copied.', lifeMs: 5000 });
    const refused = actions({ copyText: () => Promise.reject(new Error('Document is not focused.')) });
    await refused.run('list.copyQuery', 'active=true');
    expect(refused.toasts.current()).toEqual({ kind: 'error', text: 'Could not copy. Click the page, then try again.' });
  });
});

describe('the palette control', () => {
  it('answers no when the palette is closed, during the question or before it', async () => {
    const control = createPaletteControl();
    control.open();
    const answer = control.ask(CLEAR_CACHE);
    expect(control.question()).toBe(CLEAR_CACHE);
    control.close();
    expect(await answer).toBe(false);
    expect(control.question()).toBeNull();

    expect(await control.ask(CLEAR_CACHE)).toBe(false);
    expect(control.isOpen()).toBe(false);
  });

  it('closes after yes, and goes back to the palette after no', async () => {
    const control = createPaletteControl();
    control.open();
    const yes = control.ask(CLEAR_CACHE);
    control.answer(true);
    expect(await yes).toBe(true);
    expect(control.isOpen()).toBe(false);

    control.open();
    const no = control.ask(CLEAR_CACHE);
    control.answer(false);
    expect(await no).toBe(false);
    expect(control.isOpen()).toBe(true);
    expect(control.question()).toBeNull();
  });

  it('drops an earlier question for a new one', async () => {
    const control = createPaletteControl();
    control.open();
    const first = control.ask(CLEAR_CACHE);
    const second = control.ask(linkQuestion('Rebuild index', 'Sure?'));
    expect(await first).toBe(false);
    control.answer(true);
    expect(await second).toBe(true);
  });
});

describe('what the palette shows', () => {
  const data = (changes: Partial<PaletteData> = {}, features: Partial<Settings['features']> = {}): PaletteData => {
    const settings = defaultSettings();
    return {
      settings: { ...settings, features: { ...settings.features, ...features } },
      env: 'dev',
      tables: [{ name: 'incident', label: 'Incident', parent: 'task' }],
      pages: [{ title: 'Incidents, open', path: '/incident_list.do?sysparm_query=active%3Dtrue', table: 'incident' }],
      unreadable: [],
      ...changes,
    };
  };
  const titles = (view: ReturnType<typeof paletteView>, query: string) => view.search(query).map((result) => result.title);

  it('follows the feature switches', () => {
    expect(titles(paletteView(data()), 'incident')).toEqual(['Incident', 'Incidents, open']);
    const off = paletteView(data({}, { tableSearch: false, shortcuts: false, sysId: false, recordNumber: false }));
    expect(titles(off, 'incident')).toEqual([]);
    expect(off.shortcuts).toEqual([]);
    expect(off.options).toEqual({ sysId: false, recordNumber: false, shortcuts: [] });
    expect(titles(off, 'stats')).toEqual(['Stats']);
  });

  it('leaves out shortcuts this instance cannot read, and Extend timeout on production', () => {
    const view = paletteView(data({ env: 'prod', unreadable: ['v_plugin'] }));
    expect(view.shortcuts.map((shortcut) => shortcut.key)).not.toContain('p');
    expect(titles(view, 'extend')).toEqual([]);
    expect(titles(paletteView(data()), 'extend')).toEqual(['Extend instance timeout to 1 day']);
  });

  it('keeps the latest data when two reloads overlap', async () => {
    const results = [data({ env: 'dev' }), data({ env: 'prod' })];
    const waits: Array<() => void> = [];
    const store = createDataStore(() => {
      const mine = results.shift() as PaletteData;
      return new Promise((resolve) => waits.push(() => resolve(mine)));
    });
    const first = store.reload();
    const second = store.reload();
    waits[1]?.();
    waits[0]?.();
    await Promise.all([first, second]);
    expect(store.current()?.env).toBe('prod');
  });
});
