// Runs a tool from node_modules, starting in the folder's true spelling.
// On Windows a terminal can start in `d:\` while Node resolves files to `D:\`.
// Vitest and Playwright then load themselves twice and find no tests.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

const cwd = realpathSync.native(join(import.meta.dirname, '..'));
const [name, ...args] = process.argv.slice(2);
const packageFile = join(cwd, 'node_modules', name, 'package.json');
const { bin } = JSON.parse(readFileSync(packageFile, 'utf8'));
const file = typeof bin === 'string' ? bin : Object.values(bin)[0];

const { status, error } = spawnSync(process.execPath, [join(dirname(packageFile), file), ...args], {
  cwd,
  stdio: 'inherit',
});
if (error) throw error;
process.exit(status ?? 1);
