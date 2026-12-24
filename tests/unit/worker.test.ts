import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerApi } from '@/entrypoints/background/worker';
import { createWorker } from '@/entrypoints/background/worker';
import type { Settings } from '@/core/settings';
import { defaultSettings } from '@/core/settings';
import { IDS, ORIGIN, TOKEN } from '../mock/instance';

const EXTENSION = 'chrome-extension://abc';
const tab = { id: 7, index: 3, windowId: 2, url: `${ORIGIN}/home.do`, status: 'complete' };
const page = { id: 'abc', tab, frameId: 0, url: tab.url };
const options = { id: 'abc', url: `${EXTENSION}/options.html` };
const NO_RECEIVER = new Error('Could not establish connection. Receiving end does not exist.');

function setup(settings: Settings = defaultSettings()) {
  const api = {
    tabs: {
      create: vi.fn(() => Promise.resolve({})),
      update: vi.fn(() => Promise.resolve({})),
      query: vi.fn(() => Promise.resolve([tab])),
      get: vi.fn(() => Promise.resolve(tab)),
      sendMessage: vi.fn((): Promise<unknown> => Promise.resolve({ ok: true, data: null })),
    },
    scripting: { executeScript: vi.fn((): Promise<unknown> => Promise.resolve([])) },
    action: { setBadgeText: vi.fn(() => Promise.resolve()), setTitle: vi.fn(() => Promise.resolve()) },
    runtime: { id: 'abc', getURL: (path: string) => EXTENSION + path, getPlatformInfo: vi.fn(() => Promise.resolve({})) },
    omnibox: { setDefaultSuggestion: vi.fn(() => Promise.resolve()) },
  };
  const worker = createWorker(api as unknown as WorkerApi, { settings: () => Promise.resolve(settings) });
  const send = (message: unknown, sender: unknown = page) => worker.onMessage(message, sender as never);
  return { api, send, worker, press: (from: unknown = tab) => worker.onCommand('open-palette', from as never) };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('palette shortcut', () => {
  it('toggles the palette in the top frame', async () => {
    const { api, press } = setup();
    await press();
    expect(api.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(7, { type: 'palette.toggle' }, { frameId: 0 });
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
    expect(api.action.setBadgeText).not.toHaveBeenCalled();
  });

  it('adds the content script to a tab that was open before the install, and retries once', async () => {
    const { api, press } = setup();
    api.tabs.sendMessage.mockRejectedValueOnce(NO_RECEIVER);
    await press();
    expect(api.scripting.executeScript).toHaveBeenCalledExactlyOnceWith({ target: { tabId: 7 }, files: ['/content-scripts/palette.js'] });
    expect(api.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.action.setBadgeText).not.toHaveBeenCalled();
  });

  it('waits for a loading page instead of adding the script twice', async () => {
    const { api, press } = setup();
    api.tabs.sendMessage.mockRejectedValueOnce(NO_RECEIVER);
    api.tabs.get.mockResolvedValue({ ...tab, status: 'loading' });
    const pressed = press();
    await vi.advanceTimersByTimeAsync(250);
    await pressed;
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
    expect(api.tabs.sendMessage).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['another site', { ...tab, url: 'https://example.com/' }],
    ['a page whose address is hidden', { ...tab, url: undefined }],
  ])('shows "!" on the toolbar icon for 5 seconds on %s', async (_name, from) => {
    const { api, press } = setup();
    await press(from);
    expect(api.tabs.sendMessage).not.toHaveBeenCalled();
    expect(api.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 7, text: '!' });
    expect(api.action.setTitle).toHaveBeenCalledWith({
      tabId: 7,
      title: 'SuperNow works on ServiceNow pages. Open one, then press the shortcut.',
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 7, text: '' });
  });

  it('shows "!" when Chrome allows no script on the page', async () => {
    const { api, press } = setup();
    api.tabs.sendMessage.mockRejectedValue(NO_RECEIVER);
    api.scripting.executeScript.mockRejectedValue(new Error('Cannot access'));
    await press();
    expect(api.action.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: '!' });
  });
});

it('toolbar icon: opens Options next to the current tab', async () => {
  const { api, worker } = setup();
  await worker.onIconClick(tab as never);
  expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({
    url: `${EXTENSION}/options.html?tab=7`,
    index: 4,
    windowId: 2,
    active: true,
  });
});

