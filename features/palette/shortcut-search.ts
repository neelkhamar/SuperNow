import type { SnClient } from '@/core/servicenow/client';
import { failureText, isAbort, refusesTable } from '@/core/servicenow/errors';
import { parseSysId } from '@/core/servicenow/sysid';
import { recordPath, stripCaret } from '@/core/servicenow/urls';
import type { Shortcut } from '@/core/settings';
import type { Result } from './results';
import { MAX_RESULTS } from './results';

/** PLAN.md section 6.4. */
export const SEARCH_DELAY_MS = 250;
export const MIN_CHARACTERS = 2;
const TIMEOUT_MS = 20_000;

/** What the result list shows while a shortcut limits the search. */
export type LiveState =
  | { status: 'idle' }
  | { status: 'short' }
  | { status: 'searching' }
  | { status: 'done'; results: Result[] }
  | { status: 'failed'; text: string };

/**
 * `{field}LIKE{text}` for each search field, joined with `^OR`, sorted by the
 * first field. A `^` typed by the user is removed, so it cannot add a condition.
 */
export function shortcutQuery(shortcut: Shortcut, text: string): string {
  const value = stripCaret(text.trim());
  for (const field of shortcut.searchFields) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field)) throw new Error('Invalid field name');
  const [first] = shortcut.searchFields;
  return `${shortcut.searchFields.map((field) => `${field}LIKE${value}`).join('^OR')}^ORDERBY${first ?? 'sys_id'}`;
}

/** One found record: the first search field in bold, the others (or the table) below it. */
export function shortcutRow(shortcut: Shortcut, row: Record<string, string>): Result | null {
  const id = parseSysId(row.sys_id ?? '');
  if (!id) return null;
  const [first = '', ...others] = shortcut.searchFields.map((field) => (row[field] ?? '').trim());
  const rest = others.filter(Boolean).join(' · ');
  return {
    key: `record:${id}`,
    title: first || id,
    detail: rest || shortcut.table,
    action: { id: 'shortcut.record', input: recordPath(shortcut.table, id) },
  };
}

export function refusedText(shortcut: Shortcut): string {
  return `This instance refused ${shortcut.table}, so the "${shortcut.key}" shortcut is now hidden here. Run check on the Options page says why.`;
}

export interface ShortcutSearchDeps {
  client: Pick<SnClient, 'list'>;
  /** Called when the instance refuses the table, so the palette hides the shortcut on this instance. */
  refused: (shortcut: Shortcut) => void;
  delayMs?: number;
}

/**
 * The live search inside one table shortcut. It waits 250 ms after the last
 * key, needs two characters, asks for 20 rows at most, and cancels the
 * request before it when the text changes.
 */
export function createShortcutSearch(deps: ShortcutSearchDeps) {
  const delayMs = deps.delayMs ?? SEARCH_DELAY_MS;
  const listeners = new Set<() => void>();
  let state: LiveState = { status: 'idle' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let start: (() => void) | null = null;

  const set = (next: LiveState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const stop = () => {
    clearTimeout(timer);
    controller?.abort();
    controller = null;
    start = null;
  };

  async function run(shortcut: Shortcut, text: string, signal: AbortSignal): Promise<void> {
    try {
      const rows = await deps.client.list(shortcut.table, {
        query: shortcutQuery(shortcut, text),
        fields: ['sys_id', ...shortcut.searchFields],
        limit: MAX_RESULTS,
        signal,
        timeout: TIMEOUT_MS,
      });
      if (signal.aborted) return;
      set({ status: 'done', results: rows.flatMap((row) => shortcutRow(shortcut, row) ?? []) });
    } catch (error) {
      if (signal.aborted || isAbort(error)) return;
      if (refusesTable(error)) {
        deps.refused(shortcut);
        set({ status: 'failed', text: refusedText(shortcut) });
      } else {
        set({ status: 'failed', text: failureText(error) });
      }
    }
  }

  return {
    current: (): LiveState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Searches the shortcut's table for the text, after the wait. Null stops searching. */
    update(shortcut: Shortcut | null, text: string): void {
      stop();
      if (!shortcut) return set({ status: 'idle' });
      const value = text.trim();
      if (value.length < MIN_CHARACTERS) return set({ status: 'short' });
      set({ status: 'searching' });
      const own = new AbortController();
      controller = own;
      start = () => {
        start = null;
        void run(shortcut, value, own.signal);
      };
      timer = setTimeout(() => start?.(), delayMs);
    },
    /** Skips the rest of the wait, as when the user presses Enter. */
    flush(): void {
      clearTimeout(timer);
      start?.();
    },
  };
}

export type ShortcutSearch = ReturnType<typeof createShortcutSearch>;

/** The shortcuts the palette offers on this instance: none when the feature is off, and none whose table is unreadable here. */
export function usableShortcuts(shortcuts: readonly Shortcut[], enabled: boolean, unreadable: readonly string[]): Shortcut[] {
  return enabled ? shortcuts.filter((shortcut) => !unreadable.includes(shortcut.table)) : [];
}
