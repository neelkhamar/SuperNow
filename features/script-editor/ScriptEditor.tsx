import { useEffect, useRef, useState } from 'react';
import type { Env } from '@/core/settings';
import type { SavedScript } from '@/core/storage';
import { NameTaken } from '@/core/storage';
import type { CreateScriptEditor, ScriptEditorView } from './editor-api';
import './script-editor.css';

/** Where saved scripts and the draft are kept: core/storage, or a stand-in in tests. */
export interface ScriptLibrary {
  list(): Promise<SavedScript[]>;
  save(name: string, text: string): Promise<void>;
  /** Throws NameTaken when another script has the new name. */
  rename(from: string, to: string): Promise<void>;
  remove(name: string): Promise<void>;
  saveDraft(text: string): Promise<void>;
  /** Calls the listener when the saved scripts change, in any tab. */
  onChange(listener: () => void): () => void;
}

interface Props {
  /** ServiceNow's own script box. It stays in the form, hidden, and always holds the editor's text. */
  box: HTMLTextAreaElement;
  env: Env;
  library: ScriptLibrary;
  createEditor: CreateScriptEditor;
  initialText: string;
}

interface Question {
  text: string;
  confirm: string;
  run: () => Promise<void> | void;
}

/** Typing pauses this long before the draft is saved. Leaving the page saves it at once. */
export const DRAFT_DELAY_MS = 300;
const MAX_NAME = 100;

/** The editor for the background script page (PLAN.md section 8.5). It never runs or submits the script. */
export function ScriptEditor({ box, env, library, createEditor, initialText }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const editor = useRef<ScriptEditorView | null>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const [scripts, setScripts] = useState<SavedScript[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [draftNote, setDraftNote] = useState('');

  // The saved scripts, now and whenever another tab changes them.
  useEffect(() => {
    let live = true;
    const load = () =>
      void library.list().then((list) => {
        if (!live) return;
        setScripts(list);
        setOpened((current) => (current !== null && list.some((script) => script.name === current) ? current : null));
      });
    load();
    const stop = library.onChange(load);
    return () => {
      live = false;
      stop();
    };
  }, [library]);

  useEffect(() => {
    const parent = place.current;
    if (!parent) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: string | null = null;
    const saveDraft = () => {
      clearTimeout(timer);
      if (pending === null) return;
      const text = pending;
      pending = null;
      library.saveDraft(text).then(
        () => setDraftNote('Draft saved.'),
        () => setDraftNote('The draft could not be saved.'),
      );
    };
    const view = createEditor({
      parent,
      text: initialText,
      label: 'Background script',
      onChange(text) {
        box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        pending = text;
        clearTimeout(timer);
        timer = setTimeout(saveDraft, DRAFT_DELAY_MS);
      },
    });
    editor.current = view;
    window.addEventListener('pagehide', saveDraft);
    return () => {
      window.removeEventListener('pagehide', saveDraft);
      saveDraft();
      view.destroy();
      editor.current = null;
    };
  }, [box, library, createEditor, initialText]);

  const currentText = () => editor.current?.text() ?? '';
  /** Text that would be lost: not empty, and not the text of any saved script. */
  const unsaved = (text: string) => text.trim() !== '' && !scripts.some((script) => script.text === text);
  const ask = (text: string, confirm: string, run: Question['run']) => {
    setMessage(null);
    setQuestion({ text, confirm, run });
  };

  const open = (choice: string) => {
    const script = scripts.find((item) => item.name === choice) ?? null;
    const go = () => {
      editor.current?.setText(script?.text ?? '');
      setOpened(script?.name ?? null);
      setName(script?.name ?? '');
      setMessage({ kind: 'info', text: script ? `Opened ${script.name}.` : 'New script.' });
      editor.current?.focus();
    };
    const instead = script ? `Open ${script.name}` : 'Start a new script';
    if (unsaved(currentText())) ask(`The script in the editor is not saved. ${instead} in its place?`, script ? 'Open' : 'New script', go);
    else go();
  };

  const save = () => {
    const wanted = name.trim();
    if (!wanted) {
      setMessage({ kind: 'error', text: 'Type a name, then press Save.' });
      nameBox.current?.focus();
      return;
    }
    const text = currentText();
    const write = async () => {
      try {
        await library.save(wanted, text);
        setOpened(wanted);
        setName(wanted);
        setMessage({ kind: 'info', text: `Saved as ${wanted}.` });
      } catch {
        setMessage({ kind: 'error', text: 'The script could not be saved.' });
      }
    };
    if (wanted !== opened && scripts.some((script) => script.name === wanted)) {
      ask(`A saved script is already called ${wanted}. Replace it?`, 'Replace', write);
    } else void write();
  };

  const rename = async () => {
    const wanted = name.trim();
    if (opened === null || !wanted) return;
    try {
      await library.rename(opened, wanted);
      setOpened(wanted);
      setName(wanted);
      setMessage({ kind: 'info', text: `Renamed to ${wanted}.` });
    } catch (error) {
      setMessage({
        kind: 'error',
        text:
          error instanceof NameTaken
            ? `A saved script is already called ${wanted}. Choose another name.`
            : 'The script could not be renamed.',
      });
    }
  };

  const remove = () => {
    if (opened === null) return;
    const target = opened;
    ask(`Delete the saved script ${target}? The editor keeps its text.`, 'Yes, delete', async () => {
      try {
        await library.remove(target);
        setOpened(null);
        setMessage({ kind: 'info', text: `Deleted ${target}.` });
      } catch {
        setMessage({ kind: 'error', text: 'The script could not be deleted.' });
      }
    });
  };

  const answer = async () => {
    const asked = question;
    setQuestion(null);
    await asked?.run();
  };

  const canRename = opened !== null && name.trim() !== '' && name.trim() !== opened;

  return (
    <section className="scripts" aria-label="SuperNow script editor">
      <div className="bar">
        {env === 'prod' && <strong className="prod">Production</strong>}
        {scripts.length > 0 && (
          <select aria-label="Saved scripts" value={opened ?? ''} onChange={(event) => open(event.target.value)}>
            <option value="">New script</option>
            {scripts.map((script) => (
              <option key={script.name} value={script.name}>
                {script.name}
              </option>
            ))}
          </select>
        )}
        <input
          ref={nameBox}
          aria-label="Script name"
          placeholder="Name"
          value={name}
          maxLength={MAX_NAME}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              save();
            }
          }}
        />
        <button type="button" className="main" onClick={save}>
          Save
        </button>
        {canRename && (
          <button type="button" onClick={() => void rename()}>
            Rename
          </button>
        )}
        {opened !== null && (
          <button type="button" onClick={remove}>
            Delete
          </button>
        )}
        <span className="warning">Saved in this browser without encryption. Do not save passwords.</span>
      </div>
      {question && (
        <div className="question" role="group" aria-label="Question">
          <p>{question.text}</p>
          <button type="button" className="main" onClick={() => void answer()}>
            {question.confirm}
          </button>
          <button type="button" onClick={() => setQuestion(null)}>
            Cancel
          </button>
        </div>
      )}
      <p className={`message ${message?.kind ?? ''}`} role="status">
        {message?.text}
      </p>
      <div className="editor" ref={place} />
      <p className="note">{draftNote && `${draftNote} `}SuperNow never runs the script: use the page&apos;s own button to run it.</p>
    </section>
  );
}
