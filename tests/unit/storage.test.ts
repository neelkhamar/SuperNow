import { expect, it } from 'vitest';
import { NameTaken, createStore } from '@/core/storage';
import { HOST } from '../mock/instance';
import { memoryArea } from './helpers';

const tables = [{ name: 'task', label: 'Task', parent: '' }];

it('keeps a table list for each host, fresh for 24 hours', async () => {
  let now = 1_000_000;
  const store = createStore(memoryArea(), () => now);
  await store.setTables(HOST, tables);
  now += 24 * 3_600_000 - 1;
  expect(await store.getTables(HOST)).toEqual({ tables, fresh: true });
  expect(await store.getTables('other.example')).toBeNull();
  now += 1;
  expect(await store.getTables(HOST)).toEqual({ tables, fresh: false });
});

it('keeps menu pages for each host, fresh for 24 hours', async () => {
  let now = 1_000_000;
  const store = createStore(memoryArea(), () => now);
  const pages = [
    { title: 'Open', path: '/incident_list.do', table: 'incident' },
    { title: 'Stats', path: '/stats.do' },
  ];
  await store.setMenu(HOST, pages);
  now += 24 * 3_600_000 - 1;
  expect(await store.getMenu(HOST)).toEqual({ pages, fresh: true });
  expect(await store.getMenu('other.example')).toBeNull();
  now += 1;
  expect(await store.getMenu(HOST)).toEqual({ pages, fresh: false });
});

it('ignores stored data that does not fit', async () => {
  const area = memoryArea();
  const store = createStore(area);
  area.data[`tables:${HOST}`] = { savedAt: Date.now(), tables: [{ name: 5 }] };
  area.data[`sysidTables:${HOST}`] = 'x';
  area.data[`menu:${HOST}`] = { savedAt: Date.now(), pages: [{ title: 1, path: '/x' }] };
  area.data[`checks:${HOST}`] = { lines: 'x' };
  expect(await store.getTables(HOST)).toBeNull();
  expect(await store.getSysIdTables(HOST)).toEqual([]);
  expect(await store.getMenu(HOST)).toBeNull();
  expect(await store.getChecks(HOST)).toBeNull();
});

it('remembers the last 20 tables, newest first, without repeats', async () => {
  const store = createStore(memoryArea());
  for (let i = 0; i < 25; i += 1) await store.addSysIdTable(HOST, `u_${i}`);
  await store.addSysIdTable(HOST, 'u_10');
  const saved = await store.getSysIdTables(HOST);
  expect(saved).toHaveLength(20);
  expect(saved.slice(0, 2)).toEqual(['u_10', 'u_24']);
});

it('keeps what the sys_id search learned for 24 hours, for each host', async () => {
  let now = 1_000_000;
  const store = createStore(memoryArea(), () => now);
  const memory = { form: 'sys_id' as const, batch: true, groupSize: 200, refused: ['u_remote'], noGraphQl: [] };
  await store.setLookup(HOST, memory);
  expect(await store.getLookup(HOST)).toMatchObject(memory);
  expect(await store.getLookup('other.example')).toBeNull();
  now += 24 * 3_600_000;
  expect(await store.getLookup(HOST)).toBeNull();
});

it('keeps the shortcut tables that cannot be read for 24 hours each, until one is read again', async () => {
  let now = 1_000_000;
  const store = createStore(memoryArea(), () => now);
  await store.markTables(HOST, { readable: [], unreadable: ['v_plugin'] });
  now += 3_600_000;
  await store.markTables(HOST, { readable: ['sys_script'], unreadable: ['sys_ux_macroponent'] });
  expect((await store.getUnreadable(HOST)).sort()).toEqual(['sys_ux_macroponent', 'v_plugin']);
  expect(await store.getUnreadable('other.example')).toEqual([]);

  await store.markTables(HOST, { readable: ['sys_ux_macroponent'], unreadable: [] });
  expect(await store.getUnreadable(HOST)).toEqual(['v_plugin']);
  now += 23 * 3_600_000;
  expect(await store.getUnreadable(HOST)).toEqual([]);
});

it('keeps saved scripts by name, in order, and each instance its own draft', async () => {
  const area = memoryArea();
  let clock = 1000;
  const store = createStore(area, () => clock);
  expect(await store.getScripts()).toEqual([]);
  await store.saveScript('b list', 'gs.info(2);');
  clock = 2000;
  await store.saveScript('a count', 'gs.info(1);');
  await store.saveScript('b list', 'gs.info(3);');
  expect(await store.getScripts()).toEqual([
    { name: 'a count', text: 'gs.info(1);', savedAt: 2000 },
    { name: 'b list', text: 'gs.info(3);', savedAt: 2000 },
  ]);
  await store.renameScript('b list', 'c list');
  await expect(store.renameScript('c list', 'a count')).rejects.toBeInstanceOf(NameTaken);
  await store.deleteScript('a count');
  expect((await store.getScripts()).map((script) => script.name)).toEqual(['c list']);

  expect(await store.getScriptDraft(HOST)).toBeNull();
  await store.setScriptDraft(HOST, 'var a;');
  await store.setScriptDraft('second.mock.service-now.com', 'var b;');
  expect(await store.getScriptDraft(HOST)).toBe('var a;');
  // Typing never rewrites the saved scripts.
  expect(Object.keys(area.data).sort()).toEqual(['scriptDraft:mock.service-now.com', 'scriptDraft:second.mock.service-now.com', 'scripts']);
});

it('treats damaged saved scripts as none', async () => {
  const area = memoryArea();
  area.data.scripts = [{ name: '', text: 1 }];
  area.data[`scriptDraft:${HOST}`] = 5;
  const store = createStore(area);
  expect(await store.getScripts()).toEqual([]);
  expect(await store.getScriptDraft(HOST)).toBeNull();
});
