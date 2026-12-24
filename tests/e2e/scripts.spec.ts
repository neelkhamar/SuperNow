import { defaultSettings } from '@/core/settings';
import { HOST, ORIGIN } from '../mock/instance';
import { expect, openInstance, scriptEditor, storeSettings, test, typeScript } from './fixtures';

const SCRIPTS = `${ORIGIN}/sys.scripts.do`;

test.describe('the background script editor', () => {
  test('takes the place of the script box, keeps it in step, and the page sees none of the keys', async ({ home, instance }) => {
    await openInstance(home, SCRIPTS);
    const editor = await scriptEditor(home);
    await expect(home.locator('textarea[name="script"]')).toBeHidden();
    await home.evaluate(() => {
      Object.assign(window, { pageKeys: 0 });
      document.addEventListener('keydown', () =>
        Object.assign(window, { pageKeys: (window as unknown as { pageKeys: number }).pageKeys + 1 }),
      );
    });
    await typeScript(editor, 'var count = 1;');
    await expect(home.locator('textarea[name="script"]')).toHaveValue('var count = 1;');
    expect(await home.evaluate(() => (window as unknown as { pageKeys: number }).pageKeys)).toBe(0);
    await expect(editor.getByText('Saved in this browser without encryption. Do not save passwords.')).toBeVisible();
    await expect(editor.locator('.prod')).toHaveCount(0);
    // Nothing ran the script: the page was only ever read.
    expect(instance.log.filter((request) => request.method !== 'GET')).toEqual([]);
  });

  test('the draft survives a reload', async ({ home }) => {
    await openInstance(home, SCRIPTS);
    let editor = await scriptEditor(home);
    await typeScript(editor, 'gs.info("draft");');
    await expect(editor.getByText(/^Draft saved\./)).toBeVisible();
    await home.reload();
    editor = await scriptEditor(home);
    await expect(editor.locator('.cm-content')).toHaveText('gs.info("draft");');
    await expect(home.locator('textarea[name="script"]')).toHaveValue('gs.info("draft");');
  });

  test('works inside the gsft_main frame, and keeps one draft for the instance', async ({ home }) => {
    await openInstance(home, `${ORIGIN}/nav_to.do?uri=${encodeURIComponent('/sys.scripts.do')}`);
    await expect.poll(() => home.frame({ name: 'gsft_main' })?.url()).toBe(SCRIPTS);
    const frame = home.frame({ name: 'gsft_main' });
    if (!frame) throw new Error('No frame');
    const editor = await scriptEditor(frame);
    await typeScript(editor, 'var inFrame;');
    await expect(frame.locator('textarea[name="script"]')).toHaveValue('var inFrame;');
    await expect(editor.getByText(/^Draft saved\./)).toBeVisible();
    // The same instance's page, in the tab itself, starts with that draft.
    await openInstance(home, SCRIPTS);
    await expect((await scriptEditor(home)).locator('.cm-content')).toHaveText('var inFrame;');
  });

  test('shows a red Production label on a production instance', async ({ home, worker }) => {
    await storeSettings(worker, { ...defaultSettings(), instances: [{ alias: 'prod1', host: HOST, env: 'prod' }] });
    await openInstance(home, SCRIPTS);
    const label = (await scriptEditor(home)).locator('.prod');
    await expect(label).toHaveText('Production');
    expect(await label.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgb(179, 24, 43)');
  });
});
