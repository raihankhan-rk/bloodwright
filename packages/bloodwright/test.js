import { chromium as testChromium, test as base } from '@playwright/test';
import { launch, withBloodwright } from './launch.js';

export * from '@playwright/test';
export const chromium = withBloodwright(testChromium);

// Launches through the runner's own `playwright` so tracing, screenshots, and `use` options keep applying.
export const test = base.extend({
  bloodwright: [{}, { option: true, scope: 'worker' }],
  proxy: [async ({ contextOptions, launchOptions, bloodwright }, use) => {
    await use(contextOptions.proxy ?? bloodwright.proxy ?? launchOptions.proxy);
  }, { option: true }],
  browser: [async ({ playwright, browserName, headless, channel, launchOptions, connectOptions, bloodwright }, use) => {
    let browser;
    if (connectOptions) {
      browser = await playwright[browserName].connect(connectOptions.wsEndpoint, {
        ...connectOptions,
        launchOptions: { ...launchOptions, headless, channel },
      });
    } else if (browserName !== 'chromium') {
      browser = await playwright[browserName].launch();
    } else {
      const options = { ...launchOptions, ...bloodwright, headless };
      if (channel !== undefined) options.channel = channel;
      browser = await launch(playwright.chromium, options, { contextProxy: false });
    }
    await use(browser);
    await browser.close({ reason: 'Test ended.' });
  }, { scope: 'worker', timeout: 0 }],
});

export default test;
