import { defaultKeymap } from '@codemirror/commands';
import { xmlLanguage } from '@codemirror/lang-xml';
import { LanguageSupport } from '@codemirror/language';
import type { Range } from '@codemirror/state';
import { EditorSelection, EditorState, StateEffect, StateField } from '@codemirror/state';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, keymap, lineNumbers } from '@codemirror/view';
import { codeTheme } from '@/ui/code-theme';
import type { CreateEditor, Found } from './editor-api';
import { ID_PATTERN, findAll, idAt } from './ids';

const marks = EditorView.theme({
  '.sn-match': { backgroundColor: 'var(--code-match)', borderRadius: '2px' },
  '.sn-match.current': { backgroundColor: 'var(--code-current)', outline: '1px solid var(--blue)' },
  '.sn-id': { color: 'var(--blue)', textDecoration: 'underline', cursor: 'pointer' },
});

const setMatches = StateEffect.define<{ found: ReadonlyArray<{ from: number; to: number }>; current: number }>();

/** The search marks. The text never changes, so they are only replaced. */
const matches = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setMatches)) {
        const { found, current } = effect.value;
        const ranges: Array<Range<Decoration>> = found.map((match, index) =>
          Decoration.mark({ class: index === current ? 'sn-match current' : 'sn-match' }).range(match.from, match.to),
        );
        return Decoration.set(ranges);
      }
    }
    return marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Underlines every 32-character id, in the part of the text on screen. */
const idMarks = new MatchDecorator({
  regexp: ID_PATTERN,
  decoration: Decoration.mark({ class: 'sn-id', attributes: { title: 'Open this record' } }),
});
const ids = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = idMarks.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = idMarks.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const idUnder = (view: EditorView, position: number) => {
  const line = view.state.doc.lineAt(position);
  return idAt(line.text, line.from, position);
};

export const createXmlEditor: CreateEditor = ({ parent, text, language, label, onOpenId }) => {
  let found: ReadonlyArray<{ from: number; to: number }> = [];
  let current = -1;

  const view = new EditorView({
    parent,
    root: parent.getRootNode() as Document | ShadowRoot,
    state: EditorState.create({
      doc: text,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        EditorView.lineWrapping,
        lineNumbers(),
        language === 'xml' ? new LanguageSupport(xmlLanguage) : [],
        codeTheme,
        marks,
        matches,
        ids,
        keymap.of([
          {
            key: 'Enter',
            run: (target) => {
              const id = idUnder(target, target.state.selection.main.head);
              if (id) onOpenId(id);
              return id !== null;
            },
          },
          ...defaultKeymap,
        ]),
        EditorView.domEventHandlers({
          click(event, target) {
            if (!(event.target instanceof Element) || !event.target.closest('.sn-id')) return false;
            const position = target.posAtCoords({ x: event.clientX, y: event.clientY });
            const id = position === null ? null : idUnder(target, position);
            if (id) onOpenId(id);
            return id !== null;
          },
        }),
      ],
    }),
  });

  const state = (): Found => ({ count: found.length, current: current + 1 });
  const select = (index: number): Found => {
    current = found.length === 0 ? -1 : (index + found.length) % found.length;
    const match = found[current];
    view.dispatch({
      effects: [setMatches.of({ found, current }), ...(match ? [EditorView.scrollIntoView(match.from, { y: 'center' })] : [])],
      ...(match ? { selection: EditorSelection.single(match.from, match.to) } : {}),
    });
    return state();
  };

  return {
    search(query) {
      found = findAll(view.state.doc.toString(), query);
      const head = view.state.selection.main.from;
      const next = found.findIndex((match) => match.from >= head);
      return select(next === -1 ? 0 : next);
    },
    next: () => (found.length === 0 ? state() : select(current + 1)),
    previous: () => (found.length === 0 ? state() : select(current - 1)),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
};
