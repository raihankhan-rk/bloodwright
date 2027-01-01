#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { release } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { batchRequestTimeout } from './cli-timeout.js';
import { ensureDaemon, getDaemonStatus, sendDaemonRequest, stopDaemon } from './daemon.js';
import { operationTimeout } from './launcher.js';
import { startMcpServer } from './mcp.js';
import { findNativeBinary, getNativePlatform, spawnNativeBinary } from './native.js';
import { actionError, isAction, SessionManager } from './session.js';
import manifest from './package.json' with { type: 'json' };

const { version } = manifest;

const help = `Usage: bloodwright [global options] <command>

  open <url> [--engine auto|blood|chromium] [--headed] [--cdp-url <url>] [--profile <dir>] [--capture] [--block-media] [--max-tabs N]
  snapshot [--diff|-d] [--interactive|-i]
  batch '<json array>' [--snap|--snap-diff]
  click <target> [--force] fill <target> <value>   type <target> <text>
  press [target] <key>     hover <target>          select <target> <value>
  text [target]            eval <expression>       screenshot [path] [--full-page]
  resize <width> <height>  color-scheme light|dark
  back | forward | reload
  tabs | tab new [url] | tab switch <index> | tab close [index]
  wait <ms-or-selector>
  console [--clear]        network [--clear]       cookies [--all] [--clear]
  perf                     a11y                    memory
  heap-snapshot <path>     trace start | trace stop <path>
  run-trace start <path> [--include-input-values] [--no-redact] | run-trace stop
  status | sessions | close
  daemon start | stop | status
  pool status | warm [count] | reap | drain
  mcp [--engine auto|blood|chromium] [--headed] [--cdp-url <url>] [--warm] [--native] [--profile <dir>]
  test [paths...] [--config|-c PATH] [--project NAME] [--workers N|PERCENT] [--grep|-g PATTERN] [--durations] [--executable-path PATH] [--headless|--headed] [--no-sandbox] [--share-browser] [--timeout MS] [--update-snapshots|-u [MODE]] [--ignore-snapshots]

Targets can be snapshot refs (@e1 or e1), CSS selectors, or text=... selectors.
Mutations also accept --snap or --snap-diff to include a snapshot.
Snapshot options: --interactive  --max-nodes N  --max-chars N  --selector CSS  --viewport-only
Other Playwright selectors require the optional playwright package and BLOODWRIGHT_DRIVER=playwright.
BLOODWRIGHT_DRIVER=direct|playwright picks the CLI/MCP driver (default: direct).
 Tab indexes are zero-based.
Global options: --session, -s <name>  --json  --timeout <ms>  --daemon-dir <dir>
                --help, -h            --version, -v`;

const commands = {
  open: [1, 1],
  snapshot: [0, 0],
  batch: [1, 1],
  click: [1, 1],
  fill: [2, 2],
  type: [2, 2],
  press: [1, 2],
  hover: [1, 1],
  select: [2, 2],
  text: [0, 1],
  eval: [1, 1],
  screenshot: [0, 1],
  resize: [2, 2],
  'color-scheme': [1, 1, 'emulateMedia'],
  back: [0, 0],
  forward: [0, 0],
  reload: [0, 0],
  tabs: [0, 0],
  wait: [1, 1],
  console: [0, 0],
  network: [0, 0],
  cookies: [0, 0],
  perf: [0, 0],
  a11y: [0, 0],
  memory: [0, 0],
  'heap-snapshot': [1, 1, 'heapSnapshot'],
  'trace start': [0, 0, 'traceStart'],
  'trace stop': [1, 1, 'traceStop'],
  'run-trace start': [1, 1, 'runTraceStart'],
  'run-trace stop': [0, 0, 'runTraceStop'],
  status: [0, 0],
  sessions: [0, 0, 'listSessions'],
  close: [0, 0],
  mcp: [0, 0],
  test: [0, Infinity],
  'tab new': [0, 1, 'newTab'],
  'tab switch': [1, 1, 'switchTab'],
  'tab close': [0, 1, 'closeTab'],
  'daemon start': [0, 0],
  'daemon stop': [0, 0],
  'daemon status': [0, 0],
  'pool status': [0, 0, 'poolStatus'],
  'pool warm': [0, 1, 'poolWarm'],
  'pool reap': [0, 0, 'poolReap'],
  'pool drain': [0, 0, 'poolDrain'],
};

