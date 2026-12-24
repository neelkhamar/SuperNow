import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { OpenMode } from '@/core/messaging';
import type { ActionContext, ActionHandlers, ActionId } from '@/core/registry';
import { ACTIONS } from '@/core/registry';
import type { Shortcut } from '@/core/settings';
import { keepFocus } from '@/ui/focus';
import { ColumnsIcon, DatabaseIcon, GearIcon, LinkIcon, RefreshIcon, SearchIcon } from '@/ui/icons';
import type { PaletteControl } from './control';
import type { PageContext } from './page-context';
import type { Action, PaletteCommand, Result, Typed } from './results';
import { FUZZY_MIN, MAX_RESULTS, createSearch, enterAction, pageCommands, readTyped, typedResults } from './results';
import type { LiveState, ShortcutSearch } from './shortcut-search';
import { MIN_CHARACTERS } from './shortcut-search';
import type { DataStore, PaletteView } from './view';
import { paletteView } from './view';

interface Props {
  control: PaletteControl;
  handlers: ActionHandlers;
  data: DataStore;
  live: ShortcutSearch;
  /** What the page shows now, read each time the palette opens. */
  page: () => PageContext;
}

export function Palette(props: Props) {
  const open = useSyncExternalStore(props.control.subscribe, props.control.isOpen);
  return open ? <Dialog {...props} /> : null;
}

const isMac = navigator.userAgent.includes('Mac');
const modifier = isMac ? 'Cmd' : 'Ctrl';

/** The three table icons of PLAN.md section 2, left to right. */
const TABLE_ICONS: ReadonlyArray<{ id: ActionId; icon: () => ReactNode }> = [
  { id: 'table.definition', icon: DatabaseIcon },
  { id: 'table.formBuilder', icon: ColumnsIcon },
  { id: 'table.configuration', icon: GearIcon },
];

/** A click with Ctrl or Cmd held, from the keyboard, uses the current tab. A mouse click always opens a new one. */
const clickMode = (event: MouseEvent): OpenMode => (event.detail === 0 && (event.ctrlKey || event.metaKey) ? 'current' : 'new');

/** One row the arrow keys can reach. */
interface Row {
  /** Stays the same while the row is shown, even when the rows around it change. */
  id: string;
  run: (mode: OpenMode) => void;
}

const EMPTY: Typed = { kind: 'empty' };
const NOTHING = 'No results found';
/** Fuzzy matches are added once typing pauses this long, so each key only waits for the quick search. */
const FUZZY_WAIT_MS = 150;