describe('address bar: hh', () => {
  const settings = {
    ...defaultSettings(),
    instances: [
      { alias: 'dev1', host: 'mock.service-now.com', env: 'dev' as const },
      { alias: 'test1', host: 'second.mock.service-now.com', env: 'test' as const },
    ],
  };

  it('suggests saved instances while typing, and says what Enter does', async () => {
    const { api, worker } = setup(settings);
    const suggest = vi.fn();
    await worker.onOmniboxInput('dev1 incident', suggest);
    expect(suggest).toHaveBeenCalledExactlyOnceWith([
      { content: 'dev1 incident', description: '<match>dev1</match> <dim>mock.service-now.com, dev</dim> <dim>incident list</dim>' },
    ]);
    expect(api.omnibox.setDefaultSuggestion).toHaveBeenCalledExactlyOnceWith({
      description: 'Open the incident list of dev1 (mock.service-now.com)',
    });
  });

  it.each([
    ['dev1', 'newForegroundTab', 'https://mock.service-now.com/', true],
    ['TEST1 incident', 'newBackgroundTab', 'https://second.mock.service-now.com/incident_list.do', false],
  ] as const)('opens %s in a new tab', async (text, disposition, url, active) => {
    const { api, worker } = setup(settings);
    await worker.onOmniboxEnter(text, disposition);
    expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({ url, active });
  });

  it('can use the current tab, and opens Options at the instances when there is nothing to open', async () => {
    const { api, worker } = setup(settings);
    await worker.onOmniboxEnter('dev1 sys_user', 'currentTab');
    expect(api.tabs.update).toHaveBeenCalledExactlyOnceWith(7, { url: 'https://mock.service-now.com/sys_user_list.do' });
    await worker.onOmniboxEnter('', 'newForegroundTab');
    expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: `${EXTENSION}/options.html#instances`, active: true });
  });
});

it('opens the welcome page once, after install, and not after an update', async () => {
  const { api, worker } = setup();
  await worker.onInstalled({ reason: 'update' });
  await worker.onInstalled({ reason: 'chrome_update' });
  expect(api.tabs.create).not.toHaveBeenCalled();
  await worker.onInstalled({ reason: 'install' });
  expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: `${EXTENSION}/welcome.html`, active: true });
});

describe('tab.open', () => {
  const path = `/incident.do?sys_id=${IDS.incident}`;

  it('opens a new active tab next to the current one, in the same window', async () => {
    const { api, send } = setup();
    expect(await send({ type: 'tab.open', path, mode: 'new' })).toEqual({ ok: true, data: null });
    expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: ORIGIN + path, index: 4, windowId: 2, openerTabId: 7, active: true });
  });

  it('can use the current tab', async () => {
    const { api, send } = setup();
    await send({ type: 'tab.open', path, mode: 'current' });
    expect(api.tabs.update).toHaveBeenCalledExactlyOnceWith(7, { url: ORIGIN + path });
    expect(api.tabs.create).not.toHaveBeenCalled();
  });

  it.each(['//evil.example/', 'https://evil.example/', '/\\evil.example'])('refuses %s', async (bad) => {
    const { api, send } = setup();
    expect(await send({ type: 'tab.open', path: bad, mode: 'new' })).toEqual({ ok: false, error: 'Invalid path' });
    expect(api.tabs.create).not.toHaveBeenCalled();
  });

  it.each([
    ['another extension', { ...page, id: 'other' }],
    ['a frame', { ...page, frameId: 4 }],
    ['another site', { ...page, url: 'https://example.com/' }],
    ['a sender without a tab', options],
  ])('refuses %s', async (_name, sender) => {
    const { api, send } = setup();
    for (const message of [{ type: 'tab.open', path, mode: 'new' }, { type: 'token.get' }]) {
      expect(await send(message, sender)).toEqual({ ok: false, error: 'Not allowed' });
    }
    expect(api.tabs.create).not.toHaveBeenCalled();
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });
});

describe('token.get', () => {
  const result = [{ frameId: 0, result: { isTop: true, frameName: '', globalToken: TOKEN, fieldToken: null } }];

  it("reads the token in the page's own world, in every frame", async () => {
    const { api, send } = setup();
    api.scripting.executeScript.mockResolvedValue([{ frameId: 5, result: null }, ...result]);
    expect(await send({ type: 'token.get' })).toEqual({ ok: true, data: { token: TOKEN, source: 'top page' } });
    expect(api.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 7, allFrames: true }, world: 'MAIN' }),
    );
  });

  it('reads the top frame alone when a frame cannot be read', async () => {
    const { api, send } = setup();
    api.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access frame')).mockResolvedValue(result);
    expect(await send({ type: 'token.get' })).toMatchObject({ ok: true, data: { token: TOKEN } });
    expect(api.scripting.executeScript).toHaveBeenLastCalledWith(expect.objectContaining({ target: { tabId: 7, allFrames: false } }));
  });
});