const browserOptions = ['engine', 'headed', 'cdp-url'];
const snapshotOptions = ['interactive', 'max-nodes', 'max-chars', 'selector', 'viewport-only'];
const fusedOptions = ['snap', 'snap-diff', ...snapshotOptions];
const fusedCommands = new Set(['open', 'click', 'fill', 'type', 'press', 'hover', 'select', 'back', 'forward', 'reload', 'batch']);
const commandOptions = {
  ...Object.fromEntries([...fusedCommands].map(command => [command, fusedOptions])),
  open: [...browserOptions, 'profile', 'capture', 'block-media', 'max-tabs', ...fusedOptions],
  click: ['force', ...fusedOptions],
  console: ['clear'],
  network: ['clear'],
  cookies: ['all', 'clear'],
  mcp: [...browserOptions, 'warm', 'native', 'profile'],
  snapshot: ['diff', ...snapshotOptions],
  screenshot: ['full-page'],
  'run-trace start': ['include-input-values', 'no-redact'],
  test: ['config', 'project', 'workers', 'grep', 'durations', 'executable-path', 'headless', 'headed', 'no-sandbox', 'share-browser'],
};

const timedCommands = new Set([
  'open', 'click', 'fill', 'type', 'hover', 'select', 'text', 'screenshot', 'back', 'forward', 'reload',
]);

function hasCommandTimeout(method, params) {
  return timedCommands.has(method)
    || (method === 'press' && params.target !== undefined)
    || (method === 'wait' && !/^\d+$/.test(params.target))
    || (method === 'newTab' && params.url !== undefined);
}

function tabIndex(value) {
  if (value === undefined) return;
  const index = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(index)) throw new Error('Tab index must be a non-negative integer');
  return index;
}

function positiveInteger(value, flag) {
  if (value === undefined) return;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1) {
    throw new Error('--' + flag + ' must be a positive integer');
  }
  return number;
}

function parameters(method, [first, second], options) {
  switch (method) {
    case 'poolWarm':
      if (first === undefined) return {};
      if (!/^\d+$/.test(first) || !Number.isSafeInteger(Number(first))) {
        throw new Error('Pool count must be a non-negative integer');
      }
      return { count: Number(first) };
    case 'open':
      return {
        url: first, engine: options.engine, headless: options.headed ? false : undefined, cdpUrl: options['cdp-url'],
        profile: options.profile ? resolve(options.profile) : options.profile,
        capture: options.capture, blockMedia: options['block-media'], maxTabs: positiveInteger(options['max-tabs'], 'max-tabs'),
      };
    case 'snapshot': return { diff: options.diff };
    case 'batch': {
      const steps = JSON.parse(first);
      return { steps: Array.isArray(steps) ? steps.map(step => (
        step?.action === 'open' && typeof step.profile === 'string' && step.profile
          ? { ...step, profile: resolve(step.profile) }
          : step
      )) : steps };
    }
    case 'fill':
    case 'select': return { target: first, value: second };
    case 'type': return { target: first, text: second };
    case 'press': return second === undefined ? { key: first } : { target: first, key: second };
    case 'click': return { target: first, force: options.force };
    case 'hover':
    case 'text':
    case 'wait': return { target: first };
    case 'eval': return { expression: first };
    case 'screenshot': return { path: first === undefined ? undefined : resolve(first), fullPage: options['full-page'] };
    case 'resize': return { width: Number(first), height: Number(second) };
    case 'emulateMedia': return { colorScheme: first };
    case 'console':
    case 'network': return { clear: options.clear };
    case 'cookies': return { all: options.all, clear: options.clear };
    case 'heapSnapshot':
    case 'traceStop': return { path: resolve(first) };
    case 'runTraceStart': return {
      path: resolve(first), redact: !options['no-redact'], includeInputValues: options['include-input-values'],
    };
    case 'newTab': return { url: first };
    case 'switchTab':
    case 'closeTab': return { index: tabIndex(first) };
    default: return {};
  }
}

const lines = (items, empty) => items.length ? items.join('\n') : empty;

function humanRequest({ status, method, url, failure, requestHeaders, responseHeaders }) {
  const cookies = [['cookie', requestHeaders.cookie], ['set-cookie', responseHeaders['set-cookie']]]
    .flatMap(([name, value]) => value ? value.split('\n').map(line => `    ${name}: ${line}`) : []);
  return [`${failure ?? status ?? 'pending'} ${method} ${url}`, ...cookies].join('\n');
}

