import { z } from 'zod';
import type { FeatureId } from './registry';
import { FEATURES } from './registry';
import { isTableName } from './servicenow/sysid';
import { isSafePath } from './servicenow/urls';

/** PLAN.md section 5.1. */
export type Env = 'dev' | 'test' | 'prod' | 'unknown';

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;

const text = (max: number) => z.string().trim().min(1, 'Cannot be empty').max(max, `At most ${max} characters`);
const table = z.string().trim().refine(isTableName, 'Not a table name');

const instanceSchema = z.object({
  alias: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, 'Use up to 32 letters, digits, - or _'),
  // The extension runs only on ServiceNow's own hosts (the manifest's host_permissions).
  host: z
    .string()
    .trim()
    .toLowerCase()
    .refine((host) => HOST.test(host) && host.endsWith('.service-now.com'), 'Not a ServiceNow host, such as example.service-now.com'),
  env: z.enum(['dev', 'test', 'prod', 'unknown'], 'Choose dev, test, prod or unknown'),
});

const shortcutSchema = z.object({
  key: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{1,8}$/, 'Use 1 to 8 letters'),
  label: text(60),
  table,
  searchFields: z
    .array(z.string().trim().regex(FIELD, 'Not a field name'), 'Must be a list')
    .min(1, 'Name at least one field')
    .max(4, 'At most 4 fields'),
});

const prefixSchema = z.object({
  prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,8}$/, 'Use 2 to 8 letters'),
  table,
});

const linkSchema = z.object({
  label: text(60),
  path: z.string().trim().refine(isSafePath, 'Must be a path on the instance, starting with one /'),
  confirm: text(300).optional(),
});

export type Instance = z.infer<typeof instanceSchema>;
export type Shortcut = z.infer<typeof shortcutSchema>;
export type NumberPrefix = z.infer<typeof prefixSchema>;
export type LinkCommand = z.infer<typeof linkSchema>;

export interface Settings {
  version: 1;
  features: Record<FeatureId, boolean>;
  /** Group each instance's tabs (PLAN.md section 8.2). Off by default. */
  tabGroups: boolean;
  instances: Instance[];
  shortcuts: Shortcut[];
  numberPrefixes: NumberPrefix[];
  linkCommands: LinkCommand[];
}

/** PLAN.md section 6.4. */
export const DEFAULT_SHORTCUTS: Shortcut[] = [
  { key: 'sp', label: 'System Properties', table: 'sys_properties', searchFields: ['name'] },
  { key: 'si', label: 'Script Includes', table: 'sys_script_include', searchFields: ['name'] },
  { key: 'csi', label: 'UX Client Script Includes', table: 'sys_ux_client_script_include', searchFields: ['name'] },
  { key: 'fs', label: 'Fix Scripts', table: 'sys_script_fix', searchFields: ['name'] },
  { key: 'br', label: 'Business Rules', table: 'sys_script', searchFields: ['name'] },
  { key: 'p', label: 'Plugins', table: 'v_plugin', searchFields: ['name', 'id'] },
  { key: 'uib', label: 'UI Builder Pages', table: 'sys_ux_macroponent', searchFields: ['name'] },
  { key: 'db', label: 'Data Brokers', table: 'sys_ux_data_broker', searchFields: ['name'] },
];

const featureIds = Object.keys(FEATURES) as FeatureId[];
const allOn = () => Object.fromEntries(featureIds.map((id) => [id, true])) as Record<FeatureId, boolean>;

export function defaultSettings(): Settings {
  return {
    version: 1,
    features: allOn(),
    tabGroups: false,
    instances: [],
    shortcuts: DEFAULT_SHORTCUTS.map((shortcut) => ({ ...shortcut, searchFields: [...shortcut.searchFields] })),
    // Knowledge articles are not tasks, so their numbers need their own table.
    numberPrefixes: [{ prefix: 'KB', table: 'kb_knowledge' }],
    linkCommands: [],
  };
}

/** Each list must not name the same thing twice. */
function unique<T>(list: T[], key: (item: T) => string, what: string, context: z.RefinementCtx, path: string): void {
  const seen = new Set<string>();
  list.forEach((item, index) => {
    const value = key(item);
    if (seen.has(value)) context.addIssue({ code: 'custom', message: `${what} "${value}" appears twice`, path: [path, index] });
    seen.add(value);
  });
}

