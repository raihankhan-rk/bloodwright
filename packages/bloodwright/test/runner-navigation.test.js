import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { passesOnBothTools } from './fixtures/both-tools.js';

const chrome = process.env.BLOODWRIGHT_TEST_CHROME;
const live = { skip: !chrome && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests', timeout: 120_000 };
const cli = fileURLToPath(new URL('../cli.js', import.meta.url));

// Each page moves the tab to the other site, so its commands are often cut off by the navigation.
const redirects = checks => `
  import { createServer } from 'node:http';
  import { test, expect } from '@playwright/test';
  let server, port;
  test.beforeAll(async () => {
    server = createServer((request, response) => {
      const count = Number(new URL(request.url, 'http://x').searchParams.get('n'));
      response.setHeader('content-type', 'text/html');
      const host = request.headers.host.startsWith('127') ? 'localhost' : '127.0.0.1';
      response.end('<title>Page ' + count + '</title><h1>' + (count ? 'moving' : 'done') + '</h1><button>go</button><input>'
        + (count ? '<script>setTimeout(()=>{location.href="http://' + host + ':' + port + '/?n=' + (count - 1) + '"},15)</script>' : ''));
    });
    await new Promise(resolve => server.listen(0, resolve));
    port = server.address().port;
  });
  test.afterAll(() => server.close());
  const open = page => page.goto('http://127.0.0.1:' + port + '/?n=15', { waitUntil: 'commit' });
  const wait = { timeout: 10_000 };
  const pause = () => new Promise(done => setTimeout(done, 1));
  const done = page => page.getByText('done').count();
  for (const [name, check] of Object.entries({
${checks}
  })) test(name + ' during redirects between sites', async ({ page }) => { await open(page); await check(page); });
`;

const checks = `
    text: page => expect(page.locator('h1')).toHaveText('done', wait),
    title: page => expect(page).toHaveTitle('Page 0', wait),
    hidden: page => expect(page.getByText('moving')).not.toBeVisible(wait).then(() => expect(page.locator('h1')).toHaveText('done', wait)),
    aria: page => expect(page.locator('body')).toMatchAriaSnapshot('- heading "done"', wait),
    css: page => expect(page.locator('h1', { hasText: 'x' }).or(page.getByText('done'))).toHaveCSS('display', 'block', wait),
    count: async page => { while (!await done(page)) await pause(); },
    visible: async page => { while (!await page.getByText('done').isVisible()) await pause(); },
    waitFor: page => page.getByText('done').waitFor(wait),
    read: async page => { while (await page.locator('h1').textContent() !== 'done') await pause(); },
    click: async page => { while (!await done(page)) await page.locator('button').click(); },
    press: async page => { while (!await done(page)) await page.locator('input').press('a'); },
    typing: async page => { while (!await done(page)) await page.locator('input').pressSequentially('abcdef'); },
    hover: async page => { while (!await done(page)) await page.locator('button').hover(); },
    dblclick: async page => { while (!await done(page)) await page.locator('button').dblclick(); },
    focus: async page => { while (!await done(page)) await page.locator('button').focus(); },
    evaluate: async page => { await page.getByText('done').evaluate(e => e.textContent); },
`;

test('assertions, reads and actions survive redirects between sites', live, t => passesOnBothTools(t, redirects(checks), chrome));

// Not run on Playwright: Chrome can leave its fill() without an answer here too.
test('fill survives redirects between sites', live, async t => {
  const root = await mkdtemp(join(tmpdir(), 'bloodwright-navigation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'fill.spec.mjs');
  await writeFile(path, redirects(`
    fill: async page => { while (!await done(page)) await page.locator('input').fill('abc'); },
  `));
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'test', path, '--executable-path', chrome]);
  assert.match(stdout, /1 passed, 0 failed, 0 skipped/);
});

// Not run on Playwright: it only passes there when the modules are faster than its own steps.
test('a click after a navigation waits for the module scripts that the page is starting', live, async t => {
  const root = await mkdtemp(join(tmpdir(), 'bloodwright-modules-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'modules.spec.mjs');
  await writeFile(path, `
    import { createServer } from 'node:http';
    import { test, expect } from '@playwright/test';
    let server, origin;
    test.beforeAll(async () => {
      server = createServer((request, response) => {
        const { pathname } = new URL(request.url, 'http://x');
        if (pathname === '/hangs.js') return;
        if (pathname.endsWith('.js')) {
          response.setHeader('content-type', 'text/javascript');
          const source = pathname === '/start.js' ? 'import("/app.js")' : \`
            if (location.pathname === '/moves') document.body.style.paddingTop = '200px';
            document.querySelector('button').onclick = event => { event.target.textContent = 'clicked'; };\`;
          setTimeout(() => response.end(source), pathname === '/app.js' ? 100 : 0);
          return;
        }
        response.setHeader('content-type', 'text/html');
        response.end('<link rel="modulepreload" href="/start.js"><button>ready</button><script>import("/start.js")'
          + (pathname === '/hangs' ? ';import("/hangs.js")' : '') + '</script>');
      });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      origin = 'http://127.0.0.1:' + server.address().port;
    });
    test.afterAll(() => { server.closeAllConnections(); server.close(); });
    for (const path of ['/', '/moves', '/hangs']) test('click on ' + path, async ({ page }) => {
      await page.goto(origin + path);
      await page.locator('button').click({ timeout: 2_000 });
      await expect(page.locator('button')).toHaveText('clicked', { timeout: 1_000 });
    });
  `);
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'test', path, '--executable-path', chrome]);
  assert.match(stdout, /3 passed, 0 failed/);
});
