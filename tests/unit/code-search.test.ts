import { describe, expect, it } from 'vitest';
import { API_PATH, CODE_LIMIT, cleanTerm, matchingLines, readApiAnswer, searchCode } from '@/core/servicenow/code-search';
import { NetworkError, SessionExpired } from '@/core/servicenow/errors';
import { createClient } from '@/core/servicenow/client';
import { IDS, MOCK_UTILS_SCRIPT, MockInstance, ORIGIN, TOKEN, defaultRowsOf, mockOptions } from '../mock/instance';
import { setup } from './helpers';

const GLIDE_LINES = [{ line: 4, text: 'var gr = new GlideRecord(table);' }];

describe('reading the code search API', () => {
  it('reads each record and the lines of each field', () => {
    const answer = {
      result: [
        {
          recordType: 'sys_script_include',
          tableLabel: 'Script Include',
          hits: [
            {
              className: 'sys_script_include',
              name: 'MockUtils',
              sysId: IDS.scriptInclude,
              matches: [
                { field: 'script', fieldLabel: 'Script', lineMatches: [{ line: 4, context: '    var gr = new GlideRecord(table);' }] },
              ],
            },
          ],
        },
      ],
    };
    expect(readApiAnswer(answer)).toEqual([
      {
        table: 'sys_script_include',
        tableLabel: 'Script Include',
        sysId: IDS.scriptInclude,
        name: 'MockUtils',
        fields: [{ field: 'script', label: 'Script', lines: GLIDE_LINES }],
      },
    ]);
  });

  it('uses the record type and field name when there are no labels', () => {
    const answer = {
      result: [
        { recordType: 'sys_script', hits: [{ name: 'Rule', sysId: IDS.incident, matches: [{ field: 'condition', lineMatches: [] }] }] },
      ],
    };
    expect(readApiAnswer(answer)).toEqual([
      {
        table: 'sys_script',
        tableLabel: 'sys_script',
        sysId: IDS.incident,
        name: 'Rule',
        fields: [{ field: 'condition', label: 'condition', lines: [] }],
      },
    ]);
  });

  it('leaves out a record whose sys_id or table could not make an address', () => {
    const hit = (sysId: string, className: string) => ({ className, name: 'x', sysId, matches: [] });
    const answer = {
      result: [
        {
          recordType: 'sys_script',
          hits: [hit('javascript:alert(1)', 'sys_script'), hit(IDS.incident, '../evil'), hit(IDS.incident, 'sys_script')],
        },
      ],
    };
    expect(readApiAnswer(answer)?.map((item) => item.table)).toEqual(['sys_script']);
  });

  it('gives null for an answer of another shape', () => {
    for (const answer of [null, {}, { result: {} }, { result: [{ hits: [] }] }, { result: [{ recordType: 'x', hits: [{ name: 'a' }] }] }]) {
      expect(readApiAnswer(answer)).toBeNull();
    }
  });

  it('keeps at most 20 lines of a field and 300 characters of a line', () => {
    const lineMatches = Array.from({ length: 30 }, (_, index) => ({ line: index + 1, context: 'x'.repeat(400) }));
    const [hit] =
      readApiAnswer({
        result: [{ recordType: 'sys_script', hits: [{ name: 'a', sysId: IDS.incident, matches: [{ field: 'script', lineMatches }] }] }],
      }) ?? [];
    const lines = hit?.fields[0]?.lines ?? [];
    expect(lines).toHaveLength(20);
    expect(lines[0]?.text).toBe(`${'x'.repeat(300)}…`);
  });
});

describe('matching lines', () => {
  it('finds the lines that hold the text, without regard to case, numbered from 1', () => {
    expect(matchingLines(MOCK_UTILS_SCRIPT, 'GLIDERECORD')).toEqual(GLIDE_LINES);
    expect(matchingLines('a\r\nb gr\r\ngr', 'gr')).toEqual([
      { line: 2, text: 'b gr' },
      { line: 3, text: 'gr' },
    ]);
    expect(matchingLines('nothing', 'gr')).toEqual([]);
  });
});

describe('cleanTerm', () => {
  it('removes "^", which would add conditions to the query', () => {
    expect(cleanTerm('  gs.info^ORname=x ')).toBe('gs.infoORname=x');
  });
});

