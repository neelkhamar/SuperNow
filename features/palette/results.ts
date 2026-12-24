import Fuse from 'fuse.js';
import type { ActionId } from '@/core/registry';
import { ACTIONS } from '@/core/registry';
import type { MenuPage } from '@/core/servicenow/menu';
import { parseSysId } from '@/core/servicenow/sysid';
import type { TableInfo } from '@/core/servicenow/tables';
import { PAGES } from '@/core/servicenow/urls';
import type { Env, LinkCommand, Shortcut } from '@/core/settings';
import type { PageContext } from './page-context';

/** PLAN.md section 6.3. */
export const MAX_RESULTS = 20;
/** Shorter text matches almost anything by fuzzy search. */
export const FUZZY_MIN = 3;

export interface Action {
  id: ActionId;
  input: string;
}

/** One row of the result list. Instance data in it is shown as text. */
export interface Result {
  /**
   * Unique within one list, and the same for the same row when the lists are
   * read again, so the row the user moved to stays chosen.
   */
  key: string;
  title: string;
  /** The line under the title: a table name, a path or what the row is. */
  detail: string;
  /** What Enter or a click does. */
  action: Action;
  /** A table shortcut's key, shown as a badge with a tab hint. */
  badge?: string;
  /** The table, when the row shows the three table icons. */
  table?: string;
  /** "Copy link", on a record number row. */
  copy?: Action;
}

/** What the typed text is, in the order of PLAN.md section 6.2. */
export type Typed =
  | { kind: 'empty' }
  | { kind: 'sysid'; id: string }
  | { kind: 'record'; number: string }
  | { kind: 'colon'; shortcut: Shortcut; text: string }
  | { kind: 'search'; query: string };

export interface TypedOptions {
  sysId: boolean;
  recordNumber: boolean;
  /** The shortcuts that can be used here: none when the feature is off. */
  shortcuts: readonly Shortcut[];
}

const RECORD_NUMBER = /^[A-Za-z]{2,8}\d{5,}$/;
const COLON = /^([a-z]{1,8})\s*:\s*(.*)$/i;

