import { useEffect, useReducer, useState } from 'react';
import type { FeatureId } from '@/core/registry';
import { FEATURES } from '@/core/registry';
import type { Env, Settings } from '@/core/settings';
import { defaultSettings } from '@/core/settings';
import type { SavedSettings } from '@/core/storage';
import { store } from '@/core/storage';
import type { Draft, ListName } from './draft';
import { FILE_NAME, checkDraft, emptyRow, fileText, sameDraft, toDraft } from './draft';
import { ImportSettings } from './ImportSettings';
import { watchSettings } from './saved';

interface State {
  saved: SavedSettings | null;
  draft: Draft | null;
  /** Another tab saved settings while this page had changes of its own. */
  changedElsewhere: boolean;
}

type Change =
  /** New saved settings. `adopt` replaces the page's changes, as after Save, import or reset. */
  | { type: 'saved'; saved: SavedSettings; adopt: boolean }
  | { type: 'edit'; draft: Draft }
  | { type: 'undo' };

function reduce(state: State, change: Change): State {
  switch (change.type) {
    case 'saved': {
      const { saved } = change;
      const next = toDraft(saved.settings);
      // The page already shows these values: keep its rows, so no input loses focus.
      if (state.draft && sameDraft(state.draft, next)) return { saved, draft: state.draft, changedElsewhere: false };
      const edited = state.draft && state.saved && !sameDraft(state.draft, toDraft(state.saved.settings));
      if (!edited || change.adopt) return { saved, draft: next, changedElsewhere: false };
      return { ...state, saved, changedElsewhere: true };
    }
    case 'edit':
      return { ...state, draft: change.draft };
    case 'undo':
      return state.saved ? { saved: state.saved, draft: toDraft(state.saved.settings), changedElsewhere: false } : state;
  }
}

interface Column<L extends ListName> {
  field: Exclude<keyof Draft[L][number], 'id'> & string;
  label: string;
  hint?: string;
  /** A choice of environments instead of a text box. */
  env?: boolean;
}

interface ListProps<L extends ListName> {
  list: L;
  title: string;
  intro: string;
  /** What one row is, for the Add and Remove buttons: "instance". */
  item: string;
  columns: Array<Column<L>>;
  draft: Draft;
  edit: (draft: Draft) => void;
}

const ENVS: Env[] = ['dev', 'test', 'prod', 'unknown'];

