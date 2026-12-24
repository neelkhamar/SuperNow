import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { browser } from 'wxt/browser';
import { HOST, IDS, ORIGIN, bigMenu, bigTables, mockOptions, slowInstance } from '../mock/instance';
import { dialog, expect, listsLoaded, openInstance, resultRows, searchBox, test } from './fixtures';

declare const chrome: typeof browser;

/** Records in base tables outside the common ones: the last one the full search reaches, and another. */
const LAST_BASE = '90000000000000000000000000000009';
const OTHER_BASE = '91000000000000000000000000000091';

interface Timing {
  search: string;
  seconds: number;
  limit: number;
}

/**
 * Real browser, real timers, on a large instance (6,000 tables, about 2,950
 * base tables) whose answers take as long as `slowInstance` says. Those times
 * are assumptions: the numbers show how many round trips a search needs and
 * how they overlap, not how fast a real instance is. Run check measures that.
 */
test.describe('speed on a large, slow instance', () => {
  test.use({
    mock: {
      tables: bigTables(),
      records: { ...mockOptions().records, [LAST_BASE]: 'zz_table_5848', [OTHER_BASE]: 'zz_table_5846' },
      latency: slowInstance,
    },
  });

  test('records open within the target times, on the first search and later ones', async ({ home, toggle, worker }) => {
    test.setTimeout(180_000);
    const timings: Timing[] = [];

    /**
     * Seconds from Enter until Chrome creates the record's tab, or until the "not found" toast.
     * Playwright itself takes about a second more to attach to a tab that an extension opens.
     */
    async function time(search: string, limit: number, id: string, path: string | null) {
      await toggle(home);
      await searchBox(home).fill(id);
      if (path) {
        await worker.evaluate((url) => {
          const scope = self as unknown as { opened?: Promise<number> };
          scope.opened = new Promise((resolve) => {
            const listener = (tab: { pendingUrl?: string; url?: string }) => {
              if ((tab.pendingUrl || tab.url) !== url) return;
              chrome.tabs.onCreated.removeListener(listener);
              resolve(Date.now());
            };
            chrome.tabs.onCreated.addListener(listener);
          });
        }, ORIGIN + path);
      }
      const began = Date.now();
      await home.keyboard.press('Enter');
      const ended = path
        ? await worker.evaluate(() => (self as unknown as { opened: Promise<number> }).opened)
        : await home
            .getByRole('alert')
            .getByText('No record found for this sys_id.')
            .waitFor({ timeout: 60_000 })
            .then(() => Date.now());
      timings.push({ search, seconds: (ended - began) / 1000, limit });
      for (const page of home.context().pages()) if (page !== home) await page.close();
      await home.bringToFront();
    }
    /** A new page, so nothing is kept in memory; storage stays unless `forget` is set. */
    async function reload(forget = false) {
      if (forget) await worker.evaluate(() => chrome.storage.local.clear());
      await openInstance(home, `${ORIGIN}/home.do`);
    }

    // A new instance: nothing stored yet.
    await reload(true);
    await time('new instance: common table', 2.5, IDS.incident, `/incident.do?sys_id=${IDS.incident}`);
    await reload(true);
    await time('new instance: configuration table', 2.5, IDS.scriptInclude, `/sys_script_include.do?sys_id=${IDS.scriptInclude}`);
    await reload(true);
    await time('new instance: custom table', 4, IDS.customAsset, `/u_asset_audit.do?sys_id=${IDS.customAsset}`);
    await reload(true);
    await time('new instance: last of the other base tables', 13, LAST_BASE, `/zz_table_5848.do?sys_id=${LAST_BASE}`);

    // Later: the table list and what was learned are stored.
    await expect
      .poll(() => worker.evaluate((key) => chrome.storage.local.get(key).then((items) => key in items), `tables:${HOST}`), {
        timeout: 30_000,
      })
      .toBe(true);
    await reload();
    await time('later: common table', 2, IDS.incident, `/incident.do?sys_id=${IDS.incident}`);
    await reload();
    await time('later: table where a sys_id was found before', 2, LAST_BASE, `/zz_table_5848.do?sys_id=${LAST_BASE}`);
    await reload();
    await time('later: custom table', 2.5, IDS.customChild, `/u_truck.do?sys_id=${IDS.customChild}`);
    await reload();
    await time('later: last but one of the other base tables', 10, OTHER_BASE, `/zz_table_5846.do?sys_id=${OTHER_BASE}`);
    await reload();
    await time('later: an id that does not exist', 10, IDS.missing, null);

    mkdirSync('test-results', { recursive: true });
    writeFileSync(join('test-results', 'speed.json'), `${JSON.stringify(timings, null, 2)}\n`);
    await test.info().attach('speed', { body: JSON.stringify(timings, null, 2), contentType: 'application/json' });
    for (const { search, seconds, limit } of timings) expect.soft(seconds, search).toBeLessThan(limit);
  });
});

