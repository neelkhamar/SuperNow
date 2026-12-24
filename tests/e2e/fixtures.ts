import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Frame, Locator, Page, Worker } from '@playwright/test';
import { test as base, chromium } from '@playwright/test';
import type { browser } from 'wxt/browser';
import type { MockOptions } from '../mock/instance';
import { MockInstance, ORIGIN, mockOptions } from '../mock/instance';

/** Exists inside `worker.evaluate`. */
declare const chrome: typeof browser;
type TestEvent = { dispatch: (...args: unknown[]) => void };

const DIST = join(import.meta.dirname, '../../.output/chrome-mv3');
export const HOME = `${ORIGIN}/home.do`;
export const SECOND_HOST = 'second.mock.service-now.com';
export const SECOND_ORIGIN = `https://${SECOND_HOST}`;

export interface OpenTab {
  url: string;
  active: boolean;
  index: number;
  windowId: number;
}

const LAUNCH = {
  channel: 'chromium',
  headless: true,
  args: [
    `--disable-extensions-except=${DIST}`,
    `--load-extension=${DIST}`,
    // Nothing may leave this computer, even from a tab that Playwright has not attached to yet.
    '--host-resolver-rules=MAP * ~NOTFOUND',
    // Draw pages the way Chrome does on a computer without a usable graphics card. Headless
    // Chrome otherwise draws on an emulated one, whose speed varies so much that a frame
    // can wait half a second for it, and no user's Chrome draws pages that way.
    '--disable-gpu',
  ],
};

/**
 * Starts Chrome with the extension and a new profile. Now and then Chrome exits while it
 * starts, before any test step has run, so a failed start is tried once more with another
 * profile. A second failure fails the test.
 */
async function launch(onRestart: () => void): Promise<{ context: BrowserContext; profile: string }> {
  for (let attempt = 1; ; attempt += 1) {
    const profile = await mkdtemp(join(tmpdir(), 'navigator-'));
    try {
      return { context: await chromium.launchPersistentContext(profile, LAUNCH), profile };
    } catch (error) {
      await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
      if (attempt === 2) throw error;
      onRestart();
    }
  }
}

interface Fixtures {
  /** Changes to the mock instance, set with test.use. */
  mock: Partial<MockOptions>;
  /** Changes to the second mock instance, set with test.use. */
  secondMock: Partial<MockOptions>;
  /** Keeps the welcome page that opens after install. Other tests start without it. */
  keepWelcome: boolean;
  instance: MockInstance;
  /** Another instance, at SECOND_ORIGIN, with its own data, token and request log. */
  second: MockInstance;
  /** Addresses outside the mock instance that something tried to reach. */
  outside: string[];
  context: BrowserContext;
  worker: Worker;
  /** A page on the mock instance, with the content script ready. */
  home: Page;
  /** Sends the message that the keyboard shortcut sends. */
  toggle: (page: Page) => Promise<void>;
  /** Fires Chrome's own event for the shortcut or the toolbar icon, as if the user used it on this page. */
  fire: (event: 'shortcut' | 'icon', page: Page) => Promise<void>;
  /** Every open tab, with the address Chrome was told to open. */
  tabs: () => Promise<OpenTab[]>;
  badge: (page: Page) => Promise<string>;
}

export const test = base.extend<Fixtures>({
  mock: [{}, { option: true }],
  secondMock: [{}, { option: true }],
  keepWelcome: [false, { option: true }],

  instance: async ({ mock }, use) => {
    await use(new MockInstance(mockOptions(mock)));
  },

  second: async ({ secondMock }, use) => {
    await use(new MockInstance(mockOptions({ token: 'second-mock-token-do-not-leak', ...secondMock })));
  },

  outside: async ({}, use) => {
    await use([]);
  },

  context: async ({ instance, second, outside }, use, testInfo) => {
    const { context, profile } = await launch(() =>
      testInfo.annotations.push({ type: 'browser restart', description: 'Chrome exited while it started, so it was started again.' }),
    );
    await context.route(/^https?:/, async (route) => {
      const request = route.request();
      const target = request.url().startsWith(`${ORIGIN}/`) ? instance : request.url().startsWith(`${SECOND_ORIGIN}/`) ? second : null;
      if (!target) {
        outside.push(request.url());
        return route.abort();
      }
      if (target.offline && request.url().includes('/api/')) return route.abort('connectionfailed');
      const answer = target.respond({
        method: request.method(),
        url: request.url(),
        headers: { ...request.headers(), ...(request.isNavigationRequest() ? { 'sec-fetch-mode': 'navigate' } : {}) },
        body: request.postData(),
      });
      if (answer.delay) await new Promise((resolve) => setTimeout(resolve, answer.delay));
      // The page may be gone, or the request cancelled, by now.
      await route
        .fulfill({ status: answer.status, contentType: answer.contentType, body: answer.body })
        .catch(() => undefined);
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await use(context);
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  },

  worker: async ({ context, keepWelcome }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // Every test installs the extension afresh, so the welcome page opens each time.
    await expect
      .poll(() =>
        worker.evaluate(async (keep) => {
          const [tab] = await chrome.tabs.query({ url: chrome.runtime.getURL('/welcome.html') });
          if (tab?.id !== undefined && !keep) await chrome.tabs.remove(tab.id);
          return tab !== undefined;
        }, keepWelcome),
      )
      .toBe(true);
    await use(worker);
  },

  home: async ({ context, worker }, use) => {
    void worker;
    const page = context.pages()[0] ?? (await context.newPage());
    await openInstance(page, HOME);
    await use(page);
  },

  toggle: async ({ worker }, use) => {
    await use(async (page) => {
      const answer = await worker.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        return (await chrome.tabs.sendMessage(tab?.id as number, { type: 'palette.toggle' }, { frameId: 0 })) as unknown;
      }, page.url());
      expect(answer).toEqual({ ok: true, data: null });
    });
  },

  fire: async ({ worker }, use) => {
    await use(async (event, page) => {
      await page.bringToFront();
      await worker.evaluate(async (name) => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (name === 'icon') (chrome.action.onClicked as unknown as TestEvent).dispatch(tab);
        else (chrome.commands.onCommand as unknown as TestEvent).dispatch('open-palette', tab);
      }, event);
    });
  },

  tabs: async ({ worker }, use) => {
    await use(() =>
      worker.evaluate(async () =>
        (await chrome.tabs.query({})).map((tab) => ({
          url: tab.pendingUrl || tab.url || '',
          active: tab.active,
          index: tab.index,
          windowId: tab.windowId,
        })),
      ),
    );
  },

  badge: async ({ worker }, use) => {
    await use(async (page) => {
      await page.bringToFront();
      return worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return chrome.action.getBadgeText({ tabId: tab?.id });
      });
    });
  },
});

