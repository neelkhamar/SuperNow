import { describe, expect, it } from 'vitest';
import { NoAccess } from '@/core/servicenow/errors';
import { findByNumber, numberTable, recordLink } from '@/core/servicenow/records';
import { IDS, ORIGIN } from '../mock/instance';
import { setup } from './helpers';

const KB = '80000000000000000000000000000008';
const prefixes = [{ prefix: 'KB', table: 'kb_knowledge' }];
const numbered = () =>
  setup({
    records: { [IDS.incident]: 'incident', [KB]: 'kb_knowledge' },
    fields: {
      [IDS.incident]: { number: 'INC0010001', short_description: ' Printer <b>jammed</b> & "stuck" ' },
      [KB]: { number: 'KB0010001', short_description: 'How to reset a password' },
    },
  });

describe('record numbers', () => {
  it('looks in task, unless the prefix names a table in settings', () => {
    expect(numberTable('INC0010001', prefixes)).toBe('task');
    expect(numberTable('KB0010001', prefixes)).toBe('kb_knowledge');
    expect(numberTable('kb0010001', prefixes)).toBe('kb_knowledge');
  });

  it('finds a task by its number and opens it in its own class', async () => {
    const parts = numbered();
    expect(await findByNumber(parts.client, 'INC0010001', prefixes)).toEqual({
      table: 'incident',
      sysId: IDS.incident,
      number: 'INC0010001',
      shortDescription: 'Printer <b>jammed</b> & "stuck"',
    });
    const [request] = parts.instance.api('/api/now/table/task');
    const params = new URL(request?.url ?? '').searchParams;
    expect(params.get('sysparm_query')).toBe('number=INC0010001');
    expect(params.get('sysparm_fields')).toBe('sys_id,sys_class_name,number,short_description');
    expect(params.get('sysparm_limit')).toBe('1');
  });

  it('finds a knowledge article in its own table', async () => {
    const parts = numbered();
    expect(await findByNumber(parts.client, 'KB0010001', prefixes)).toMatchObject({ table: 'kb_knowledge', sysId: KB });
    expect(parts.instance.api('/api/now/table/task')).toHaveLength(0);
  });

  it('returns null when no record has the number', async () => {
    const parts = numbered();
    expect(await findByNumber(parts.client, 'PRB0099999', prefixes)).toBeNull();
  });

  it('lets a refusal through, for the caller to explain', async () => {
    const parts = setup({ forbidden: ['task'] });
    await expect(findByNumber(parts.client, 'INC0010001', prefixes)).rejects.toBeInstanceOf(NoAccess);
  });

  it('copies a link reading "number: short description", with the text kept as text', () => {
    const record = { table: 'incident', sysId: IDS.incident, number: 'INC0010001', shortDescription: 'Printer <b>jammed</b> & "stuck"' };
    const url = `${ORIGIN}/incident.do?sys_id=${IDS.incident}`;
    expect(recordLink(ORIGIN, record)).toEqual({
      html: `<a href="${url}">INC0010001: Printer &#60;b&#62;jammed&#60;/b&#62; &#38; &#34;stuck&#34;</a>`,
      text: `INC0010001: Printer <b>jammed</b> & "stuck" ${url}`,
    });
    expect(recordLink(ORIGIN, { ...record, shortDescription: '' })).toEqual({
      html: `<a href="${url}">INC0010001</a>`,
      text: `INC0010001 ${url}`,
    });
  });
});
