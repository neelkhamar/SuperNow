import { z } from 'zod';
import type { CallOptions, SnClient } from './client';
import { NoAccess, RequestError, SessionExpired } from './errors';
import { isTableName, parseSysId } from './sysid';

/** The script tables searched when ServiceNow's code search cannot be used (PLAN.md section 8.6). */
export const CODE_TABLES = [
  { table: 'sys_script_include', label: 'Script Include' },
  { table: 'sys_script', label: 'Business Rule' },
  { table: 'sys_script_client', label: 'Client Script' },
  { table: 'sys_ui_action', label: 'UI Action' },
  { table: 'sys_script_fix', label: 'Fix Script' },
] as const;

export interface CodeLine {
  line: number;
  text: string;
}

/** One record with matches, in one or more of its fields. */
export interface CodeHit {
  table: string;
  tableLabel: string;
  sysId: string;
  name: string;
  fields: Array<{ field: string; label: string; lines: CodeLine[] }>;
}

export interface CodeResults {
  /** ServiceNow's code search answered, or the script tables were searched instead. */
  source: 'api' | 'tables';
  hits: CodeHit[];
  /** More records matched than are shown. */
  more: boolean;
  /** Script tables that could not be read, when they were searched. */
  skipped: string[];
}

/** Records asked of each table in the fallback, and of the code search API. */
export const CODE_LIMIT = 50;
const MAX_LINES = 20;
const MAX_LINE_LENGTH = 300;

export const API_PATH = '/api/sn_codesearch/code_search/search';

/**
 * The code search API's answer, as SuperNow reads it. This shape is not
 * confirmed (PLAN.md section 14); when an answer does not fit it, the script
 * tables are searched instead, and Run check says so.
 */
const apiAnswer = z.object({
  result: z.array(
    z.object({
      recordType: z.string(),
      tableLabel: z.string().optional(),
      hits: z.array(
        z.object({
          className: z.string().optional(),
          name: z.string(),
          sysId: z.string(),
          matches: z.array(
            z.object({
              field: z.string(),
              fieldLabel: z.string().optional(),
              lineMatches: z.array(z.object({ line: z.number(), context: z.string() })),
            }),
          ),
        }),
      ),
    }),
  ),
});

/** Text that cannot add conditions to an encoded query (PLAN.md section 5.5). */
export const cleanTerm = (term: string): string => term.replaceAll('^', '').trim();

const shorten = (text: string) => (text.length > MAX_LINE_LENGTH ? `${text.slice(0, MAX_LINE_LENGTH)}…` : text);

/** The API's hits, or null when the answer has another shape. */
export function readApiAnswer(json: unknown): CodeHit[] | null {
  const parsed = apiAnswer.safeParse(json);
  if (!parsed.success) return null;
  return parsed.data.result.flatMap((group) =>
    group.hits
      .flatMap((hit) => {
        const table = hit.className ?? group.recordType;
        const sysId = parseSysId(hit.sysId);
        // The page builds the record's address from these, so both must be valid.
        return sysId && isTableName(table) ? [{ table, sysId, hit, group }] : [];
      })
      .map(({ table, sysId, hit, group }) => ({
        table,
        tableLabel: group.tableLabel ?? group.recordType,
        sysId,
        name: hit.name,
        fields: hit.matches.map((match) => ({
          field: match.field,
          label: match.fieldLabel ?? match.field,
          lines: match.lineMatches.slice(0, MAX_LINES).map((line) => ({ line: line.line, text: shorten(line.context.trim()) })),
        })),
      })),
  );
}

/** The lines of the script that hold the text, without regard to case. */
export function matchingLines(script: string, text: string): CodeLine[] {
  const wanted = text.toLowerCase();
  const lines: CodeLine[] = [];
  script.split(/\r?\n/).forEach((line, index) => {
    if (lines.length < MAX_LINES && line.toLowerCase().includes(wanted)) lines.push({ line: index + 1, text: shorten(line.trim()) });
  });
  return lines;
}

/** Errors after which the script tables are searched instead: the API is missing or refused. */
const isUnavailable = (error: unknown) => error instanceof RequestError || error instanceof NoAccess;

/**
 * Searches the instance's code: ServiceNow's code search, else the `script`
 * field of the five tables (PLAN.md section 8.6). An expired session or a lost
 * connection stops the search.
 */
export async function searchCode(client: SnClient, term: string, options: CallOptions = {}): Promise<CodeResults> {
  const text = cleanTerm(term);
  if (!text) return { source: 'tables', hits: [], more: false, skipped: [] };
  try {
    const params = new URLSearchParams({ term: text, limit: String(CODE_LIMIT), search_all_scopes: 'true' });
    const hits = readApiAnswer(await client.getJson(`${API_PATH}?${params.toString()}`, options));
    if (hits) return { source: 'api', hits, more: false, skipped: [] };
  } catch (error) {
    if (!isUnavailable(error)) throw error;
  }

  const found = await Promise.all(
    CODE_TABLES.map(async ({ table, label }) => {
      try {
        const rows = await client.list(table, {
          ...options,
          query: `scriptLIKE${text}`,
          fields: ['sys_id', 'name', 'script'],
          limit: CODE_LIMIT + 1,
        });
        return { table, label, rows, failed: false };
      } catch (error) {
        if (error instanceof SessionExpired || !isUnavailable(error)) throw error;
        return { table, label, rows: [], failed: true };
      }
    }),
  );
  return {
    source: 'tables',
    more: found.some(({ rows }) => rows.length > CODE_LIMIT),
    skipped: found.filter(({ failed }) => failed).map(({ label }) => label),
    hits: found.flatMap(({ table, label, rows }) =>
      rows.slice(0, CODE_LIMIT).flatMap((row) => {
        const sysId = parseSysId(row.sys_id ?? '');
        if (!sysId) return [];
        return [
          {
            table,
            tableLabel: label,
            sysId,
            name: row.name || sysId,
            fields: [{ field: 'script', label: 'Script', lines: matchingLines(row.script ?? '', text) }],
          },
        ];
      }),
    ),
  };
}
