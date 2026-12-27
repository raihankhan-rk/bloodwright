import { expect, test } from 'bloodwright-core/test';

test.use({ launchOptions: { proxy: { server: process.env.BLOODWRIGHT_RUNNER_PROXY_URL, username: 'user', password: 'pass' } } });

test('applies to the default context fixture with credentials', async ({ page }) => {
  await page.goto('http://proxied.invalid/');
  await expect(page.getByRole('heading')).toHaveText('Proxied user:pass');
});
