import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { access, copyFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { availableParallelism, release, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import manifest from '../packages/bloodwright/package.json' with { type: 'json' };
import { sampleMemory } from './memory.mjs';

const sdk = fileURLToPath(new URL('../packages/bloodwright/', import.meta.url));
const requireFromSdk = createRequire(join(sdk, 'package.json'));
const timeout = 15_000;
const arms = ['Bloodwright (direct CDP)', 'Stock Playwright'];
const quadrants = [
  { task: 'Small', steps: 2, page: 'Light', cards: 6 },
  { task: 'Small', steps: 2, page: 'Heavy', cards: 750 },
  { task: 'Long', steps: 20, page: 'Light', cards: 6 },
  { task: 'Long', steps: 20, page: 'Heavy', cards: 750 },
];

/** @typedef {(typeof quadrants)[number]} Quadrant */
/** @typedef {{ arm: string, quadrant: Quadrant, url: string, executablePath: string, directEntry: string }} Request */
/** @typedef {Awaited<ReturnType<typeof measure>>} Measurement */
/** @typedef {{ measurement?: Measurement, error?: string }} Response */

/** @param {string} name */
async function findChrome(name) {
  const candidates = name.includes('/') ? [resolve(name)]
    : (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => resolve(dir, name));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) return candidate;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error
        && ['ENOENT', 'ENOTDIR', 'EACCES'].includes(String(error.code)))) throw error;
    }
  }
  throw new Error('Chrome executable not found; set BLOODWRIGHT_BENCH_CHROME');
}

/** @param {number} cards */
function fixturePage(cards) {
  const catalog = Array.from({ length: cards }, (_, index) => {
    const item = index + 1;
    return `<article><h2>Card ${item}</h2><a href="/item/${item}">Details ${item}</a>
      <img src="/media/${item}.svg" alt="Preview ${item}" width="32" height="24"></article>`;
  }).join('');
  return `<!doctype html><html lang="en"><title>Fused benchmark</title>
    <style>body{font:16px system-ui} #catalog{display:grid;grid-template-columns:repeat(5,1fr)} h2{font-size:16px}</style>
    <main><h1>Commit items</h1>
      <label>Item name <input id="item"></label><button id="commit">Commit item</button>
      <output id="state">Ready</output>
      <section id="catalog" aria-label="Catalog">${catalog}</section>
    </main>
    <script>
      window.commits = [];
      const input = document.querySelector('#item');
      document.querySelector('#commit').addEventListener('click', () => {
        window.commits.push(input.value);
        document.querySelector('#state').textContent = 'Committed ' + window.commits.length + ': ' + input.value;
      });
    </script></html>`;
}

async function startFixture() {
  const pages = new Map(quadrants.map(({ page, cards }) => ['/' + page.toLowerCase(), fixturePage(cards)]));
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    const html = pages.get(path);
    if (html) return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    if (/^\/media\/\d+\.svg$/.test(path)) {
      return response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="teal"/></svg>',
      );
    }
    response.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string', 'Expected a TCP fixture address');
  return {
    origin: 'http://127.0.0.1:' + address.port,
    close: () => new Promise((done, reject) => server.close(error => error ? reject(error) : done(undefined))),
  };
}

/** @param {number} steps */
function task(steps) {
  const items = Array.from({ length: steps / 2 }, (_, index) => 'item-' + (index + 1));
  /** @type {({ action: 'fill', target: string, value: string } | { action: 'click', target: string })[]} */
  const actions = items.flatMap(value => [{ action: 'fill', target: '#item', value }, { action: 'click', target: '#commit' }]);
  return { items, actions };
}

