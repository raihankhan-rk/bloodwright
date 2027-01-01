// Playwright settings `bloodwright test` does not implement. A setting that could change which tests run or
// whether they pass is an error. One that only changes reports or output files is a warning.
// Each value is the setting's Playwright default, which needs neither.
const isDefault = (value, fallback) => value === undefined || value === fallback
  || Array.isArray(fallback) && Array.isArray(value) && !value.length;

const shared = { repeatEach: 1, respectGitIgnore: false };
const errors = {
  config: { ...shared, build: undefined, failOnFlakyTests: false, globalSetup: undefined, globalTeardown: undefined, globalTimeout: 0,
    maxFailures: 0, retryStrategy: undefined, shard: null, tag: [], tsconfig: undefined },
  project: { ...shared, dependencies: [], teardown: undefined, webServer: undefined, workers: undefined },
  expect: { toPass: undefined, toMatchAriaSnapshot: undefined },
  webServer: { ignoreHTTPSErrors: false, wait: undefined },
};
const artifacts = { ignoreSnapshots: false };
const warnings = {
  config: { ...artifacts, captureGitInfo: undefined, preserveOutput: undefined, quiet: false,
    reporter: undefined, reportSlowTests: null, updateSnapshots: undefined, updateSourceMethod: undefined },
  project: artifacts,
  expect: { toHaveScreenshot: undefined, toMatchSnapshot: undefined },
  webServer: { gracefulShutdown: undefined, name: undefined, stderr: 'pipe', stdout: 'ignore' },
};

function unsupported(table, settings, prefix) {
  return Object.keys(table).filter(key => !isDefault(settings?.[key], table[key])).map(key => prefix + key);
}

/** Throws for settings that could change a result, and returns the ones that only change output. */
export function checkSettings(config, projects) {
  const check = table => [...new Set([
    ...unsupported(table.config, config, ''),
    ...unsupported(table.expect, config.expect, 'expect.'),
    ...[config.webServer ?? []].flat().flatMap(server => unsupported(table.webServer, server, 'webServer.')),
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
