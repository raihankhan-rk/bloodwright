// Effect checks for options that Bloodwright accepts: does the option do anything?
import fs from 'fs'; import path from 'path'; import http from 'http'; import { spawn } from 'child_process';
const which = process.argv[2], root = path.resolve('eff-' + which), W = process.env.HOME; fs.rmSync(root, { recursive: true, force: true });
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); if (q.url === '/csp') s.setHeader('content-security-policy', "script-src 'none'"); s.end('<title>t</title><button>b</button><button hidden>b</button>'); }); await new Promise(r => srv.listen(0, r)); const S = 'http://localhost:' + srv.address().port;
const exe = W + '/.local/bin/google-chrome';
const T = b => `import { test, expect } from '@playwright/test'; import fs from 'fs'; const log = s => fs.appendFileSync(process.env.LOG, s + ';'); ${b}`;
const pg = b => T(`test('x', async ({ page, context, request, browser }) => { ${b} });`);
const cases = {
  'use.bypassCSP': [{ use: { bypassCSP: true } }, pg(`await page.goto('${S}/csp'); await page.addStyleTag({content:'a{}'}); await page.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.z=1'; document.head.append(s); }); log(await page.evaluate(() => window.z));`), '1'],
  'use.locateOnlyVisible': [{ use: { locateOnlyVisible: true } }, pg(`await page.goto('${S}'); log(await page.locator('button').count());`), '1;'],
  'use.launchOptions.args': [{ use: { launchOptions: { args: ['--user-agent=ZZ'] } } }, pg(`log(await page.evaluate(() => navigator.userAgent));`), 'ZZ'],
  'use.proxy': [{ use: { proxy: { server: S } } }, pg(`await page.goto('http://nowhere.test/'); log('k' + await page.title());`), 'kt'],
  'use.channel': [{ use: { channel: 'nope' } }, pg(`log('ran');`), null, 'ran'],
  'use.serviceWorkers': [{ use: { serviceWorkers: 'block' } }, pg(`await page.goto('${S}'); log(await page.evaluate(async () => { const r = await navigator.serviceWorker.register('/sw.js').then(() => 'reg', e => 'err ' + e.message); return r; }));`), 'reg'],
  'use.connectOptions': [{ use: { connectOptions: { wsEndpoint: 'ws://localhost:1/' } } }, pg(`log('ran');`), null, 'ran'],
  'use.browserName': [{ use: { browserName: 'firefox' } }, pg(`log('ran');`), null, 'ran'],
  'use.ignoreHTTPSErrors': [{ use: { ignoreHTTPSErrors: true } }, pg(`await page.goto(process.env.TLSU); log('k');`), 'k'],
  'use.acceptDownloads': [{ use: { acceptDownloads: false } }, pg(`await page.goto('${S}'); await page.evaluate(() => { document.body.innerHTML = '<a href="data:text/plain,x" download="f">d</a>'; }); const [d] = await Promise.all([page.waitForEvent('download'), page.click('a')]); log(await d.path().then(() => 'saved', () => 'refused'));`), 'refused'],
  'cfg.outputDir': [{ outputDir: './od' }, T(`test('x', async ({}, i) => log(i.outputDir));`), '/od'],
  'cfg.quiet': [{ quiet: true }, T(`test('x', () => { console.log('NOISE'); log('k'); });`), r => !r.out.includes('NOISE')],
  'cfg.shard': [{ shard: { current: 1, total: 2 }, fullyParallel: true }, T(`test('a', () => log('a')); test('b', () => log('b'));`), r => !r.log.includes('b')],
  'cfg.reporter': [{ reporter: 'json' }, T(`test('x', () => log('k'));`), r => r.out.includes('"suites"')],
  'cfg.updateSnapshots': [{ updateSnapshots: 'all' }, T(`test('x', () => { expect('a').toMatchSnapshot('a.txt'); log('k'); });`), 'k'],
  'cfg.metadata': [{ metadata: { q: 7 } }, T(`test('x', ({}, i) => log(i.config.metadata.q));`), '7'],
  'cfg.tag': [{ tag: '@g' }, T(`test('x', ({}, i) => log(i.tags));`), '@g'],
  'cfg.reportSlowTests': [{ reportSlowTests: { max: 1, threshold: 1 } }, T(`test('x', async () => { await new Promise(r => setTimeout(r, 50)); log('k'); });`), r => /slow/i.test(r.out)],
  'prj.teardown': [{ projects: [{ name: 's', testMatch: 's.spec.mjs', teardown: 't' }, { name: 't', testMatch: 't.spec.mjs' }, { name: 'a', dependencies: ['s'], testMatch: 'a.spec.mjs' }] }, T(`test('x', () => log('a'));`), r => r.log === 's;a;t;', null, { 's.spec.mjs': T(`test('s', () => log('s'));`), 't.spec.mjs': T(`test('t', () => log('t'));`) }],
  'prj.grep': [{ projects: [{ name: 'A', grep: /@x/ }] }, T(`test('x @x', () => log('one')); test('y', () => log('two'));`), 'one;'],
  'prj.grepInvert': [{ projects: [{ name: 'A', grepInvert: /y/ }] }, T(`test('x @x', () => log('one')); test('y', () => log('two'));`), 'one;'],
  'cli.--project': [{ projects: [{ name: 'A' }, { name: 'B', use: { viewport: { width: 333, height: 300 } } }] }, pg(`log(await page.evaluate(() => innerWidth));`), '333;', null, {}, ['--project', 'B']],
};
const ser = o => JSON.stringify(o, (k, v) => v instanceof RegExp ? '@@' + v + '@@' : v).replace(/"@@(.*?)@@"/g, (_, s) => s.replace(/\\\\/g, '\\'));
import https from 'https'; const pem = W + '/work/pw/tests/config/testserver/'; const tls = https.createServer({ key: fs.readFileSync(pem + 'key.pem'), cert: fs.readFileSync(pem + 'cert.pem') }, (q, s) => s.end('ok')); await new Promise(r => tls.listen(0, r));
for (const [id, [cfg, spec, want, notWant, extra = {}, args = []]] of Object.entries(cases)) {
  const d = path.join(root, id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(d + '/a.spec.mjs', spec); for (const [f, c] of Object.entries(extra)) fs.writeFileSync(path.join(d, f), c);
  const c = { timeout: 8000, workers: 1, ...cfg, use: { headless: true, ...(cfg.use ?? {}) } }; if (which === 'pw' && id !== 'use.channel') c.use.launchOptions = { executablePath: exe, ...c.use.launchOptions };
  fs.writeFileSync(d + '/c.config.mjs', 'export default ' + ser(c)); const LOG = d + '/log.txt'; fs.writeFileSync(LOG, '');
  const cmd = which === 'pw' ? ['node_modules/@playwright/test/cli.js', 'test', '-c', d + '/c.config.mjs', ...args] : [W + '/repos/bloodwright/packages/bloodwright/cli.js', 'test', '--config', d + '/c.config.mjs', '--executable-path', exe, ...args];
  const r = await new Promise(res => { let out = ''; const p = spawn('node', cmd, { env: { ...process.env, LOG, TLSU: 'https://localhost:' + tls.address().port, NODE_NO_WARNINGS: '1' } }); p.stdout.on('data', x => out += x); p.stderr.on('data', x => out += x); const t = setTimeout(() => p.kill('SIGKILL'), 40000); p.on('exit', code => { clearTimeout(t); res({ code, out, log: fs.readFileSync(LOG, 'utf8') }); }); });
  const pass = typeof want === 'function' ? want(r) : want === null ? !r.log.includes(notWant) : r.log.includes(want);
  console.log(pass ? 'PASS' : 'FAIL', id, '| log=' + r.log.slice(0, 50).replace(/\n/g, ' '), '| rc=' + r.code, pass ? '' : r.out.replace(/\x1b\[[\d;]*m/g, '').replace(/\s+/g, ' ').slice(0, 130));
}
srv.close(); tls.close(); process.exit();
