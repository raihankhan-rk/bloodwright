import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromiumByDefault } from '../launcher.js';
import { onPath } from './fixtures/both-tools.js';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const chrome = process.env.BLOODWRIGHT_TEST_CHROME;
const live = {
  skip: process.platform === 'win32' ? 'the stub browsers are POSIX shell scripts' : !chrome && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests',
  timeout: 90_000,
};

test('Playwright entry points default to Chromium unless Blood Browser is named', () => {
  const env = { BLOODWRIGHT_BROWSER_PATH: undefined };
  const engine = options => chromiumByDefault({ env, ...options }).engine;
  assert.equal(engine(), 'chromium');
  assert.equal(engine({ engine: 'blood' }), 'blood');
  assert.equal(engine({ engine: 'auto' }), 'auto');
  // `auto` recognizes the engine of a named executable.
  assert.equal(engine({ executablePath: '/opt/blood-browser' }), 'auto');
  assert.equal(engine({ env: { BLOODWRIGHT_BROWSER_PATH: '/opt/blood-browser' } }), 'auto');
});

test('a Playwright swap runs Chromium when Blood Browser is also installed', live, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'bloodwright-default-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const launched = join(dir, 'launched');
  for (const [name, run] of [['google-chrome', `exec '${onPath(chrome)}' "$@"`], ['blood-browser', 'exit 1']]) {
    await writeFile(join(dir, name), `#!/bin/sh\necho ${name} >> '${launched}'\n${run}\n`, { mode: 0o755 });
  }
  await symlink(join(root, 'node_modules'), join(dir, 'node_modules'));
  const spec = source => `
    import { test, expect } from ${JSON.stringify(source)};
    test('opens a page', async ({ page }) => {
      await page.setContent('<h1>Hi</h1>');
      await expect(page.locator('h1')).toHaveText('Hi');
    });`;
  const script = source => `
    import { chromium } from ${JSON.stringify(source)};
    const browser = await chromium.launch(process.env.ENGINE ? { engine: process.env.ENGINE } : {});
    await (await browser.newPage()).setContent('<h1>Hi</h1>');
    await browser.close();`;
  await writeFile(join(dir, 'cli.spec.mjs'), spec('@playwright/test'));
  await writeFile(join(dir, 'fixture.spec.mjs'), spec(join(root, 'test.js')));
  await writeFile(join(dir, 'compat.mjs'), script(join(root, 'compat.js')));
  await writeFile(join(dir, 'runner.mjs'), script(join(root, 'runner.js')));
  const env = { ...process.env, PATH: dir + ':' + dirname(process.execPath) + ':/usr/bin:/bin', PLAYWRIGHT_BROWSERS_PATH: join(dir, 'cache') };
  delete env.BLOODWRIGHT_BROWSER_PATH;
  delete env.NODE_TEST_CONTEXT;
  const run = async (args, extra = {}) => {
    await rm(launched, { force: true });
    const failed = await exec(process.execPath, args, { cwd: dir, env: { ...env, ...extra }, timeout: 60_000 }).then(() => false, error => error);
    return { failed, browsers: [...new Set((await readFile(launched, 'utf8')).trim().split('\n'))] };
  };
  const playwright = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
  for (const args of [
    [join(root, 'cli.js'), 'test', 'cli.spec.mjs'],
    [join(root, 'cli.js'), 'test', 'cli.spec.mjs', '--share-browser', '--workers', '2'],
    [playwright, 'test', 'fixture.spec.mjs'],
    ['compat.mjs'],
    ['runner.mjs'],
  ]) assert.deepEqual(await run(args), { failed: false, browsers: ['google-chrome'] }, args.join(' '));

  const named = { BLOODWRIGHT_BROWSER_PATH: join(dir, 'blood-browser') };
  for (const [args, extra] of [[[join(root, 'cli.js'), 'test', 'cli.spec.mjs'], named], [['compat.mjs'], { ENGINE: 'blood' }], [['compat.mjs'], named]]) {
    const { failed, browsers } = await run(args, extra);
    assert.ok(failed);
    assert.deepEqual(browsers, ['blood-browser'], args.join(' '));
  }
});
