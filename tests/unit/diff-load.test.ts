import { describe, expect, it } from 'vitest';
import { RecordNotFound } from '@/core/servicenow/errors';
import { NoScriptField, loadScript } from '@/features/diff-editor/load';
import { IDS, MOCK_UTILS_SCRIPT } from '../mock/instance';
import { setup } from './helpers';

const signal = () => new AbortController().signal;

describe('loadScript', () => {
  it("finds the record's table by its sys_id, then reads its script field", async () => {
    const { client, search, instance } = setup();
    expect(await loadScript({ client, search }, IDS.scriptInclude, signal())).toEqual({
      table: 'sys_script_include',
      name: 'MockUtils',
      script: MOCK_UTILS_SCRIPT,
    });
    const read = instance.api('/api/now/table/sys_script_include').map((request) => new URL(request.url).searchParams);
    expect(read.at(-1)?.get('sysparm_fields')).toBe('sys_id,name,script');
  });

  it('says when the table has no script field', async () => {
    const { client, search } = setup();
    await expect(loadScript({ client, search }, IDS.incident, signal())).rejects.toEqual(new NoScriptField('incident'));
  });

  it('says when no record has the sys_id', async () => {
    const { client, search } = setup();
    await expect(loadScript({ client, search }, 'f'.repeat(32), signal())).rejects.toBeInstanceOf(RecordNotFound);
  });
});
