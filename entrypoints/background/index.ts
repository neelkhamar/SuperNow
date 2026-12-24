import { browser } from 'wxt/browser';
import { store } from '@/core/storage';
import { createTabGrouper } from '@/features/tab-groups/groups';
import { createWorker } from './worker';

export default defineBackground(() => {
  const settings = async () => (await store.getSettings()).settings;
  const worker = createWorker(browser, { settings });
  const grouper = createTabGrouper(browser, settings);
  browser.commands.onCommand.addListener((command, tab) => void worker.onCommand(command, tab));
  browser.action.onClicked.addListener((tab) => void worker.onIconClick(tab));
  browser.runtime.onInstalled.addListener((details) => void worker.onInstalled(details));
  browser.omnibox.onInputChanged.addListener((text, suggest) => void worker.onOmniboxInput(text, suggest));
  browser.omnibox.onInputEntered.addListener((text, disposition) => void worker.onOmniboxEnter(text, disposition));
  browser.tabs.onUpdated.addListener((tabId, change, tab) => void grouper.onTabUpdated(tabId, change, tab));
  // Turning grouping on groups the tabs that are already open.
  store.onSettingsChange(() => void grouper.groupOpenTabs());
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    void worker.onMessage(message, sender).then(respond);
    return true;
  });
});
