import { browser } from 'wxt/browser';
import type { SearchMemory } from '../servicenow/sysid-search';
import type { Settings } from '../settings';
import { defaultSettings, parseSettings } from '../settings';
import type { MenuPage, SavedMenu } from '../servicenow/menu';
import type { SavedTables, TableInfo } from '../servicenow/tables';
import type { CheckReport, SavedScript } from './schema';
import type { z } from 'zod';
import {
  checkReportSchema,
  lookupSchema,
  menuSchema,
  scriptDraftSchema,
  scriptsSchema,
  sysIdTablesSchema,
  tablesSchema,
  unreadableSchema,
} from './schema';

export type { CheckLine, CheckReport, SavedScript } from './schema';

/** A saved script's name is already taken. */
export class NameTaken extends Error {
  override name = 'NameTaken';
}

export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  /** Calls the listener with the keys that changed, in any tab. Returns a function that stops it. */
  watch?(listener: (keys: string[]) => void): () => void;
}

export interface SavedSettings {
  settings: Settings;
  /** Why the saved settings could not be used, so the defaults are in use. */
  problem: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SYS_ID_TABLES = 20;

/** Never add the session token or record contents here (PLAN.md section 5.2). */
export function createStore(area: StorageArea, now: () => number = Date.now) {
  /** Stored data that no longer matches its schema counts as missing. */
  async function read<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
    const result = schema.safeParse((await area.get(key))[key]);
    return result.success ? result.data : null;
  }

  const isRecent = (savedAt: number) => now() >= savedAt && now() - savedAt < DAY_MS;

  const sysIdTables = async (host: string) => (await read(`sysidTables:${host}`, sysIdTablesSchema)) ?? [];

