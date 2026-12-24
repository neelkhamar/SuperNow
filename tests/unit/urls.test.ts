import { describe, expect, it } from 'vitest';
import { parseSysId } from '@/core/servicenow/sysid';
import {
  PAGES,
  equalsQuery,
  formBuilderPath,
  isInstanceUrl,
  isSafePath,
  listPath,
  recordPath,
  stripCaret,
  tableConfigurationPath,
  tableDefinitionPath,
  urlOnOrigin,
} from '@/core/servicenow/urls';
import { IDS, ORIGIN } from '../mock/instance';

describe('sys_id', () => {
  it('accepts 32 hexadecimal characters, with spaces around them and in any case', () => {
    expect(parseSysId(`  ${IDS.incident}\n`)).toBe(IDS.incident);
    expect(parseSysId('ABCDEF00000000000000000000000001')).toBe('abcdef00000000000000000000000001');
  });
  it.each(['', 'incident', IDS.incident.slice(1), `${IDS.incident}0`, `g${IDS.incident.slice(1)}`])('refuses %j', (text) => {
    expect(parseSysId(text)).toBeNull();
  });
});

describe('query values', () => {
  it('removes ^ so typed text cannot add conditions', () => {
    expect(stripCaret('a^ORactive=true^b')).toBe('aORactive=trueb');
    expect(equalsQuery('name', 'x^active=false')).toBe('name=xactive=false');
  });
  it('refuses a field name that is not one', () => {
    expect(() => equalsQuery('name^x', 'y')).toThrow();
  });
});

describe('paths', () => {
  it('builds a record address', () => {
    expect(recordPath('incident', IDS.incident)).toBe(`/incident.do?sys_id=${IDS.incident}`);
    expect(() => recordPath('incident.do?x=', IDS.incident)).toThrow();
    expect(() => recordPath('incident', 'nope')).toThrow();
  });
  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', 'incident.do', '', '/\t/evil.example'])(
    'refuses %j',
    (path) => {
      expect(isSafePath(path)).toBe(false);
      expect(urlOnOrigin(ORIGIN, path)).toBeNull();
    },
  );
  it('builds the addresses in PLAN.md section 2', () => {
    expect(listPath('sys_user')).toBe('/sys_user_list.do');
    expect(tableDefinitionPath('sys_user')).toBe('/sys_db_object.do?sysparm_query=name=sys_user');
    expect(formBuilderPath('sys_user')).toBe('/now/build/form/main/params/table/sys_user/view/Default%20view/page/views');
    expect(tableConfigurationPath('sys_user')).toBe('/personalize_all.do?sysparm_rules_table=sys_user');
    for (const build of [listPath, tableDefinitionPath, formBuilderPath, tableConfigurationPath]) {
      expect(() => build('sys_user^name=x')).toThrow();
    }
    expect(PAGES).toEqual({
      backgroundScripts: '/sys.scripts.do',
      diffEditor: '/diff-editor.do',
      stats: '/stats.do',
      cancelTransactions: '/transaction_cancelled.do?sysparm_direct=true',
      clearCache: '/cache.do',
    });
    expect(Object.values(PAGES).every(isSafePath)).toBe(true);
  });
  it('keeps a good path on the same origin', () => {
    expect(urlOnOrigin(ORIGIN, '/stats.do?a=b')).toBe(`${ORIGIN}/stats.do?a=b`);
  });
  it('recognises an instance page', () => {
    expect(isInstanceUrl(`${ORIGIN}/x.do`)).toBe(true);
    for (const url of [undefined, 'http://mock.service-now.com/', 'https://service-now.com.evil.example/', 'chrome://extensions', 'x']) {
      expect(isInstanceUrl(url)).toBe(false);
    }
  });
});
