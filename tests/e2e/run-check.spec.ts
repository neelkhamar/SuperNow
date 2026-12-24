import type { browser } from 'wxt/browser';
import { HOME, expect, openInstance, test } from './fixtures';

declare const chrome: typeof browser;

test('without an instance tab: an instruction, no dead button, and it finds the tab by itself', async ({ context, worker }) => {
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  await expect(page).toHaveTitle('SuperNow options');
  const header = page.getByRole('banner');
  await expect(header.getByRole('heading', { level: 1 })).toHaveText('SuperNow');
  // The extension's own icon, from the package, beside the name.
  const icon = header.locator('img');
  await expect(icon).toHaveAttribute('alt', '');
  await expect
    .poll(() => icon.evaluate((img: HTMLImageElement) => [new URL(img.currentSrc).pathname, img.naturalWidth]))
    .toEqual(['/icon/48.png', 48]);
  expect(await icon.boundingBox()).toMatchObject({ width: 48, height: 48 });
  await expect(page.getByText('Open your ServiceNow instance in a tab and log in.')).toBeVisible();
  // Nothing to check yet, so Run check has no button or link. The settings below have their own tests.
  const runCheck = page.getByRole('region', { name: 'Run check' });
  await expect(runCheck.getByRole('button')).toHaveCount(0);
  await expect(runCheck.getByRole('link')).toHaveCount(0);
  await openInstance(await context.newPage(), HOME);
  await expect(page.getByRole('button', { name: 'Run check' })).toBeVisible();
});

test.describe('on an instance with limited access', () => {
  test.use({ mock: { graphql: 'missing', forbidden: ['sys_db_object', 'v_plugin'], codeSearch: false } });

  test('says what failed and why, and keeps the results', async ({ context, worker, home }) => {
    expect(home.url()).toBe(HOME);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    await page.getByRole('button', { name: 'Run check' }).click();
    await expect(page.getByRole('button', { name: 'Copy results' })).toBeVisible({ timeout: 20_000 });
    const lines = page.getByRole('list', { name: 'Results' }).getByRole('listitem');
    const line = (text: string) => lines.filter({ hasText: text });
    await expect(line('Read sys_db_object')).toContainText(
      'Your role cannot read this (HTTP 403). The sys_id search will check common tables only.',
    );
    await expect(line('GraphQL lookup')).toContainText('HTTP 404');
    await expect(line('v_plugin')).toContainText('Your role cannot read this (HTTP 403).');
    await expect(line('Code search API')).toContainText('HTTP 400');
    await expect(line('Full sys_id search time')).toContainText('Lookups: GraphQL cannot be used; batch API works.');
    await expect(line('Full sys_id search time')).toContainText('Base tables: list not readable, so common tables only.');
    const before = await lines.allInnerTexts();
    await page.screenshot({ path: 'test-results/run-check.png', fullPage: true });
    await page.reload();
    await expect(lines).toHaveCount(before.length);
    expect(await lines.allInnerTexts()).toEqual(before);
  });
});

test('logged out: the session check says so', async ({ context, worker, home, instance }) => {
  expect(home.url()).toBe(HOME);
  instance.options.loggedIn = false;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  await page.getByRole('button', { name: 'Run check' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'session token found' })).toContainText('You are logged out');
});

test('the extension asks only for what it uses', async ({ worker }) => {
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest).toMatchObject({
    manifest_version: 3,
    name: 'SuperNow',
    action: { default_title: 'SuperNow options' },
    permissions: ['storage', 'scripting', 'tabGroups'],
    host_permissions: ['https://*.service-now.com/*'],
    commands: { 'open-palette': { suggested_key: { default: 'Ctrl+Shift+Space', mac: 'Alt+Space' } } },
    omnibox: { keyword: 'hh' },
  });
  for (const key of ['optional_permissions', 'optional_host_permissions']) expect(manifest).not.toHaveProperty(key);
  expect(manifest.action).not.toHaveProperty('default_popup');
});

test('the manifest lists the icon in four sizes, and each file is the size its name says', async ({ worker }) => {
  const icons = await worker.evaluate(async () => {
    const listed: Partial<Record<number, string>> = chrome.runtime.getManifest().icons ?? {};
    return Promise.all(
      Object.keys(listed).map(async (size) => {
        const path = listed[Number(size)] ?? '';
        // A path the package does not hold fails here, before the sizes are compared.
        const image = await createImageBitmap(await (await fetch(`/${path}`)).blob());
        return { size, path, width: image.width, height: image.height };
      }),
    );
  });
  expect(icons).toEqual([16, 32, 48, 128].map((size) => ({ size: String(size), path: `icon/${size}.png`, width: size, height: size })));
});
