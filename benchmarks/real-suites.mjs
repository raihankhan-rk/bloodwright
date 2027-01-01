import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { availableParallelism, release, totalmem } from 'node:os';
import { join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = 'Usage: node benchmarks/real-suites.mjs --root <dir from real-suites-setup.sh> --browser <chrome>'
  + ' [--baseline <other bloodwright checkout>] [--runs 5] [--workers 2] [--suite <id> ...] [--json <path>]';
const here = resolve(fileURLToPath(import.meta.url), '../..');

const suites = [
  { id: 'todomvc', title: 'Playwright TodoMVC', cwd: 'playwright/examples/todomvc', config: 'playwright.audit.config.mjs' },
  { id: 'mermaid-json-fold', title: 'Mermaid JSON-fold', cwd: 'mermaid', config: 'e2e/dom/playwright.audit.config.ts', spec: 'e2e/dom/json-fold.spec.ts' },
  { id: 'mermaid-dom', title: 'Mermaid full DOM', cwd: 'mermaid', config: 'e2e/dom/playwright.audit.config.ts' },
  { id: 'astro-alpine', title: 'Astro Alpine', cwd: 'astro/packages/integrations/alpinejs', config: 'playwright.audit.config.mjs' },
  { id: 'sveltekit-hash', title: 'SvelteKit hash routing', cwd: 'kit/packages/kit/test/apps/hash-based-routing', config: 'playwright.audit.config.js' },
  { id: 'sveltekit-node', title: 'SvelteKit adapter-node', cwd: 'kit/packages/adapter-node/test/apps/basic', config: 'playwright.audit.config.js' },
];

/** The ids of passed tests, as `[project] › file › title`, from either runner's output. @param {string} output */
export function passedTests(output) {
  const ids = [];
  // eslint-disable-next-line no-control-regex
  for (const line of output.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
    const stock = /^\s+✓\s+\d+ (.+?) \([\d.]+(?:ms|s|m)\)$/.exec(line);
    const direct = /^PASS (.+) \(\d+ ms\)$/.exec(line);
    if (stock) ids.push(stock[1].replace(/:\d+:\d+(?= › )/, ''));
    else if (direct) ids.push(direct[1]);
  }
  return ids.map(id => id.replace(/^(\[[^\]]*\]) › /, '$1 ')).sort();
}

