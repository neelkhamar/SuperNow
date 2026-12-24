import type { browser } from 'wxt/browser';
import { HOST, IDS, ORIGIN, TOKEN, defaultTables } from '../mock/instance';
import {
  dialog,
  expect,
  expectNewTab,
  listsLoaded,
  openInstance,
  resultRows,
  resultsSettled,
  searchBox,
  searchFor,
  test,
  toast,
} from './fixtures';

declare const chrome: typeof browser;

test('focus moves in, stays in, and goes back; the page sees none of the keys', async ({ home, toggle }) => {
  await home.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    document.addEventListener('keydown', (event) => seen.push(event.key));
  });
  await home.locator('#page-button').focus();
  await toggle(home);
  await expect(searchBox(home)).toBeFocused();
  await home.keyboard.type(IDS.incident);
  const refresh = home.getByRole('button', { name: 'Refresh table and menu lists' });
  const result = home.getByRole('button', { name: 'Open the record with this sys_id' });
  await home.keyboard.press('Tab');
  await expect(refresh).toBeFocused();
  await home.keyboard.press('Tab');
  await expect(result).toBeFocused();
  await home.keyboard.press('Tab');
  await expect(searchBox(home)).toBeFocused();
  await home.keyboard.press('Shift+Tab');
  await expect(result).toBeFocused();
  await home.keyboard.press('Escape');
  await expect(dialog(home)).toHaveCount(0);
  await expect(home.locator('#page-button')).toBeFocused();
  expect(await home.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});

test('the keyboard keeps working after a click, a question or a closed toast', async ({ home, toggle }) => {
  await toggle(home);
  const chosen = dialog(home).locator('.row.on');
  // The mouse click opens the question, and the arrow keys then choose.
  await dialog(home).getByRole('button', { name: 'Clear cache' }).click();
  await expect(searchBox(home)).toBeFocused();
  await expect(chosen).toHaveCount(0);
  await home.keyboard.press('Enter');
  await home.keyboard.press('ArrowDown');
  await expect(chosen).toHaveText('Yes, clear the cache');
  await home.keyboard.press('ArrowDown');
  await expect(chosen).toHaveText('Go back');
  await home.keyboard.press('Enter');
  // The button that had the focus is gone when its question shows.
  await dialog(home).getByRole('button', { name: 'Clear cache' }).focus();
  await home.keyboard.press('Enter');
  await expect(dialog(home)).toContainText('Clear the cache on this instance?');
  await expect(searchBox(home)).toBeFocused();
  await expect(chosen).toHaveCount(0);
  await home.keyboard.type('stats');
  await expect(chosen).toContainText('Stats');
  await home.getByRole('button', { name: 'Refresh table and menu lists' }).click();
  await expect(toast(home)).toContainText('Reloaded');
  await home.getByRole('button', { name: 'Close message' }).click();
  await expect(searchBox(home)).toBeFocused();
  await dialog(home).locator('.foot').click();
  await expect(searchBox(home)).toBeFocused();
});

test('text that matches nothing says so, and Enter keeps the palette open', async ({ home, toggle, tabs }) => {
  const before = await tabs();
  await toggle(home);
  await searchBox(home).fill('zzqqxxyy');
  await expect(dialog(home)).toContainText('No results found');
  await home.keyboard.press('Enter');
  await expect(dialog(home)).toBeVisible();
  await expect(toast(home)).toHaveCount(0);
  expect(await tabs()).toEqual(before);
});

// Changed by the user: the palette opens in the middle of the page, not near the top (PLAN.md section 6.1).
test('opens in the middle of the page, and stays there while the results change', async ({ home, toggle }) => {
  const middle = async () => {
    const box = await dialog(home).boundingBox();
    return box && { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), height: Math.round(box.height) };
  };
  const { width, height } = home.viewportSize() ?? { width: 0, height: 0 };
  await toggle(home);
  const empty = await middle();
  expect(empty).toEqual({ x: Math.round(width / 2), y: Math.round(height / 2), height: 560 });
  for (const text of ['s', 'zzqqxxyy', '']) {
    await searchBox(home).fill(text);
    await resultsSettled(home);
    expect(await middle(), `with "${text}" typed`).toEqual(empty);
  }
  // In a short window it fits, with the same margin above and below.
  await home.setViewportSize({ width: 1000, height: 400 });
  expect(await dialog(home).boundingBox()).toMatchObject({ y: 12, height: 376 });
});

