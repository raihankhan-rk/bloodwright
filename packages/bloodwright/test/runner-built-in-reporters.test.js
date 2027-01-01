import { parity } from './fixtures/parity.js';

const files = {
  'a.spec.ts': `
    test('passes', { tag: '@fast' }, async () => {
      log('passes');
      console.log('printed');
      await test.step('outer', () => test.step('inner', () => {}));
    });
    test.describe('group', () => {
      test('fails', async () => {
        await test.step('broken step', () => { throw new Error('wrong <value> & "more"'); });
      });
      test('flaky', ({}, info) => { if (!info.retry) throw new Error('first try'); });
    });
    test('skipped', { annotation: { type: 'issue', description: '42' } }, () => { test.skip(true, 'later'); });
    test('should fail', () => { test.fail(); });
    test('attaches', async ({}, info) => {
      await info.attach('note', { body: 'some text' });
      throw new Error('with attachment');
    });`,
  'b.spec.ts': `test('other file', () => { console.error('to stderr'); });`,
};
const config = reporter => `{ retries: 1, projects: [{ name: 'one' }], reporter: ${JSON.stringify(reporter)} }`;
// Playwright also attaches error-context.md to failures, which Bloodwright does not.
const check = (title, reporter, options) => parity(title, files, { code: 1, prints: true, config: config(reporter), ...options,
  env: { PLAYWRIGHT_NO_COPY_PROMPT: '1', ...options?.env } });

for (const name of ['list', 'line', 'dot', 'failures', 'github', 'null', 'json', 'junit']) check('the ' + name + ' reporter', name);
check('list prints steps and failures inline', [['list', { printSteps: true, printFailuresInline: true }]]);
check('json and junit write files', [['json', { outputFile: 'out/report.json' }], ['junit', { outputFile: 'out/report.xml', includeRetries: true }]],
  { outputs: ['out/report.json', 'out/report.xml'] });
check('reporters read their output from the environment', 'json', { env: { PLAYWRIGHT_JSON_OUTPUT_NAME: 'env.json' }, outputs: ['env.json'] });
check('--reporter replaces the reporters of the config', 'json', { args: ['--reporter=dot,junit'], env: { PLAYWRIGHT_JUNIT_OUTPUT_FILE: 'env.xml' }, outputs: ['env.xml'] });
check('--add-reporter adds to them', 'dot', { args: ['--add-reporter', 'json'] });
check('--list prints the tests', 'list', { code: 0, args: ['--list'], mayBeEmpty: true });
check('--quiet hides output', 'list', { args: ['--quiet'] });
