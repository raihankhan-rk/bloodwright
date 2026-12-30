import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const chrome = process.env.BLOODWRIGHT_TEST_CHROME;
const live = { skip: !chrome && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests', timeout: 40_000 };

async function fixture(t, files) {
  const dir = await mkdtemp(join(tmpdir(), 'bloodwright-config-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(files)) {
    const path = join(dir, name);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, contents);
  }
  return dir;
}

const run = (cwd, ...args) => exec(process.execPath, [cli, 'test', ...args], { cwd, timeout: 30_000 });

test('config discovery loads TypeScript, filters tests and applies project, fixture and CLI settings', live, async t => {
  const origin = 'https://config.invalid';
  const { server, port } = await listen(t);
  await new Promise(resolve => server.close(resolve));
  const dir = await fixture(t, {
    'playwright.config.ts': `
      import { defineConfig } from '@playwright/test';
      import { base } from './settings';
      export default defineConfig(base, {
        expect: { timeout: 50 },
        projects: [{ name: 'chromium', timeout: 1200, retries: 1, use: { viewport: { width: 555, height: 400 } } }],
      });
    `,
    'settings.ts': `
      enum Project { Chromium = 'chromium' }
      export const base = {
        testDir: 'specs', testMatch: '**/*.trial.ts', testIgnore: /ignored/,
        workers: '50%' as const, timeout: 2100, fullyParallel: true,
        grep: /smoke/, grepInvert: [/negative/],
        use: {
          baseURL: ${JSON.stringify(origin)}, headless: false, colorScheme: 'dark',
          viewport: { width: 410, height: 380 },
          storageState: 'auth.json', extraHTTPHeaders: { 'x-source': 'base' },
        },
        webServer: {
          command: 'node server.cjs', cwd: './web', env: { PORT: '${port}' },
          url: 'http://127.0.0.1:${port}/ready', timeout: 5000,
        },
        projects: [{ name: Project.Chromium, use: { extraHTTPHeaders: { 'x-source': 'project' } } },
          { name: 'other', testDir: './other' }],
      };
    `,
    'web/server.cjs': `
      require('node:fs').writeFileSync('pid', String(process.pid));
      require('node:http').createServer((req, res) => res.end('ready')).listen(+process.env.PORT, '127.0.0.1');
    `,
    'auth.json': JSON.stringify({ origins: [{ origin, localStorage: [{ name: 'role', value: 'config' }] }] }),
    'specs/wont-import.spec.ts': 'throw new Error("testMatch ignored")',
    'specs/ignored.trial.ts': 'throw new Error("testIgnore ignored")',
    'other/other.trial.ts': 'throw new Error("wrong project imported")',
    'specs/config.trial.ts': `
      import assert from 'node:assert/strict';
      import { test, expect } from '@playwright/test';
      test.use({ reducedMotion: 'reduce' });
      test('smoke rejected first attempt', async ({ page }, info) => {
        expect(info.timeout).toBe(1800);
        expect(await fetch('http://127.0.0.1:${port}/ready').then(r => r.text())).toBe('ready');
        await page.route('**/*', (route, request) => route.fulfill({
          contentType: 'text/html', body: '<!doctype html><p>' + request.headers()['x-source'] + '</p>',
        }));
        await page.goto('/nested');
        expect(page.url()).toBe(${JSON.stringify(origin + '/nested')});
        expect(await page.evaluate(() => innerWidth)).toBe(555);
        expect(await page.locator('p').textContent()).toBe('project');
        expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
        expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
        expect(await page.evaluate(() => localStorage.getItem('role'))).toBe('config');
        await assert.rejects(expect.poll(() => 0).toBe(1), /Expected polled/);
        expect(info.retry).toBe(1);
      });
      test('smoke independent', ({}, info) => expect(info.retry).toBe(0));
      test('smoke negative', () => { throw new Error('grepInvert ignored'); });
      test('excluded', () => { throw new Error('grep ignored'); });
    `,
  });
  const { stdout } = await run(dir, '--executable-path', chrome, '--headless', '--project', 'chromium', '--timeout', '1800', '--durations');
  assert.match(stdout, /PASS \[chromium\].*smoke rejected first attempt/);
  assert.match(stdout, /2 passed, 0 failed, 0 skipped/);
  const pid = Number(await readFile(join(dir, 'web/pid'), 'utf8'));
  await assert.rejects(fetch('http://127.0.0.1:' + port), /fetch failed/);
  assert.ok(pid > 0);
});

async function listen(t) {
  const server = createServer((req, res) => res.end('existing'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { server, port: server.address().port };
}

test('explicit CommonJS config supports defineConfig, project selection, reuse and empty/error results', async t => {
  const { port } = await listen(t);
  const dir = await fixture(t, {
    'playwright.config.mjs': 'throw new Error("used implicit config")',
    'config/custom.cjs': `
      const { defineConfig } = require('@playwright/test');
      module.exports = defineConfig({
        testDir: '../specs', forbidOnly: true,
        webServer: [{ command: 'exit 42', port: ${port}, reuseExistingServer: true }],
        projects: [{ name: 'slow', grep: /nomatch/ },
          { name: 'fast', testDir: '../specs/fast' },
          { name: 'parallel', testDir: '../specs/parallel', retries: 1, fullyParallel: true, timeout: 1200 }],
      });
    `,
    'specs/fast/a.spec.mjs': "import { test } from '@playwright/test'; test('pass', () => {});",
    'specs/parallel/b.spec.mjs': `
      import assert from 'node:assert/strict';
      import { test } from '@playwright/test';
      test.beforeAll(({}, { workerIndex }) => console.log('hook worker ' + workerIndex));
      test('one', () => {});
      test('two', () => {});
      test.afterAll(({}, { retry }) => assert.equal(retry, 1));
    `,
  });
  const { stdout } = await run(dir, '-c', 'config/custom.cjs', '--project', 'fast');
  assert.match(stdout, /1 passed, 0 failed, 0 skipped/);
  assert.equal(await fetch('http://127.0.0.1:' + port).then(r => r.text()), 'existing');
  const multiple = await run(dir, 'specs', '-c', 'config/custom.cjs', '--project', 'fast', '--project', 'parallel', '--workers', '2');
  assert.match(multiple.stdout, /3 passed, 0 failed, 0 skipped/);
  assert.match(multiple.stdout, /hook worker 0/);
  assert.match(multiple.stdout, /hook worker 1/);
  await assert.rejects(run(dir, '-c', 'config/custom.cjs', '--project', 'missing'), /No projects matched/);
  await assert.rejects(run(dir, '-c', 'config/custom.cjs', '--project', 'slow'), /No tests found/);
  await writeFile(join(dir, 'specs/fast/a.spec.mjs'), "import { test } from '@playwright/test'; test.only('only', () => {});");
  await assert.rejects(run(dir, '-c', 'config/custom.cjs', '--project', 'fast'), /only are forbidden/);
});

test('reports a failed webServer and stops earlier servers', async t => {
  const { server, port } = await listen(t);
  await new Promise(resolve => server.close(resolve));
  const dir = await fixture(t, {
    'playwright.config.mjs': `
      export default { testDir: 'specs', webServer: [
        { command: 'node server.cjs', port: ${port} },
        { command: 'exit 42', url: 'http://127.0.0.1:${port}/missing' },
      ] };
    `,
    'server.cjs': `
      require('node:http').createServer((req, res) => {
        res.statusCode = req.url === '/missing' ? 404 : 200;
        res.end();
      }).listen(${port}, '127.0.0.1');
    `,
    'specs/a.spec.mjs': "import { test } from '@playwright/test'; test('pass', () => {});",
  });
  await assert.rejects(run(dir), /webServer exited with 42/);
  await assert.rejects(fetch('http://127.0.0.1:' + port), /fetch failed/);
});
