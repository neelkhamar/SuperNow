import type { CallOptions, GraphQlError, GraphQlResult, SnClient } from './client';
import { tablePath } from './client';
import { RequestError } from './errors';
import { isTableName, parseSysId } from './sysid';

/**
 * The two ways to ask GraphQL for one sys_id. Which one an instance accepts is
 * not confirmed (PLAN.md section 14), so both are tried.
 */
export type GraphQlForm = 'sys_id' | 'queryConditions';
export const GRAPHQL_FORMS: readonly GraphQlForm[] = ['sys_id', 'queryConditions'];

export interface Target {
  table: string;
  id: string;
}

/** Lines before the first lookup in the query text. */
const HEADER_LINES = 2;

/** Writes one lookup on each line, so a line number in an error names its table. */
export function buildFindQuery(targets: readonly Target[], form: GraphQlForm): string {
  const lines = targets.map(({ table, id }, index) => {
    const sysId = parseSysId(id);
    if (!isTableName(table) || !sysId) throw new Error('Invalid table or sys_id');
    const argument = form === 'sys_id' ? `sys_id: "${sysId}"` : `queryConditions: "sys_id=${sysId}"`;
    return `    t${index}: ${table}(${argument}) { _rowCount }`;
  });
  return `query FindSysId {\n  GlideRecord_Query {\n${lines.join('\n')}\n  }\n}`;
}

type FindData = { GlideRecord_Query?: Record<string, { _rowCount?: number | string | null } | null> | null };

export interface Counts {
  /** One count per target, or null where GraphQL gave no valid result. */
  counts: Array<number | null>;
  /** Positions of the targets that an error points at, by its path or its line number. */
  blamed: number[];
  errors: GraphQlError[];
}

export async function graphQlCounts(
  client: SnClient,
  targets: readonly Target[],
  form: GraphQlForm,
  options: CallOptions,
): Promise<Counts> {
  const answer: GraphQlResult<FindData> = await client.graphql<FindData>(buildFindQuery(targets, form), options);
  const results = answer.data?.GlideRecord_Query;
  const counts = targets.map((_, index) => {
    const raw = results?.[`t${index}`]?._rowCount;
    const count = raw === null || raw === undefined || raw === '' ? Number.NaN : Number(raw);
    return Number.isFinite(count) ? count : null;
  });
  const errors = Array.isArray(answer.errors) ? answer.errors : [];
  const blamed = new Set<number>();
  for (const error of errors) {
    const alias = error.path?.map(String).find((part) => /^t\d+$/.test(part));
    if (alias) blamed.add(Number(alias.slice(1)));
    for (const { line } of error.locations ?? []) blamed.add((line ?? 0) - HEADER_LINES - 1);
  }
  return { counts, errors, blamed: [...blamed].filter((index) => counts[index] === null) };
}

export interface BatchLookup {
  found: string | null;
  /** The record's real table, for the tables where it was asked for. */
  className: string | null;
  /** Tables that answered. */
  checked: string[];
  /** Tables that were refused (HTTP 4xx). Trying again would not help. */
  refused: string[];
  /** Tables that gave no usable answer this time. */
  failed: string[];
}

export function lookupPath(table: string, id: string, withClass = false): string {
  const fields = withClass ? ['sys_id', 'sys_class_name'] : ['sys_id'];
  return tablePath(table, { query: `sys_id=${id}`, fields, limit: 1 });
}

/** One request with a GET for each table. A refused table does not affect the others. */
export async function batchLookup(
  client: SnClient,
  id: string,
  tables: readonly string[],
  withClass: (table: string) => boolean,
  options: CallOptions,
): Promise<BatchLookup> {
  const items = tables.map((table, index) => ({ id: `t${index}`, path: lookupPath(table, id, withClass(table)) }));
  const { answers } = await client.batchGet(items, options);
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  const lookup: BatchLookup = { found: null, className: null, checked: [], refused: [], failed: [] };
  let unreadable = false;
  tables.forEach((table, index) => {
    const answer = byId.get(`t${index}`);
    const result = (answer?.body as { result?: unknown } | null | undefined)?.result;
    if (!answer) lookup.failed.push(table);
    else if (answer.status >= 400 && answer.status < 500) lookup.refused.push(table);
    else if (answer.status !== 200) lookup.failed.push(table);
    else if (!Array.isArray(result)) {
      unreadable = true;
      lookup.failed.push(table);
    } else {
      lookup.checked.push(table);
      const row = result[0] as Record<string, unknown> | undefined;
      if (!row || lookup.found) return;
      lookup.found = table;
      const name = row.sys_class_name;
      if (typeof name === 'string' && isTableName(name)) lookup.className = name;
    }
  });
  // Not understanding the answers must not look like "not found".
  if (unreadable && lookup.checked.length === 0) throw new RequestError(200, 'The batch answer could not be read.');
  return lookup;
}
