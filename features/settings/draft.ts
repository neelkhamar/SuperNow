import type { FeatureId } from '@/core/registry';
import type { Env, Settings, SettingsResult } from '@/core/settings';
import { parseSettings } from '@/core/settings';

/** The name of the team settings file (PLAN.md section 9). */
export const FILE_NAME = 'supernow-settings.json';
/** A settings file is a few kilobytes. Anything this large is something else. */
export const MAX_FILE_BYTES = 1024 * 1024;

/**
 * The settings as the Options page edits them: every field is text, so a
 * half-typed value can be shown and checked only when the user saves.
 * Each row has an id of its own, so React keeps its inputs when rows are removed.
 */
export interface Draft {
  features: Record<FeatureId, boolean>;
  tabGroups: boolean;
  instances: Array<{ id: number; alias: string; host: string; env: Env }>;
  shortcuts: Array<{ id: number; key: string; label: string; table: string; searchFields: string }>;
  numberPrefixes: Array<{ id: number; prefix: string; table: string }>;
  linkCommands: Array<{ id: number; label: string; path: string; confirm: string }>;
}

export type ListName = Exclude<keyof Draft, 'features' | 'tabGroups'>;

let lastId = 0;
const nextId = () => {
  lastId += 1;
  return lastId;
};

export function toDraft(settings: Settings): Draft {
  return {
    features: { ...settings.features },
    tabGroups: settings.tabGroups,
    instances: settings.instances.map((item) => ({ id: nextId(), ...item })),
    shortcuts: settings.shortcuts.map((item) => ({ id: nextId(), ...item, searchFields: item.searchFields.join(', ') })),
    numberPrefixes: settings.numberPrefixes.map((item) => ({ id: nextId(), ...item })),
    linkCommands: settings.linkCommands.map(({ confirm, ...item }) => ({ id: nextId(), ...item, confirm: confirm ?? '' })),
  };
}

/** The settings the draft describes, before they are checked. */
function fromDraft(draft: Draft): unknown {
  const strip = <T extends { id: number }>({ id, ...rest }: T) => {
    void id;
    return rest;
  };
  return {
    version: 1,
    features: draft.features,
    tabGroups: draft.tabGroups,
    instances: draft.instances.map(strip),
    shortcuts: draft.shortcuts.map((item) => ({
      ...strip(item),
      searchFields: item.searchFields.split(/[\s,]+/).filter(Boolean),
    })),
    numberPrefixes: draft.numberPrefixes.map(strip),
    linkCommands: draft.linkCommands.map(({ confirm, ...item }) => ({ ...strip(item), ...(confirm.trim() ? { confirm } : {}) })),
  };
}

/** Checks the draft with the same rules as storage and import. */
export const checkDraft = (draft: Draft): SettingsResult => parseSettings(fromDraft(draft));

/** True when both drafts hold the same values, whatever their row ids. */
export function sameDraft(a: Draft, b: Draft): boolean {
  return JSON.stringify(fromDraft(a)) === JSON.stringify(fromDraft(b));
}

/** An empty row for each list, which the user then fills in. */
export function emptyRow<L extends ListName>(list: L): Draft[L][number] {
  const rows: { [K in ListName]: Draft[K][number] } = {
    instances: { id: nextId(), alias: '', host: '', env: 'dev' },
    shortcuts: { id: nextId(), key: '', label: '', table: '', searchFields: 'name' },
    numberPrefixes: { id: nextId(), prefix: '', table: '' },
    linkCommands: { id: nextId(), label: '', path: '/', confirm: '' },
  };
  return rows[list];
}

/** The text of the team settings file. */
export function fileText(settings: Settings): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}
