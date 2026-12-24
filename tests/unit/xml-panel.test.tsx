// @vitest-environment happy-dom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreateEditor, EditorOptions, Found } from '@/features/xml-viewer/editor-api';
import type { LoadedRecord } from '@/features/xml-viewer/load';
import { XmlPanel } from '@/features/xml-viewer/XmlPanel';
import { createXmlPanelStore } from '@/features/xml-viewer/panel-store';
import { IDS } from '../mock/instance';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECORD: LoadedRecord = {
  table: 'incident',
  sysId: IDS.incident,
  language: 'xml',
  text: `<xml><incident><sys_id>${IDS.incident}</sys_id></incident></xml>`,
  source: `From /incident.do?XML&sys_id=${IDS.incident}`,
};

/** An editor that records what the panel asks of it. */
function fakeEditor() {
  const calls: string[] = [];
  const made: EditorOptions[] = [];
  let found: Found = { count: 0, current: 0 };
  const create: CreateEditor = (options) => {
    made.push(options);
    options.parent.append(Object.assign(document.createElement('div'), { className: 'fake-editor', tabIndex: 0 }));
    return {
      search: (text) => {
        calls.push(`search ${text}`);
        found = text === 'none' ? { count: 0, current: 0 } : { count: 3, current: text ? 1 : 0 };
        return found;
      },
      next: () => {
        calls.push('next');
        return (found = { ...found, current: (found.current % found.count) + 1 });
      },
      previous: () => {
        calls.push('previous');
        return (found = { ...found, current: found.current === 1 ? found.count : found.current - 1 });
      },
      focus: () => {
        calls.push('focus');
        options.parent.querySelector<HTMLElement>('.fake-editor')?.focus();
      },
      destroy: () => calls.push('destroy'),
    };
  };
  return { create, calls, made };
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function render(copyText: (text: string) => Promise<void> = () => Promise.resolve()) {
  const store = createXmlPanelStore();
  const openId = vi.fn();
  const editor = fakeEditor();
  const before = Object.assign(document.createElement('button'), { textContent: 'On the page' });
  document.body.append(before);
  before.focus();
  const place = document.createElement('div');
  document.body.append(place);
  root = createRoot(place);
  act(() => root?.render(<XmlPanel store={store} copyText={copyText} openId={openId} />));
  act(() => store.open(RECORD, editor.create));
  const panel = () => place.querySelector<HTMLElement>('.xml-panel');
  const box = () => place.querySelector<HTMLInputElement>('input') as HTMLInputElement;
  const key = (target: Element, init: KeyboardEventInit) =>
    act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
  const type = (text: string) =>
    act(() => {
      // React reads the value through the element's own setter, as a real keystroke sets it.
      Reflect.set(HTMLInputElement.prototype, 'value', text, box());
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
  const count = () => place.querySelector('.xml-count')?.textContent;
  return { store, openId, editor, before, panel, box, key, type, count, place };
}

describe('the XML panel', () => {
  it('shows the record, where it came from, and puts the focus in the text', () => {
    const { panel, editor, place } = render();
    expect(panel()?.getAttribute('aria-label')).toBe(`XML of incident ${IDS.incident}`);
    expect(place.querySelector('h2')?.textContent).toBe('incident');
    expect(place.querySelector('.xml-source')?.textContent).toBe(RECORD.source);
    expect(editor.made).toMatchObject([{ text: RECORD.text, language: 'xml', label: 'XML of the incident record' }]);
    expect(editor.calls).toEqual(['focus']);
    expect(document.activeElement?.className).toBe('fake-editor');
  });

  it('searches as the user types, and Enter and Shift+Enter move through the matches', () => {
    const { type, box, key, count, editor } = render();
    type('sys');
    expect(count()).toBe('1 of 3');
    key(box(), { key: 'Enter' });
    expect(count()).toBe('2 of 3');
    key(box(), { key: 'Enter', shiftKey: true });
    key(box(), { key: 'Enter', shiftKey: true });
    expect(count()).toBe('3 of 3');
    type('none');
    expect(count()).toBe('No matches');
    type('');
    expect(count()).toBe('');
    expect(editor.calls.slice(1)).toEqual(['search sys', 'next', 'previous', 'previous', 'search none', 'search ']);
  });

  it('Ctrl+F moves to the search box, and Esc closes the panel and gives the focus back', () => {
    const { panel, box, key, before, editor, store } = render();
    key(panel()?.querySelector('.fake-editor') as Element, { key: 'f', ctrlKey: true });
    expect(document.activeElement).toBe(box());
    key(box(), { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(store.current()).toBeNull();
    expect(editor.calls.at(-1)).toBe('destroy');
    expect(document.activeElement).toBe(before);
  });

  it('the close button closes it', () => {
    const { place, panel, before } = render();
    act(() => place.querySelector<HTMLButtonElement>('[aria-label="Close XML"]')?.click());
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('"Copy" copies the whole text, or says why it could not', async () => {
    const copied: string[] = [];
    const ok = render((text) => Promise.resolve(void copied.push(text)));
    await act(() => Promise.resolve(ok.place.querySelector<HTMLButtonElement>('button.text')?.click()));
    expect(copied).toEqual([RECORD.text]);
    expect(ok.place.querySelector('.xml-status')?.textContent).toBe('XML copied.');
    act(() => root?.unmount());
    root = null;
    const refused = render(() => Promise.reject(new Error('Document is not focused.')));
    await act(() => Promise.resolve(refused.place.querySelector<HTMLButtonElement>('button.text')?.click()));
    expect(refused.place.querySelector('.xml-status')?.textContent).toBe('Could not copy. Click the panel, then try again.');
  });

  it('passes a chosen id on with its record, and a new record gets a new panel', () => {
    const { editor, openId, store, count, type } = render();
    editor.made[0]?.onOpenId(IDS.user);
    expect(openId).toHaveBeenCalledExactlyOnceWith(IDS.user, RECORD);
    type('sys');
    const json: LoadedRecord = { ...RECORD, language: 'json', text: '{}', source: 'From the Table API' };
    act(() => store.open(json, editor.create));
    expect(editor.made).toHaveLength(2);
    expect(editor.made[1]?.label).toBe('JSON of the incident record');
    expect(count()).toBe('');
  });

  it('opening the same record again starts afresh, and the focus still goes back to the page', () => {
    const { store, editor, before, type, count } = render();
    type('sys');
    act(() => store.open(RECORD, editor.create));
    expect(editor.made).toHaveLength(2);
    expect(count()).toBe('');
    act(() => store.close());
    expect(document.activeElement).toBe(before);
  });
});
