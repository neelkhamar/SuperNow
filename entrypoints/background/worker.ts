import type { Browser, browser } from 'wxt/browser';
import type { Answer, Answers, Message } from '@/core/messaging';
import { MessageFailed, NO_INSTANCE_TAB, answerMessage, readAnswer } from '@/core/messaging';
import type { ShortcutHandlers } from '@/core/registry';
import type { FrameToken } from '@/core/servicenow/token';
import { pickToken, readFrameToken } from '@/core/servicenow/token';
import { isInstanceUrl, urlOnOrigin } from '@/core/servicenow/urls';
import type { Settings } from '@/core/settings';
import type { Suggestion } from '@/features/switcher/omnibox';
import { omniboxDefault, omniboxSuggestions, omniboxTarget } from '@/features/switcher/omnibox';

type Tab = Browser.tabs.Tab;
type Sender = Browser.runtime.MessageSender;

/** The parts of the extension API that the worker uses. Tests pass a stand-in. */
export type WorkerApi = Pick<typeof browser, 'tabs' | 'scripting' | 'action' | 'runtime' | 'omnibox'>;

/** What the worker needs besides the extension API. Tests pass a stand-in. */
export interface WorkerDeps {
  settings: () => Promise<Settings>;
}

/** How Chrome asks to open what was chosen in the address bar. */
export type Disposition = 'currentTab' | 'newForegroundTab' | 'newBackgroundTab';

