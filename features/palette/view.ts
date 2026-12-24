import type { MenuPage } from '@/core/servicenow/menu';
import type { TableInfo } from '@/core/servicenow/tables';
import type { Env, Settings } from '@/core/settings';
import type { PaletteCommand, Search, TypedOptions } from './results';
import { TYPED_COMMANDS, createSearch, paletteCommands } from './results';
import { usableShortcuts } from './shortcut-search';

/** Everything the palette shows comes from this, read from storage for the current instance. */
export interface PaletteData {
  settings: Settings;
  env: Env;
  tables: readonly TableInfo[];
  pages: readonly MenuPage[];
  /** Shortcut tables this instance cannot read. */
  unreadable: readonly string[];
}

export interface PaletteView {
  shortcuts: Settings['shortcuts'];
  commands: PaletteCommand[];
  search: Search;
  options: TypedOptions;
  tableSearch: boolean;
}

const views = new WeakMap<PaletteData, PaletteView>();

/**
 * Applies the feature switches (PLAN.md section 9): a part that is off is not
 * shown and not searched. Built once for each set of data, as building the
 * search for a large instance takes a few milliseconds.
 */
export function paletteView(data: PaletteData): PaletteView {
  const known = views.get(data);
  if (known) return known;
  const view = buildView(data);
  views.set(data, view);
  return view;
}

function buildView(data: PaletteData): PaletteView {
  const { settings, env, tables, pages, unreadable } = data;
  const { features } = settings;
  const shortcuts = usableShortcuts(settings.shortcuts, features.shortcuts, unreadable);
  const commands = paletteCommands(env, settings.linkCommands);
  return {
    shortcuts,
    commands,
    search: createSearch({
      shortcuts,
      commands: [...commands, ...TYPED_COMMANDS],
      tables: features.tableSearch ? tables : [],
      pages: features.tableSearch ? pages : [],
    }),
    options: { sysId: features.sysId, recordNumber: features.recordNumber, shortcuts },
    tableSearch: features.tableSearch,
  };
}

/** Holds the palette's data outside React, so a change in storage can replace it. */
export function createDataStore(load: () => Promise<PaletteData>) {
  let data: PaletteData | null = null;
  let latest = 0;
  const listeners = new Set<() => void>();
  return {
    current: (): PaletteData | null => data,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Reads the data again. Of two reloads at once, the later one wins. */
    async reload(): Promise<void> {
      const mine = ++latest;
      const next = await load();
      if (mine !== latest) return;
      data = next;
      for (const listener of listeners) listener();
    },
  };
}

export type DataStore = ReturnType<typeof createDataStore>;
