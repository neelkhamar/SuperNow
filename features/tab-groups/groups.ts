import type { Browser, browser } from 'wxt/browser';
import type { Env, Settings } from '@/core/settings';
import { isInstanceUrl } from '@/core/servicenow/urls';

type Tab = Browser.tabs.Tab;
type Color = Browser.tabGroups.TabGroup['color'];

/** The parts of the extension API that grouping uses. Tests pass a stand-in. */
export type GroupApi = Pick<typeof browser, 'tabs' | 'tabGroups'>;

/** Chrome's value for a tab that is in no group. */
const NO_GROUP = -1;
const SUFFIX = '.service-now.com';

/** PLAN.md section 8.2: green for dev, yellow for test, red for production. */
const COLORS: Record<Env, Color> = { dev: 'green', test: 'yellow', prod: 'red', unknown: 'grey' };

/** The group's name and colour: the instance's name from the settings, or its subdomain. */
export function groupLook(settings: Settings, host: string): { title: string; color: Color } {
  const instance = settings.instances.find((item) => item.host === host);
  return {
    title: instance?.alias ?? (host.endsWith(SUFFIX) ? host.slice(0, -SUFFIX.length) : host),
    color: COLORS[instance?.env ?? 'unknown'],
  };
}

/**
 * Puts instance tabs into one group per instance (PLAN.md section 8.2). A tab
 * that is already in a group, or pinned, is never moved. Work is done one tab
 * at a time, so two tabs of a new instance end up in one group, not two.
 */
export function createTabGrouper(api: GroupApi, settings: () => Promise<Settings>) {
  let queue = Promise.resolve();

  async function group(tabId: number): Promise<void> {
    const current = await settings();
    if (!current.tabGroups) return;
    // Look again: the tab may have moved, changed or closed while it waited.
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab || !isInstanceUrl(tab.url) || tab.groupId !== NO_GROUP || tab.pinned) return;
    const { title, color } = groupLook(current, new URL(tab.url).host);
    const [existing] = await api.tabGroups.query({ windowId: tab.windowId, title, color });
    if (existing) {
      await api.tabs.group({ groupId: existing.id, tabIds: tabId });
      return;
    }
    const groupId = await api.tabs.group({ tabIds: tabId, createProperties: { windowId: tab.windowId } });
    await api.tabGroups.update(groupId, { title, color });
  }

  const later = (tabId: number) => {
    // A window that cannot hold groups, such as a pop-up, refuses: leave its tab where it is.
    queue = queue.then(() => group(tabId)).catch(() => undefined);
    return queue;
  };

  return {
    /** A tab changed. Only a new address on an instance matters. */
    onTabUpdated(tabId: number, change: { url?: string; status?: string }, tab: Tab): Promise<void> {
      if (!isInstanceUrl(tab.url) || (change.url === undefined && change.status !== 'complete')) return Promise.resolve();
      return later(tabId);
    },
    /** Groups every open instance tab that is in no group, as when the user turns grouping on. */
    async groupOpenTabs(): Promise<void> {
      if (!(await settings()).tabGroups) return;
      const tabs = await api.tabs.query({ url: `https://*${SUFFIX}/*`, groupId: NO_GROUP, pinned: false });
      await Promise.all(tabs.flatMap((tab) => (tab.id === undefined ? [] : [later(tab.id)])));
    },
  };
}
