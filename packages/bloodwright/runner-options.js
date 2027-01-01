// Playwright settings `bloodwright test` does not implement. A setting that could change which tests run or
// whether they pass is an error. One that only changes reports or output files is a warning.
// Each value is the setting's Playwright default, which needs neither.
const isDefault = (value, fallback) => value === undefined || value === fallback
  || Array.isArray(fallback) && Array.isArray(value) && !value.length;

const shared = { repeatEach: 1, respectGitIgnore: false };
// Browser context options that have no effect yet, under `use`, `use.contextOptions` and browser.newContext().
const context = { acceptDownloads: true, bypassCSP: false, clientCertificates: [], contrast: null, forcedColors: null,
  locateOnlyVisible: false, proxy: undefined, serviceWorkers: 'allow' };
const contextOutput = { logger: undefined, recordHar: undefined, recordVideo: undefined };
const errors = {
  use: { ...context, actionTimeout: 0, browserName: 'chromium', connectOptions: undefined, defaultBrowserType: 'chromium',
    reuseContext: false, testIdAttribute: 'data-testid' },
  launch: { proxy: undefined, slowMo: 0 },
  config: { ...shared, build: undefined, failOnFlakyTests: false, globalSetup: undefined, globalTeardown: undefined, globalTimeout: 0,
    maxFailures: 0, retryStrategy: undefined, shard: null, tag: [], tsconfig: undefined },
  project: { ...shared, dependencies: [], teardown: undefined, webServer: undefined, workers: undefined },
  expect: { toMatchAriaSnapshot: undefined },
  webServer: { ignoreHTTPSErrors: false, wait: undefined },
};
const artifacts = { ignoreSnapshots: false, metadata: undefined, outputDir: undefined, snapshotDir: undefined, snapshotPathTemplate: undefined };
const warnings = {
  use: { screenshot: 'off', trace: 'off', video: 'off' },
  launch: { artifactsDir: undefined, downloadsPath: undefined, handleSIGHUP: undefined, handleSIGINT: undefined, handleSIGTERM: undefined,
    logger: undefined, tracesDir: undefined },
  config: { ...artifacts, captureGitInfo: undefined, name: undefined, preserveOutput: undefined, quiet: false,
    reporter: undefined, reportSlowTests: null, updateSnapshots: undefined, updateSourceMethod: undefined },
  project: artifacts,
  expect: { toHaveScreenshot: undefined, toMatchSnapshot: undefined },
  webServer: { gracefulShutdown: undefined, name: undefined, stderr: 'pipe', stdout: 'ignore' },
};

function unsupported(table, settings, prefix) {
  return Object.keys(table).filter(key => !isDefault(settings?.[key], table[key])).map(key => prefix + key);
}

const launchKeys = ['args', 'channel', 'chromiumSandbox', 'env', 'executablePath', 'ignoreDefaultArgs', 'timeout'];

/** The launchOptions and channel of `use` that the browser launcher takes. */
export function launchSettings({ channel, launchOptions = {} } = {}) {
  const picked = Object.fromEntries(launchKeys.filter(key => launchOptions[key] !== undefined).map(key => [key, launchOptions[key]]));
  return channel === undefined ? picked : { ...picked, channel };
}

export function checkContextOptions(options) {
  const failed = unsupported({ ...context, ...contextOutput }, options, '');
  if (failed.length) throw new Error('Unsupported browser context options: ' + failed.join(', '));
}

const configOnly = { contextOptions: undefined };
const warned = new Set();

/**
 * Validates the launchOptions of a file-level `test.use()`, the same way checkSettings validates the config's.
 * Throws for options that could change a result, warns for ones that only change output.
 */
export function checkFileLaunchOptions(launchOptions) {
  const failed = unsupported(errors.launch, launchOptions, 'launchOptions.');
  if (failed.length) {
    throw new Error('bloodwright test does not support these test.use() options: ' + failed.join(', ')
      + '. Remove them, or run the suite with playwright test.');
  }
  for (const key of unsupported(warnings.launch, launchOptions, '')) {
    if (!warned.has(key)) console.warn('bloodwright test ignores this test.use() launch option: ' + key);
    warned.add(key);
  }
}

/** Whether `test.use()` can go on without a known option it cannot apply. Undefined when the option is not one of those. */
export function canIgnoreUse(key, value) {
  const table = [errors.use, configOnly, warnings.use].find(table => Object.hasOwn(table, key));
  if (!table) return;
  if (isDefault(value, table[key])) return true;
  if (table !== warnings.use) return false;
  if (!warned.has(key)) console.warn('bloodwright test ignores this test.use() option: ' + key);
  warned.add(key);
  return true;
}

/** Throws for settings that could change a result, and returns the ones that only change output. */
export function checkSettings(config, projects) {
  const check = table => [...new Set([
    ...unsupported(table.config, config, ''),
    ...unsupported(table.expect, config.expect, 'expect.'),
    ...[config.webServer ?? []].flat().flatMap(server => unsupported(table.webServer, server, 'webServer.')),
    ...projects.flatMap(({ use }) => [
      ...unsupported(table.use, use, 'use.'),
      ...unsupported({ ...context, ...contextOutput }, table === errors ? use?.contextOptions : undefined, 'use.contextOptions.'),
      ...unsupported(table.launch, use?.launchOptions, 'use.launchOptions.'),
    ]),
    ...projects.flatMap(project => [
      ...unsupported(table.project, project, 'project.'),
      ...unsupported(table.expect, project.expect, 'project.expect.'),
    ]),
  ])];
  const failed = check(errors);
  if (failed.length) {
    throw new Error('bloodwright test does not support these config settings: ' + failed.join(', ')
      + '. Remove them, or run the suite with playwright test.');
  }
  return check(warnings);
}
