import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDS, bigTables, mockOptions, slowInstance } from '../mock/instance';
import { onFakeClock, setup } from './helpers';

/**
 * Timing on a simulated large, slow instance (6,000 tables), on a fake clock.
 * The answer times are assumptions (see slowInstance), so these numbers show
 * how many round trips a search needs, not how fast a real instance is.
 */
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }));
afterEach(() => void vi.useRealTimers());

/** A record in the last base table that the full search reaches. */
const LAST_BASE = '90000000000000000000000000000009';
const big = () => setup({ tables: bigTables(), latency: slowInstance, records: { ...mockOptions().records, [LAST_BASE]: 'zz_table_5848' } });
const find = (parts: ReturnType<typeof setup>, id: string) =>
  onFakeClock(() => parts.search(id, { signal: new AbortController().signal }));

describe('first search on a new instance', () => {
  it.each([
    ['a common table', IDS.incident, 1],
    ['a configuration table', IDS.scriptInclude, 1],
    ['a custom table', IDS.customAsset, 2],
    ['a child of a custom table', IDS.customChild, 2],
    ['the last of 2,950 other base tables', LAST_BASE, 10],
  ])('a record in %s opens within %s s', async (_name, id, limit) => {
    const { result, seconds } = await find(big(), id);
    expect(result).not.toBeNull();
    expect(seconds).toBeLessThan(limit);
  });
});

describe('later searches', () => {
  it.each([
    ['a common table', IDS.incident, 1],
    ['a configuration table', IDS.scriptInclude, 1],
    ['a custom table found before', IDS.customAsset, 1],
    ['a custom table not found before', IDS.customChild, 2],
  ])('a record in %s opens within %s s', async (_name, id, limit) => {
    const parts = big();
    await find(parts, IDS.customAsset);
    await onFakeClock(() => parts.tables.fresh());
    const { result, seconds } = await find(parts, id);
    expect(result).not.toBeNull();
    expect(seconds).toBeLessThan(limit);
  });

  it('an id that does not exist is answered within 10 s, and faster once the group size is learned', async () => {
    const parts = big();
    await find(parts, IDS.user);
    await onFakeClock(() => parts.tables.fresh());
    const first = await find(parts, IDS.missing);
    const second = await find(parts, IDS.missing);
    expect(first.result).toBeNull();
    expect(first.seconds).toBeLessThan(10);
    expect(second.seconds).toBeLessThan(first.seconds);
  });
});
