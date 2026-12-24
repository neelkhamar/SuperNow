import { describe, expect, it, vi } from 'vitest';
import { NetworkError, SearchIncomplete, SessionExpired, isAbort } from '@/core/servicenow/errors';
import { buildFindQuery } from '@/core/servicenow/lookup';
import { COMMON_TABLES, createSysIdSearch, newStats } from '@/core/servicenow/sysid-search';
import type { MockInstance, MockOptions } from '../mock/instance';
import { HOST, IDS, bigTables, mockOptions } from '../mock/instance';
import { setup } from './helpers';

const signal = () => new AbortController().signal;
const FIRST_LOOK = ['sys_metadata', ...COMMON_TABLES];

type Parts = ReturnType<typeof setup>;

/** One search. The request log then holds only what this search sent. */
async function run(id: string, parts: Parts = setup()) {
  parts.instance.log.length = 0;
  const stats = newStats();
  const onFullSearch = vi.fn();
  const record = await parts.search(id, { signal: signal(), stats, onFullSearch });
  return { ...parts, stats, onFullSearch, record };
}

/** A setup whose table list and lookup memory are already known, as on every search after the first. */
async function warm(changes: Partial<MockOptions> = {}, deps: Parameters<typeof setup>[1] = {}): Promise<Parts> {
  const parts = setup(changes, deps);
  await parts.tables.fresh();
  await parts.search(IDS.user, { signal: signal() });
  parts.instance.log.length = 0;
  return parts;
}

