/**
 * The XML editor is a separate script, added to the page only when the viewer
 * first opens, so the palette stays small (PLAN.md section 8.3). It leaves its
 * one function here, in the content scripts' own world.
 */
export const EDITOR_GLOBAL = '__supernowXmlEditor';

/** Where the search is: the number of matches, and which one is selected, from 1, or 0 for none. */
export interface Found {
  count: number;
  current: number;
}

export interface XmlEditor {
  /** Marks every match of the text, without regard to case, and selects the first one from the cursor on. */
  search(text: string): Found;
  next(): Found;
  previous(): Found;
  focus(): void;
  destroy(): void;
}

export interface EditorOptions {
  parent: HTMLElement;
  text: string;
  language: 'xml' | 'json';
  /** The editor's accessible name. */
  label: string;
  /** A 32-character id was clicked, or Enter pressed on it. */
  onOpenId: (id: string) => void;
}

export type CreateEditor = (options: EditorOptions) => XmlEditor;
