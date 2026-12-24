import { describe, expect, it } from 'vitest';
import { defaultSettings } from '@/core/settings';
import { checkDraft, emptyRow, fileText, sameDraft, toDraft } from '@/features/settings/draft';

const settings = {
  ...defaultSettings(),
  instances: [{ alias: 'dev1', host: 'mock.service-now.com', env: 'dev' as const }],
  linkCommands: [
    { label: 'Logs', path: '/syslog_list.do' },
    { label: 'Cache', path: '/stats.do', confirm: 'Open the stats page?' },
  ],
};

describe('the Options page draft', () => {
  it('turns settings into text fields and back, unchanged', () => {
    const draft = toDraft(settings);
    expect(draft.shortcuts.find((row) => row.key === 'p')?.searchFields).toBe('name, id');
    expect(draft.linkCommands.map((row) => row.confirm)).toEqual(['', 'Open the stats page?']);
    expect(checkDraft(draft)).toEqual({ ok: true, settings });
  });

  it('reads search fields split by commas or spaces, and leaves out an empty question', () => {
    const draft = toDraft(settings);
    draft.shortcuts[0] = { ...draft.shortcuts[0]!, searchFields: ' name,short_description  number ' };
    draft.linkCommands[1] = { ...draft.linkCommands[1]!, confirm: '   ' };
    const result = checkDraft(draft);
    expect(result.ok && result.settings.shortcuts[0]?.searchFields).toEqual(['name', 'short_description', 'number']);
    expect(result.ok && result.settings.linkCommands[1]).toEqual({ label: 'Cache', path: '/stats.do' });
  });

  it('compares values, not row ids', () => {
    expect(sameDraft(toDraft(settings), toDraft(settings))).toBe(true);
    const changed = toDraft(settings);
    changed.features.sysId = false;
    expect(sameDraft(changed, toDraft(settings))).toBe(false);
  });

  it('gives each new row an id of its own and the values a user starts from', () => {
    const [a, b] = [emptyRow('instances'), emptyRow('instances')];
    expect(a.id).not.toBe(b.id);
    expect({ ...a, id: 0 }).toEqual({ id: 0, alias: '', host: '', env: 'dev' });
    expect({ ...emptyRow('shortcuts'), id: 0 }).toEqual({ id: 0, key: '', label: '', table: '', searchFields: 'name' });
    expect({ ...emptyRow('linkCommands'), id: 0 }).toEqual({ id: 0, label: '', path: '/', confirm: '' });
    // An empty row is not valid until it is filled in.
    const draft = toDraft(settings);
    draft.numberPrefixes.push(emptyRow('numberPrefixes'));
    expect(checkDraft(draft)).toEqual({
      ok: false,
      problems: ['Record number prefixes, row 2, prefix: Use 2 to 8 letters', 'Record number prefixes, row 2, table: Not a table name'],
    });
  });

  it('writes the settings file as readable JSON that imports back the same', () => {
    const text = fileText(settings);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "instances": [');
    expect(checkDraft(toDraft(JSON.parse(text) as typeof settings))).toEqual({ ok: true, settings });
  });
});
