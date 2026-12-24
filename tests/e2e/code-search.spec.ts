import type { BrowserContext, Page } from '@playwright/test';
import { HOST } from '../mock/instance';
import { dialog, expect, resultRows, searchBox, test } from './fixtures';

/** Opens the code search page from the palette on the home page (PLAN.md section 8.6). */
async function openCodeSearch(home: Page, context: BrowserContext, toggle: (page: Page) => Promise<void>): Promise<Page> {
  await toggle(home);
  await searchBox(home).fill('code search');
  await expect(resultRows(home).first()).toContainText('Code search');
  await home.keyboard.press('Enter');
  await expect(dialog(home)).toHaveCount(0);
  const find = () => context.pages().find((page) => page.url().includes('/code-search.html?tab='));
  await expect.poll(() => find() !== undefined).toBe(true);
  const page = find() as Page;
  await expect(page.getByText(`Searches the scripts of ${HOST}.`)).toBeVisible();
  return page;
}

async function search(page: Page, term: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Search code' }).fill(term);
  await page.keyboard.press('Enter');
}

test.describe('code search without the code search API', () => {
  test.use({ mock: { codeSearch: false } });

  test('searches the script field of the five tables, and says so', async ({ home, context, toggle, instance }) => {
    const page = await openCodeSearch(home, context, toggle);
    instance.log.length = 0;
    await search(page, 'setValue');
    await expect(page.getByRole('status')).toContainText('1 record matches "setValue".');
    await expect(page.getByRole('status')).toContainText(
      "ServiceNow's code search cannot be used here, so SuperNow searched the script field of Script Includes, Business Rules, Client Scripts, UI Actions and Fix Scripts.",
    );
    await expect(page.locator('.hits h3')).toHaveText(['Mock onLoad Client Script']);
    await expect(page.locator('.lines li')).toHaveText(['2g_form.setValue("state", 2);']);
    const tables = instance.api('/api/now/table/').map((request) => new URL(request.url).pathname.split('/').at(-1));
    expect(tables.sort()).toEqual(['sys_script', 'sys_script_client', 'sys_script_fix', 'sys_script_include', 'sys_ui_action']);
    // Read-only: nothing but GET requests.
    expect(instance.log.filter((request) => request.method !== 'GET')).toEqual([]);
  });
});

test.describe('code search, when it cannot search', () => {
  test.use({ mock: { codeSearch: false, forbidden: ['sys_ui_action'] } });

  test('names a table it could not read', async ({ home, context, toggle }) => {
    const page = await openCodeSearch(home, context, toggle);
    await search(page, 'GlideRecord');
    await expect(page.getByRole('status')).toContainText('2 records match "GlideRecord".');
    await expect(page.getByRole('status')).toContainText('These could not be read: UI Action.');
  });

  test('says why when the session has expired', async ({ home, context, toggle, instance }) => {
    const page = await openCodeSearch(home, context, toggle);
    instance.options.loggedIn = false;
    await search(page, 'GlideRecord');
    await expect(page.getByRole('status')).toHaveText('Could not search. Your ServiceNow session has expired. Log in and try again.');
    await expect(page.locator('.hits li')).toHaveCount(0);
  });

  test('says to open it again when its ServiceNow tab was closed', async ({ home, context, toggle }) => {
    const page = await openCodeSearch(home, context, toggle);
    await home.close();
    await search(page, 'GlideRecord');
    await expect(page.getByRole('status')).toHaveText(
      'Could not search. The ServiceNow tab this page was opened from was closed or left the instance. Open code search again from the palette there.',
    );
  });
});
