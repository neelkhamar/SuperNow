// @vitest-environment happy-dom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '@/core/settings';
import { createStore } from '@/core/storage';
import type { CreateScriptEditor } from '@/features/script-editor/editor-api';
import type { ScriptLibrary } from '@/features/script-editor/ScriptEditor';
import { DRAFT_DELAY_MS, ScriptEditor } from '@/features/script-editor/ScriptEditor';
import { findScriptBox, startingText } from '@/features/script-editor/find-box';
import { HOST } from '../mock/instance';
import { memoryArea } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** An editor whose text the test sets, as typing would. */
function fakeEditor() {
  let text = '';
  let changed: (text: string) => void = () => undefined;
  const create: CreateScriptEditor = (options) => {
    text = options.text;
    changed = options.onChange;
    return {
      text: () => text,
      setText: (next) => {
        text = next;
        changed(next);
      },
      focus: () => undefined,
      destroy: () => undefined,
    };
  };
  return { create, type: (next: string) => act(() => void ((text = next), changed(next))), text: () => text };
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
});

interface RenderOptions {
  env?: Env;
  initialText?: string;
  saved?: Array<[string, string]>;
}

async function render({ env = 'dev', initialText = '', saved = [] }: RenderOptions = {}) {
  const area = memoryArea();
  const store = createStore(area, () => 1);
  for (const [name, text] of saved) await store.saveScript(name, text);
  const library: ScriptLibrary = {
    list: () => store.getScripts(),
    save: (name, text) => store.saveScript(name, text),
    rename: (from, to) => store.renameScript(from, to),
    remove: (name) => store.deleteScript(name),
    saveDraft: (text) => store.setScriptDraft(HOST, text),
    onChange: (listener) => store.onChange(['scripts'], listener),
  };
  const box = document.createElement('textarea');
  box.name = 'script';
  document.body.append(box);
  const editor = fakeEditor();
  const place = document.createElement('div');
  document.body.append(place);
  root = createRoot(place);
  await act(async () => {
    root?.render(<ScriptEditor box={box} env={env} library={library} createEditor={editor.create} initialText={initialText} />);
    await Promise.resolve();
  });
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await settle();
  const button = (name: string) => [...place.querySelectorAll('button')].find((item) => item.textContent === name) ?? null;
  const click = async (name: string) => {
    const found = button(name);
    if (!found) throw new Error(`No "${name}" button`);
    act(() => found.click());
    await settle();
  };
  const fill = async (label: string, value: string) => {
    const element = place.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
    if (!element) throw new Error(`No "${label}"`);
    act(() => {
      Reflect.set(Object.getPrototypeOf(element) as object, 'value', value, element);
      element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
    await settle();
  };
  const message = () => place.querySelector('.message')?.textContent;
  const question = () => place.querySelector('.question p')?.textContent ?? null;
  const options = () => [...place.querySelectorAll('option')].map((option) => option.textContent);
  return { area, store, box, editor, place, button, click, fill, message, question, options, settle };
}

describe('the script box', () => {
  it('is found only when it shows', () => {
    const box = document.createElement('textarea');
    box.name = 'script';
    document.body.append(box);
    // happy-dom lays nothing out, so say where the box is drawn.
    box.getClientRects = () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList;
    expect(findScriptBox()).toBe(box);
    box.getClientRects = () => [] as unknown as DOMRectList;
    expect(findScriptBox()).toBeNull();
  });

  it('starts with the draft, else what the box holds', () => {
    expect(startingText('var a;', 'var b;')).toBe('var a;');
    expect(startingText('', 'var b;')).toBe('var b;');
    expect(startingText(null, '')).toBe('');
  });
});

describe('the script editor', () => {
  it("keeps ServiceNow's box in step and saves the draft once typing pauses", async () => {
    const { box, editor, area, place } = await render({ initialText: 'var a;' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const inputs = vi.fn();
    box.addEventListener('input', inputs);
    editor.type('var a = 1;');
    editor.type('var a = 12;');
    expect(box.value).toBe('var a = 12;');
    expect(inputs).toHaveBeenCalledTimes(2);
    expect(area.data[`scriptDraft:${HOST}`]).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
      await Promise.resolve();
    });
    expect(area.data[`scriptDraft:${HOST}`]).toBe('var a = 12;');
    expect(place.querySelector('.note')?.textContent).toMatch(/^Draft saved\. SuperNow never runs the script/);
  });

  it('saves the draft at once when the page goes away', async () => {
    const { editor, area } = await render();
    editor.type('var unsaved;');
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await Promise.resolve();
    });
    expect(area.data[`scriptDraft:${HOST}`]).toBe('var unsaved;');
  });

  it('shows the Production label and the warning beside Save', async () => {
    const prod = await render({ env: 'prod' });
    expect(prod.place.querySelector('.prod')?.textContent).toBe('Production');
    expect(prod.place.querySelector('.warning')?.textContent).toBe('Saved in this browser without encryption. Do not save passwords.');
    act(() => root?.unmount());
    root = null;
    const dev = await render();
    expect(dev.place.querySelector('.prod')).toBeNull();
  });

  it('Save needs a name, then saves; the list, Rename and Delete appear only when they work', async () => {
    const { click, fill, message, store, button, options, editor } = await render({ initialText: 'gs.info(1);' });
    expect(options()).toEqual([]);
    expect(button('Rename')).toBeNull();
    expect(button('Delete')).toBeNull();
    await click('Save');
    expect(message()).toBe('Type a name, then press Save.');
    await fill('Script name', ' Count users ');
    await click('Save');
    expect(message()).toBe('Saved as Count users.');
    expect(await store.getScripts()).toEqual([{ name: 'Count users', text: 'gs.info(1);', savedAt: 1 }]);
    expect(options()).toEqual(['New script', 'Count users']);
    expect(button('Delete')).not.toBeNull();
    expect(button('Rename')).toBeNull();
    // Saving again replaces it without asking.
    editor.type('gs.info(2);');
    await click('Save');
    expect((await store.getScripts())[0]?.text).toBe('gs.info(2);');
  });

  it('asks before Save replaces another script', async () => {
    const { click, fill, question, store, message } = await render({ initialText: 'new text', saved: [['Other', 'old text']] });
    await fill('Script name', 'Other');
    await click('Save');
    expect(question()).toBe('A saved script is already called Other. Replace it?');
    await click('Cancel');
    expect((await store.getScripts())[0]?.text).toBe('old text');
    await click('Save');
    await click('Replace');
    expect(message()).toBe('Saved as Other.');
    expect((await store.getScripts())[0]?.text).toBe('new text');
  });

  it('opens a saved script, asking first when the editor holds unsaved text', async () => {
    const { fill, question, click, editor, message, place } = await render({ initialText: 'unsaved work', saved: [['Count', 'count();']] });
    await fill('Saved scripts', 'Count');
    expect(question()).toBe('The script in the editor is not saved. Open Count in its place?');
    await click('Cancel');
    expect(editor.text()).toBe('unsaved work');
    expect(place.querySelector<HTMLSelectElement>('select')?.value).toBe('');
    await fill('Saved scripts', 'Count');
    await click('Open');
    expect(editor.text()).toBe('count();');
    expect(message()).toBe('Opened Count.');
    expect(place.querySelector<HTMLInputElement>('[aria-label="Script name"]')?.value).toBe('Count');
    // Its text is saved, so "New script" does not ask.
    await fill('Saved scripts', '');
    expect(question()).toBeNull();
    expect(editor.text()).toBe('');
    expect(message()).toBe('New script.');
  });

  it('renames the open script, unless the name is taken', async () => {
    const { fill, click, button, message, store } = await render({
      saved: [
        ['A', 'a();'],
        ['B', 'b();'],
      ],
    });
    await fill('Saved scripts', 'A');
    await fill('Script name', 'B');
    await click('Rename');
    expect(message()).toBe('A saved script is already called B. Choose another name.');
    await fill('Script name', 'C');
    await click('Rename');
    expect(message()).toBe('Renamed to C.');
    expect((await store.getScripts()).map((script) => script.name)).toEqual(['B', 'C']);
    expect(button('Rename')).toBeNull();
  });

  it('deletes the open script after asking, and the editor keeps its text', async () => {
    const { fill, click, question, message, store, editor, button, options } = await render({ saved: [['Count', 'count();']] });
    await fill('Saved scripts', 'Count');
    await click('Delete');
    expect(question()).toBe('Delete the saved script Count? The editor keeps its text.');
    await click('Cancel');
    expect(await store.getScripts()).toHaveLength(1);
    await click('Delete');
    await click('Yes, delete');
    expect(message()).toBe('Deleted Count.');
    expect(await store.getScripts()).toEqual([]);
    expect(editor.text()).toBe('count();');
    expect(button('Delete')).toBeNull();
    expect(options()).toEqual([]);
  });

  it('follows changes made in another tab', async () => {
    const { store, options, settle, fill, button } = await render({ saved: [['Count', 'count();']] });
    await fill('Saved scripts', 'Count');
    await act(() => store.saveScript('Later', 'later();'));
    await settle();
    expect(options()).toEqual(['New script', 'Count', 'Later']);
    await act(() => store.deleteScript('Count'));
    await settle();
    expect(options()).toEqual(['New script', 'Later']);
    expect(button('Delete')).toBeNull();
  });
});
