import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const DIST = join(import.meta.dirname, '../../.output/chrome-mv3');

// Runs without a browser.
test('every file of the extension is plain ASCII, as Chrome refuses some characters in scripts', () => {
  const files = readdirSync(DIST, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(js|css|html|json)$/.test(file));
  expect(files).toEqual(expect.arrayContaining(['manifest.json', 'background.js', 'xml-editor.js', join('content-scripts', 'palette.js')]));
  const notAscii = files.filter((file) => [...readFileSync(join(DIST, file), 'utf8')].some((character) => character.charCodeAt(0) > 0x7f));
  expect(notAscii).toEqual([]);
});
