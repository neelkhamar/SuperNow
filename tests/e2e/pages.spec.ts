import type { Page } from '@playwright/test';
import { defaultSettings } from '@/core/settings';
import { HOST, IDS } from '../mock/instance';
import { chooseFile, dialog, expect, extensionPage, searchBox, storeSettings, storedSettings, test } from './fixtures';

const saveButton = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });

test.describe('after install', () => {
  test.use({ keepWelcome: true });

  test('the welcome page opens by itself, with the header and three steps', async ({ context, worker }) => {
    const welcomeUrl = `chrome-extension://${new URL(worker.url()).host}/welcome.html`;
    // Chrome has the tab by now; Playwright may take a moment to see its address.
    const find = () => context.pages().find((page) => page.url() === welcomeUrl);
    await expect.poll(() => find() !== undefined, 'The welcome page did not open').toBe(true);
    const welcome = find();
    if (!welcome) throw new Error('The welcome page did not open');
    await expect(welcome).toHaveTitle('Welcome to SuperNow');
    await expect(welcome.getByRole('banner').getByRole('heading', { level: 1 })).toHaveText('SuperNow');
    await expect(welcome.getByRole('heading', { level: 2 })).toHaveText([
      "1. Import your team's settings",
      '2. Check the keyboard shortcut',
      '3. Open an instance and run the check',
    ]);
    // With nothing saved, step 3 offers only the Options page.
    await expect(welcome.getByRole('list', { name: 'Your instances' })).toHaveCount(0);
    await expect(welcome.getByRole('button')).toHaveText(['Import settings file', 'Change the shortcut']);
    await expect(welcome.getByRole('link')).toHaveText(['Open Options']);
  });
});

test('each feature switch turns its part of the palette off', async ({ home, toggle, context, worker }) => {
  const options = await extensionPage(context, worker, 'options.html');
  for (const name of ['Table and page search', 'Open by sys_id', 'Open by record number', 'Table shortcuts']) {
    await options.getByRole('checkbox', { name }).uncheck();
  }
  await saveButton(options).click();
  await expect(options.getByText('Settings saved.', { exact: true })).toBeVisible();
  expect(await storedSettings(worker)).toEqual({
    ...defaultSettings(),
    features: { tableSearch: false, sysId: false, recordNumber: false, shortcuts: false },
  });

  await home.bringToFront();
  await toggle(home);
  await expect(dialog(home).getByRole('button', { name: /^Search / })).toHaveCount(0);
  await expect(dialog(home).locator('.foot')).toHaveText('Search for a command. Esc closes.');
  for (const text of ['incident', IDS.incident, 'INC0010001', 'sp:']) {
    await searchBox(home).fill(text);
    await expect(dialog(home)).toContainText('No results found');
  }
});

test.describe('with broken saved settings', () => {
  test('Options says the defaults are in use, until valid settings are saved', async ({ context, worker }) => {
    await storeSettings(worker, { version: 1, shortcuts: 'none' });
    const options = await extensionPage(context, worker, 'options.html');
    const warning = options.getByRole('alert');
    await expect(warning).toHaveText(
      'The saved settings could not be used, so the defaults are in use. Shortcuts: Must be a list' +
        'Change and save them, import a settings file, or reset them to the defaults.',
    );
    // The editors show the defaults that are in use.
    await expect(options.getByRole('textbox', { name: 'Key, shortcut 1', exact: true })).toHaveValue('sp');
    await options.getByRole('checkbox', { name: 'Open by record number' }).uncheck();
    await saveButton(options).click();
    await expect(options.getByText('Settings saved.', { exact: true })).toBeVisible();
    await expect(warning).toHaveCount(0);
    expect(await storedSettings(worker)).toEqual({
      ...defaultSettings(),
      features: { ...defaultSettings().features, recordNumber: false },
    });
  });
});

test('Options follows settings saved in another tab, and keeps changes of its own', async ({ context, worker }) => {
  const options = await extensionPage(context, worker, 'options.html');
  const name = options.getByRole('textbox', { name: 'Name, instance 1', exact: true });
  await expect(name).toHaveCount(0);
  // Nothing changed here: the page shows what the other tab saved.
  const other = { ...defaultSettings(), instances: [{ alias: 'dev1', host: HOST, env: 'dev' }] };
  await storeSettings(worker, other);
  await expect(name).toHaveValue('dev1');
  await expect(options.getByRole('status').filter({ hasText: 'not saved' })).toHaveCount(0);

  // A change of its own stays, focus and all, and the page says what happened.
  await name.fill('dev2');
  await storeSettings(worker, { ...other, instances: [{ alias: 'test1', host: HOST, env: 'test' }] });
  await expect(options.getByText('The settings were saved in another tab.', { exact: false })).toBeVisible();
  await expect(name).toHaveValue('dev2');
  await expect(name).toBeFocused();
  await options.getByRole('button', { name: 'Undo changes' }).click();
  await expect(name).toHaveValue('test1');
  await expect(options.getByText('The settings were saved in another tab.', { exact: false })).toHaveCount(0);
});

test('an import refuses a file too large to be a settings file', async ({ context, worker }) => {
  const options = await extensionPage(context, worker, 'options.html');
  await chooseFile(
    options,
    () => options.getByRole('button', { name: 'Import settings file' }).click(),
    'big.json',
    ' '.repeat(1024 * 1024 + 1),
  );
  await expect(options.getByRole('alert')).toHaveText('big.json cannot be imported:The file is too large to be a settings file.');
  expect(await storedSettings(worker)).toBeUndefined();
});
