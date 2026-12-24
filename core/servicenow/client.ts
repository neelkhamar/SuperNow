import { InstanceError, NetworkError, NoAccess, NotSaved, RequestError, SessionExpired, TimeoutError, abortError, isAbort } from './errors';
import { createLimiter } from './limiter';
import { isTableName, parseSysId } from './sysid';
import { ONE_DAY, SESSION_TIMEOUT, minutesOf } from './timeout';
import { equalsQuery, isSafePath } from './urls';

export type Row = Record<string, string>;

export interface CallOptions {
  signal?: AbortSignal;
  /** Milliseconds. Throws TimeoutError when it is passed. */
  timeout?: number;
  /** Lets every other waiting request go first. */
  background?: boolean;
}

export interface ListOptions extends CallOptions {
  query?: string;
  fields: string[];
  limit: number;
  offset?: number;
}

export interface GraphQlError {
  message?: string;
  path?: Array<string | number>;
  locations?: Array<{ line?: number }>;
}

export interface GraphQlResult<T> {
  data?: T | null;
  errors?: GraphQlError[];
}

export interface BatchItem {
  id: string;
  /** A path on the same instance. Batch items are always GET requests. */
  path: string;
}

export interface BatchAnswer {
  id: string;
  status: number;
  body: unknown;
}

export interface BatchResult {
  answers: BatchAnswer[];
  bodyFormat: 'base64' | 'plain' | 'none';
}

export interface PageText {
  contentType: string;
  text: string;
}

/**
 * Read-only access to one instance, except setSessionTimeout. No other create,
 * update or delete may be added (PLAN.md section 5.5).
 */
export interface SnClient {
  /** Reads the session token ahead of time, so the first request does not wait for it. */
  prepare(): void;
  list(table: string, options: ListOptions): Promise<Row[]>;
  get(table: string, sysId: string, fields: string[], options?: CallOptions): Promise<Row | null>;
  /** Returns errors as well as data, because one failing table must not hide the others. */
  graphql<T>(query: string, options?: CallOptions): Promise<GraphQlResult<T>>;
  batchGet(items: BatchItem[], options?: CallOptions): Promise<BatchResult>;
  getJson(path: string, options?: CallOptions): Promise<unknown>;
  getText(path: string, options?: CallOptions): Promise<PageText>;
  /**
   * The only write: sets glide.ui.session_timeout to 1440 minutes, creating it
   * when it does not exist, then reads it back. Returns the old value.
   */
  setSessionTimeout(minutes: typeof ONE_DAY, options?: CallOptions): Promise<{ previous: number | null }>;
}