describe('searchCode', () => {
  it("uses ServiceNow's code search when it answers", async () => {
    const { client, instance } = setup();
    const results = await searchCode(client, 'GlideRecord');
    expect(results.source).toBe('api');
    expect(results.hits.map((hit) => [hit.tableLabel, hit.name])).toEqual([
      ['Script Include', 'MockUtils'],
      ['Business Rule', 'Mock close rule'],
    ]);
    expect(results.hits[0]?.fields[0]?.lines).toEqual([{ line: 4, text: 'var gr = new GlideRecord(table);' }]);
    const [request] = instance.api(API_PATH);
    expect(new URL(request?.url ?? '').searchParams.get('term')).toBe('GlideRecord');
    expect(instance.api('/api/now/table')).toEqual([]);
  });

  it('searches the script field of the five tables when the code search API is missing', async () => {
    const { client, instance } = setup({ codeSearch: false });
    const results = await searchCode(client, 'glideRECORD');
    expect(results).toEqual({
      source: 'tables',
      more: false,
      skipped: [],
      hits: [
        {
          table: 'sys_script_include',
          tableLabel: 'Script Include',
          sysId: IDS.scriptInclude,
          name: 'MockUtils',
          fields: [{ field: 'script', label: 'Script', lines: GLIDE_LINES }],
        },
        {
          table: 'sys_script',
          tableLabel: 'Business Rule',
          sysId: '13'.repeat(16),
          name: 'Mock close rule',
          fields: [{ field: 'script', label: 'Script', lines: [{ line: 2, text: "var gr = new GlideRecord('task');" }] }],
        },
      ],
    });
    const tables = instance.api('/api/now/table').map((request) => new URL(request.url));
    expect(tables.map((url) => url.pathname.split('/').at(-1))).toEqual([
      'sys_script_include',
      'sys_script',
      'sys_script_client',
      'sys_ui_action',
      'sys_script_fix',
    ]);
    expect(
      tables.every(
        (url) =>
          url.searchParams.get('sysparm_query') === 'scriptLIKEglideRECORD' &&
          url.searchParams.get('sysparm_limit') === String(CODE_LIMIT + 1),
      ),
    ).toBe(true);
  });

  it('searches the tables when the API answers in a shape it does not know', async () => {
    const instance = new MockInstance(mockOptions());
    const fetch: typeof instance.fetch = (input, init) =>
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).includes(API_PATH)
        ? Promise.resolve(new Response(JSON.stringify({ result: { matches: 3 } }), { headers: { 'content-type': 'application/json' } }))
        : instance.fetch(input, init);
    const client = createClient({ origin: ORIGIN, readToken: () => Promise.resolve(TOKEN), fetch, sleep: () => Promise.resolve() });
    const results = await searchCode(client, 'onLoad');
    expect(results.source).toBe('tables');
    expect(results.hits.map((hit) => [hit.tableLabel, hit.name, hit.fields[0]?.lines])).toEqual([
      ['Client Script', 'Mock onLoad', [{ line: 1, text: 'function onLoad() {' }]],
    ]);
  });

  it('names the tables that could not be read, and says when there were more records', async () => {
    const { client } = setup({
      codeSearch: false,
      forbidden: ['sys_script_client', 'sys_ui_action'],
      rowsOf: {
        ...defaultRowsOf(),
        sys_script_fix: Array.from({ length: CODE_LIMIT + 1 }, (_, index) => ({
          sys_id: index.toString(16).padStart(32, '0'),
          name: `Fix ${index}`,
          script: 'gs.info(1);',
        })),
      },
    });
    const results = await searchCode(client, 'gs.info');
    expect(results.skipped).toEqual(['Client Script', 'UI Action']);
    expect(results.more).toBe(true);
    expect(results.hits).toHaveLength(CODE_LIMIT);
  });

  it('stops on an expired session or a lost connection', async () => {
    const expired = setup({ codeSearch: false, loggedIn: false });
    await expect(searchCode(expired.client, 'gs')).rejects.toBeInstanceOf(SessionExpired);
    const offline = setup();
    offline.instance.offline = true;
    await expect(searchCode(offline.client, 'gs')).rejects.toBeInstanceOf(NetworkError);
  });

  it('asks nothing for an empty term or one made only of "^"', async () => {
    const { client, instance } = setup();
    expect(await searchCode(client, ' ^^ ')).toEqual({ source: 'tables', hits: [], more: false, skipped: [] });
    expect(instance.log).toEqual([]);
  });
});
