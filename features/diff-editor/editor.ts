import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { LanguageSupport, bracketMatching, indentOnInput } from '@codemirror/language';
import { MergeView } from '@codemirror/merge';
import { EditorView, drawSelection, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { codeTheme } from '@/ui/code-theme';
import type { CreateDiffView, Side } from './editor-api';

/** Removed text on the left, added text on the right, in the page's light or dark colours. */
const diffColours = EditorView.theme({
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: 'var(--code-removed)' },
  '&.cm-merge-b .cm-changedLine': { backgroundColor: 'var(--code-added)' },
  '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': { background: 'color-mix(in srgb, var(--red) 28%, transparent)' },
  '&.cm-merge-b .cm-changedText': { background: 'color-mix(in srgb, var(--green) 28%, transparent)' },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { background: 'var(--red)' },
  '&.cm-merge-b .cm-changedLineGutter': { background: 'var(--green)' },
});

const pane = (label: string) => [
  lineNumbers(),
  highlightActiveLineGutter(),
  drawSelection(),
  history(),
  indentOnInput(),
  bracketMatching(),
  new LanguageSupport(javascriptLanguage),
  codeTheme,
  diffColours,
  EditorView.contentAttributes.of({ 'aria-label': label }),
  keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
];

/**
 * Two editable JavaScript panes side by side, with the changes between them
 * marked (PLAN.md section 8.7). Esc, then Tab, leaves a pane.
 */
export const createDiffView: CreateDiffView = ({ parent, labels }) => {
  const merge = new MergeView({
    parent,
    root: parent.getRootNode() as Document | ShadowRoot,
    a: { doc: '', extensions: pane(labels.left) },
    b: { doc: '', extensions: pane(labels.right) },
    gutter: true,
    highlightChanges: true,
  });
  const view = (side: Side) => (side === 'left' ? merge.a : merge.b);
  return {
    text: (side) => view(side).state.doc.toString(),
    setText: (side, text) => {
      const target = view(side);
      // Its own step in Undo, even right after typing or pasting.
      target.dispatch({ changes: { from: 0, to: target.state.doc.length, insert: text }, annotations: isolateHistory.of('full') });
    },
    focus: (side) => view(side).focus(),
    destroy: () => merge.destroy(),
  };
};
