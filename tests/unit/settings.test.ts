import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FEATURES } from '@/core/registry';
import type { Settings } from '@/core/settings';
import { DEFAULT_SHORTCUTS, defaultSettings, describeChanges, envFor, parseSettings, parseSettingsFile } from '@/core/settings';
import { createStore } from '@/core/storage';
import { memoryArea } from './helpers';

const example = readFileSync(join(import.meta.dirname, '../../config/team-settings.example.json'), 'utf8');
const problems = (raw: unknown) => {
  const result = parseSettings(raw);
  return result.ok ? [] : result.problems;
};
const withChange = (change: (settings: Settings) => void) => {
  const settings = defaultSettings();
  change(settings);
  return settings;
};

describe('settings', () => {
  it('has valid defaults: every feature on, and the eight shortcuts of PLAN.md section 6.4', () => {
    const settings = defaultSettings();
    expect(parseSettings(settings)).toEqual({ ok: true, settings });
    expect(Object.values(settings.features).every(Boolean)).toBe(true);
    expect(Object.keys(settings.features).sort()).toEqual(Object.keys(FEATURES).sort());
    expect(settings.shortcuts.map((shortcut) => shortcut.key)).toEqual(['sp', 'si', 'csi', 'fs', 'br', 'p', 'uib', 'db']);
    expect(settings.shortcuts).toEqual(DEFAULT_SHORTCUTS);
  });

  it('reads the example team settings file', () => {
    const result = parseSettingsFile(example);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.instances.map((instance) => instance.env)).toEqual(['dev', 'test', 'prod']);
    // A query value may mention javascript: once the path itself is on the instance.
    expect(result.settings.linkCommands[0]?.path).toContain('javascript:gs.getUserID()');
  });

  it('gives a section left out of a file its default', () => {
    const host = 'example-dev.service-now.com';
    const result = parseSettings({ version: 1, instances: [{ alias: 'dev1', host: host.toUpperCase(), env: 'dev' }] });
    expect(result).toMatchObject({ ok: true, settings: { shortcuts: DEFAULT_SHORTCUTS, linkCommands: [] } });
    // Host names are kept in lower case, so they match the address bar.
    if (result.ok) expect(result.settings.instances[0]?.host).toBe(host);
  });

  it.each([
    ['//other.example/x', 'path'],
    ['https://other.example/x', 'path'],
    ['javascript:alert(1)', 'path'],
    ['/stats.do\\x', 'path'],
  ])('refuses the link path %s', (path) => {
    expect(problems({ version: 1, linkCommands: [{ label: 'Bad', path }] })).toEqual([
      'Link commands, row 1, path: Must be a path on the instance, starting with one /',
    ]);
  });

  it('accepts only ServiceNow hosts, where the extension runs', () => {
    const instance = (host: string) => ({ version: 1, instances: [{ alias: 'a', host, env: 'dev' }] });
    expect(problems(instance('example.service-now.com'))).toEqual([]);
    for (const host of ['example.com', 'service-now.com', 'example.service-now.com.evil.test', 'https://example.service-now.com']) {
      expect(problems(instance(host)), host).toEqual(['Instances, row 1, host: Not a ServiceNow host, such as example.service-now.com']);
    }
  });

  it('names each problem by its place', () => {
    expect(problems({ version: 2 })).toEqual(['Not a settings file for this version: "version" must be 1']);
    expect(problems([])).toEqual(['Not a settings file']);
    expect(problems({ version: 1, instances: {}, features: { sysId: 'yes' } })).toEqual([
      'Features, Open by sys_id: Must be true or false',
      'Instances: Must be a list',
    ]);
    expect(
      problems({
        version: 1,
        shortcuts: [
          { key: 'si', label: 'A', table: 'sys_script_include', searchFields: ['name', 'bad field'] },
          { key: 'si', label: 'B', table: 'bad table', searchFields: [] },
        ],
        instances: [{ alias: 'x', host: 'not a host', env: 'live' }],
      }),
    ).toEqual([
      'Instances, row 1, host: Not a ServiceNow host, such as example.service-now.com',
      'Instances, row 1, environment: Choose dev, test, prod or unknown',
      'Shortcuts, row 1, search field 2: Not a field name',
      'Shortcuts, row 2, table: Not a table name',
      'Shortcuts, row 2, search fields: Name at least one field',
    ]);
    expect(problems(withChange((settings) => settings.shortcuts.push({ ...DEFAULT_SHORTCUTS[0]!, label: 'Again' })))).toEqual([
      'Shortcuts, row 9: Shortcut "sp" appears twice',
    ]);
    expect(parseSettingsFile('{ not json')).toEqual({ ok: false, problems: ['The file is not valid JSON.'] });
  });

  it('finds the environment of a host, and calls any other host unknown', () => {
    const settings = withChange((it) => it.instances.push({ alias: 'prod', host: 'example.service-now.com', env: 'prod' }));
    expect(envFor(settings, 'example.service-now.com'.toUpperCase())).toBe('prod');
    expect(envFor(settings, 'example-dev.service-now.com')).toBe('unknown');
  });

  it('describes what an import would change', () => {
    const current = withChange((settings) => {
      settings.instances.push({ alias: 'test1', host: 'example-test.service-now.com', env: 'test' });
      settings.instances.push({ alias: 'old', host: 'second.mock.service-now.com', env: 'dev' });
    });
    const next = withChange((settings) => {
      settings.features.shortcuts = false;
      settings.instances.push({ alias: 'test1', host: 'example-test.service-now.com', env: 'prod' });
      settings.instances.push({ alias: 'dev1', host: 'example-dev.service-now.com', env: 'dev' });
      settings.linkCommands.push({ label: 'Stats page', path: '/stats.do' });
    });
    expect(describeChanges(current, next)).toEqual([
      'Features: Table shortcuts off.',
      'Instances: add dev1 (example-dev.service-now.com); change test1 (example-test.service-now.com); remove old (second.mock.service-now.com).',
      'Link commands: add Stats page.',
    ]);
    expect(describeChanges(current, current)).toEqual([]);
  });
});

describe('saved settings', () => {
  it('are the defaults until saved, and refuse anything invalid', async () => {
    const store = createStore(memoryArea());
    expect(await store.getSettings()).toEqual({ settings: defaultSettings(), problem: null });
    const changed = withChange((settings) => (settings.features.sysId = false));
    await store.setSettings(changed);
    expect((await store.getSettings()).settings.features.sysId).toBe(false);
    await expect(store.setSettings({ ...changed, linkCommands: [{ label: 'x', path: 'https://other.example' }] })).rejects.toThrow('path');
  });

  it('fall back to the defaults, with the reason, when the saved ones are broken', async () => {
    const area = memoryArea();
    area.data.settings = { version: 1, shortcuts: 'none' };
    const saved = await createStore(area).getSettings();
    expect(saved.settings).toEqual(defaultSettings());
    expect(saved.problem).toBe('The saved settings could not be used, so the defaults are in use. Shortcuts: Must be a list');
  });

  it('tell a listener when they change in another tab', async () => {
    const area = memoryArea();
    const store = createStore(area);
    const listener = vi.fn();
    const stop = store.onSettingsChange(listener);
    await store.setSettings(defaultSettings());
    await store.addSysIdTable('mock.service-now.com', 'incident');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    await store.setSettings(defaultSettings());
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
