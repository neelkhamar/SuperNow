import type { Locator, Page } from '@playwright/test';
import type { browser } from 'wxt/browser';
import { IDS, ORIGIN } from '../mock/instance';
import { dialog, expect, openInstance, searchBox, test } from './fixtures';

declare const chrome: typeof browser;

const DIFF = `${ORIGIN}/diff-editor.do`;

/** The diff editor on the instance's `/diff-editor.do` address (PLAN.md section 8.7). */
async function diffEditor(page: Page): Promise<Locator> {
  await openInstance(page, DIFF);
  const editor = page.getByRole('main', { name: 'SuperNow diff editor' });
  await expect(editor.locator('.cm-mergeView')).toBeVisible();
  return editor;
}
const pane = (editor: Locator, side: 'Left' | 'Right') => editor.getByRole('textbox', { name: `${side} text` });

/** Pastes the text into a pane with Ctrl+V, as the page tells the user to. */
async function paste(page: Page, editor: Locator, side: 'Left' | 'Right', text: string): Promise<void> {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await pane(editor, side).click();
  await page.keyboard.press('ControlOrMeta+V');
}

test.describe('the diff editor', () => {
  test('covers the "not found" page, marks the changes between two pasted scripts, and saves nothing', async ({
    home,
    instance,
    worker,
    toggle,
  }) => {
    const editor = await diffEditor(home);
    await expect(home).toHaveTitle('SuperNow diff editor');
    await expect(home.getByRole('heading', { name: 'Page not found' })).toBeHidden();
    // Fills the window.
    const box = await editor.boundingBox();
    expect(box).toMatchObject({ x: 0, y: 0, width: home.viewportSize()?.width, height: home.viewportSize()?.height });

    await paste(home, editor, 'Left', 'var a = 1;\nvar b = 2;\n');
    await paste(home, editor, 'Right', 'var a = 1;\nvar b = 3;\n');
    await expect(editor.locator('.cm-merge-a .cm-changedLine')).toHaveText(['var b = 2;']);
    await expect(editor.locator('.cm-merge-b .cm-changedLine')).toHaveText(['var b = 3;']);
    await expect(editor.locator('.cm-merge-a .cm-changedText')).toHaveText(['2']);

    // The palette still opens over it.
    await toggle(home);
    await expect(searchBox(home)).toBeFocused();
    await home.keyboard.press('Escape');
    await expect(dialog(home)).toHaveCount(0);

    expect(instance.log.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(await worker.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((key) => /diff/i.test(key)))).toEqual(
      [],
    );
  });

  test("loads a record's script by its sys_id, and says why when it cannot", async ({ home }) => {
    const editor = await diffEditor(home);
    const left = editor.getByRole('textbox', { name: 'Left sys_id' });
    await left.fill(IDS.scriptInclude);
    await left.press('Enter');
    await expect(editor.getByRole('status')).toHaveText('The left pane has the script of MockUtils (sys_script_include).');
    await expect(pane(editor, 'Left')).toContainText('var MockUtils = Class.create();');
    await expect(pane(editor, 'Left').locator('.cm-line')).toHaveCount(8);

    const right = editor.getByRole('textbox', { name: 'Right sys_id' });
    await right.fill(IDS.incident);
    await right.press('Enter');
    await expect(editor.getByRole('status')).toHaveText('The record was found in incident, but that table has no script field.');
    await right.fill('f'.repeat(32));
    await right.press('Enter');
    await expect(editor.getByRole('status')).toHaveText('The record was not found, or your role cannot read it.', { timeout: 20_000 });
    await expect(pane(editor, 'Right')).toHaveText('');
  });

  test('copies a pane', async ({ home }) => {
    const editor = await diffEditor(home);
    await paste(home, editor, 'Right', 'gs.info("copied");\ngs.info("two");');
    await editor.getByRole('button', { name: 'Copy the right pane' }).click();
    await expect(editor.getByRole('status')).toHaveText('Copied the right pane.');
    await home.evaluate(() => navigator.clipboard.writeText(''));
    await editor.getByRole('button', { name: 'Copy the right pane' }).click();
    // The Windows clipboard returns its own line endings.
    expect((await home.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/)).toEqual(['gs.info("copied");', 'gs.info("two");']);
  });

  test.describe('without a session token on the page', () => {
    test.use({ mock: { tokenPlace: 'gsft_main' } });

    test('says that records cannot be read there, and pasting still works', async ({ home }) => {
      const editor = await diffEditor(home);
      const left = editor.getByRole('textbox', { name: 'Left sys_id' });
      await left.fill(IDS.scriptInclude);
      await left.press('Enter');
      await expect(editor.getByRole('status')).toHaveText(
        'This page has no session token, so records cannot be read here. Paste the scripts instead.',
      );
      await paste(home, editor, 'Left', 'pasted();');
      await expect(pane(editor, 'Left')).toHaveText('pasted();');
    });
  });

  test.describe('when another extension drew an editor', () => {
    test.use({ mock: { diffEditorPage: 'other-editor' } });

    test('draws nothing and shows the page', async ({ home }) => {
      await openInstance(home, DIFF);
      await expect(home.locator('.monaco-editor')).toBeVisible();
      await expect(home.getByRole('heading', { name: 'Page not found' })).toBeVisible();
      // Give the content script time to decide.
      await home.waitForTimeout(500);
      await expect(home.locator('supernow-diff')).toHaveCount(0);
      await expect(home).not.toHaveTitle('SuperNow diff editor');
    });
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`is readable in ${scheme} mode, at 1000 px wide`, async ({ home }) => {
      await home.emulateMedia({ colorScheme: scheme });
      await home.setViewportSize({ width: 1000, height: 700 });
      const editor = await diffEditor(home);
      await paste(home, editor, 'Left', 'var a = 1;');
      await paste(home, editor, 'Right', 'var a = 2;');
      const colours = await editor.evaluate((main) => {
        const style = (selector: string) => getComputedStyle(main.querySelector(selector) as Element);
        return {
          page: style('.panes').backgroundColor,
          ink: style('h1').color,
          removed: style('.cm-merge-a .cm-changedLine').backgroundColor,
          added: style('.cm-merge-b .cm-changedLine').backgroundColor,
        };
      });
      expect(colours.removed).not.toBe(colours.added);
      expect(colours.ink).not.toBe(colours.page);
      // The two panes sit side by side, each about half the width.
      const [a, b] = await Promise.all([editor.locator('.cm-merge-a').boundingBox(), editor.locator('.cm-merge-b').boundingBox()]);
      expect(a && b && Math.abs(a.width - b.width) < 40 && b.x > a.x + a.width - 1).toBe(true);
      await expect(editor.getByRole('textbox', { name: 'Right sys_id' })).toBeInViewport();
    });
  }
});
