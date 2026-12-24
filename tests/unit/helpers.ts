import { vi } from 'vitest';
import { createClient } from '@/core/servicenow/client';
import { createMenuSource } from '@/core/servicenow/menu';
import type { SearchDeps } from '@/core/servicenow/sysid-search';
import { createSysIdSearch } from '@/core/servicenow/sysid-search';
import type { TableInfo } from '@/core/servicenow/tables';
import { createTableSource } from '@/core/servicenow/tables';
import type { StorageArea } from '@/core/storage';
import { createStore } from '@/core/storage';
import type { MockOptions } from '../mock/instance';
import { HOST, MockInstance, ORIGIN, TOKEN, mockOptions } from '../mock/instance';

export function memoryArea(): StorageArea & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const listeners = new Set<(keys: string[]) => void>();
  return {
    data,
    get: (key) => Promise.resolve(key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: (items) => {
      Object.assign(data, structuredClone(items));
      for (const listener of listeners) listener(Object.keys(items));
      return Promise.resolve();
    },
    watch(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** A search on the mock instance, with everything it keeps in memory storage. */
export function setup(changes: Partial<MockOptions> = {}, searchDeps: Partial<SearchDeps> = {}) {
  const instance = new MockInstance(mockOptions(changes));
  const area = memoryArea();
  const store = createStore(area, () => Date.now());
  const client = createClient({
    origin: ORIGIN,
    readToken: () => Promise.resolve(TOKEN),
    fetch: instance.fetch,
    sleep: () => Promise.resolve(),
  });
  const cache = {
    get: () => store.getTables(HOST),
    set: (tables: TableInfo[]) => store.setTables(HOST, tables),
  };
  const tables = createTableSource(client, cache);
  const search = createSysIdSearch({
    client,
    tables,
    recentTables: () => store.getSysIdTables(HOST),
    rememberTable: (table) => store.addSysIdTable(HOST, table),
    loadMemory: () => store.getLookup(HOST),
    saveMemory: (memory) => store.setLookup(HOST, memory),
    // Date.now follows Vitest's fake clock; performance.now does not.
    now: () => Date.now(),
    ...searchDeps,
  });
  const menu = createMenuSource(client, { get: () => store.getMenu(HOST), set: (pages) => store.setMenu(HOST, pages) });
  return { instance, area, store, client, cache, tables, search, menu };
}

/** Runs work on Vitest's fake clock, and returns how many simulated seconds it took. */
export async function onFakeClock<T>(work: () => Promise<T>): Promise<{ result: T; seconds: number }> {
  const start = Date.now();
  let done = false;
  const running = work().finally(() => {
    done = true;
  });
  running.catch(() => undefined);
  while (!done) await vi.advanceTimersToNextTimerAsync();
  return { result: await running, seconds: (Date.now() - start) / 1000 };
}
