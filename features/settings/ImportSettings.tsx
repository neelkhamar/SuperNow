import { useRef, useState } from 'react';
import type { Settings } from '@/core/settings';
import { describeChanges, parseSettingsFile } from '@/core/settings';
import { store } from '@/core/storage';
import { MAX_FILE_BYTES } from './draft';

type ImportState =
  | { kind: 'idle'; message: string }
  | { kind: 'preview'; name: string; settings: Settings; lines: string[] }
  | { kind: 'refused'; name: string; problems: string[] };

interface Props {
  /** The saved settings, which the file is compared with. */
  current: Settings;
  /** The page has changes that are not saved, which an import replaces. */
  unsaved?: boolean;
  /** Called after the file's settings are saved. */
  onApplied?: (settings: Settings) => void;
}

/**
 * Imports the team settings file (PLAN.md section 9): shows what will change,
 * and saves nothing until the user chooses Apply.
 */
export function ImportSettings({ current, unsaved = false, onApplied }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<ImportState>({ kind: 'idle', message: '' });

  const read = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      setState({ kind: 'refused', name: file.name, problems: ['The file is too large to be a settings file.'] });
      return;
    }
    const result = parseSettingsFile(await file.text());
    if (!result.ok) {
      setState({ kind: 'refused', name: file.name, problems: result.problems });
      return;
    }
    const lines = describeChanges(current, result.settings);
    setState(
      lines.length > 0
        ? { kind: 'preview', name: file.name, settings: result.settings, lines }
        : { kind: 'idle', message: `${file.name} holds the settings you already have, so nothing changed.` },
    );
  };

  const apply = async (settings: Settings) => {
    try {
      await store.setSettings(settings);
    } catch {
      setState({ kind: 'idle', message: 'The settings could not be saved. Try again.' });
      return;
    }
    onApplied?.(settings);
    setState({ kind: 'idle', message: 'Settings imported.' });
  };

  return (
    <div className="import">
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          // So that choosing the same file again reads it again.
          event.target.value = '';
          if (file) void read(file);
        }}
      />
      {state.kind === 'preview' ? (
        <div className="preview" role="group" aria-label="Import preview">
          <p>
            <strong>Importing {state.name} changes:</strong>
          </p>
          <ul>
            {state.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {unsaved && <p>The changes on this page that are not saved are replaced too.</p>}
          <div className="buttons">
            <button type="button" onClick={() => void apply(state.settings)}>
              Apply
            </button>
            <button type="button" onClick={() => setState({ kind: 'idle', message: 'Nothing was imported.' })}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="buttons">
          <button type="button" onClick={() => input.current?.click()}>
            Import settings file
          </button>
          <span role="status">{state.kind === 'idle' ? state.message : ''}</span>
        </div>
      )}
      {state.kind === 'refused' && (
        <div className="problems" role="alert">
          <p>
            <strong>{state.name} cannot be imported:</strong>
          </p>
          <ul>
            {state.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
