import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS } from '@/core/settings';
import { createSearch, paletteCommands } from '@/features/palette/results';
import { bigTables } from '../mock/instance';

/**
 * The palette searches on every key, so it must stay fast on a large instance:
 * 6,000 tables and 3,000 menu pages. The limits are a few times what a laptop
 * takes, so they catch a change that makes typing slow, not a busy computer.
 * Each time is the fastest of five runs: the other test files run at the same
 * time, and one run would also count the time they take from this one.
 */
describe('palette search on a large instance', () => {
  const tables = bigTables().map(({ name, label, parent }) => ({ name, label, parent }));
  const pages = Array.from({ length: 3000 }, (_, i) => ({
    title: `Module ${i} report`,
    path: `/u_module_${i}_list.do?sysparm_query=active%3Dtrue`,
    table: `u_module_${i}`,
  }));
  const data = { shortcuts: DEFAULT_SHORTCUTS, commands: paletteCommands('dev', []), tables, pages };
  const time = <T>(work: () => T) => {
    let ms = Infinity;
    let result = work();
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      result = work();
      ms = Math.min(ms, performance.now() - start);
    }
    return { result, ms };
  };
  /** For work that is done once, such as building an index: the first run is the one that counts. */
  const once = <T>(work: () => T) => {
    const start = performance.now();
    const result = work();
    return { result, ms: performance.now() - start };
  };

  it('builds the search in under 80 ms', () => {
    expect(Math.min(...Array.from({ length: 5 }, () => once(() => createSearch(data)).ms))).toBeLessThan(80);
  });

  it('answers each key with quick matches in under 15 ms', () => {
    const search = createSearch(data);
    search.quick('warm up');
    const slowest = Math.max(
      ...['i', 'in', 'inc', 'inci', 'incid', 'incident', 'sys_', 'sys_script', 'table 12', 'zzz'].map(
        (query) => time(() => search.quick(query)).ms,
      ),
    );
    expect(slowest).toBeLessThan(15);
  });

  it('adds fuzzy matches in under 60 ms, even when thousands of entries share a piece of the query', () => {
    const search = createSearch(data);
    const prepared = Math.min(
      ...Array.from({ length: 5 }, () => {
        const fresh = createSearch(data);
        return once(() => fresh.prepare()).ms;
      }),
    );
    expect(prepared).toBeLessThan(150);
    search.prepare();
    for (const query of ['incdent', 'sys_scirpt', 'tabel', 'tabel 12', 'xqzv']) {
      const quick = search.quick(query);
      const { result, ms } = time(() => search.fuzzy(query, quick));
      expect(ms, query).toBeLessThan(60);
      expect(quick.length + result.length).toBeLessThanOrEqual(20);
    }
    expect(search('incdent').map((result) => result.title)).toContain('Incident');
    expect(search('sys_scirpt').map((result) => result.detail)).toContain('sys_script');
  });
});
