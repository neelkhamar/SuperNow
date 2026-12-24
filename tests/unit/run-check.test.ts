import { describe, expect, it } from 'vitest';
import type { TokenResult } from '@/core/servicenow/token';
import type { Shortcut } from '@/core/settings';
import { DEFAULT_SHORTCUTS } from '@/core/settings';
import { createChecks } from '@/features/run-check/checks';
import { pageType, reportText } from '@/features/run-check/report';
import { STEPS } from '@/features/run-check/steps';
import { cleanMessage } from '@/features/run-check/text';
import type { MockOptions } from '../mock/instance';
import { HOST, IDS, ORIGIN, TOKEN, mockOptions } from '../mock/instance';
import { setup } from './helpers';

const found: TokenResult = { token: TOKEN, source: 'top page' };

function checks(changes: Partial<MockOptions> = {}, token = found, searchLimitMs?: number, shortcuts: Shortcut[] = DEFAULT_SHORTCUTS) {
  const parts = setup(changes);
  const run = createChecks({
    client: parts.client,
    search: parts.search,
    readToken: () => Promise.resolve(token),
    refreshTables: () => parts.tables.refresh(),
    shortcuts: () => Promise.resolve(shortcuts),
    rememberTables: (tables) => parts.store.markTables(HOST, tables),
    ...(searchLimitMs ? { searchLimitMs } : {}),
  });
  return { ...parts, run, one: async (name: string) => (await run(name))[0] };
}

