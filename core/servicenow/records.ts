import type { NumberPrefix } from '../settings';
import type { CallOptions, SnClient } from './client';
import { isTableName, parseSysId } from './sysid';
import { equalsQuery, recordPath } from './urls';

/** A record found by its number: only what opening it and copying its link need (PLAN.md section 6.5). */
export interface NumberedRecord {
  table: string;
  sysId: string;
  number: string;
  shortDescription: string;
}

/** The table to look in: the one the number's prefix names in settings, otherwise task. */
export function numberTable(number: string, prefixes: readonly NumberPrefix[]): string {
  const prefix = /^[A-Za-z]+/.exec(number)?.[0]?.toUpperCase() ?? '';
  return prefixes.find((item) => item.prefix === prefix)?.table ?? 'task';
}

/** Finds a record by its number, or returns null. It opens in its own class's form, read from sys_class_name. */
export async function findByNumber(
  client: SnClient,
  number: string,
  prefixes: readonly NumberPrefix[],
  options: CallOptions = {},
): Promise<NumberedRecord | null> {
  const table = numberTable(number, prefixes);
  const [row] = await client.list(table, {
    query: equalsQuery('number', number),
    fields: ['sys_id', 'sys_class_name', 'number', 'short_description'],
    limit: 1,
    ...options,
  });
  const sysId = parseSysId(row?.sys_id ?? '');
  if (!row || !sysId) return null;
  const actual = row.sys_class_name ?? '';
  return {
    table: isTableName(actual) ? actual : table,
    sysId,
    number: row.number || number,
    shortDescription: (row.short_description ?? '').trim(),
  };
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * "Copy link": rich text with a link reading `PRB0012345: Short description`,
 * and plain text with the same words, then the address.
 */
export function recordLink(origin: string, record: NumberedRecord): { html: string; text: string } {
  const url = `${origin}${recordPath(record.table, record.sysId)}`;
  const label = record.shortDescription ? `${record.number}: ${record.shortDescription}` : record.number;
  return { html: `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`, text: `${label} ${url}` };
}
