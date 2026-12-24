import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Shortcut } from '@/core/settings';
import { DEFAULT_SHORTCUTS } from '@/core/settings';
import type { LiveState } from '@/features/palette/shortcut-search';
import { createShortcutSearch, refusedText, shortcutQuery, shortcutRow, usableShortcuts } from '@/features/palette/shortcut-search';
import type { MockOptions } from '../mock/instance';
import { IDS } from '../mock/instance';
import { setup } from './helpers';

const shortcut = (key: string): Shortcut => {
  const found = DEFAULT_SHORTCUTS.find((item) => item.key === key);
  if (!found) throw new Error(key);
  return found;
};
const si = shortcut('si');
const plugins = shortcut('p');

describe('the query', () => {
  it('looks for the text in each search field, sorted by the first', () => {
    expect(shortcutQuery(si, ' utils ')).toBe('nameLIKEutils^ORDERBYname');
    expect(shortcutQuery(plugins, 'mock')).toBe('nameLIKEmock^ORidLIKEmock^ORDERBYname');
  });

  it('cannot be given another condition by the typed text', () => {
    expect(shortcutQuery(si, 'x^active=false^ORname!=y')).toBe('nameLIKExactive=falseORname!=y^ORDERBYname');
  });

  it('refuses a field name that is not one', () => {
    expect(() => shortcutQuery({ ...si, searchFields: ['name^ORsys_id'] }, 'x')).toThrow('Invalid field name');
  });
});

describe('a found row', () => {
  it('shows the first field, then the other fields or the table, and opens the record form', () => {
    expect(shortcutRow(si, { sys_id: IDS.scriptInclude, name: 'MockUtils' })).toEqual({
      key: `record:${IDS.scriptInclude}`,
      title: 'MockUtils',
      detail: 'sys_script_include',
      action: { id: 'shortcut.record', input: `/sys_script_include.do?sys_id=${IDS.scriptInclude}` },
    });
    expect(shortcutRow(plugins, { sys_id: '81'.repeat(16), name: 'Mock Reports', id: 'com.mock.reports' })).toMatchObject({
      title: 'Mock Reports',
      detail: 'com.mock.reports',
    });
  });

  it('is left out without a valid sys_id', () => {
    expect(shortcutRow(si, { sys_id: 'nope', name: 'MockUtils' })).toBeNull();
  });
});

