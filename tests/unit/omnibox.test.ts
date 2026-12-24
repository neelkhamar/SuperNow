import { describe, expect, it } from 'vitest';
import { omniboxDefault, omniboxSuggestions, omniboxTarget } from '@/features/switcher/omnibox';

const instances = [
  { alias: 'dev1', host: 'mock.service-now.com', env: 'dev' as const },
  { alias: 'Prod', host: 'second.mock.service-now.com', env: 'prod' as const },
  { alias: 'mydev', host: 'example-dev.service-now.com', env: 'dev' as const },
];

describe('the instance switcher', () => {
  it.each([
    ['dev1', 'https://mock.service-now.com/'],
    ['  DEV1   incident ', 'https://mock.service-now.com/incident_list.do'],
    ['prod u_vehicle', 'https://second.mock.service-now.com/u_vehicle_list.do'],
    // Not a table name: the home page.
    ['dev1 incident.do', 'https://mock.service-now.com/'],
    // No saved instance: a valid subdomain.
    ['example-test', 'https://example-test.service-now.com/'],
    ['example-test sys_user', 'https://example-test.service-now.com/sys_user_list.do'],
  ])('opens %s at %s', (text, url) => {
    expect(omniboxTarget(text, instances)).toMatchObject({ kind: 'instance', url });
  });

  it.each(['', '   ', 'not a host!', '-dev', 'a.b', 'https://example.com'])('opens Options for "%s"', (text) => {
    expect(omniboxTarget(text, instances)).toEqual({ kind: 'options', text: 'Open SuperNow options to add your instances' });
  });

  it('suggests instances whose name starts with the text, then those that contain it', () => {
    expect(omniboxSuggestions('dev', instances).map((item) => item.content)).toEqual(['dev1', 'mydev']);
    expect(omniboxSuggestions('', instances).map((item) => item.content)).toEqual(['dev1', 'Prod', 'mydev']);
    expect(omniboxSuggestions('pr incident', instances)).toEqual([
      {
        content: 'Prod incident',
        description: '<match>Prod</match> <dim>second.mock.service-now.com, prod</dim> <dim>incident list</dim>',
      },
    ]);
    expect(omniboxSuggestions('zzz', instances)).toEqual([]);
  });

  it('says what Enter does, escaped for the address bar', () => {
    expect(omniboxDefault('dev1 incident', instances)).toBe('Open the incident list of dev1 (mock.service-now.com)');
    expect(omniboxDefault('example', instances)).toBe('Open the home page of example.service-now.com');
    expect(omniboxDefault('<b>', instances)).toBe('Open SuperNow options to add your instances');
    const odd = [{ alias: 'a_b', host: 'example.service-now.com', env: 'dev' as const }];
    expect(omniboxSuggestions('a', odd)[0]?.description).toBe('<match>a_b</match> <dim>example.service-now.com, dev</dim>');
  });
});
