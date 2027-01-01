import { P } from '../h.mjs';
const show = (id, fn) => P('B.' + id, async f => { const v = await fn(f); throw new Error('VAL ' + JSON.stringify(v)); });
show('textContent-first', async ({ page }) => { await page.setContent('<p>1<p>2'); return page.textContent('p', { timeout: 1500 }); });
show('click-first', async ({ page }) => { await page.setContent('<button onclick="window.a=1">1</button><button onclick="window.a=2">2</button>'); await page.click('button', { timeout: 1500 }); return page.evaluate(() => window.a); });
show('strict', async ({ browser }) => { const c = await browser.newContext({ strictSelectors: true }); const p = await c.newPage(); await p.setContent('<p>1<p>2'); return p.textContent('p', { timeout: 1500 }); });
show('ctx.isMobile', async ({ browser }) => { const c = await browser.newContext({ locale: 'de-DE', userAgent: 'x', nonsense: 1 }); return 'no error'; });