/** The tables in each GraphQL request, leaving out the requests that check which form works. */
const graphQlGroups = (instance: MockInstance) =>
  instance
    .api('/api/now/graphql')
    .map((request) => [...(request.body ?? '').matchAll(/t\d+: (\w+)\(/g)].map((match) => match[1] ?? ''))
    .filter((group) => !(group.length === 2 && group[0] === group[1]));

/** The tables in each batch request, and whether each one asked for sys_class_name. */
const batchGroups = (instance: MockInstance) =>
  instance
    .api('/api/now/v1/batch')
    .map((request) =>
      (JSON.parse(request.body ?? '{}') as { rest_requests: Array<{ url: string }> }).rest_requests.map(
        ({ url }) => `${/table\/(\w+)/.exec(url)?.[1]}${url.includes('sys_class_name') ? '+class' : ''}`,
      ),
    );

describe('the query', () => {
  it('matches PLAN.md section 7.2, one lookup on each line, and refuses anything but a sys_id and table names', () => {
    expect(buildFindQuery([{ table: 'task', id: IDS.user }], 'sys_id')).toBe(
      `query FindSysId {\n  GlideRecord_Query {\n    t0: task(sys_id: "${IDS.user}") { _rowCount }\n  }\n}`,
    );
    expect(buildFindQuery([{ table: 'task', id: IDS.user }], 'queryConditions')).toContain(
      `t0: task(queryConditions: "sys_id=${IDS.user}") { _rowCount }`,
    );
    expect(() => buildFindQuery([{ table: 'task) { x }', id: IDS.user }], 'sys_id')).toThrow();
    expect(() => buildFindQuery([{ table: 'task', id: '"' }], 'sys_id')).toThrow();
  });
});

describe('first look', () => {
  it('opens a known table without a single request', async () => {
    const { search, instance } = setup();
    expect(await search(IDS.user, { signal: signal(), knownTable: 'sys_user' })).toEqual({
      table: 'sys_user',
      path: `/sys_user.do?sys_id=${IDS.user}`,
    });
    expect(instance.log).toEqual([]);
  });

  it('on a new instance, asks every likely table in one batch request, with the real table for parent tables', async () => {
    const { record, instance, onFullSearch, stats } = await run(IDS.incident);
    expect(record).toEqual({ table: 'incident', path: `/incident.do?sys_id=${IDS.incident}` });
    expect(stats).toMatchObject({ groups: 1, largestGroup: FIRST_LOOK.length, failedGroups: 0 });
    expect(batchGroups(instance)).toEqual([
      FIRST_LOOK.map((name) => (['sys_metadata', 'task', 'cmdb_ci'].includes(name) ? `${name}+class` : name)),
    ]);
    expect(graphQlGroups(instance)).toEqual([]);
    expect(onFullSearch).not.toHaveBeenCalled();
  });

  it('later, asks GraphQL about every likely table in one request, and the batch API about parent tables', async () => {
    const parts = await warm();
    const { record, instance } = await run(IDS.scriptInclude, parts);
    expect(record?.path).toBe(`/sys_script_include.do?sys_id=${IDS.scriptInclude}`);
    expect(graphQlGroups(instance)).toEqual([FIRST_LOOK]);
    expect(batchGroups(instance)).toEqual([['sys_metadata+class', 'task+class', 'cmdb_ci+class']]);
  });

  it('does not ask for sys_class_name when the table has no child tables', async () => {
    const parts = await warm();
    const { record, instance } = await run(IDS.user, parts);
    expect(record?.table).toBe('sys_user');
    expect(instance.api('/api/now/table/').some((request) => request.url.includes('sys_class_name'))).toBe(false);
  });

  it('without the batch API, learns the GraphQL form and reads the real table', async () => {
    const { record, instance, stats } = await run(IDS.incident, setup({ batch: 'missing' }));
    expect(record?.path).toBe(`/incident.do?sys_id=${IDS.incident}`);
    expect(stats).toMatchObject({ form: 'sys_id', batch: false });
    expect(graphQlGroups(instance)).toEqual([FIRST_LOOK]);
    expect(instance.api('/api/now/table/task').map((request) => new URL(request.url).searchParams.get('sysparm_fields'))).toEqual([
      'sys_class_name',
    ]);
  });

  it('opens the parent table when the real one is not given', async () => {
    const parts = await warm({ fields: { [IDS.incident]: { sys_class_name: '' } } });
    expect((await run(IDS.incident, parts)).record?.path).toBe(`/task.do?sys_id=${IDS.incident}`);
  });

  it('never waits for the table list, and holds its download back until the search is done', async () => {
    const { search, tables, instance } = setup();
    let listDone = false;
    const list = tables.fresh().then((result) => {
      listDone = true;
      return result;
    });
    expect((await search(IDS.incident, { signal: signal() }))?.table).toBe('incident');
    expect(listDone).toBe(false);
    expect(instance.api('/api/now/table/sys_db_object')).toEqual([]);
    expect((await list).source).toBe('instance');
    expect(instance.api('/api/now/table/sys_db_object').length).toBeGreaterThan(0);
  });
});

describe('full search', () => {
  it('on a new instance, checks custom tables first, before any table list arrives', async () => {
    const parts = setup();
    const { record, instance, onFullSearch } = await run(IDS.customAsset, parts);
    expect(record?.path).toBe(`/u_asset_audit.do?sys_id=${IDS.customAsset}`);
    expect(onFullSearch).toHaveBeenCalledTimes(1);
    // Two small reads: the custom base tables, and the custom tables that have child tables.
    const reads = instance.api('/api/now/table/sys_db_object').map((request) => new URL(request.url).searchParams);
    expect(
      reads
        .filter((params) => params.get('sysparm_query')?.includes('STARTSWITHu_'))
        .map((params) => params.get('sysparm_fields'))
        .sort(),
    ).toEqual(['name', 'super_class.name']);
    expect(graphQlGroups(instance).flat()).toContain('u_asset_audit');
    expect(
      graphQlGroups(instance)
        .flat()
        .some((name) => !/^[ux]_/.test(name)),
    ).toBe(false);
    // It has no child tables, so its real table is not read.
    expect(instance.api('/api/now/table/u_asset_audit')).toEqual([]);
  });

  it('on a new instance, reads the real table of a custom table that has child tables', async () => {
    const { record, instance } = await run(IDS.customChild);
    expect(record?.path).toBe(`/u_truck.do?sys_id=${IDS.customChild}`);
    expect(instance.api('/api/now/table/u_vehicle').map((request) => new URL(request.url).searchParams.get('sysparm_fields'))).toEqual([
      'sys_class_name',
    ]);
  });

  it('on a new instance, reads only the names of the base tables, not the whole list, to check them', async () => {
    const plugin = '81000000000000000000000000000081';
    const parts = setup({ records: { ...mockOptions().records, [plugin]: 'v_plugin' } });
    const { record, instance, stats } = await run(plugin, parts);
    expect(record?.path).toBe(`/v_plugin.do?sys_id=${plugin}`);
    const names = instance
      .api('/api/now/table/sys_db_object')
      .filter((request) => request.url.includes('sysparm_query=super_classISEMPTY%5EORDERBYname'));
    expect(names.map((request) => new URL(request.url).searchParams.get('sysparm_fields'))).toContain('name');
    const bases = mockOptions().tables.filter((table) => table.parent === '').length;
    expect(stats).toMatchObject({ baseTables: bases, tableListRead: true });
  });

  it('checks every other base table once, in groups that grow, custom tables first', async () => {
    const parts = await warm({ tables: bigTables() });
    const { record, instance, stats, onFullSearch } = await run(IDS.missing, parts);
    expect(record).toBeNull();
    expect(onFullSearch).toHaveBeenCalledTimes(1);
    const groups = graphQlGroups(instance).slice(1);
    const asked = groups.flat();
    const bases = bigTables()
      .filter((table) => table.parent === '')
      .map((table) => table.name);
    expect([...asked].sort()).toEqual(bases.filter((name) => !FIRST_LOOK.includes(name)).sort());
    expect(asked.slice(0, 122).every((name) => name.startsWith('u_'))).toBe(true);
    // The 122 custom tables, shared evenly between the two lanes, in one round.
    expect(groups.slice(0, 2).map((group) => group.length)).toEqual([61, 61]);
    // Then the rest, from the size that just answered fast.
    expect(groups[2]).toHaveLength(61);
    expect(Math.max(...groups.map((group) => group.length))).toBeGreaterThan(50);
    expect(Math.max(...groups.map((group) => group.length))).toBeLessThanOrEqual(400);
    expect(stats).toMatchObject({ baseTables: bases.length, tableListRead: true, failedGroups: 0 });
    expect(stats.skipped.size).toBe(0);
  });

  it('remembers where it found a sys_id, so the next search finds it at once', async () => {
    const parts = await warm();
    await run(IDS.customAsset, parts);
    expect(await parts.store.getSysIdTables(HOST)).toEqual(['u_asset_audit']);
    const again = await run(IDS.customAsset, parts);
    expect(again.record?.table).toBe('u_asset_audit');
    expect(again.onFullSearch).not.toHaveBeenCalled();
  });

  it('opens the child of a custom base table', async () => {
    const { record, store } = await run(IDS.customChild, await warm());
    expect(record?.path).toBe(`/u_truck.do?sys_id=${IDS.customChild}`);
    expect(await store.getSysIdTables(HOST)).toEqual(['u_vehicle']);
  });

  it('uses an old table list at once, then a new one for tables added since', async () => {
    const parts = setup();
    const old = mockOptions().tables.filter((table) => table.name !== 'u_asset_audit');
    parts.area.data[`tables:${HOST}`] = { savedAt: Date.now() - 25 * 3_600_000, tables: old };
    const { record } = await run(IDS.customAsset, parts);
    expect(record?.table).toBe('u_asset_audit');
    // The whole list downloads after the search, and is saved.
    await parts.tables.fresh();
    expect((await parts.store.getTables(HOST))?.tables.some((table) => table.name === 'u_asset_audit')).toBe(true);
  });
});

describe('problems', () => {
  it('sends tables that GraphQL names as unknown to the batch API, and remembers them', async () => {
    const changes = { graphqlFails: ['syslog', 'u_filler_007'], graphqlFailsWholeRequest: true };
    const parts = await warm(changes);
    const first = await run(IDS.missing, parts);
    expect(first.record).toBeNull();
    expect(first.stats.skipped.size).toBe(0);
    expect(first.stats.checked).toContain('u_filler_007');
    const second = await run(IDS.customAsset, parts);
    expect(second.record?.table).toBe('u_asset_audit');
    expect(graphQlGroups(second.instance).flat()).not.toContain('u_filler_007');
    expect(graphQlGroups(second.instance).flat()).not.toContain('syslog');
  });

  it('without error lines or the batch API, narrows a failing group down, and still checks every other table', async () => {
    const graphqlFails = ['syslog', 'u_filler_007', 'u_filler_110'];
    const changes: Partial<MockOptions> = { graphqlFails, graphqlFailsWholeRequest: true, graphqlLocations: false, batch: 'missing' };
    const parts = await warm(changes);
    const first = await run(IDS.missing, parts);
    expect(first.record).toBeNull();
    expect([...first.stats.skipped].sort()).toEqual(graphqlFails);
    expect(first.stats.failedGroups).toBeGreaterThan(0);
    // Next time they are read with the Table API instead.
    const second = await run(IDS.missing, parts);
    expect(
      graphQlGroups(second.instance)
        .flat()
        .filter((name) => graphqlFails.includes(name)),
    ).toEqual([]);
    expect(second.stats.skipped.size).toBe(0);
  });

  it('learns the other GraphQL form', async () => {
    const parts = setup({ graphql: 'queryConditions', batch: 'missing' });
    expect((await run(IDS.incident, parts)).stats.form).toBe('queryConditions');
    expect((await run(IDS.customAsset, parts)).record?.table).toBe('u_asset_audit');
  });

  it('does not trust GraphQL when it "finds" an id that does not exist', async () => {
    const { record, stats } = await run(IDS.missing, setup({ graphql: 'ignores-argument' }));
    expect(record).toBeNull();
    expect(stats).toMatchObject({ form: 'none', batch: true });
  });

  it.each([
    ['missing', 'base64', true],
    ['forbidden', 'plain', true],
    ['missing', 'missing', false],
  ] as const)('with GraphQL %s and the batch API %s, still finds every record', async (graphql, batch, batchWorks) => {
    const parts = setup({ graphql, batch, forbidden: ['u_filler_003'] });
    for (const id of [IDS.scriptInclude, IDS.incident, IDS.customChild, IDS.user]) {
      expect((await run(id, parts)).record?.table).toBe(mockOptions().records[id]);
    }
    const nothing = await run(IDS.missing, parts);
    expect(nothing.record).toBeNull();
    expect([...nothing.stats.skipped]).toEqual(['u_filler_003']);
    expect(nothing.stats).toMatchObject({ form: 'none', batch: batchWorks });
    // What does not work is not tried again.
    expect(nothing.instance.api('/api/now/graphql')).toEqual([]);
    if (!batchWorks) expect(nothing.instance.api('/api/now/v1/batch')).toEqual([]);
  });

  it('searches only the common tables when sys_db_object cannot be read', async () => {
    const parts = setup({ forbidden: ['sys_db_object'] });
    const custom = await run(IDS.customAsset, parts);
    expect(custom.record).toBeNull();
    expect(custom.stats).toMatchObject({ tableListRead: false, baseTables: null });
    expect((await run(IDS.incident, parts)).record?.table).toBe('incident');
  });

  it('skips a table that is too slow, and leaves it out next time', async () => {
    const parts = await warm({ slowTables: ['u_filler_007'], slowMs: 5000 }, { groupTimeout: 40 });
    const first = await run(IDS.missing, parts);
    expect(first.record).toBeNull();
    expect([...first.stats.skipped]).toEqual(['u_filler_007']);
    const second = await run(IDS.missing, parts);
    expect(graphQlGroups(second.instance).flat()).not.toContain('u_filler_007');
    expect([...second.stats.skipped]).toEqual(['u_filler_007']);
  });

  it('does not report "not found" when no table could be checked', async () => {
    const everything = mockOptions().tables.map((table) => table.name);
    const parts = setup({ graphql: 'missing', batch: 'missing', forbidden: everything });
    await expect(run(IDS.missing, parts)).rejects.toBeInstanceOf(SearchIncomplete);
  });

  it('stops on an expired session', async () => {
    await expect(run(IDS.incident, setup({ loggedIn: false }))).rejects.toBeInstanceOf(SessionExpired);
  });

  it('stops when the connection is lost', async () => {
    const parts = setup();
    parts.instance.offline = true;
    await expect(run(IDS.incident, parts)).rejects.toBeInstanceOf(NetworkError);
  });

  it('sends nothing more after it is cancelled', async () => {
    const parts = await warm({ slowTables: ['u_filler_000', 'u_filler_060'], slowMs: 30 });
    const stop = new AbortController();
    const result = parts.search(IDS.missing, { signal: stop.signal, onFullSearch: () => setTimeout(() => stop.abort(), 5) });
    expect(isAbort(await result.catch((error: unknown) => error))).toBe(true);
    const sent = parts.instance.log.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(parts.instance.log).toHaveLength(sent);
  });

  it('keeps what it learned for each instance separately', async () => {
    const parts = setup();
    await run(IDS.customAsset, parts);
    expect(await parts.store.getLookup(HOST)).toMatchObject({ form: 'sys_id', batch: true });
    expect(await parts.store.getLookup('other.example')).toBeNull();
    expect(createSysIdSearch).toBeTypeOf('function');
  });
});
