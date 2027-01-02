import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { chromium } from '../native-driver.js';

const binary = process.env.BLOODWRIGHT_TEST_NATIVE_CLI;
const executablePath = process.env.BLOODWRIGHT_TEST_CHROME;
const skip = !(binary && executablePath) && 'set BLOODWRIGHT_TEST_NATIVE_CLI and BLOODWRIGHT_TEST_CHROME';

test('native driver executes the Playwright-shaped workflow against Chrome', { skip }, async t => {
  const server = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { location: '/form' }).end();
    } else {
      response.writeHead(200, { 'content-type': 'text/html' }).end(`
        <!doctype html><title>Native form</title><body onload="window.loaded = true">
        <label>Name <input id="name"></label>
        <button onclick="out.textContent = document.querySelector('input').value">Save</button>
        <p id="out" hidden></p><i></i><i></i>`);
    }
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const previous = process.env.BLOODWRIGHT_NATIVE_BIN;
  process.env.BLOODWRIGHT_NATIVE_BIN = binary;
  t.after(() => {
    if (previous === undefined) delete process.env.BLOODWRIGHT_NATIVE_BIN;
    else process.env.BLOODWRIGHT_NATIVE_BIN = previous;
  });
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  assert.equal(page.url(), 'about:blank');
  const response = await page.goto(base + '/redirect');
  assert.equal(response.status(), 200);
  assert.equal(response.url(), base + '/form');
  assert.equal(response.ok(), true);
  assert.equal(page.url(), base + '/form');
  assert.equal(await page.title(), 'Native form');
  assert.equal(await page.evaluate(() => window.loaded), true);
  assert.equal(await page.textContent('#out'), '');
  await page.fill('input', 'first');
  await page.click('button');
  assert.equal(await page.textContent('#out'), 'first');
  await page.locator('input').fill('Ada "λ"');
  const button = page.locator('button');
  await button.click();
  assert.equal(await page.locator('#out').textContent(), 'Ada "λ"');
  assert.deepEqual(await page.evaluate(async suffix => ({ value: document.querySelector('#out').textContent + suffix }), '!'),
    { value: 'Ada "λ"!' });
  assert.equal(await page.evaluate('undefined'), undefined);
  assert.equal(await button.ariaSnapshot(), '- button "Save"');
  await assert.rejects(page.locator('i').textContent(), /matched multiple elements/);
  await assert.rejects(page.textContent('missing', { timeout: 50 }), /Timeout 50ms exceeded/);
  await assert.rejects(page.evaluate(() => { throw new Error('page error'); }), /page error/);
  assert.equal(await page.goto(base + '/form#hash'), null);
  assert.equal(page.url(), base + '/form#hash');
  await page.close();
  await assert.rejects(page.title(), /Page is closed/);
  const blank = await context.newPage();
  assert.equal(await blank.title(), '');
  await context.close();
  await assert.rejects(blank.title(), /Page is closed/);
  await browser.close();
});