/** @param {number[]} values */
const median = values => {
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** @template T @param {T[]} values @returns {T[]} */
function shuffled(values) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** @param {string[]} command @param {string} cwd @param {NodeJS.ProcessEnv} env */
async function time(command, cwd, env) {
  const started = performance.now();
  const child = spawn(command[0], command.slice(1), { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => { try { process.kill(-(/** @type {number} */ (child.pid)), 'SIGKILL'); } catch { /* already gone */ } };
  const timer = setTimeout(stop, 240_000);
  let stdout = '', stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  const exitCode = await new Promise(done => child.once('close', done));
  clearTimeout(timer);
  const wallMs = performance.now() - started;
  stop();
  return { wallMs, exitCode, stdout, stderr };
}

/** @param {string} directory */
function serve(directory) {
  const types = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
  const server = createServer((request, response) => {
    const path = normalize(new URL(request.url ?? '/', 'http://localhost').pathname);
    const file = join(directory, path.endsWith('/') ? path + 'index.html' : path);
    if (!existsSync(file)) { response.writeHead(404).end(); return; }
    response.setHeader('content-type', types[/** @type {keyof typeof types} */ (file.split('.').at(-1))] ?? 'application/octet-stream');
    createReadStream(file).pipe(response);
  });
  return new Promise((done, fail) => server.once('error', fail).listen(4173, '127.0.0.1', () => done(server)));
}

/** @param {string} checkout */
const commit = checkout => execFileSync('git', ['-C', checkout, 'describe', '--always', '--abbrev=40', '--dirty', '--exclude=*'], { encoding: 'utf8' }).trim();

async function main() {
  const { values } = parseArgs({ options: {
    root: { type: 'string' }, browser: { type: 'string' }, baseline: { type: 'string' }, runs: { type: 'string', default: '5' },
    workers: { type: 'string', default: '2' }, suite: { type: 'string', multiple: true }, json: { type: 'string' },
  } });
  const runs = Number(values.runs);
  const selected = suites.filter(({ id }) => !values.suite || values.suite.includes(id));
  if (!values.root || !values.browser || !Number.isInteger(runs) || runs < 1 || !selected.length) { console.error(usage); process.exit(2); }
  const root = resolve(values.root), browser = realpathSync(values.browser);
  const checkouts = { ...(values.baseline && { before: resolve(values.baseline) }), after: here };
  const stockCli = join(here, 'packages/bloodwright/node_modules/playwright/cli.js');
  const arms = [
    { name: 'stock', cli: stockCli, flags: [] },
    ...Object.entries(checkouts).flatMap(([name, checkout]) => ['', '--share-browser'].map(flag => ({
      name: name + (flag && '-shared'), cli: join(checkout, 'packages/bloodwright/cli.js'),
      flags: ['--durations', '--executable-path', browser, ...(flag ? [flag] : [])],
    }))),
  ];
  // A second run of the baseline. Its difference from the first is the noise that a real change has to exceed.
  const before = arms.find(({ name }) => name === 'before');
  if (before) arms.push({ ...before, name: 'before-again' });
  const comparisons = before ? [['before-again', 'before'], ['after', 'before'], ['after-shared', 'before-shared']] : [];
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, CHROME_PATH: browser, NODE_NO_WARNINGS: '1', FORCE_COLOR: '0',
    PATH: [resolve(process.execPath, '..'), join(root, 'pnpm/node_modules/.bin'), process.env.PATH].join(':') };
  delete env.CI;
  const mirror = await serve(join(root, 'todomvc-mirror'));
  const reports = [];
  try {
    for (const suite of selected) {
      const cwd = join(root, suite.cwd);
      /** @type {{ round: number, arm: string, wallMs: number }[]} */
      const trials = [];
      /** @type {string[] | undefined} */
      let expected;
      // One discarded run per arm warms file caches, and the stock one fixes the expected tests.
      for (let round = 0; round <= runs; round++) {
        // In a fixed order, each arm would always follow the same one and could inherit a bias from it.
        for (const arm of round ? shuffled(arms) : arms) {
          const { wallMs, exitCode, stdout, stderr } = await time([process.execPath, arm.cli, 'test', '-c', suite.config,
            ...(suite.spec ? [suite.spec] : []), '--workers', values.workers, ...arm.flags], cwd, env);
          const passed = passedTests(stdout);
          expected ??= passed;
          if (exitCode !== 0 || !passed.length || passed.join('\n') !== expected.join('\n')) {
            throw new Error(`${suite.id} ${arm.name} round ${round}: exit ${exitCode}, ${passed.length}/${expected.length} expected tests passed\n${stdout}\n${stderr}`);
          }
          if (round) trials.push({ round, arm: arm.name, wallMs: Math.round(wallMs * 10) / 10 });
          console.error(suite.id, round || 'warmup', arm.name, Math.round(wallMs) + ' ms');
        }
      }
      const walls = (/** @type {string} */ name) => trials.filter(trial => trial.arm === name).map(trial => trial.wallMs);
      const summary = arms.map(({ name }) => ({ arm: name, medianMs: median(walls(name)), minMs: Math.min(...walls(name)),
        maxMs: Math.max(...walls(name)), speedupVsStock: median(walls('stock')) / median(walls(name)) }));
      const changes = comparisons.map(([arm, baseline]) => {
        const baselines = new Map(trials.filter(trial => trial.arm === baseline).map(({ round, wallMs }) => [round, wallMs]));
        const ratios = trials.filter(trial => trial.arm === arm).map(({ round, wallMs }) => wallMs / (baselines.get(round) ?? NaN));
        return { arm, baseline, medianChange: median(ratios) - 1, slowerRounds: ratios.filter(ratio => ratio > 1).length };
      });
      reports.push({ id: suite.id, title: suite.title, commit: commit(cwd).replace('-dirty', ''), tests: expected, summary, changes, trials });
    }
  } finally { mirror.close(); }
  const report = {
    host: { node: process.version, kernel: release(), cpus: availableParallelism(), ramMiB: Math.round(totalmem() / 2 ** 20) },
    browser: { version: execFileSync(browser, ['--version'], { encoding: 'utf8' }).trim(),
      sha256: createHash('sha256').update(await readFile(browser)).digest('hex') },
    playwright: execFileSync(process.execPath, [stockCli, '--version'], { encoding: 'utf8' }).trim(),
    bloodwright: Object.fromEntries(Object.entries(checkouts).map(([name, checkout]) => [name, commit(checkout)])),
    runs, workers: Number(values.workers), retries: 0, suites: reports,
  };
  if (values.json) await writeFile(values.json, JSON.stringify(report, null, 2) + '\n');
  console.log(['| Suite | ' + arms.map(({ name }) => name).join(' | ') + ' |', '| --- |' + ' ---: |'.repeat(arms.length),
    ...reports.map(({ title, tests, summary }) => `| ${title} (${tests?.length}) | ` + summary.map(({ medianMs, minMs, maxMs, speedupVsStock }) =>
      `${Math.round(medianMs)} ms (${Math.round(minMs)}–${Math.round(maxMs)}), ${speedupVsStock.toFixed(2)}×`).join(' | ') + ' |')].join('\n'));
  if (comparisons.length) {
    console.log(['', '| Suite | ' + comparisons.map(pair => pair.join(' vs ')).join(' | ') + ' |', '| --- |' + ' ---: |'.repeat(comparisons.length),
      ...reports.map(({ title, changes }) => `| ${title} | ` + changes.map(({ medianChange, slowerRounds }) =>
        `${medianChange > 0 ? '+' : ''}${(medianChange * 100).toFixed(1)}%, slower in ${slowerRounds}/${runs}`).join(' | ') + ' |')].join('\n'));
  }
}

if (process.argv[1] && import.meta.url === new URL('file://' + realpathSync(process.argv[1])).href) await main();