function Dialog({ control, handlers, data: dataStore, live, page: readPage }: Props) {
  const data = useSyncExternalStore(dataStore.subscribe, dataStore.current);
  const question = useSyncExternalStore(control.subscribe, control.question);
  const liveState = useSyncExternalStore(live.subscribe, live.current);
  const [text, setText] = useState('');
  const [scope, setScope] = useState<Shortcut | null>(null);
  // The list whose query is in the search box (PLAN.md section 8.4).
  const [filter, setFilter] = useState<{ table: string } | null>(null);
  // Read once for each opening: the palette closes before the page changes.
  const [page] = useState(readPage);
  const forPage = useMemo(() => pageCommands(page), [page]);
  const pageSearch = useMemo(() => createSearch({ shortcuts: [], commands: forPage, tables: [], pages: [] }), [forPage]);
  // The row the user moved to, and the question it was chosen in: a new question starts with none.
  // It is kept by the row's id, so it stays on the same row when the lists arrive or change.
  const [highlight, setHighlight] = useState<{ id: string | null; question: unknown }>({ id: null, question: null });
  const enterPending = useRef<OpenMode | null>(null);
  // Enter pressed before the settings were read runs once they are.
  const enterEarly = useRef<OpenMode | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Whether the list is scrolled to its top, from its own scroll events, so knowing it costs no layout.
  const listAtTop = useRef(true);
  const pressedBackdrop = useRef(false);

  const view = useMemo(() => (data ? paletteView(data) : null), [data]);
  const typed = useMemo(() => (view && !scope && !filter ? readTyped(text, view.options) : EMPTY), [view, scope, filter, text]);
  const quick = useMemo(
    () => (view ? typedResults(typed, (query) => [...pageSearch.quick(query), ...view.search.quick(query)].slice(0, MAX_RESULTS)) : []),
    [view, typed, pageSearch],
  );
  const commands: PaletteCommand[] = useMemo(() => (view ? [...forPage, ...view.commands] : []), [forPage, view]);
  // The fuzzy matches for the text as it was when typing paused.
  const [fuzzy, setFuzzy] = useState<{ view: PaletteView; query: string; results: Result[] } | null>(null);
  const query = typed.kind === 'search' && typed.query.length >= FUZZY_MIN && quick.length < MAX_RESULTS ? typed.query : null;
  const fuzzyDone = view !== null && fuzzy !== null && fuzzy.view === view && fuzzy.query === query;
  const found = useMemo(() => (fuzzyDone && fuzzy ? [...quick, ...fuzzy.results] : quick), [fuzzyDone, fuzzy, quick]);
  // The list is still changing: fuzzy matches will be added when typing pauses.
  const busy = query !== null && !fuzzyDone;
  const results: readonly Result[] = scope ? (liveState.status === 'done' ? liveState.results : []) : found;

  const enterFilter = useCallback((table: string, value: string) => {
    setFilter({ table });
    setScope(null);
    setText(value);
    setHighlight({ id: null, question: null });
    input.current?.focus();
  }, []);

  const enterScope = useCallback((shortcut: Shortcut, value: string) => {
    setScope(shortcut);
    setText(value);
    setHighlight({ id: null, question: null });
    input.current?.focus();
  }, []);

  const run = (action: Action, mode: OpenMode) => {
    const context: ActionContext = {
      mode,
      ask: control.ask,
      close: control.close,
      scope: (key, value) => {
        const shortcut = view?.shortcuts.find((item) => item.key === key);
        if (shortcut) enterScope(shortcut, value);
      },
      filter: enterFilter,
    };
    void handlers[action.id](action.input, context);
  };

  // The rows that the arrow keys move through, in the order they are shown.
  const home = !question && !scope && !filter && !text.trim();
  const rows: Row[] = question
    ? [
        { id: 'yes', run: () => control.answer(true) },
        { id: 'back', run: () => goBack() },
      ]
    : home && view
      ? [
          ...view.shortcuts.map((shortcut) => ({ id: `shortcut:${shortcut.key}`, run: () => enterScope(shortcut, '') })),
          ...commands.map((command) => ({
            id: `command:${command.action.id}:${command.action.input}`,
            run: (mode: OpenMode) => run(command.action, mode),
          })),
        ]
      : filter
        ? []
        : results.map((result) => ({ id: result.key, run: (mode: OpenMode) => run(result.action, mode) }));
  const highlighted = highlight.question === question && highlight.id !== null ? rows.findIndex((row) => row.id === highlight.id) : -1;
  const setHighlighted = (index: number) => setHighlight({ id: rows[index]?.id ?? null, question });
  // In a result list the first row is chosen until the user moves (PLAN.md section 6.2).
  const firstIsChosen = !question && !home && rows.length > 0;
  const chosen = highlighted >= 0 ? highlighted : firstIsChosen ? 0 : -1;

  function goBack() {
    control.answer(false);
    setHighlighted(-1);
    input.current?.focus();
  }

  // Focus the search box, and give focus back on close.
  useEffect(() => {
    const before = document.activeElement;
    input.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  // A focused button can disappear, as when a command shows its question. The keys must not then go to the page.
  useEffect(() => {
    const root = dialog.current?.getRootNode();
    if (root instanceof ShadowRoot && !root.activeElement) input.current?.focus();
  });

  // Listen on the window, so Esc also works when focus has left the search box.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      control.close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [control]);

  useEffect(() => {
    if (!view || query === null) return;
    const timer = setTimeout(() => setFuzzy({ view, query, results: view.search.fuzzy(query, quick) }), FUZZY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [view, query, quick]);

  // Build the fuzzy index while the browser has nothing else to do, so the first pause does not wait for it.
  // Then draw one list of results there, hidden, so the first key of a search does not pay for the first
  // rows ever drawn: on a large instance that made the first key take over 100 ms, and the others half that.
  const [warm, setWarm] = useState<readonly Result[] | null>(null);
  useEffect(() => {
    if (!view) return;
    const idle = requestIdleCallback(
      () => {
        view.search.prepare();
        setWarm(view.search.quick('e'));
      },
      { timeout: 2000 },
    );
    return () => cancelIdleCallback(idle);
  }, [view]);
  useEffect(() => {
    if (!warm) return;
    // Drawn once is enough: take the rows away at the next quiet moment.
    const idle = requestIdleCallback(() => setWarm(null), { timeout: 1000 });
    return () => cancelIdleCallback(idle);
  }, [warm]);

  // Search the shortcut's table as the text changes, and stop when the palette closes.
  useEffect(() => live.update(scope, text), [live, scope, text]);
  useEffect(() => () => live.update(null, ''), [live]);

  // Enter pressed while a shortcut search was waiting opens the first row once it arrives.
  useEffect(() => {
    const mode = enterPending.current;
    if (!mode || liveState.status === 'searching') return;
    enterPending.current = null;
    const first = liveState.status === 'done' ? liveState.results[0] : undefined;
    if (first) run(first.action, mode);
    // run changes on every render; only the search state matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveState]);

  useEffect(() => {
    const mode = enterEarly.current;
    if (!view || !mode) return;
    enterEarly.current = null;
    enter(mode);
    // enter changes on every render; only the arrival of the data matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    // The first row of a list at its top is in view already. Scrolling to it anyway made the browser
    // lay out the whole new list during the first key of a search, which took 30 ms on a large instance.
    if (chosen === 0 && listAtTop.current) return;
    list.current?.querySelector(`[data-row="${chosen}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const move = (step: number) => {
    if (rows.length === 0) return;
    const next = chosen < 0 ? (step > 0 ? 0 : rows.length - 1) : (chosen + step + rows.length) % rows.length;
    setHighlighted(next);
  };

  const enter = (mode: OpenMode) => {
    if (!view) {
      enterEarly.current = mode;
      return;
    }
    if (question || home) {
      // Only a row the user moved to: Enter alone must not confirm a question (PLAN.md section 6.6).
      if (highlighted >= 0) rows[highlighted]?.run(mode);
      return;
    }
    if (filter) {
      run({ id: 'list.applyQuery', input: text }, mode);
      return;
    }
    if (scope) {
      if (liveState.status === 'searching') {
        enterPending.current = mode;
        live.flush();
      } else {
        rows[chosen]?.run(mode);
      }
      return;
    }
    // Nothing quick matched and typing has not paused yet: look for fuzzy matches now.
    const shown = results.length === 0 && query !== null ? view.search.fuzzy(query, quick) : results;
    const action = enterAction(typed, shown, highlighted);
    if (action) run(action, mode);
  };

  const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        move(event.key === 'ArrowDown' ? 1 : -1);
        return;
      case 'Tab': {
        if (event.shiftKey || scope || question) return;
        const shortcut = view?.shortcuts.find((item) => item.key === text.trim().toLowerCase());
        if (!shortcut) return;
        event.preventDefault();
        event.stopPropagation();
        enterScope(shortcut, '');
        return;
      }
      case 'Backspace':
        // Holding the key to clear the box must not also leave the shortcut.
        if ((scope || filter) && text === '' && !event.repeat) {
          event.preventDefault();
          setScope(null);
          setFilter(null);
          setHighlighted(-1);
        }
        return;
      case 'Enter':
        event.preventDefault();
        enter(event.ctrlKey || event.metaKey ? 'current' : 'new');
        return;
    }
  };

  const keepFocusInside = (event: KeyboardEvent) => {
    if (event.key !== 'Tab') return;
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('input, button') ?? [])];
    const root = dialog.current?.getRootNode() as ShadowRoot | Document | undefined;
    const index = stops.indexOf(root?.activeElement as HTMLElement);
    event.preventDefault();
    stops[(index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
  };

  const onBackdropClick = (event: MouseEvent) => {
    // Ignore a drag that starts in the search box and ends outside the dialog.
    if (event.target === event.currentTarget && pressedBackdrop.current) control.close();
  };

  // Read out by a screen reader: the question, the chosen row, or why there is none.
  const row = results[chosen];
  let spoken = '';
  if (question) spoken = `${question.title} ${question.body}`;
  else if (row) spoken = `${row.title}, ${row.detail}. ${chosen + 1} of ${results.length}`;
  else if (scope) spoken = scopeText(scope, liveState);
  else if (filter) spoken = `Filter ${filter.table}: change or paste an encoded query, then press Enter.`;
  else if (view && !home) spoken = NOTHING;

  const rowClass = (index: number, base = 'row') => (index === chosen ? `${base} on` : base);

  let body: ReactNode = null;
  let foot = 'Esc closes.';
  if (question) {
    body = (
      <div className="question" role="group" aria-label={question.title}>
        <p className="none">
          <strong>{question.title}</strong>
          <br />
          {question.body}
        </p>
        <button type="button" className={rowClass(0)} data-row={0} onClick={() => control.answer(true)}>
          <span className="text">
            <strong>{question.yes}</strong>
          </span>
        </button>
        <button type="button" className={rowClass(1)} data-row={1} onClick={goBack}>
          <span className="text">
            <strong>Go back</strong>
          </span>
        </button>
      </div>
    );
    foot = 'Choose with the arrow keys and Enter, or click. Esc closes.';
  } else if (home && view) {
    body = <Home view={view} commands={commands} rowClass={rowClass} onShortcut={(shortcut) => enterScope(shortcut, '')} run={run} />;
    foot = homeFoot(view);
  } else if (filter) {
    body = (
      <p className="none">
        Change the query, or paste one, such as <code>active=true^priority=1</code> or a list address.
      </p>
    );
    foot = 'Enter loads the list with this query, where it is shown. Backspace on an empty box goes back. Esc closes.';
  } else if (scope) {
    body = <ScopedResults scope={scope} state={liveState} results={results} rowClass={rowClass} run={run} />;
    foot = `Enter opens the highlighted record in a new tab. ${modifier}+Enter opens it in this tab. Backspace on an empty box returns to all shortcuts.`;
  } else if (view) {
    body =
      results.length > 0 ? (
        results.map((result, index) => <ResultRow key={result.key} result={result} index={index} rowClass={rowClass} run={run} />)
      ) : (
        <div className="none">{NOTHING}</div>
      );
    if (results.length > 0) {
      foot = `Enter opens the highlighted result in a new tab. ${modifier}+Enter opens it in this tab. Up and Down move between results.`;
    }
  }

  return (
    <div
      className="backdrop"
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={onBackdropClick}
    >
      <div
        ref={dialog}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        tabIndex={-1}
        onKeyDown={keepFocusInside}
        onMouseDown={keepFocus}
        onFocus={(event) => {
          // A click on an empty part of the dialog.
          if (event.target === event.currentTarget) input.current?.focus();
        }}
      >
        <div className="bar">
          <label className="search">
            <SearchIcon />
            {scope && <span className="scope">{scope.label}</span>}
            {filter && <span className="scope">Filter {filter.table}</span>}
            <input
              ref={input}
              value={text}
              onChange={(event) => {
                if (question) control.answer(false);
                enterPending.current = null;
                enterEarly.current = null;
                setText(event.target.value);
                setHighlighted(-1);
              }}
              onKeyDown={onInputKey}
              placeholder={scope ? `Search ${scope.label}` : filter ? 'Encoded query' : 'Search'}
              aria-label="Search"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <button
            type="button"
            className="icon"
            aria-label={ACTIONS['palette.refresh'].label}
            title={ACTIONS['palette.refresh'].label}
            onClick={(event) => {
              run({ id: 'palette.refresh', input: '' }, clickMode(event));
              input.current?.focus();
            }}
          >
            <RefreshIcon />
          </button>
        </div>
        <div
          className="results"
          ref={list}
          aria-busy={busy}
          onScroll={(event) => {
            listAtTop.current = event.currentTarget.scrollTop === 0;
          }}
        >
          {body}
        </div>
        <div className="spoken" aria-live="polite">
          {spoken}
        </div>
        <p className="foot">{foot}</p>
      </div>
      {warm && (
        // Outside the dialog, hidden and inert: no one can see, reach or read these rows.
        <div className="warm" aria-hidden="true" inert>
          {warm.map((result, index) => (
            <ResultRow key={result.key} result={result} index={index} rowClass={() => 'row'} run={() => undefined} />
          ))}
        </div>
      )}
    </div>
  );
}

function homeFoot(view: PaletteView): string {
  const what = view.tableSearch ? 'a table, page or command' : 'a command';
  const extra = [view.options.sysId && 'paste a sys_id', view.options.recordNumber && 'type a record number'].filter(Boolean).join(' or ');
  const start = view.shortcuts.length > 0 ? `Type a shortcut and press Tab, or search for ${what}` : `Search for ${what}`;
  return `${start}${extra ? `. You can also ${extra}` : ''}. Esc closes.`;
}

interface RowProps {
  rowClass: (index: number, base?: string) => string;
  run: (action: Action, mode: OpenMode) => void;
}

function Home({
  view,
  commands,
  rowClass,
  onShortcut,
  run,
}: RowProps & { view: PaletteView; commands: readonly PaletteCommand[]; onShortcut: (shortcut: Shortcut) => void }) {
  const offset = view.shortcuts.length;
  return (
    <div className="cols">
      {offset > 0 && (
        <section aria-labelledby="palette-shortcuts">
          <h3 id="palette-shortcuts">Command palette shortcuts</h3>
          {view.shortcuts.map((shortcut, index) => (
            <button key={shortcut.key} type="button" className={rowClass(index)} data-row={index} onClick={() => onShortcut(shortcut)}>
              <b className="key">{shortcut.key}</b>
              <kbd>tab</kbd>
              <span>Search {shortcut.label}</span>
            </button>
          ))}
        </section>
      )}
      <section aria-labelledby="palette-commands">
        <h3 id="palette-commands">Other useful commands</h3>
        <div className="cmds">
          {commands.map((command, index) => (
            <button
              key={`${command.action.id}:${command.action.input}`}
              type="button"
              className={rowClass(offset + index, 'cmd')}
              data-row={offset + index}
              onClick={(event) => run(command.action, clickMode(event))}
            >
              {command.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function ResultRow({ result, index, rowClass, run }: RowProps & { result: Result; index: number }) {
  const { table, copy } = result;
  return (
    <div className={rowClass(index)}>
      <button type="button" className="go" data-row={index} onClick={(event) => run(result.action, clickMode(event))}>
        {result.badge && (
          <>
            <b className="key">{result.badge}</b>
            <kbd>tab</kbd>
          </>
        )}
        <span className="text">
          <strong>{result.title}</strong>
          <span>{result.detail}</span>
        </span>
      </button>
      {table && (
        <div className="act">
          {TABLE_ICONS.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              title={ACTIONS[id].label}
              aria-label={`${ACTIONS[id].label}: ${result.title}`}
              onClick={(event) => run({ id, input: table }, clickMode(event))}
            >
              <Icon />
            </button>
          ))}
        </div>
      )}
      {copy && (
        <button type="button" className="copy" onClick={(event) => run(copy, clickMode(event))}>
          <LinkIcon />
          {ACTIONS[copy.id].label}
        </button>
      )}
    </div>
  );
}

/** What a shortcut search says when it has no rows to show. */
function scopeText(scope: Shortcut, state: LiveState): string {
  switch (state.status) {
    case 'idle':
    case 'short':
      return `Type at least ${MIN_CHARACTERS} characters to search ${scope.label}.`;
    case 'searching':
      return `Searching ${scope.label}…`;
    case 'failed':
      return state.text;
    case 'done':
      return 'No records found';
  }
}

function ScopedResults({
  scope,
  state,
  results,
  rowClass,
  run,
}: RowProps & { scope: Shortcut; state: LiveState; results: readonly Result[] }) {
  if (results.length === 0) return <div className={state.status === 'failed' ? 'none failed' : 'none'}>{scopeText(scope, state)}</div>;
  return results.map((result, index) => <ResultRow key={result.key} result={result} index={index} rowClass={rowClass} run={run} />);
}
