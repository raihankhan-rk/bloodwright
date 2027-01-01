import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { dirname, relative, resolve } from 'node:path';
import { Suite } from './runner-suite.js';
import { serializeError } from './runner-test-info.js';

const errorText = ({ stack, message, value }) => stack || message || value;

/** The name that Bloodwright prints for a test: its project, file and titles. */
export function testName(test) {
  const [, project, , ...titles] = test.titlePath();
  return (project ? '[' + project + '] ' : '') + [relative(process.cwd(), test.entry.file), ...titles].join(' › ');
}

const reporting = new AsyncLocalStorage();
/** Whether the running code is a reporter, whose output is not the output of a test. */
export const isReporting = () => reporting.getStore() === true;

const builtIn = ['blob', 'perfetto', 'dot', 'failures', 'line', 'list', 'github', 'json', 'junit', 'null', 'html'];

/** Calls every configured reporter. An error in one fails the run but does not stop the others. */
class Reporters {
  #config;
  #reporters;
  #summary;
  #waiting = [];
  #hasErrors = false;
  #startTime = new Date();
  #start = performance.now();

  constructor(config, reporters, summary) {
    this.#config = config;
    this.#reporters = reporters;
    this.#summary = summary;
  }

  hasErrors() { return this.#hasErrors; }

  #call(method, args, redispatches = true) {
    for (const reporter of this.#reporters) {
      try { reporting.run(true, () => reporter[method]?.(...args)); }
      catch (error) { this.#fail(error, redispatches); }
    }
  }
  async #wait(method, args, handle) {
    for (const reporter of this.#reporters) {
      try {
        const result = await reporting.run(true, () => reporter[method]?.(...args));
        handle?.(result);
      } catch (error) { this.#fail(error); }
    }
  }
  #fail(error, redispatches = true) {
    this.#hasErrors = true;
    if (redispatches) this.onError(serializeError(error));
  }
  /** Holds events back until reporters know the tests. */
  #later(method, args) {
    if (this.#waiting) this.#waiting.push([method, args]);
    else this.#call(method, args, method !== 'onError');
  }

  async preprocess(params) {
    for (const reporter of this.#reporters) await reporting.run(true, () => reporter.preprocess?.(params));
  }
  onBegin(config, suite) {
    this.#summary?.onBegin(config, suite);
    this.#call('onBegin', [config, suite]);
    const waiting = this.#waiting;
    this.#waiting = undefined;
    for (const [method, args] of waiting) this.#later(method, args);
  }
  onTestBegin(...args) { this.#call('onTestBegin', args); }
  onTestEnd(...args) { this.#call('onTestEnd', args); }
  onStepBegin(...args) { this.#call('onStepBegin', args); }
  onStepEnd(...args) { this.#call('onStepEnd', args); }
  onStdOut(...args) { this.#later('onStdOut', args); }
  onStdErr(...args) { this.#later('onStdErr', args); }
  onError(...args) {
    this.#summary?.onError(...args);
    this.#later('onError', args);
  }
  async onEnd({ status }) {
    if (this.#waiting) this.onBegin(this.#config, new Suite('', 'root'));
    const result = { status, startTime: this.#startTime, duration: performance.now() - this.#start };
    await this.#wait('onEnd', [result], changed => { if (changed?.status) result.status = changed.status; });
    if (this.#hasErrors && result.status === 'passed') result.status = 'failed';
    return this.#summary.onEnd(result);
  }
  onExit() { return this.#wait('onExit', []); }
}

/** The reporters of the config, and Bloodwright's summary when none of them prints. `isCustom` tells whether any needs events. */
export async function createReporters({ config }, { durations, load }) {
  const names = config.reporter.filter(([name]) => !builtIn.includes(name));
  if (process.env.PW_TEST_REPORTER && !builtIn.includes(process.env.PW_TEST_REPORTER)) names.push([process.env.PW_TEST_REPORTER]);
  const reporters = [];
  for (const [name, options] of names) {
    const Reporter = await load(resolve(config.rootDir, name));
    reporters.push(reporting.run(true, () => new Reporter({ ...options })));
  }
  const isPrinting = reporters.some(reporter => reporting.run(true, () => reporter.printsToStdio?.() ?? true));
  return { reporter: new Reporters(config, reporters, createSummary({ durations, isSilent: isPrinting && !durations })), isCustom: reporters.length > 0 };
}

/** Failures, and how many tests passed, failed and were skipped. */
function createSummary({ durations, isSilent }) {
  let suite;
  const console = isSilent ? { log() {}, error() {} } : globalThis.console;
  return {
    onBegin(_config, root) { suite = root; },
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
