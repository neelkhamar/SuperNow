import type { Page } from '@playwright/test';
import { IDS, ORIGIN } from '../mock/instance';
import { dialog, expect, openInstance, searchBox, test, toast } from './fixtures';

/** The list in ServiceNow's classic frame, as the two wrapper addresses show it (PLAN.md section 8.4). */
const INNER = '/incident_list.do?sysparm_query=active=true';
const WRAPPERS = [
  ['the classic frame of /nav_to.do', `${ORIGIN}/nav_to.do?uri=${encodeURIComponent(INNER)}`],
  ['the Next Experience frame, inside shadow roots', `${ORIGIN}/now/nav/ui/classic/params/target/${encodeURIComponent(INNER.slice(1))}`],
] as const;

/** The incident record, as the two wrapper addresses show it. */
const FORM = `/incident.do?sys_id=${IDS.incident}`;
const FORM_WRAPPERS = [
  ['the classic frame of /nav_to.do', `${ORIGIN}/nav_to.do?uri=${encodeURIComponent(FORM)}`],
  ['the Next Experience frame, inside shadow roots', `${ORIGIN}/now/nav/ui/classic/params/target/${encodeURIComponent(FORM.slice(1))}`],
] as const;

const mainFrame = (page: Page) => page.frame({ name: 'gsft_main' });
const frameUrl = (page: Page) => mainFrame(page)?.url();
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });

test.describe('page tools inside ServiceNow frames', () => {
  for (const [where, url] of WRAPPERS) {
    test(`filter and copy the list in ${where}`, async ({ home, fire, tabs }) => {
      await openInstance(home, url);
      await expect.poll(() => frameUrl(home)).toBe(ORIGIN + INNER);
      await fire('shortcut', home);
      await button(home, 'Filter this list').click();
      await expect(dialog(home).locator('.scope')).toHaveText('Filter incident');
      await expect(searchBox(home)).toHaveValue('active=true');
      // A pasted list address counts as its query.
      await searchBox(home).fill(`${ORIGIN}/incident_list.do?sysparm_query=priority%3D1&sysparm_view=ess`);
      const before = await tabs();
      await searchBox(home).press('Enter');
      await expect(dialog(home)).toHaveCount(0);
      // Loaded in the frame: the page around it stays.
      await expect.poll(() => frameUrl(home)).toBe(`${ORIGIN}/incident_list.do?sysparm_query=priority%3D1`);
      expect(home.url()).toBe(url);
      expect(await tabs()).toHaveLength(before.length);
      // The next opening reads the frame again.
      await fire('shortcut', home);
      await button(home, 'Copy current query').click();
      await expect(toast(home)).toContainText('Query copied.');
      expect(await home.evaluate(() => navigator.clipboard.readText())).toBe('priority=1');
    });
  }

  test('the list tools follow the frame to another page', async ({ home, fire }) => {
    await openInstance(home, WRAPPERS[0][1]);
    await expect.poll(() => frameUrl(home)).toBe(ORIGIN + INNER);
    await fire('shortcut', home);
    await button(home, 'Filter this list').click();
    // The frame moves on while the palette is open.
    await mainFrame(home)?.goto(`${ORIGIN}/sys.scripts.do`);
    await searchBox(home).press('Enter');
    await expect(toast(home)).toContainText('This page no longer shows a list. Open the list, then try again.');
    expect(frameUrl(home)).toBe(`${ORIGIN}/sys.scripts.do`);
    // And are gone at the next opening.
    await fire('shortcut', home);
    await expect(button(home, 'Background scripts')).toBeVisible();
    await expect(button(home, 'Filter this list')).toHaveCount(0);
  });

  test('Backspace on an empty box leaves the filter', async ({ home, fire }) => {
    await openInstance(home, WRAPPERS[1][1]);
    await expect.poll(() => frameUrl(home)).toBe(ORIGIN + INNER);
    await fire('shortcut', home);
    await button(home, 'Filter this list').click();
    await searchBox(home).fill('');
    await searchBox(home).press('Backspace');
    await expect(dialog(home).locator('.scope')).toHaveCount(0);
    await expect(button(home, 'Filter this list')).toBeVisible();
  });
});