export interface ClientDeps {
  origin: string;
  /** Reads the token from the page. The client keeps it in memory only. */
  readToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const MAX_PARALLEL = 2;
const RETRY_WAIT_MS = 600;

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

type Expect = 'json' | 'text';

interface Send extends CallOptions {
  path: string;
  body?: unknown;
  expect: Expect;
  /** Only setSessionTimeout writes. A body without this is a read-only POST, such as GraphQL. */
  write?: 'PATCH' | 'POST';
}

export function tablePath(table: string, options: Omit<ListOptions, keyof CallOptions>): string {
  if (!isTableName(table)) throw new Error('Invalid table name');
  const params = new URLSearchParams();
  if (options.query) params.set('sysparm_query', options.query);
  params.set('sysparm_fields', options.fields.join(','));
  params.set('sysparm_limit', String(options.limit));
  if (options.offset) params.set('sysparm_offset', String(options.offset));
  params.set('sysparm_exclude_reference_link', 'true');
  return `/api/now/table/${table}?${params.toString()}`;
}

export function createClient(deps: ClientDeps): SnClient {
  const doFetch = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const wait = deps.sleep ?? sleep;
  const limit = createLimiter(MAX_PARALLEL);
  let token: Promise<string | null> | null = null;

  const readToken = () => {
    token ??= deps.readToken().catch((error: unknown) => {
      token = null;
      throw error;
    });
    return token;
  };

  /** One request, no retries. Turns the timeout and network failures into named errors. */
  async function once(request: Send, usedToken: string | null): Promise<{ response: Response; text: string }> {
    const headers: Record<string, string> = {
      Accept: request.expect === 'json' ? 'application/json' : '*/*',
    };
    if (usedToken) headers['X-UserToken'] = usedToken;
    if (request.body !== undefined) headers['Content-Type'] = 'application/json';

    const limitSignal = request.timeout ? AbortSignal.timeout(request.timeout) : undefined;
    const signals = [request.signal, limitSignal].filter((signal) => signal !== undefined);
    try {
      const response = await doFetch(new URL(request.path, deps.origin).href, {
        method: request.write ?? (request.body === undefined ? 'GET' : 'POST'),
        headers,
        credentials: 'same-origin',
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        ...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
      });
      return { response, text: await response.text() };
    } catch (error) {
      if (request.signal?.aborted) throw abortError();
      if (limitSignal?.aborted) throw new TimeoutError();
      if (isAbort(error)) throw error;
      throw new NetworkError();
    }
  }

  async function run(request: Send): Promise<{ json: unknown; text: string; contentType: string }> {
    if (!isSafePath(request.path)) throw new Error('Invalid path');
    let refreshed = false;
    let retried = false;
    for (;;) {
      const used = readToken();
      const { response, text } = await once(request, await used);
      const { status } = response;
      const contentType = response.headers.get('content-type') ?? '';

      const parsed = request.expect === 'json' ? parseJson(text) : undefined;
      if (status === 401 || isLoginPage(response, contentType, request.expect, text)) {
        if (refreshed) throw new SessionExpired();
        refreshed = true;
        // Another request may have refreshed the token already.
        if (token === used) token = null;
        continue;
      }
      if (status === 403) throw new NoAccess(errorReason(parsed));
      if (status === 429 || status >= 500) {
        // A write may have been saved before the error, so it is never sent twice.
        if (retried || request.write) throw new InstanceError(status);
        retried = true;
        await wait(RETRY_WAIT_MS, request.signal);
        continue;
      }
      if (!response.ok) throw new RequestError(status, errorMessage(parsed), request.expect === 'text' ? text : parsed);
      if (request.expect === 'json' && parsed === undefined) throw new RequestError(status, 'The answer was not JSON.');
      return { json: parsed, text, contentType };
    }
  }

  const send = (request: Send) =>
    limit(
      // Background work can be stopped to make way for a search, and is then sent again.
      (stop) => run({ ...request, signal: request.signal ? AbortSignal.any([request.signal, stop]) : stop }),
      request.signal,
      request.background,
    );

  async function list(table: string, options: ListOptions): Promise<Row[]> {
    const { signal, timeout, background } = options;
    const { json } = await send({ path: tablePath(table, options), expect: 'json', signal, timeout, background });
    const result = (json as { result?: unknown } | null)?.result;
    return Array.isArray(result) ? result.map(toRow) : [];
  }

  return {
    prepare: () => void readToken().catch(() => undefined),

    list,

    async get(table, sysId, fields, options = {}) {
      const id = parseSysId(sysId);
      if (!isTableName(table) || !id) throw new Error('Invalid table or sys_id');
      const rows = await list(table, { ...options, query: `sys_id=${id}`, fields, limit: 1 });
      return rows[0] ?? null;
    },

    async graphql<T>(query: string, options: CallOptions = {}): Promise<GraphQlResult<T>> {
      try {
        const { json } = await send({ path: '/api/now/graphql', body: { query }, expect: 'json', ...options });
        return json ?? {};
      } catch (error) {
        // GraphQL's own errors say which lookup is wrong, whatever the HTTP status.
        const body = error instanceof RequestError ? (error.body as GraphQlResult<T> | null | undefined) : null;
        if (Array.isArray(body?.errors)) return body;
        throw error;
      }
    },

    async batchGet(items, options = {}) {
      for (const item of items) if (!isSafePath(item.path)) throw new Error('Invalid path');
      const body = {
        batch_request_id: 'navigator',
        rest_requests: items.map((item) => ({
          id: item.id,
          method: 'GET',
          url: item.path,
          headers: [{ name: 'Accept', value: 'application/json' }],
        })),
      };
      const { json } = await send({ path: '/api/now/v1/batch', body, expect: 'json', ...options });
      return readBatch(json);
    },

    async getJson(path, options = {}) {
      return (await send({ path, expect: 'json', ...options })).json;
    },

    async getText(path, options = {}) {
      const { text, contentType } = await send({ path, expect: 'text', ...options });
      return { text, contentType };
    },

    async setSessionTimeout(minutes, options = {}) {
      if (minutes !== ONE_DAY) throw new Error('Only 1440 minutes may be set');
      const read = () =>
        list('sys_properties', { ...options, query: equalsQuery('name', SESSION_TIMEOUT), fields: ['sys_id', 'value'], limit: 1 });
      const [current] = await read();
      const id = parseSysId(current?.sys_id ?? '');
      if (id) {
        await send({
          path: `/api/now/table/sys_properties/${id}?sysparm_fields=sys_id`,
          write: 'PATCH',
          body: { value: String(ONE_DAY) },
          expect: 'json',
          ...options,
        });
      } else {
        const body = { name: SESSION_TIMEOUT, type: 'integer', value: String(ONE_DAY) };
        await send({ path: '/api/now/table/sys_properties?sysparm_fields=sys_id', write: 'POST', body, expect: 'json', ...options });
      }
      const [after] = await read();
      if (minutesOf(after?.value) !== ONE_DAY) throw new NotSaved();
      return { previous: minutesOf(current?.value) };
    },
  };
}

/** Returns undefined when the text is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** A successful answer that is a web page, or a redirect to one, means the user is logged out. */
function isLoginPage(response: Response, contentType: string, expect: Expect, text: string): boolean {
  if (!response.ok) return false;
  const isPage = contentType.includes('text/html') || /^\s*<(!doctype|html)/i.test(text);
  return isPage && (expect === 'json' || response.redirected);
}

function errorMessage(json: unknown): string {
  const error = (json as { error?: { message?: unknown } } | null | undefined)?.error;
  return typeof error?.message === 'string' ? error.message : '';
}

/** ServiceNow's message and its detail, such as "Operation Failed: ACL Exception Update Failed due to security constraints". */
function errorReason(json: unknown): string {
  const error = (json as { error?: { message?: unknown; detail?: unknown } } | null | undefined)?.error;
  const words = [error?.message, error?.detail].filter((text): text is string => typeof text === 'string' && text.trim() !== '');
  return words.join(': ');
}

/** Reads plain values, and the `{value}` or `{link, value}` form. */
function toRow(raw: unknown): Row {
  const row: Row = {};
  for (const [key, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const inner = typeof value === 'object' && value !== null ? (value as { value?: unknown }).value : value;
    row[key] = typeof inner === 'string' || typeof inner === 'number' || typeof inner === 'boolean' ? String(inner) : '';
  }
  return row;
}

function readBatch(json: unknown): BatchResult {
  const serviced = (json as { serviced_requests?: unknown } | null)?.serviced_requests;
  if (!Array.isArray(serviced)) throw new RequestError(200, 'The batch answer had an unexpected shape.');
  let bodyFormat: BatchResult['bodyFormat'] = 'none';
  const answers = (serviced as Array<Record<string, unknown>>).map((item) => {
    const decoded = decodeBody(item.body);
    if (decoded.format !== 'none') bodyFormat = decoded.format;
    return { id: String(item.id), status: Number(item.status_code), body: decoded.value };
  });
  return { answers, bodyFormat };
}

function decodeBody(body: unknown): { value: unknown; format: BatchResult['bodyFormat'] } {
  if (typeof body === 'object' && body !== null) return { value: body, format: 'plain' };
  if (typeof body !== 'string' || body === '') return { value: null, format: 'none' };
  const plain = parseJson(body);
  if (typeof plain === 'object' && plain !== null) return { value: plain, format: 'plain' };
  try {
    const bytes = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
    const value = parseJson(new TextDecoder().decode(bytes));
    if (value !== undefined) return { value, format: 'base64' };
  } catch {
    // Not base64 either.
  }
  return { value: null, format: 'none' };
}