export const { expect } = test;

export async function openInstance(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.locator('supernow-palette').waitFor({ state: 'attached' });
}

export const dialog = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
export const searchBox = (page: Page) => page.getByRole('textbox', { name: 'Search' });
export const toast = (page: Page) => page.locator('supernow-palette .toast');

/** The rows of the result list. */
export const resultRows = (page: Page) => dialog(page).locator('.row');

/** Waits until the result list stops changing: the fuzzy matches are added once typing pauses. */
export async function resultsSettled(page: Page): Promise<void> {
  await expect(dialog(page).locator('.results')).toHaveAttribute('aria-busy', 'false');
}

/** Waits until the instance's own tables and menu are saved, so the palette searches them. */
export async function listsLoaded(worker: Worker, host: string): Promise<void> {
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get(null).then((items) => Object.keys(items))))
    .toEqual(expect.arrayContaining([`tables:${host}`, `menu:${host}`]));
}

/** Opens one of the extension's own pages, such as options.html, in a new tab. */
export async function extensionPage(context: BrowserContext, worker: Worker, file: 'options.html' | 'welcome.html'): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/${file}`);
  return page;
}

/** The settings as they are saved, or undefined when none are. */
export const storedSettings = (worker: Worker) =>
  worker.evaluate(async () => (await chrome.storage.local.get('settings')).settings as Record<string, unknown> | undefined);

export async function storeSettings(worker: Worker, settings: unknown): Promise<void> {
  await worker.evaluate(async (value) => chrome.storage.local.set({ settings: value }), settings);
}

/** Saved background scripts, as the script editor keeps them (PLAN.md section 5.2). */
export async function storeScripts(worker: Worker, scripts: Array<[string, string]>): Promise<void> {
  const value = scripts.map(([name, text]) => ({ name, text, savedAt: 1 }));
  await worker.evaluate(async (saved) => chrome.storage.local.set({ scripts: saved }), value);
}

export async function storedScripts(worker: Worker): Promise<Array<[string, string]>> {
  const { scripts } = await worker.evaluate(() => chrome.storage.local.get('scripts'));
  return ((scripts ?? []) as Array<{ name: string; text: string }>).map((script) => [script.name, script.text]);
}

/** The script editor on the background script page, in the page or in a frame of it. */
export async function scriptEditor(page: Page | Frame): Promise<Locator> {
  const editor = page.getByRole('region', { name: 'SuperNow script editor' });
  await expect(editor.getByRole('textbox', { name: 'Background script' })).toBeVisible();
  return editor;
}

/** Types into the script editor, at the end of its text. */
export async function typeScript(editor: Locator, text: string): Promise<void> {
  const box = editor.getByRole('textbox', { name: 'Background script' });
  await box.click();
  await box.press('Control+End');
  await box.pressSequentially(text);
}

/** Chooses this file in the file dialog that the click opens. */
export async function chooseFile(page: Page, click: () => Promise<void>, name: string, text: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await click();
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
}

/** Opens the palette, types the sys_id and presses Enter. */
export async function searchFor(page: Page, toggle: (page: Page) => Promise<void>, id: string): Promise<void> {
  await toggle(page);
  await searchBox(page).fill(id);
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
}

/** Checks that exactly this address opened: one new tab, active, next to the tab it came from. */
export async function expectNewTab(tabs: () => Promise<OpenTab[]>, before: OpenTab[], url: string): Promise<void> {
  const from = before.find((tab) => tab.active);
  // Chrome briefly reports no address while a page loads, so wait for the whole state at once.
  await expect
    .poll(async () => {
      const after = await tabs();
      return { count: after.length, active: after.find((tab) => tab.active) };
    })
    .toEqual({
      count: before.length + 1,
      active: { url, active: true, index: (from?.index ?? 0) + 1, windowId: from?.windowId },
    });
}
