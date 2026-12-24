import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Locator, Page, Worker } from '@playwright/test';
import type { browser } from 'wxt/browser';
import type { MockInstance } from '../mock/instance';
import { DEFAULT_SHORTCUTS, defaultSettings } from '@/core/settings';
import { HOST, IDS, ORIGIN, TOKEN } from '../mock/instance';
import type { OpenTab } from './fixtures';
import {
  HOME,
  SECOND_ORIGIN,
  chooseFile,
  dialog,
  expect,
  expectNewTab,
  extensionPage,
  listsLoaded,
  openInstance,
  resultRows,
  scriptEditor,
  searchBox,
  storeScripts,
  storeSettings,
  storedScripts,
  storedSettings,
  test,
  toast,
  typeScript,
} from './fixtures';

declare const chrome: typeof browser;

/** Rows for this phase and earlier ones must have a test here. A later row may have one already. */
const CURRENT_PHASE = 3;

interface Tools {
  home: Page;
  context: BrowserContext;
  worker: Worker;
  instance: MockInstance;
  second: MockInstance;
  toggle: (page: Page) => Promise<void>;
  fire: (event: 'shortcut' | 'icon', page: Page) => Promise<void>;
  tabs: () => Promise<OpenTab[]>;
  badge: (page: Page) => Promise<string>;
  /** This control's entry in ADDRESSES. */
  address: string;
}

const recordUrl = `${ORIGIN}/incident.do?sys_id=${IDS.incident}`;

async function openOptions({ context, fire, home }: Tools): Promise<Page> {
  const opened = context.waitForEvent('page');
  await fire('icon', home);
  const options = await opened;
  await expect(options.getByText(`Instance: ${HOST}`)).toBeVisible();
  return options;
}

async function runCheck(options: Page): Promise<void> {
  await options.getByRole('button', { name: 'Run check' }).click();
  await expect(options.getByRole('button', { name: 'Copy results' })).toBeVisible({ timeout: 20_000 });
}

/** Opens the incident record from the page's own button, then its XML panel (PLAN.md section 8.3). */
async function openXml({ home, fire }: Tools): Promise<Locator> {
  await openInstance(home, recordUrl);
  await home.locator('#page-button').focus();
  await fire('shortcut', home);
  await dialog(home).getByRole('button', { name: 'View XML', exact: true }).click();
  const panel = home.getByRole('complementary', { name: `XML of incident ${IDS.incident}` });
  await expect(panel.locator('.cm-content')).toContainText('Printer jammed');
  return panel;
}
const xmlText = (panel: Locator) => panel.getByRole('textbox', { name: 'XML of the incident record' });
const xmlSearch = (panel: Locator) => panel.getByRole('textbox', { name: 'Search the XML' });

/** Opens the code search page from the palette, as the user does (PLAN.md section 8.6). */
async function openCodeSearch({ home, context, toggle }: Tools): Promise<Page> {
  await toggle(home);
  await expect(dialog(home).getByRole('button', { name: 'Code search', exact: true })).toHaveCount(0);
  await searchBox(home).fill('code search');
  await expect(resultRows(home).first()).toContainText('Code search');
  await home.keyboard.press('Enter');
  await expect(dialog(home)).toHaveCount(0);
  const find = () => context.pages().find((page) => page.url().includes('/code-search.html?tab='));
  await expect.poll(() => find() !== undefined).toBe(true);
  const page = find() as Page;
  await expect(page.getByRole('textbox', { name: 'Search code' })).toBeFocused();
  return page;
}

/** The diff editor on the instance's `/diff-editor.do` address (PLAN.md section 8.7). */
async function openDiff({ home }: Tools): Promise<Locator> {
  await openInstance(home, `${ORIGIN}/diff-editor.do`);
  const editor = home.getByRole('main', { name: 'SuperNow diff editor' });
  await expect(editor.locator('.cm-mergeView')).toBeVisible();
  return editor;
}
const diffPane = (editor: Locator, side: 'Left' | 'Right') => editor.getByRole('textbox', { name: `${side} text` });

/** Pastes into a pane with Ctrl+V, as the page tells the user to. */
async function pasteInto(page: Page, editor: Locator, side: 'Left' | 'Right', text: string): Promise<void> {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await diffPane(editor, side).click();
  await page.keyboard.press('ControlOrMeta+V');
}

/** The background script page, with these scripts saved first (PLAN.md section 8.5). */
async function openScripts({ home, worker }: Tools, saved: Array<[string, string]> = []): Promise<Locator> {
  if (saved.length > 0) await storeScripts(worker, saved);
  await openInstance(home, `${ORIGIN}/sys.scripts.do`);
  return scriptEditor(home);
}
const scriptText = (editor: Locator) => editor.locator('.cm-content');
const scriptBox = (page: Page) => page.locator('textarea[name="script"]');

/** A link in Run check's "Check these by eye" list. */
const eyeCheck = (name: string) => async (tools: Tools) => {
  const options = await openOptions(tools);
  const before = await tools.tabs();
  await options.getByRole('link', { name, exact: true }).click();
  await expectNewTab(tools.tabs, before, ORIGIN + tools.address);
};

/** Opens the palette on the home page and types the text. */
async function type({ home, toggle }: Tools, text: string): Promise<void> {
  await home.bringToFront();
  await toggle(home);
  await searchBox(home).fill(text);
}

/** The table icon at this place, from the left, on the Incident row. */
const tableIcon = (place: number, name: string) => async (tools: Tools) => {
  await type(tools, 'incident');
  const icon = resultRows(tools.home).first().locator('.act button').nth(place);
  await expect(icon).toHaveAttribute('title', name);
  await expect(icon).toHaveAccessibleName(`${name}: Incident`);
  const before = await tools.tabs();
  await icon.click();
  await expect(dialog(tools.home)).toHaveCount(0);
  await expectNewTab(tools.tabs, before, ORIGIN + tools.address.replace('{t}', 'incident'));
};

/** A command in "Other useful commands". */
const command = (name: string) => async (tools: Tools) => {
  await tools.toggle(tools.home);
  const before = await tools.tabs();
  await dialog(tools.home).getByRole('button', { name, exact: true }).click();
  await expect(dialog(tools.home)).toHaveCount(0);
  await expectNewTab(tools.tabs, before, ORIGIN + tools.address);
};

type TestEvent = { dispatch: (...args: unknown[]) => void };

/** Fires Chrome's own event for Enter in the address bar after "hh", as if the user typed the text. */
async function addressBar({ worker, home }: Tools, text: string): Promise<void> {
  await home.bringToFront();
  await worker.evaluate((typed) => (chrome.omnibox.onInputEntered as unknown as TestEvent).dispatch(typed, 'newForegroundTab'), text);
}

/** A team settings file with one instance and one link command. */
const TEAM_FILE = {
  version: 1,
  instances: [{ alias: 'dev1', host: HOST, env: 'dev' }],
  linkCommands: [{ label: 'Logs', path: '/syslog_list.do' }],
};
/** What the extension saves for TEAM_FILE: the sections it leaves out get their defaults. */
const TEAM_SETTINGS = { ...defaultSettings(), ...TEAM_FILE };

/** The Options page in a new tab, in front. */
async function optionsPage({ context, worker }: Tools): Promise<Page> {
  const page = await extensionPage(context, worker, 'options.html');
  await expect(page.getByRole('region', { name: 'Features' })).toBeVisible();
  return page;
}

