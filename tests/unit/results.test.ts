import { describe, expect, it } from 'vitest';
import type { MenuPage } from '@/core/servicenow/menu';
import type { TableInfo } from '@/core/servicenow/tables';
import { DEFAULT_SHORTCUTS } from '@/core/settings';
import type { Result, SearchData, Typed, TypedOptions } from '@/features/palette/results';
import type { PageContext } from '@/features/palette/page-context';
import {
  MAX_RESULTS,
  createSearch,
  enterAction,
  normalize,
  pageCommands,
  paletteCommands,
  readTyped,
  typedResults,
} from '@/features/palette/results';
import { IDS } from '../mock/instance';

const all: TypedOptions = { sysId: true, recordNumber: true, shortcuts: DEFAULT_SHORTCUTS };
const table = (name: string, label: string): TableInfo => ({ name, label, parent: '' });

const tables = [
  table('incident', 'Incident'),
  table('incident_task', 'Incident Task'),
  table('u_old_incident_log', 'Old Incident Log'),
  table('sys_user', 'User'),
  table('sys_properties', 'System Property'),
];
const pages: MenuPage[] = [
  { title: 'Open', path: '/incident_list.do?sysparm_query=active%3Dtrue', table: 'incident' },
  { title: 'Create New', path: '/incident.do?sys_id=-1' },
  { title: 'Scripts - Background', path: '/sys.scripts.do' },
];
const data: SearchData = { shortcuts: DEFAULT_SHORTCUTS, commands: paletteCommands('dev', []), tables, pages };
const titles = (results: readonly Result[]) => results.map((result) => result.title);

describe('what the typed text is', () => {
  it('finds a sys_id first, with spaces around it and in any case', () => {
    expect(readTyped(` ${IDS.user.toUpperCase()} `, all)).toEqual({ kind: 'sysid', id: IDS.user });
    expect(readTyped(IDS.user, { ...all, sysId: false })).toEqual({ kind: 'search', query: IDS.user });
  });

  it('finds a record number, a prefix of letters and then digits', () => {
    expect(readTyped(' prb0012345 ', all)).toEqual({ kind: 'record', number: 'PRB0012345' });
    expect(readTyped('KB0010001', all)).toEqual({ kind: 'record', number: 'KB0010001' });
    expect(readTyped('PRB0012345', { ...all, recordNumber: false })).toEqual({ kind: 'search', query: 'prb0012345' });
    for (const text of ['P0012345', 'PRB12', 'PRB0012345X', 'INCIDENTS0012345']) expect(readTyped(text, all).kind).toBe('search');
  });

  it('finds a shortcut with a colon, only for a shortcut that can be used', () => {
    expect(readTyped('si: utils', all)).toMatchObject({
      kind: 'colon',
      shortcut: { key: 'si', table: 'sys_script_include' },
      text: 'utils',
    });
    expect(readTyped('SI:', all)).toMatchObject({ kind: 'colon', shortcut: { key: 'si' }, text: '' });
    expect(readTyped('zz: utils', all)).toEqual({ kind: 'search', query: 'zz: utils' });
    expect(readTyped('si: utils', { ...all, shortcuts: [] })).toEqual({ kind: 'search', query: 'si: utils' });
  });

  it('accepts a full page name, with or without its query', () => {
    expect(normalize(' /sys_properties_list.do?sysparm_query=name=x ')).toBe('sys_properties');
    expect(normalize('Incident.do?sys_id=-1')).toBe('incident');
    expect(normalize('sys.scripts.do')).toBe('sys.scripts');
    expect(readTyped('', all)).toEqual({ kind: 'empty' });
  });
});

describe('search results', () => {
  const search = createSearch(data);

  it('lists exact matches, then starts with, then contains', () => {
    expect(titles(search('incident'))).toEqual(['Incident', 'Incident Task', 'Open', 'Create New', 'Old Incident Log']);
  });

  it('puts shortcuts, then commands, then tables, then pages first among equal matches, shorter titles first', () => {
    expect(titles(search('s')).slice(0, 7)).toEqual([
      'Search Script Includes',
      'Search System Properties',
      'Stats',
      // Its page, sys.scripts.do, starts with s.
      'Background scripts',
      'User',
      'System Property',
      'Scripts - Background',
    ]);
  });

  it('finds a table by its full page name, and a command by its page', () => {
    expect(titles(search(normalize('sys_user_list.do?sysparm_query=active=true')))[0]).toBe('User');
    expect(titles(search(normalize('stats.do')))).toEqual(['Stats']);
    expect(titles(search(normalize('sys.scripts.do')))).toEqual(['Background scripts', 'Scripts - Background']);
  });

  it('adds fuzzy matches after the others, from three characters', () => {
    expect(titles(search('incdent'))).toContain('Incident');
    expect(search('ic')).toEqual([]);
  });

  it('shows at most 20 results', () => {
    const many = createSearch({ ...data, tables: Array.from({ length: 50 }, (_, i) => table(`u_log_${i}`, `Log ${i}`)) });
    expect(many('log')).toHaveLength(MAX_RESULTS);
  });

  it('gives each kind of row its action, and table icons only for tables and table lists', () => {
    const rows = (query: string) =>
      search(query).map(({ title, detail, action, table: icons, badge }) => ({ title, detail, action, icons, badge }));
    expect(rows('incident').slice(0, 4)).toEqual([
      { title: 'Incident', detail: 'incident', action: { id: 'table.open', input: 'incident' }, icons: 'incident', badge: undefined },
      {
        title: 'Incident Task',
        detail: 'incident_task',
        action: { id: 'table.open', input: 'incident_task' },
        icons: 'incident_task',
        badge: undefined,
      },
      {
        title: 'Open',
        detail: 'incident_list.do?sysparm_query=active=true',
        action: { id: 'page.open', input: '/incident_list.do?sysparm_query=active%3Dtrue' },
        icons: 'incident',
        badge: undefined,
      },
      {
        title: 'Create New',
        detail: 'incident.do?sys_id=-1',
        action: { id: 'page.open', input: '/incident.do?sys_id=-1' },
        icons: undefined,
        badge: undefined,
      },
    ]);
    expect(rows('br')[0]).toEqual({
      title: 'Search Business Rules',
      detail: 'sys_script',
      action: { id: 'shortcut.scope', input: 'br:' },
      icons: undefined,
      badge: 'br',
    });
    expect(rows('clear')[0]).toEqual({
      title: 'Clear cache',
      detail: 'cache.do',
      action: { id: 'command.clearCache', input: '' },
      icons: undefined,
      badge: undefined,
    });
  });
});