  return {
    /** An older list is still returned, marked as not fresh, so a search never has to wait for a new one. */
    async getTables(host: string): Promise<SavedTables | null> {
      const saved = await read(`tables:${host}`, tablesSchema);
      return saved && { tables: saved.tables, fresh: isRecent(saved.savedAt) };
    },
    async setTables(host: string, tables: TableInfo[]): Promise<void> {
      await area.set({ [`tables:${host}`]: { savedAt: now(), tables } });
    },
    /** Like the table list, older pages are still returned, marked as not fresh. */
    async getMenu(host: string): Promise<SavedMenu | null> {
      const saved = await read(`menu:${host}`, menuSchema);
      return saved && { pages: saved.pages, fresh: isRecent(saved.savedAt) };
    },
    async setMenu(host: string, pages: MenuPage[]): Promise<void> {
      await area.set({ [`menu:${host}`]: { savedAt: now(), pages } });
    },
    /** How lookups work on this instance. Learned again after 24 hours. */
    async getLookup(host: string): Promise<SearchMemory | null> {
      const saved = await read(`lookup:${host}`, lookupSchema);
      if (!saved || !isRecent(saved.savedAt)) return null;
      const { form, batch, groupSize, refused, noGraphQl } = saved;
      return { form, batch, groupSize, refused, noGraphQl };
    },
    async setLookup(host: string, memory: SearchMemory): Promise<void> {
      await area.set({ [`lookup:${host}`]: { ...memory, savedAt: now() } });
    },
    getSysIdTables: sysIdTables,
    /** Puts the table first and keeps the last 20. */
    async addSysIdTable(host: string, table: string): Promise<void> {
      const others = (await sysIdTables(host)).filter((name) => name !== table);
      await area.set({ [`sysidTables:${host}`]: [table, ...others].slice(0, MAX_SYS_ID_TABLES) });
    },
    /** Shortcut tables that cannot be read here, found in the last 24 hours (PLAN.md section 6.4). */
    async getUnreadable(host: string): Promise<string[]> {
      const saved = (await read(`unreadable:${host}`, unreadableSchema)) ?? {};
      return Object.keys(saved).filter((table) => isRecent(saved[table] ?? 0));
    },
    /** Notes which tables could be read and which could not. Tables in neither list keep their state. */
    async markTables(host: string, found: { readable: string[]; unreadable: string[] }): Promise<void> {
      const key = `unreadable:${host}`;
      const saved = (await read(key, unreadableSchema)) ?? {};
      const next = Object.fromEntries(Object.entries(saved).filter(([table, at]) => isRecent(at) && !found.readable.includes(table)));
      for (const table of found.unreadable) next[table] = now();
      await area.set({ [key]: next });
    },
    /** Invalid saved settings fall back to the defaults, with the reason (PLAN.md section 5.1). */
    async getSettings(): Promise<SavedSettings> {
      const raw = (await area.get('settings')).settings;
      if (raw === undefined) return { settings: defaultSettings(), problem: null };
      const result = parseSettings(raw);
      return result.ok
        ? { settings: result.settings, problem: null }
        : {
            settings: defaultSettings(),
            problem: `The saved settings could not be used, so the defaults are in use. ${result.problems[0] ?? ''}`.trim(),
          };
    },
    /** Refuses settings that do not pass the same check. */
    async setSettings(settings: Settings): Promise<void> {
      const result = parseSettings(settings);
      if (!result.ok) throw new Error(result.problems.join(' '));
      await area.set({ settings: result.settings });
    },
    onSettingsChange(listener: () => void): () => void {
      return area.watch?.((keys) => keys.includes('settings') && listener()) ?? (() => undefined);
    },
    /** Calls the listener when any of these keys changes, in any tab. */
    onChange(keys: readonly string[], listener: () => void): () => void {
      return area.watch?.((changed) => changed.some((key) => keys.includes(key)) && listener()) ?? (() => undefined);
    },
    /** Saved background scripts, by name (PLAN.md section 8.5). */
    getScripts: async (): Promise<SavedScript[]> => (await read('scripts', scriptsSchema)) ?? [],
    /** Saves the text under the name, in place of a script with that name. */
    async saveScript(name: string, text: string): Promise<void> {
      const others = ((await read('scripts', scriptsSchema)) ?? []).filter((script) => script.name !== name);
      await area.set({ scripts: [...others, { name, text, savedAt: now() }].sort((a, b) => a.name.localeCompare(b.name)) });
    },
    /** Throws NameTaken when another script already has the new name. */
    async renameScript(from: string, to: string): Promise<void> {
      const scripts = (await read('scripts', scriptsSchema)) ?? [];
      if (from !== to && scripts.some((script) => script.name === to)) throw new NameTaken(to);
      const renamed = scripts.map((script) => (script.name === from ? { ...script, name: to } : script));
      await area.set({ scripts: renamed.sort((a, b) => a.name.localeCompare(b.name)) });
    },
    async deleteScript(name: string): Promise<void> {
      const scripts = (await read('scripts', scriptsSchema)) ?? [];
      await area.set({ scripts: scripts.filter((script) => script.name !== name) });
    },
    /** The script being written on this instance, kept apart from the saved ones, so typing never rewrites them. */
    getScriptDraft: async (host: string): Promise<string | null> => read(`scriptDraft:${host}`, scriptDraftSchema),
    async setScriptDraft(host: string, text: string): Promise<void> {
      await area.set({ [`scriptDraft:${host}`]: text });
    },

    getChecks: (host: string): Promise<CheckReport | null> => read(`checks:${host}`, checkReportSchema),
    async setChecks(host: string, report: CheckReport): Promise<void> {
      await area.set({ [`checks:${host}`]: report });
    },
  };
}

export type Store = ReturnType<typeof createStore>;

/** Looks the area up on each call, so importing this file has no side effects. */
export const store = createStore({
  get: (key) => browser.storage.local.get(key),
  set: (items) => browser.storage.local.set(items),
  watch(listener) {
    const onChanged = (changes: Record<string, unknown>, areaName: string) => {
      if (areaName === 'local') listener(Object.keys(changes));
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  },
});