async function welcomePage({ context, worker }: Tools): Promise<Page> {
  const page = await extensionPage(context, worker, 'welcome.html');
  await expect(page.getByRole('heading', { name: "1. Import your team's settings" })).toBeVisible();
  return page;
}

const saveButton = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });

/** Saves the Options page and waits until it says so. */
async function save(page: Page): Promise<void> {
  await saveButton(page).click();
  await expect(page.getByText('Settings saved.', { exact: true })).toBeVisible();
  await expect(saveButton(page)).toHaveCount(0);
}

/** Chooses TEAM_FILE, or other text, with the page's "Import settings file" button. */
async function importFile(page: Page, text = JSON.stringify(TEAM_FILE)): Promise<void> {
  await chooseFile(page, () => page.getByRole('button', { name: 'Import settings file' }).click(), 'supernow-settings.json', text);
}

/** The preview TEAM_FILE shows against the default settings. */
async function expectTeamPreview(page: Page): Promise<void> {
  const preview = page.getByRole('group', { name: 'Import preview' });
  await expect(preview.getByRole('listitem')).toHaveText(['Instances: add dev1 (mock.service-now.com).', 'Link commands: add Logs.']);
  await expect(preview.getByRole('button')).toHaveText(['Apply', 'Cancel']);
}

/** A link to a saved instance opens it in a new tab next to the page. */
async function openSavedInstance(page: Page, tools: Tools, within: string): Promise<void> {
  await storeSettings(tools.worker, TEAM_SETTINGS);
  const link = page.getByRole('list', { name: 'Your instances' }).getByRole('link', { name: 'Open dev1', exact: true });
  await expect(page.getByRole('region', { name: within })).toContainText('Open dev1 mock.service-now.com, dev');
  await page.bringToFront();
  const before = await tools.tabs();
  await link.click();
  await expectNewTab(tools.tabs, before, tools.address.replace('{host}', HOST));
}

/** What these controls open. `{t}` is the row's table and `{host}` the instance. */
const ADDRESSES: Record<string, string> = {
  'Enter on a table result, or a click on it': '/{t}_list.do',
  'Table result, left icon (database): "Table definition"': '/sys_db_object.do?sysparm_query=name={t}',
  'Table result, middle icon (columns): "Form builder"': '/now/build/form/main/params/table/{t}/view/Default%20view/page/views',
  'Table result, right icon (gear): "Table configuration"': '/personalize_all.do?sysparm_rules_table={t}',
  'Background scripts': '/sys.scripts.do',
  'Diff editor': '/diff-editor.do',
  Stats: '/stats.do',
  'Cancel my transactions': '/transaction_cancelled.do?sysparm_direct=true',
  'Options: Stats link': '/stats.do',
  'Options: Form builder link': '/now/build/form/main/params/table/sys_user/view/Default%20view/page/views',
  'Options: Table definition link': '/sys_db_object.do?sysparm_query=name=sys_user',
  'Options: Table configuration link': '/personalize_all.do?sysparm_rules_table=sys_user',
  'Options: Cancel my transactions link': '/transaction_cancelled.do?sysparm_direct=true',
  'Options: "Open {alias}", shown in Run check when no instance is open': 'https://{host}/',
  'Welcome page: "Change the shortcut"': 'chrome://extensions/shortcuts',
  'Welcome page: "Open {alias}"': 'https://{host}/',
};

