import type { SnClient } from './client';
import { NoAccess, RequestError, SearchIncomplete, TimeoutError, abortError, isAbort, isLocalFailure } from './errors';
import type { GraphQlForm } from './lookup';
import { GRAPHQL_FORMS, batchLookup, graphQlCounts } from './lookup';
import { isTableName, parseSysId, unusedSysId } from './sysid';
import type { TableInfo, TableSource } from './tables';
import { baseTables, hasChildren, listAll } from './tables';
import { recordPath } from './urls';

/** Parent of every configuration record. */
const METADATA = 'sys_metadata';
/** Tables that have child tables on every instance. */
const PARENTS: readonly string[] = [METADATA, 'task', 'cmdb_ci'];

export const COMMON_TABLES: readonly string[] = [
  'task',
  'cmdb_ci',
  'sys_user',
  'sys_user_group',
  'kb_knowledge',
  'sysapproval_approver',
  'sys_attachment',
  'sys_audit',
  'sys_history_line',
  'sys_journal_field',
  'sys_email',
  'syslog',
  'ecc_queue',
  'sys_choice',
  'cmn_schedule',
  'cmn_location',
  'core_company',
  'cmdb_rel_ci',
];

/** Custom base tables. A pasted sys_id is most often in one of these after the common tables. */
const CUSTOM_BASES = 'super_classISEMPTY^nameSTARTSWITHu_^ORnameSTARTSWITHx_';
/** Tables that extend a custom table, to know which custom tables have child tables. */
const CUSTOM_CHILDREN = 'super_class.nameSTARTSWITHu_^ORsuper_class.nameSTARTSWITHx_';
const BASES = 'super_classISEMPTY';
const isCustom = (name: string) => /^[ux]_/.test(name);

/** What earlier searches learned about one instance, so later ones skip it. Kept for 24 hours. */
export interface SearchMemory {
  /** The GraphQL form that works, 'none' when GraphQL cannot be used, or null when not known yet. */
  form: GraphQlForm | 'none' | null;
  batch: boolean | null;
  /** How many tables to ask for in one GraphQL request. */
  groupSize: number;
  /** Tables that were refused, or far too slow. They are left out. */
  refused: string[];
  /** Tables that GraphQL cannot look in. The batch API or the Table API looks in them instead. */
  noGraphQl: string[];
}

const START_GROUP = 50;
const MAX_GROUP = 400;
/** A group that answers faster than this is doubled next time; a slower one than SLOW_MS is halved. */
const FAST_MS = 1500;
const SLOW_MS = 4000;
const BATCH_GROUP = 50;
const LANES = 2;

export const newMemory = (): SearchMemory => ({
  form: null,
  batch: null,
  groupSize: START_GROUP,
  refused: [],
  noGraphQl: [],
});

/** Filled in while a search runs, so it can be read even when the search is stopped. */
export interface SearchStats {
  form: SearchMemory['form'];
  batch: boolean | null;
  /** Tables that gave a usable answer. */
  checked: Set<string>;
  /** Tables that the search could not look in. */
  skipped: Set<string>;
  baseTables: number | null;
  tableListRead: boolean | null;
  /** GraphQL and batch requests, each about a group of tables: how many, how many failed, and the most tables in one. */
  groups: number;
  failedGroups: number;
  largestGroup: number;
  /** Milliseconds for the first look, and for every other table. */
  firstLookMs: number | null;
  fullMs: number | null;
}

export function newStats(): SearchStats {
  return {
    form: null,
    batch: null,
    checked: new Set(),
    skipped: new Set(),
    baseTables: null,
    tableListRead: null,
    groups: 0,
    failedGroups: 0,
    largestGroup: 0,
    firstLookMs: null,
    fullMs: null,
  };
}

export interface FoundRecord {
  table: string;
  path: string;
}