describe('xml.editor', () => {
  it('adds the editor script to the top frame of the page that asks', async () => {
    const { api, send } = setup();
    expect(await send({ type: 'xml.editor' })).toEqual({ ok: true, data: null });
    expect(api.scripting.executeScript).toHaveBeenCalledExactlyOnceWith({ target: { tabId: 7, frameIds: [0] }, files: ['/xml-editor.js'] });
  });

  it("refuses a frame, a web page and the extension's own pages", async () => {
    const { api, send } = setup();
    for (const sender of [
      { ...page, frameId: 3 },
      { ...page, url: 'https://example.com/', tab: { ...tab, url: 'https://example.com/' } },
      options,
    ]) {
      expect(await send({ type: 'xml.editor' }, sender)).toEqual({ ok: false, error: 'Not allowed' });
    }
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });
});

describe('codeSearch.open', () => {
  it('opens the code search page next to the tab, naming the tab', async () => {
    const { api, send } = setup();
    expect(await send({ type: 'codeSearch.open' })).toEqual({ ok: true, data: null });
    expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({
      url: `${EXTENSION}/code-search.html?tab=7`,
      index: 4,
      windowId: 2,
      openerTabId: 7,
      active: true,
    });
  });

  it("refuses a frame, a web page and the extension's own pages", async () => {
    const { api, send } = setup();
    for (const sender of [{ ...page, frameId: 4 }, { ...page, url: 'https://example.com/' }, options]) {
      expect(await send({ type: 'codeSearch.open' }, sender)).toEqual({ ok: false, error: 'Not allowed' });
    }
    expect(api.tabs.create).not.toHaveBeenCalled();
  });
});

describe('code.search', () => {
  const message = { type: 'code.search', tabId: 7, term: 'GlideRecord' };

  it("forwards a search from the extension's own page to the instance tab's top frame", async () => {
    const { api, send } = setup();
    const results = { source: 'api', hits: [], more: false, skipped: [] };
    api.tabs.sendMessage.mockResolvedValue({ ok: true, data: results });
    expect(await send(message, options)).toEqual({ ok: true, data: results });
    expect(api.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(7, message, { frameId: 0 });
  });

  it('refuses a web page, a tab that is not an instance, and an empty or long term', async () => {
    const { api, send } = setup();
    expect(await send(message, page)).toEqual({ ok: false, error: 'Not allowed' });
    for (const term of ['', 'x'.repeat(201)])
      expect((await send({ ...message, term }, options)) as { ok: boolean }).toMatchObject({ ok: false });
    api.tabs.get.mockResolvedValue({ ...tab, url: 'https://example.com/' });
    expect(await send(message, options)).toEqual({ ok: false, error: 'Open this instance in a tab first' });
    api.tabs.get.mockRejectedValue(new Error('No tab with id: 7.'));
    expect(await send(message, options)).toEqual({ ok: false, error: 'Open this instance in a tab first' });
    expect(api.tabs.sendMessage).not.toHaveBeenCalled();
  });
});

describe('sn.request', () => {
  const message = { type: 'sn.request', tabId: 7, name: 'session' };

  it("forwards a named read from the extension's own page", async () => {
    const { api, send } = setup();
    api.tabs.sendMessage.mockResolvedValue({ ok: true, data: ['line'] });
    expect(await send(message, options)).toEqual({ ok: true, data: ['line'] });
    expect(api.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(7, message, { frameId: 0 });
  });

  it('refuses a web page, and a tab that is not an instance', async () => {
    const { api, send } = setup();
    expect(await send(message, page)).toEqual({ ok: false, error: 'Not allowed' });
    api.tabs.get.mockResolvedValue({ ...tab, url: 'https://example.com/' });
    expect(await send(message, options)).toEqual({ ok: false, error: 'Open this instance in a tab first' });
    expect(api.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the worker awake during a long check', async () => {
    const { api, send } = setup();
    let finish: (answer: unknown) => void = () => undefined;
    api.tabs.sendMessage.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const answer = send(message, options);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
    finish({ ok: true, data: [] });
    await answer;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
  });
});
