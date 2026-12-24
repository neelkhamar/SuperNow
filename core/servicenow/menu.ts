import type { Row, SnClient } from './client';
import { isLocalFailure } from './errors';
import { isTableName } from './sysid';
import { listAll } from './tables';
import { equalsQuery, isSafePath } from './urls';

/** A page from the application menu whose address is certain (PLAN.md section 6.3). */
export interface MenuPage {
  title: string;
  path: string;
  /** The table, when the page is that table's list. Its result then shows the three table icons. */
  table?: string;
}

export interface SavedMenu {
  pages: MenuPage[];
  /** False when the pages are more than 24 hours old. */
  fresh: boolean;
}

export interface MenuCache {
  get(): Promise<SavedMenu | null>;
  set(pages: MenuPage[]): Promise<void>;
}

export interface MenuList {
  pages: MenuPage[];
  /** Why the menu could not be read. */
  problem?: Error;
}

/**
 * A list's filter is in `filter`; `query` holds the item's arguments, which are
 * the address of a DIRECT item. Neither is confirmed (PLAN.md section 14), so
 * Run check reads the same fields and counts which ones are filled in.
 */
export const MENU_FIELDS = ['title', 'name', 'link_type', 'filter', 'query'];

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function listTable(path: string): string | undefined {
  const name = /^\/([^/?#]+)_list\.do(?:[?#]|$)/.exec(path)?.[1];
  return name && isTableName(name) ? name : undefined;
}

function directPage(title: string, address: string): MenuPage | null {
  // A scheme such as https: or javascript:, or a leading //, would leave the instance.
  if (!address || address.startsWith('//') || SCHEME.test(address)) return null;
  const path = address.startsWith('/') ? address : `/${address}`;
  // Opening /cache.do clears the cache. Only the Clear cache command may do that, after asking.
  if (!isSafePath(path) || /cache\.do/i.test(path)) return null;
  const table = listTable(path);
  return table ? { title, path, table } : { title, path };
}

/**
 * Turns a menu item into a page, or null when its address is not certain.
 * Lists, new record forms and addresses on the instance are kept. Other link
 * types are left out, so that no result leads nowhere.
 */
export function toMenuPage(row: Row): MenuPage | null {
  const title = (row.title ?? '').trim();
  const name = (row.name ?? '').trim();
  if (!title) return null;
  switch ((row.link_type ?? '').trim()) {
    case 'LIST': {
      if (!isTableName(name)) return null;
      const filter = (row.filter ?? '').trim();
      return { title, path: `/${name}_list.do${filter ? `?sysparm_query=${encodeURIComponent(filter)}` : ''}`, table: name };
    }
    case 'NEW':
      return isTableName(name) ? { title, path: `/${name}.do?sys_id=-1` } : null;
    case 'DIRECT':
      return directPage(title, (row.query ?? '').trim());
    default:
      return null;
  }
}

/** The pages in the order given, each title and address once. */
export function toMenuPages(rows: Row[]): MenuPage[] {
  const pages = new Map<string, MenuPage>();
  for (const row of rows) {
    const page = toMenuPage(row);
    if (page && !pages.has(`${page.title}\n${page.path}`)) pages.set(`${page.title}\n${page.path}`, page);
  }
  return [...pages.values()];
}

/** The instance's menu pages. Only one download runs at a time. */
export interface MenuSource {
  /** Reads the saved pages, and starts a download when there are none from the last 24 hours. Called when the palette opens. */
  prepare(): void;
  /** The saved pages, even when they are old, from memory when they were read in the last minute. */
  known(): Promise<SavedMenu | null>;
  /** Downloads the pages again. */
  refresh(): Promise<MenuList>;
}

/** How long pages read from storage are used before they are read again, as another tab may have saved newer ones. */
const READ_AGAIN_MS = 60_000;

export function createMenuSource(client: SnClient, cache: MenuCache, now = () => Date.now()): MenuSource {
  let saved: { at: number; value: Promise<SavedMenu | null> } | null = null;
  let running: Promise<MenuList> | null = null;

  const known = (): Promise<SavedMenu | null> => {
    if (!saved || now() - saved.at > READ_AGAIN_MS) saved = { at: now(), value: cache.get().catch(() => null) };
    return saved.value;
  };

  const download = (): Promise<MenuList> => {
    running ??= (async (): Promise<MenuList> => {
      try {
        const rows = await listAll(client, 'sys_app_module', {
          query: equalsQuery('active', 'true'),
          orderBy: 'sys_id',
          fields: MENU_FIELDS,
          background: true,
        });
        const pages = toMenuPages(rows);
        saved = { at: now(), value: Promise.resolve({ pages, fresh: true }) };
        await cache.set(pages);
        return { pages };
      } catch (error) {
        // Without the menu, tables and commands are still found. Saved pages stay in use.
        if (!isLocalFailure(error)) throw error;
        return { pages: [], problem: error };
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    prepare() {
      void known().then((list) => {
        if (!list?.fresh) download().catch(() => undefined);
      });
    },
    known,
    refresh: download,
  };
}