/** A key whose handling took over 16 ms, as Chrome's Event Timing API reports it. */
interface SlowEvent {
  name: string;
  duration: number;
  /** Milliseconds since the page started. */
  at: number;
  waitHandleDraw: number[];
}

/**
 * The palette on a large instance: 6,000 tables and 3,000 menu pages, already
 * stored. Chrome's Event Timing API reports every key whose handling took more
 * than 16 ms, from the key press until the next frame was painted.
 */
test.describe('palette speed on a large instance', () => {
  test.use({ mock: { tables: bigTables(), menu: bigMenu() } });

  test('opens fast, and each key is answered within one frame or two', async ({ home, toggle, worker }) => {
    await toggle(home);
    await listsLoaded(worker, HOST);
    // A new page: nothing in memory, the lists in storage.
    await openInstance(home, `${ORIGIN}/home.do`);
    await home.evaluate(() => {
      const scope = window as unknown as { slow: SlowEvent[] };
      scope.slow = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as PerformanceEventTiming[]) {
          const { name, duration, startTime, processingStart, processingEnd } = entry;
          // Where the time went: waiting for the page, our handlers, then layout and paint.
          const parts = [processingStart - startTime, processingEnd - processingStart, startTime + duration - processingEnd].map(
            Math.round,
          );
          scope.slow.push({ name, duration, at: Math.round(startTime), waitHandleDraw: parts });
        }
      }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    });

    const began = Date.now();
    await toggle(home);
    await expect(searchBox(home)).toBeFocused();
    const open = Date.now() - began;

    // Wait for the stored lists, then type like a person: one key every 60 ms.
    await expect(dialog(home).getByRole('button', { name: 'Search System Properties' })).toBeVisible();
    await home.waitForTimeout(500);
    const typed = Date.now();
    await home.keyboard.type('module 2999', { delay: 60 });
    await expect(resultRows(home).first().locator('strong')).toHaveText('Module 2999 report');
    const answered = Date.now() - typed;
    await home.keyboard.press('Control+a');
    await home.keyboard.type('tabel 123', { delay: 60 });
    // No quick match: the fuzzy matches arrive once typing pauses.
    await expect(resultRows(home).first().locator('strong')).toHaveText(/^Table 123/);
    await home.waitForTimeout(400);

    const slow = await home.evaluate(() => (window as unknown as { slow: SlowEvent[] }).slow);
    const keys = slow.filter((entry) => /^key|^input/.test(entry.name));
    const slowest = Math.max(0, ...keys.map((entry) => entry.duration));
    const timings = { openMs: open, typeAndAnswerMs: answered, slowestKeyMs: slowest, keysOver16Ms: keys.length, keys };
    mkdirSync('test-results', { recursive: true });
    writeFileSync(join('test-results', 'palette-speed.json'), `${JSON.stringify(timings, null, 2)}\n`);
    await test.info().attach('palette speed', { body: JSON.stringify(timings, null, 2), contentType: 'application/json' });
    expect.soft(open, 'open').toBeLessThan(400);
    expect.soft(slowest, 'slowest key').toBeLessThan(100);
  });
});

test.describe('XML viewer speed', () => {
  test('opens within a second the first time on a page, when it adds its editor, and faster after', async ({ home, fire }) => {
    await openInstance(home, `${ORIGIN}/incident.do?sys_id=${IDS.incident}`);
    const times: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      await fire('shortcut', home);
      const button = dialog(home).getByRole('button', { name: 'View XML', exact: true });
      await button.waitFor();
      const start = Date.now();
      await button.click();
      await home.locator('supernow-palette .cm-content').waitFor();
      times.push(Date.now() - start);
      await home.keyboard.press('Escape');
      await expect(home.locator('supernow-palette .xml-panel')).toHaveCount(0);
    }
    const said = `opened in ${times.join(', ')} ms`;
    expect(times[0], said).toBeLessThan(1000);
    expect(Math.max(...times.slice(1)), said).toBeLessThan(400);
  });
});

test.describe('code tools speed', () => {
  test('the diff editor and the script editor are ready within a second of opening their page', async ({ home }) => {
    const times: Record<string, number> = {};
    for (const [name, path, ready] of [
      ['diff editor', '/diff-editor.do', home.getByRole('main', { name: 'SuperNow diff editor' }).locator('.cm-mergeView')],
      ['script editor', '/sys.scripts.do', home.getByRole('textbox', { name: 'Background script' })],
    ] as const) {
      const start = Date.now();
      await home.goto(`${ORIGIN}${path}`);
      await ready.waitFor();
      times[name] = Date.now() - start;
    }
    const said = `ready in ${JSON.stringify(times)} ms`;
    expect(times['diff editor'], said).toBeLessThan(1000);
    expect(times['script editor'], said).toBeLessThan(1000);
  });
});
