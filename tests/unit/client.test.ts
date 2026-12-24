import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@/core/servicenow/client';
import { InstanceError, NetworkError, NoAccess, NotSaved, SessionExpired, TimeoutError, isAbort } from '@/core/servicenow/errors';
import type { MockInstance } from '../mock/instance';
import { IDS, ORIGIN } from '../mock/instance';
import { setup } from './helpers';

const ok = (body: unknown = { result: [] }) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const status = (code: number) => new Response('{}', { status: code });
const login = () => new Response('<!DOCTYPE html><html>Log in</html>', { status: 200, headers: { 'content-type': 'text/html' } });
const listOptions = { fields: ['name'], limit: 1 };

function clientWith(fetchMock: typeof fetch, tokens = ['first', 'second']) {
  const readToken = vi.fn(() => Promise.resolve(tokens.shift() ?? null));
  const sleep = vi.fn(() => Promise.resolve());
  return { client: createClient({ origin: ORIGIN, readToken, fetch: fetchMock, sleep }), readToken, sleep };
}
const tokenOf = (call: Parameters<typeof fetch>) => new Headers(call[1]?.headers).get('X-UserToken');

describe('requests', () => {
  it('sends the token, field list, limit and encoded query', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(ok()));
    const { client, readToken } = clientWith(fetchMock);
    await client.list('sys_properties', { query: 'name=a&b=c', fields: ['name', 'value'], limit: 5, offset: 10 });
    await client.list('sys_properties', listOptions);
    const url = new URL(fetchMock.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/api/now/table/sys_properties`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      sysparm_query: 'name=a&b=c',
      sysparm_fields: 'name,value',
      sysparm_limit: '5',
      sysparm_offset: '10',
      sysparm_exclude_reference_link: 'true',
    });
    expect(fetchMock.mock.calls.map(tokenOf)).toEqual(['first', 'first']);
    expect(readToken).toHaveBeenCalledTimes(1);
  });

  it('refuses a bad table name and a path that leaves the instance', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(ok()));
    const { client } = clientWith(fetchMock);
    await expect(client.list('a/../b', listOptions)).rejects.toThrow('Invalid table name');
    await expect(client.getJson('//evil.example/')).rejects.toThrow('Invalid path');
    await expect(client.batchGet([{ id: '1', path: 'https://evil.example/' }])).rejects.toThrow('Invalid path');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('runs at most two at a time', async () => {
    let active = 0;
    let most = 0;
    const { client } = clientWith(async () => {
      active += 1;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return ok();
    });
    await Promise.all(Array.from({ length: 7 }, () => client.list('task', listOptions)));
    expect(most).toBe(2);
  });

  it('sends only GET, except the two read-only POST endpoints', async () => {
    const { client, instance } = setup();
    await client.list('task', listOptions);
    await client.graphql('query { x }');
    await client.batchGet([{ id: 'a', path: '/api/now/table/task?sysparm_limit=1' }]);
    expect(instance.log.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      'GET /api/now/table/task',
      'POST /api/now/graphql',
      'POST /api/now/v1/batch',
    ]);
    expect(Object.keys(client).sort()).toEqual([
      'batchGet',
      'get',
      'getJson',
      'getText',
      'graphql',
      'list',
      'prepare',
      'setSessionTimeout',
    ]);
  });
});

describe('the one write: setSessionTimeout', () => {
  const sent = (instance: MockInstance) =>
    instance.log.map((request) => `${request.method} ${new URL(request.url).pathname}${request.body ? ` ${request.body}` : ''}`);

  it('changes the property to 1440 minutes, then reads it back', async () => {
    const { client, instance } = setup();
    expect(await client.setSessionTimeout(1440)).toEqual({ previous: 30 });
    expect(sent(instance)).toEqual([
      'GET /api/now/table/sys_properties',
      `PATCH /api/now/table/sys_properties/${IDS.timeoutProperty} {"value":"1440"}`,
      'GET /api/now/table/sys_properties',
    ]);
    expect(instance.options.timeoutMinutes).toBe('1440');
  });

  it('creates the property when it does not exist', async () => {
    const { client, instance } = setup({ timeoutMinutes: null });
    expect(await client.setSessionTimeout(1440)).toEqual({ previous: null });
    expect(sent(instance)[1]).toBe(
      'POST /api/now/table/sys_properties {"name":"glide.ui.session_timeout","type":"integer","value":"1440"}',
    );
    expect(instance.options.timeoutMinutes).toBe('1440');
  });

  it('throws NoAccess when the role may not change it', async () => {
    const { client, instance } = setup({ timeoutWrites: 'forbidden' });
    await expect(client.setSessionTimeout(1440)).rejects.toBeInstanceOf(NoAccess);
    expect(instance.options.timeoutMinutes).toBe('30');
  });

  it("keeps ServiceNow's message and detail of a refusal, for the person to read", async () => {
    const body = {
      error: { message: 'Operation Failed', detail: 'ACL Exception Update Failed due to security constraints' },
      status: 'failure',
    };
    const refused = () => new Response(JSON.stringify(body), { status: 403, headers: { 'content-type': 'application/json' } });
    const { client } = clientWith(vi.fn<typeof fetch>(() => Promise.resolve(refused())));
    const error = await client.list('sys_properties', listOptions).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(NoAccess);
    expect((error as NoAccess).reason).toBe('Operation Failed: ACL Exception Update Failed due to security constraints');
  });

  it('fails when reading back shows the old value', async () => {
    const { client } = setup({ timeoutWrites: 'ignored' });
    await expect(client.setSessionTimeout(1440)).rejects.toBeInstanceOf(NotSaved);
  });

  it('never sends a write twice, even after a server error', async () => {
    const { client, instance } = setup({ timeoutWrites: 'error' });
    await expect(client.setSessionTimeout(1440)).rejects.toBeInstanceOf(InstanceError);
    expect(instance.log.filter((request) => request.method === 'PATCH')).toHaveLength(1);
  });

  it('refuses any other number of minutes before sending anything', async () => {
    const { client, instance } = setup();
    // @ts-expect-error only 1440 minutes may be set
    await expect(client.setSessionTimeout(60)).rejects.toThrow('Only 1440 minutes may be set');
    expect(instance.log).toEqual([]);
  });
});

describe('failures', () => {
  it.each([
    ['401', () => status(401)],
    ['a login page', login],
  ])('reads the token again after %s, then retries once', async (_name, first) => {
    const answers = [first(), ok({ result: [{ name: 'x' }] })];
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(answers.shift() ?? ok()));
    const { client } = clientWith(fetchMock);
    expect(await client.list('task', listOptions)).toEqual([{ name: 'x' }]);
    expect(fetchMock.mock.calls.map(tokenOf)).toEqual(['first', 'second']);
  });

  it.each([
    ['401', () => status(401)],
    ['a login page', login],
  ])('throws SessionExpired when %s comes back twice', async (_name, answer) => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(answer()));
    await expect(clientWith(fetchMock).client.list('task', listOptions)).rejects.toBeInstanceOf(SessionExpired);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws NoAccess on 403 without a retry', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(status(403)));
    await expect(clientWith(fetchMock).client.list('task', listOptions)).rejects.toBeInstanceOf(NoAccess);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([429, 500, 503])('waits and retries once on %i', async (code) => {
    const answers = [status(code), ok()];
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(answers.shift() ?? ok()));
    const { client, sleep } = clientWith(fetchMock);
    expect(await client.list('task', listOptions)).toEqual([]);
    expect(sleep).toHaveBeenCalledTimes(1);

    const broken = vi.fn<typeof fetch>(() => Promise.resolve(status(code)));
    await expect(clientWith(broken).client.list('task', listOptions)).rejects.toEqual(new InstanceError(code));
    expect(broken).toHaveBeenCalledTimes(2);
  });

  it('separates a refused request, a lost connection and a slow answer', async () => {
    const { client } = setup();
    await expect(client.list('no_such_table', listOptions)).rejects.toMatchObject({
      name: 'RequestError',
      status: 400,
      detail: 'Invalid table no_such_table',
    });
    const offline = clientWith(() => Promise.reject(new TypeError('Failed to fetch'))).client;
    await expect(offline.list('task', listOptions)).rejects.toBeInstanceOf(NetworkError);
    const slow = clientWith(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        }),
    ).client;
    await expect(slow.list('task', { ...listOptions, timeout: 10 })).rejects.toBeInstanceOf(TimeoutError);
  });

  it('cancels a running request and one that is still waiting', async () => {
    const stop = new AbortController();
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        }),
    );
    const { client } = clientWith(fetchMock);
    const calls = [1, 2, 3].map(() => client.list('task', { ...listOptions, signal: stop.signal }).catch((error: unknown) => error));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    stop.abort();
    expect((await Promise.all(calls)).every(isAbort)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