export interface SearchDeps {
  client: SnClient;
  tables: TableSource;
  recentTables: () => Promise<string[]>;
  rememberTable: (table: string) => Promise<void>;
  loadMemory: () => Promise<SearchMemory | null>;
  saveMemory: (memory: SearchMemory) => Promise<void>;
  /** Milliseconds for a request about several tables. One table gets twice as long. */
  groupTimeout?: number;
  now?: () => number;
}

export interface SearchOptions {
  signal: AbortSignal;
  /** The table is already known, so there is nothing to look up. */
  knownTable?: string;
  /** Called when the search moves on to every other table. */
  onFullSearch?: () => void;
  stats?: SearchStats;
}

export type SysIdSearch = (sysId: string, options: SearchOptions) => Promise<FoundRecord | null>;

/** `matched` is the table that was asked; `table` is the record's real one: the same, or a child of it. */
interface Match {
  matched: string;
  table: string;
}

type Job<T> = (signal: AbortSignal) => Promise<T | null>;

interface GraphQlAnswer {
  found: string | null;
  failed: string[];
  /** Failed tables that an error named. */
  blamed: string[];
  timedOut: boolean;
}

/**
 * Finds the record with a sys_id (PLAN.md section 7). Speed comes from few
 * round trips: the first look asks every likely table at once, nothing waits
 * for the table list unless it must, and each instance's quirks are remembered.
 */
