import { API_PATH, readApiAnswer } from '@/core/servicenow/code-search';
import type { SnClient } from '@/core/servicenow/client';
import { RequestError, SessionExpired, isAbort, refusesTable } from '@/core/servicenow/errors';
import { GRAPHQL_FORMS, graphQlCounts, lookupPath } from '@/core/servicenow/lookup';
import { MENU_FIELDS, toMenuPages } from '@/core/servicenow/menu';
import { findByNumber } from '@/core/servicenow/records';
import { minutesOf, readTimeoutProperty } from '@/core/servicenow/timeout';
import { parseSysId, unusedSysId } from '@/core/servicenow/sysid';
import type { SearchStats, SysIdSearch } from '@/core/servicenow/sysid-search';
import { newStats } from '@/core/servicenow/sysid-search';
import type { TableList } from '@/core/servicenow/tables';
import { baseTables, listAll } from '@/core/servicenow/tables';
import type { TokenResult } from '@/core/servicenow/token';
import { PAGES, equalsQuery } from '@/core/servicenow/urls';
import { isRecordXml, xmlAddresses } from '@/core/servicenow/xml';
import type { Shortcut } from '@/core/settings';
import type { CheckLine } from '@/core/storage';
import type { StepName } from './steps';
import { STEPS } from './steps';
import { cleanMessage, count, explain, seconds } from './text';

export interface CheckDeps {
  client: SnClient;
  readToken: () => Promise<TokenResult>;
  refreshTables: () => Promise<TableList>;
  search: SysIdSearch;
  /** The table shortcuts in the settings. */
  shortcuts: () => Promise<Shortcut[]>;
  /** Keeps which shortcut tables can be read, so the palette hides the others. */
  rememberTables: (found: { readable: string[]; unreadable: string[] }) => Promise<void>;
  now?: () => number;
  /** The most time the full search may take. */
  searchLimitMs?: number;
}

type Result = Pick<CheckLine, 'status' | 'detail'>;

