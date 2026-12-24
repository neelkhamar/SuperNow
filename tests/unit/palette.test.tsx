// @vitest-environment happy-dom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionHandlers, ActionId } from '@/core/registry';
import { ACTIONS } from '@/core/registry';
import { defaultSettings } from '@/core/settings';
import { Palette } from '@/features/palette/Palette';
import { createPaletteControl } from '@/features/palette/control';
import { CLEAR_CACHE } from '@/features/palette/questions';
import { createShortcutSearch } from '@/features/palette/shortcut-search';
import type { PageContext } from '@/features/palette/page-context';
import type { PaletteData } from '@/features/palette/view';
import { createDataStore } from '@/features/palette/view';
import { IDS } from '../mock/instance';
import { setup } from './helpers';

/** Tells React that this is a test, so act() waits for every update. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Chrome has these; happy-dom does not.
globalThis.requestIdleCallback ??= (run) => setTimeout(() => run({ didTimeout: false, timeRemaining: () => 50 }), 1) as unknown as number;
globalThis.cancelIdleCallback ??= (id) => clearTimeout(id);

const DATA: PaletteData = {
  settings: defaultSettings(),
  env: 'dev',
  tables: [
    { name: 'incident', label: 'Incident', parent: 'task' },
    { name: 'incident_task', label: 'Incident Task', parent: 'task' },
    { name: 'sys_user', label: 'User', parent: '' },
  ],
  pages: [],
  unreadable: [],
};

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

/** Renders the palette with handlers that only record what they were asked to do. */
async function render(load: () => Promise<PaletteData> = () => Promise.resolve(DATA), page: () => PageContext = () => ({ kind: 'other' })) {
  const control = createPaletteControl();
  const data = createDataStore(load);
  const live = createShortcutSearch({ client: setup().client, refused: vi.fn(), delayMs: 0 });
  const calls: Array<[ActionId, string, string]> = [];
  const handlers = Object.fromEntries(
    (Object.keys(ACTIONS) as ActionId[]).map((id) => [
      id,
      (
        input: string,
        context: { mode: string; scope: (key: string, text: string) => void; filter: (table: string, query: string) => void },
      ) => {
        calls.push([id, input, context.mode]);
        if (id === 'shortcut.scope') context.scope(input.split(':')[0] ?? '', input.split(':')[1] ?? '');
        if (id === 'list.filter') context.filter(input, 'active=true');
      },
    ]),
  ) as unknown as ActionHandlers;
  const loading = data.reload();
  await act(async () => {
    root = createRoot(host as HTMLElement);
    root.render(<Palette control={control} handlers={handlers} data={data} live={live} page={page} />);
    control.open();
    await Promise.resolve();
  });
  const input = () => host?.querySelector('input') as HTMLInputElement;
  const type = async (text: string) =>
    act(async () => {
      // React reads the value through the element's own setter, as a real keystroke sets it.
      Reflect.set(HTMLInputElement.prototype, 'value', text, input());
      input().dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  const press = async (key: string, options: KeyboardEventInit = {}) =>
    act(async () => {
      input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
      await Promise.resolve();
    });
  const text = (selector: string) => [...(host?.querySelectorAll(selector) ?? [])].map((node) => node.textContent ?? '');
  const busy = () => host?.querySelector('.results')?.getAttribute('aria-busy');
  /** Reads the data again, as when the lists arrive or another tab changes them. */
  const reload = async () =>
    act(async () => {
      await data.reload();
    });
  return { control, calls, input, type, press, text, loading, busy, reload };
}

describe('the palette', () => {
  it('keeps an Enter pressed before the settings are read, and runs it once they are', async () => {
    let finish: (data: PaletteData) => void = () => undefined;
    const { type, press, calls, loading } = await render(() => new Promise((resolve) => (finish = resolve)));
    await type(IDS.incident);
    await press('Enter', { ctrlKey: true });
    expect(calls).toEqual([]);
    await act(async () => {
      finish(DATA);
      await loading;
    });
    expect(calls).toEqual([['sysid.open', IDS.incident, 'current']]);
  });

  it('forgets an early Enter when the text changes', async () => {
    let finish: (data: PaletteData) => void = () => undefined;
    const { type, press, calls, loading } = await render(() => new Promise((resolve) => (finish = resolve)));
    await type(IDS.incident);
    await press('Enter');
    await type('incident');
    await act(async () => {
      finish(DATA);
      await loading;
    });
    expect(calls).toEqual([]);
  });

  it('chooses the first row, moves with the arrow keys around both ends, and opens the chosen row', async () => {
    const { type, press, calls, text } = await render();
    await type('incident');
    expect(text('.row.on strong')).toEqual(['Incident']);
    await press('ArrowUp');
    expect(text('.row.on strong')).toEqual(['Incident Task']);
    await press('ArrowDown');
    await press('ArrowDown');
    expect(text('.row.on strong')).toEqual(['Incident Task']);
    await press('Enter');
    expect(calls).toEqual([['table.open', 'incident_task', 'new']]);
  });

  it('keeps the chosen row when the lists arrive or change, and lets go of a row that is gone', async () => {
    let current = DATA;
    const { type, press, calls, text, reload } = await render(() => Promise.resolve(current));
    await type('incident');
    await press('ArrowDown');
    expect(text('.row.on strong')).toEqual(['Incident Task']);
    // The instance's own list arrives with a table that comes before it.
    current = { ...DATA, tables: [...DATA.tables, { name: 'u_incidents', label: 'Incidents', parent: '' }] };
    await reload();
    expect(text('.row strong')).toEqual(['Incident', 'Incidents', 'Incident Task']);
    expect(text('.row.on strong')).toEqual(['Incident Task']);
    // Then a list without it: the first row is chosen again.
    current = { ...DATA, tables: DATA.tables.filter((table) => table.name !== 'incident_task') };
    await reload();
    expect(text('.row.on strong')).toEqual(['Incident']);
    await press('Enter');
    expect(calls).toEqual([['table.open', 'incident', 'new']]);
  });

  it('keeps the chosen answer of a question when the lists arrive', async () => {
    // Each read gives new data, as reading storage does.
    const { control, press, text, reload } = await render(() => Promise.resolve({ ...DATA }));
    act(() => void control.ask(CLEAR_CACHE));
    await press('ArrowDown');
    expect(text('.row.on strong')).toEqual(['Yes, clear the cache']);
    await reload();
    expect(text('.row.on strong')).toEqual(['Yes, clear the cache']);
  });

  it('offers the list tools on a list page, and filters in the search box', async () => {
    const list: PageContext = { kind: 'list', table: 'incident', query: 'active=true', open: vi.fn() };
    const { type, press, calls, text, input } = await render(undefined, () => list);
    expect(text('.cmd').slice(0, 2)).toEqual(['Filter this list', 'Copy current query']);
    await type('copy cur');
    expect(text('.row strong')).toEqual(['Copy current query']);
    expect(text('.row .text span')).toEqual(['active=true']);
    await type('filter');
    await press('Enter');
    expect(calls).toEqual([['list.filter', 'incident', 'new']]);
    // Filter mode: the query in the box, a badge, no results.
    expect(text('.scope')).toEqual(['Filter incident']);
    expect(input().value).toBe('active=true');
    expect(text('.row')).toEqual([]);
    await type('active=true^priority=1');
    await press('Enter');
    expect(calls.at(-1)).toEqual(['list.applyQuery', 'active=true^priority=1', 'new']);
    // Backspace on an empty box leaves it.
    await type('');
    await press('Backspace');
    expect(text('.scope')).toEqual([]);
  });

  it('offers no list tools elsewhere, and no copy for a list without a query', async () => {
    const other = await render();
    expect(other.text('.cmd')).not.toContain('Filter this list');
    act(() => root?.unmount());
    root = null;
    const unfiltered = await render(undefined, () => ({ kind: 'list', table: 'incident', query: '', open: vi.fn() }));
    expect(unfiltered.text('.cmd').slice(0, 2)).toEqual(['Filter this list', 'Background scripts']);
  });

  it('finds Code search only by typing, and runs it on Enter', async () => {
    const { type, press, text, calls, loading } = await render();
    await act(() => loading);
    expect(text('.cmd')).not.toContain('Code search');
    await type('code sea');
    expect(text('.row.on')[0]).toContain('Code search');
    await press('Enter');
    expect(calls).toEqual([['command.codeSearch', '', 'new']]);
  });

  it('does nothing on Enter at the start, until the user moves to a row', async () => {
    const { press, calls, text } = await render();
    await press('Enter');
    expect(calls).toEqual([]);
    await press('ArrowDown');
    expect(text('.row.on')).toEqual(['sptabSearch System Properties']);
    await press('Enter');
    expect(text('.scope')).toEqual(['System Properties']);
  });

  it('limits the search with a shortcut and Tab, and Backspace in the empty box goes back, but not a held key', async () => {
    const { type, press, text, input } = await render();
    await type('si');
    await press('Tab');
    expect(text('.scope')).toEqual(['Script Includes']);
    expect(input().value).toBe('');
    expect(input().placeholder).toBe('Search Script Includes');
    await press('Backspace', { repeat: true });
    expect(text('.scope')).toEqual(['Script Includes']);
    await press('Backspace');
    expect(text('.scope')).toEqual([]);
    await type('zz');
    await press('Tab');
    expect(text('.scope')).toEqual([]);
  });

  it('confirms a question only with a row chosen by the arrow keys', async () => {
    const { control, press, text } = await render();
    let answer: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      answer = control.ask(CLEAR_CACHE);
      await Promise.resolve();
    });
    expect(text('.question strong')).toEqual(['Clear the cache on this instance?', 'Yes, clear the cache', 'Go back']);
    await press('Enter');
    expect(control.question()).toBe(CLEAR_CACHE);
    await press('ArrowDown');
    await press('Enter');
    expect(await answer).toBe(true);
    expect(control.isOpen()).toBe(false);
  });

  it('adds fuzzy matches once typing pauses, and Enter before that still finds them', async () => {
    const { type, press, calls, text, busy } = await render();
    expect(busy()).toBe('false');
    await type('incdent');
    expect(text('.row strong')).toEqual([]);
    // The list says it is still changing, for screen readers and tests.
    expect(busy()).toBe('true');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(text('.row strong')).toEqual(['Incident', 'Incident Task']);
    expect(busy()).toBe('false');
    await type('incdnt task');
    await press('Enter');
    expect(calls).toEqual([['table.open', 'incident_task', 'new']]);
  });

  it('says when nothing is found, and Enter then does nothing', async () => {
    const { type, press, calls, text } = await render();
    await type('zzqqxx');
    expect(text('.none')).toEqual(['No results found']);
    await press('Enter');
    expect(calls).toEqual([]);
  });
});