const CONTROLS: Record<string, (tools: Tools) => Promise<void>> = {
  'Option+Space (Mac), Ctrl+Shift+Space (Windows, Linux)': async ({ home, fire }) => {
    await fire('shortcut', home);
    await expect(dialog(home)).toBeVisible();
    await expect(searchBox(home)).toBeFocused();
    await fire('shortcut', home);
    await expect(dialog(home)).toHaveCount(0);
  },

  'The same shortcut on a page that is not ServiceNow': async ({ home, fire, badge }) => {
    await home.goto('about:blank');
    await fire('shortcut', home);
    await expect.poll(() => badge(home)).toBe('!');
    await expect.poll(() => badge(home)).toBe('');
  },

  'Esc, or a click outside the palette': async ({ home, toggle }) => {
    await toggle(home);
    await expect(dialog(home)).toBeVisible();
    await home.keyboard.press('Escape');
    await expect(dialog(home)).toHaveCount(0);

    await toggle(home);
    await dialog(home).click({ position: { x: 5, y: 5 } });
    await expect(dialog(home)).toBeVisible();
    await home.mouse.click(20, 600);
    await expect(dialog(home)).toHaveCount(0);
  },

  'Ctrl+Enter (Cmd+Enter on Mac)': async ({ home, toggle, tabs }) => {
    const before = await tabs();
    await toggle(home);
    await searchBox(home).fill(IDS.incident);
    await home.keyboard.press('Control+Enter');
    await expect(home).toHaveURL(recordUrl);
    expect(await tabs()).toHaveLength(before.length);

    await openInstance(home, HOME);
    await toggle(home);
    await searchBox(home).fill('incident');
    await home.keyboard.press('Control+Enter');
    await expect(home).toHaveURL(`${ORIGIN}/incident_list.do`);
    expect(await tabs()).toHaveLength(before.length);
  },

  'Refresh button': async (tools) => {
    const { home, worker, instance } = tools;
    await tools.toggle(home);
    await listsLoaded(worker, HOST);
    instance.options.tables.push({ name: 'u_zebra_crossing', label: 'Zebra Crossing', parent: '' });
    instance.options.menu.push({
      sys_id: '9'.repeat(32),
      title: 'Zebra Report',
      name: '',
      link_type: 'DIRECT',
      filter: '',
      query: 'zebra_report.do',
      active: 'true',
    });
    await searchBox(home).fill('zebra');
    await expect(dialog(home)).toContainText('No results found');
    await home.getByRole('button', { name: 'Refresh table and menu lists' }).click();
    await expect(toast(home)).toContainText(`Reloaded ${instance.options.tables.length} tables and 5 menu pages.`);
    await expect(resultRows(home).locator('strong')).toHaveText(['Zebra Crossing', 'Zebra Report']);
    await expect(searchBox(home)).toBeFocused();
  },

  'Enter on a table result, or a click on it': async (tools) => {
    const url = ORIGIN + tools.address.replace('{t}', 'incident');
    await type(tools, 'incident');
    await expect(resultRows(tools.home).first().locator('.text')).toHaveText('Incidentincident');
    let before = await tools.tabs();
    await tools.home.keyboard.press('Enter');
    await expect(dialog(tools.home)).toHaveCount(0);
    await expectNewTab(tools.tabs, before, url);

    await type(tools, 'incident_list.do?sysparm_query=active=true');
    before = await tools.tabs();
    await resultRows(tools.home).first().locator('.go').click();
    await expectNewTab(tools.tabs, before, url);
  },

  'Table result, left icon (database): "Table definition"': tableIcon(0, 'Table definition'),
  'Table result, middle icon (columns): "Form builder"': tableIcon(1, 'Form builder'),
  'Table result, right icon (gear): "Table configuration"': tableIcon(2, 'Table configuration'),

  'Menu page result': async (tools) => {
    const { home, tabs, worker } = tools;
    await tools.toggle(home);
    await listsLoaded(worker, HOST);
    await searchBox(home).fill('create new');
    let before = await tabs();
    await resultRows(home).first().locator('.go').click();
    await expect(dialog(home)).toHaveCount(0);
    await expectNewTab(tabs, before, `${ORIGIN}/incident.do?sys_id=-1`);

    await type(tools, 'open');
    const row = resultRows(home).filter({ hasText: 'incident_list.do?sysparm_query=active=true' });
    before = await tabs();
    await row.locator('.go').click();
    await expectNewTab(tabs, before, `${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue`);
  },

  'Record number + Enter': async (tools) => {
    await type(tools, ' inc0010001 ');
    const before = await tools.tabs();
    await tools.home.keyboard.press('Enter');
    await expectNewTab(tools.tabs, before, recordUrl);
    await expect(toast(tools.home)).toHaveCount(0);

    await type(tools, 'INC0099999');
    await tools.home.keyboard.press('Enter');
    await expect(tools.home.getByRole('alert')).toContainText('No record found for INC0099999.');
  },

  '"Copy link" on a record number result': async (tools) => {
    const { home } = tools;
    await type(tools, 'INC0010001');
    const before = await tools.tabs();
    await home.getByRole('button', { name: 'Copy link' }).click();
    await expect(toast(home)).toContainText('Link to INC0010001 copied.');
    await expect(dialog(home)).toHaveCount(0);
    const copied = await home.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const read = async (kind: string) => (await item?.getType(kind))?.text();
      return { html: await read('text/html'), text: await read('text/plain') };
    });
    expect(copied.text).toBe(`INC0010001: Printer jammed ${recordUrl}`);
    expect(copied.html).toContain(`<a href="${recordUrl}">INC0010001: Printer jammed</a>`);
    expect(await tools.tabs()).toEqual(before);
  },

  'Each table shortcut + Tab': async (tools) => {
    const { home, instance, tabs } = tools;
    await tools.toggle(home);
    await expect(resultRows(home)).toHaveCount(DEFAULT_SHORTCUTS.length);
    const badge = dialog(home).locator('.scope');
    for (const { key, label, table } of DEFAULT_SHORTCUTS) {
      await searchBox(home).fill(key);
      await home.keyboard.press('Tab');
      await expect(badge).toHaveText(label);
      await expect(searchBox(home)).toBeFocused();
      await expect(searchBox(home)).toHaveValue('');
      instance.log.length = 0;
      await searchBox(home).fill('mock');
      const asked = () =>
        instance.log.map((request) => new URL(request.url)).filter((url) => url.searchParams.get('sysparm_query')?.includes('LIKEmock'));
      await expect.poll(() => asked().map((url) => url.pathname)).toEqual([`/api/now/table/${table}`]);
      await searchBox(home).fill('');
      await home.keyboard.press('Backspace');
      await expect(badge).toHaveCount(0);
    }
    await searchBox(home).fill('si');
    await home.keyboard.press('Tab');
    await searchBox(home).fill('mockutils');
    await expect(resultRows(home).locator('strong')).toHaveText(['DateMockUtils', 'MockUtils']);
    const before = await tabs();
    await home.keyboard.press('ArrowDown');
    await home.keyboard.press('Enter');
    await expect(dialog(home)).toHaveCount(0);
    await expectNewTab(tabs, before, `${ORIGIN}/sys_script_include.do?sys_id=${IDS.scriptInclude}`);
  },

  'Background scripts': command('Background scripts'),
  'Diff editor': command('Diff editor'),
  Stats: command('Stats'),
  'Cancel my transactions': command('Cancel my transactions'),

  'Clear cache': async (tools) => {
    const { home, tabs } = tools;
    await tools.toggle(home);
    const button = dialog(home).getByRole('button', { name: 'Clear cache', exact: true });
    const before = await tabs();
    await button.click();
    await expect(dialog(home)).toContainText('It can slow the instance for everyone for a few minutes.');
    // Enter alone must not confirm.
    await home.keyboard.press('Enter');
    await expect(dialog(home)).toContainText('Clear the cache on this instance?');
    await home.getByRole('button', { name: 'Go back' }).click();
    await expect(button).toBeVisible();
    expect(await tabs()).toEqual(before);

    await button.click();
    await home.getByRole('button', { name: 'Yes, clear the cache' }).click();
    await expect(dialog(home)).toHaveCount(0);
    await expectNewTab(tabs, before, `${ORIGIN}/cache.do`);
  },

  'Extend instance timeout to 1 day': async (tools) => {
    const { home, instance, tabs } = tools;
    const writes = () => instance.log.filter((request) => request.method === 'PATCH');
    const before = await tabs();
    await tools.toggle(home);
    await dialog(home).getByRole('button', { name: 'Extend instance timeout to 1 day' }).click();
    await expect(dialog(home)).toContainText(`from 30 to 1440 minutes for everyone on ${HOST}`);
    await expect(dialog(home)).toContainText('This instance is not marked as development or test.');
    await home.keyboard.press('Enter');
    await expect(dialog(home)).toContainText('Extend the session timeout to 1 day?');
    expect(writes()).toEqual([]);
    await home.keyboard.press('ArrowDown');
    await home.keyboard.press('Enter');
    await expect(dialog(home)).toHaveCount(0);
    await expect(toast(home)).toContainText('Session timeout is now 1 day. It was 30 minutes.');
    expect(writes()).toHaveLength(1);
    expect(instance.options.timeoutMinutes).toBe('1440');
    expect(await tabs()).toEqual(before);
  },

  // Reported on a real instance: the REST change was refused for an admin (PLAN.md section 14).
  'Toast "Open the property", shown when the instance refuses the timeout change': async (tools) => {
    const { home, instance, tabs } = tools;
    instance.options.timeoutWrites = 'forbidden';
    await tools.toggle(home);
    await dialog(home).getByRole('button', { name: 'Extend instance timeout to 1 day' }).click();
    await expect(dialog(home)).toContainText('Extend the session timeout to 1 day?');
    await home.keyboard.press('ArrowDown');
    await home.keyboard.press('Enter');
    await expect(toast(home)).toContainText(
      'The instance refused the change (HTTP 403: Operation Failed). You can change glide.ui.session_timeout on its own form instead.',
    );
    expect(instance.options.timeoutMinutes).toBe('30');
    const before = await tabs();
    await toast(home).getByRole('button', { name: 'Open the property' }).click();
    await expect(toast(home)).toHaveCount(0);
    await expectNewTab(tabs, before, `${ORIGIN}/sys_properties.do?sys_id=${IDS.timeoutProperty}`);
  },

  'sys_id + Enter': async ({ home, toggle, tabs }) => {
    const before = await tabs();
    await toggle(home);
    await searchBox(home).fill(`  ${IDS.incident.toUpperCase()} `);
    await home.keyboard.press('Enter');
    await expect(dialog(home)).toHaveCount(0);
    await expectNewTab(tabs, before, recordUrl);
    await expect(toast(home)).toHaveCount(0);
  },

  'Click on the sys_id result': async ({ home, toggle, tabs }) => {
    const before = await tabs();
    await toggle(home);
    await searchBox(home).fill(IDS.incident);
    await home.getByRole('button', { name: 'Open the record with this sys_id' }).click();
    await expect(dialog(home)).toHaveCount(0);
    await expectNewTab(tabs, before, recordUrl);
  },

  'Toast close button': async ({ home, toggle }) => {
    await toggle(home);
    await searchBox(home).fill(IDS.missing);
    await home.keyboard.press('Enter');
    await expect(home.getByRole('alert')).toContainText('No record found for this sys_id.');
    await home.getByRole('button', { name: 'Close message' }).click();
    await expect(toast(home)).toHaveCount(0);
  },

  'Toast "Cancel search"': async ({ home, toggle, tabs, instance, worker }) => {
    // The table list downloads when the palette opens, and a cancelled search does not stop it.
    // Let it finish first, so that any request after the cancel would be the search's.
    await toggle(home);
    await home.keyboard.press('Escape');
    const stored = () => worker.evaluate(() => chrome.storage.local.get(null).then((items) => Object.keys(items)));
    await expect.poll(stored).toContain(`tables:${HOST}`);
    // Two groups run at once. Hold back both the first one and the one with the record.
    Object.assign(instance.options, { slowTables: ['u_filler_000', 'u_asset_audit'], slowMs: 1500 });
    const before = await tabs();
    await toggle(home);
    await searchBox(home).fill(IDS.customAsset);
    await home.keyboard.press('Enter');
    await expect(toast(home)).toContainText('Still searching. Checking all other tables.');
    await home.getByRole('button', { name: 'Cancel search' }).click();
    await expect(toast(home)).toHaveCount(0);
    const sent = instance.log.length;
    await home.waitForTimeout(2000);
    expect(instance.log).toHaveLength(sent);
    expect(await tabs()).toEqual(before);
    await expect(toast(home)).toHaveCount(0);
  },

  'Extension toolbar icon': async (tools) => {
    const before = await tools.tabs();
    const options = await openOptions(tools);
    await expectNewTab(tools.tabs, before, options.url());
    expect(options.url()).toMatch(/^chrome-extension:\/\/[a-z]+\/options\.html\?tab=\d+$/);
    await expect(options.getByRole('heading', { name: 'Run check' })).toBeVisible();
  },

  'Options: "Run check"': async (tools) => {
    const options = await openOptions(tools);
    await expect(options.getByRole('button', { name: 'Copy results' })).toHaveCount(0);
    await runCheck(options);
    const lines = options.getByRole('list', { name: 'Results' }).getByRole('listitem');
    // The shortcut line, 11 single checks and 8 table shortcuts.
    await expect(lines).toHaveCount(21);
    const failed = (await lines.allInnerTexts()).filter((line) => line.startsWith('Fail'));
    expect(failed).toEqual([]);
    await expect(lines.filter({ hasText: 'Full sys_id search time' })).toContainText('Lookups: GraphQL with "sys_id"; batch API works.');
    await expect(lines.filter({ hasText: 'Code search API' })).toContainText('in the shape SuperNow reads.');
  },

  'Options: "Copy results"': async (tools) => {
    const options = await openOptions(tools);
    await runCheck(options);
    await options.getByRole('button', { name: 'Copy results' }).click();
    await expect(options.getByRole('region', { name: 'Run check' }).getByRole('status')).toHaveText('Results copied.');
    // The Windows clipboard returns its own line endings.
    const copied = (await options.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n');
    expect(copied).toMatch(/^SuperNow: Run check results\n/);
    expect(copied).toContain('21 passed, 0 failed');
    expect(copied).toContain('PASS  Read sys_db_object: ');
    // The record number check must not report the number it looked up.
    for (const secret of [TOKEN, HOST, 'INC0010001', ...Object.values(IDS)]) expect(copied).not.toContain(secret);
  },

  'Options: "Instance" list, shown with two or more instances open': async (tools) => {
    const options = await openOptions(tools);
    const list = options.getByRole('combobox', { name: 'Instance', exact: true });
    await expect(list).toHaveCount(0);
    await openInstance(await tools.context.newPage(), `${SECOND_ORIGIN}/home.do`);
    await expect(list).toHaveValue(HOST);
    await list.selectOption(new URL(SECOND_ORIGIN).host);
    await expect(options.getByRole('link', { name: 'Stats' })).toHaveAttribute('href', `${SECOND_ORIGIN}/stats.do`);
    tools.instance.log.length = 0;
    tools.second.log.length = 0;
    await options.bringToFront();
    await runCheck(options);
    // Every check went to the chosen instance, and none to the other.
    expect(tools.instance.log).toEqual([]);
    const origins = new Set(tools.second.log.map((request) => new URL(request.url).origin));
    expect([...origins]).toEqual([SECOND_ORIGIN]);
  },

  'Options: Stats link': eyeCheck('Stats'),
  'Options: Form builder link': eyeCheck('Form builder'),
  'Options: Table definition link': eyeCheck('Table definition'),
  'Options: Table configuration link': eyeCheck('Table configuration'),
  'Options: Cancel my transactions link': eyeCheck('Cancel my transactions'),

  'Options: a feature switch, then "Save"': async (tools) => {
    const { home, worker } = tools;
    await type(tools, 'incident');
    await expect(resultRows(home).first().locator('strong')).toHaveText('Incident');
    await home.keyboard.press('Escape');
    const options = await optionsPage(tools);
    await options.getByRole('checkbox', { name: 'Table and page search' }).uncheck();
    await save(options);
    expect(await storedSettings(worker)).toEqual({ ...defaultSettings(), features: { ...defaultSettings().features, tableSearch: false } });
    // The open instance tab follows at once, without a reload.
    await type(tools, 'incident');
    await expect(dialog(home)).toContainText('No results found');
    await expect(resultRows(home)).toHaveCount(0);
  },

  'Options: "Add instance", "Add shortcut", "Add prefix" or "Add link command"': async (tools) => {
    const { home, worker } = tools;
    const options = await optionsPage(tools);
    const fill = async (values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values)) await options.getByRole('textbox', { name, exact: true }).fill(value);
    };
    await options.getByRole('button', { name: 'Add instance' }).click();
    await expect(options.getByRole('combobox', { name: 'Environment, instance 1' })).toHaveValue('dev');
    await fill({ 'Name, instance 1': 'dev1', 'Host, instance 1': HOST });
    await options.getByRole('button', { name: 'Add shortcut' }).click();
    await expect(options.getByRole('textbox', { name: 'Search fields, shortcut 9' })).toHaveValue('name');
    await fill({
      'Key, shortcut 9': 'inc',
      'Label, shortcut 9': 'Incidents',
      'Table, shortcut 9': 'incident',
      'Search fields, shortcut 9': 'number, short_description',
    });
    await options.getByRole('button', { name: 'Add prefix' }).click();
    await fill({ 'Prefix, prefix 2': 'CHG', 'Table, prefix 2': 'change_request' });
    await options.getByRole('button', { name: 'Add link command' }).click();
    await expect(options.getByRole('textbox', { name: 'Path, link command 1' })).toHaveValue('/');
    await fill({ 'Label, link command 1': 'Logs', 'Path, link command 1': '/syslog_list.do' });
    await save(options);
    expect(await storedSettings(worker)).toEqual({
      ...defaultSettings(),
      instances: [{ alias: 'dev1', host: HOST, env: 'dev' }],
      shortcuts: [
        ...DEFAULT_SHORTCUTS,
        { key: 'inc', label: 'Incidents', table: 'incident', searchFields: ['number', 'short_description'] },
      ],
      numberPrefixes: [
        { prefix: 'KB', table: 'kb_knowledge' },
        { prefix: 'CHG', table: 'change_request' },
      ],
      linkCommands: [{ label: 'Logs', path: '/syslog_list.do' }],
    });
    await home.bringToFront();
    await tools.toggle(home);
    await expect(dialog(home).getByRole('button', { name: 'Search Incidents' })).toBeVisible();
    await expect(dialog(home).getByRole('button', { name: 'Logs', exact: true })).toBeVisible();
  },

  'Options: "Remove" on a row': async (tools) => {
    const { home, worker } = tools;
    const options = await optionsPage(tools);
    await expect(options.getByRole('textbox', { name: 'Key, shortcut 6' })).toHaveValue('p');
    await options.getByRole('button', { name: 'Remove shortcut 6', exact: true }).click();
    // The rows below move up, with their own values.
    await expect(options.getByRole('textbox', { name: 'Key, shortcut 6' })).toHaveValue('uib');
    await expect(options.getByRole('textbox', { name: 'Key, shortcut 8' })).toHaveCount(0);
    await save(options);
    expect(await storedSettings(worker)).toEqual({ ...defaultSettings(), shortcuts: DEFAULT_SHORTCUTS.filter((item) => item.key !== 'p') });
    await home.bringToFront();
    await tools.toggle(home);
    await expect(dialog(home).getByRole('button', { name: 'Search UI Builder Pages' })).toBeVisible();
    await expect(dialog(home).getByRole('button', { name: 'Search Plugins' })).toHaveCount(0);
  },

  'Options: "Save", shown when something changed': async (tools) => {
    const { worker } = tools;
    const options = await optionsPage(tools);
    await expect(saveButton(options)).toHaveCount(0);
    await options.getByRole('button', { name: 'Add instance' }).click();
    await options.getByRole('textbox', { name: 'Host, instance 1', exact: true }).fill('example.com');
    await expect(options.getByText('You have changes that are not saved.')).toBeVisible();
    await saveButton(options).click();
    await expect(options.getByRole('alert')).toHaveText(
      'Not saved. Fix these first:' +
        'Instances, row 1, name: Use up to 32 letters, digits, - or _' +
        'Instances, row 1, host: Not a ServiceNow host, such as example.service-now.com',
    );
    expect(await storedSettings(worker)).toBeUndefined();
    await options.getByRole('textbox', { name: 'Name, instance 1', exact: true }).fill('dev1');
    await options.getByRole('textbox', { name: 'Host, instance 1', exact: true }).fill(HOST.toUpperCase());
    await save(options);
    await expect(options.getByRole('alert')).toHaveCount(0);
    // Saved as the check leaves it: host names in lower case.
    await expect(options.getByRole('textbox', { name: 'Host, instance 1', exact: true })).toHaveValue(HOST);
    expect(await storedSettings(worker)).toEqual({ ...defaultSettings(), instances: [{ alias: 'dev1', host: HOST, env: 'dev' }] });
  },

  'Options: "Undo changes", shown when something changed': async (tools) => {
    const options = await optionsPage(tools);
    const undo = options.getByRole('button', { name: 'Undo changes' });
    await expect(undo).toHaveCount(0);
    await options.getByRole('textbox', { name: 'Label, shortcut 1', exact: true }).fill('Properties');
    await options.getByRole('checkbox', { name: 'Open by sys_id' }).uncheck();
    await undo.click();
    await expect(options.getByRole('textbox', { name: 'Label, shortcut 1', exact: true })).toHaveValue('System Properties');
    await expect(options.getByRole('checkbox', { name: 'Open by sys_id' })).toBeChecked();
    await expect(options.getByText('Changes undone.', { exact: true })).toBeVisible();
    await expect(undo).toHaveCount(0);
    await expect(saveButton(options)).toHaveCount(0);
    expect(await storedSettings(tools.worker)).toBeUndefined();
  },

  'Options: "Import settings file"': async (tools) => {
    const options = await optionsPage(tools);
    await importFile(options, '{ "version": 1, "instances": [{ "alias": "x", "host": "example.com", "env": "live" }] }');
    await expect(options.getByRole('alert')).toHaveText(
      'supernow-settings.json cannot be imported:' +
        'Instances, row 1, host: Not a ServiceNow host, such as example.service-now.com' +
        'Instances, row 1, environment: Choose dev, test, prod or unknown',
    );
    await importFile(options, 'not json');
    await expect(options.getByRole('alert')).toHaveText('supernow-settings.json cannot be imported:The file is not valid JSON.');
    await importFile(options);
    await expectTeamPreview(options);
    await expect(options.getByRole('alert')).toHaveCount(0);
    expect(await storedSettings(tools.worker)).toBeUndefined();
  },

  'Options: import "Apply"': async (tools) => {
    const options = await optionsPage(tools);
    await importFile(options);
    await options.getByRole('group', { name: 'Import preview' }).getByRole('button', { name: 'Apply' }).click();
    await expect(options.getByText('Settings imported.', { exact: true })).toBeVisible();
    await expect(options.getByRole('group', { name: 'Import preview' })).toHaveCount(0);
    expect(await storedSettings(tools.worker)).toEqual(TEAM_SETTINGS);
    // The editors show the imported settings.
    await expect(options.getByRole('textbox', { name: 'Name, instance 1', exact: true })).toHaveValue('dev1');
    await expect(options.getByRole('textbox', { name: 'Label, link command 1', exact: true })).toHaveValue('Logs');
    // The same file again changes nothing.
    await importFile(options);
    await expect(options.getByText('supernow-settings.json holds the settings you already have, so nothing changed.')).toBeVisible();
  },

  'Options: import "Cancel"': async (tools) => {
    const options = await optionsPage(tools);
    await importFile(options);
    await options.getByRole('group', { name: 'Import preview' }).getByRole('button', { name: 'Cancel' }).click();
    await expect(options.getByRole('group', { name: 'Import preview' })).toHaveCount(0);
    await expect(options.getByText('Nothing was imported.', { exact: true })).toBeVisible();
    await expect(options.getByRole('textbox', { name: 'Name, instance 1', exact: true })).toHaveCount(0);
    expect(await storedSettings(tools.worker)).toBeUndefined();
  },

  'Options: "Export settings file"': async (tools) => {
    await storeSettings(tools.worker, TEAM_SETTINGS);
    const options = await optionsPage(tools);
    const exported = async () => {
      const download = options.waitForEvent('download');
      await options.getByRole('button', { name: 'Export settings file' }).click();
      const file = await download;
      expect(file.suggestedFilename()).toBe('supernow-settings.json');
      return readFileSync(await file.path(), 'utf8');
    };
    const saved = `${JSON.stringify(TEAM_SETTINGS, null, 2)}\n`;
    expect(await exported()).toBe(saved);
    await expect(options.getByText('Saved settings exported to supernow-settings.json.', { exact: true })).toBeVisible();
    // A change that is not saved is not exported.
    await options.getByRole('checkbox', { name: 'Table shortcuts' }).uncheck();
    expect(await exported()).toBe(saved);
  },

  'Options: "Reset to defaults"': async (tools) => {
    const changed = { ...TEAM_SETTINGS, features: { ...defaultSettings().features, sysId: false } };
    await storeSettings(tools.worker, changed);
    const options = await optionsPage(tools);
    const question = options.getByRole('group', { name: 'Reset' });
    await options.getByRole('button', { name: 'Reset to defaults' }).click();
    await expect(question).toContainText('Reset every setting to its default?');
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect(await storedSettings(tools.worker)).toEqual(changed);
    await options.getByRole('button', { name: 'Reset to defaults' }).click();
    await question.getByRole('button', { name: 'Yes, reset' }).click();
    await expect(options.getByText('Settings reset to the defaults.', { exact: true })).toBeVisible();
    expect(await storedSettings(tools.worker)).toEqual(defaultSettings());
    await expect(options.getByRole('checkbox', { name: 'Open by sys_id' })).toBeChecked();
    await expect(options.getByRole('textbox', { name: 'Name, instance 1', exact: true })).toHaveCount(0);
  },

  'Options: "Open {alias}", shown in Run check when no instance is open': async (tools) => {
    // No instance open: leave the instance page.
    await tools.home.goto('about:blank');
    const options = await optionsPage(tools);
    await expect(options.getByText('Open your ServiceNow instance in a tab and log in.')).toBeVisible();
    await openSavedInstance(options, tools, 'Run check');
    // Run check finds the tab by itself.
    await expect(options.getByText(`Instance: ${HOST}`)).toBeVisible();
    await expect(options.getByRole('list', { name: 'Your instances' })).toHaveCount(0);
  },

  'Welcome page: "Import settings file"': async (tools) => {
    const welcome = await welcomePage(tools);
    await importFile(welcome);
    await expectTeamPreview(welcome);
    await welcome.getByRole('button', { name: 'Apply' }).click();
    await expect(welcome.getByText('Settings imported.', { exact: true })).toBeVisible();
    expect(await storedSettings(tools.worker)).toEqual(TEAM_SETTINGS);
    // Step 3 now offers the imported instance.
    await expect(welcome.getByRole('link', { name: 'Open dev1', exact: true })).toBeVisible();
  },

  'Welcome page: "Change the shortcut"': async (tools) => {
    const welcome = await welcomePage(tools);
    await expect(welcome.getByRole('region', { name: '2. Check the keyboard shortcut' }).getByRole('status')).toHaveText(
      /^On a ServiceNow page, press .+ to open the palette\.$/,
    );
    // Without the "tabs" permission, chrome.tabs does not tell the address of a chrome:// page.
    const opened = tools.context.waitForEvent('page');
    await welcome.getByRole('button', { name: 'Change the shortcut' }).click();
    await expect(await opened).toHaveURL(tools.address);
  },

  'Welcome page: "Open {alias}"': async (tools) => {
    const welcome = await welcomePage(tools);
    await openSavedInstance(welcome, tools, '3. Open an instance and run the check');
  },

  'Address bar: "hh", a space, then an instance name and an optional table': async (tools) => {
    const { worker, tabs } = tools;
    await storeSettings(worker, TEAM_SETTINGS);
    // While typing, the saved instance is suggested, and the line under the address bar says what Enter opens.
    const suggested = await worker.evaluate(
      () =>
        new Promise((resolve) => {
          (chrome.omnibox.onInputChanged as unknown as TestEvent).dispatch('de incident', resolve);
        }),
    );
    expect(suggested).toEqual([
      { content: 'dev1 incident', description: '<match>dev1</match> <dim>mock.service-now.com, dev</dim> <dim>incident list</dim>' },
    ]);
    let before = await tabs();
    await addressBar(tools, 'dev1');
    await expectNewTab(tabs, before, `${ORIGIN}/`);
    before = await tabs();
    await addressBar(tools, 'DEV1 incident');
    await expectNewTab(tabs, before, `${ORIGIN}/incident_list.do`);
  },

  'Address bar: "hh" with a name that is no saved instance': async (tools) => {
    const { tabs, context, worker } = tools;
    let before = await tabs();
    // mock is the subdomain of the mock instance.
    await addressBar(tools, 'mock sys_user');
    await expectNewTab(tabs, before, `${ORIGIN}/sys_user_list.do`);
    before = await tabs();
    const optionsUrl = `chrome-extension://${new URL(worker.url()).host}/options.html#instances`;
    await addressBar(tools, 'not a name!');
    await expectNewTab(tabs, before, optionsUrl);
    // By its address: the tab opened before may reach Playwright later than this one.
    let options: Page | undefined;
    await expect.poll(() => (options = context.pages().find((page) => page.url() === optionsUrl)) !== undefined).toBe(true);
    await expect((options as Page).getByRole('heading', { name: 'Instances' })).toBeInViewport();
  },

  'Options: "Group tabs by instance" switch, then "Save"': async (tools) => {
    const { worker, context } = tools;
    await storeSettings(worker, TEAM_SETTINGS);
    /** Each open instance tab's address, with its group's name and colour. */
    const grouped = () =>
      worker.evaluate(async () => {
        const tabs = await chrome.tabs.query({ url: 'https://*.service-now.com/*' });
        return Promise.all(
          tabs.map(async (tab) => {
            const group = tab.groupId === -1 ? null : await chrome.tabGroups.get(tab.groupId);
            return [tab.url, group ? `${group.title} ${group.color}` : 'none'];
          }),
        );
      });
    // Off by default.
    expect(await grouped()).toEqual([[HOME, 'none']]);
    const options = await optionsPage(tools);
    await options.getByRole('checkbox', { name: 'Group tabs by instance' }).check();
    await save(options);
    // The tab that was already open is grouped, and so are new ones.
    await expect.poll(grouped).toEqual([[HOME, 'dev1 green']]);
    await openInstance(await context.newPage(), `${ORIGIN}/sys_user_list.do`);
    await openInstance(await context.newPage(), `${SECOND_ORIGIN}/home.do`);
    await expect.poll(grouped).toEqual([
      [HOME, 'dev1 green'],
      [`${ORIGIN}/sys_user_list.do`, 'dev1 green'],
      [`${SECOND_ORIGIN}/home.do`, 'second.mock grey'],
    ]);
    const groups = await worker.evaluate(() => chrome.tabGroups.query({}));
    expect(groups).toHaveLength(2);
  },

  'Palette: "Filter this list", shown only on a list page': async ({ home, fire, tabs }) => {
    const filter = dialog(home).getByRole('button', { name: 'Filter this list', exact: true });
    // Not on a page that shows no list.
    await fire('shortcut', home);
    await expect(dialog(home).getByRole('button', { name: 'Background scripts', exact: true })).toBeVisible();
    await expect(filter).toHaveCount(0);
    await home.keyboard.press('Escape');
    await openInstance(home, `${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue`);
    await fire('shortcut', home);
    await filter.click();
    await expect(dialog(home).locator('.scope')).toHaveText('Filter incident');
    await expect(searchBox(home)).toHaveValue('active=true');
    await expect(searchBox(home)).toBeFocused();
    await searchBox(home).fill('active=true^priority=1');
    const before = await tabs();
    await home.keyboard.press('Enter');
    await home.waitForURL(`${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue%5Epriority%3D1`);
    expect(await tabs()).toHaveLength(before.length);
  },

  'Palette: "Copy current query", shown only on a list page with a filter': async ({ home, fire }) => {
    const copy = dialog(home).getByRole('button', { name: 'Copy current query', exact: true });
    await openInstance(home, `${ORIGIN}/incident_list.do`);
    await fire('shortcut', home);
    await expect(dialog(home).getByRole('button', { name: 'Filter this list', exact: true })).toBeVisible();
    await expect(copy).toHaveCount(0);
    await home.keyboard.press('Escape');
    await openInstance(home, `${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue%5Epriority%3D1`);
    await fire('shortcut', home);
    await copy.click();
    await expect(toast(home)).toContainText('Query copied.');
    await expect(dialog(home)).toHaveCount(0);
    expect(await home.evaluate(() => navigator.clipboard.readText())).toBe('active=true^priority=1');
  },

  'Palette: "View XML", shown only on a record form': async (tools) => {
    const { home, fire } = tools;
    await fire('shortcut', home);
    await expect(dialog(home).getByRole('button', { name: 'Background scripts', exact: true })).toBeVisible();
    await expect(dialog(home).getByRole('button', { name: 'View XML', exact: true })).toHaveCount(0);
    await home.keyboard.press('Escape');
    const panel = await openXml(tools);
    await expect(dialog(home)).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'incident' })).toBeVisible();
    await expect(panel.getByText(`From /incident.do?XML&sys_id=${IDS.incident}`)).toBeVisible();
    // Sent on one line, shown one element to a line.
    await expect(panel.locator('.cm-line').filter({ hasText: '<short_description>Printer jammed</short_description>' })).toHaveCount(1);
    await expect(xmlText(panel)).toBeFocused();
  },

  'XML panel: search box, then Enter or Shift+Enter': async (tools) => {
    const panel = await openXml(tools);
    const count = panel.locator('.xml-count');
    await xmlSearch(panel).fill('SYS_ID');
    await expect(count).toHaveText('1 of 2');
    await expect(panel.locator('.sn-match')).toHaveText(['sys_id', 'sys_id']);
    await expect(panel.locator('.sn-match.current')).toHaveCount(1);
    await xmlSearch(panel).press('Enter');
    await expect(count).toHaveText('2 of 2');
    await xmlSearch(panel).press('Enter');
    await expect(count).toHaveText('1 of 2');
    await xmlSearch(panel).press('Shift+Enter');
    await expect(count).toHaveText('2 of 2');
    await xmlSearch(panel).fill('no such text');
    await expect(count).toHaveText('No matches');
    await expect(panel.locator('.sn-match')).toHaveCount(0);
  },

  'XML panel: Ctrl+F (Cmd+F on Mac)': async (tools) => {
    const panel = await openXml(tools);
    await expect(xmlText(panel)).toBeFocused();
    await tools.home.keyboard.press('Control+f');
    await expect(xmlSearch(panel)).toBeFocused();
  },

  'XML panel: "Copy"': async (tools) => {
    const panel = await openXml(tools);
    await panel.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(panel.getByText('XML copied.')).toBeVisible();
    // Windows gives plain text back with CR LF line ends.
    expect((await tools.home.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/)).toEqual([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<xml>',
      '  <incident>',
      `    <caller_id>${IDS.user}</caller_id>`,
      '    <number>INC0010001</number>',
      '    <short_description>Printer jammed</short_description>',
      `    <sys_id>${IDS.incident}</sys_id>`,
      '  </incident>',
      '</xml>',
    ]);
  },

  'XML panel: close button, or Esc': async (tools) => {
    const { home } = tools;
    let panel = await openXml(tools);
    await home.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(home.locator('#page-button')).toBeFocused();
    panel = await openXml(tools);
    await panel.getByRole('button', { name: 'Close XML' }).click();
    await expect(panel).toHaveCount(0);
    await expect(home.locator('#page-button')).toBeFocused();
  },

  'XML panel: a 32-character id, clicked or Enter on it': async (tools) => {
    const { home, tabs } = tools;
    const panel = await openXml(tools);
    const userUrl = `${ORIGIN}/sys_user.do?sys_id=${IDS.user}`;
    // Another record: the sys_id search finds its table.
    let before = await tabs();
    await panel.locator('.sn-id', { hasText: IDS.user }).click();
    await expectNewTab(tabs, before, userUrl);
    // The record's own id opens it at once.
    await home.bringToFront();
    before = await tabs();
    await panel.locator('.sn-id', { hasText: IDS.incident }).click();
    await expectNewTab(tabs, before, recordUrl);
    // From the keyboard: find it, go into the text, press Enter.
    await home.bringToFront();
    await xmlSearch(panel).fill(IDS.user.slice(0, 6));
    await expect(panel.locator('.xml-count')).toHaveText('1 of 1');
    await xmlSearch(panel).press('Tab');
    await expect(xmlText(panel)).toBeFocused();
    before = await tabs();
    await home.keyboard.press('Enter');
    await expectNewTab(tabs, before, userUrl);
  },

  'Script editor: "Saved scripts" list, shown when a script is saved': async (tools) => {
    const { home, worker } = tools;
    const editor = await openScripts(tools);
    const list = editor.getByRole('combobox', { name: 'Saved scripts' });
    await expect(list).toHaveCount(0);
    // A script saved in another tab shows at once.
    await storeScripts(worker, [['Count users', 'gs.info(1);']]);
    await expect(list).toBeVisible();
    await typeScript(editor, 'var unsaved;');
    await list.selectOption('Count users');
    await expect(editor.getByRole('group', { name: 'Question' })).toContainText(
      'The script in the editor is not saved. Open Count users in its place?',
    );
    await editor.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(scriptText(editor)).toHaveText('gs.info(1);');
    await expect(scriptBox(home)).toHaveValue('gs.info(1);');
    // Its text is saved, so this does not ask.
    await list.selectOption('New script');
    await expect(editor.getByRole('status')).toHaveText('New script.');
    await expect(scriptText(editor)).toHaveText('');
    await expect(scriptBox(home)).toHaveValue('');
  },

  'Script editor: "Save"': async (tools) => {
    const { worker } = tools;
    const editor = await openScripts(tools, [['Other', 'old();']]);
    await typeScript(editor, 'gs.info(1);');
    const name = editor.getByRole('textbox', { name: 'Script name' });
    const save = editor.getByRole('button', { name: 'Save', exact: true });
    await name.fill('Count users');
    await save.click();
    await expect(editor.getByRole('status')).toHaveText('Saved as Count users.');
    expect(await storedScripts(worker)).toEqual([
      ['Count users', 'gs.info(1);'],
      ['Other', 'old();'],
    ]);
    // Another script's name: asks first.
    await name.fill('Other');
    await save.click();
    await expect(editor.getByRole('group', { name: 'Question' })).toContainText('A saved script is already called Other. Replace it?');
    await editor.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(editor.getByRole('status')).toHaveText('Saved as Other.');
    expect(await storedScripts(worker)).toEqual([
      ['Count users', 'gs.info(1);'],
      ['Other', 'gs.info(1);'],
    ]);
  },

  'Script editor: "Rename", shown when a saved script is open and its name is changed': async (tools) => {
    const { worker } = tools;
    const editor = await openScripts(tools, [['A', 'a();']]);
    const rename = editor.getByRole('button', { name: 'Rename', exact: true });
    await editor.getByRole('combobox', { name: 'Saved scripts' }).selectOption('A');
    await expect(rename).toHaveCount(0);
    await editor.getByRole('textbox', { name: 'Script name' }).fill('B');
    await rename.click();
    await expect(editor.getByRole('status')).toHaveText('Renamed to B.');
    expect(await storedScripts(worker)).toEqual([['B', 'a();']]);
    await expect(rename).toHaveCount(0);
  },

  'Script editor: "Delete", shown when a saved script is open': async (tools) => {
    const { worker } = tools;
    const editor = await openScripts(tools, [['A', 'a();']]);
    const remove = editor.getByRole('button', { name: 'Delete', exact: true });
    await expect(remove).toHaveCount(0);
    await editor.getByRole('combobox', { name: 'Saved scripts' }).selectOption('A');
    await remove.click();
    await expect(editor.getByRole('group', { name: 'Question' })).toContainText('Delete the saved script A? The editor keeps its text.');
    await editor.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(editor.getByRole('status')).toHaveText('Deleted A.');
    expect(await storedScripts(worker)).toEqual([]);
    await expect(scriptText(editor)).toHaveText('a();');
    await expect(remove).toHaveCount(0);
  },

  '"Code search" (typed; no button)': async (tools) => {
    const { worker, tabs } = tools;
    const before = await tabs();
    const homeTab = await worker.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]?.id, HOME);
    const page = await openCodeSearch(tools);
    await expectNewTab(tabs, before, `chrome-extension://${new URL(worker.url()).host}/code-search.html?tab=${homeTab}`);
    await expect(page.getByText(`Searches the scripts of ${HOST}.`)).toBeVisible();
  },

  'Code search page: search box, then Enter': async (tools) => {
    const page = await openCodeSearch(tools);
    tools.instance.log.length = 0;
    await page.getByRole('textbox', { name: 'Search code' }).fill('GlideRecord');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toHaveText(['2 records match "GlideRecord".', "Found with ServiceNow's code search."].join(''));
    await expect(page.locator('.hits h3')).toHaveText(['MockUtils Script Include', 'Mock close rule Business Rule']);
    await expect(page.locator('.lines li')).toHaveText(['4var gr = new GlideRecord(table);', "2var gr = new GlideRecord('task');"]);
    await expect(page.locator('mark')).toHaveText(['GlideRecord', 'GlideRecord']);
    const asked = tools.instance
      .api('/api/sn_codesearch/code_search/search')
      .map((request) => new URL(request.url).searchParams.get('term'));
    expect(asked).toEqual(['GlideRecord']);
  },

  "Code search page: a record's name": async (tools) => {
    const page = await openCodeSearch(tools);
    await page.getByRole('textbox', { name: 'Search code' }).fill('GlideRecord');
    await page.keyboard.press('Enter');
    const before = await tools.tabs();
    await page.getByRole('link', { name: 'MockUtils' }).click();
    await expectNewTab(tools.tabs, before, `${ORIGIN}/sys_script_include.do?sys_id=${IDS.scriptInclude}`);
  },

  'Diff editor page: sys_id box above a pane, then Enter': async (tools) => {
    const editor = await openDiff(tools);
    const right = editor.getByRole('textbox', { name: 'Right sys_id' });
    await right.fill(IDS.scriptInclude);
    await right.press('Enter');
    await expect(editor.getByRole('status')).toHaveText('The right pane has the script of MockUtils (sys_script_include).');
    await expect(diffPane(editor, 'Right').locator('.cm-line').first()).toHaveText('var MockUtils = Class.create();');
    await expect(diffPane(editor, 'Left')).toHaveText('');
    const left = editor.getByRole('textbox', { name: 'Left sys_id' });
    await left.fill('123');
    await left.press('Enter');
    await expect(editor.getByRole('status')).toHaveText('Type the 32-character sys_id of a record, then press Enter.');
  },

  'Diff editor page: "Swap"': async (tools) => {
    const editor = await openDiff(tools);
    await pasteInto(tools.home, editor, 'Left', 'a();');
    await pasteInto(tools.home, editor, 'Right', 'b();');
    await editor.getByRole('textbox', { name: 'Left sys_id' }).fill(IDS.incident);
    await editor.getByRole('button', { name: 'Swap', exact: true }).click();
    await expect(diffPane(editor, 'Left')).toHaveText('b();');
    await expect(diffPane(editor, 'Right')).toHaveText('a();');
    await expect(editor.getByRole('textbox', { name: 'Left sys_id' })).toHaveValue('');
    await expect(editor.getByRole('textbox', { name: 'Right sys_id' })).toHaveValue(IDS.incident);
    await expect(editor.getByRole('status')).toHaveText('Swapped the panes.');
  },

  'Diff editor page: "Clear"': async (tools) => {
    const editor = await openDiff(tools);
    await pasteInto(tools.home, editor, 'Left', 'a();');
    await pasteInto(tools.home, editor, 'Right', 'b();');
    await editor.getByRole('textbox', { name: 'Right sys_id' }).fill(IDS.incident);
    await editor.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(diffPane(editor, 'Left')).toHaveText('');
    await expect(diffPane(editor, 'Right')).toHaveText('');
    await expect(editor.getByRole('textbox', { name: 'Right sys_id' })).toHaveValue('');
    await expect(editor.getByRole('status')).toHaveText('Cleared both panes. Press Ctrl+Z in a pane to get its text back.');
    // Undo in a pane brings its text back, as the message says.
    await diffPane(editor, 'Left').click();
    await tools.home.keyboard.press('ControlOrMeta+Z');
    await expect(diffPane(editor, 'Left')).toHaveText('a();');
  },

  'Diff editor page: "Copy" above a pane': async (tools) => {
    const { home } = tools;
    const editor = await openDiff(tools);
    await pasteInto(home, editor, 'Left', 'left();');
    await pasteInto(home, editor, 'Right', 'right();');
    await home.evaluate(() => navigator.clipboard.writeText(''));
    await editor.getByRole('button', { name: 'Copy the left pane' }).click();
    await expect(editor.getByRole('status')).toHaveText('Copied the left pane.');
    expect(await home.evaluate(() => navigator.clipboard.readText())).toBe('left();');
    await editor.getByRole('button', { name: 'Copy the right pane' }).click();
    await expect(editor.getByRole('status')).toHaveText('Copied the right pane.');
    expect(await home.evaluate(() => navigator.clipboard.readText())).toBe('right();');
  },

  'Welcome page: "Open Options"': async (tools) => {
    const welcome = await welcomePage(tools);
    await welcome.bringToFront();
    const before = await tools.tabs();
    await welcome.getByRole('link', { name: 'Open Options' }).click();
    await expectNewTab(tools.tabs, before, welcome.url().replace('welcome.html', 'options.html'));
  },
};