/** A section left out of a file gets its default. */
const settingsSchema = z
  .object(
    {
      version: z.literal(1, 'Not a settings file for this version: "version" must be 1'),
      features: z
        .object(
          Object.fromEntries(featureIds.map((id) => [id, z.boolean('Must be true or false').default(true)])) as Record<
            FeatureId,
            z.ZodDefault<z.ZodBoolean>
          >,
          'Must be a list of switches',
        )
        .default(allOn),
      tabGroups: z.boolean('Must be true or false').default(false),
      instances: z.array(instanceSchema, 'Must be a list').max(100, 'At most 100').default([]),
      shortcuts: z
        .array(shortcutSchema, 'Must be a list')
        .max(50, 'At most 50')
        .default(() => defaultSettings().shortcuts),
      numberPrefixes: z
        .array(prefixSchema, 'Must be a list')
        .max(100, 'At most 100')
        .default(() => defaultSettings().numberPrefixes),
      linkCommands: z.array(linkSchema, 'Must be a list').max(50, 'At most 50').default([]),
    },
    'Not a settings file',
  )
  .superRefine((settings, context) => {
    unique(settings.instances, (item) => item.host, 'Host', context, 'instances');
    unique(settings.instances, (item) => item.alias.toLowerCase(), 'Alias', context, 'instances');
    unique(settings.shortcuts, (item) => item.key, 'Shortcut', context, 'shortcuts');
    unique(settings.numberPrefixes, (item) => item.prefix, 'Prefix', context, 'numberPrefixes');
    unique(settings.linkCommands, (item) => item.label.toLowerCase(), 'Command', context, 'linkCommands');
  });

export type SettingsResult = { ok: true; settings: Settings } | { ok: false; problems: string[] };

const SECTIONS: Record<string, string> = {
  features: 'Features',
  tabGroups: 'Tab groups',
  instances: 'Instances',
  shortcuts: 'Shortcuts',
  numberPrefixes: 'Record number prefixes',
  linkCommands: 'Link commands',
};
/** The Options page's names for fields whose names in the file differ. */
const FIELDS: Record<string, string> = { alias: 'name', env: 'environment', searchFields: 'search fields', confirm: 'question' };

/** Where a problem is, in the words the Options page uses: "Shortcuts, row 2, table". */
function placeOf(path: readonly PropertyKey[]): string {
  const [section, row, field, item] = path;
  if (typeof section !== 'string' || !(section in SECTIONS)) return '';
  const parts = [SECTIONS[section] as string];
  if (section === 'features' && typeof row === 'string') parts.push(row in FEATURES ? FEATURES[row as FeatureId].label : row);
  else if (typeof row === 'number') parts.push(`row ${row + 1}`);
  if (field === 'searchFields' && typeof item === 'number') parts.push(`search field ${item + 1}`);
  else if (typeof field === 'string') parts.push(FIELDS[field] ?? field);
  return parts.join(', ');
}

/** Checks settings from storage or from a file. Problems name the place, such as "Shortcuts, row 2, key". */
export function parseSettings(raw: unknown): SettingsResult {
  const result = settingsSchema.safeParse(raw);
  if (result.success) return { ok: true, settings: result.data };
  return {
    ok: false,
    problems: result.error.issues.map((issue) => {
      const place = placeOf(issue.path);
      return place ? `${place}: ${issue.message}` : issue.message;
    }),
  };
}

/** Reads the text of a settings file. */
export function parseSettingsFile(fileText: string): SettingsResult {
  try {
    return parseSettings(JSON.parse(fileText));
  } catch {
    return { ok: false, problems: ['The file is not valid JSON.'] };
  }
}

export function envFor(settings: Settings, host: string): Env {
  return settings.instances.find((instance) => instance.host === host.toLowerCase())?.env ?? 'unknown';
}

/** What an import would change, one line per section that changes. */
export function describeChanges(current: Settings, next: Settings): string[] {
  const lines: string[] = [];
  const turned = featureIds
    .filter((id) => current.features[id] !== next.features[id])
    .map((id) => `${FEATURES[id].label} ${next.features[id] ? 'on' : 'off'}`);
  if (turned.length > 0) lines.push(`Features: ${turned.join(', ')}.`);
  if (current.tabGroups !== next.tabGroups) lines.push(`Tab groups: ${next.tabGroups ? 'on' : 'off'}.`);

  const section = <T>(title: string, before: T[], after: T[], key: (item: T) => string, name: (item: T) => string) => {
    const old = new Map(before.map((item) => [key(item), item]));
    const now = new Map(after.map((item) => [key(item), item]));
    const parts: string[] = [];
    const added = after.filter((item) => !old.has(key(item))).map(name);
    const changed = after.filter((item) => old.has(key(item)) && JSON.stringify(old.get(key(item))) !== JSON.stringify(item)).map(name);
    const removed = before.filter((item) => !now.has(key(item))).map(name);
    if (added.length > 0) parts.push(`add ${added.join(', ')}`);
    if (changed.length > 0) parts.push(`change ${changed.join(', ')}`);
    if (removed.length > 0) parts.push(`remove ${removed.join(', ')}`);
    if (parts.length > 0) lines.push(`${title}: ${parts.join('; ')}.`);
  };
  section(
    'Instances',
    current.instances,
    next.instances,
    (item) => item.host,
    (item) => `${item.alias} (${item.host})`,
  );
  section(
    'Shortcuts',
    current.shortcuts,
    next.shortcuts,
    (item) => item.key,
    (item) => `${item.key} (${item.label})`,
  );
  section(
    'Record number prefixes',
    current.numberPrefixes,
    next.numberPrefixes,
    (item) => item.prefix,
    (item) => item.prefix,
  );
  section(
    'Link commands',
    current.linkCommands,
    next.linkCommands,
    (item) => item.label.toLowerCase(),
    (item) => item.label,
  );
  return lines;
}
