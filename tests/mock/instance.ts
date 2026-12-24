/**
 * A pretend ServiceNow instance, used by the unit tests (as `fetch`) and the
 * browser tests (as a Playwright route). Everything in it is made up, and it
 * only copies the behaviour that PLAN.md describes. It proves that our code
 * follows the plan, not that a real instance works this way.
 */
import { sleep } from '@/core/servicenow/client';

export const HOST = 'mock.service-now.com';
export const ORIGIN = `https://${HOST}`;
export const TOKEN = 'mock-token-do-not-leak';

export const IDS = {
  scriptInclude: '10000000000000000000000000000001',
  incident: '20000000000000000000000000000002',
  user: '30000000000000000000000000000003',
  customAsset: '40000000000000000000000000000004',
  customChild: '50000000000000000000000000000005',
  tableRecord: '60000000000000000000000000000006',
  timeoutProperty: '70000000000000000000000000000007',
  missing: '00000000000000000000000000000000',
} as const;

export interface MockTable {
  name: string;
  label: string;
  parent: string;
}

const table = (name: string, label: string, parent = ''): MockTable => ({ name, label, parent });

export const COMMON = [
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

export function defaultTables(): MockTable[] {
  const fillers = Array.from({ length: 120 }, (_, i) => table(`u_filler_${String(i).padStart(3, '0')}`, `Filler ${i}`));
  return [
    table('sys_metadata', 'Application File'),
    table('sys_script_include', 'Script Include', 'sys_metadata'),
    table('sys_ux_client_script_include', 'UX Client Script Include', 'sys_metadata'),
    table('sys_script', 'Business Rule', 'sys_metadata'),
    table('sys_script_fix', 'Fix Script', 'sys_metadata'),
    table('sys_script_client', 'Client Script', 'sys_metadata'),
    table('sys_ui_action', 'UI Action', 'sys_metadata'),
    table('sys_properties', 'System Property', 'sys_metadata'),
    table('sys_ux_macroponent', 'UX Macroponent', 'sys_metadata'),
    table('sys_ux_data_broker', 'UX Data Broker', 'sys_metadata'),
    table('sys_db_object', 'Table', 'sys_metadata'),
    table('sys_app_module', 'Module', 'sys_metadata'),
    table('v_plugin', 'Plugin'),
    table('task', 'Task'),
    table('incident', 'Incident', 'task'),
    table('cmdb', 'Base Configuration Item'),
    table('cmdb_ci', 'Configuration Item', 'cmdb'),
    ...COMMON.map((name) => table(name, name)),
    ...fillers,
    table('u_asset_audit', 'Asset Audit'),
    table('u_vehicle', 'Vehicle'),
    table('u_truck', 'Truck', 'u_vehicle'),
  ];
}

/** A large instance: about 6,000 tables, half of them base tables. */
export function bigTables(): MockTable[] {
  const extra = Array.from({ length: 5850 }, (_, i) =>
    table(`zz_table_${String(i).padStart(4, '0')}`, `Table ${i}`, i % 2 ? 'zz_table_0000' : ''),
  );
  return [...defaultTables(), ...extra];
}

/**
 * Assumed answer times for a busy instance, for measuring speed. They are
 * guesses, not measurements: Run check measures the real ones. A GraphQL or
 * batch request costs a fixed time plus a little for each table in it, and a
 * Table API read costs more for a bigger answer.
 */
export function slowInstance(request: MockRequest, answer: MockResponse): number {
  const path = new URL(request.url).pathname;
  const count = (pattern: RegExp) => request.body?.match(pattern)?.length ?? 0;
  if (path === '/api/now/graphql') return 300 + 3 * count(/_rowCount/g);
  if (path === '/api/now/v1/batch') return 300 + 20 * count(/"GET"/g);
  if (path.startsWith('/api/')) return 200 + answer.body.length / 80;
  return 0;
}

export interface MockOptions {
  tables: MockTable[];
  /** Which table each record really lives in. */
  records: Record<string, string>;
  /** Extra field values for a record. */
  fields: Record<string, Record<string, string>>;
  loggedIn: boolean;
  /** The token that requests must carry. */
  token: string;
  /** Where the page exposes its token. */
  tokenPlace: 'top' | 'gsft_main' | 'field' | 'none';
  graphql: 'sys_id' | 'queryConditions' | 'both' | 'ignores-argument' | 'missing' | 'forbidden';
  /** Tables that GraphQL cannot look in. Tables that do not exist fail too. */
  graphqlFails: string[];
  /** Whether such a table fails the whole request, as a validation error does, or only its own lookup. */
  graphqlFailsWholeRequest: boolean;
  /** Whether GraphQL errors give the line of the failing lookup. */
  graphqlLocations: boolean;
  batch: 'base64' | 'plain' | 'missing';
  /** Tables the role cannot read: HTTP 403 from the Table API. */
  forbidden: string[];
  /** Tables that answer normally but whose rows are all hidden. */
  hidden: string[];
  /** What `/diff-editor.do` shows: "page not found", a real page, or "not found" with another extension's editor. */
  diffEditorPage: 'missing' | 'exists' | 'other-editor';
  /** Whether the background script page has its script box. */
  scriptBox: boolean;
  /** Whether ServiceNow's code search answers, and in the shape SuperNow reads. */
  codeSearch: boolean | 'other-shape';
  xml: 'XML-first' | 'sys_id-first' | 'missing';
  timeoutMinutes: string | null;
  /** Holds back every GraphQL request that includes one of these tables. */
  slowTables: string[];
  slowMs: number;
  /** Milliseconds for each API answer, for measuring speed. */
  latency: ((request: MockRequest, answer: MockResponse) => number) | null;
  /** Rows of sys_app_module, the application menu. */
  menu: Array<Record<string, string>>;
  /** What a write to the timeout property does: saves, is refused, is answered but not kept, or fails. */
  timeoutWrites: 'save' | 'forbidden' | 'ignored' | 'error';
  /** The rows a table returns, in place of the records above. For the table shortcuts. */
  rowsOf: Record<string, Array<Record<string, string>>>;
}

/** A made-up script, for code search to find. */
export const MOCK_UTILS_SCRIPT = [
  'var MockUtils = Class.create();',
  'MockUtils.prototype = {',
  '  count: function (table) {',
  '    var gr = new GlideRecord(table);',
  '    gr.query();',
  '    return gr.getRowCount();',
  '  },',
  '};',
].join('\n');

/** Made-up script includes, scripts and a plugin, for the table shortcuts and code search to find. */
export function defaultRowsOf(): Record<string, Array<Record<string, string>>> {
  return {
    sys_script_include: [
      { sys_id: IDS.scriptInclude, sys_class_name: 'sys_script_include', name: 'MockUtils', script: MOCK_UTILS_SCRIPT },
      {
        sys_id: '11'.repeat(16),
        sys_class_name: 'sys_script_include',
        name: 'MockAjaxHelper',
        script: 'var MockAjaxHelper = Class.create();',
      },
      {
        sys_id: '12'.repeat(16),
        sys_class_name: 'sys_script_include',
        name: 'DateMockUtils',
        script: 'var DateMockUtils = Class.create();',
      },
    ],
    sys_script: [
      {
        sys_id: '13'.repeat(16),
        sys_class_name: 'sys_script',
        name: 'Mock close rule',
        script: "(function () {\n  var gr = new GlideRecord('task');\n})();",
      },
    ],
    sys_script_client: [
      {
        sys_id: '14'.repeat(16),
        sys_class_name: 'sys_script_client',
        name: 'Mock onLoad',
        script: 'function onLoad() {\n  g_form.setValue("state", 2);\n}',
      },
    ],
    v_plugin: [{ sys_id: '81'.repeat(16), name: 'Mock Reports', id: 'com.mock.reports' }],
  };
}

/** One menu item of each kind: a list with and without a filter, a new record form, an address, and a home page. */
export function defaultMenu(): Array<Record<string, string>> {
  const item = (id: string, title: string, linkType: string, name = '', filter = '', query = '') => ({
    sys_id: id.repeat(32),
    title,
    name,
    link_type: linkType,
    filter,
    query,
    active: 'true',
  });
  return [
    item('a', 'Open', 'LIST', 'incident', 'active=true'),
    item('b', 'Create New', 'NEW', 'incident'),
    item('c', 'All', 'LIST', 'incident'),
    item('e', 'Scripts - Background', 'DIRECT', '', '', 'sys.scripts.do'),
    item('f', 'Overview', 'HOMEPAGE'),
  ];
}

/** A large application menu: 3,000 list items, each with a filter. */
export function bigMenu(): Array<Record<string, string>> {
  return Array.from({ length: 3000 }, (_, i) => ({
    sys_id: (i + 1).toString(16).padStart(32, '0'),
    title: `Module ${i} report`,
    name: `zz_table_${String(i).padStart(4, '0')}`,
    link_type: 'LIST',
    filter: 'active=true',
    query: '',
    active: 'true',
  }));
}

export function mockOptions(changes: Partial<MockOptions> = {}): MockOptions {
  return {
    tables: defaultTables(),
    records: {
      [IDS.scriptInclude]: 'sys_script_include',
      [IDS.incident]: 'incident',
      [IDS.user]: 'sys_user',
      [IDS.customAsset]: 'u_asset_audit',
      [IDS.customChild]: 'u_truck',
      [IDS.tableRecord]: 'sys_db_object',
      [IDS.timeoutProperty]: 'sys_properties',
    },
    fields: { [IDS.incident]: { number: 'INC0010001', short_description: 'Printer jammed', caller_id: IDS.user } },
    loggedIn: true,
    token: TOKEN,
    tokenPlace: 'top',
    graphql: 'sys_id',
    graphqlFails: [],
    graphqlFailsWholeRequest: false,
    graphqlLocations: true,
    batch: 'base64',
    forbidden: [],
    hidden: [],
    codeSearch: true,
    diffEditorPage: 'missing',
    scriptBox: true,
    xml: 'XML-first',
    timeoutMinutes: '30',
    slowTables: [],
    slowMs: 0,
    latency: null,
    menu: defaultMenu(),
    timeoutWrites: 'save',
    rowsOf: defaultRowsOf(),
    ...changes,
  };
}

export interface MockRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface MockResponse {
  status: number;
  contentType: string;
  body: string;
  delay?: number;
}

type Row = Record<string, string>;

const json = (body: unknown, status = 200): MockResponse => ({
  status,
  contentType: 'application/json;charset=UTF-8',
  body: JSON.stringify(body),
});
const html = (body: string, status = 200): MockResponse => ({
  status,
  contentType: 'text/html;charset=UTF-8',
  body: `<!DOCTYPE html><html><head><title>Mock</title></head><body>${body}</body></html>`,
});
const refuse = (status: number, message: string) => json({ error: { message, detail: '' }, status: 'failure' }, status);

/** Encoded queries: `^` is AND, `^OR` is OR with the condition before it. */
function matchesQuery(row: Row, query: string): boolean {
  const groups: string[][] = [];
  for (const part of query.split('^')) {
    if (part === '' || part.startsWith('ORDERBY')) continue;
    const last = groups[groups.length - 1];
    if (part.startsWith('OR') && last) last.push(part.slice(2));
    else groups.push([part]);
  }
  return groups.every((group) => group.some((condition) => matchesCondition(row, condition)));
}

function matchesCondition(row: Row, condition: string): boolean {
  const value = (field: string) => (row[field] ?? '').toLowerCase();
  let parts = /^([\w.]+)ISEMPTY$/.exec(condition);
  if (parts) return value(parts[1] ?? '') === '';
  parts = /^([\w.]+)ISNOTEMPTY$/.exec(condition);
  if (parts) return value(parts[1] ?? '') !== '';
  parts = /^([\w.]+)STARTSWITH(.*)$/.exec(condition);
  if (parts) return value(parts[1] ?? '').startsWith((parts[2] ?? '').toLowerCase());
  parts = /^([\w.]+)LIKE(.*)$/.exec(condition);
  if (parts) return value(parts[1] ?? '').includes((parts[2] ?? '').toLowerCase());
  parts = /^([\w.]+)=(.*)$/.exec(condition);
  if (parts) return (row[parts[1] ?? ''] ?? '') === parts[2];
  throw new Error(`The mock does not understand "${condition}"`);
}

/** The background script page as PLAN.md section 14 assumes it: a form with a script box and its own Run button. */
const SCRIPTS_FORM =
  '<form id="scripts" method="post" action="/sys.scripts.do"><textarea name="script" rows="12" cols="80"></textarea>' +
  '<p><button type="submit">Run script</button></p></form>';

const NEXT_EXPERIENCE = '/now/nav/ui/classic/params/target/';
const attribute = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/**
 * The classic page inside the two wrapper addresses: in a frame in the page for
 * `/nav_to.do?uri=`, and inside two open shadow roots for a Next Experience page,
 * as PLAN.md section 14 assumes.
 */
function classicFrame(url: URL): string {
  if (url.pathname === '/nav_to.do') {
    const inner = url.searchParams.get('uri');
    return inner ? `<iframe id="gsft_main" name="gsft_main" src="${attribute(inner)}"></iframe>` : '';
  }
  if (!url.pathname.startsWith(NEXT_EXPERIENCE)) return '';
  const inner = `/${decodeURIComponent(url.pathname.slice(NEXT_EXPERIENCE.length))}`;
  return `<macroponent-shell></macroponent-shell><script>
    const outer = document.querySelector('macroponent-shell').attachShadow({ mode: 'open' });
    const canvas = document.createElement('sn-canvas-main');
    outer.append(canvas);
    const frame = document.createElement('iframe');
    frame.id = 'gsft_main';
    frame.name = 'gsft_main';
    frame.src = ${JSON.stringify(inner).replaceAll('<', '\\u003c')};
    canvas.attachShadow({ mode: 'open' }).append(frame);
  </script>`;
}

export class MockInstance {
  readonly log: MockRequest[] = [];
  /** When true, API requests fail as if the connection was lost. */
  offline = false;

  constructor(public options: MockOptions = mockOptions()) {}

  /** Requests that reached an API, for checking what was sent. */
  api(path: string): MockRequest[] {
    return this.log.filter((request) => new URL(request.url).pathname.startsWith(path));
  }

  respond(request: MockRequest): MockResponse {
    this.log.push(request);
    const url = new URL(request.url);
    let answer: MockResponse;
    if (url.pathname.startsWith('/api/')) answer = this.answerApi(request, url);
    else if (url.searchParams.has('XML') && request.headers['sec-fetch-mode'] !== 'navigate') answer = this.answerXml(url);
    else if (request.method !== 'GET') throw new Error(`Nothing may submit a page: ${request.method} ${url.pathname}`);
    else answer = this.page(url);
    const latency = this.options.latency?.(request, answer);
    return latency === undefined ? answer : { ...answer, delay: (answer.delay ?? 0) + latency };
  }

  private page(url: URL): MockResponse {
    const { token, tokenPlace } = this.options;
    const script = `<script>window.g_ck=${JSON.stringify(token)}</script>`;
    const text = '<h1>Mock page</h1><button id="page-button">Page button</button>';
    if (url.pathname === '/frame.do') return html(tokenPlace === 'gsft_main' ? script : 'Frame');
    if (url.pathname === '/diff-editor.do') {
      const { diffEditorPage } = this.options;
      const token = tokenPlace === 'top' ? script : '';
      if (diffEditorPage === 'exists') return html(text + token);
      const other = diffEditorPage === 'other-editor' ? '<div class="monaco-editor">Another editor</div>' : '';
      return html(`<h1>Page not found</h1>${token}${other}`, 404);
    }
    const scripts = this.options.scriptBox ? SCRIPTS_FORM : SCRIPTS_FORM.replace(/<textarea.*<\/textarea>/, '');
    const classic = url.pathname === '/sys.scripts.do' ? scripts : classicFrame(url);
    if (tokenPlace === 'top') return html(text + script + classic);
    if (tokenPlace === 'field') return html(`${text}<input type="hidden" name="sysparm_ck" value="${token}">${classic}`);
    if (tokenPlace === 'gsft_main') return html(`${text}<iframe name="gsft_main" src="/frame.do"></iframe>`);
    return html(text + classic);
  }

  private answerXml(url: URL): MockResponse {
    const { xml } = this.options;
    const xmlFirst = url.search.startsWith('?XML');
    const id = url.searchParams.get('sys_id') ?? '';
    if (xml === 'missing' || xmlFirst !== (xml === 'XML-first')) return html('Page not found', 404);
    const name = url.pathname.slice(1).replace(/\.do$/, '');
    // On one line, with the record's made-up fields, when the mock has them.
    const fields = Object.entries({ ...(this.has(name, id) ? this.options.fields[id] : {}), sys_id: id })
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([field, value]) => `<${field}>${value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</${field}>`)
      .join('');
    return {
      status: 200,
      contentType: 'text/xml;charset=UTF-8',
      body: `<?xml version="1.0" encoding="UTF-8"?><xml><${name}>${fields}</${name}></xml>`,
    };
  }

  private answerApi(request: MockRequest, url: URL): MockResponse {
    if (!this.options.loggedIn || request.headers['x-usertoken'] !== this.options.token) {
      return refuse(401, 'User Not Authenticated');
    }
    if (url.pathname === '/api/now/graphql') return this.graphql(request);
    if (url.pathname === '/api/now/v1/batch') return this.batch(request);
    if (url.pathname === '/api/sn_codesearch/code_search/search') {
      if (this.options.codeSearch === 'other-shape') return json({ result: { matches: 1 } });
      return this.options.codeSearch ? this.codeSearch(url) : refuse(400, 'Requested URI does not represent any resource');
    }
    const write = /^\/api\/now\/table\/sys_properties(?:\/([0-9a-f]{32}))?$/.exec(url.pathname);
    if (write && (request.method === 'PATCH' || request.method === 'POST')) return this.writeTimeout(request, write[1]);
    const name = /^\/api\/now\/table\/(\w+)$/.exec(url.pathname)?.[1];
    if (name && request.method === 'GET') return this.tableApi(name, url);
    const one = /^\/api\/now\/table\/(\w+)\/([0-9a-f]{32})$/.exec(url.pathname);
    if (one && request.method === 'GET') return this.tableRecord(one[1] ?? '', one[2] ?? '');
    if (request.method !== 'GET') throw new Error(`The extension must not write here: ${request.method} ${url.pathname}`);
    return refuse(404, 'Not found');
  }

  /** The one write the extension may make (PLAN.md section 5.5). Anything else fails the test. */
  private writeTimeout(request: MockRequest, id: string | undefined): MockResponse {
    const { timeoutWrites, timeoutMinutes } = this.options;
    const body = JSON.parse(request.body ?? '{}') as Record<string, string>;
    if (request.method === 'PATCH') {
      if (id !== IDS.timeoutProperty || timeoutMinutes === null) return refuse(404, 'No Record found');
      if (Object.keys(body).join() !== 'value') throw new Error('The extension may only change the value');
    } else if (id || timeoutMinutes !== null || body.name !== 'glide.ui.session_timeout' || body.type !== 'integer') {
      throw new Error('The extension may only create the missing timeout property');
    }
    if (body.value !== '1440') throw new Error('The extension may only set 1440 minutes');
    if (timeoutWrites === 'forbidden') return refuse(403, 'Operation Failed');
    if (timeoutWrites === 'error') return refuse(500, 'Internal error');
    if (timeoutWrites === 'save') this.options.timeoutMinutes = body.value;
    return json({ result: { sys_id: IDS.timeoutProperty } }, request.method === 'POST' ? 201 : 200);
  }

  private isOrExtends(name: string, ancestor: string): boolean {
    for (let current: string | undefined = name; current;) {
      if (current === ancestor) return true;
      current = this.options.tables.find((item) => item.name === current)?.parent;
    }
    return false;
  }

  private has(tableName: string, id: string): boolean {
    const real = this.options.records[id];
    return real !== undefined && this.isOrExtends(real, tableName);
  }

  private rows(name: string): Row[] {
    const { tables, records, fields, timeoutMinutes } = this.options;
    if (name === 'sys_db_object') {
      return tables.map((item) => ({
        sys_id: IDS.tableRecord,
        name: item.name,
        label: item.label,
        super_class: item.parent ? `ref-${item.parent}` : '',
        'super_class.name': item.parent,
      }));
    }
    if (name === 'sys_properties') {
      return timeoutMinutes === null ? [] : [{ sys_id: IDS.timeoutProperty, name: 'glide.ui.session_timeout', value: timeoutMinutes }];
    }
    if (name === 'sys_app_module') return this.options.menu;
    const own = this.options.rowsOf[name];
    if (own) return own;
    const saved = Object.keys(records)
      .filter((id) => this.has(name, id))
      .map((id) => ({ sys_id: id, sys_class_name: records[id] ?? '', ...fields[id] }));
    return saved.length > 0 ? saved : [{ sys_id: 'd'.repeat(32), sys_class_name: name }];
  }

  private tableApi(name: string, url: URL): MockResponse {
    const { tables, forbidden, hidden } = this.options;
    if (!tables.some((item) => item.name === name)) return refuse(400, `Invalid table ${name}`);
    if (forbidden.includes(name)) return refuse(403, 'Operation Failed');
    if (hidden.includes(name)) return json({ result: [] });
    const query = url.searchParams.get('sysparm_query') ?? '';
    const offset = Number(url.searchParams.get('sysparm_offset') ?? 0);
    const limit = Number(url.searchParams.get('sysparm_limit') ?? 10_000);
    const fields = (url.searchParams.get('sysparm_fields') ?? '').split(',');
    const rows = this.rows(name).filter((row) => matchesQuery(row, query));
    const order = /\^ORDERBY(\w+)/.exec(query)?.[1];
    if (order && order !== 'sys_id') rows.sort((a, b) => (a[order] ?? '').localeCompare(b[order] ?? ''));
    return json({
      result: rows
        .slice(offset, offset + limit)
        .map((row) => Object.fromEntries(fields.filter((field) => field in row).map((field) => [field, row[field]]))),
    });
  }

  /** ServiceNow's code search, in the shape PLAN.md section 14 assumes: each table's records, each field's lines. */
  private codeSearch(url: URL): MockResponse {
    const term = (url.searchParams.get('term') ?? '').toLowerCase();
    const result = ['sys_script_include', 'sys_script', 'sys_script_client', 'sys_ui_action', 'sys_script_fix'].map((name) => ({
      recordType: name,
      tableLabel: this.options.tables.find((item) => item.name === name)?.label ?? name,
      hits: this.rows(name)
        .filter((row) => (row.script ?? '').toLowerCase().includes(term))
        .map((row) => ({
          className: name,
          name: row.name ?? '',
          sysId: row.sys_id ?? '',
          matches: [
            {
              field: 'script',
              fieldLabel: 'Script',
              lineMatches: (row.script ?? '')
                .split('\n')
                .map((context, index) => ({ line: index + 1, context }))
                .filter(({ context }) => context.toLowerCase().includes(term)),
            },
          ],
        })),
    }));
    return json({ result: result.filter((group) => group.hits.length > 0) });
  }

  /** One record by its sys_id, with every field the mock has for it. */
  private tableRecord(name: string, id: string): MockResponse {
    const { tables, forbidden } = this.options;
    if (!tables.some((item) => item.name === name)) return refuse(400, `Invalid table ${name}`);
    if (forbidden.includes(name)) return refuse(403, 'Operation Failed');
    if (!this.has(name, id)) return refuse(404, 'No Record found');
    return json({ result: { sys_id: id, sys_class_name: this.options.records[id] ?? '', ...this.options.fields[id] } });
  }

  private graphql(request: MockRequest): MockResponse {
    const options = this.options;
    if (options.graphql === 'missing') return refuse(404, 'Requested URI does not represent any resource');
    if (options.graphql === 'forbidden') return refuse(403, 'Operation Failed');
    const { query } = JSON.parse(request.body ?? '{}') as { query: string };
    const lines = query.split('\n');
    const lookups = lines.flatMap((text, index) => {
      const parts = /^\s*(t\d+): (\w+)\((sys_id|queryConditions): "(?:sys_id=)?([0-9a-f]{32})"\) \{ _rowCount \}$/.exec(text);
      return parts ? [{ alias: parts[1] ?? '', name: parts[2] ?? '', form: parts[3] ?? '', id: parts[4] ?? '', line: index + 1 }] : [];
    });
    const where = (line: number) => (options.graphqlLocations ? { locations: [{ line, column: 5 }] } : {});

    const form = lookups[0]?.form;
    if (options.graphql !== 'both' && options.graphql !== 'ignores-argument' && options.graphql !== form) {
      return json({ errors: lookups.map((item) => ({ message: `Unknown argument '${form}'`, ...where(item.line) })) }, 400);
    }
    const fails = (name: string) => options.graphqlFails.includes(name) || !options.tables.some((item) => item.name === name);
    if (options.graphqlFailsWholeRequest && lookups.some((item) => fails(item.name))) {
      const errors = lookups
        .filter((item) => fails(item.name))
        .map((item) => ({ message: `Unknown field '${item.name}'`, ...where(item.line) }));
      return json({ data: null, errors });
    }
    const data: Record<string, { _rowCount: number } | null> = {};
    const errors: unknown[] = [];
    for (const item of lookups) {
      if (fails(item.name)) {
        data[item.alias] = null;
        errors.push({ message: 'Table failed', path: ['GlideRecord_Query', item.alias] });
      } else {
        const count = options.graphql === 'ignores-argument' || this.has(item.name, item.id) ? 1 : 0;
        data[item.alias] = { _rowCount: count };
      }
    }
    const delay = lookups.some((item) => options.slowTables.includes(item.name)) ? options.slowMs : 0;
    return { ...json({ data: { GlideRecord_Query: data }, ...(errors.length > 0 ? { errors } : {}) }), delay };
  }

  private batch(request: MockRequest): MockResponse {
    const { batch, slowTables, slowMs } = this.options;
    if (batch === 'missing') return refuse(404, 'Requested URI does not represent any resource');
    const body = JSON.parse(request.body ?? '{}') as { rest_requests: Array<{ id: string; method: string; url: string }> };
    const names = body.rest_requests.map((item) => /\/table\/(\w+)/.exec(item.url)?.[1] ?? '');
    return {
      ...json({
        batch_request_id: '1',
        serviced_requests: body.rest_requests.map((item, index) => {
          if (item.method !== 'GET') throw new Error('The extension must only batch GET requests');
          const answer = this.tableApi(names[index] ?? '', new URL(item.url, ORIGIN));
          const text = batch === 'base64' ? Buffer.from(answer.body).toString('base64') : (JSON.parse(answer.body) as unknown);
          return { id: item.id, status_code: answer.status, body: text };
        }),
        unserviced_requests: [],
      }),
      delay: names.some((name) => slowTables.includes(name)) ? slowMs : 0,
    };
  }

  /** The mock as a `fetch` function, for unit tests. */
  readonly fetch: typeof fetch = async (input, init) => {
    init?.signal?.throwIfAborted();
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const answer = this.respond({
      method: init?.method ?? 'GET',
      url: input as string,
      headers,
      body: (init?.body as string | undefined) ?? null,
    });
    if (answer.delay) await sleep(answer.delay, init?.signal ?? undefined);
    if (this.offline && new URL(input as string).pathname.startsWith('/api/')) throw new TypeError('Failed to fetch');
    return new Response(answer.body, { status: answer.status, headers: { 'content-type': answer.contentType } });
  };
}
