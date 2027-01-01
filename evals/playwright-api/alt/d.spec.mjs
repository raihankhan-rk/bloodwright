import { P } from '../h.mjs';
const show = (id, fn) => P('D.' + id, async f => { const v = await fn(f); throw new Error('VAL ' + JSON.stringify(v ?? null)); });
const go = (page, d) => setTimeout(() => page.evaluate(() => { location.href = '/b'; }).catch(() => {}), d);
for (const [n, m] of [['glob', '**/b'], ['re', /\/b$/], ['fn', u => u.pathname === '/b']]) show('nav-' + n, async ({ page, S }) => { await page.goto(S + '/a'); go(page, 100); await page.waitForURL(m, { timeout: 4000 }); return page.url(); });
show('link', async ({ page, S }) => { await page.goto(S + '/a'); await page.evaluate(() => { document.body.innerHTML = '<a href="/b">x</a>'; }); await page.click('a'); await page.waitForURL('**/b', { timeout: 4000 }); return page.url(); });
show('push', async ({ page, S }) => { await page.goto(S + '/a'); setTimeout(() => page.evaluate(() => history.pushState({}, '', '/b')), 100); await page.waitForURL('**/b', { timeout: 4000 }); return page.url(); });
show('events', async ({ page, S }) => { await page.goto(S + '/a'); const l = []; for (const e of ['framenavigated', 'load', 'domcontentloaded']) page.on(e, () => l.push(e)); go(page, 50); await new Promise(r => setTimeout(r, 1500)); return [l, page.url()]; });
