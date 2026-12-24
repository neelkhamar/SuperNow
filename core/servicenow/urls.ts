import { isTableName, parseSysId } from './sysid';

/** Text typed by a user must not be able to add conditions to an encoded query. */
export function stripCaret(text: string): string {
  return text.replaceAll('^', '');
}

/** Builds one `field=value` condition. */
export function equalsQuery(field: string, value: string): string {
  if (!/^[a-z_][a-z0-9_.]*$/i.test(field)) throw new Error('Invalid field name');
  return `${field}=${stripCaret(value)}`;
}

export function recordPath(table: string, sysId: string): string {
  const id = parseSysId(sysId);
  if (!isTableName(table) || !id) throw new Error('Invalid table or sys_id');
  return `/${table}.do?sys_id=${id}`;
}

/**
 * Accepts a path on the instance: one leading slash, never `//`, a scheme or a
 * full address. Browsers read a backslash as a slash and drop tabs and line
 * breaks, so those are refused too.
 */
export function isSafePath(path: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /^\/(?!\/)/.test(path) && !/[\\\u0000-\u001f\u007f]/.test(path);
}

/** Joins a safe path to an origin, or returns null when it would leave that origin. */
export function urlOnOrigin(origin: string, path: string): string | null {
  if (!isSafePath(path)) return null;
  const url = new URL(path, origin);
  return url.origin === new URL(origin).origin ? url.href : null;
}

/** True for an https page on service-now.com. */
export function isInstanceUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && hostname.endsWith('.service-now.com');
  } catch {
    return false;
  }
}

function table(name: string): string {
  if (!isTableName(name)) throw new Error('Invalid table');
  return name;
}

/** Addresses of the controls in PLAN.md section 2. */
export const listPath = (name: string) => `/${table(name)}_list.do`;
export const tableDefinitionPath = (name: string) => `/sys_db_object.do?sysparm_query=name=${table(name)}`;
export const formBuilderPath = (name: string) => `/now/build/form/main/params/table/${table(name)}/view/Default%20view/page/views`;
export const tableConfigurationPath = (name: string) => `/personalize_all.do?sysparm_rules_table=${table(name)}`;

export const PAGES = {
  backgroundScripts: '/sys.scripts.do',
  /** No ServiceNow page; SuperNow draws its diff editor there (PLAN.md section 8.7). */
  diffEditor: '/diff-editor.do',
  stats: '/stats.do',
  cancelTransactions: '/transaction_cancelled.do?sysparm_direct=true',
  clearCache: '/cache.do',
} as const;