test('the first row is chosen, and the arrow keys move through the rows and around the ends', async ({ home, toggle, tabs, worker }) => {
  await toggle(home);
  await listsLoaded(worker, HOST);
  await searchBox(home).fill('sys_user');
  const names = resultRows(home).locator('.text > span');
  const chosen = dialog(home).locator('.row.on .text > span');
  await expect(names.first()).toHaveText('sys_user');
  await resultsSettled(home);
  const all = await names.allInnerTexts();
  await expect(chosen).toHaveText('sys_user');
  await home.keyboard.press('ArrowUp');
  await expect(chosen).toHaveText(all.at(-1) ?? '');
  await home.keyboard.press('ArrowDown');
  await home.keyboard.press('ArrowDown');
  await expect(chosen).toHaveText(all[1] ?? '');
  const before = await tabs();
  await home.keyboard.press('Enter');
  await expectNewTab(tabs, before, `${ORIGIN}/${all[1]}_list.do`);
});

test('a shortcut with a colon searches its table, and Enter during the wait opens the first record', async ({
  home,
  toggle,
  tabs,
  instance,
}) => {
  await toggle(home);
  await searchBox(home).fill('si: ajax');
  await home.keyboard.press('Enter');
  await expect(dialog(home).locator('.scope')).toHaveText('Script Includes');
  await expect(searchBox(home)).toHaveValue('ajax');
  await expect(resultRows(home).locator('strong')).toHaveText(['MockAjaxHelper']);
  await searchBox(home).fill('mockutils');
  const before = await tabs();
  await home.keyboard.press('Enter');
  await expectNewTab(tabs, before, `${ORIGIN}/sys_script_include.do?sys_id=${instance.options.rowsOf.sys_script_include?.[2]?.sys_id}`);
});

test.describe('a shortcut table the role cannot read', () => {
  test.use({ mock: { forbidden: ['v_plugin'] } });
  test('says so, then the shortcut is gone from this instance', async ({ home, toggle }) => {
    const plugins = dialog(home).getByRole('button', { name: 'Search Plugins' });
    await toggle(home);
    await expect(plugins).toBeVisible();
    await searchBox(home).fill('p');
    await home.keyboard.press('Tab');
    await searchBox(home).fill('mock');
    await expect(dialog(home).locator('.failed')).toHaveText(
      'This instance refused v_plugin, so the "p" shortcut is now hidden here. Run check on the Options page says why.',
    );
    await searchBox(home).fill('');
    await home.keyboard.press('Backspace');
    await expect(dialog(home).getByRole('button', { name: 'Search System Properties' })).toBeVisible();
    await expect(plugins).toHaveCount(0);
  });
});

test('settings apply at once: production hides Extend timeout, and a feature that is off is not shown', async ({
  home,
  toggle,
  worker,
}) => {
  const save = (settings: object) => worker.evaluate((value) => chrome.storage.local.set({ settings: value }), { version: 1, ...settings });
  const extend = dialog(home).getByRole('button', { name: 'Extend instance timeout to 1 day' });
  await toggle(home);
  await expect(extend).toBeVisible();
  await save({
    instances: [{ alias: 'live', host: HOST, env: 'prod' }],
    linkCommands: [{ label: 'Team page', path: '/team.do' }],
    features: { shortcuts: false, tableSearch: false, sysId: false, recordNumber: false },
  });
  await expect(dialog(home).getByRole('button', { name: 'Team page' })).toBeVisible();
  await expect(extend).toHaveCount(0);
  await expect(dialog(home).getByRole('heading')).toHaveText(['Other useful commands']);
  for (const text of ['extend instance', 'incident', IDS.incident, 'INC0010001', 'si: mock']) {
    await searchBox(home).fill(text);
    await expect(dialog(home)).toContainText('No results found');
  }
});

test.describe('names that look like HTML', () => {
  const label = '<img src=x onerror="document.title=1">Zebra';
  test.use({ mock: { tables: [...defaultTables(), { name: 'u_zebra', label, parent: '' }] } });
  test('are shown as text', async ({ home, toggle, worker }) => {
    await toggle(home);
    await listsLoaded(worker, HOST);
    await searchBox(home).fill('u_zebra');
    await expect(resultRows(home).first().locator('strong')).toHaveText(label);
    await expect(dialog(home).locator('img')).toHaveCount(0);
  });
});

test('a record in a custom table: full search, then the record opens', async ({ home, toggle, tabs, instance }) => {
  // A slow common table holds the first look, and a slow custom table the full search, so each toast stays a while.
  Object.assign(instance.options, { slowTables: ['syslog', 'u_asset_audit'], slowMs: 1500 });
  const before = await tabs();
  await searchFor(home, toggle, IDS.customAsset);
  await expect(home.getByRole('status')).toContainText('Searching for the sys_id. Please wait for a few seconds.');
  await expect(home.getByRole('status')).toContainText('Still searching. Checking all other tables.');
  await expectNewTab(tabs, before, `${ORIGIN}/u_asset_audit.do?sys_id=${IDS.customAsset}`);
  await expect(toast(home)).toHaveCount(0);
});

