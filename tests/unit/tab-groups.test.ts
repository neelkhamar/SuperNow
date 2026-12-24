import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '@/core/settings';
import type { GroupApi } from '@/features/tab-groups/groups';
import { createTabGrouper, groupLook } from '@/features/tab-groups/groups';

const settings = {
  ...defaultSettings(),
  tabGroups: true,
  instances: [
    { alias: 'dev1', host: 'mock.service-now.com', env: 'dev' as const },
    { alias: 'prod', host: 'second.mock.service-now.com', env: 'prod' as const },
  ],
};

interface FakeTab {
  id: number;
  url: string;
  windowId: number;
  groupId: number;
  pinned: boolean;
}

function setup(tabs: FakeTab[], groups: Array<{ id: number; title: string; color: string; windowId: number }> = [], saved = settings) {
  const api = {
    tabs: {
      get: vi.fn((id: number) => {
        const tab = tabs.find((item) => item.id === id);
        return tab ? Promise.resolve({ ...tab }) : Promise.reject(new Error('No tab'));
      }),
      query: vi.fn(() => Promise.resolve(tabs.filter((tab) => tab.groupId === -1 && !tab.pinned && tab.url.includes('.service-now.com/')))),
      group: vi.fn((options: { groupId?: number; tabIds: number }) => {
        const groupId = options.groupId ?? 100 + groups.length;
        if (options.groupId === undefined) groups.push({ id: groupId, title: '', color: 'grey', windowId: 1 });
        const tab = tabs.find((item) => item.id === options.tabIds);
        if (tab) tab.groupId = groupId;
        return Promise.resolve(groupId);
      }),
    },
    tabGroups: {
      query: vi.fn((info: { windowId: number; title: string; color: string }) =>
        Promise.resolve(groups.filter((item) => item.windowId === info.windowId && item.title === info.title && item.color === info.color)),
      ),
      update: vi.fn((id: number, change: { title: string; color: string }) => {
        Object.assign(groups.find((item) => item.id === id) ?? {}, change);
        return Promise.resolve({});
      }),
    },
  };
  const grouper = createTabGrouper(api as unknown as GroupApi, () => Promise.resolve(saved));
  const update = (tab: FakeTab, change: { url?: string; status?: string } = { url: tab.url }) =>
    grouper.onTabUpdated(tab.id, change, tab as never);
  return { api, grouper, update, groups };
}

const tab = (id: number, url: string, extra: Partial<FakeTab> = {}): FakeTab => ({
  id,
  url,
  windowId: 1,
  groupId: -1,
  pinned: false,
  ...extra,
});

describe('tab groups', () => {
  it('names a group after the instance and colours it by environment', () => {
    expect(groupLook(settings, 'mock.service-now.com')).toEqual({ title: 'dev1', color: 'green' });
    expect(groupLook(settings, 'second.mock.service-now.com')).toEqual({ title: 'prod', color: 'red' });
    expect(
      groupLook({ ...settings, instances: [{ alias: 't', host: 'mock.service-now.com', env: 'test' }] }, 'mock.service-now.com'),
    ).toEqual({
      title: 't',
      color: 'yellow',
    });
    // Not in the settings: the subdomain, in grey.
    expect(groupLook(settings, 'example.service-now.com')).toEqual({ title: 'example', color: 'grey' });
  });

  it('makes one group for two tabs of the same instance that load together', async () => {
    const tabs = [tab(1, 'https://mock.service-now.com/home.do'), tab(2, 'https://mock.service-now.com/incident_list.do')];
    const { api, update, groups } = setup(tabs);
    await Promise.all(tabs.map((item) => update(item)));
    expect(groups).toEqual([{ id: 100, title: 'dev1', color: 'green', windowId: 1 }]);
    expect(tabs.map((item) => item.groupId)).toEqual([100, 100]);
    expect(api.tabs.group).toHaveBeenNthCalledWith(1, { tabIds: 1, createProperties: { windowId: 1 } });
    expect(api.tabs.group).toHaveBeenNthCalledWith(2, { groupId: 100, tabIds: 2 });
  });

  it('never moves a tab that is in a group, or pinned, and leaves other sites alone', async () => {
    const tabs = [
      tab(1, 'https://mock.service-now.com/home.do', { groupId: 7 }),
      tab(2, 'https://mock.service-now.com/home.do', { pinned: true }),
      tab(3, 'https://example.org/'),
    ];
    const { api, update } = setup(tabs);
    for (const item of tabs) await update(item);
    expect(api.tabs.group).not.toHaveBeenCalled();
    expect(api.tabs.get).toHaveBeenCalledTimes(2);
  });

  it('waits for a new address or the end of loading, and does nothing when grouping is off', async () => {
    const first = tab(1, 'https://mock.service-now.com/home.do');
    const busy = setup([first]);
    await busy.update(first, { status: 'loading' });
    await busy.update(first, { title: 'x' } as never);
    expect(busy.api.tabs.get).not.toHaveBeenCalled();
    await busy.update(first, { status: 'complete' });
    expect(busy.api.tabs.group).toHaveBeenCalledOnce();

    const off = setup([tab(1, 'https://mock.service-now.com/home.do')], [], { ...settings, tabGroups: false });
    await off.update(tab(1, 'https://mock.service-now.com/home.do'));
    await off.grouper.groupOpenTabs();
    expect(off.api.tabs.group).not.toHaveBeenCalled();
    expect(off.api.tabs.query).not.toHaveBeenCalled();
  });

  it('groups the open instance tabs when grouping is turned on', async () => {
    const tabs = [
      tab(1, 'https://mock.service-now.com/home.do'),
      tab(2, 'https://second.mock.service-now.com/home.do'),
      tab(3, 'https://mock.service-now.com/sys_user_list.do'),
    ];
    const { grouper, groups } = setup(tabs);
    await grouper.groupOpenTabs();
    expect(groups.map(({ title, color }) => [title, color])).toEqual([
      ['dev1', 'green'],
      ['prod', 'red'],
    ]);
    expect(tabs.map((item) => item.groupId)).toEqual([100, 101, 100]);
  });

  it('keeps going after a window refuses groups', async () => {
    const tabs = [tab(1, 'https://mock.service-now.com/home.do'), tab(2, 'https://mock.service-now.com/a.do')];
    const { api, update } = setup(tabs);
    api.tabs.group.mockRejectedValueOnce(new Error('Grouping is not supported by tabs in this window.'));
    await update(tabs[0] as FakeTab);
    await update(tabs[1] as FakeTab);
    expect(tabs.map((item) => item.groupId)).toEqual([-1, 100]);
  });
});