/** A table of rows the user can change, add to and remove from. */
function ListEditor<L extends ListName>({ list, title, intro, item, columns, draft, edit }: ListProps<L>) {
  const rows = draft[list] as Array<Draft[L][number]>;
  const setRows = (next: Array<Draft[L][number]>) => edit({ ...draft, [list]: next });
  const setField = (index: number, field: string, value: string) =>
    setRows(rows.map((row, at) => (at === index ? { ...row, [field]: value } : row)));
  return (
    <section id={list} aria-labelledby={`${list}-title`}>
      <h2 id={`${list}-title`}>{title}</h2>
      <p>{intro}</p>
      {rows.length > 0 && (
        <div className="table">
          <table>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column.field} scope="col">
                    {column.label}
                    {column.hint && <span className="mute"> {column.hint}</span>}
                  </th>
                ))}
                <th scope="col">
                  <span className="hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.id}>
                  {columns.map((column) => {
                    const name = `${column.label}, ${item} ${index + 1}`;
                    const value = String(row[column.field as keyof typeof row]);
                    return (
                      <td key={column.field} data-label={column.label}>
                        {column.env ? (
                          <select aria-label={name} value={value} onChange={(event) => setField(index, column.field, event.target.value)}>
                            {ENVS.map((env) => (
                              <option key={env}>{env}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            aria-label={name}
                            value={value}
                            spellCheck={false}
                            onChange={(event) => setField(index, column.field, event.target.value)}
                          />
                        )}
                      </td>
                    );
                  })}
                  <td>
                    <button type="button" className="remove" onClick={() => setRows(rows.filter((_, at) => at !== index))}>
                      Remove <span className="hidden">{`${item} ${index + 1}`}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="buttons">
        <button type="button" onClick={() => setRows([...rows, emptyRow(list)])}>
          Add {item}
        </button>
      </div>
    </section>
  );
}

/** Downloads the saved settings as the team settings file. */
function download(settings: Settings): void {
  const url = URL.createObjectURL(new Blob([fileText(settings)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = FILE_NAME;
  link.click();
  // The download has its own copy by the time the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The settings part of the Options page (PLAN.md section 9). */
export function SettingsPage() {
  const [state, dispatch] = useReducer(reduce, { saved: null, draft: null, changedElsewhere: false });
  const [problems, setProblems] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [resetting, setResetting] = useState(false);

  // Follow the saved settings. Changes made on this page are kept until the user saves or undoes them.
  useEffect(() => watchSettings((saved) => dispatch({ type: 'saved', saved, adopt: false })), []);

  const { saved, draft, changedElsewhere } = state;
  const shown = draft !== null;
  // The sections appear once the settings are read, after the browser looked for the address's #section.
  useEffect(() => {
    if (shown && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [shown]);
  if (!saved || !draft) return null;
  const unsaved = !sameDraft(draft, toDraft(saved.settings));

  const edit = (next: Draft) => {
    dispatch({ type: 'edit', draft: next });
    setMessage('');
  };
  const adopt = (settings: Settings, text: string) => {
    dispatch({ type: 'saved', saved: { settings, problem: null }, adopt: true });
    setProblems([]);
    setResetting(false);
    setMessage(text);
  };

  const save = async () => {
    const result = checkDraft(draft);
    if (!result.ok) {
      setProblems(result.problems);
      setMessage('');
      return;
    }
    try {
      await store.setSettings(result.settings);
    } catch {
      setProblems(['The settings could not be saved. Try again.']);
      return;
    }
    adopt(result.settings, 'Settings saved.');
  };

  const reset = async () => {
    const settings = defaultSettings();
    try {
      await store.setSettings(settings);
    } catch {
      setProblems(['The settings could not be saved. Try again.']);
      return;
    }
    adopt(settings, 'Settings reset to the defaults.');
  };

  const toggle = (id: FeatureId, on: boolean) => edit({ ...draft, features: { ...draft.features, [id]: on } });

  return (
    <>
      {saved.problem && (
        <div className="warning" role="alert">
          <p>{saved.problem}</p>
          <p>Change and save them, import a settings file, or reset them to the defaults.</p>
        </div>
      )}

      <section aria-labelledby="features-title">
        <h2 id="features-title">Features</h2>
        <p>A feature that is off is not shown in the palette and not searched.</p>
        {(Object.keys(FEATURES) as FeatureId[]).map((id) => (
          <label key={id} className="switch">
            <input type="checkbox" checked={draft.features[id]} onChange={(event) => toggle(id, event.target.checked)} />
            {FEATURES[id].label}
          </label>
        ))}
      </section>

      <section id="tab-groups" aria-labelledby="tab-groups-title">
        <h2 id="tab-groups-title">Tab groups</h2>
        <p>
          Puts each instance&apos;s tabs in a group named after it, coloured by environment: green for dev, yellow for
          test, red for production and grey for an instance that is not listed below. A tab that is already in a group
          stays where it is.
        </p>
        <label className="switch">
          <input type="checkbox" checked={draft.tabGroups} onChange={(event) => edit({ ...draft, tabGroups: event.target.checked })} />
          Group tabs by instance
        </label>
      </section>

      <ListEditor
        list="instances"
        title="Instances"
        item="instance"
        intro='Mark which instance is which. Production instances never offer "Extend instance timeout to 1 day". An instance that is not listed counts as unknown, and the palette warns before it changes anything there.'
        columns={[
          { field: 'alias', label: 'Name', hint: 'such as dev1' },
          { field: 'host', label: 'Host', hint: 'such as example.service-now.com' },
          { field: 'env', label: 'Environment', env: true },
        ]}
        draft={draft}
        edit={edit}
      />

      <ListEditor
        list="shortcuts"
        title="Table shortcuts"
        item="shortcut"
        intro="Type the key in the palette and press Tab to search that table. Separate search fields with commas."
        columns={[
          { field: 'key', label: 'Key' },
          { field: 'label', label: 'Label' },
          { field: 'table', label: 'Table' },
          { field: 'searchFields', label: 'Search fields' },
        ]}
        draft={draft}
        edit={edit}
      />

      <ListEditor
        list="numberPrefixes"
        title="Record number prefixes"
        item="prefix"
        intro="Numbers with these prefixes open from their own table. Other numbers are looked up in the Task table."
        columns={[
          { field: 'prefix', label: 'Prefix', hint: 'such as KB' },
          { field: 'table', label: 'Table' },
        ]}
        draft={draft}
        edit={edit}
      />

      <ListEditor
        list="linkCommands"
        title="Link commands"
        item="link command"
        intro="Pages of the instance that the palette offers as commands. Add a question to ask before the page opens."
        columns={[
          { field: 'label', label: 'Label' },
          { field: 'path', label: 'Path', hint: 'starting with /' },
          { field: 'confirm', label: 'Question', hint: 'optional' },
        ]}
        draft={draft}
        edit={edit}
      />

      {changedElsewhere && (
        <p className="warning">
          The settings were saved in another tab. Save keeps the values on this page; Undo changes shows the saved ones.
        </p>
      )}
      {problems.length > 0 && (
        <div className="problems" role="alert">
          <p>
            <strong>Not saved. Fix these first:</strong>
          </p>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      <div className={unsaved ? 'buttons savebar' : 'buttons'}>
        {unsaved && (
          <>
            <button type="button" className="main" onClick={() => void save()}>
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                dispatch({ type: 'undo' });
                setProblems([]);
                setMessage('Changes undone.');
              }}
            >
              Undo changes
            </button>
          </>
        )}
        <span role="status">{unsaved ? 'You have changes that are not saved.' : message}</span>
      </div>

      <section aria-labelledby="file-title">
        <h2 id="file-title">Team settings file</h2>
        <p>
          Share these settings with your team: export them to {FILE_NAME}, or import a file a teammate sent you. An import
          shows what will change and waits for you to apply it.
        </p>
        <ImportSettings current={saved.settings} unsaved={unsaved} onApplied={(settings) => adopt(settings, '')} />
        <div className="buttons">
          <button
            type="button"
            onClick={() => {
              download(saved.settings);
              setMessage(`Saved settings exported to ${FILE_NAME}.`);
            }}
          >
            Export settings file
          </button>
          {resetting ? (
            <div className="preview" role="group" aria-label="Reset">
              <p>
                <strong>Reset every setting to its default?</strong> Your instances and link commands are removed, and the
                features, shortcuts and prefixes go back to how they came.
              </p>
              <div className="buttons">
                <button type="button" onClick={() => void reset()}>
                  Yes, reset
                </button>
                <button type="button" onClick={() => setResetting(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setResetting(true)}>
              Reset to defaults
            </button>
          )}
        </div>
      </section>
    </>
  );
}