function humanCookie({ name, value, domain, path, httpOnly, secure, sameSite }) {
  return [`${name}=${value}`, `Domain=${domain}`, `Path=${path}`, httpOnly && 'HttpOnly', secure && 'Secure',
    sameSite && `SameSite=${sameSite}`].filter(Boolean).join('; ');
}

const humanIssues = issues => issues.map(issue =>
  [issue.rule, issue.element, issue.message].filter(Boolean).join(': '));

function humanOutput(method, result) {
  if (fusedCommands.has(method) && result?.snapshot) {
    const { snapshot, ...action } = result;
    return [humanOutput(method, action), snapshot.text].join('\n');
  }
  if (method !== 'batch' && fusedCommands.has(method) && result?.snapshotError !== undefined) {
    const { snapshotError, ...action } = result;
    return [humanOutput(method, action), 'Snapshot unavailable: ' + snapshotError].join('\n');
  }
  switch (method) {
    case 'batch': return JSON.stringify(result);
    case 'snapshot':
    case 'text': return result.text;
    case 'eval': return typeof result.value === 'string' ? result.value : JSON.stringify(result.value ?? null);
    case 'screenshot': return result.path ?? result.base64;
    case 'tabs': return result.tabs.map(tab => `${tab.active ? '*' : ' '} ${tab.tabIndex} ${tab.url}`).join('\n');
    case 'listSessions': return result.length ? result.join('\n') : '(no sessions)';
    case 'status': return result.open ? `${result.session}: ${result.url ?? '(no tabs)'}` : `${result.session}: closed`;
    case 'console': return lines([
      ...result.messages.map(({ level, text, url }) => `[${level}] ${text}${url ? ` (${url})` : ''}`),
      ...result.unsupported.map(domain => `(${domain} is not supported by this browser)`),
    ], '(no messages)');
    case 'network': return lines([
      ...result.requests.map(humanRequest),
      ...result.unsupported.map(domain => `(${domain} is not supported by this browser)`),
    ], '(no requests)');
    case 'cookies': return lines(result.cookies.map(humanCookie), '(no cookies)');
    case 'perf': return result.lcp ? lines([
      `LCP ${result.lcp.time} ms ${result.lcp.element ?? ''} ${result.lcp.url ?? ''}`.trimEnd(),
      `TTFB ${result.lcp.ttfb} ms, load delay ${result.lcp.loadDelay} ms, `
        + `load duration ${result.lcp.loadDuration} ms, render delay ${result.lcp.renderDelay} ms`,
      ...humanIssues(result.issues),
    ]) : '(no largest contentful paint recorded)';
    case 'a11y': return [result.text, '', lines(humanIssues(result.issues), '(no issues found)')].join('\n');
    case 'memory': return Object.entries(result).filter(([key]) => key !== 'session')
      .map(([key, value]) => `${key}: ${value}`).join('\n');
    case 'heapSnapshot':
    case 'traceStop':
    case 'runTraceStart':
    case 'runTraceStop': return result.path;
    case 'close': return result.closed ? `Closed ${result.session}` : `${result.session}: closed`;
    case 'daemon start':
    case 'daemon status': return result.running ? `Daemon running (PID ${result.pid})` : 'Daemon not running';
    case 'daemon stop': return result.stopped ? 'Daemon stopped' : 'Daemon not running';
    case 'poolStatus':
    case 'poolWarm':
    case 'poolDrain': return `${result.healthyBrowsers} healthy browsers, ${result.activeLeases} active leases, ${result.queuedWaiters} queued waiters`;
    case 'poolReap': return `Reaped ${result.zombiesReaped} zombie process groups and cleaned ${result.profilesCleaned} profiles`;
    default: return result?.url ?? 'ok';
  }
}

let errorContext;

function supportsNativeBundle() {
  if (process.platform === 'linux') {
    const version = process.report.getReport().header.glibcVersionRuntime;
    const [major, minor] = version?.split('.').map(Number) ?? [];
    return major > 2 || (major === 2 && minor >= 36);
  }
  if (process.platform === 'darwin') return Number.parseInt(release(), 10) >= 24;
  return true;
}

