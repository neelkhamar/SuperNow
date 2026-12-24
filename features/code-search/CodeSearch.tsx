import type { FormEvent, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { NO_INSTANCE_TAB } from '@/core/messaging';
import type { CodeHit, CodeResults } from '@/core/servicenow/code-search';
import { CODE_LIMIT, CODE_TABLES } from '@/core/servicenow/code-search';
import { isInstanceUrl } from '@/core/servicenow/urls';
import './code-search.css';

interface Props {
  /** The instance tab the page was opened from, which does the searching. */
  tabId: number | null;
  readTab: (tabId: number) => Promise<{ url?: string } | null>;
  search: (tabId: number, term: string) => Promise<CodeResults>;
}

type State =
  | { phase: 'idle' }
  | { phase: 'searching'; term: string }
  | { phase: 'done'; term: string; results: CodeResults }
  | { phase: 'failed'; text: string };

const MAX_TERM = 200;
const AGAIN =
  'The ServiceNow tab this page was opened from was closed or left the instance. Open code search again from the palette there.';
const kinds = CODE_TABLES.map(({ label }) => `${label}s`);
const listText = (items: readonly string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

/** The text, with each place where the term is found marked, without regard to case. */
export function marked(text: string, term: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  const wanted = term.toLowerCase();
  let from = 0;
  // Lower case keeps the length of the text and the term here, or nothing is marked.
  if (wanted && lower.length === text.length) {
    for (let at = lower.indexOf(wanted); at !== -1; at = lower.indexOf(wanted, from)) {
      if (at > from) parts.push(text.slice(from, at));
      parts.push(<mark key={at}>{text.slice(at, at + wanted.length)}</mark>);
      from = at + wanted.length;
    }
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

function summary(term: string, results: CodeResults): string[] {
  const count = results.hits.length;
  const lines = [count === 0 ? `No records match "${term}".` : `${count} ${count === 1 ? 'record matches' : 'records match'} "${term}".`];
  if (results.source === 'api') lines.push("Found with ServiceNow's code search.");
  else {
    lines.push(`ServiceNow's code search cannot be used here, so SuperNow searched the script field of ${listText(kinds)}.`);
    if (results.skipped.length > 0) lines.push(`These could not be read: ${listText(results.skipped)}.`);
    if (results.more) lines.push(`Only the first ${CODE_LIMIT} records of each kind are shown.`);
  }
  return lines;
}

/** Searches an instance's scripts (PLAN.md section 8.6). It runs only on Enter. */
export function CodeSearch({ tabId, readTab, search }: Props) {
  const [host, setHost] = useState<string | null | undefined>(undefined);
  const [term, setTerm] = useState('');
  const [state, setState] = useState<State>({ phase: 'idle' });
  const box = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  useEffect(() => {
    if (tabId === null) return;
    let live = true;
    void readTab(tabId).then((tab) => {
      if (!live) return;
      setHost(tab?.url && isInstanceUrl(tab.url) ? new URL(tab.url).host : null);
    });
    return () => {
      live = false;
    };
  }, [tabId, readTab]);

  useEffect(() => {
    if (host) box.current?.focus();
  }, [host]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wanted = term.trim();
    if (!wanted || tabId === null) return;
    const mine = ++latest.current;
    setState({ phase: 'searching', term: wanted });
    search(tabId, wanted).then(
      (results) => {
        if (mine === latest.current) setState({ phase: 'done', term: wanted, results });
      },
      (error: unknown) => {
        if (mine !== latest.current) return;
        const why = error instanceof Error ? error.message : '';
        setState({ phase: 'failed', text: `Could not search. ${why === NO_INSTANCE_TAB || !why ? AGAIN : why}` });
      },
    );
  };

  const known = tabId === null ? null : host;
  const status =
    state.phase === 'searching'
      ? [`Searching for "${state.term}"…`]
      : state.phase === 'done'
        ? summary(state.term, state.results)
        : state.phase === 'failed'
          ? [state.text]
          : [];

  return (
    <section className="code-search" aria-labelledby="code-search-title">
      <h2 id="code-search-title">Code search</h2>
      {known === undefined && <p>Finding the instance…</p>}
      {known === null && <p>Open a ServiceNow page, then type "code search" in the palette there.</p>}
      {known && (
        <>
          <p>
            Searches the scripts of <strong>{known}</strong>. Type the text to find, then press Enter.
          </p>
          <form role="search" onSubmit={submit}>
            <input
              ref={box}
              aria-label="Search code"
              placeholder="Text to find in scripts"
              value={term}
              maxLength={MAX_TERM}
              onChange={(event) => setTerm(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </form>
        </>
      )}
      <div className={`status ${state.phase === 'failed' ? 'error' : ''}`} role="status">
        {status.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {state.phase === 'done' && known && <Hits host={known} term={state.term} hits={state.results.hits} />}
    </section>
  );
}

function Hits({ host, term, hits }: { host: string; term: string; hits: CodeHit[] }) {
  return (
    <ol className="hits">
      {hits.map((hit) => (
        <li key={`${hit.table}:${hit.sysId}`}>
          <h3>
            <a href={`https://${host}/${hit.table}.do?sys_id=${hit.sysId}`} target="_blank" rel="noopener noreferrer">
              {hit.name}
            </a>{' '}
            <span className="kind">{hit.tableLabel}</span>
          </h3>
          {hit.fields.map((field) => (
            <div key={field.field}>
              {hit.fields.length > 1 && <p className="field">{field.label}</p>}
              <ol className="lines">
                {field.lines.map((line) => (
                  <li key={line.line}>
                    <span className="number">{line.line}</span>
                    <code>{marked(line.text, term)}</code>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}