test('an unknown sys_id: a red toast for 7 seconds, and no tab', async ({ home, toggle, tabs }) => {
  const before = await tabs();
  await searchFor(home, toggle, IDS.missing);
  await expect(home.getByRole('alert')).toHaveText('ErrorNo record found for this sys_id.');
  await home.waitForTimeout(6000);
  await expect(home.getByRole('alert')).toBeVisible();
  await expect(toast(home)).toHaveCount(0);
  expect(await tabs()).toEqual(before);
});

test('an expired session and a lost connection have their own messages', async ({ home, toggle, instance }) => {
  instance.options.loggedIn = false;
  await searchFor(home, toggle, IDS.incident);
  await expect(home.getByRole('alert')).toContainText('Your ServiceNow session has expired. Log in and try again.');
  instance.offline = true;
  await searchFor(home, toggle, IDS.incident);
  await expect(home.getByRole('alert')).toContainText('Could not reach the instance. Try again.');
});

for (const tokenPlace of ['gsft_main', 'field'] as const) {
  test.describe(`token in ${tokenPlace}`, () => {
    test.use({ mock: { tokenPlace } });
    test('the search still works', async ({ home, toggle, tabs }) => {
      const before = await tabs();
      await searchFor(home, toggle, IDS.user);
      await expectNewTab(tabs, before, `${ORIGIN}/sys_user.do?sys_id=${IDS.user}`);
    });
  });
}

for (const batch of ['base64', 'missing'] as const) {
  test.describe(`GraphQL missing, batch API ${batch}`, () => {
    test.use({ mock: { graphql: 'missing', batch } });
    test('the search still works', async ({ home, toggle, tabs }) => {
      const before = await tabs();
      await searchFor(home, toggle, IDS.customChild);
      await expectNewTab(tabs, before, `${ORIGIN}/u_truck.do?sys_id=${IDS.customChild}`);
    });
  });
}

test('stores only the table list, the menu, table names and how lookups work: no token and no record ids', async ({
  home,
  toggle,
  worker,
}) => {
  await searchFor(home, toggle, IDS.customAsset);
  const read = () => worker.evaluate(() => chrome.storage.local.get(null));
  await expect
    .poll(async () => Object.keys(await read()).sort())
    .toEqual([`lookup:${HOST}`, `menu:${HOST}`, `sysidTables:${HOST}`, `tables:${HOST}`]);
  const stored = JSON.stringify(await read());
  for (const secret of [TOKEN, ...Object.values(IDS)]) expect(stored).not.toContain(secret);
});