describe('checks', () => {
  it('all pass on a healthy instance, only read, and reveal nothing private', async () => {
    const { run, instance } = checks();
    const lines = (await Promise.all(STEPS.map((step) => run(step.name)))).flat();
    expect(lines.filter((line) => line.status === 'fail')).toEqual([]);
    expect(lines).toHaveLength(STEPS.length - 1 + 8);

    const text = reportText({ ranAt: 'now', extensionVersion: '1', chromeVersion: '1', pageType: 'Classic', lines });
    for (const secret of [TOKEN, HOST, ...Object.values(IDS)]) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/[0-9a-f]{32}/i);

    const posts = instance.log.filter((request) => request.method !== 'GET').map((request) => new URL(request.url).pathname);
    expect(new Set(posts)).toEqual(new Set(['/api/now/graphql', '/api/now/v1/batch']));
    expect(instance.log.some((request) => /cache\.do|transaction_cancelled/.test(request.url))).toBe(false);
  });

  it('reports table counts and search details', async () => {
    const { one } = checks();
    const { tables } = mockOptions();
    const bases = tables.filter((table) => table.parent === '').length;
    expect((await one('tables'))?.detail).toMatch(new RegExp(`^${tables.length} tables, ${bases} base tables, read in [\\d.]+ s\\.$`));
    const search = (await one('search'))?.detail;
    expect(search).toMatch(
      /^A record that exists opened in [\d.]+ s\. An id that does not exist: every table checked in [\d.]+ s \(first look [\d.]+ s\)\./,
    );
    expect(search).toContain('Lookups: GraphQL with "sys_id"; batch API works.');
    expect(search).toContain(`Base tables: ${bases}.`);
    expect(search).toContain('Tables skipped: 0.');
    expect(search).toMatch(/Tables checked: \d+\. Requests for groups of tables: \d+, the largest for \d+ tables, 0 failed\./);
    expect(search).toMatch(/two at once [\d.]+ s: the instance answers them (at the same time|one after the other)\.$/);
    expect((await one('menu'))?.detail).toBe(
      '5 active menu items. Link types: LIST 2, NEW 1, DIRECT 1, HOMEPAGE 1. List items: 2, 1 with a filter and 0 with arguments. Pages the palette can open: 4.',
    );
    expect((await one('recordNumber'))?.detail).toMatch(
      /^A task was found by its number in [\d.]+ s, and opens in the form of its own class, incident\.$/,
    );
    expect((await one('timeout'))?.detail).toBe('Current value: 30 minutes.');
    expect((await one('codeSearch'))?.detail).toMatch(/^Answered in [\d.]+ s, in the shape SuperNow reads\.$/);
    expect((await one('scriptsPage'))?.detail).toBe('The page has a box named "script" in its form, so the script editor can appear.');
    expect((await one('diffPage'))?.detail).toBe(
      'The address gives a "not found" page (HTTP 404), so the diff editor draws there. The page carries the session token, so records can be loaded by sys_id.',
    );
  });

  it.each<[string, Partial<MockOptions>, string]>([
    ['session', { loggedIn: false }, 'You are logged out'],
    ['tables', { forbidden: ['sys_db_object'] }, 'common tables only'],
    ['menu', { hidden: ['sys_app_module'] }, 'returned no rows'],
    ['menu', { forbidden: ['sys_app_module'] }, 'HTTP 403'],
    ['graphql', { graphql: 'missing' }, 'HTTP 404'],
    ['graphql', { graphql: 'ignores-argument' }, 'wrong counts (1 for a real id, 1 for an unused id)'],
    ['graphql', { hidden: ['sys_db_object', 'sys_user', 'sys_choice'] }, 'Not tested'],
    ['batch', { batch: 'missing' }, 'HTTP 404'],
    ['recordNumber', { fields: {} }, 'No task with a number was returned'],
    ['recordNumber', { forbidden: ['task'] }, 'HTTP 403'],
    ['xml', { xml: 'missing' }, 'HTTP 404'],
    ['codeSearch', { codeSearch: false }, 'HTTP 400'],
    [
      'codeSearch',
      { codeSearch: 'other-shape' },
      'but not in the shape SuperNow reads, so code search searches the script tables instead.',
    ],
    ['scriptsPage', { scriptBox: false }, 'No box named "script" was found in a form on the page, so the script editor will not appear.'],
    [
      'diffPage',
      { diffEditorPage: 'exists' },
      'A page answered at this address (HTTP 200), so it may be a real ServiceNow page. The diff editor covers it.',
    ],
    [
      'diffPage',
      { tokenPlace: 'gsft_main' },
      'The page does not carry the session token, so records cannot be loaded by sys_id there. Pasting still works.',
    ],
    ['timeout', { timeoutMinutes: null }, 'this property was not returned'],
    ['timeout', { timeoutMinutes: 'x' }, 'not a number'],
  ])('%s fails with a reason: %j', async (name, changes, reason) => {
    const line = await checks(changes).one(name);
    expect(line?.status).toBe('fail');
    expect(line?.detail).toContain(reason);
  });

  it('fails without a token', async () => {
    expect(await checks({}, { token: null, source: null }).one('session')).toMatchObject({ status: 'fail' });
  });

  it('names the GraphQL form and XML address that work', async () => {
    expect((await checks({ graphql: 'queryConditions' }).one('graphql'))?.detail).toContain('"queryConditions" argument works');
    expect((await checks({ batch: 'plain' }).one('batch'))?.detail).toContain('Bodies are plain.');
    expect((await checks({ xml: 'sys_id-first' }).one('xml'))?.detail).toContain('"?sys_id=…&XML" returned the record');
  });

  it('gives each table shortcut its own line, and keeps which tables the palette must hide', async () => {
    const { run, store } = checks({ forbidden: ['v_plugin'], hidden: ['sys_ux_macroponent'] });
    await store.markTables(HOST, { readable: [], unreadable: ['sys_script'] });
    const lines = await run('shortcuts');
    expect(lines.map((line) => [line.label, line.status])).toEqual([
      ['Shortcut "sp": sys_properties', 'pass'],
      ['Shortcut "si": sys_script_include', 'pass'],
      ['Shortcut "csi": sys_ux_client_script_include', 'pass'],
      ['Shortcut "fs": sys_script_fix', 'pass'],
      ['Shortcut "br": sys_script', 'pass'],
      ['Shortcut "p": v_plugin', 'fail'],
      ['Shortcut "uib": sys_ux_macroponent', 'fail'],
      ['Shortcut "db": sys_ux_data_broker', 'pass'],
    ]);
    expect(lines[5]?.detail).toBe('Your role cannot read this (HTTP 403). The palette hides this shortcut on this instance.');
    expect(lines[6]?.detail).toBe(
      'The table answered but returned no row. It is empty, or your role cannot see its records. The palette hides this shortcut on this instance.',
    );
    expect((await store.getUnreadable(HOST)).sort()).toEqual(['sys_ux_macroponent', 'v_plugin']);
  });

  it('checks the shortcuts in the settings, and hides none for a lost connection', async () => {
    const own: Shortcut = { key: 'ci', label: 'Configuration Items', table: 'cmdb_ci', searchFields: ['name'] };
    const { run, store, instance } = checks({}, found, undefined, [own]);
    instance.offline = true;
    const lines = await run('shortcuts');
    expect(lines.map((line) => [line.label, line.status])).toEqual([['Shortcut "ci": cmdb_ci', 'fail']]);
    expect(lines[0]?.detail).not.toContain('hides');
    expect(await store.getUnreadable(HOST)).toEqual([]);
  });

  it('stops a full search that takes too long, and still reports what it did', async () => {
    const line = await checks({ slowTables: ['u_filler_000'], slowMs: 5000 }, found, 300).one('search');
    expect(line).toMatchObject({ status: 'fail', detail: expect.stringContaining('stopped after 0.3 s') as string });
    expect(line?.detail).toContain('Lookups: GraphQL');
  });

  it('says so when no request could ask about a group of tables', async () => {
    const search = (await checks({ graphql: 'missing', batch: 'missing' }).one('search'))?.detail;
    expect(search).toContain('Lookups: GraphQL cannot be used; batch API cannot be used.');
    expect(search).toContain('Requests for groups of tables: none.');
    expect(search).toContain('Tables skipped: 0.');
  });

  it('refuses an unknown check', async () => {
    await expect(checks().run('nope')).rejects.toThrow('Unknown check');
  });
});

it('cleans messages from the instance', () => {
  expect(cleanMessage(`No ${IDS.user} for a.person@example.com at ${HOST}`)).toBe('No [id] for [email] at [host]');
  expect(cleanMessage('x '.repeat(200)).length).toBeLessThanOrEqual(161);
});

it('names the kind of page', () => {
  expect(pageType(`${ORIGIN}/now/nav/ui/home`)).toBe('Next Experience');
  expect(pageType(`${ORIGIN}/nav_to.do?uri=x`)).toBe('Classic');
});
