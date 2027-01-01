import { P } from '../h.mjs';
const show = (id, fn) => P('E.' + id, async f => { const v = await fn(f); throw new Error('VAL ' + JSON.stringify(v ?? null)); });
for (const s of ['button:has-text("foo")', 'div button:has-text("foo")', 'button:visible', 'text=foo', '//button', 'div >> button', ':text("foo")', 'button >> nth=0']) show(s, async ({ page }) => { await page.setContent('<div><button>foo</button><button>bar</button></div>'); return page.locator(s).count(); });
show('nested', async ({ page }) => { await page.setContent('<div><button>foo</button></div>'); return page.locator('div').locator('button:has-text("foo")').count(); });