const PALETTE_SCRIPT = '/content-scripts/palette.js';
/** The XML viewer's editor, added to a page the first time it is needed (PLAN.md section 8.3). */
export const XML_EDITOR_SCRIPT = '/xml-editor.js';
const LOADING_WAIT_MS = 250;
const LOADING_TRIES = 40;
const BADGE_MS = 5000;
/** Chrome stops an idle worker after 30 seconds. Calling its API resets that clock. */
const KEEP_ALIVE_MS = 20_000;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createWorker(api: WorkerApi, deps: WorkerDeps) {
  /** Sends to the top frame. If nothing there answers, adds the content script and tries once more. */
  async function sendToPage<T extends Message['type']>(
    tabId: number,
    message: Extract<Message, { type: T }>,
  ): Promise<Answers[T]> {
    const send = () => readAnswer<T>(api.tabs.sendMessage(tabId, message, { frameId: 0 }));
    const trySend = async () => {
      try {
        return { answer: await send() };
      } catch (error) {
        if (error instanceof MessageFailed) throw error;
        return null;
      }
    };

    let sent = await trySend();
    // A page that is still loading gets the content script by itself.
    for (let i = 0; !sent && i < LOADING_TRIES && (await api.tabs.get(tabId)).status === 'loading'; i += 1) {
      await delay(LOADING_WAIT_MS);
      sent = await trySend();
    }
    if (sent) return sent.answer;
    await api.scripting.executeScript({ target: { tabId }, files: [PALETTE_SCRIPT] });
    return send();
  }

  /** The palette cannot appear on this page, so say so on the toolbar icon. */
  async function showUnavailable(tabId: number): Promise<void> {
    await api.action.setBadgeText({ tabId, text: '!' });
    await api.action.setTitle({ tabId, title: 'SuperNow works on ServiceNow pages. Open one, then press the shortcut.' });
    setTimeout(() => {
      // The tab may be closed by then.
      api.action.setBadgeText({ tabId, text: '' }).catch(() => undefined);
    }, BADGE_MS);
  }

  const shortcuts: ShortcutHandlers<Tab> = {
    async 'open-palette'(tab) {
      if (tab.id === undefined) return;
      if (isInstanceUrl(tab.url)) {
        try {
          await sendToPage(tab.id, { type: 'palette.toggle' });
          return;
        } catch {
          // For example an error page, where Chrome allows no scripts.
        }
      }
      await showUnavailable(tab.id);
    },
  };

  async function readToken(tabId: number) {
    const read = (allFrames: boolean) =>
      api.scripting.executeScript({ target: { tabId, allFrames }, world: 'MAIN', func: readFrameToken });
    // One frame that Chrome will not let us read must not hide the others.
    const results = await read(true).catch(() => read(false));
    return pickToken(results.map((item) => item.result).filter((frame): frame is FrameToken => !!frame));
  }

  const fromPage = (sender: Sender): Tab & { id: number } => {
    const { tab } = sender;
    if (tab?.id === undefined || sender.frameId !== 0 || !isInstanceUrl(sender.url)) throw new Error('Not allowed');
    return tab as Tab & { id: number };
  };

  return {
    async onCommand(command: string, tab: Tab | undefined): Promise<void> {
      if (tab && command in shortcuts) await shortcuts[command as keyof typeof shortcuts](tab);
    },

    /** Suggests saved instances while the user types after "hh" (PLAN.md section 8.1). */
    async onOmniboxInput(text: string, suggest: (suggestions: Suggestion[]) => void): Promise<void> {
      const { instances } = await deps.settings();
      await api.omnibox.setDefaultSuggestion({ description: omniboxDefault(text, instances) });
      suggest(omniboxSuggestions(text, instances));
    },

    async onOmniboxEnter(text: string, disposition: Disposition): Promise<void> {
      const target = omniboxTarget(text, (await deps.settings()).instances);
      const url = target.kind === 'instance' ? target.url : api.runtime.getURL('/options.html#instances');
      if (disposition === 'currentTab') {
        const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab?.id !== undefined) {
          await api.tabs.update(tab.id, { url });
          return;
        }
      }
      await api.tabs.create({ url, active: disposition !== 'newBackgroundTab' });
    },

    /** The welcome page opens once, after install (PLAN.md section 9), not after an update. */
    async onInstalled({ reason }: { reason: string }): Promise<void> {
      if (reason === 'install') await api.tabs.create({ url: api.runtime.getURL('/welcome.html'), active: true });
    },

    async onIconClick(tab: Tab): Promise<void> {
      const from = tab.id === undefined ? '' : `?tab=${tab.id}`;
      await api.tabs.create({
        url: `${api.runtime.getURL('/options.html')}${from}`,
        index: tab.index + 1,
        windowId: tab.windowId,
        active: true,
      });
    },

    onMessage(raw: unknown, sender: Sender): Promise<Answer> {
      if (sender.id !== api.runtime.id) return Promise.resolve({ ok: false, error: 'Not allowed' });
      /** From one of the extension's own pages to an instance tab, which does the reading. */
      async function forward<R>(tabId: number, send: () => Promise<R>): Promise<R> {
        if (!sender.url?.startsWith(api.runtime.getURL('/'))) throw new Error('Not allowed');
        // A closed tab rejects; it gets the same answer as a tab that left the instance.
        const tab = await api.tabs.get(tabId).catch(() => null);
        if (!isInstanceUrl(tab?.url)) throw new Error(NO_INSTANCE_TAB);
        const keepAlive = setInterval(() => void api.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
        try {
          return await send();
        } finally {
          clearInterval(keepAlive);
        }
      }
      return answerMessage<'token.get' | 'tab.open' | 'sn.request' | 'xml.editor' | 'codeSearch.open' | 'code.search'>(raw, {
        'token.get': () => readToken(fromPage(sender).id),

        async 'tab.open'({ path, mode }) {
          const tab = fromPage(sender);
          // Built from the sender's own address, so a page cannot open another site.
          const url = urlOnOrigin(new URL(sender.url as string).origin, path);
          if (!url) throw new Error('Invalid path');
          if (mode === 'current') await api.tabs.update(tab.id, { url });
          else {
            await api.tabs.create({
              url,
              index: tab.index + 1,
              windowId: tab.windowId,
              openerTabId: tab.id,
              active: true,
            });
          }
          return null;
        },

        async 'xml.editor'() {
          const tab = fromPage(sender);
          // Into the top frame, in the content scripts' own world, where the palette is.
          await api.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: [XML_EDITOR_SCRIPT] });
          return null;
        },

        async 'codeSearch.open'() {
          const tab = fromPage(sender);
          // The page searches through this tab, so it knows which one.
          await api.tabs.create({
            url: api.runtime.getURL(`/code-search.html?tab=${tab.id}`),
            index: tab.index + 1,
            windowId: tab.windowId,
            openerTabId: tab.id,
            active: true,
          });
          return null;
        },

        'sn.request': (message) => forward(message.tabId, () => sendToPage(message.tabId, message)),
        'code.search': (message) => forward(message.tabId, () => sendToPage(message.tabId, message)),
      });
    },
  };
}
