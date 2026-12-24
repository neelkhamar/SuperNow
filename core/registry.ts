import type { OpenMode } from './messaging';

/**
 * Everything a palette control can do (PLAN.md section 2). The palette renders
 * only these, and each needs a handler.
 */
export const ACTIONS = {
  'sysid.open': { label: 'Open the record with this sys_id' },
  'record.open': { label: 'Open the record' },
  'record.copyLink': { label: 'Copy link' },
  'table.open': { label: 'Open the list' },
  'table.definition': { label: 'Table definition' },
  'table.formBuilder': { label: 'Form builder' },
  'table.configuration': { label: 'Table configuration' },
  'page.open': { label: 'Open the page' },
  'shortcut.scope': { label: 'Search a table' },
  'shortcut.record': { label: 'Open the record' },
  'command.backgroundScripts': { label: 'Background scripts' },
  'command.diffEditor': { label: 'Diff editor' },
  'command.stats': { label: 'Stats' },
  'command.cancelTransactions': { label: 'Cancel my transactions' },
  'command.clearCache': { label: 'Clear cache' },
  'command.extendTimeout': { label: 'Extend instance timeout to 1 day' },
  'command.codeSearch': { label: 'Code search' },
  'link.open': { label: 'Open a team link' },
  'palette.refresh': { label: 'Refresh table and menu lists' },
  'list.filter': { label: 'Filter this list' },
  'list.applyQuery': { label: 'Load the list with this query' },
  'list.copyQuery': { label: 'Copy current query' },
  'record.xml': { label: 'View XML' },
} as const satisfies Record<string, { label: string }>;

export type ActionId = keyof typeof ACTIONS;

/** Asked inside the palette before an action that changes something. Only an explicit yes goes ahead. */
export interface Question {
  title: string;
  body: string;
  /** The label of the button that goes ahead, such as "Yes, clear the cache". */
  yes: string;
}

/** Parts of the palette that Options can turn off (PLAN.md section 9). */
export const FEATURES = {
  tableSearch: { label: 'Table and page search' },
  sysId: { label: 'Open by sys_id' },
  recordNumber: { label: 'Open by record number' },
  shortcuts: { label: 'Table shortcuts' },
} as const;

export type FeatureId = keyof typeof FEATURES;

/** Keyboard shortcuts that Chrome handles. wxt.config.ts builds the manifest from this. */
export const SHORTCUTS = {
  'open-palette': {
    suggested_key: { default: 'Ctrl+Shift+Space', mac: 'Alt+Space' },
    description: 'Open the command palette',
  },
} as const;

export type ShortcutId = keyof typeof SHORTCUTS;

/** The address bar keyword of the instance switcher (PLAN.md section 8.1). wxt.config.ts puts it in the manifest. */
export const KEYWORD = 'hh';

/** What a palette action may do besides its own work. */
export interface ActionContext {
  /** Enter opens a new tab; Ctrl+Enter or Cmd+Enter uses the current one. */
  mode: OpenMode;
  /** Shows the question in the palette. Resolves true only when the user chooses the yes button. */
  ask: (question: Question) => Promise<boolean>;
  /** Limits the search to the table shortcut with this key, with this text in the box. */
  scope: (key: string, text: string) => void;
  /** Turns the search box into the query of this list, for the user to change (PLAN.md section 8.4). */
  filter: (table: string, query: string) => void;
  close: () => void;
}

/** One handler per entry. Leaving one out is a type error, so no entry can be dead. */
export type ActionHandlers = Record<ActionId, (input: string, context: ActionContext) => void | Promise<void>>;
export type ShortcutHandlers<Tab> = Record<ShortcutId, (tab: Tab) => Promise<void>>;
