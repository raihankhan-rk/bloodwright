import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Each project runs on stock Playwright and on `bloodwright test`, in the same browser. Both must write the same log
// and exit the same way, and the log must be the expected one.
const chrome = process.env.BLOODWRIGHT_TEST_CHROME;
const options = { skip: !chrome && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests', timeout: 90_000 };
const executable = chrome && (existsSync(chrome) ? chrome
  : process.env.PATH.split(delimiter).map(folder => join(folder, chrome)).find(existsSync));
const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
const tools = {
  playwright: [join(packageRoot, 'node_modules/@playwright/test/cli.js'), 'test'],
  bloodwright: [join(packageRoot, 'cli.js'), 'test', '--executable-path', executable],
};
const header = `
  import { test, expect } from '@playwright/test';
  import { appendFileSync } from 'node:fs';
  const log = (...values: unknown[]) => appendFileSync(process.env.LOG!, values.map(value =>
    typeof value === 'string' ? value : JSON.stringify(value)).join(' ') + '\\n');
`;

async function runProject(t, tool, files, config, args, env) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'bloodwright-parity-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await symlink(join(packageRoot, 'node_modules'), join(root, 'node_modules'));
  const use = tool === 'playwright' ? `{ launchOptions: { executablePath: ${JSON.stringify(executable)} } }` : '{}';
  const sources = {
    'package.json': '{}',
    'playwright.config.ts': `const config: any = ${config};
      export default { workers: 1, ...config, use: { ...${use}, ...config.use } };`,
    ...Object.fromEntries(Object.entries(files).map(([name, source]) => [name, /\.[jt]s$/.test(name) ? header + source : source])),
  };
  for (const [name, source] of Object.entries(sources)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), source);
  }
  const path = join(root, 'log.txt');
  await writeFile(path, '');
  const { code, output } = await new Promise(resolve => {
    execFile(process.execPath, [...tools[tool], ...args], { cwd: root, timeout: 60_000, env: { ...process.env, LOG: path, BLOODWRIGHT_TEST_EXECUTABLE: executable, CI: '1', FORCE_COLOR: '0', ...env } },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, output: stdout + stderr }));
  });
  return { code, output, log: (await readFile(path, 'utf8')).replaceAll(root, '<root>').replaceAll(/\\u001b\[\d+m|\x1b\[\d+m/g, '').split('\n').slice(0, -1) };
}

/** Runs `files`, a spec source or sources by name, on both tools and checks the exit code and, when given, the log lines. */
export function parity(title, files, { code = 0, log, config = '{}', args = [], env = {}, mayBeEmpty = false }) {
  test('same as Playwright: ' + title, options, async t => {
    const named = typeof files === 'string' ? { 'a.spec.ts': files } : files;
    const [playwright, bloodwright] = await Promise.all(Object.keys(tools).map(tool => runProject(t, tool, named, config, args, env)));
    if (log) assert.deepEqual(playwright.log, log);
    assert.ok(mayBeEmpty || playwright.log.length, playwright.output);
    assert.deepEqual(bloodwright.log, playwright.log);
    assert.deepEqual([playwright.code, bloodwright.code], [code, code], playwright.output + bloodwright.output);
  });
}