/** @param {Request} request */
async function measure({ arm, quadrant, url, executablePath, directEntry }) {
  const { items, actions } = task(quadrant.steps);
  const heavy = quadrant.page === 'Heavy';
  const direct = arm === arms[0];
  const bloodwright = direct
    ? /** @type {typeof import('../packages/bloodwright/session.js')} */ (await import(pathToFileURL(directEntry).href))
    : undefined;
  const playwright = direct
    ? undefined : /** @type {typeof import('../packages/bloodwright/compat.js')} */ (requireFromSdk('playwright'));
  const controller = new AbortController();
  let peakPssMiB = 0;
  async function sample() {
    const memory = await sampleMemory(process.pid);
    assert(memory.processCount > 0, 'No readable PSS samples');
    peakPssMiB = Math.max(peakPssMiB, memory.pssMiB);
  }
  const sampling = (async () => {
    while (!controller.signal.aborted) {
      await delay(50, undefined, { signal: controller.signal }).catch(error => {
        if (!controller.signal.aborted) throw error;
      });
      if (!controller.signal.aborted) await sample();
    }
  })();
  void sampling.catch(() => {});

  let close;
  let verify;
  let lastSnapshot = '';
  let payloadBytes = 0;
  let roundTrips = 0;
  /** @param {string} text */
  function snapshot(text) {
    lastSnapshot = text;
    payloadBytes += Buffer.byteLength(text, 'utf8');
  }
  const started = performance.now();
  try {
    if (bloodwright) {
      const manager = new bloodwright.SessionManager({ idleTimeoutMs: 0 });
      close = () => manager.closeAll();
      verify = async () => (await manager.eval({ expression: 'window.commits' })).value;
      const budget = heavy ? { maxNodes: 80 } : {};
      const opened = await manager.open({
        url, executablePath, engine: 'chromium', timeout, blockMedia: heavy, snapshot: 'full', ...budget,
      });
      ++roundTrips;
      assert(opened.snapshot, opened.snapshotError);
      if (heavy) assert.equal(opened.snapshot.truncated, true);
      snapshot(opened.snapshot.text);
      const observation = /** @type {const} */ ({ snapshot: 'diff', ...budget });
      if (quadrant.task === 'Small') {
        for (const step of actions) {
          const result = step.action === 'fill'
            ? await manager.fill({ target: step.target, value: step.value, ...observation, timeout })
            : await manager.click({ target: step.target, ...observation, timeout });
          ++roundTrips;
          assert(result.snapshot, result.snapshotError);
          assert.equal(result.snapshot.isDiff, true);
          snapshot(result.snapshot.text);
        }
      } else {
        for (let index = 0; index < actions.length; index += 10) {
          const steps = actions.slice(index, index + 10);
          const result = await manager.batch('default', { steps, ...observation, timeout });
          ++roundTrips;
          assert.equal(result.stepsCompleted, steps.length, result.error);
          assert(result.snapshot, result.snapshotError);
          assert.equal(result.snapshot.isDiff, true);
          snapshot(result.snapshot.text);
          const completed = (index + steps.length) / 2;
          assert(lastSnapshot.includes('Committed ' + completed + ': ' + items[completed - 1]));
        }
      }
    } else {
      assert(playwright);
      const browser = await playwright.chromium.launch({ executablePath, headless: true, timeout });
      close = () => browser.close();
      const page = await browser.newPage({ viewport: null });
      verify = () => page.evaluate('window.commits');
      await page.goto(url, { timeout });
      const body = page.locator('body');
      snapshot(await body.ariaSnapshot({ timeout }));
      roundTrips += 2;
      for (const step of actions) {
        const locator = page.locator(step.target);
        if (step.action === 'fill') await locator.fill(step.value, { timeout });
        else await locator.click({ timeout });
        snapshot(await body.ariaSnapshot({ timeout }));
        roundTrips += 2;
      }
    }
    const wallMs = performance.now() - started;
    await sample();
    controller.abort();
    await sampling;
    assert(lastSnapshot.includes('Committed ' + items.length + ': ' + items.at(-1)));
    assert.deepEqual(await verify(), items);
    return { wallMs, peakPssMiB, roundTrips, payloadKiB: payloadBytes / 1024 };
  } finally {
    controller.abort();
    try {
      await sampling;
    } finally {
      await close?.();
    }
  }
}

