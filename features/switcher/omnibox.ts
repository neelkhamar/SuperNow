import type { Instance } from '@/core/settings';
import { isTableName } from '@/core/servicenow/sysid';

const MAX_SUGGESTIONS = 6;
const SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Where Enter goes for the text typed after the keyword. */
export type Target =
  | { kind: 'instance'; url: string; text: string }
  /** Nothing to open: Options, at the instances list. */
  | { kind: 'options'; text: string };

interface Typed {
  name: string;
  table: string | null;
  /** More words than a name and a table. */
  extra: boolean;
}

function readTyped(text: string): Typed {
  const [name = '', table, ...rest] = text.trim().toLowerCase().split(/\s+/);
  return { name, table: table && isTableName(table) ? table : null, extra: rest.length > 0 };
}

const address = (host: string, table: string | null) => `https://${host}/${table ? `${table}_list.do` : ''}`;
const what = (table: string | null) => (table ? `the ${table} list` : 'the home page');

/**
 * `hh dev1` opens dev1's home page and `hh dev1 incident` that list. A name
 * that is no instance's but is a valid subdomain opens {name}.service-now.com.
 * Anything else opens Options at the instances list.
 */
export function omniboxTarget(text: string, instances: readonly Instance[]): Target {
  const { name, table, extra } = readTyped(text);
  const instance = extra ? undefined : instances.find((item) => item.alias.toLowerCase() === name);
  if (instance)
    return { kind: 'instance', url: address(instance.host, table), text: `Open ${what(table)} of ${instance.alias} (${instance.host})` };
  if (!extra && SUBDOMAIN.test(name)) {
    const host = `${name}.service-now.com`;
    return { kind: 'instance', url: address(host, table), text: `Open ${what(table)} of ${host}` };
  }
  return { kind: 'options', text: 'Open SuperNow options to add your instances' };
}

export interface Suggestion {
  content: string;
  description: string;
}

/** Chrome reads descriptions as XML, so instance data must be escaped. */
function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** The saved instances whose name starts with, then contains, what is typed. */
export function omniboxSuggestions(text: string, instances: readonly Instance[]): Suggestion[] {
  const { name, table } = readTyped(text);
  const starts = instances.filter((item) => item.alias.toLowerCase().startsWith(name));
  const contains = instances.filter((item) => !starts.includes(item) && item.alias.toLowerCase().includes(name));
  return [...starts, ...contains].slice(0, MAX_SUGGESTIONS).map((item) => ({
    content: table ? `${item.alias} ${table}` : item.alias,
    description: `<match>${escape(item.alias)}</match> <dim>${escape(`${item.host}, ${item.env}`)}</dim>${table ? ` <dim>${escape(table)} list</dim>` : ''}`,
  }));
}

/** The default line under the address bar: what Enter does now. */
export function omniboxDefault(text: string, instances: readonly Instance[]): string {
  return escape(omniboxTarget(text, instances).text);
}
