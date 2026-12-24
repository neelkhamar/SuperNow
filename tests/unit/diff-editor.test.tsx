// @vitest-environment happy-dom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordNotFound, SessionExpired } from '@/core/servicenow/errors';
import type { LoadScript } from '@/features/diff-editor/DiffEditor';
import { DiffEditor } from '@/features/diff-editor/DiffEditor';
import type { CreateDiffView, Side } from '@/features/diff-editor/editor-api';
import { NoScriptField, loadFailureText } from '@/features/diff-editor/load';
import { HIDE_PAGE, findOtherEditor, settled } from '@/features/diff-editor/page';
import { IDS } from '../mock/instance';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Two panes whose text the test reads and sets, as typing or pasting would. */
function fakeView() {
  const texts: Record<Side, string> = { left: '', right: '' };
  const destroyed = vi.fn();
  const create: CreateDiffView = ({ labels }) => {
    expect(labels).toEqual({ left: 'Left text', right: 'Right text' });
    return {
      text: (side) => texts[side],
      setText: (side, text) => void (texts[side] = text),
      focus: () => undefined,
      destroy: destroyed,
    };
  };
  return { create, texts, destroyed };
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const SCRIPT = { table: 'sys_script_include', name: 'MockUtils', script: 'var MockUtils = Class.create();' };

async function render(options: { load?: LoadScript; copyText?: (text: string) => Promise<void> } = {}) {
  const view = fakeView();
  const load = vi.fn(options.load ?? (() => Promise.resolve(SCRIPT)));
  const copyText = vi.fn(options.copyText ?? (() => Promise.resolve()));
  const place = document.createElement('div');
  document.body.append(place);
  root = createRoot(place);
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  act(() => root?.render(<DiffEditor createView={view.create} load={load} copyText={copyText} />));
  await settle();
  const button = (name: string) => {
    const found = [...place.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name);
    if (!found) throw new Error(`No "${name}" button`);
    return found;
  };
  const click = async (name: string) => {
    act(() => button(name).click());
    await settle();
  };
  const box = (side: Side) =>
    place.querySelector<HTMLInputElement>(`[aria-label="${side === 'left' ? 'Left' : 'Right'} sys_id"]`) as HTMLInputElement;
  const enter = async (side: Side, text: string) => {
    const input = box(side);
    act(() => {
      Reflect.set(Object.getPrototypeOf(input) as object, 'value', text, input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.form?.requestSubmit());
    await settle();
  };
  const note = () => place.querySelector('[role="status"]');
  return { place, view, load, copyText, click, button, box, enter, note, settle };
}

describe('the diff editor', () => {
  it('has a title, a sys_id box and Copy above each pane, then Swap and Clear', async () => {
    const page = await render();
    expect(page.place.querySelector('h1')?.textContent).toBe('SuperNow diff editor');
    expect([...page.place.querySelectorAll('button')].map((item) => item.getAttribute('aria-label') ?? item.textContent)).toEqual([
      'Swap',
      'Clear',
      'Copy the left pane',
      'Copy the right pane',
    ]);
    expect(page.box('left').placeholder).toBe('sys_id, then Enter');
    expect(page.note()?.textContent).toBe('');
  });

  it("loads a record's script into the pane above which its sys_id was typed", async () => {
    const page = await render();
    await page.enter('right', `  ${IDS.scriptInclude.toUpperCase()} `);
    expect(page.load).toHaveBeenCalledOnce();
    expect(page.load.mock.calls[0]?.[0]).toBe(IDS.scriptInclude);
    expect(page.view.texts).toEqual({ left: '', right: SCRIPT.script });
    expect(page.note()?.textContent).toBe('The right pane has the script of MockUtils (sys_script_include).');
  });

  it('asks for a sys_id when the box holds something else, and loads nothing', async () => {
    const page = await render();
    await page.enter('left', 'not an id');
    expect(page.load).not.toHaveBeenCalled();
    expect(page.note()?.textContent).toBe('Type the 32-character sys_id of a record, then press Enter.');
    expect(page.note()?.className).toContain('error');
  });

  it('says it is searching, then that it is searching every table, then why it failed', async () => {
    let fail: (error: Error) => void = () => undefined;
    let full: () => void = () => undefined;
    const page = await render({
      load: (_id, _signal, onFullSearch) => {
        full = onFullSearch;
        return new Promise((_resolve, reject) => (fail = reject));
      },
    });
    await page.enter('left', IDS.incident);
    expect(page.note()?.textContent).toBe('Looking for the record. Please wait for a few seconds.');
    act(() => full());
    expect(page.note()?.textContent).toBe('Still searching. Checking all other tables.');
    act(() => fail(new Error('No record was found.')));
    await page.settle();
    expect(page.note()?.textContent).toBe('No record was found.');
    expect(page.view.texts.left).toBe('');
  });

  it('keeps only the latest load of a pane', async () => {
    const answers: Array<(value: typeof SCRIPT) => void> = [];
    const page = await render({ load: () => new Promise((resolve) => answers.push(resolve)) });
    await page.enter('left', IDS.incident);
    await page.enter('left', IDS.scriptInclude);
    expect(page.load.mock.calls[0]?.[1].aborted).toBe(true);
    act(() => answers[0]?.({ ...SCRIPT, script: 'old' }));
    act(() => answers[1]?.(SCRIPT));
    await page.settle();
    expect(page.view.texts.left).toBe(SCRIPT.script);
  });

  it('Swap exchanges the texts and the sys_ids, and stops loads that are still running', async () => {
    const page = await render({ load: () => new Promise(() => undefined) });
    page.view.texts.left = 'a();';
    page.view.texts.right = 'b();';
    await page.enter('left', IDS.incident);
    await page.click('Swap');
    expect(page.view.texts).toEqual({ left: 'b();', right: 'a();' });
    expect(page.box('left').value).toBe('');
    expect(page.box('right').value).toBe(IDS.incident);
    expect(page.load.mock.calls[0]?.[1].aborted).toBe(true);
    expect(page.note()?.textContent).toBe('Swapped the panes.');
  });

  it('Clear empties both panes and both boxes', async () => {
    const page = await render();
    page.view.texts.left = 'a();';
    page.view.texts.right = 'b();';
    await page.enter('right', IDS.scriptInclude);
    await page.click('Clear');
    expect(page.view.texts).toEqual({ left: '', right: '' });
    expect([page.box('left').value, page.box('right').value]).toEqual(['', '']);
    expect(page.note()?.textContent).toBe('Cleared both panes. Press Ctrl+Z in a pane to get its text back.');
  });

  it("Copy copies that pane's text, or says why it could not", async () => {
    const page = await render();
    page.view.texts.right = 'b();';
    await page.click('Copy the right pane');
    expect(page.copyText).toHaveBeenCalledExactlyOnceWith('b();');
    expect(page.note()?.textContent).toBe('Copied the right pane.');
    await page.click('Copy the left pane');
    expect(page.copyText).toHaveBeenCalledOnce();
    expect(page.note()?.textContent).toBe('The left pane is empty.');
    page.copyText.mockRejectedValueOnce(new Error('Denied'));
    await page.click('Copy the right pane');
    expect(page.note()?.textContent).toBe('Could not copy. Click the page, then try again.');
  });

  it('removes the panes when it closes', async () => {
    const page = await render();
    act(() => root?.unmount());
    root = null;
    expect(page.view.destroyed).toHaveBeenCalledOnce();
  });
});

describe('loadFailureText', () => {
  it('names a table without a script field, and uses the common words otherwise', () => {
    expect(loadFailureText(new NoScriptField('incident'))).toBe('The record was found in incident, but that table has no script field.');
    expect(loadFailureText(new RecordNotFound())).toBe('The record was not found, or your role cannot read it.');
    expect(loadFailureText(new SessionExpired())).toBe('Your ServiceNow session has expired. Log in and try again.');
  });
});

describe('the page under the diff editor', () => {
  it('finds an editor another extension drew, in the page or an open shadow root', () => {
    expect(findOtherEditor(document)).toBeNull();
    for (const name of ['monaco-editor', 'cm-editor', 'CodeMirror', 'ace_editor']) {
      const editor = document.createElement('div');
      editor.className = name;
      document.body.append(editor);
      expect(findOtherEditor(document)).toBe(editor);
      editor.remove();
    }
    const host = document.createElement('other-extension');
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    host.attachShadow({ mode: 'open' }).append(editor);
    document.body.append(host);
    expect(findOtherEditor(document)).toBe(editor);
  });

  it("does not count SuperNow's own palette", () => {
    const palette = document.createElement('supernow-palette');
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    palette.attachShadow({ mode: 'open' }).append(editor);
    document.body.append(palette);
    expect(findOtherEditor(document)).toBeNull();
  });

  it("hides the page's own content, but not SuperNow", () => {
    expect(HIDE_PAGE).toBe('body > :not(supernow-diff, supernow-palette) { display: none !important; }');
  });

  it('waits for the page to load', async () => {
    let loaded = false;
    const ready = settled().then(() => (loaded = true));
    await ready;
    // happy-dom's document is complete already.
    expect(loaded).toBe(true);
  });
});