const pass = (detail: string): Result => ({ status: 'pass', detail });
const fail = (detail: string): Result => ({ status: 'fail', detail });
const TIMEOUT = 30_000;
/** A textarea named "script" inside a form, read from the page's text. */
const SCRIPT_BOX = /<form\b[^>]*>(?:(?!<\/form>)[\s\S])*?<textarea\b[^>]*\bname\s*=\s*["']?script["'\s/>]/i;
/** A page's own token, as the page sets it in a script or a form field (PLAN.md section 5.4). */
const TOKEN_IN_PAGE = /\bg_ck\s*=|name=["']?sysparm_ck\b/;

/** The read-only checks. They run inside the instance's tab. */
export function createChecks(deps: CheckDeps): (name: string) => Promise<CheckLine[]> {
  const { client, now = () => performance.now(), searchLimitMs = 120_000 } = deps;

  /** Any record the user can read, to prove that a lookup can find something. Its id is never reported. */
  async function knownRecord(): Promise<{ table: string; id: string } | null> {
    for (const table of ['sys_db_object', 'sys_user', 'sys_choice']) {
      try {
        const [row] = await client.list(table, { fields: ['sys_id'], limit: 1, timeout: TIMEOUT });
        const id = parseSysId(row?.sys_id ?? '');
        if (id) return { table, id };
      } catch (error) {
        if (error instanceof SessionExpired) throw error;
      }
    }
    return null;
  }

  const NO_RECORD = 'Not tested: no readable record was found to look up.';
  const tablesText = (n: number) => `${count(n)} ${n === 1 ? 'table' : 'tables'}`;

  /** Shows whether the instance answers two requests from one session at the same time. */
  async function parallelNote(): Promise<string> {
    const probe = async () => {
      const began = now();
      await client.list('sys_user', { query: equalsQuery('sys_id', unusedSysId()), fields: ['sys_id'], limit: 1, timeout: TIMEOUT });
      return now() - began;
    };
    try {
      const alone = await probe();
      const together = Math.max(...(await Promise.all([probe(), probe()])));
      const order = together > alone * 1.6 ? 'one after the other' : 'at the same time';
      return `One request took ${seconds(alone)}, two at once ${seconds(together)}: the instance answers them ${order}.`;
    } catch (error) {
      if (error instanceof SessionExpired) throw error;
      return 'Two requests at once: not measured.';
    }
  }

  const checks: Record<Exclude<StepName, 'shortcuts'>, () => Promise<Result>> = {
    async session() {
      const { token, source } = await deps.readToken();
      if (!token) return fail('No session token was found on the page. Log in, reload the tab and run the check again.');
      await client.list('sys_user', { fields: ['sys_id'], limit: 1, timeout: TIMEOUT }).catch((error: unknown) => {
        // Being refused one table still proves that the session is accepted.
        if (!(error instanceof Error) || error.name !== 'NoAccess') throw error;
      });
      return pass(`Token found in the ${source}, and the instance accepted it.`);
    },

    async tables() {
      const start = now();
      const list = await deps.refreshTables();
      if (list.source === 'bundled') {
        return fail(`${explain(list.problem)} The sys_id search will check common tables only.`);
      }
      const bases = baseTables(list.tables).length;
      return pass(`${count(list.tables.length)} tables, ${count(bases)} base tables, read in ${seconds(now() - start)}.`);
    },

    async menu() {
      const rows = await listAll(client, 'sys_app_module', {
        query: equalsQuery('active', 'true'),
        orderBy: 'sys_id',
        fields: MENU_FIELDS,
        timeout: TIMEOUT,
      });
      if (rows.length === 0) return fail('The table answered but returned no rows. Your role may not see its records.');
      const types = new Map<string, number>();
      for (const row of rows) {
        const type = /^\w{1,40}$/.test(row.link_type ?? '') ? (row.link_type as string) : '(other)';
        types.set(type, (types.get(type) ?? 0) + 1);
      }
      const list = [...types].sort((a, b) => b[1] - a[1]).map(([type, total]) => `${type} ${total}`);
      // Shows which field holds a list's filter (PLAN.md section 14).
      const lists = rows.filter((row) => row.link_type === 'LIST');
      const filled = (field: string) => lists.filter((row) => (row[field] ?? '').trim() !== '').length;
      return pass(
        `${count(rows.length)} active menu items. Link types: ${list.join(', ')}. ` +
          `List items: ${count(lists.length)}, ${count(filled('filter'))} with a filter and ${count(filled('query'))} with arguments. ` +
          `Pages the palette can open: ${count(toMenuPages(rows).length)}.`,
      );
    },

    async recordNumber() {
      const [row] = await client.list('task', { query: 'numberISNOTEMPTY', fields: ['sys_id', 'number'], limit: 1, timeout: TIMEOUT });
      const number = row?.number ?? '';
      if (!number) return fail('No task with a number was returned. Your role may not see tasks.');
      const start = now();
      // Looked up the way the palette does it. The number itself is never reported.
      const found = await findByNumber(client, number, [], { timeout: TIMEOUT });
      if (!found || found.sysId !== row?.sys_id) return fail('A task was not found again by its number.');
      return pass(`A task was found by its number in ${seconds(now() - start)}, and opens in the form of its own class, ${found.table}.`);
    },

    async graphql() {
      const known = await knownRecord();
      if (!known) return fail(NO_RECORD);
      const { table, id } = known;
      const notes: string[] = [];
      let works = false;
      for (const form of GRAPHQL_FORMS) {
        try {
          const targets = [
            { table, id },
            { table, id: unusedSysId() },
          ];
          const { counts, errors } = await graphQlCounts(client, targets, form, { timeout: TIMEOUT });
          const [found, unused] = counts;
          const message = cleanMessage(errors[0]?.message ?? '');
          if (found === 1 && unused === 0) {
            works = true;
            notes.push(`"${form}" argument works`);
          } else if (found === null || unused === null) {
            notes.push(`"${form}" argument gave no valid result${message ? ` (${message})` : ''}`);
          } else {
            notes.push(`"${form}" argument gave wrong counts (${found} for a real id, ${unused} for an unused id)`);
          }
        } catch (error) {
          if (error instanceof SessionExpired) throw error;
          notes.push(`"${form}" argument failed: ${explain(error)}`);
        }
      }
      const detail = `${notes.join('; ')}. Tested on ${table}.`;
      return works ? pass(detail) : fail(detail);
    },

    async batch() {
      const known = await knownRecord();
      if (!known) return fail(NO_RECORD);
      const { answers, bodyFormat } = await client.batchGet(
        [known.id, unusedSysId()].map((id, index) => ({ id: `t${index}`, path: lookupPath(known.table, id) })),
        { timeout: TIMEOUT },
      );
      const sizes = ['t0', 't1'].map((id) => {
        const answer = answers.find((item) => item.id === id);
        const result = (answer?.body as { result?: unknown } | null | undefined)?.result;
        return Array.isArray(result) ? result.length : null;
      });
      return sizes[0] === 1 && sizes[1] === 0
        ? pass(`Found a real id and not an unused one. Bodies are ${bodyFormat}.`)
        : fail(
            `The answer had an unexpected shape (bodies: ${bodyFormat}, statuses: ${answers.map((item) => item.status).join(', ') || 'none'}).`,
          );
    },

    async search() {
      const timed = async (sysId: string, stats?: SearchStats) => {
        const stop = new AbortController();
        const timer = setTimeout(() => stop.abort(), searchLimitMs);
        const began = now();
        try {
          const record = await deps.search(sysId, { signal: stop.signal, ...(stats ? { stats } : {}) });
          return { record, ms: now() - began, stopped: false };
        } catch (error) {
          if (!isAbort(error)) throw error;
          return { record: null, ms: now() - began, stopped: true };
        } finally {
          clearTimeout(timer);
        }
      };

      let ok = true;
      const notes: string[] = [];
      const known = await knownRecord();
      if (known) {
        const existing = await timed(known.id);
        ok &&= existing.record !== null;
        notes.push(existing.record ? `A record that exists opened in ${seconds(existing.ms)}.` : 'A record that exists was not found.');
      }

      const stats = newStats();
      const unused = await timed(unusedSysId(), stats);
      ok &&= !unused.stopped && !unused.record;
      if (unused.stopped) notes.push(`An id that does not exist: stopped after ${seconds(searchLimitMs)}, before every table was checked.`);
      else if (unused.record) notes.push(`An id that does not exist was "found" in ${unused.record.table}.`);
      else {
        const first = stats.firstLookMs ?? 0;
        notes.push(`An id that does not exist: every table checked in ${seconds(unused.ms)} (first look ${seconds(first)}).`);
      }

      const { form, batch, skipped } = stats;
      const graphql = form === 'none' ? 'GraphQL cannot be used' : form ? `GraphQL with "${form}"` : 'GraphQL not learned yet';
      const batchApi = batch === true ? 'batch API works' : batch === false ? 'batch API cannot be used' : 'batch API not tried';
      const names = [...skipped];
      notes.push(
        `Lookups: ${graphql}; ${batchApi}.`,
        `Base tables: ${stats.baseTables === null ? (stats.tableListRead === false ? 'list not readable, so common tables only' : 'not needed') : count(stats.baseTables)}.`,
        `Tables checked: ${count(stats.checked.size)}.`,
        stats.groups === 0
          ? 'Requests for groups of tables: none.'
          : `Requests for groups of tables: ${count(stats.groups)}, the largest for ${tablesText(stats.largestGroup)}, ${count(stats.failedGroups)} failed.`,
        `Tables skipped: ${count(names.length)}${names.length > 0 ? ` (${names.slice(0, 15).join(', ')}${names.length > 15 ? ', …' : ''})` : ''}.`,
      );
      notes.push(await parallelNote());
      return { status: ok ? 'pass' : 'fail', detail: notes.join(' ') };
    },

    async xml() {
      const known = await knownRecord();
      if (!known) return fail(NO_RECORD);
      const notes: string[] = [];
      for (const { shape, path } of xmlAddresses(known.table, known.id)) {
        try {
          const page = await client.getText(path, { timeout: TIMEOUT });
          if (isRecordXml(page, known.id)) return pass(`"${shape}" returned the record. Tested on ${known.table}.`);
          notes.push(`"${shape}" did not return the record as XML`);
        } catch (error) {
          if (error instanceof SessionExpired) throw error;
          notes.push(`"${shape}": ${explain(error)}`);
        }
      }
      return fail(`${notes.join('; ')}. Tested on ${known.table}.`);
    },

    async codeSearch() {
      const start = now();
      const answer = await client.getJson(`${API_PATH}?term=GlideRecord&limit=1&search_all_scopes=true`, { timeout: TIMEOUT });
      const took = seconds(now() - start);
      // The shape SuperNow reads is not confirmed (PLAN.md section 14), so this says whether it fits.
      return readApiAnswer(answer)
        ? pass(`Answered in ${took}, in the shape SuperNow reads.`)
        : fail(`Answered in ${took}, but not in the shape SuperNow reads, so code search searches the script tables instead.`);
    },

    // Read as text only: the page is never sent, so no script runs (PLAN.md section 14).
    async scriptsPage() {
      const { text } = await client.getText(PAGES.backgroundScripts, { timeout: TIMEOUT });
      return SCRIPT_BOX.test(text)
        ? pass('The page has a box named "script" in its form, so the script editor can appear.')
        : fail(
            'No box named "script" was found in a form on the page, so the script editor will not appear. Your role may not open this page.',
          );
    },

    async diffPage() {
      let answer: { status: number; text: string };
      try {
        answer = { status: 200, text: (await client.getText(PAGES.diffEditor, { timeout: TIMEOUT })).text };
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 404) throw error;
        answer = { status: 404, text: typeof error.body === 'string' ? error.body : '' };
      }
      const notFound = answer.status === 404 || /not found/i.test(answer.text);
      if (!notFound)
        return fail(
          `A page answered at this address (HTTP ${answer.status}), so it may be a real ServiceNow page. The diff editor covers it.`,
        );
      // Only whether a token is there; its value is never read or reported.
      const said = `The address gives a "not found" page (HTTP ${answer.status}), so the diff editor draws there.`;
      return TOKEN_IN_PAGE.test(answer.text)
        ? pass(`${said} The page carries the session token, so records can be loaded by sys_id.`)
        : fail(`${said} The page does not carry the session token, so records cannot be loaded by sys_id there. Pasting still works.`);
    },

    async timeout() {
      const property = await readTimeoutProperty(client, { timeout: TIMEOUT });
      if (!property)
        return fail('The table answered, but this property was not returned. It may not exist here, or your role cannot see it.');
      const minutes = minutesOf(property.value);
      return minutes === null
        ? fail('The property was read, but its value is not a number of minutes.')
        : pass(`Current value: ${minutes} minutes.`);
    },
  };

  async function guarded(label: string, run: () => Promise<Result>): Promise<CheckLine> {
    try {
      return { label, ...(await run()) };
    } catch (error) {
      return { label, ...fail(explain(error)) };
    }
  }

  return async (name) => {
    const step = STEPS.find((item) => item.name === name);
    if (!step) throw new Error('Unknown check');
    if (step.name !== 'shortcuts') return [await guarded(step.label, checks[step.name])];
    const found = { readable: [] as string[], unreadable: [] as string[] };
    const hidden = ' The palette hides this shortcut on this instance.';
    const lines = await Promise.all(
      (await deps.shortcuts()).map(({ key, table }) =>
        guarded(`Shortcut "${key}": ${table}`, async () => {
          try {
            const rows = await client.list(table, { fields: ['sys_id'], limit: 1, timeout: TIMEOUT });
            if (rows.length > 0) {
              found.readable.push(table);
              return pass('Read one row.');
            }
            found.unreadable.push(table);
            return fail(`The table answered but returned no row. It is empty, or your role cannot see its records.${hidden}`);
          } catch (error) {
            if (!refusesTable(error)) throw error;
            found.unreadable.push(table);
            return fail(explain(error) + hidden);
          }
        }),
      ),
    );
    await deps.rememberTables(found);
    return lines;
  };
}
