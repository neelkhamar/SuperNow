import type { KeyboardEvent } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { keepFocus } from '@/ui/focus';
import { CloseIcon } from '@/ui/icons';
import type { Found, XmlEditor } from './editor-api';
import type { LoadedRecord } from './load';
import type { ShownRecord, XmlPanelStore } from './panel-store';
import './xml-panel.css';

interface Props {
  store: XmlPanelStore;
  copyText: (text: string) => Promise<void>;
  /** A 32-character id in the text was chosen (PLAN.md section 8.3). */
  openId: (id: string, record: LoadedRecord) => void;
}

const isMac = navigator.userAgent.includes('Mac');

/** The record's XML in a read-only panel on the right of the page (PLAN.md section 8.3). */
export function XmlPanel(props: Props) {
  const shown = useSyncExternalStore(props.store.subscribe, props.store.current);
  // Each opening gets a new panel, with its own search.
  return shown ? <Panel key={shown.opening} shown={shown} {...props} /> : null;
}

function countText(found: Found | null): string {
  if (!found) return '';
  if (found.count === 0) return 'No matches';
  return `${found.current.toLocaleString('en-US')} of ${found.count.toLocaleString('en-US')}`;
}

function Panel({ shown, store, copyText, openId }: Props & { shown: ShownRecord }) {
  const { record } = shown;
  const kind = record.language === 'xml' ? 'XML' : 'JSON';
  const place = useRef<HTMLDivElement>(null);
  const editor = useRef<XmlEditor | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const parent = place.current;
    if (!parent) return;
    const made = shown.createEditor({
      parent,
      text: record.text,
      language: record.language,
      label: `${kind} of the ${record.table} record`,
      onOpenId: (id) => openId(id, record),
    });
    editor.current = made;
    made.focus();
    return () => {
      made.destroy();
      editor.current = null;
    };
  }, [shown, record, kind, openId]);

  const search = (text: string) => {
    setQuery(text);
    const found = editor.current?.search(text) ?? null;
    setFound(text ? found : null);
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || !query || !editor.current) return;
    event.preventDefault();
    setFound(event.shiftKey ? editor.current.previous() : editor.current.next());
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      store.close();
    } else if ((isMac ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === 'f' && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      searchBox.current?.focus();
      searchBox.current?.select();
    }
  };

  const copy = () => {
    copyText(record.text).then(
      () => setStatus(`${kind} copied.`),
      () => setStatus('Could not copy. Click the panel, then try again.'),
    );
  };

  return (
    <aside className="xml-panel" aria-label={`${kind} of ${record.table} ${record.sysId}`} onKeyDownCapture={onKey}>
      <header onMouseDown={keepFocus}>
        <h2>{record.table}</h2>
        <code className="xml-id">{record.sysId}</code>
        <button type="button" className="text" onClick={copy}>
          Copy
        </button>
        <button type="button" className="icon" aria-label={`Close ${kind}`} title="Close (Esc)" onClick={store.close}>
          <CloseIcon />
        </button>
      </header>
      <p className="xml-source">{record.source}</p>
      <div className="xml-tools">
        <input
          ref={searchBox}
          value={query}
          onChange={(event) => search(event.target.value)}
          onKeyDown={onSearchKey}
          aria-label={`Search the ${kind}`}
          placeholder={`Search (${isMac ? 'Cmd' : 'Ctrl'}+F)`}
          title="Enter: next match. Shift+Enter: previous match."
          autoComplete="off"
          spellCheck={false}
        />
        <span className="xml-count" role="status">
          {countText(found)}
        </span>
      </div>
      <p className="xml-status" role="status">
        {status}
      </p>
      <div className="xml-editor" ref={place} />
    </aside>
  );
}
