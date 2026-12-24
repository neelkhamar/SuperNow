import { describe, expect, it, vi } from 'vitest';
import { NoAccess, SessionExpired } from '@/core/servicenow/errors';
import { MENU_FIELDS, toMenuPage, toMenuPages } from '@/core/servicenow/menu';
import { HOST } from '../mock/instance';
import { setup } from './helpers';

const item = (linkType: string, changes: Record<string, string> = {}) => ({
  title: 'Page',
  name: '',
  filter: '',
  query: '',
  link_type: linkType,
  ...changes,
});

describe('menu pages', () => {
  it('turns a list into its address, with its filter', () => {
    expect(toMenuPage(item('LIST', { title: ' Open ', name: 'incident', filter: 'active=true^priority=1' }))).toEqual({
      title: 'Open',
      path: '/incident_list.do?sysparm_query=active%3Dtrue%5Epriority%3D1',
      table: 'incident',
    });
    expect(toMenuPage(item('LIST', { name: 'incident' }))).toEqual({ title: 'Page', path: '/incident_list.do', table: 'incident' });
  });

  it('turns a new record item into an empty form, without the table icons', () => {
    expect(toMenuPage(item('NEW', { name: 'incident' }))).toEqual({ title: 'Page', path: '/incident.do?sys_id=-1' });
  });

  it('keeps an address on the instance, and notices when it is a list', () => {
    expect(toMenuPage(item('DIRECT', { query: 'sys.scripts.do' }))).toEqual({ title: 'Page', path: '/sys.scripts.do' });
    expect(toMenuPage(item('DIRECT', { query: '/now/nav/ui/home' }))).toEqual({ title: 'Page', path: '/now/nav/ui/home' });
    expect(toMenuPage(item('DIRECT', { query: 'sys_user_list.do?sysparm_query=active=true' }))).toEqual({
      title: 'Page',
      path: '/sys_user_list.do?sysparm_query=active=true',
      table: 'sys_user',
    });
  });

  it.each<[string, Record<string, string>]>([
    ['another link type', item('HOMEPAGE', { name: 'incident' })],
    ['a separator', item('SEPARATOR')],
    ['no link type', item('', { name: 'incident' })],
    ['no title', item('LIST', { title: '  ', name: 'incident' })],
    ['a list whose table name is not one', item('LIST', { name: 'incident_list.do?x=1' })],
    ['a new record form without a table', item('NEW')],
    ['an empty address', item('DIRECT')],
    ['an address on another site', item('DIRECT', { query: 'https://docs.example/page' })],
    ['an address that starts with //', item('DIRECT', { query: '//evil.example/x' })],
    ['a script', item('DIRECT', { query: 'javascript:alert(1)' })],
    ['a backslash', item('DIRECT', { query: '\\evil.example' })],
    ['a line break', item('DIRECT', { query: 'sta\nts.do' })],
    ['the cache page, which clears the cache', item('DIRECT', { query: 'cache.do' })],
    ['the cache page behind another page', item('DIRECT', { query: 'nav_to.do?uri=cache.do' })],
  ])('leaves out %s', (_, row) => {
    expect(toMenuPage(row)).toBeNull();
  });

  it('lists each title and address once, in the order given', () => {
    const open = item('LIST', { title: 'Open', name: 'incident' });
    const pages = toMenuPages([open, item('HOMEPAGE'), { ...open }, item('LIST', { title: 'Open', name: 'problem' })]);
    expect(pages.map((page) => page.path)).toEqual(['/incident_list.do', '/problem_list.do']);
  });
});

describe('the menu source', () => {
  const menuRequests = (parts: ReturnType<typeof setup>) => parts.instance.api('/api/now/table/sys_app_module');

  it('reads the active menu items and saves their pages for the host', async () => {
    const parts = setup();
    const list = await parts.menu.refresh();
    expect(list.pages.map((page) => page.title)).toEqual(['Open', 'Create New', 'All', 'Scripts - Background']);
    for (const request of menuRequests(parts)) {
      const params = new URL(request.url).searchParams;
      expect(params.get('sysparm_query')).toBe('active=true^ORDERBYsys_id');
      expect(params.get('sysparm_fields')).toBe(MENU_FIELDS.join(','));
    }
    expect(await parts.store.getMenu(HOST)).toEqual({ pages: list.pages, fresh: true });
    expect(await parts.menu.known()).toEqual({ pages: list.pages, fresh: true });
  });

  it('downloads when the palette opens only if there are no pages from the last 24 hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const parts = setup();
      parts.menu.prepare();
      await vi.waitFor(() => expect(parts.area.data[`menu:${HOST}`]).toBeDefined());
      const downloads = menuRequests(parts).length;
      parts.menu.prepare();
      await parts.menu.known();
      expect(menuRequests(parts)).toHaveLength(downloads);

      vi.setSystemTime(Date.now() + 24 * 3_600_000 + 1);
      expect(await parts.menu.known()).toMatchObject({ fresh: false });
      parts.menu.prepare();
      await vi.waitFor(() => expect(menuRequests(parts).length).toBeGreaterThan(downloads));
    } finally {
      vi.useRealTimers();
    }
  });

  it('downloads once, however many ask at the same time', async () => {
    const parts = setup();
    const [first, second] = await Promise.all([parts.menu.refresh(), parts.menu.refresh()]);
    expect(first).toBe(second);
    const offsets = menuRequests(parts).map((request) => new URL(request.url).searchParams.get('sysparm_offset'));
    expect(new Set(offsets).size).toBe(offsets.length);
  });

  it('says why when the menu cannot be read, and keeps the saved pages', async () => {
    const parts = setup();
    await parts.menu.refresh();
    parts.instance.options.forbidden = ['sys_app_module'];
    const list = await parts.menu.refresh();
    expect(list.pages).toEqual([]);
    expect(list.problem).toBeInstanceOf(NoAccess);
    expect((await parts.menu.known())?.pages).toHaveLength(4);
  });

  it('stops when the session has ended, like every other request', async () => {
    const parts = setup({ loggedIn: false });
    await expect(parts.menu.refresh()).rejects.toBeInstanceOf(SessionExpired);
  });
});