test('every visible button in the palette and toasts does something', async ({ home, toggle, fire, tabs, instance, worker }) => {
  const list = `${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue`;
  const states: Array<[string, () => Promise<void>]> = [
    ['empty palette', () => toggle(home)],
    [
      'sys_id typed',
      async () => {
        await toggle(home);
        await searchBox(home).fill(IDS.incident);
      },
    ],
    [
      'command typed',
      async () => {
        await toggle(home);
        await searchBox(home).fill('stats.do');
        await resultsSettled(home);
        await expect(resultRows(home)).toHaveCount(1);
      },
    ],
    [
      'table typed',
      async () => {
        await toggle(home);
        await listsLoaded(worker, HOST);
        await searchBox(home).fill('u_vehicle');
        await resultsSettled(home);
        await expect(resultRows(home)).toHaveCount(1);
      },
    ],
    [
      'menu page typed',
      async () => {
        await toggle(home);
        await listsLoaded(worker, HOST);
        await searchBox(home).fill('create new');
        await resultsSettled(home);
        await expect(resultRows(home)).toHaveCount(1);
      },
    ],
    [
      'record number typed',
      async () => {
        await toggle(home);
        await searchBox(home).fill('INC0010001');
      },
    ],
    [
      'question',
      async () => {
        await toggle(home);
        await dialog(home).getByRole('button', { name: 'Clear cache' }).click();
      },
    ],
    [
      'full search',
      async () => {
        await searchFor(home, toggle, IDS.missing);
        await expect(home.getByRole('button', { name: 'Cancel search' })).toBeVisible();
      },
    ],
    [
      'error',
      async () => {
        instance.options.loggedIn = false;
        await searchFor(home, toggle, IDS.incident);
        await expect(home.getByRole('alert')).toBeVisible();
      },
    ],
    // The last ones, as the page stays a list from here on.
    [
      'list page',
      async () => {
        if (home.url() !== list) await openInstance(home, list);
        await fire('shortcut', home);
        await expect(dialog(home).getByRole('button', { name: 'Copy current query' })).toBeVisible();
      },
    ],
    [
      'filtering a list',
      async () => {
        await fire('shortcut', home);
        await dialog(home).getByRole('button', { name: 'Filter this list' }).click();
        await expect(searchBox(home)).toHaveValue('active=true');
      },
    ],
  ];
  Object.assign(instance.options, { slowTables: ['u_filler_000'], slowMs: 1500 });
  const buttons = home.locator('supernow-palette').getByRole('button');
  const visible = async () => ({
    dialog: (await dialog(home).allInnerTexts()).join(),
    toast: (await toast(home).allInnerTexts()).join(),
    tabs: (await tabs()).length,
  });

  const clicked: string[] = [];
  test.setTimeout(240_000);
  for (const [state, enter] of states) {
    for (let index = 0; ; index += 1) {
      instance.options.loggedIn = true;
      await home.bringToFront();
      await home.reload();
      await home.locator('supernow-palette').waitFor({ state: 'attached' });
      await enter();
      if (index >= (await buttons.count())) break;
      const button = buttons.nth(index);
      const name = (await button.getAttribute('aria-label')) ?? (await button.innerText());
      const before = await visible();
      await button.click();
      await expect.poll(visible, `"${name}" (${state}) has no effect`).not.toEqual(before);
      clicked.push(`${state}: ${name.replace(/\s+/g, ' ')}`);
    }
  }
  expect(clicked).toEqual([
    'empty palette: Refresh table and menu lists',
    'empty palette: sp tab Search System Properties',
    'empty palette: si tab Search Script Includes',
    'empty palette: csi tab Search UX Client Script Includes',
    'empty palette: fs tab Search Fix Scripts',
    'empty palette: br tab Search Business Rules',
    'empty palette: p tab Search Plugins',
    'empty palette: uib tab Search UI Builder Pages',
    'empty palette: db tab Search Data Brokers',
    'empty palette: Background scripts',
    'empty palette: Diff editor',
    'empty palette: Stats',
    'empty palette: Cancel my transactions',
    'empty palette: Clear cache',
    'empty palette: Extend instance timeout to 1 day',
    'sys_id typed: Refresh table and menu lists',
    `sys_id typed: Open the record with this sys_id ${IDS.incident}`,
    'command typed: Refresh table and menu lists',
    'command typed: Stats stats.do',
    'table typed: Refresh table and menu lists',
    'table typed: Vehicle u_vehicle',
    'table typed: Table definition: Vehicle',
    'table typed: Form builder: Vehicle',
    'table typed: Table configuration: Vehicle',
    'menu page typed: Refresh table and menu lists',
    'menu page typed: Create New incident.do?sys_id=-1',
    'record number typed: Refresh table and menu lists',
    'record number typed: Open INC0010001 Record number',
    'record number typed: Copy link',
    'question: Refresh table and menu lists',
    'question: Yes, clear the cache',
    'question: Go back',
    'full search: Cancel search',
    'full search: Close message',
    'error: Close message',
    'list page: Refresh table and menu lists',
    'list page: sp tab Search System Properties',
    'list page: si tab Search Script Includes',
    'list page: csi tab Search UX Client Script Includes',
    'list page: fs tab Search Fix Scripts',
    'list page: br tab Search Business Rules',
    'list page: p tab Search Plugins',
    'list page: uib tab Search UI Builder Pages',
    'list page: db tab Search Data Brokers',
    'list page: Filter this list',
    'list page: Copy current query',
    'list page: Background scripts',
    'list page: Diff editor',
    'list page: Stats',
    'list page: Cancel my transactions',
    'list page: Clear cache',
    'list page: Extend instance timeout to 1 day',
    'filtering a list: Refresh table and menu lists',
  ]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`fits a page 400 px wide, ${colorScheme}`, async ({ home, toggle }) => {
    await home.emulateMedia({ colorScheme });
    await home.setViewportSize({ width: 400, height: 640 });
    await toggle(home);
    await searchBox(home).fill(IDS.missing);
    const box = await dialog(home).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(400);
    await expect(dialog(home)).toHaveCSS('background-color', colorScheme === 'dark' ? 'rgb(23, 28, 43)' : 'rgb(255, 255, 255)');
    await home.screenshot({ path: `test-results/palette-${colorScheme}.png` });
    await home.keyboard.press('Enter');
    await expect(home.getByRole('alert')).toBeVisible();
    await home.screenshot({ path: `test-results/toast-${colorScheme}.png` });
    const width = (await toast(home).boundingBox())?.width ?? 0;
    expect(width).toBeLessThanOrEqual(376);
  });
}