test.describe('control inventory', () => {
  for (const [control, use] of Object.entries(CONTROLS)) {
    test(control, async ({ home, context, worker, instance, second, toggle, fire, tabs, badge, outside }) => {
      expect(home.url()).toBe(HOME);
      await use({ home, context, worker, instance, second, toggle, fire, tabs, badge, address: ADDRESSES[control] ?? '' });
      expect(outside).toEqual([]);
    });
  }
});

/** The build plan is not in the repository, so only its owner's computer can compare the two. */
const PLAN = join(import.meta.dirname, '../../PLAN.md');

// Runs without a browser.
test('the tested controls and their addresses are those in PLAN.md section 2', () => {
  test.skip(!existsSync(PLAN), 'PLAN.md is not on this computer.');
  const section = readFileSync(PLAN, 'utf8').split('### Control inventory')[1]?.split('\n---')[0] ?? '';
  const rows = section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
    .map(([control = '', result = '', phase = '']) => ({ control, result, phase: Number.parseInt(phase, 10) }))
    .filter((row) => row.phase <= CURRENT_PHASE || row.control in CONTROLS);
  expect(Object.keys(CONTROLS).sort()).toEqual(rows.map((row) => row.control).sort());
  const planned = rows.filter((row) => row.control in ADDRESSES).map((row) => [row.control, row.result.replaceAll('`', '')]);
  expect(ADDRESSES).toEqual(Object.fromEntries(planned));
});