/** @param {Request} request @returns {Promise<Measurement>} */
function runTrial(request) {
  return new Promise((resolve, reject) => {
    const worker = fork(new URL(import.meta.url), { execArgv: [] });
    /** @type {Response | undefined} */
    let response;
    worker.once('message', message => { response = /** @type {Response} */ (message); });
    worker.once('error', reject);
    worker.once('close', (code, signal) => {
      if (code === 0 && response?.measurement) resolve(response.measurement);
      else reject(new Error(response?.error ?? `Worker exited with ${signal ?? code}`));
    });
    worker.send(request, error => { if (error) reject(error); });
  });
}

/** @param {number[]} values */
function median(values) {
  values.sort((a, b) => a - b);
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2;
}

async function main() {
  const { values } = parseArgs({ options: { runs: { type: 'string', default: '3' }, json: { type: 'string' } } });
  const runs = Number(values.runs);
  if (!/^\d+$/.test(values.runs) || !Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer');
  if (process.platform !== 'linux') throw new Error('This benchmark requires Linux /proc');
  const executablePath = await findChrome(process.env.BLOODWRIGHT_BENCH_CHROME ?? 'google-chrome');
  const { stdout } = await promisify(execFile)(executablePath, ['--version']);
  const versions = {
    chrome: stdout.trim(), executablePath, playwright: requireFromSdk('playwright/package.json').version,
    node: process.version, kernel: release(), cpus: availableParallelism(),
  };
  const trials = [];
  const isolated = await mkdtemp(join(tmpdir(), 'bw-fused-bench-'));
  try {
    await Promise.all(['package.json', ...manifest.files].map(file => copyFile(join(sdk, file), join(isolated, file))));
    const directEntry = join(isolated, 'session.js');
    assert.throws(() => createRequire(directEntry).resolve('playwright'), { code: 'MODULE_NOT_FOUND' },
      'Bloodwright must run without the optional Playwright peer for this comparison');
    const fixture = await startFixture();
    try {
      for (let run = 1; run <= runs; run++) {
        const order = run % 2 ? arms : [...arms].reverse();
        for (const quadrant of quadrants) {
          const url = fixture.origin + '/' + quadrant.page.toLowerCase();
          for (const arm of order) {
            const measurement = await runTrial({ arm, quadrant, url, executablePath, directEntry })
              .catch(error => { throw new Error(`${quadrant.task} × ${quadrant.page}, ${arm}, run ${run}: ${error.message}`); });
            trials.push({ run, arm, ...quadrant, ...measurement });
          }
        }
      }
    } finally {
      await fixture.close();
    }
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
  console.log(`${versions.chrome} · Playwright ${versions.playwright} · Node ${versions.node} · ${runs} alternating runs per arm`);
  console.log('| Task × Page | Arm | Wall time (ms) | Peak PSS (MiB) | Round trips | Snapshot payload (KiB) |');
  console.log('| --- | --- | ---: | ---: | ---: | ---: |');
  for (const { task, page } of quadrants) {
    for (const arm of arms) {
      const group = trials.filter(row => row.task === task && row.page === page && row.arm === arm);
      const metrics = (/** @type {const} */ (['wallMs', 'peakPssMiB', 'roundTrips', 'payloadKiB']))
        .map(key => median(group.map(row => row[key])).toFixed(key === 'roundTrips' ? 0 : 2));
      console.log(`| ${task} × ${page} | ${arm} | ${metrics.join(' | ')} |`);
    }
  }
  if (values.json) await writeFile(values.json, JSON.stringify({ versions, trials }, null, 2) + '\n');
}

if (process.send) {
  process.once('message', async (/** @type {Request} */ request) => {
    let response;
    try {
      response = { measurement: await measure(request) };
    } catch (error) {
      response = { error: error instanceof Error ? error.stack : String(error) };
    }
    process.send?.(response, () => process.disconnect?.());
  });
} else {
  await main();
}
