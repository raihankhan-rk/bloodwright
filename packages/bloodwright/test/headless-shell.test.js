import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { launchDirectSession } from '../direct-session.js';
import { processChildren } from '../../../benchmarks/memory.mjs';
import { canRunHelper, shellSandbox } from '../linux-sandbox.js';
import { findHeadlessShell } from '../playwright-cache.js';
import { chromium } from '../runner.js';
import { SessionManager } from '../session.js';

let executablePath = findHeadlessShell();
const shell = executablePath;
if (executablePath && process.platform === 'linux') {
  // Ubuntu blocks the shell's sandbox, and these tests only open their own pages.
  const directory = mkdtempSync(join(tmpdir(), 'bloodwright-shell-'));
  after(() => rmSync(directory, { recursive: true, force: true }));
  const wrapper = join(directory, 'chrome-headless-shell');
  writeFileSync(wrapper, `#!/bin/sh\nexec '${executablePath}' --no-sandbox "$@"\n`);
  chmodSync(wrapper, 0o700);
  executablePath = wrapper;
}
const options = { skip: !executablePath && 'Run `bloodwright install` for live headless shell tests', timeout: 60_000 };

test('dialogs that nobody handles are dismissed in the headless shell', options, async t => {
  const session = await launchDirectSession({ engine: 'chromium', executablePath });
  t.after(() => session.close());
  const direct = await (await session.newContext()).newPage();
  assert.equal(await direct.evaluate('confirm("Continue?")'), false);
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage();
  assert.equal(await page.evaluate(() => confirm('Continue?')), false);
});

test('popups that become downloads are reported in the headless shell', options, async t => {
  const server = createServer((request, response) => {
    if (request.url === '/download') response.setHeader('content-disposition', 'attachment; filename=a.txt');
    else response.setHeader('content-type', 'text/html');
    response.end('x');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 5_000 }), page.evaluate(() => void window.open('/download'))]);
  assert.equal(popup.url(), '');
});

test('snapshots include cross-site iframes in the headless shell', options, async t => {
  const server = createServer((request, response) => response.setHeader('content-type', 'text/html').end(request.url === '/frame'
    ? '<button>Inside</button>' : `<iframe src="http://localhost:${server.address().port}/frame"></iframe>`));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const manager = new SessionManager();
  t.after(() => manager.closeAll());
  await manager.open({ url: `http://127.0.0.1:${server.address().port}/`, engine: 'chromium', executablePath });
  assert.match((await manager.snapshot()).text, /button "Inside"/);
});

test('the setuid helper needs the privileges that hardened containers remove', () => {
  const status = (bounding, noNewPrivs) => `CapBnd:\t${bounding}\nNoNewPrivs:\t${noNewPrivs}\n`;
  assert.equal(canRunHelper(status('000001ffffffffff', 0)), true);
  assert.equal(canRunHelper(status('000001ffffffffff', 1)), false);
  assert.equal(canRunHelper(status('00000000a80425fb', 0)), false);
  assert.equal(canRunHelper(''), false);
});

const helped = shell && shellSandbox(shell, {}).args.length > 0;
test('the headless shell keeps its sandbox where Linux blocks user namespaces', {
  skip: !helped && 'Needs the restriction of Ubuntu 23.10+ and an installed Google Chrome', timeout: 60_000,
}, async t => {
  const browser = await chromium.launch({ executablePath: shell });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto('data:text/html,<p>ok</p>');
  const renderers = [];
  const children = await processChildren();
  const visit = pid => {
    const command = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    if (command.startsWith(shell) && command.includes('--type=renderer')) renderers.push(pid);
    for (const child of children.get(pid) ?? []) visit(child);
  };
  for (const child of children.get(process.pid) ?? []) visit(child);
  assert.ok(renderers.length);
  for (const pid of renderers) {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    assert.match(status, /^Seccomp:\s*2$/m);
    assert.ok(/^NSpid:\s*(.*)$/m.exec(status)[1].split(/\s+/).length > 1, 'the renderer has its own PID namespace');
  }
});