test.describe('the XML viewer', () => {
  const panel = (page: Page, kind = 'XML') => page.getByRole('complementary', { name: `${kind} of incident ${IDS.incident}` });

  for (const [where, url] of FORM_WRAPPERS) {
    test(`shows the record in ${where}`, async ({ home, fire }) => {
      await openInstance(home, url);
      await expect.poll(() => frameUrl(home)).toBe(ORIGIN + FORM);
      await fire('shortcut', home);
      await button(home, 'View XML').click();
      await expect(panel(home).locator('.cm-content')).toContainText(`<caller_id>${IDS.user}</caller_id>`);
      // The page around it stays.
      expect(home.url()).toBe(url);
      expect(frameUrl(home)).toBe(ORIGIN + FORM);
    });
  }

  test('shows the record from the Table API when the XML page is refused, and says so', async ({ home, fire, instance }) => {
    instance.options.xml = 'missing';
    await openInstance(home, ORIGIN + FORM);
    await fire('shortcut', home);
    await button(home, 'View XML').click();
    await expect(
      panel(home, 'JSON').getByText('The XML page was refused, so this is the record from the Table API, as JSON.'),
    ).toBeVisible();
    await expect(panel(home, 'JSON').locator('.cm-content')).toContainText('"short_description": "Printer jammed"');
    await panel(home, 'JSON').getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(panel(home, 'JSON').getByText('JSON copied.')).toBeVisible();
  });

  test('says so when the record cannot be read', async ({ home, fire, instance }) => {
    instance.options.xml = 'missing';
    await openInstance(home, `${ORIGIN}/incident.do?sys_id=${IDS.missing}`);
    await fire('shortcut', home);
    await button(home, 'View XML').click();
    await expect(toast(home)).toContainText('The record was not found, or your role cannot read it.');
    await expect(home.locator('supernow-palette .xml-panel')).toHaveCount(0);
  });

  test('a second record replaces the first, and messages move below the panel', async ({ home, fire, tabs }) => {
    await openInstance(home, ORIGIN + FORM);
    await fire('shortcut', home);
    await button(home, 'View XML').click();
    await expect(panel(home).locator('.cm-content')).toContainText('Printer jammed');
    // A message while the panel is open stays clear of its buttons.
    const before = await tabs();
    await panel(home).locator('.sn-id', { hasText: IDS.user }).click();
    await expect.poll(async () => (await tabs()).length).toBe(before.length + 1);
    await home.bringToFront();
    await fire('shortcut', home);
    await button(home, 'View XML').click();
    await expect(home.locator('supernow-palette .xml-panel')).toHaveCount(1);
    await expect(panel(home).locator('.xml-count')).toHaveText('');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`fits a page 400 px wide, ${colorScheme}`, async ({ home, fire }) => {
      await home.emulateMedia({ colorScheme });
      await home.setViewportSize({ width: 400, height: 640 });
      await openInstance(home, ORIGIN + FORM);
      await fire('shortcut', home);
      await button(home, 'View XML').click();
      await expect(panel(home).locator('.cm-content')).toContainText('Printer jammed');
      const box = await panel(home).boundingBox();
      expect(box).toMatchObject({ x: 0, y: 0, width: 400, height: 640 });
      for (const name of ['Copy', 'Close XML']) {
        const place = await panel(home).getByRole('button', { name, exact: true }).boundingBox();
        expect(place && place.x >= 0 && place.x + place.width <= 400).toBe(true);
      }
      // No line runs off the side: long lines wrap.
      expect(
        await panel(home)
          .locator('.cm-scroller')
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
    });
  }
});
