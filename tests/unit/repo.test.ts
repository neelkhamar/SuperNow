import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** Made-up names that the kit and the tests use. */
const ALLOWED = /^(mock|second\.mock|example|example-dev|example-test|your-instance)$/;

it('contains no real instance hostname', () => {
  // Tracked files, and new ones that are not ignored.
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && file !== 'package-lock.json');
  expect(files).toContain('README.md');
  const found = files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(/([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.service-now\.com/gi)]
      .map((match) => match[1] ?? '')
      .filter((name) => !ALLOWED.test(name))
      .map((name) => `${file}: ${name}`);
  });
  expect(found).toEqual([]);
});

it('writes to an instance only from setSessionTimeout in the client', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'core', 'features', 'entrypoints', 'ui'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => /\.tsx?$/.test(file));
  expect(files).toContain('core/servicenow/client.ts');
  const writers = files.filter((file) => /'(PATCH|PUT|DELETE)'|write: 'POST'/.test(readFileSync(file, 'utf8')));
  expect(writers).toEqual(['core/servicenow/client.ts']);
});