describe('the live search', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function live(changes: Partial<MockOptions> = {}) {
    const parts = setup(changes);
    const refused = vi.fn();
    const search = createShortcutSearch({ client: parts.client, refused });
    const states: LiveState[] = [];
    search.subscribe(() => states.push(search.current()));
    const reads = () => parts.instance.log.filter((request) => new URL(request.url).pathname.startsWith('/api/now/table/'));
    const titles = () => {
      const state = search.current();
      return state.status === 'done' ? state.results.map((result) => result.title) : state.status;
    };
    return { ...parts, search, refused, states, reads, titles };
  }

  it('waits 250 ms after the last key, then asks once for 20 rows at most', async () => {
    const { search, reads, titles } = live();
    search.update(si, 'mo');
    await vi.advanceTimersByTimeAsync(200);
    search.update(si, 'moc');
    await vi.advanceTimersByTimeAsync(249);
    expect(reads()).toHaveLength(0);
    expect(titles()).toBe('searching');
    await vi.advanceTimersByTimeAsync(1);
    expect(reads()).toHaveLength(1);
    const url = new URL(reads()[0]?.url ?? '');
    expect(url.pathname).toBe('/api/now/table/sys_script_include');
    expect(url.searchParams.get('sysparm_query')).toBe('nameLIKEmoc^ORDERBYname');
    expect(url.searchParams.get('sysparm_limit')).toBe('20');
    expect(url.searchParams.get('sysparm_fields')).toBe('sys_id,name');
    expect(titles()).toEqual(['DateMockUtils', 'MockAjaxHelper', 'MockUtils']);
  });

  it('needs two characters', async () => {
    const { search, reads, titles } = live();
    search.update(si, ' m ');
    await vi.runAllTimersAsync();
    expect(titles()).toBe('short');
    expect(reads()).toHaveLength(0);
  });

  it('cancels the request before it, so only the latest text is shown', async () => {
    const { search, reads, states, titles } = live({ latency: () => 1000 });
    search.update(si, 'mock');
    await vi.advanceTimersByTimeAsync(300);
    expect(reads()).toHaveLength(1);
    search.update(si, 'ajax');
    await vi.runAllTimersAsync();
    expect(reads()).toHaveLength(2);
    expect(titles()).toEqual(['MockAjaxHelper']);
    expect(states.filter((state) => state.status === 'done')).toHaveLength(1);
  });

  it('shows at most 20 rows', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ sys_id: String(i + 1).padStart(32, '0'), name: `Mock ${i}` }));
    const { search, titles } = live({ rowsOf: { sys_script_include: rows } });
    search.update(si, 'mock');
    await vi.runAllTimersAsync();
    expect(titles()).toHaveLength(20);
  });

  it('finds no rows without failing', async () => {
    const { search, titles } = live();
    search.update(si, 'nothing like this');
    await vi.runAllTimersAsync();
    expect(titles()).toEqual([]);
  });

  it('searches every field of a shortcut, such as a plugin id', async () => {
    const { search, titles, search: s } = live();
    s.update(plugins, 'com.mock');
    await vi.runAllTimersAsync();
    expect(titles()).toEqual(['Mock Reports']);
    search.update(null, '');
    expect(titles()).toBe('idle');
  });

  it('skips the rest of the wait when asked, as Enter does', async () => {
    const { search, reads } = live();
    search.update(si, 'mock');
    search.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads()).toHaveLength(1);
    await vi.runAllTimersAsync();
    expect(reads()).toHaveLength(1);
  });

  it('stops when the shortcut is left, and never shows a late answer', async () => {
    const { search, states, titles } = live({ latency: () => 1000 });
    search.update(si, 'mock');
    await vi.advanceTimersByTimeAsync(300);
    search.update(null, '');
    await vi.runAllTimersAsync();
    expect(titles()).toBe('idle');
    expect(states.some((state) => state.status === 'done')).toBe(false);
  });

  it.each<[string, Partial<MockOptions>]>([
    ['the role may not read it', { forbidden: ['v_plugin'] }],
    ['the table does not exist', { tables: [] }],
  ])('hides the shortcut on this instance when %s', async (_, changes) => {
    const { search, refused } = live(changes);
    search.update(plugins, 'mock');
    await vi.runAllTimersAsync();
    expect(refused).toHaveBeenCalledWith(plugins);
    expect(search.current()).toEqual({ status: 'failed', text: refusedText(plugins) });
    expect(refusedText(plugins)).toBe(
      'This instance refused v_plugin, so the "p" shortcut is now hidden here. Run check on the Options page says why.',
    );
  });

  it('says what went wrong otherwise, and keeps the shortcut', async () => {
    const { search, refused, instance } = live();
    instance.offline = true;
    search.update(si, 'mock');
    await vi.runAllTimersAsync();
    expect(search.current()).toEqual({ status: 'failed', text: 'Could not reach the instance. Try again.' });
    expect(refused).not.toHaveBeenCalled();
  });
});

describe('which shortcuts the palette offers', () => {
  it('leaves out those this instance cannot read, and all of them when the feature is off', () => {
    expect(usableShortcuts(DEFAULT_SHORTCUTS, true, ['v_plugin', 'sys_ux_data_broker']).map((item) => item.key)).toEqual([
      'sp',
      'si',
      'csi',
      'fs',
      'br',
      'uib',
    ]);
    expect(usableShortcuts(DEFAULT_SHORTCUTS, false, [])).toEqual([]);
  });
});