describe('commands', () => {
  it('lists the commands in order, then the team links', () => {
    const commands = paletteCommands('dev', [{ label: 'Team page', path: '/team.do' }]);
    expect(commands.map((command) => [command.label, command.page, command.action])).toEqual([
      ['Background scripts', 'sys.scripts.do', { id: 'command.backgroundScripts', input: '' }],
      ['Diff editor', 'diff-editor.do', { id: 'command.diffEditor', input: '' }],
      ['Stats', 'stats.do', { id: 'command.stats', input: '' }],
      ['Cancel my transactions', 'transaction_cancelled.do?sysparm_direct=true', { id: 'command.cancelTransactions', input: '' }],
      ['Clear cache', 'cache.do', { id: 'command.clearCache', input: '' }],
      ['Extend instance timeout to 1 day', '', { id: 'command.extendTimeout', input: '' }],
      ['Team page', 'team.do', { id: 'link.open', input: 'Team page' }],
    ]);
  });

  it('hides Extend timeout on production only', () => {
    for (const env of ['dev', 'test', 'unknown'] as const)
      expect(paletteCommands(env, []).map((command) => command.label)).toContain('Extend instance timeout to 1 day');
    expect(paletteCommands('prod', []).map((command) => command.label)).not.toContain('Extend instance timeout to 1 day');
  });
});

describe('page commands', () => {
  const open = () => undefined;
  it('offers View XML on a record form, the list tools on a list, and nothing elsewhere', () => {
    const view = (page: PageContext) => pageCommands(page).map((command) => [command.label, command.page, command.action]);
    expect(view({ kind: 'form', table: 'incident', sysId: IDS.incident, open })).toEqual([
      ['View XML', 'incident.do', { id: 'record.xml', input: IDS.incident }],
    ]);
    expect(view({ kind: 'list', table: 'incident', query: 'active=true', open })).toEqual([
      ['Filter this list', 'incident_list.do', { id: 'list.filter', input: 'incident' }],
      ['Copy current query', 'active=true', { id: 'list.copyQuery', input: 'active=true' }],
    ]);
    expect(view({ kind: 'list', table: 'incident', query: '', open })).toEqual([
      ['Filter this list', 'incident_list.do', { id: 'list.filter', input: 'incident' }],
    ]);
    expect(view({ kind: 'other' })).toEqual([]);
  });
});

describe('what Enter does', () => {
  const search = createSearch(data);
  const rowsFor = (text: string): [Typed, Result[]] => {
    const typed = readTyped(text, all);
    return [typed, typedResults(typed, search)];
  };

  it('opens a sys_id, even when another row is highlighted', () => {
    const [typed, results] = rowsFor(IDS.user);
    expect(results).toEqual([
      { key: 'sysid', title: 'Open the record with this sys_id', detail: IDS.user, action: { id: 'sysid.open', input: IDS.user } },
    ]);
    expect(enterAction(typed, results, 3)).toEqual({ id: 'sysid.open', input: IDS.user });
  });

  it('runs the row moved to with the arrow keys, otherwise the first row', () => {
    const [typed, results] = rowsFor('incident');
    expect(enterAction(typed, results, 1)).toEqual({ id: 'table.open', input: 'incident_task' });
    expect(enterAction(typed, results, -1)).toEqual({ id: 'table.open', input: 'incident' });
  });

  it('opens a record number, with Copy link beside it', () => {
    const [typed, results] = rowsFor('PRB0012345');
    expect(results).toEqual([
      {
        key: 'record',
        title: 'Open PRB0012345',
        detail: 'Record number',
        action: { id: 'record.open', input: 'PRB0012345' },
        copy: { id: 'record.copyLink', input: 'PRB0012345' },
      },
    ]);
    expect(enterAction(typed, results, -1)).toEqual({ id: 'record.open', input: 'PRB0012345' });
  });

  it('searches a shortcut table for the text after the colon', () => {
    const [typed, results] = rowsFor('si: utils');
    expect(titles(results)).toEqual(['Search Script Includes for "utils"']);
    expect(enterAction(typed, results, -1)).toEqual({ id: 'shortcut.scope', input: 'si:utils' });
  });

  it('does nothing when nothing is found', () => {
    const [typed, results] = rowsFor('zzzzzz');
    expect(results).toEqual([]);
    expect(enterAction(typed, results, -1)).toBeNull();
  });
});
