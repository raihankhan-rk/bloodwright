import assert from 'node:assert/strict';
import { execFileSync, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { availableParallelism, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { processChildren } from './memory.mjs';

// Linux + Python 3, installed package dependencies, Chrome and a built native driver.
// Run: node benchmarks/native-driver-bench.mjs [--chrome PATH] [--native PATH] [--output PATH]
const file = fileURLToPath(import.meta.url);
const repo = fileURLToPath(new URL('../', import.meta.url));
const pkg = join(repo, 'packages/bloodwright');
const require = createRequire(join(pkg, 'package.json'));
const arms = ['stock', 'direct', 'native'];
const sampleDelayMs = 30;
const timeout = 60_000;
const { values: options } = parseArgs({ options: {
  chrome: { type: 'string', default: process.env.BLOODWRIGHT_BENCH_CHROME ?? 'google-chrome' },
  native: { type: 'string', default: process.env.BLOODWRIGHT_NATIVE_BIN ?? join(repo, 'driver/build/bloodwright') },
  output: { type: 'string' },
  seed: { type: 'string', default: '7321' },
  smoke: { type: 'boolean' },
  worker: { type: 'string' },
} });
const native = resolve(options.native);

const fixture = `<!doctype html><meta charset=utf-8><title>Team Todos</title><link rel=icon href="data:,">
<h1>Team Todos</h1>
<form><label>New task <input id=task required></label><button id=add>Add task</button></form>
<ul aria-label="Tasks"><li>Review notes</li><li>Reply to team</li></ul>
<p id=summary>2 tasks</p>
<script>
  document.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const list = document.querySelector('ul');
    const item = document.createElement('li');
    item.textContent = document.querySelector('#task').value.trim();
    if (item.textContent) list.append(item);
    document.querySelector('#task').value = '';
    document.querySelector('#summary').textContent = list.children.length + ' tasks';
  });
</script>`;

// Own/reap Chrome descendants that detach from their original driver.
const supervisor = `
import ctypes, os, subprocess, sys
libc = ctypes.CDLL(None, use_errno=True)
if libc.prctl(36, 1, 0, 0, 0):
    raise OSError(ctypes.get_errno(), "PR_SET_CHILD_SUBREAPER")
worker = subprocess.Popen(sys.argv[1:], env={**os.environ, "BW_NATIVE_BENCH_SUBREAPER": str(os.getpid())})
while True:
    pid, status = os.waitpid(-1, 0)
    if pid == worker.pid:
        sys.exit(os.waitstatus_to_exitcode(status))
`;

function shuffled(values, random) {
  const order = [...values];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function limited(promise, description) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out: ' + description)), timeout);
    timer.unref();
  })]).finally(() => clearTimeout(timer));
}

async function proc(pid, fileName) {
  try {
    return await readFile(`/proc/${pid}/${fileName}`, 'utf8');
  } catch (error) {
    if (!['ENOENT', 'ESRCH', 'EIO'].includes(error.code)) throw error;
  }
}

async function memory(start) {
  const elapsedMs = performance.now() - start;
  const children = await processChildren();
  const supervisorPid = Number(process.env.BW_NATIVE_BENCH_SUBREAPER);
  const parentByPid = new Map();
  const pids = new Set(children.get(supervisorPid));
  for (const pid of pids) {
    for (const child of children.get(pid) ?? []) {
      parentByPid.set(child, pid);
      pids.add(child);
    }
  }
  pids.delete(process.pid);
  const processes = new Map(await Promise.all([...pids].map(async pid => {
    const [rollup, comm] = await Promise.all([proc(pid, 'smaps_rollup'), proc(pid, 'comm')]);
    return [pid, { kib: Number(/^Pss:\s+(\d+) kB$/m.exec(rollup ?? '')?.[1]), comm: comm?.trim() ?? '' }];
  })));
  const chrome = new Set();
  for (const [pid, data] of processes) {
    if (/^(?:google-)?(?:chrome|chromium)(?:[_-]|$)/.test(data.comm)) chrome.add(pid);
  }
  let total = 0;
  let nonChrome = 0;
  let chromeProcesses = 0;
  const measuredPids = [];
  for (const [pid, { kib }] of processes) {
    if (!Number.isFinite(kib)) continue;
    let ancestor = pid;
    while (ancestor !== undefined && !chrome.has(ancestor)) ancestor = parentByPid.get(ancestor);
    if (ancestor === undefined) nonChrome += kib;
    else chromeProcesses++;
    total += kib;
    measuredPids.push(pid);
  }
  return { elapsedMs, totalPssMiB: total / 1024, nonChromePssMiB: nonChrome / 1024, chromeProcesses, measuredPids };
}

