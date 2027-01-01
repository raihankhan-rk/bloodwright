import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';

const errorText = ({ stack, message, value }) => stack || message || value;

/** The name that Bloodwright prints for a test: its project, file and titles. */
export function testName(test) {
  const [, project, , ...titles] = test.titlePath();
  return (project ? '[' + project + '] ' : '') + [relative(process.cwd(), test.entry.file), ...titles].join(' › ');
}

/** Failures, and how many tests passed, failed and were skipped. */
export function createReporter({ durations }) {
  let suite;
  return {
    preprocess() {},
    onBegin(_config, root) { suite = root; },
    onTestBegin() {},
    onTestEnd() {},
    onError(error) { console.error(errorText(error)); },
    onEnd({ status }) {
      const counts = { passed: 0, failed: 0, skipped: 0 };
      for (const test of suite?.allTests() ?? []) {
        const outcome = { skipped: 'skipped', unexpected: 'failed' }[test.outcome()] ?? 'passed';
        counts[outcome]++;
        const duration = test.results.reduce((sum, result) => sum + result.duration, 0);
        const line = { passed: 'PASS ', failed: 'FAIL ', skipped: 'SKIP ' }[outcome] + testName(test) + (durations ? ' (' + duration + ' ms)' : '');
        if (outcome === 'failed') {
          const { errors, status } = test.results.findLast(result => result.errors.length) ?? test.results.at(-1);
          console.error([line, ...errors.length ? errors.map(errorText) : [
            'Expected to ' + (test.expectedStatus === 'failed' ? 'fail' : 'be skipped') + ', but ' + status + '.']].join('\n'));
        } else if (durations) console.log(line);
      }
      if (suite) console.log(counts.passed + ' passed, ' + counts.failed + ' failed, ' + counts.skipped + ' skipped');
      return { ...counts, status };
    },
  };
}

/** The ids of the tests that failed or did not run last time, or undefined without a last run. */
export async function readLastFailed(path) {
  try { return new Set(JSON.parse(await readFile(path, 'utf8')).failedTests); }
  catch { return undefined; }
}

const didNotRun = test => test.outcome() === 'skipped' && !test.results.some(({ status }) => status === 'interrupted')
  && (!test.results.length || test.expectedStatus !== 'skipped');

export async function writeLastRun(path, status, tests) {
  const failedTests = tests.filter(test => !test.ok() || didNotRun(test)).map(({ id }) => id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ status, failedTests }, undefined, 2));
}
