import { BUNDLED_TABLES } from './bundled-tables';
import type { CallOptions, Row, SnClient } from './client';
import { NoAccess, isLocalFailure } from './errors';
import { isTableName } from './sysid';

export interface TableInfo {
  name: string;
  label: string;
  /** Name of the table this one extends, or an empty string for a base table. */
  parent: string;
}

export interface TableList {
  tables: readonly TableInfo[];
  source: 'instance' | 'bundled';
  /** Why the instance's own list could not be used. */
  problem?: Error;
}

export interface SavedTables {
  tables: TableInfo[];
  /** False when the list is more than 24 hours old. */
  fresh: boolean;
}

export interface TableCache {
  get(): Promise<SavedTables | null>;
  set(tables: TableInfo[]): Promise<void>;
}

/** The instance's table list. Only one download runs at a time, and no search can cancel it. */
export interface TableSource {
  /** Reads the saved list, and starts a download when there is no fresh one. Called when the palette opens. */
  prepare(): void;
  /** The saved list, even when it is old, from memory when it was read in the last minute. */
  known(): Promise<SavedTables | null>;
  /** A fresh list, or the bundled one when the instance refuses. Someone is waiting, so it hurries. */
  fresh(): Promise<TableList>;
  /** Downloads the list again. */
  refresh(): Promise<TableList>;
}

const PAGE = 1000;
const MAX_PAGES = 100;

type ListAllOptions = { query?: string; orderBy: string; fields: string[] } & CallOptions;

/**
 * Reads every row, in pages of 1,000. Access rules can remove rows from a page
 * after the limit is applied, so a short page is not proof of the last one:
 * only an empty page ends the list. It reads one page at a time until `hurry`
 * is called, then two.
 */
function readPages(client: SnClient, table: string, options: ListAllOptions) {
  const { query, orderBy, ...rest } = options;
  const fullQuery = [query, `ORDERBY${orderBy}`].filter(Boolean).join('^');
  const pages: Row[][] = [];
  const lanes: Array<Promise<void>> = [];
  let next = 0;
  let ended = false;

  const lane = async () => {
    while (!ended && next < MAX_PAGES) {
      const page = next;
      next += 1;
      const rows = await client.list(table, { ...rest, query: fullQuery, limit: PAGE, offset: page * PAGE });
      pages[page] = rows;
      if (rows.length === 0) ended = true;
    }
  };
  const addLane = () => {
    const running = lane();
    running.catch(() => undefined);
    lanes.push(running);
  };
  addLane();

  return {
    hurry: () => {
      if (lanes.length < 2 && !ended) addLane();
    },
    rows: (async () => {
      // A second lane can be added while the first is awaited.
      for (let i = 0; i < lanes.length; i += 1) await lanes[i];
      return pages.flat();
    })(),
  };
}

export function listAll(client: SnClient, table: string, options: ListAllOptions): Promise<Row[]> {
  const reading = readPages(client, table, options);
  reading.hurry();
  return reading.rows;
}

function toTables(rows: Row[]): TableInfo[] {
  const byName = new Map<string, TableInfo>();
  for (const row of rows) {
    const name = row.name ?? '';
    if (isTableName(name)) byName.set(name, { name, label: row.label || name, parent: row['super_class.name'] ?? '' });
  }
  return [...byName.values()];
}

/** How long a list read from storage is used before it is read again, as another tab may have saved a newer one. */
const READ_AGAIN_MS = 60_000;

export function createTableSource(client: SnClient, cache: TableCache, now = () => Date.now()): TableSource {
  let running: { hurry: () => void; list: Promise<TableList> } | null = null;
  // Reading and checking thousands of tables takes a moment, so a search should not wait for it.
  let saved: { at: number; value: Promise<SavedTables | null> } | null = null;

  const known = (): Promise<SavedTables | null> => {
    if (!saved || now() - saved.at > READ_AGAIN_MS) {
      const value = cache.get().catch(() => null);
      saved = { at: now(), value };
    }
    return saved.value;
  };

  function download() {
    if (running) return running;
    const reading = readPages(client, 'sys_db_object', {
      orderBy: 'name',
      fields: ['name', 'label', 'super_class.name'],
      background: true,
    });
    const list = (async (): Promise<TableList> => {
      try {
        const tables = toTables(await reading.rows);
        // An access rule can also hide every row without refusing the request.
        if (tables.length === 0) throw new NoAccess();
        saved = { at: now(), value: Promise.resolve({ tables, fresh: true }) };
        await cache.set(tables);
        return { tables, source: 'instance' };
      } catch (error) {
        if (!isLocalFailure(error)) throw error;
        return { tables: BUNDLED_TABLES, source: 'bundled', problem: error };
      } finally {
        running = null;
      }
    })();
    list.catch(() => undefined);
    running = { hurry: reading.hurry, list };
    return running;
  }

  const refresh = () => {
    const current = download();
    current.hurry();
    return current.list;
  };

  return {
    prepare() {
      void known().then((list) => {
        if (!list?.fresh) download();
      });
    },
    known,
    async fresh() {
      const list = await known();
      return list?.fresh ? { tables: list.tables, source: 'instance' } : refresh();
    },
    refresh,
  };
}

export function baseTables(tables: readonly TableInfo[]): string[] {
  return tables.filter((table) => table.parent === '').map((table) => table.name);
}

export function hasChildren(tables: readonly TableInfo[], name: string): boolean {
  return tables.some((table) => table.parent === name);
}
