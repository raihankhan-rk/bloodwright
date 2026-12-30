import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

async function run(t, source) {
  const dir = await mkdtemp(join(tmpdir(), 'bloodwright-route-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'route.spec.mjs');
  await writeFile(path, "import { test, expect } from '@playwright/test';\n" + source);
  return exec(process.execPath, [cli, 'test', path, '--timeout', '5000', '--executable-path', chrome], { timeout: 30_000 });
}

test('routes use page-before-context LIFO, fallbacks, matchers, overrides and removal', live, async t => {
  const server = createServer(async (req, res) => {
    if (req.url === '/echo') {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.end(JSON.stringify([req.method, req.headers['x-routed'], body]));
    } else res.end('network');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseURL = 'http://127.0.0.1:' + server.address().port;
  const payload = JSON.stringify({ served: 'file' });
  const { stdout } = await run(t, `
    import { writeFile } from 'node:fs/promises';
    import { fileURLToPath } from 'node:url';
    const fixture = fileURLToPath(new URL('fixture.json', import.meta.url));
    test.use({ baseURL: ${JSON.stringify(baseURL)} });
    test('routing', async ({ context, page }) => {
      await page.goto('/');
      expect(await page.locator('body').textContent()).toBe('network');
      const calls = [];
      const contextHandler = async (route, request) => {
        calls.push('context');
        expect(request.url()).toBe(${JSON.stringify(baseURL + '/api/two')});
        expect(request.method()).toBe('POST');
        expect(request.resourceType()).toBe('fetch');
        expect(request.isNavigationRequest()).toBe(false);
        expect(request.postData()).toBe('{"answer":42}');
        expect(request.postDataJSON()).toEqual({ answer: 42 });
        expect(request.headers()['x-routed']).toBe('yes');
        await route.fulfill({ status: 201, json: request.postDataJSON() });
      };
      await context.route(/\\/api\\//, route => route.fulfill({ body: 'older' }));
      await context.route(url => url.pathname === '/api/two', contextHandler);
      await page.route('**/api/*', route => { calls.push('older page'); return route.fallback(); });
      await page.route('/api/{o?e,two}', route => {
        calls.push('newer page');
        return route.fallback({ headers: { 'x-routed': 'yes', 'content-type': 'application/json' } });
      }, { times: 1 });
      const fetchText = path => page.evaluate(async path => {
        const options = path === '/api/two' ? { method: 'POST', body: '{"answer":42}' } : undefined;
        const response = await fetch(path, options);
        return [response.status, await response.text()];
      }, path);
      expect(await fetchText('/api/two')).toEqual([201, '{"answer":42}']);
      expect(calls).toEqual(['newer page', 'older page', 'context']);
      expect(await fetchText('/api/one')).toEqual([200, 'older']);
      expect(calls).toEqual(['newer page', 'older page', 'context', 'older page']);
      await context.unroute(/\\/api\\//);
      await page.unrouteAll();
      await page.route('/api/o?e', route => route.fulfill({ body: 'wildcard' }));
      expect(await fetchText('/api/one')).toEqual([200, 'wildcard']);
      await page.unroute('/api/o?e');
      expect(await fetchText('/api/one')).toEqual([200, 'network']);
      await context.unrouteAll();
      await writeFile(fixture, ${JSON.stringify(payload)});
      await context.route('**/file', route => {
        expect(route.request().isNavigationRequest()).toBe(true);
        return route.fulfill({ path: fixture, contentType: 'text/plain' });
      });
      const next = await context.newPage();
      await next.goto('/file');
      expect(await next.locator('body').textContent()).toBe(${JSON.stringify(payload)});
      await page.route('**/continue', route => route.continue({
        url: new URL('/echo', ${JSON.stringify(baseURL)}).href, method: 'POST', headers: { 'x-routed': 'continue' }, postData: 'body',
      }));
      expect(await fetchText('/continue')).toEqual([200, '["POST","continue","body"]']);
      const abort = route => route.abort('blockedbyclient');
      await page.route('**/abort', abort);
      await page.route('**/abort', route => route.fallback());
      expect(await page.evaluate(() => fetch('/abort').then(() => false, () => true))).toBe(true);
      await page.unroute('**/abort', abort);
      expect(await fetchText('/abort')).toEqual([200, 'network']);
    });
  `);
  assert.match(stdout, /1 passed, 0 failed, 0 skipped/);
});

test('route validation rejects invalid arguments and reports handler errors during teardown', live, async t => {
  await assert.rejects(run(t, `
    import assert from 'node:assert/strict';
    test('error', async ({ page }) => {
      await assert.rejects(page.route('**/*', () => {}, { times: 0 }), /positive integer/);
      await page.route('**/*', route => route.abort('bad-code'));
      await assert.rejects(page.goto('http://example.invalid'));
    });
  `), error => error.code === 1 && /Unknown route abort code: bad-code/.test(error.stderr));
});
