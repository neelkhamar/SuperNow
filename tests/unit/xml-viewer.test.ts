import { describe, expect, it } from 'vitest';
import { NetworkError, RecordNotFound, SessionExpired } from '@/core/servicenow/errors';
import { formatXml } from '@/features/xml-viewer/format';
import { findAll, idAt } from '@/features/xml-viewer/ids';
import { loadRecord } from '@/features/xml-viewer/load';
import { IDS } from '../mock/instance';
import { setup } from './helpers';

describe('formatXml', () => {
  it("puts each element on its own line, and keeps text on its element's line", () => {
    expect(formatXml('<?xml version="1.0"?><xml><incident><number>INC1</number><empty/><none></none></incident></xml>')).toBe(
      [
        '<?xml version="1.0"?>',
        '<xml>',
        '  <incident>',
        '    <number>INC1</number>',
        '    <empty/>',
        '    <none></none>',
        '  </incident>',
        '</xml>',
      ].join('\n'),
    );
  });

  it('keeps CDATA, comments, quoted ">" and "<" in text exactly', () => {
    const script = '<![CDATA[if (a < b && c > d) {\n  gs.info("x");\n}]]>';
    expect(formatXml(`<xml><!-- a > b --><r a="x > y" b='<'><script>${script}</script><t>a &lt; b</t></r></xml>`)).toBe(
      [
        '<xml>',
        '  <!-- a > b -->',
        `  <r a="x > y" b='<'>`,
        `    <script>${script}</script>`,
        '    <t>a &lt; b</t>',
        '  </r>',
        '</xml>',
      ].join('\n'),
    );
  });

  it('leaves XML that already has line breaks as it is', () => {
    const text = '<xml>\n  <a>1</a>\n</xml>';
    expect(formatXml(text)).toBe(text);
  });

  it('keeps all the text of mixed content and stray text', () => {
    expect(formatXml('<xml><p>one <b>two</b> three</p></xml>').split('\n')).toEqual([
      '<xml>',
      '  <p>',
      '    one ',
      '    <b>two</b>',
      '     three',
      '  </p>',
      '</xml>',
    ]);
  });
});

describe('ids', () => {
  it('finds the id under the position, in lower case', () => {
    const line = `<caller_id>${IDS.user.toUpperCase()}</caller_id>`;
    const from = 100;
    expect(idAt(line, from, from + 11)).toBe(IDS.user);
    expect(idAt(line, from, from + 43)).toBe(IDS.user);
    expect(idAt(line, from, from + 10)).toBeNull();
    expect(idAt(line, from, from + 44)).toBeNull();
    // Part of a longer run of hex is no id.
    expect(idAt(`${IDS.user}0`, 0, 3)).toBeNull();
  });

  it('finds every match without regard to case, as literal text', () => {
    expect(findAll('A.b a.B aXb', 'a.b')).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 7 },
    ]);
    expect(findAll('aaa', '')).toEqual([]);
    expect(findAll('[x] (x)', '(x)')).toEqual([{ from: 4, to: 7 }]);
    expect(findAll('x'.repeat(50), 'x', 10)).toHaveLength(10);
    // Positions stay right after letters whose lower case is longer.
    expect(findAll('İİ incident', 'INCIDENT')).toEqual([{ from: 3, to: 11 }]);
  });
});

describe('loadRecord', () => {
  it('reads the XML page at the first address that works, and says which', async () => {
    for (const [xml, path] of [
      ['XML-first', `/incident.do?XML&sys_id=${IDS.incident}`],
      ['sys_id-first', `/incident.do?sys_id=${IDS.incident}&XML`],
    ] as const) {
      const { client } = setup({ xml });
      const record = await loadRecord(client, 'incident', IDS.incident);
      expect(record).toMatchObject({ table: 'incident', sysId: IDS.incident, language: 'xml', source: `From ${path}` });
      expect(record.text).toContain(`\n    <caller_id>${IDS.user}</caller_id>\n`);
      expect(record.text).toContain(`<short_description>Printer jammed</short_description>`);
    }
  });

  it('shows the record from the Table API when the XML page is refused, and says so', async () => {
    const { client, instance } = setup({ xml: 'missing' });
    const record = await loadRecord(client, 'incident', IDS.incident);
    expect(record.language).toBe('json');
    expect(record.source).toBe('The XML page was refused, so this is the record from the Table API, as JSON.');
    expect(JSON.parse(record.text)).toEqual({
      sys_id: IDS.incident,
      sys_class_name: 'incident',
      number: 'INC0010001',
      short_description: 'Printer jammed',
      caller_id: IDS.user,
    });
    expect(instance.api('/api/now/table/incident/').map((request) => new URL(request.url).search)).toEqual([
      '?sysparm_exclude_reference_link=true',
    ]);
  });

  it('says the record is not found when neither has it', async () => {
    const { client } = setup({ xml: 'missing' });
    await expect(loadRecord(client, 'incident', IDS.missing)).rejects.toBeInstanceOf(RecordNotFound);
  });

  it('stops at an expired session or a lost connection, and does not try the other addresses', async () => {
    const expired = setup({ loggedIn: false, xml: 'missing' });
    await expect(loadRecord(expired.client, 'incident', IDS.incident)).rejects.toBeInstanceOf(SessionExpired);
    const offline = setup();
    offline.instance.offline = true;
    let calls = 0;
    const client = {
      ...offline.client,
      getText: () => {
        calls += 1;
        return Promise.reject(new NetworkError());
      },
    };
    await expect(loadRecord(client, 'incident', IDS.incident)).rejects.toBeInstanceOf(NetworkError);
    expect(calls).toBe(1);
  });

  it('does not take a login page for the XML', async () => {
    const { client } = setup({ xml: 'missing' });
    const page = { contentType: 'text/html', text: `<html>Log in ${IDS.incident}</html>` };
    const record = await loadRecord({ ...client, getText: () => Promise.resolve(page) }, 'incident', IDS.incident);
    expect(record.language).toBe('json');
  });
});
