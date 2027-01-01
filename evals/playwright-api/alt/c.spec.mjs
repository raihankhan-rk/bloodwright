import { test } from '@playwright/test'; import { P } from '../h.mjs';
const show = (id, fn) => P('C.' + id, async f => { const v = await fn(f); throw new Error('VAL ' + JSON.stringify(v ?? null)); });
test.describe('g', () => { test.use({ viewport: { width: 444, height: 300 } }); show('use-in-describe', ({ page }) => page.evaluate(() => innerWidth)); });
show('waitForURL', async ({ page, S }) => { await page.goto(S + '/a'); setTimeout(() => page.evaluate(() => { location.href = '/b'; }).catch(() => {}), 100); await page.waitForURL('**/b', { timeout: 3000 }); return page.url(); });
show('waitForURL-re', async ({ page, S }) => { await page.goto(S + '/b'); await page.waitForURL(/b$/); await page.waitForURL(u => u.pathname === '/b'); return 1; });
show('waitForURL-timeout', async ({ page, S }) => { await page.goto(S + '/b'); const t = Date.now(); await page.waitForURL('**/zz', { timeout: 200 }).catch(() => {}); return Date.now() - t < 2000; });
show('evaluate', async ({ page }) => page.evaluate(({ a }) => ({ d: a, m: [1, undefined], n: NaN }), { a: 1 }));
show('evaluate-date', async ({ page }) => page.evaluate(() => new Date(0))); show('evaluate-map', async ({ page }) => page.evaluate(d => d instanceof Date, new Date(0)));
show('evaluate-nonserializable', async ({ page }) => page.evaluate(() => window).then(() => 'ok'));
