import type { FormEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { parseSysId } from '@/core/servicenow/sysid';
import type { CreateDiffView, DiffView, Side } from './editor-api';
import type { LoadedScript } from './load';
import './diff-editor.css';

export type LoadScript = (sysId: string, signal: AbortSignal, onFullSearch: () => void) => Promise<LoadedScript>;

interface Props {
  createView: CreateDiffView;
  /** Rejects with an Error whose message says why, in words. */
  load: LoadScript;
  copyText: (text: string) => Promise<void>;
}

const SIDES: readonly Side[] = ['left', 'right'];
const TITLE: Record<Side, string> = { left: 'Left', right: 'Right' };
const EMPTY: Record<Side, string> = { left: '', right: '' };

interface Note {
  text: string;
  error: boolean;
}

/** Compares two scripts (PLAN.md section 8.7). Nothing is saved. */
export function DiffEditor({ createView, load, copyText }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const view = useRef<DiffView | null>(null);
  const loading = useRef<Record<Side, AbortController | null>>({ left: null, right: null });
  const [ids, setIds] = useState(EMPTY);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    const parent = place.current;
    if (!parent) return;
    const created = createView({ parent, labels: { left: 'Left text', right: 'Right text' } });
    view.current = created;
    const running = loading.current;
    return () => {
      for (const side of SIDES) running[side]?.abort();
      created.destroy();
      view.current = null;
    };
  }, [createView]);

  const say = (text: string, error = false) => setNote({ text, error });
  const stopLoading = () => {
    for (const side of SIDES) {
      loading.current[side]?.abort();
      loading.current[side] = null;
    }
  };

  const loadInto = async (side: Side, event: FormEvent) => {
    event.preventDefault();
    const sysId = parseSysId(ids[side]);
    if (!sysId) return say('Type the 32-character sys_id of a record, then press Enter.', true);
    loading.current[side]?.abort();
    const control = new AbortController();
    loading.current[side] = control;
    say('Looking for the record. Please wait for a few seconds.');
    try {
      const record = await load(sysId, control.signal, () => {
        if (!control.signal.aborted) say('Still searching. Checking all other tables.');
      });
      if (control.signal.aborted) return;
      view.current?.setText(side, record.script);
      say(`The ${side} pane has the script of ${record.name} (${record.table}).`);
    } catch (error) {
      if (!control.signal.aborted) say(error instanceof Error ? error.message : 'Could not load the record.', true);
    } finally {
      if (loading.current[side] === control) loading.current[side] = null;
    }
  };

  const swap = () => {
    const panes = view.current;
    if (!panes) return;
    stopLoading();
    const left = panes.text('left');
    panes.setText('left', panes.text('right'));
    panes.setText('right', left);
    setIds({ left: ids.right, right: ids.left });
    say('Swapped the panes.');
  };

  const clear = () => {
    const panes = view.current;
    if (!panes) return;
    stopLoading();
    for (const side of SIDES) panes.setText(side, '');
    setIds(EMPTY);
    say('Cleared both panes. Press Ctrl+Z in a pane to get its text back.');
  };

  const copy = async (side: Side) => {
    const text = view.current?.text(side) ?? '';
    if (!text) return say(`The ${side} pane is empty.`, true);
    try {
      await copyText(text);
      say(`Copied the ${side} pane.`);
    } catch {
      say('Could not copy. Click the page, then try again.', true);
    }
  };

  return (
    <main className="diff" aria-labelledby="diff-title">
      <header>
        <div className="intro">
          <h1 id="diff-title">SuperNow diff editor</h1>
          <p>Paste a script into each pane with Ctrl+V, or type a record's sys_id above a pane and press Enter. Nothing here is saved.</p>
        </div>
        <div className="tools">
          <button type="button" onClick={swap}>
            Swap
          </button>
          <button type="button" onClick={clear}>
            Clear
          </button>
        </div>
      </header>
      <p className={`note ${note?.error ? 'error' : ''}`} role="status">
        {note?.text}
      </p>
      <div className="heads">
        {SIDES.map((side) => (
          <div className="head" key={side}>
            <form onSubmit={(event) => void loadInto(side, event)}>
              <input
                aria-label={`${TITLE[side]} sys_id`}
                placeholder="sys_id, then Enter"
                value={ids[side]}
                maxLength={64}
                onChange={(event) => setIds({ ...ids, [side]: event.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
            </form>
            <button type="button" aria-label={`Copy the ${side} pane`} onClick={() => void copy(side)}>
              Copy
            </button>
          </div>
        ))}
      </div>
      <div className="panes" ref={place} />
    </main>
  );
}