/** A full page name such as `incident_list.do?sysparm_query=x` searches for `incident`. */
export function normalize(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/(?:_list)?\.do(?:[?#].*)?$/, '');
}

export function readTyped(text: string, options: TypedOptions): Typed {
  const trimmed = text.trim();
  if (!trimmed) return { kind: 'empty' };
  const id = options.sysId ? parseSysId(trimmed) : null;
  if (id) return { kind: 'sysid', id };
  if (options.recordNumber && RECORD_NUMBER.test(trimmed)) return { kind: 'record', number: trimmed.toUpperCase() };
  const colon = COLON.exec(trimmed);
  const key = colon?.[1]?.toLowerCase();
  const shortcut = key ? options.shortcuts.find((item) => item.key === key) : undefined;
  if (shortcut) return { kind: 'colon', shortcut, text: (colon?.[2] ?? '').trim() };
  return { kind: 'search', query: normalize(trimmed) };
}

/** A command in "Other useful commands". */
export interface PaletteCommand {
  label: string;
  /** The page it opens, without the leading slash. It is matched as well as the label. */
  page: string;
  action: Action;
}

const BUILT_IN: ReadonlyArray<{ id: ActionId; path: string }> = [
  { id: 'command.backgroundScripts', path: PAGES.backgroundScripts },
  { id: 'command.diffEditor', path: PAGES.diffEditor },
  { id: 'command.stats', path: PAGES.stats },
  { id: 'command.cancelTransactions', path: PAGES.cancelTransactions },
  { id: 'command.clearCache', path: PAGES.clearCache },
  { id: 'command.extendTimeout', path: '' },
];

/** The commands in order, then the team's link commands. Extend timeout is hidden on production (PLAN.md section 6.6). */
export function paletteCommands(env: Env, links: readonly LinkCommand[]): PaletteCommand[] {
  const builtIn = BUILT_IN.filter(({ id }) => !(id === 'command.extendTimeout' && env === 'prod'));
  return [
    ...builtIn.map(({ id, path }) => ({ label: ACTIONS[id].label, page: path.slice(1), action: { id, input: '' } })),
    ...links.map((link) => ({ label: link.label, page: link.path.slice(1), action: { id: 'link.open' as const, input: link.label } })),
  ];
}

/** Commands found only by typing, with no button (PLAN.md section 2). */
export const TYPED_COMMANDS: readonly PaletteCommand[] = [
  { label: ACTIONS['command.codeSearch'].label, page: '', action: { id: 'command.codeSearch', input: '' } },
];

/** Commands for what the current page shows, such as a list (PLAN.md section 8.4). */
export function pageCommands(page: PageContext): PaletteCommand[] {
  if (page.kind === 'form')
    return [{ label: ACTIONS['record.xml'].label, page: `${page.table}.do`, action: { id: 'record.xml', input: page.sysId } }];
  if (page.kind !== 'list') return [];
  return [
    { label: ACTIONS['list.filter'].label, page: `${page.table}_list.do`, action: { id: 'list.filter', input: page.table } },
    ...(page.query
      ? [{ label: ACTIONS['list.copyQuery'].label, page: page.query, action: { id: 'list.copyQuery' as const, input: page.query } }]
      : []),
  ];
}

export function shortcutResult(shortcut: Shortcut, text = ''): Result {
  return {
    key: `shortcut:${shortcut.key}`,
    title: text ? `Search ${shortcut.label} for "${text}"` : `Search ${shortcut.label}`,
    detail: shortcut.table,
    action: { id: 'shortcut.scope', input: `${shortcut.key}:${text}` },
    badge: shortcut.key,
  };
}

function readablePath(path: string): string {
  const text = path.replace(/^\//, '');
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export interface SearchData {
  shortcuts: readonly Shortcut[];
  commands: readonly PaletteCommand[];
  tables: readonly TableInfo[];
  pages: readonly MenuPage[];
}

interface Match {
  candidate: Candidate;
  tier: number;
}

interface Candidate {
  result: Result;
  /** Lower case. */
  names: string[];
  /** Order among equal matches: shortcuts, commands, tables, then pages. */
  rank: number;
}

/** 4 exact, 3 starts with, 2 contains, 0 none. */
function tier(query: string, names: readonly string[]): number {
  let best = 0;
  for (const name of names) {
    if (name === query) return 4;
    if (name.startsWith(query)) best = 3;
    else if (best < 2 && name.includes(query)) best = 2;
  }
  return best;
}

/** A search over one set of tables, pages, shortcuts and commands. */
export interface Search {
  /** Every match: the quick ones, then the fuzzy ones. */
  (query: string): Result[];
  /** Exact, starts with and contains matches. Fast enough to run on every key. */
  quick: (query: string) => Result[];
  /** Fuzzy matches to add after the quick ones, when there is room for more. */
  fuzzy: (query: string, quick: readonly Result[]) => Result[];
  /** Builds the fuzzy index ahead of time, for example while the browser is idle. */
  prepare: () => void;
}

const FUSE_OPTIONS = { keys: ['names'], threshold: 0.3, ignoreLocation: true };
/** The most entries that fuzzy search scores for one query. */
const FUZZY_POOL = 1000;

/** The three-letter pieces of a text. */
function trigrams(text: string): Set<string> {
  const pieces = new Set<string>();
  for (let at = 0; at + 3 <= text.length; at += 1) pieces.add(text.slice(at, at + 3));
  return pieces;
}

/**
 * Builds the search once for a set of tables, pages, shortcuts and commands.
 * Results come exact first, then starts with, then contains, then fuzzy
 * (PLAN.md section 6.3).
 *
 * Fuzzy search with Fuse.js is the slow part on a large instance: scoring all
 * 9,000 tables and pages takes tens of milliseconds. So it only scores the
 * entries that share a three-letter piece with the query, found through an
 * index that is built the first time it is needed.
 */
export function createSearch(data: SearchData): Search {
  const candidates: Candidate[] = [
    ...data.shortcuts.map((shortcut) => ({
      rank: 0,
      names: [shortcut.key, shortcut.label.toLowerCase()],
      result: shortcutResult(shortcut),
    })),
    ...data.commands.map((command) => ({
      rank: 1,
      names: [command.label.toLowerCase(), command.page.toLowerCase()].filter(Boolean),
      // A built-in command's id, or a link's label, which the settings keep unique.
      result: {
        key: `command:${command.action.id}:${command.action.input}`,
        title: command.label,
        detail: command.page || 'Command',
        action: command.action,
      },
    })),
    ...data.tables.map((table) => ({
      rank: 2,
      names: [table.label.toLowerCase(), table.name],
      result: {
        key: `table:${table.name}`,
        title: table.label,
        detail: table.name,
        action: { id: 'table.open' as const, input: table.name },
        table: table.name,
      },
    })),
    ...data.pages.map((page, index) => ({
      rank: 3,
      names: [page.title.toLowerCase(), page.path.slice(1).toLowerCase()],
      result: {
        // Two menu items can open the same page, so the place in the menu keeps keys apart.
        key: `page:${index}:${page.path}`,
        title: page.title,
        detail: readablePath(page.path),
        action: { id: 'page.open' as const, input: page.path },
        ...(page.table ? { table: page.table } : {}),
      },
    })),
  ];
  let pieces: Map<string, number[]> | null = null;

  const index = (): Map<string, number[]> => {
    const built = new Map<string, number[]>();
    candidates.forEach((candidate, at) => {
      for (const name of candidate.names) {
        for (let start = 0; start + 3 <= name.length; start += 1) {
          const piece = name.slice(start, start + 3);
          const list = built.get(piece);
          // Entries are added in order, so a repeat of this entry can only be the last one.
          if (!list) built.set(piece, [at]);
          else if (list[list.length - 1] !== at) list.push(at);
        }
      }
    });
    return built;
  };

  /** Negative when a goes first: better match, then shortcuts, commands, tables, pages, then shorter titles. */
  const order = (a: Match, b: Match) =>
    b.tier - a.tier ||
    a.candidate.rank - b.candidate.rank ||
    a.candidate.result.title.length - b.candidate.result.title.length ||
    // Not localeCompare: it is slow when thousands of rows tie, as for one letter on a large instance.
    (a.candidate.result.title < b.candidate.result.title ? -1 : a.candidate.result.title > b.candidate.result.title ? 1 : 0);

  const quick = (query: string): Result[] => {
    if (!query) return [];
    // Keep only the best 20 while going through the list: one letter can match thousands of entries.
    const best: Match[] = [];
    for (const candidate of candidates) {
      const found = tier(query, candidate.names);
      if (found === 0) continue;
      const match = { candidate, tier: found };
      const last = best[best.length - 1];
      if (best.length === MAX_RESULTS && last && order(match, last) >= 0) continue;
      let at = best.length;
      while (at > 0 && order(match, best[at - 1] as Match) < 0) at -= 1;
      best.splice(at, 0, match);
      if (best.length > MAX_RESULTS) best.pop();
    }
    return best.map((match) => match.candidate.result);
  };

  const fuzzy = (query: string, shown: readonly Result[]): Result[] => {
    if (shown.length >= MAX_RESULTS || query.length < FUZZY_MIN) return [];
    pieces ??= index();
    const own = trigrams(query);
    // An entry must share at least a quarter of the query's pieces to be scored at all.
    const needed = Math.max(1, Math.ceil(own.size / 4));
    const shared = new Uint16Array(candidates.length);
    for (const piece of own) for (const at of pieces.get(piece) ?? []) shared[at] = (shared[at] ?? 0) + 1;
    const taken = new Set(shown.map((result) => result.key));
    let pool: Candidate[] = [];
    const share: number[] = [];
    candidates.forEach((candidate, at) => {
      const count = shared[at] ?? 0;
      if (count >= needed && !taken.has(candidate.result.key)) {
        share.push(count);
        pool.push(candidate);
      }
    });
    if (pool.length === 0) return [];
    if (pool.length > FUZZY_POOL) {
      // Keep the entries that share the most pieces, then the shortest names, which fuzzy search scores best.
      const length = (candidate: Candidate) => Math.min(...candidate.names.map((name) => name.length));
      pool = pool
        .map((candidate, at) => ({ candidate, count: share[at] ?? 0, length: length(candidate) }))
        .sort((a, b) => b.count - a.count || a.length - b.length)
        .slice(0, FUZZY_POOL)
        .map((item) => item.candidate);
    }
    return new Fuse(pool, FUSE_OPTIONS).search(query, { limit: MAX_RESULTS - shown.length }).map(({ item }) => item.result);
  };

  const all = (query: string): Result[] => {
    const found = quick(query);
    return [...found, ...fuzzy(query, found)];
  };
  return Object.assign(all, {
    quick,
    fuzzy,
    prepare: () => {
      pieces ??= index();
      // Run the quick search once, so the browser has optimised it before the first key.
      quick('e');
    },
  });
}

/** The rows for the typed text. A sys_id, a record number or a shortcut with a colon gets one row of its own. */
export function typedResults(typed: Typed, search: (query: string) => Result[]): Result[] {
  switch (typed.kind) {
    case 'empty':
      return [];
    case 'sysid':
      return [{ key: 'sysid', title: ACTIONS['sysid.open'].label, detail: typed.id, action: { id: 'sysid.open', input: typed.id } }];
    case 'record':
      return [
        {
          key: 'record',
          title: `Open ${typed.number}`,
          detail: 'Record number',
          action: { id: 'record.open', input: typed.number },
          copy: { id: 'record.copyLink', input: typed.number },
        },
      ];
    case 'colon':
      return [shortcutResult(typed.shortcut, typed.text)];
    case 'search':
      return search(typed.query);
  }
}

/**
 * What Enter does (PLAN.md section 6.2): a sys_id first, then the row the user
 * moved to with the arrow keys, then the first row, which is the record
 * number or shortcut row when there is one. Null means "No results found".
 */
export function enterAction(typed: Typed, results: readonly Result[], highlighted: number): Action | null {
  if (typed.kind === 'sysid') return results[0]?.action ?? null;
  return (highlighted >= 0 ? results[highlighted] : undefined)?.action ?? results[0]?.action ?? null;
}
