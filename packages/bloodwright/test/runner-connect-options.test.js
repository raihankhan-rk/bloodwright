import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium as stockChromium } from 'playwright';
import { chromium } from '../runner.js';
import { onPath } from './fixtures/both-tools.js';

const exec = promisify(execFile);
const chrome = process.env.BLOODWRIGHT_TEST_CHROME;
const live = { skip: !chrome && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests', timeout: 120_000 };
const playwrightTest = dirname(createRequire(import.meta.url).resolve('@playwright/test/package.json'));

// The shared browser has its own user agent, and a launched one would not find its executable.
const files = {
  'playwright.config.mjs': `export default { workers: 2, use: { launchOptions: { executablePath: '/nowhere' },
    connectOptions: process.env.ENDPOINT ? { wsEndpoint: process.env.ENDPOINT } : undefined } };`,
  'config.spec.mjs': `
    import { test, expect } from '@playwright/test';
    test.use({ viewport: { width: 500, height: 400 }, locale: 'de-DE' });
    for (const n of [1, 2]) {
      test('uses the shared browser ' + n, async ({ page, context, browser, connectOptions }) => {
        expect(connectOptions.wsEndpoint).toMatch(/^ws:/);
        expect(browser.isConnected()).toBe(true);
        expect(context.browser()).toBe(browser);
        expect(await context.cookies()).toEqual([]);
        await context.addCookies([{ name: 'a', value: '1', url: 'http://a.test' }]);
        expect(await page.evaluate(() => [navigator.userAgent, innerWidth, navigator.language])).toEqual(['shared', 500, 'de-DE']);
        const other = await browser.newPage();
        expect(await other.evaluate(() => navigator.userAgent)).toBe('shared');
        await other.close();
      });
    }
  `,
  'file.spec.mjs': `
    import { test, expect } from '@playwright/test';
    test.use({ connectOptions: { wsEndpoint: process.env.FILE_ENDPOINT } });
    test('uses the browser of its file', async ({ page }) => {
      expect(await page.evaluate(() => navigator.userAgent)).toBe('shared');
    });
  `,
  'reuse.spec.mjs': `
    import { test, expect } from '@playwright/test';
    test.use({ reuseContext: true });
    let kept;
    for (const n of [1, 2, 3]) {
      test('keeps the page ' + n, async ({ context, page, browser }) => {
        const session = await context.newCDPSession(page);
        const { targetInfo: { targetId, browserContextId } } = await session.send('Target.getTargetInfo');
        expect({ targetId, browserContextId }).toEqual(kept ??= { targetId, browserContextId });
        expect(browser.contexts()).toEqual([context]);
        expect(await page.evaluate(() => navigator.userAgent)).toBe('shared');
        expect(await context.cookies()).toEqual([]);
        await context.addCookies([{ name: 'a', value: '1', url: 'http://a.test' }]);
      });
    }
  `,
  'describe.spec.mjs': `
    import { test } from '@playwright/test';
    test.describe('group', () => {
      test.use({ connectOptions: { wsEndpoint: 'ws://localhost:1/' } });
      test('never runs', () => {});
    });
  `,
};

const tools = [
  ['Playwright', stockChromium, join(playwrightTest, 'cli.js')],
  ['Bloodwright', chromium, fileURLToPath(new URL('../cli.js', import.meta.url))],
];
for (const [tool, browserType, cli] of tools) {
  test(tool + ' runs tests in the browser of connectOptions', live, async t => {
    // Inside the package, so that Playwright Test can resolve '@playwright/test'.
    const dir = await mkdtemp(fileURLToPath(new URL('.connect-options-', import.meta.url)));
    t.after(() => rm(dir, { recursive: true, force: true }));
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    const server = await browserType.launchServer({ executablePath: onPath(chrome), args: ['--user-agent=shared'] });
    t.after(() => server.close());
    const run = (spec, env) => exec(process.execPath, [cli, 'test', spec], { cwd: dir, timeout: 60_000, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env } })
      .catch(error => assert.fail(error.stdout + error.stderr));
    const endpoint = server.wsEndpoint();

    assert.match((await run('config.spec.mjs', { ENDPOINT: endpoint })).stdout, /2 passed/);
    assert.match((await run('file.spec.mjs', { FILE_ENDPOINT: endpoint })).stdout, /1 passed/);
    assert.match((await run('config.spec.mjs', { PW_TEST_CONNECT_WS_ENDPOINT: endpoint })).stdout, /2 passed/);
    assert.match((await run('config.spec.mjs', { ENDPOINT: endpoint, PW_TEST_CONNECT_WS_ENDPOINT: 'ws://localhost:1/' })).stdout, /2 passed/);
    assert.match((await run('reuse.spec.mjs', { ENDPOINT: endpoint })).stdout, /3 passed/);
    await assert.rejects(run('config.spec.mjs', { ENDPOINT: 'ws://localhost:1/' }), /2 failed/);
    await assert.rejects(run('describe.spec.mjs'), /Cannot use\(\{ connectOptions \}\) in a describe group, because it forces a new worker/);
  });
}
