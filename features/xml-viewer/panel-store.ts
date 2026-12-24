import type { CreateEditor } from './editor-api';
import type { LoadedRecord } from './load';

export interface ShownRecord {
  record: LoadedRecord;
  createEditor: CreateEditor;
  /** Counts the openings, so each one gets a new panel. */
  opening: number;
}

export interface XmlPanelStore {
  /** Shows the record in place of any other. */
  open: (record: LoadedRecord, createEditor: CreateEditor) => void;
  /** Closes the panel, and gives the focus back to what had it before. */
  close: () => void;
  current: () => ShownRecord | null;
  subscribe: (listener: () => void) => () => void;
}

/** `host` is the element of the extension's own shadow root, which is never where the focus goes back to. */
export function createXmlPanelStore(host = 'supernow-palette'): XmlPanelStore {
  let shown: ShownRecord | null = null;
  let returnFocus: Element | null = null;
  let openings = 0;
  const listeners = new Set<() => void>();
  const set = (next: ShownRecord | null) => {
    shown = next;
    for (const listener of listeners) listener();
  };

  return {
    open(record, createEditor) {
      if (!shown) {
        const active = document.activeElement;
        returnFocus = active && active.localName !== host ? active : null;
      }
      openings += 1;
      set({ record, createEditor, opening: openings });
    },
    close() {
      if (!shown) return;
      set(null);
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
      returnFocus = null;
    },
    current: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