async function main() {
  const rawArgs = process.argv.slice(2);
  for (let index = 0; index < rawArgs.length && rawArgs[index] !== '--'; index++) {
    if (!['-u', '--update-snapshots'].includes(rawArgs[index])) continue;
    const next = rawArgs[index + 1];
    rawArgs.splice(index, next && !next.startsWith('-') ? 2 : 1,
      '--update-snapshots=' + (next && !next.startsWith('-') ? next : 'all'));
  }
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      session: { type: 'string', short: 's' },
      json: { type: 'boolean' },
      timeout: { type: 'string' },
      'daemon-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      engine: { type: 'string' },
      headed: { type: 'boolean' },
      'cdp-url': { type: 'string' },
      profile: { type: 'string' },
      force: { type: 'boolean' },
      diff: { type: 'boolean', short: 'd' },
      snap: { type: 'boolean' },
      'snap-diff': { type: 'boolean' },
      interactive: { type: 'boolean', short: 'i' },
      'max-nodes': { type: 'string' },
      'max-chars': { type: 'string' },
      selector: { type: 'string' },
      'viewport-only': { type: 'boolean' },
      'block-media': { type: 'boolean' },
      'max-tabs': { type: 'string' },
      'full-page': { type: 'boolean' },
      'include-input-values': { type: 'boolean' },
      'no-redact': { type: 'boolean' },
      config: { type: 'string', short: 'c' },
      project: { type: 'string', multiple: true },
      workers: { type: 'string' },
      grep: { type: 'string', short: 'g' },
      'update-snapshots': { type: 'string', short: 'u' },
      'ignore-snapshots': { type: 'boolean' },
      durations: { type: 'boolean' },
      capture: { type: 'boolean' },
      clear: { type: 'boolean' },
      all: { type: 'boolean' },
      'executable-path': { type: 'string' },
      headless: { type: 'boolean' },
      'no-sandbox': { type: 'boolean' },
      'share-browser': { type: 'boolean' },
      warm: { type: 'boolean' },
      native: { type: 'boolean' },
    },
  });
  if (values.help || (!positionals.length && !values.version)) {
    process.stdout.write(help + '\n');
    return;
  }
  if (values.version) {
    process.stdout.write((values.json ? JSON.stringify({ version }) : version) + '\n');
    return;
  }

  const [verb, ...args] = positionals;
  const command = ['tab', 'daemon', 'pool', 'trace', 'run-trace'].includes(verb) ? verb + ' ' + (args.shift() ?? '') : verb;
  errorContext = { json: values.json, action: command };
  if (!Object.hasOwn(commands, command)) throw new Error('Unknown command: ' + command.trim());
  const [min, max, method = command] = commands[command];
  if (args.length < min || args.length > max) throw new Error('Incorrect number of arguments for ' + command);
  for (const flags of Object.values(commandOptions)) {
    for (const flag of flags) {
      if (values[flag] !== undefined && !commandOptions[command]?.includes(flag)) {
        throw new Error('--' + flag + ' is not valid for ' + command);
      }
    }
  }
  if (values.engine !== undefined && !['auto', 'blood', 'chromium'].includes(values.engine)) {
    throw new Error('Engine must be auto, blood, or chromium');
  }
  let timeout;
  if (values.timeout !== undefined) {
    if (!/^\d+$/.test(values.timeout)) throw new Error('Timeout must be a non-negative integer in milliseconds');
    timeout = operationTimeout(Number(values.timeout));
  }
  const daemonDir = values['daemon-dir'];
  let result;
  switch (command) {
    case 'test': {
      const { legacyTypeScriptArgs, runTests } = await import('./runner.js');
      const workers = values.workers;
      if (workers !== undefined && !/^\d+%?$/.test(workers)) throw new Error('Workers must be a positive integer or percentage');
      if (values.headless && values.headed) throw new Error('Use either --headless or --headed, not both');
      const typescriptArgs = legacyTypeScriptArgs().filter(flag => !process.execArgv.includes(flag));
      if (typescriptArgs.length && process.features.typescript !== 'transform') {
        const child = spawn(process.execPath, [...process.execArgv, ...typescriptArgs, ...process.argv.slice(1)], { stdio: 'inherit' });
        const interrupt = () => child.kill('SIGINT');
        const terminate = () => child.kill('SIGTERM');
        process.on('SIGINT', interrupt);
        process.on('SIGTERM', terminate);
        try {
          const [code, signal] = await once(child, 'exit');
          process.exitCode = code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
        } finally {
          process.off('SIGINT', interrupt);
          process.off('SIGTERM', terminate);
        }
        return;
      }
      const { failed } = await runTests(args, {
        config: values.config, project: values.project, grep: values.grep, durations: values.durations,
        workers: workers === undefined || workers.endsWith('%') ? workers : Number(workers),
        executablePath: values['executable-path'], headless: values.headed ? false : values.headless,
        chromiumSandbox: !values['no-sandbox'], timeout, shareBrowser: values['share-browser'],
        updateSnapshots: values['update-snapshots'], ignoreSnapshots: values['ignore-snapshots'],
      });
      process.exitCode = failed ? 1 : 0;
      return;
    }
    case 'mcp': {
      if (values.native) {
        const binaryPath = findNativeBinary({ includeBundled: supportsNativeBundle() });
        if (binaryPath) {
          const unsupported = ['headed', 'cdp-url', 'session', 'timeout'].find(flag => values[flag] !== undefined);
          if (unsupported) throw new Error('--' + unsupported + ' is not supported by native MCP');
          const nativeArgs = ['mcp', '--native'];
          if (values.warm) nativeArgs.push('--warm');
          if (values.profile !== undefined) nativeArgs.push('--profile', values.profile);
          if (values.engine !== undefined) nativeArgs.push('--engine', values.engine);
          const { code, signal } = await spawnNativeBinary(nativeArgs, { binaryPath });
          process.exitCode = code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
          return;
        }
        process.stderr.write(`bloodwright: native binary unavailable for ${getNativePlatform()}, falling back to Node direct-CDP MCP server\n`);
      }
      await startMcpServer({
        sessionManager: values.native ? new SessionManager({ driver: 'direct' }) : undefined,
        warm: values.warm,
        defaults: {
          defaultEngine: values.engine, defaultHeadless: values.headed ? false : undefined,
          defaultCdpUrl: values['cdp-url'], defaultSession: values.session, defaultTimeout: timeout,
          defaultProfile: values.profile,
        },
      }).closed;
      return;
    }
    case 'daemon start': result = await ensureDaemon({ daemonDir }); break;
    case 'daemon stop': result = await stopDaemon({ daemonDir }); break;
    case 'daemon status': result = await getDaemonStatus({ daemonDir }); break;
    default: {
      const params = parameters(method, args, values);
      if (values.snap && values['snap-diff']) throw new Error('Use either --snap or --snap-diff, not both');
      if (method === 'snapshot' || fusedCommands.has(method)) {
        Object.assign(params, {
          ...(method !== 'snapshot' && { snapshot: values.snap ? 'full' : values['snap-diff'] ? 'diff' : undefined }),
          interactive: values.interactive,
          maxNodes: positiveInteger(values['max-nodes'], 'max-nodes'),
          maxChars: positiveInteger(values['max-chars'], 'max-chars'),
          selector: values.selector, viewportOnly: values['viewport-only'],
        });
      }
      const timed = method === 'batch' || hasCommandTimeout(method, params);
      const commandTimeout = timed ? operationTimeout(timeout) : timeout;
      // Let the browser report its own timeout before the RPC disconnects and retires the session.
      const requestTimeout = method === 'batch' ? batchRequestTimeout(params.steps, commandTimeout)
        : method === 'wait' && /^\d+$/.test(params.target)
          ? batchRequestTimeout([{ action: 'wait', target: params.target }], timeout ?? 30_000)
          : timed && commandTimeout ? Math.min(2_147_483_647, commandTimeout + 1_000) : timeout;
      result = await sendDaemonRequest(method, {
        ...params, session: values.session, timeout: commandTimeout,
      }, { daemonDir, timeout: requestTimeout });
    }
  }
  process.stdout.write((values.json ? JSON.stringify(result) : humanOutput(method, result)) + '\n');
  if (method === 'batch' && result.error) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  const outcome = error.outcome ?? (isAction(errorContext?.action) && actionError(errorContext.action, {}, error).outcome);
  const label = outcome ? ` [${outcome.status}, ${outcome.retrySafe ? 'retry-safe' : 'do-not-retry'}]` : '';
  if (errorContext?.json && outcome) process.stdout.write(JSON.stringify({ error: error.message, outcome }) + '\n');
  else process.stderr.write('bloodwright: ' + error.message.split('\n')[0] + label + '\n');
  process.exitCode = 1;
}
