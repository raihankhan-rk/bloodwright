import assert from 'node:assert/strict';
import { test } from './server.mjs';

test.use({ reuseContext: true });
for (const n of [1, 2, 3]) {
  test('a reused context starts clean ' + n, async ({ context, page, url }) => {
    assert.equal(context.pages().length, 1);
    assert.deepEqual(await context.cookies(), []);
    await page.goto(url + '/a');
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, 'left' in window]),
      [0, 0, false]);
    await context.addInitScript(() => { window.left = 1; });
    await context.addCookies([{ name: 'a', value: '1', url }]);
    await page.evaluate(() => { localStorage.setItem('a', 1); sessionStorage.setItem('a', 1); });
    await context.newPage();
  });
}