function sampler(start) {
  const samples = [];
  let stopped = false;
  async function take() {
    const sample = await memory(start);
    samples.push(sample);
    return sample;
  }
  const loop = (async () => {
    while (!stopped) {
      await take();
      if (!stopped) await delay(sampleDelayMs);
    }
  })().catch(error => error);
  return {
    take,
    async stop() {
      stopped = true;
      const error = await loop;
      if (error) throw error;
      return samples.sort((a, b) => a.elapsedMs - b.elapsedMs);
    },
  };
}

function peaks(samples) {
  return Object.fromEntries(['totalPssMiB', 'nonChromePssMiB'].map(key => [
    key, Math.max(0, ...samples.map(sample => sample[key])),
  ]));
}

const launchOptions = chrome => ({ executablePath: chrome, headless: true, chromiumSandbox: false });

async function directPage(chrome) {
  const { launchDirectSession } = await import('../packages/bloodwright/direct-session.js');
  const { plainHtmlNodes } = await import('../packages/bloodwright/dom-snapshot.js');
  const { formatAriaTree } = await import('../packages/bloodwright/snapshot.js');
  const browser = await launchDirectSession({ ...launchOptions(chrome), engine: 'chromium' });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 720 });
    return {
      page: {
        goto: url => page.goto(url, { waitUntil: 'load' }),
        fill: (selector, value) => page.locator(selector).fill(value),
        click: selector => page.locator(selector).click(),
        textContent: selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`),
        evaluate: fn => page.evaluate(`(${fn})()`),
        locator: selector => ({
          async ariaSnapshot() {
            assert.equal(selector, 'body');
            const nodes = await plainHtmlNodes(page) ?? (await page.send('Accessibility.getFullAXTree')).nodes;
            return formatAriaTree(nodes).text;
          },
        }),
      },
      async close() {
        try {
          await page.close();
          await context.client.send('Target.disposeBrowserContext', { browserContextId: context.id });
        } finally {
          await browser.close();
        }
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function playwrightPage(chromium, chrome) {
  const browser = await chromium.launch(launchOptions(chrome));
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    return { page, async close() {
      try {
        await page.close();
        await context.close();
      } finally {
        await browser.close();
      }
    } };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function task(page, url, item, suite) {
  await page.goto(url);
  await page.fill('#task', item);
  await page.click('#add');
  assert.equal(await page.textContent('#summary'), '3 tasks');
  if (suite) assert.equal(await page.evaluate(() => document.querySelector('ul').lastElementChild.textContent), item);
  assert((await page.locator('body').ariaSnapshot()).includes(item), 'Task missing from snapshot');
}

async function worker({ arm, chrome, base, suite, agent }) {
  const session = arm === 'direct' ? await directPage(chrome) : await playwrightPage(arm === 'stock'
    ? require('playwright-core').chromium : (await import('../packages/bloodwright/native-driver.js')).chromium, chrome);
  const close = new Promise(resolve => {
    process.once('disconnect', resolve);
    process.once('message', resolve);
  });
  try {
    const start = performance.now();
    for (let i = 1; i <= (suite ? 15 : 1); i++) {
      await task(session.page, `${base}/app?agent=${agent}&test=${i}`, `Review task ${agent}-${i}`, suite);
    }
    const commandMs = performance.now() - start;
    process.send({ commandMs });
    await close;
  } finally {
    await session.close();
  }
}

function nodeAgent(config) {
  const child = fork(file, ['--worker', JSON.stringify(config)], {
    env: { ...process.env, BLOODWRIGHT_NATIVE_BIN: native }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exited = once(child, 'exit');
  const done = limited(Promise.race([
    once(child, 'message').then(([result]) => result),
    exited.then(([code, signal]) => { throw new Error(`Node agent exited early (${signal ?? code})`); }),
  ]), 'Node agent workflow');
  return { pid: child.pid, done, async stop() {
    if (child.connected) child.disconnect();
    try {
      const [code, signal] = await limited(exited, 'Node agent shutdown');
      assert.equal(code, 0, 'Node agent shutdown: ' + signal);
    } catch (error) {
      child.kill('SIGKILL');
      throw error;
    }
  } };
}

function mcpAgent(arm, chrome) {
  const child = spawn(arm === 'native' ? native : process.execPath,
    arm === 'native' ? ['mcp', '--native', '--engine', 'chromium'] : [join(pkg, 'cli.js'), 'mcp', '--engine', 'chromium'], {
      env: { ...process.env, BLOODWRIGHT_BROWSER_PATH: chrome, BLOODWRIGHT_DRIVER: 'direct' },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
  const exited = once(child, 'close');
  const requests = new Map();
  let next = 0;
  let closedError;
  function fail(error) {
    closedError ??= error;
    for (const { reject } of requests.values()) reject(error);
    requests.clear();
  }
  child.on('error', fail);
  child.stdin.on('error', fail);
  exited.then(([code, signal]) => fail(new Error(`MCP exited (${signal ?? code})`)), fail);
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const { id, result, error } = JSON.parse(line);
      const request = requests.get(id);
      requests.delete(id);
      if (error) request?.reject(new Error(error.message));
      else request?.resolve(result);
    } catch (error) {
      fail(error);
    }
  });
  function rpc(method, params) {
    if (closedError) return Promise.reject(closedError);
    const id = ++next;
    return limited(new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    }), method).finally(() => requests.delete(id));
  }
  async function tool(name, args) {
    const result = await rpc('tools/call', { name: 'browser_' + name, arguments: args });
    const text = result.content.map(block => block.text).join('\n');
    assert(!result.isError, name + ': ' + text);
    return text;
  }
  return {
    pid: child.pid,
    ready: rpc('initialize', {
      protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'native-driver-bench', version: '1' },
    }).then(result => {
      assert(result.capabilities.tools);
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    }),
    async run(url, item) {
      await tool('open', { url });
      await tool('fill', { target: '#task', value: item });
      await tool('click', { target: '#add' });
      assert((await tool('text', { target: '#summary' })).includes('3 tasks'));
      assert((await tool('snapshot', {})).includes(item), 'Task missing from MCP snapshot');
    },
    closeBrowser: () => tool('close', {}),
    async stop() {
      child.stdin.end();
      try {
        const [code, signal] = await limited(exited, 'MCP shutdown');
        assert.equal(code, 0, 'MCP shutdown: ' + signal);
      } catch (error) {
        child.kill('SIGKILL');
        throw error;
      }
    },
  };
}

function stockDriver(chrome, start) {
  let connection;
  let session;
  return {
    ready: limited(start(), 'Playwright run-driver startup').then(result => { connection = result; }),
    get pid() { return connection?.playwright.driverProcess.pid; },
    async run(url, item) {
      session = await playwrightPage(connection.playwright.chromium, chrome);
      await task(session.page, url, item, false);
    },
    closeBrowser: () => session?.close(),
    async stop() {
      const child = connection?.playwright.driverProcess;
      if (!child) return;
      const exited = child.exitCode === null ? once(child, 'exit') : Promise.resolve([child.exitCode]);
      try {
        const [, [code]] = await limited(Promise.all([connection.stop(), exited]), 'Playwright run-driver shutdown');
        assert.equal(code, 0);
      } catch (error) {
        child.kill('SIGKILL');
        throw error;
      }
    },
  };
}

async function stopAll(agents) {
  const results = await Promise.allSettled(agents.map(agent => agent.stop()));
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'Agent shutdown failed');
}

async function runTrial({ workload, n, arm, chrome, base, stockStart }) {
  const agents = [];
  const start = performance.now();
  const monitor = sampler(start);
  let samples;
  let idleSamples;
  let readyMs;
  let commandMs;
  let wallMs;
  let excludedMs = 0;
  let phaseStart = 0;
  try {
    if (workload === 'drivers') {
      for (let i = 0; i < n; i++) agents.push(arm === 'stock' ? stockDriver(chrome, stockStart) : mcpAgent(arm, chrome));
      await Promise.all(agents.map(agent => agent.ready));
      readyMs = performance.now() - start;
      const beforeIdle = performance.now();
      idleSamples = [];
      for (let i = 0; i < 3; i++) {
        const sample = await memory(start);
        assert.equal(sample.chromeProcesses, 0, 'Unexpected Chrome process before opening a browser');
        assert(agents.every(agent => sample.measuredPids.includes(agent.pid)), 'Ready sample must include every driver PID');
        idleSamples.push(sample);
        if (i < 2) await delay(sampleDelayMs);
      }
      excludedMs = performance.now() - beforeIdle;
      phaseStart = performance.now() - start;
      if (n <= 8) {
        await Promise.all(agents.map((agent, i) => agent.run(base + '/app', 'Review task ' + i)));
        const beforeSample = performance.now();
        await monitor.take();
        excludedMs += performance.now() - beforeSample;
        await Promise.all(agents.map(agent => agent.closeBrowser()));
      }
    } else {
      const suite = workload === 'suite';
      for (let i = 0; i < n; i++) agents.push(nodeAgent({ arm, chrome, base, suite, agent: i }));
      const results = await Promise.all(agents.map(agent => agent.done));
      if (suite) commandMs = results[0].commandMs;
      const beforeSample = performance.now();
      await monitor.take();
      excludedMs = performance.now() - beforeSample;
    }
  } finally {
    try {
      await stopAll(agents);
      wallMs = performance.now() - start - excludedMs;
    } finally {
      samples = (await monitor.stop()).filter(sample => sample.elapsedMs >= phaseStart);
    }
  }
  if (workload === 'drivers' && n > 8) return { readyMs, driverPssMiB: peaks(idleSamples).nonChromePssMiB, idleSamples };
  assert(samples.some(sample => sample.chromeProcesses > 0), 'Missing browser PSS samples');
  const result = { wallMs, ...peaks(samples), samples };
  if (commandMs !== undefined) result.commandMs = commandMs;
  if (readyMs !== undefined) Object.assign(result, { readyMs, driverPssMiB: peaks(idleSamples).nonChromePssMiB, idleSamples });
  return result;
}

function median(values) {
  const middle = [...values].sort((a, b) => a - b);
  return (middle[Math.floor(middle.length / 2)] + middle[Math.floor((middle.length - 1) / 2)]) / 2;
}

function summarize(rows) {
  const keys = ['wallMs', 'commandMs', 'totalPssMiB', 'nonChromePssMiB', 'readyMs', 'driverPssMiB'];
  const groups = Map.groupBy(rows.filter(row => !row.warmup), row => [row.workload, row.n, row.arm].join('/'));
  const results = [...groups.values()].map(group => {
    const { workload, n, arm } = group[0];
    return { workload, n, arm, rounds: group.length, ...Object.fromEntries(keys.filter(key => group[0][key] !== undefined)
      .map(key => [key, median(group.map(row => row[key]))])) };
  });
  for (const row of results) {
    const stock = results.find(other => other.arm === 'stock' && other.workload === row.workload && other.n === row.n);
    row.ratiosVsStock = Object.fromEntries(keys.filter(key => row[key] !== undefined).map(key => [key, stock[key] / row[key]]));
  }
  return results;
}

function printTables(results) {
  const fields = {
    suite: [['wallMs', 'Wall ms'], ['commandMs', 'Commands ms'], ['totalPssMiB', 'Total PSS MiB'], ['nonChromePssMiB', 'Non-Chrome PSS MiB']],
    agents: [['wallMs', 'Wall ms'], ['totalPssMiB', 'Total PSS MiB'], ['nonChromePssMiB', 'Non-Chrome PSS MiB']],
    drivers: [['readyMs', 'Ready ms'], ['driverPssMiB', 'Driver-only PSS MiB'], ['wallMs', 'Wall ms'],
      ['totalPssMiB', 'Total PSS MiB'], ['nonChromePssMiB', 'Non-Chrome PSS MiB']],
  };
  for (const [workload, columns] of Object.entries(fields)) {
    console.log('\n' + workload + ': medians (stock / arm ratio)');
    console.log('| N | Arm | Rounds | ' + columns.map(([, name]) => name).join(' | ') + ' |');
    console.log('|' + ' --- |'.repeat(3 + columns.length));
    for (const row of results.filter(row => row.workload === workload).sort((a, b) => a.n - b.n || arms.indexOf(a.arm) - arms.indexOf(b.arm))) {
      const cells = columns.map(([key]) => row[key] === undefined ? '—' : `${row[key].toFixed(1)} (${row.ratiosVsStock[key].toFixed(2)}x)`);
      console.log(`| ${row.n} | ${row.arm} | ${row.rounds} | ${cells.join(' | ')} |`);
    }
  }
}

async function main() {
  const seed = Number(options.seed);
  assert(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'Seed must be an unsigned 32-bit integer');
  let state = seed;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const chrome = options.chrome.includes('/') ? resolve(options.chrome)
    : execFileSync('which', [options.chrome], { encoding: 'utf8' }).trim();
  const chromeVersion = execFileSync(chrome, ['--version'], { encoding: 'utf8' }).trim();
  const stockStart = require('playwright-core/lib/coreBundle').oop.start;
  const server = createServer((req, res) => {
    if (req.url.split('?')[0] !== '/app') res.writeHead(404).end();
    else res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(fixture);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const rows = [];
  const plan = options.smoke ? [['suite', 1], ['agents', 1], ['drivers', 1], ['drivers', 16]] : [
    ['suite', 1], ...[1, 4, 8].map(n => ['agents', n]), ...[1, 4, 8, 16].map(n => ['drivers', n]),
  ];
  try {
    for (const [workload, n] of plan) {
      const rounds = options.smoke ? 1 : n >= 8 ? 3 : 5;
      for (let round = options.smoke ? 1 : 0; round <= rounds; round++) {
        for (const arm of shuffled(arms, random)) {
          const result = await runTrial({ workload, n, arm, chrome, base, stockStart })
            .catch(error => { throw new Error(`${workload} N=${n} ${arm} round=${round}`, { cause: error }); });
          rows.push({ workload, n, arm, round, warmup: round === 0, ...result });
          console.log(`${workload} N=${n} ${arm} ${round || 'warmup'}: ${(result.wallMs ?? result.readyMs).toFixed(1)} ms`);
        }
      }
    }
  } finally {
    server.close();
  }
  const results = summarize(rows);
  const report = {
    host: { node: process.version, kernel: release(), cpus: availableParallelism(), ramMiB: Math.round(totalmem() / 2 ** 20) },
    chrome, chromeVersion, playwright: require('playwright-core/package.json').version,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    native, seed, sampleDelayMs, smoke: options.smoke ?? false, rows, results,
  };
  const output = options.output ?? (options.smoke ? undefined : join(repo, 'benchmarks/native-driver-results.json'));
  if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  printTables(results);
}

if (options.worker) {
  await worker(JSON.parse(options.worker));
} else if (process.env.BW_NATIVE_BENCH_SUBREAPER) {
  await main();
} else {
  assert.equal(process.platform, 'linux', 'PSS measurement requires Linux');
  const child = spawn('python3', ['-c', supervisor, process.execPath, file, ...process.argv.slice(2)], { stdio: 'inherit' });
  const [code, signal] = await once(child, 'exit');
  if (signal) throw new Error('Benchmark interrupted: ' + signal);
  process.exitCode = code;
}