export function createSysIdSearch(deps: SearchDeps): SysIdSearch {
  const { client, tables: source, groupTimeout = 6000, now = () => performance.now() } = deps;
  // Shared by every search on this page, so an older search cannot save over what a later one learned.
  let shared: SearchMemory | null = null;
  let lastSaved = '';
  let detecting: Promise<GraphQlForm | null> | null = null;

  const save = (memory: SearchMemory) => {
    const json = JSON.stringify(memory);
    if (json === lastSaved) return;
    lastSaved = json;
    deps.saveMemory(memory).catch(() => undefined);
  };

  return async (rawId, { signal, knownTable, onFullSearch, stats = newStats() }) => {
    const parsed = parseSysId(rawId);
    if (!parsed) throw new Error('Invalid sys_id');
    const id: string = parsed;
    if (knownTable !== undefined) return { table: knownTable, path: recordPath(knownTable, id) };

    source.prepare();
    const [recent, stored, saved] = await Promise.all([deps.recentTables(), deps.loadMemory(), source.known()]);
    // Nothing stored means that it was never saved, or is more than 24 hours old: start again.
    if (!stored || !shared) {
      shared = stored ?? newMemory();
      lastSaved = JSON.stringify(shared);
    }
    const memory: SearchMemory = shared;
    const known: readonly TableInfo[] | null = saved?.tables ?? null;
    /** Custom tables that have child tables, when the table list is not known. */
    let customParents: ReadonlySet<string> | null = null;
    let announced = false;
    const start = now();

    try {
      let match = await firstLook();
      stats.firstLookMs = now() - start;
      if (!match) {
        match = await fullSearch();
        stats.fullMs = now() - start - stats.firstLookMs;
      }
      if (signal.aborted) throw abortError();
      if (match) {
        if (match.matched !== METADATA && !COMMON_TABLES.includes(match.matched)) await deps.rememberTable(match.matched);
        return { table: match.table, path: recordPath(match.table, id) };
      }
      // Not one table answered, so "no record found" would be untrue.
      if (stats.checked.size === 0) throw new SearchIncomplete();
      return null;
    } finally {
      for (const name of stats.checked) stats.skipped.delete(name);
      stats.form = memory.form;
      stats.batch = memory.batch;
      save(memory);
    }

    /** sys_metadata, the common tables and the tables where a sys_id was found before, in one round trip. */
    async function firstLook(): Promise<Match | null> {
      const refused = new Set(memory.refused);
      const wanted = [...new Set([METADATA, ...COMMON_TABLES, ...recent.filter(isTableName)])];
      skip(wanted.filter((name) => refused.has(name)));
      const all = wanted.filter((name) => !refused.has(name));
      const isParent = (name: string) => PARENTS.includes(name) || (known !== null && hasChildren(known, name));
      const form = memory.form === 'none' ? null : memory.form;
      const noGraphQl = new Set(memory.noGraphQl);
      // The batch API also gives a parent table's record its real table, in the same answer.
      const viaBatch = form ? all.filter((name) => isParent(name) || noGraphQl.has(name)) : all;

      let batchCall: ReturnType<typeof tryBatch> | null = null;
      const batch = (next: AbortSignal) => (batchCall ??= tryBatch(viaBatch, isParent, next));

      const batchJob: Job<Match> = async (next) => (await batch(next))?.match ?? null;
      const graphQlJob: Job<Match> = async (next) => {
        let found: string | null;
        if (!form) {
          // The batch asks every table. GraphQL is needed only when the batch API cannot be used.
          if (await batch(next)) return null;
          const learned = await detectForm();
          found = learned ? await graphQlGroup(all, learned, next) : await eachTable(all, next);
        } else {
          found = await graphQlGroup(
            all.filter((name) => !noGraphQl.has(name)),
            form,
            next,
          );
          if (found && isParent(found)) {
            const answer = await batch(next);
            if (answer?.match) return answer.match;
          }
          // Without the batch API, the tables GraphQL cannot look in are asked one by one.
          if (!found && !(await batch(next)))
            found = await eachTable(
              all.filter((name) => noGraphQl.has(name)),
              next,
            );
        }
        return found ? { matched: found, table: await realTable(found, next) } : null;
      };
      // The first job gets the first free connection.
      const match = firstFound(form ? [graphQlJob, batchJob] : [batchJob, graphQlJob], signal);
      // Learned at the same time, for the full search, but after the lookup has its connection.
      if (memory.form === null) detectForm().catch(() => undefined);
      return match;
    }

    /** Every other base table. A base table includes its child tables' records. */
    async function fullSearch(): Promise<Match | null> {
      let found: string | null;
      if (known) {
        stats.tableListRead = true;
        stats.baseTables = baseTables(known).length;
        found = await sweep(baseTables(known));
      } else {
        // Custom tables first, from two small reads, so they do not wait for any list.
        found = await sweep(await customTables());
      }
      if (!found && !saved?.fresh) {
        // There was no list, or it was more than 24 hours old. The names of the base tables are
        // enough, and much quicker to read than the whole list, which downloads later.
        const names = await baseNames();
        // An old list that was read still counts.
        stats.tableListRead = names !== null || stats.tableListRead === true;
        if (names) {
          stats.baseTables = names.length;
          found = await sweep(names);
        }
      }
      return found ? { matched: found, table: await realTable(found, signal) } : null;
    }

    /** Custom base tables, and which custom tables have child tables: two small reads at once. */
    async function customTables(): Promise<string[]> {
      const [bases, parents] = await Promise.all([
        readNames(CUSTOM_BASES, 'name', 1000),
        readNames(CUSTOM_CHILDREN, 'super_class.name', 1000),
      ]);
      if (parents) customParents = new Set(parents);
      return bases ?? [];
    }

    /** Every base table, or null when sys_db_object cannot be read. Only an empty page ends it. */
    async function baseNames(): Promise<string[] | null> {
      try {
        const rows = await listAll(client, 'sys_db_object', {
          query: BASES,
          orderBy: 'name',
          fields: ['name'],
          signal,
          timeout: groupTimeout * 2,
        });
        const names = rows.map((row) => row.name ?? '').filter(isTableName);
        return names.length > 0 ? names : null;
      } catch (error) {
        if (!isLocalFailure(error)) throw error;
        return null;
      }
    }

    async function readNames(query: string, field: string, limit: number): Promise<string[] | null> {
      try {
        const rows = await client.list('sys_db_object', { query, fields: [field], limit, signal, timeout: groupTimeout });
        return rows.map((row) => row[field] ?? '').filter(isTableName);
      } catch (error) {
        if (!isLocalFailure(error)) throw error;
        return null;
      }
    }

    async function sweep(bases: readonly string[]): Promise<string | null> {
      const refused = new Set(memory.refused);
      const todo = bases.filter((name) => isTableName(name) && !stats.checked.has(name) && !stats.skipped.has(name));
      skip(todo.filter((name) => refused.has(name)));
      const names = todo.filter((name) => !refused.has(name));
      if (names.length === 0) return null;
      if (!announced) {
        announced = true;
        onFullSearch?.();
      }
      const custom = names.filter(isCustom);
      const others = names.filter((name) => !isCustom(name));
      const form = await detectForm();
      if (!form) return withoutGraphQl([...custom, ...others], signal);
      const noGraphQl = new Set(memory.noGraphQl);
      const viaGraphQl = (list: string[]) => list.filter((name) => !noGraphQl.has(name));
      return firstFound(
        [
          // Custom tables first, shared evenly between the lanes, so they are all answered in one round.
          async (next) => (await sweepGraphQl(viaGraphQl(custom), form, next, true)) ?? sweepGraphQl(viaGraphQl(others), form, next),
          (next) =>
            withoutGraphQl(
              [...custom, ...others].filter((name) => noGraphQl.has(name)),
              next,
            ),
        ],
        signal,
      );
    }

    /**
     * Two lanes of GraphQL requests. Groups grow while answers are fast, and shrink when they fail
     * or are slow. With `even`, the tables are shared evenly between the lanes, in as few rounds as
     * groups of up to twice the usual size allow.
     */
    async function sweepGraphQl(tables: string[], form: GraphQlForm, next: AbortSignal, even = false): Promise<string | null> {
      const queue = [...tables];
      const leftover: string[] = [];
      const groups = LANES * Math.ceil(tables.length / (LANES * Math.min(memory.groupSize * 2, MAX_GROUP)));
      let largest = even && tables.length > 0 ? Math.ceil(tables.length / groups) : MAX_GROUP;

      const lane: Job<string> = async (laneSignal) => {
        while (queue.length > 0) {
          const group = queue.splice(0, even ? largest : Math.min(memory.groupSize, largest));
          const began = now();
          const result = await askGraphQl(group, form, laneSignal);
          if (result.found) return result.found;
          if (result.failed.length === 0) {
            const ms = now() - began;
            if (ms < FAST_MS && group.length >= memory.groupSize) memory.groupSize = Math.min(group.length * 2, largest);
            else if (ms > SLOW_MS) memory.groupSize = Math.max(START_GROUP, Math.floor(group.length / 2));
            continue;
          }
          stats.failedGroups += 1;
          if (result.blamed.length > 0) {
            // GraphQL named the tables it cannot look in. Ask again without them.
            blame(result.blamed);
            leftover.push(...result.blamed);
            queue.unshift(...result.failed.filter((name) => !result.blamed.includes(name)));
          } else if (group.length > START_GROUP) {
            // Perhaps too many at once.
            largest = Math.max(START_GROUP, Math.floor(group.length / 2));
            memory.groupSize = Math.min(memory.groupSize, largest);
            queue.unshift(...result.failed);
          } else {
            const found = await isolate(result.failed, form, laneSignal, result.timedOut);
            if (found) return found;
          }
        }
        return null;
      };
      const found = await firstFound(
        Array.from({ length: LANES }, () => lane),
        next,
      );
      return found ?? withoutGraphQl(leftover, next);
    }

    /** One GraphQL request. Tables that fail are looked at one by one. */
    async function graphQlGroup(tables: string[], form: GraphQlForm, next: AbortSignal): Promise<string | null> {
      if (tables.length === 0) return null;
      const result = await askGraphQl(tables, form, next);
      if (result.found || result.failed.length === 0) return result.found;
      blame(result.blamed);
      return isolate(result.failed, form, next, result.timedOut);
    }

    /** The batch API answers for each table. Without it, split the group until one table is left. */
    async function isolate(tables: string[], form: GraphQlForm, next: AbortSignal, timedOut: boolean): Promise<string | null> {
      if (!timedOut) {
        // A table that hangs would hang the batch too.
        const answer = await tryBatch(tables, () => false, next);
        if (answer) return answer.match?.matched ?? null;
      }
      if (tables.length === 1) {
        if (timedOut) refuse(tables);
        else {
          blame(tables);
          skip(tables);
        }
        return null;
      }
      const half = Math.ceil(tables.length / 2);
      return firstFound(
        [tables.slice(0, half), tables.slice(half)].map((part): Job<string> => async (partSignal) => {
          const result = await askGraphQl(part, form, partSignal);
          if (result.found || result.failed.length === 0) return result.found;
          return isolate(result.failed, form, partSignal, result.timedOut);
        }),
        next,
      );
    }

    async function askGraphQl(tables: string[], form: GraphQlForm, next: AbortSignal): Promise<GraphQlAnswer> {
      countGroup(tables);
      try {
        const targets = tables.map((table) => ({ table, id }));
        const options = { signal: next, timeout: tables.length > 1 ? groupTimeout : groupTimeout * 2 };
        const { counts, blamed } = await graphQlCounts(client, targets, form, options);
        tables.forEach((name, index) => {
          if (counts[index] !== null) stats.checked.add(name);
        });
        // Every lookup blamed at once means that the form stopped working. Learn it again next time.
        const formBroken = tables.length > 1 && blamed.length === tables.length;
        if (formBroken) memory.form = null;
        return {
          found: tables[counts.findIndex((count) => count !== null && count > 0)] ?? null,
          failed: tables.filter((_, index) => counts[index] === null),
          blamed: formBroken ? [] : tables.filter((_, index) => blamed.includes(index)),
          timedOut: false,
        };
      } catch (error) {
        if (!isLocalFailure(error)) throw error;
        return { found: null, failed: tables, blamed: [], timedOut: error instanceof TimeoutError };
      }
    }

    /** For tables GraphQL cannot look in: the batch API, or else one Table API request for each. */
    async function withoutGraphQl(tables: string[], next: AbortSignal): Promise<string | null> {
      const queue = [...tables];
      const lane: Job<string> = async (laneSignal) => {
        while (queue.length > 0) {
          const group = queue.splice(0, BATCH_GROUP);
          const answer = await tryBatch(group, () => false, laneSignal);
          const found = answer ? answer.match?.matched : await eachTable(group, laneSignal);
          if (found) return found;
        }
        return null;
      };
      return firstFound(
        Array.from({ length: LANES }, () => lane),
        next,
      );
    }

    /** Table API, one request for each table. The last resort. */
    function eachTable(tables: string[], next: AbortSignal): Promise<string | null> {
      return firstFound(
        tables.map((table): Job<string> => async (tableSignal) => {
          try {
            const row = await client.get(table, id, ['sys_id'], { signal: tableSignal, timeout: groupTimeout * 2 });
            stats.checked.add(table);
            return row ? table : null;
          } catch (error) {
            if (!isLocalFailure(error)) throw error;
            if (error instanceof NoAccess || error instanceof RequestError || error instanceof TimeoutError) refuse([table]);
            else skip([table]);
            return null;
          }
        }),
        next,
      );
    }

    /** Null when the batch API cannot answer, so another way is needed. */
    async function tryBatch(
      tables: string[],
      withClass: (table: string) => boolean,
      next: AbortSignal,
    ): Promise<{ match: Match | null } | null> {
      if (memory.batch === false) return null;
      if (tables.length === 0) return { match: null };
      countGroup(tables);
      try {
        const options = { signal: next, timeout: groupTimeout * 2 };
        const result = await batchLookup(client, id, tables, withClass, options);
        if (result.checked.length === 0 && result.refused.length === 0) return null;
        memory.batch = true;
        for (const name of result.checked) stats.checked.add(name);
        refuse(result.refused);
        skip(result.failed);
        const { found, className } = result;
        return { match: found ? { matched: found, table: className ?? found } : null };
      } catch (error) {
        if (!isLocalFailure(error)) throw error;
        // A slow or failed answer may work next time. A refused one will not.
        if (error instanceof RequestError || error instanceof NoAccess) memory.batch = false;
        return null;
      }
    }

    /** The matched table may only be the parent of the record's real table. */
    async function realTable(matched: string, next: AbortSignal): Promise<string> {
      const childless = known ? !hasChildren(known, matched) : customParents !== null && isCustom(matched) && !customParents.has(matched);
      if (childless && !PARENTS.includes(matched)) return matched;
      try {
        const row = await client.get(matched, id, ['sys_class_name'], { signal: next, timeout: groupTimeout });
        const real = row?.sys_class_name ?? '';
        return isTableName(real) ? real : matched;
      } catch (error) {
        // The table has no such field, or cannot be read. Its own form still shows the record.
        if (!isLocalFailure(error)) throw error;
        return matched;
      }
    }

    /** One check at a time, shared by every search on this page. */
    function detectForm(): Promise<GraphQlForm | null> {
      if (memory.form !== null) return Promise.resolve(memory.form === 'none' ? null : memory.form);
      detecting ??= learnForm().finally(() => {
        detecting = null;
        save(memory);
      });
      return detecting.catch((error: unknown) => {
        // The search that started the check was cancelled, but this one was not.
        if (isAbort(error) && !signal.aborted) return detectForm();
        throw error;
      });
    }

    /**
     * Learns which GraphQL form works. The same request asks for an id that does
     * not exist: a form that "finds" it is ignoring the argument and cannot be
     * trusted. If sys_metadata is closed to GraphQL, sys_user shows the answer.
     */
    async function learnForm(): Promise<GraphQlForm | null> {
      let certain = true;
      for (const table of [METADATA, 'sys_user']) {
        for (const form of GRAPHQL_FORMS) {
          try {
            const targets = [
              { table, id },
              { table, id: unusedSysId() },
            ];
            const { counts } = await graphQlCounts(client, targets, form, { signal, timeout: groupTimeout });
            if (typeof counts[0] === 'number' && counts[1] === 0) return (memory.form = form);
          } catch (error) {
            if (!isLocalFailure(error)) throw error;
            // The whole endpoint is missing or refused, so another form cannot help.
            if (error instanceof NoAccess || (error instanceof RequestError && error.status === 404)) {
              memory.form = 'none';
              return null;
            }
            if (!(error instanceof RequestError)) certain = false;
          }
        }
      }
      // After a slow or failed answer, try again next time.
      if (certain) memory.form = 'none';
      return null;
    }

    function countGroup(tables: readonly string[]): void {
      stats.groups += 1;
      stats.largestGroup = Math.max(stats.largestGroup, tables.length);
    }

    function skip(tables: readonly string[]): void {
      for (const name of tables) if (!stats.checked.has(name)) stats.skipped.add(name);
    }

    function refuse(tables: readonly string[]): void {
      if (tables.length === 0) return;
      skip(tables);
      memory.refused = [...new Set([...memory.refused, ...tables])];
    }

    function blame(tables: readonly string[]): void {
      if (tables.length > 0) memory.noGraphQl = [...new Set([...memory.noGraphQl, ...tables])];
    }
  };
}

/** Runs all jobs, returns the first result, and cancels the rest. */
async function firstFound<T>(jobs: Array<Job<T>>, parent: AbortSignal): Promise<T | null> {
  const stop = new AbortController();
  const signal = AbortSignal.any([parent, stop.signal]);
  try {
    return await new Promise<T | null>((resolve, reject) => {
      let left = jobs.length;
      if (left === 0) resolve(null);
      for (const job of jobs) {
        job(signal).then((found) => {
          left -= 1;
          if (found) resolve(found);
          else if (left === 0) resolve(null);
        }, reject);
      }
    });
  } finally {
    stop.abort();
  }
}
