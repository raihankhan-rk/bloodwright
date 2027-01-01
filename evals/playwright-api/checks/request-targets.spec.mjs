import fs from 'node:fs';
import { P, assert, seen, tmp } from '../lib/probe.mjs';

/** Opens a page with a frame of another site, which Chrome runs in its own process. */
async function openFrame(page, S) {
  const other = new URL(S);
  other.hostname = other.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  await page.goto(S + '/a');
  await page.evaluate((src) => new Promise((done) => {
    const frame = document.createElement('iframe');
    Object.assign(frame, { src, onload: done });
    document.body.append(frame);
  }), other.origin + '/b');
  return page.frames()[1];
}
const openWorker = async (page) => {
  const [worker] = await Promise.all([page.waitForEvent('worker'), page.evaluate(() => void (window.w = new Worker('/worker.js')))]);
  return worker;
};
const read = (url) => fetch(url).then((r) => r.text(), (error) => error.name);
const sent = (path) => seen.filter(({ url }) => url === path);

for (const [name, pick] of [['Page', ({ page }) => page], ['BrowserContext', ({ context }) => context]]) {
  P(name + '.route#cross-site-frame', async (fixtures) => {
    const { page, S } = fixtures;
    await pick(fixtures).route('**/echo?kid', (route) => route.fulfill({ body: route.request().frame() === page.frames()[1] ? 'mocked' : 'wrong frame' }));
    const frame = await openFrame(page, S);
    assert.equal(await frame.evaluate(read, '/echo?kid'), 'mocked');
  });
  P(name + '.route#worker', async (fixtures) => {
    const { page, S } = fixtures;
    await pick(fixtures).route('**/echo?worker', (route) => route.fulfill({ body: 'mocked' }));
    await page.goto(S + '/a');
    assert.equal(await (await openWorker(page)).evaluate(read, S + '/echo?worker'), 'mocked');
  });
  P(name + '.unroute#cross-site-frame', async (fixtures) => {
    const { page, S } = fixtures;
    const frame = await openFrame(page, S);
    await pick(fixtures).route('**/echo?gone', (route) => route.fulfill({ body: 'mocked' }));
    assert.equal(await frame.evaluate(read, '/echo?gone'), 'mocked');
    await pick(fixtures).unroute('**/echo?gone');
    assert.match(await frame.evaluate(read, '/echo?gone'), /"method":"GET"/);
  });
  P(name + '.setExtraHTTPHeaders#cross-site-frame-and-worker', async (fixtures) => {
    const { page, S } = fixtures;
    const frame = await openFrame(page, S);
    const worker = await openWorker(page);
    const path = '/echo?headers-' + name;
    await pick(fixtures).setExtraHTTPHeaders({ 'x-kid': '1' });
    await frame.evaluate(read, path);
    await worker.evaluate(read, S + path);
    assert.deepEqual(sent(path).map(({ headers }) => headers['x-kid']), ['1', '1']);
  });
}
P('BrowserContext.setOffline#cross-site-frame-and-worker', async ({ page, context, S }) => {
  const frame = await openFrame(page, S);
  const worker = await openWorker(page);
  await context.setOffline(true);
  assert.equal(await frame.evaluate(read, '/echo'), 'TypeError');
  assert.equal(await worker.evaluate(read, S + '/echo'), 'TypeError');
});
P('BrowserContext.setHTTPCredentials#cross-site-frame', async ({ page, context, S }) => {
  const frame = await openFrame(page, S);
  await context.setHTTPCredentials({ username: 'u', password: 'p' });
  assert.match(await frame.evaluate(read, '/auth'), /authed/);
});
P('BrowserContextOptions.recordHar#cross-site-frame-and-worker', async ({ browser, S }) => {
  const path = tmp('targets.har');
  const context = await browser.newContext({ recordHar: { path } });
  const page = await context.newPage();
  const frame = await openFrame(page, S);
  const worker = await openWorker(page);
  await frame.evaluate(read, '/echo?har-frame');
  await worker.evaluate(read, S + '/echo?har-worker');
  await context.close();
  const { entries } = JSON.parse(fs.readFileSync(path, 'utf8')).log;
  for (const name of ['/b', '/echo?har-frame', '/worker.js', '/echo?har-worker']) {
    const entry = entries.find(({ request }) => request.url.endsWith(name));
    assert.equal(entry?.response.status, 200, name);
    assert(entry.response.content.text, name);
  }
});
