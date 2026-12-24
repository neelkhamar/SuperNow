import { describe, expect, it, vi } from 'vitest';
import { BUNDLED_TABLES } from '@/core/servicenow/bundled-tables';
import { NoAccess, SessionExpired } from '@/core/servicenow/errors';
import { isTableName } from '@/core/servicenow/sysid';
import { baseTables } from '@/core/servicenow/tables';
import type { MockTable } from '../mock/instance';
import { HOST } from '../mock/instance';
import { setup } from './helpers';

const offsets = (parts: ReturnType<typeof setup>) =>
  parts.instance.api('/api/now/table/sys_db_object').map((request) => new URL(request.url).searchParams.get('sysparm_offset'));

describe('the table list', () => {
  it('reads every page of 1,000 until an empty one, and saves it', async () => {
    const tables: MockTable[] = Array.from({ length: 2300 }, (_, i) => ({ name: `t_${i}`, label: `T ${i}`, parent: i % 2 ? 't_0' : '' }));
    tables.push({ name: 'sys_db_object', label: 'Table', parent: 'sys_metadata' });
    const parts = setup({ tables });
    const list = await parts.tables.fresh();
    expect(list.source).toBe('instance');
    expect(list.tables).toHaveLength(2301);
    expect(baseTables(list.tables)).toHaveLength(1150);
    // Two pages are read at a time, so one more empty page may be asked for.
    expect(new Set(offsets(parts))).toEqual(new Set(['1000', '2000', '3000', null, ...(offsets(parts).length > 4 ? ['4000'] : [])]));
    expect((await parts.store.getTables(HOST))?.tables).toHaveLength(2301);
  });

  it('downloads once, however many ask at the same time', async () => {
    const parts = setup();
    parts.tables.prepare();
    await Promise.all([parts.tables.fresh(), parts.tables.fresh(), parts.tables.refresh()]);
    expect(new Set(offsets(parts)).size).toBe(offsets(parts).length);
  });

  it('uses a saved list for 24 hours, then still offers it while a new one downloads', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const parts = setup();
      await parts.tables.fresh();
      const requests = parts.instance.log.length;
      await parts.tables.fresh();
      parts.tables.prepare();
      expect(parts.instance.log).toHaveLength(requests);
      expect((await parts.tables.known())?.fresh).toBe(true);

      vi.setSystemTime(Date.now() + 24 * 3_600_000 + 1);
      expect(await parts.tables.known()).toMatchObject({ fresh: false });
      await parts.tables.fresh();
      expect(parts.instance.log.length).toBeGreaterThan(requests);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the list in memory for a minute, then reads it again, as another tab may have saved a newer one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const parts = setup();
      await parts.tables.fresh();
      const reads = vi.spyOn(parts.area, 'get');
      parts.tables.prepare();
      expect((await parts.tables.known())?.fresh).toBe(true);
      expect(reads).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 61_000);
      expect((await parts.tables.known())?.fresh).toBe(true);
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([{ forbidden: ['sys_db_object'] }, { hidden: ['sys_db_object'] }])(
    'uses the bundled list with %j, and does not save it',
    async (changes) => {
      const parts = setup(changes);
      const list = await parts.tables.fresh();
      expect(list).toMatchObject({ source: 'bundled', tables: BUNDLED_TABLES });
      expect(list.problem).toBeInstanceOf(NoAccess);
      expect(parts.area.data).toEqual({});
    },
  );

  it('does not hide an expired session', async () => {
    await expect(setup({ loggedIn: false }).tables.fresh()).rejects.toBeInstanceOf(SessionExpired);
  });
});

it('bundles about 60 valid, unique tables', () => {
  const names = BUNDLED_TABLES.map((table) => table.name);
  expect(names.length).toBeGreaterThanOrEqual(55);
  expect(new Set(names).size).toBe(names.length);
  expect(names.every(isTableName)).toBe(true);
});
