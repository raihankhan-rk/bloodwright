import { AsyncLocalStorage, createHook } from 'node:async_hooks';
import { fork } from 'node:child_process';
import { EventEmitter, on, once } from 'node:events';
import { readdir, realpath, stat } from 'node:fs/promises';
import nodeModule, { register } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setImmediate as settled } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { MessageChannel } from 'node:worker_threads';
import { launchDirect } from './direct.js';
import { shareBrowser, sharedBrowserClient } from './shared-browser.js';
import { operationTimeout } from './launcher.js';
import { filterCookies, fromProtocolCookie, toProtocolCookie } from './runner-cookies.js';
import { closedMessage, manageListeners, waitForEvent } from './runner-events.js';
import { setExpectScope } from './runner-expect.js';
import { checkHeaders, DownloadStore, initScriptSource, Page, selectors } from './runner-page.js';
import { Routes } from './runner-route.js';
import { certificateProxy, loadCertificates } from './runner-certificates.js';
import { logProtocol, observeContext, observePage } from './runner-observe.js';
import { checkRecordHar, HarRecordings } from './runner-har.js';
import { contextProxyParams } from './runner-proxy.js';
import { APIRequestContext, createRequestContext, request } from './runner-request.js';
import { applyStorageState, saveStorageState } from './runner-storage.js';
import { canIgnoreUse, checkChoices, checkContextOptions, checkFileLaunchOptions, contextTimeouts, defined, launchContext, launchSettings, mergeUse } from './runner-options.js';
import { watchTargets } from './runner-targets.js';
import { assertions, loadConfig, projectOptions, startWebServers, workerCount } from './runner-config.js';

export { ElementHandle, Frame, JSHandle } from './runner-handles.js';
export { FrameLocator, Locator, Page, selectors } from './runner-page.js';
export { expect, mergeExpects } from './runner-expect.js';
export { defineConfig } from './runner-config.js';
export { devices } from './runner-devices.js';
export { request };

const hookNames = ['beforeEach', 'afterEach', 'beforeAll', 'afterAll'];
const permissionTypes = new Map([
  ['geolocation', 'geolocation'], ['midi', 'midi'], ['midi-sysex', 'midiSysex'], ['notifications', 'notifications'],
  ['camera', 'videoCapture'], ['microphone', 'audioCapture'], ['background-sync', 'backgroundSync'],
  ['ambient-light-sensor', 'sensors'], ['accelerometer', 'sensors'], ['gyroscope', 'sensors'], ['magnetometer', 'sensors'],
  ['clipboard-read', 'clipboardReadWrite'], ['clipboard-write', 'clipboardSanitizedWrite'],
  ['payment-handler', 'paymentHandler'], ['storage-access', 'storageAccess'], ['local-fonts', 'localFonts'],
  ['local-network-access', 'localNetworkAccess'], ['screen-wake-lock', 'wakeLockScreen'],
]);
const runtime = new AsyncLocalStorage();
setExpectScope(() => runtime.getStore());
const timerHook = createHook({
  init(id, type, _trigger, timer) {
    if (type !== 'Timeout') return;
    const scope = runtime.getStore();
    if (!scope) return;
    if (scope.timedOut) timer.unref();
    else scope.timers?.add(timer);
  },
});
class Skip extends Error {}
const exitProcess = process.exit.bind(process);
let activeTest; // The test an error outside any awaited promise belongs to when its own test is unknown.
let failPhase; // Fails the running test body, hook, or fixture. Set only while one runs.
let current;
let specRoots;
let collected = false;

function callingSpec() {
  const previous = Error.prepareStackTrace;
  try {
    Error.prepareStackTrace = (_, stack) => stack;
    const { stack } = new Error();
    for (const frame of stack) {
      const source = frame.getFileName();
      if (specRoots.has(source)) return specRoots.get(source);
    }
  } finally {
    Error.prepareStackTrace = previous;
  }
}

function activeSuite() {
  if (!current) throw new Error('Register tests and hooks while loading a spec with bloodwright test');
  return current.isRoot ? callingSpec() ?? current : current;
}

function suite(title, mode) {
  return { title, mode, skipped: mode === 'skip', configuration: {}, options: {}, fixtureOptions: new Map(), skips: [],
    hooks: Object.fromEntries(hookNames.map(name => [name, []])), entries: [] };
}

function define(title, body, mode, fixtures) {
  if (typeof title !== 'string' || typeof body !== 'function') throw new TypeError('Expected a test title and callback');
  activeSuite().entries.push({ title, body, mode, fixtures });
}

function describe(title, body, mode) {
  if (typeof title !== 'string' || typeof body !== 'function') throw new TypeError('Expected a suite title and callback');
  const parent = activeSuite();
  const previous = current;
  const child = suite(title, mode);
  parent.entries.push(child);
  current = child;
  try {
    if (body()?.then) throw new Error('test.describe callbacks must be synchronous');
  } finally { current = previous; }
}

function createTest(fixtures = new Map()) {
  function test(title, body) { define(title, body, undefined, fixtures); }
  test.only = (title, body) => define(title, body, 'only', fixtures);
  test.setTimeout = timeout => {
    const scope = runtime.getStore();
    if (!scope?.setTimeout) throw new Error('test.setTimeout() must be called inside a test or per-test hook');
    scope.setTimeout(operationTimeout(timeout));
  };
  test.step = async (title, body) => {
    const pending = runtime.getStore()?.pendingSteps;
    const step = { label: title };
    pending?.add(step);
    try { return await body(); }
    finally { pending?.delete(step); }
  };
  test.skip = (title, body) => {
    if (typeof title === 'string' && typeof body === 'function') return define(title, body, 'skip', fixtures);
    if (typeof title === 'function') {
      if (runtime.getStore()) throw new TypeError('Function-valued test.skip must be registered at file or describe scope');
      activeSuite().skips.push({ callback: title, fixtures, description: body });
      return;
    }
    if (title !== undefined && typeof title !== 'boolean') throw new TypeError('Expected a boolean skip condition');
    if (runtime.getStore()) {
      if (title !== false) throw new Skip(typeof body === 'string' ? body : '');
      return;
    }
    const group = activeSuite();
    if (title !== false) group.skipped = true;
  };
  test.describe = (title, body) => describe(title, body);
  test.describe.skip = (title, body) => describe(title, body, 'skip');
  test.describe.only = (title, body) => describe(title, body, 'only');
  test.describe.serial = (title, body) => describe(title, body, 'serial');
  test.describe.configure = ({ mode, retries, timeout }) => {
    const { configuration } = activeSuite();
    if (mode !== undefined) {
      if (!['default', 'parallel', 'serial'].includes(mode)) throw new TypeError('Invalid describe mode: ' + mode);
      configuration.mode = mode;
    }
    if (retries !== undefined) {
      if (!Number.isSafeInteger(retries) || retries < 0) throw new TypeError('Retries must be a non-negative integer');
      configuration.retries = retries;
    }
    if (timeout !== undefined) configuration.timeout = operationTimeout(timeout);
  };
  test.use = given => {
    // Playwright also takes [value, { option: true }].
    const options = Object.fromEntries(Object.entries(given).map(([key, value]) =>
      [key, Array.isArray(value) && value.length === 2 && value[1]?.option === true ? value[0] : value]));
    const { viewport, baseURL, timezoneId, launchOptions } = options;
    const group = activeSuite();
    // launchOptions and channel force a new browser, so Playwright rejects them inside a describe group.
    if (!group.isRoot) {
      for (const key of ['launchOptions', 'channel']) {
        if (options[key] !== undefined) {
          throw new Error('Cannot use({ ' + key + ' }) in a describe group, because it forces a new worker.\n'
            + 'Make it top-level in the test file or put in the configuration file.');
        }
      }
    }
    if (launchOptions !== undefined) checkFileLaunchOptions(launchOptions);
    const builtIn = [];
    const overrides = [];
    for (const [key, value] of Object.entries(options)) {
      const optionKey = fixtures.get(key)?.optionKey;
      const isBuiltIn = ['viewport', 'baseURL', 'colorScheme', 'reducedMotion', 'storageState', 'extraHTTPHeaders',
        'headless', 'timezoneId', 'isMobile', 'javaScriptEnabled', 'defaultBrowserType', 'ignoreHTTPSErrors',
        'geolocation', 'permissions', 'userAgent', 'locale', 'offline', 'deviceScaleFactor', 'hasTouch', 'screen',
        'httpCredentials', 'navigationTimeout', 'actionTimeout', 'acceptDownloads', 'bypassCSP', 'contrast', 'forcedColors',
        'locateOnlyVisible', 'serviceWorkers', 'reuseContext', 'contextOptions', 'proxy', 'clientCertificates', 'launchOptions', 'channel', 'testIdAttribute'].includes(key);
      const ignorable = optionKey ? undefined : canIgnoreUse(key, value);
      if (ignorable && !isBuiltIn) continue;
      if (ignorable === false || !isBuiltIn && !optionKey) {
        throw new Error('Unsupported lightweight runner fixture option: ' + key);
      }
      if (isBuiltIn) builtIn.push([key, value]);
      if (optionKey) overrides.push([optionKey, { value }]);
    }
    checkChoices(options);
    checkContextOptions(options.contextOptions);
    if (viewport !== undefined && viewport !== null
        && !['width', 'height'].every(key => Number.isInteger(viewport[key]) && viewport[key] > 0)) {
      throw new TypeError('viewport must contain positive integer width and height, or be null');
    }
    if (baseURL !== undefined) new URL(baseURL);
    if (timezoneId !== undefined && typeof timezoneId !== 'string') throw new TypeError('timezoneId must be a string');
    Object.assign(group.options, Object.fromEntries(builtIn));
    for (const [optionKey, override] of overrides) group.fixtureOptions.set(optionKey, override);
  };
  for (const hook of hookNames) {
    test[hook] = (title, body) => {
      const callback = typeof title === 'function' ? title : body;
      if (typeof callback !== 'function') throw new TypeError('Expected a callback for ' + hook);
      activeSuite().hooks[hook].push({ callback, fixtures });
    };
  }
  test.extend = definitions => {
    const extended = new Map(fixtures);
    for (const [name, value] of Object.entries(definitions)) {
      const inherited = fixtures.get(name);
      const options = Array.isArray(value) && value[1];
      const isTuple = Array.isArray(value) && value.length === 2 && options
        && typeof options === 'object' && !Array.isArray(options)
        && (typeof value[0] === 'function'
          || ['option', 'scope', 'auto', 'box', 'timeout', 'title'].some(key => Object.hasOwn(options, key)));
      const [valueOrSetup, { scope = inherited?.scope ?? (name === 'browser' ? 'worker' : 'test'),
        auto = inherited?.auto ?? false, option = Boolean(inherited?.optionKey) } = {}] = isTuple ? value : [value];
      const setup = typeof valueOrSetup === 'function' ? valueOrSetup : async ({}, use) => use(valueOrSetup);
      if (!['test', 'worker'].includes(scope)) {
        throw new TypeError('Invalid lightweight runner fixture: ' + name);
      }
      const optionKey = option === true ? inherited?.optionKey ?? {} : undefined;
      extended.set(name, { setup, scope, auto, inherited, optionKey, configurable: isTuple && options.option === true });
    }
    return createTest(extended);
  };
  return test;
}
export const test = createTest();
export default test;

const specPattern = /(?:^|[.-])(?:spec|test)\.(?:[cm]?js|m?ts)$/;
async function specFiles(paths, matchesFile) {
  const files = new Set();
  const seen = new Set();
  async function visit(path, explicit = false) {
    const info = await stat(path);
    if (info.isDirectory()) {
      path = await realpath(path);
      if (seen.has(path)) return;
      seen.add(path);
      const entries = await readdir(path, { withFileTypes: true });
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const child = join(path, entry.name);
        if (entry.isDirectory() || entry.isFile() && (matchesFile ?? (file => specPattern.test(file)))(child)) await visit(child);
      }
    } else if (info.isFile() && (matchesFile ? matchesFile(path) : explicit || specPattern.test(path))) {
      files.add(await realpath(path));
    }
  }
  for (const path of paths.length ? paths : ['.']) await visit(resolve(path), true);
  return [...files];
}

let loaderPort;
async function setLoaderActive(active) {
  if (!loaderPort) {
    const { port1, port2 } = new MessageChannel();
    register('./runner-loader.js', import.meta.url, { data: { port: port2 }, transferList: [port2] });
    loaderPort = port1;
  }
  const ack = once(loaderPort, 'message');
  loaderPort.ref();
  try {
    loaderPort.postMessage(active);
    await ack;
  } finally { loaderPort.unref(); }
}

async function collect(files) {
  if (collected) throw new Error('The lightweight runner supports one run per process; start a new process to run again');
  collected = true;
  return collectSpecs(files, createSpecRoots(files));
}

async function collectSpecs(files, roots) {
  try {
    specRoots = roots;
    await setLoaderActive(true);
    return await importSpecs(files);
  } finally {
    specRoots = undefined;
    if (loaderPort) await setLoaderActive(false);
  }
}

function createSpecRoots(knownFiles) {
  const roots = new Map();
  for (const file of knownFiles) {
    const root = { ...suite(relative(process.cwd(), file)), isRoot: true };
    roots.set(pathToFileURL(file).href, root);
    roots.set(file, root);
  }
  return roots;
}

async function importSpecs(files) {
  const cases = [];
  const ids = new Set();
  try {
    for (const file of files) {
      current = specRoots.get(file);
      await import(pathToFileURL(file).href);
    }
  } finally {
    current = undefined;
  }
  for (const file of files) {
    const root = specRoots.get(file);
    function walk(group, parents, skipped, focused) {
      root.serial ||= group.mode === 'serial' || group.configuration.mode === 'serial';
      root.wholeFile ||= root.serial || group.hooks.beforeAll.length > 0 || group.hooks.afterAll.length > 0;
      const groups = [...parents, group];
      skipped ||= group.skipped;
      focused ||= group.mode === 'only';
      for (const entry of group.entries) {
        if (entry.entries) walk(entry, groups, skipped, focused);
        else {
          const titles = [...groups.slice(1).map(group => group.title), entry.title];
          const id = JSON.stringify([file, ...titles]);
          const titlePath = [root.title, ...titles];
          const name = titlePath.join(' › ');
          if (ids.has(id)) throw new Error('Duplicate test title: ' + name);
          ids.add(id);
          cases.push({
            ...entry, groups, id, file, titlePath, skipped: skipped || entry.mode === 'skip',
            focused: focused || entry.mode === 'only', name,
          });
        }
      }
    }
    walk(root, [], false, false);
  }
  return cases;
}

async function withTimeout(fn, timeout, title, info) {
  const controller = new AbortController();
  const scope = {
    signal: controller.signal, timers: timeout || info ? new Set() : undefined, timedOut: false, test: activeTest,
    pendingSteps: timeout || info ? new Set() : undefined, softErrors: [],
  };
  let elapsed = 0, paused = 0;
  let timer, startedAt = performance.now();
  function fail(error) {
    scope.timedOut = true;
    controller.abort(error);
    for (const pending of scope.timers ?? []) clearTimeout(pending);
  }
  function expire() {
    const pending = [...scope.pendingSteps].map(step => step.label + (step.reason ? ': ' + step.reason : ''));
    const detail = pending.length ? ' while waiting for ' + pending.join('; ') : '';
    fail(new Error('Timed out after ' + timeout + ' ms: ' + title + detail));
  }
  scope.deadline = () => timeout && !paused ? { timeout, deadline: startedAt + timeout - elapsed } : undefined;
  function arm() {
    if (timeout && !paused) timer = setTimeout(expire, Math.max(0, timeout - elapsed - (performance.now() - startedAt)));
  }
  scope.withoutDeadline = async operation => {
    if (++paused === 1) {
      clearTimeout(timer);
      elapsed += performance.now() - startedAt;
    }
    try { return await operation(); }
    finally {
      if (--paused === 0 && !controller.signal.aborted) {
        startedAt = performance.now();
        arm();
      }
    }
  };
  if (info) scope.setTimeout = value => {
    scope.signal.throwIfAborted();
    clearTimeout(timer);
    info.timeout = timeout = value;
    arm();
  };
  arm();
  let abort;
  const canceled = new Promise((_, reject) => {
    abort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', abort, { once: true });
  });
  const outerPhase = failPhase;
  failPhase = fail;
  const errors = [];
  let result;
  try { result = await Promise.race([canceled, runtime.run(scope, fn, controller.signal)]); }
  catch (error) { errors.push(error); }
  finally {
    failPhase = outerPhase;
    clearTimeout(timer);
    scope.timers = undefined;
    controller.signal.removeEventListener('abort', abort);
    scope.finished = !controller.signal.aborted;
    controller.abort();
  }
  checkErrors([...scope.softErrors, ...errors]);
  return result;
}

const errorText = error => error?.stack ?? String(error);
function failure(name, error) {
  return error instanceof Skip ? { name, status: 'skipped' }
    : { name, status: 'failed', error: errorText(error) };
}

function collectResults() {
  const results = [];
  return {
    results,
    add: result => { results.push(result); },
    amend(index, error) {
      const result = results[index];
      if (result.status === 'failed') result.error += '\n' + error;
      else Object.assign(result, { status: 'failed', error });
    },
  };
}

/** Keeps a stray rejection, uncaught error, or process.exit() inside the test that caused it. */
function containStrayErrors(report) {
  let exitError;
  function onError(error) {
    if (error === exitError) return;
    const test = runtime.getStore()?.test ?? activeTest;
    if (!test) throw error;
    if (test.index !== undefined) report.amend(test.index, errorText(error));
    else if (test === activeTest && failPhase) failPhase(error);
    else test.errors.push(error);
  }
  const exit = process.exit;
  process.exit = code => {
    const error = new Error('process.exit(' + (code ?? '') + ') was called during a test');
    onError(error);
    throw exitError = error;
  };
  process.on('unhandledRejection', onError);
  process.on('uncaughtException', onError);
  return () => {
    process.exit = exit;
    process.off('unhandledRejection', onError);
    process.off('uncaughtException', onError);
  };
}

const parameterNames = new WeakMap();
function fixtureNames(callback) {
  if (parameterNames.has(callback)) return parameterNames.get(callback);
  const source = Function.prototype.toString.call(callback).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').trim();
  const match = /^[^(=]*\(\s*(?:\{([^{}]*)\}\s*(?=[,)])|\))/.exec(source);
  const named = /^(?:async\s+)?[$\w]+\s*=>/.test(source) || /^[^(=]*\(\s*[$\w]+\s*(?=[,)])/.test(source);
  if (!match && !named) throw new Error('Unsupported fixture callback parameters');
  const names = match ? (match[1] ?? '').split(',').map(part => part.trim()).filter(Boolean).map(part => {
    const binding = /^([$\w]+)(?:\s*:\s*[$\w]+)?$/.exec(part);
    if (!binding) throw new Error('Unsupported fixture binding: ' + part);
    return binding[1];
  }) : null;
  parameterNames.set(callback, names);
  return names;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function startFixture(name, setup, deps, info) {
  const ready = deferred();
  const released = deferred();
  let used = false;
  let stopped = false;
  let phase = runtime.getStore();
  const scope = {
    get signal() { return phase.signal; },
    get timers() { return phase.timers; },
    get timedOut() { return phase.timedOut; },
    get pendingSteps() { return phase.pendingSteps; },
    get softErrors() { return phase.softErrors; },
    get finished() { return phase.finished; },
    get deadline() { return phase.deadline; },
    get test() { return phase.test; },
  };
  const done = Promise.resolve().then(() => runtime.run(scope, setup, deps, async value => {
    if (used || stopped) throw new Error('Fixture ' + name + ' called use after setup or more than once');
    used = true;
    ready.resolve(value);
    await released.promise;
  }, info)).then(() => {
    if (!used) throw new Error('Fixture ' + name + ' did not call use()');
  });
  done.catch(error => ready.reject(error));
  return {
    value: ready.promise,
    async close() {
      stopped = true;
      phase = runtime.getStore();
      released.resolve();
      if (used) await done;
    },
  };
}

function checkErrors(errors) {
  const failed = errors.filter(error => !(error instanceof Skip));
  if (failed.length > 1) throw new Error(failed.map(errorText).join('\n'));
  if (failed.length) throw failed[0];
  if (errors.length) throw errors[0];
}

async function withSignalCleanup(run, worker = false) {
  const controller = new AbortController();
  const cleanups = [];
  let stopping;
  function stop(signal, exitCode) {
    if (stopping) return;
    controller.abort();
    stopping = (async () => {
      const results = await Promise.allSettled(cleanups.map(async cleanup => cleanup(signal)));
      for (const result of results) {
        if (result.status === 'rejected') console.error('Shutdown failed: ' + closeErrorText(result.reason));
      }
      exitProcess(exitCode);
    })();
  }
  const interrupt = () => stop('SIGINT', 130);
  const terminate = () => stop('SIGTERM', 143);
  const hangUp = () => stop('SIGTERM', 129);
  function onMessage(message) {
    if (message?.type !== 'shutdown') return;
    if (message.signal === 'SIGINT') interrupt();
    else if (message.signal === 'SIGTERM') terminate();
  }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  process.on('SIGHUP', hangUp);
  if (worker) process.on('message', onMessage);
  try {
    return await run({ signal: controller.signal, cleanups });
  } finally {
    await stopping;
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
    process.off('SIGHUP', hangUp);
    if (worker) process.off('message', onMessage);
  }
}

const closeErrorText = error => error?.message ?? String(error);

function browserOptions({ timeout, shareBrowser: _, expect: _expect, retries: _retries, use, cliHeadless: _headless, ...options }) {
  const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  return { timeout: timeout && Math.max(timeout, 30_000), ...launchSettings(use), ...given };
}

function checkGeolocation(value) {
  if (value === undefined || value === null) return null;
  const { latitude, longitude, accuracy = 0 } = value;
  const within = (name, number, min, max) => {
    if (typeof number !== 'number' || !(Number.isFinite(number) && number >= min && number <= max)) {
      throw new TypeError('geolocation.' + name + ' must be a number ' + (max === Infinity ? 'of at least ' + min : 'from ' + min + ' to ' + max));
    }
  };
  within('latitude', latitude, -90, 90);
  within('longitude', longitude, -180, 180);
  within('accuracy', accuracy, 0, Infinity);
  return { latitude, longitude, accuracy };
}

// A recycled page keeps its emulation, so a context with one of these gets a page of its own.
const ownPageOptions = ['storageState', 'extraHTTPHeaders', 'geolocation', 'permissions', 'httpCredentials', 'proxy'];
const canRecycleOptions = options => ownPageOptions.every(key => options[key] === undefined) && options.javaScriptEnabled !== false
  && !options.clientCertificates?.length && !options.recordHar && !options.ignoreHTTPSErrors && !options.offline && !options.bypassCSP && options.serviceWorkers !== 'block';

function sameEmulationOptions(a = {}, b = {}) {
  const va = a.viewport, vb = b.viewport;
  const sameVp = (va === vb) || (Boolean(va && vb) && va.width === vb.width && va.height === vb.height);
  return sameVp && a.colorScheme === b.colorScheme && a.reducedMotion === b.reducedMotion && a.timezoneId === b.timezoneId && a.locale === b.locale
    && a.contrast === b.contrast && a.forcedColors === b.forcedColors
    && a.userAgent === b.userAgent && Boolean(a.isMobile) === Boolean(b.isMobile) && Boolean(a.hasTouch) === Boolean(b.hasTouch)
    && (a.deviceScaleFactor ?? 1) === (b.deviceScaleFactor ?? 1)
    && a.screen?.width === b.screen?.width && a.screen?.height === b.screen?.height;
}

async function createRunnerContext(client, browserValue, settings, activeDownloads, {
  ownsPage, slot, onClosed, isDisconnected,
} = {}) {
  let geolocation = checkGeolocation(settings.geolocation);
  const { frameId } = slot ? await slot.ready : {};
  checkRecordHar(settings.recordHar);
  const certificates = settings.certificates = await loadCertificates(settings.clientCertificates);
  const tunnel = certificates && await certificateProxy({ contexts: certificates, ignoreHTTPSErrors: settings.ignoreHTTPSErrors, proxy: settings.proxy });
  const { browserContextId } = slot ?? await client.send('Target.createBrowserContext',
    { disposeOnDetach: true, ...tunnel?.params ?? contextProxyParams(settings.proxy) }).catch(error => { tunnel?.close(); throw error; });
  // The tunnel checks the server's certificate itself.
  const pageSettings = tunnel ? Object.create(settings, { ignoreHTTPSErrors: { value: true, enumerable: true } }) : settings;
  const getScope = () => runtime.getStore();
  const pages = new Set();
  const livePages = () => [...pages].filter(page => !page.isClosed());
  const recordings = new HarRecordings(livePages, client, settings.baseURL);
  if (settings.recordHar) await recordings.start(settings.recordHar);
  const routes = new Routes(settings.baseURL, () => Promise.all(livePages().map(page => page.routing.update())));
  const downloads = new DownloadStore(client, browserContextId, livePages, settings);
  const scripts = [];
  const grantedPermissions = new Map();
  let granting = Promise.resolve();
  let offline = settings.offline || undefined, primary, touched = false;
  let closing, closeReason;
  let requestContext;
  let opened = 0;
  const restoredOrigins = new Set();
  const storageOrigins = () => new Set([...restoredOrigins, ...[...pages].flatMap(page => page.sessionInfo().origins)]);
  // Reading and restoring storage needs scripts.
  const createStoragePage = () => Page.create(client, browserContextId, { ...settings, ...(tunnel && { ignoreHTTPSErrors: true }), javaScriptEnabled: true }, getScope);
  const assertOpen = () => { if (closing) throw new Error(closedMessage(closeReason)); };
  function adopt(page) {
    if (settings.slowMo || settings.logger) observePage(page);
    pages.add(page);
    page.context = () => context;
    page.enableDownloads = () => {
      activeDownloads.add(downloads);
      return downloads.enable();
    };
  }
  const applySettings = page => Promise.all([
    ...recordings.addPage(page),
    ...scripts.map(source => page.addInitScript(source)),
    ...(offline === undefined ? [] : [page.setOffline(offline)]),
    ...(geolocation ? [page.setGeolocation(geolocation)] : []),
    page.routing.update(),
  ]);
  async function openPopup({ targetId, sessionId, openerId }) {
    touched = true;
    const opener = [...pages].find(page => page.targetId === openerId);
    const page = await Page.open(client, { targetId, session: sessionId }, pageSettings, getScope, routes, undefined, page => {
      page.setOpener(opener);
      adopt(page);
      return applySettings(page);
    });
    context.emit('page', page);
    opener?.emit('popup', page);
  }
  const targets = watchTargets(client);
  targets.watch(browserContextId, target => { if (!closing) void openPopup(target).catch(() => {}); });
  const context = Object.defineProperties(manageListeners(new EventEmitter()), Object.getOwnPropertyDescriptors({
    browser: () => browserValue,
    pages: livePages,
    isClosed: () => Boolean(closing),
    setDefaultTimeout(timeout) { settings.timeout = timeout; },
    setDefaultNavigationTimeout(timeout) { settings.navigationTimeout = timeout; },
    async waitForEvent(event, options = {}) {
      const { predicate, timeout = settings.timeout, signal } = typeof options === 'function' ? { predicate: options } : options;
      const closed = () => new Error(closedMessage(closeReason));
      if (closing) throw closed();
      return waitForEvent(context, event, { predicate, timeout, signal, scope: getScope()?.signal, failures: [[context, 'close', closed]] }).promise;
    },
    get request() {
      assertOpen();
      return requestContext ??= new APIRequestContext(settings, undefined, {
        get: async () => (await client.send('Storage.getCookies', { browserContextId })).cookies
          .map(cookie => ({ ...cookie, domain: cookie.domain.toLowerCase() })),
        set: cookies => client.send('Storage.setCookies', { browserContextId, cookies }),
        storageState: options => context.storageState(options),
      }, () => getScope()?.signal);
    },
    async newPage() {
      assertOpen();
      if (ownsPage && opened) throw new Error('Please use browser.newContext()');
      const first = opened++ === 0;
      const page = first && slot
        ? Page.fromSession(client, slot.targetId, slot.sessionId, frameId, pageSettings, getScope, routes,
          slot.motionEv, slot.motionPromise, slot.isoWorld, slot.isoInstalled)
        : await Page.create(client, browserContextId, pageSettings, getScope, routes, ownsPage ? () => context.close() : undefined);
      if (first) primary = page;
      if (closing) {
        page.dispose();
        assertOpen();
      }
      adopt(page);
      try { await applySettings(page); }
      catch (error) {
        await page.close().catch(() => {});
        throw error;
      }
      context.emit('page', page);
      return page;
    },
    async setOffline(value) {
      assertOpen();
      offline = Boolean(value);
      await Promise.all(livePages().map(page => page.setOffline(offline)));
    },
    async setGeolocation(value) {
      assertOpen();
      geolocation = checkGeolocation(value);
      await Promise.all(livePages().map(page => page.setGeolocation(geolocation)));
    },
    async grantPermissions(permissions, { origin } = {}) {
      assertOpen();
      const key = origin === undefined ? undefined : new URL(origin).origin;
      const requested = permissions.map(permission => {
        if (!permissionTypes.has(permission)) throw new Error('Unknown permission: ' + permission);
        return permissionTypes.get(permission);
      });
      const operation = granting.then(async () => {
        const combined = [...new Set([...(grantedPermissions.get(key) ?? []), ...requested])];
        await client.send('Browser.grantPermissions', { permissions: combined, browserContextId, origin: key });
        grantedPermissions.set(key, combined);
      });
      granting = operation.catch(() => {});
      return operation;
    },
    async addInitScript(script, arg) {
      const source = await initScriptSource(script, arg);
      assertOpen();
      scripts.push(source);
      await Promise.all(livePages().map(page => page.addInitScript(source)));
    },
    route: (...args) => { touched = true; return routes.route(...args); },
    unroute: (...args) => { touched = true; return routes.unroute(...args); },
    unrouteAll: () => { touched = true; return routes.unrouteAll(); },
    async routeFromHAR(path, options = {}) {
      assertOpen();
      touched = true;
      if (options.update) await recordings.update(path, options);
      else await routes.route(options.url ?? '**/*', await (await import('./runner-har-router.js')).harHandler(path, options));
    },
    recordHar: (path, options, page) => recordings.update(path, options, page),
    tracing: {
      startHar: (path, options) => { assertOpen(); touched = true; return recordings.startHar(path, options); },
      stopHar: () => recordings.stopHar(),
    },
    async clearPermissions() {
      assertOpen();
      const operation = granting.then(async () => {
        grantedPermissions.clear();
        await client.send('Browser.resetPermissions', { browserContextId });
      });
      granting = operation.catch(() => {});
      return operation;
    },
    async setExtraHTTPHeaders(headers) {
      assertOpen();
      touched = true;
      settings.extraHTTPHeaders = checkHeaders(headers);
      await Promise.all(livePages().map(page => page.updateExtraHeaders()));
    },
    async setHTTPCredentials(credentials) {
      assertOpen();
      touched = true;
      settings.httpCredentials = credentials ?? undefined;
      await Promise.all(livePages().map(page => page.routing.update()));
    },
    async storageState(options) {
      assertOpen();
      return saveStorageState(client, browserContextId,
        { pages: livePages(), origins: storageOrigins(), createPage: createStoragePage }, options);
    },
    async setStorageState(state) {
      assertOpen();
      touched = true;
      await Promise.all(livePages().map(page => page.clearCache()));
      const origins = await applyStorageState(client, browserContextId, createStoragePage, state, { replace: storageOrigins() });
      restoredOrigins.clear();
      for (const origin of origins) restoredOrigins.add(origin);
    },
    async cookies(urls) {
      assertOpen();
      const { cookies } = await client.send('Storage.getCookies', { browserContextId });
      return filterCookies(cookies.map(fromProtocolCookie), urls);
    },
    async addCookies(cookies) {
      assertOpen();
      await client.send('Storage.setCookies', { browserContextId, cookies: cookies.map(toProtocolCookie) });
    },
    async clearCookies({ name, domain, path } = {}) {
      assertOpen();
      if (name === undefined && domain === undefined && path === undefined) {
        await client.send('Storage.clearCookies', { browserContextId });
        return;
      }
      const matches = (filter, value) => filter === undefined
        || (filter instanceof RegExp ? new RegExp(filter).test(value) : filter === value);
      const { cookies } = await client.send('Storage.getCookies', { browserContextId });
      const expired = cookies.filter(cookie => matches(name, cookie.name) && matches(domain, cookie.domain)
        && matches(path, cookie.path)).map(({ name, value, domain, path, secure, httpOnly, sameSite, partitionKey,
          sourceScheme, sourcePort }) => ({
        name, value, domain, path, secure, httpOnly, sameSite, partitionKey, sourceScheme, sourcePort, expires: 0,
      }));
      if (expired.length) await client.send('Storage.setCookies', { browserContextId, cookies: expired });
    },
    close({ reason } = {}) {
      closeReason ??= reason;
      return closing ??= (async () => {
        await requestContext?.dispose();
        let harError;
        if (!isDisconnected?.()) await recordings.saveAll().catch(error => { harError = error; });
        for (const page of pages) {
          page.closeReason ??= reason;
          page.dispose();
        }
        try {
          if (!isDisconnected?.()) await client.send('Target.disposeBrowserContext', { browserContextId });
          if (harError) throw harError;
        } finally {
          targets.unwatch(browserContextId);
          activeDownloads.delete(downloads);
          tunnel?.close();
          try { await downloads.close(); }
          finally {
            onClosed?.(context);
            context.emit('close', context);
          }
        }
        checkErrors([...pages].flatMap(page => page.routing.errors));
      })();
    },
    async [Symbol.asyncDispose]() { await context.close(); },
  }));
  if (settings.logger) observeContext(context, settings);
  context.on('newListener', event => {
    if (event !== 'download') return;
    touched = true;
    activeDownloads.add(downloads);
    void downloads.enable().catch(() => {});
  });
  if (settings.storageState !== undefined || settings.permissions?.length) {
    try {
      if (settings.permissions?.length) await context.grantPermissions(settings.permissions);
      if (settings.storageState !== undefined) {
        const origins = await applyStorageState(client, browserContextId, createStoragePage, settings.storageState);
        for (const origin of origins) restoredOrigins.add(origin);
      }
    }
    catch (error) {
      await context.close().catch(() => {});
      throw error;
    }
  }
  return { context, browserContextId, client, getPrimary: () => primary,
    canRecycle: () => !closing && canRecycleOptions(settings) && !geolocation && opened === 1 && !requestContext && !touched && !scripts.length && !grantedPermissions.size && offline === undefined
      && Boolean(primary?.isRecyclable()) && primary.routing.errors.length === 0 };
}

function createBrowser(createContext) {
  return {
    async newContext(pageOptions) {
      checkContextOptions(pageOptions);
      return createContext(pageOptions, false);
    },
    async newPage(pageOptions) {
      checkContextOptions(pageOptions);
      const context = await createContext(pageOptions, true);
      try { return await context.newPage(); }
      catch (error) {
        await context.close().catch(() => {});
        throw error;
      }
    },
  };
}

const attachments = new AsyncLocalStorage();

const launchOptionNames = new Set(['args', 'artifactsDir', 'channel', 'chromiumSandbox', 'downloadsPath', 'env', 'executablePath',
  'handleSIGHUP', 'handleSIGINT', 'handleSIGTERM', 'headless', 'ignoreDefaultArgs', 'logger', 'proxy', 'slowMo', 'timeout', 'tracesDir']);

export const chromium = {
  /** Launches another browser. Options left out come from `use.launchOptions`, as in Playwright Test. */
  async launch(options = {}) {
    const unknown = Object.keys(options).filter(key => !launchOptionNames.has(key));
    if (unknown.length) throw new Error('Unsupported browser launch options: ' + unknown.join(', '));
    const worker = attachments.getStore();
    const settings = { ...worker?.launchDefaults?.(), ...defined(options) };
    const signal = AbortSignal.any([runtime.getStore()?.signal, worker?.controller.signal].filter(Boolean));
    const client = await launchDirect({ ...launchSettings({ launchOptions: settings }), engine: settings.engine, headless: settings.headless }, signal);
    const baseTimeout = worker?.timeout === undefined ? 30_000 : worker.timeout && Math.max(worker.timeout, 30_000);
    return attachedBrowser(logProtocol(client, settings.logger), baseTimeout, worker?.browsers, launchContext(settings));
  },
  async connectOverCDP(endpoint, options = {}) {
    if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Expected a CDP endpoint URL string');
    if (options === null || typeof options !== 'object' || Array.isArray(options)
      || Reflect.ownKeys(options).some(key => key !== 'timeout')) {
      throw new TypeError('Unsupported CDP connection option. Only timeout is supported');
    }
    const timeout = operationTimeout(options.timeout);
    if (!timeout) throw new TypeError('CDP connection timeout must be greater than zero');
    const worker = attachments.getStore();
    const baseTimeout = worker?.timeout === undefined ? 30_000 : worker.timeout && Math.max(worker.timeout, 30_000);
    const clientTimeout = baseTimeout && Math.max(baseTimeout, timeout);
    const deadline = AbortSignal.timeout(timeout);
    const signal = AbortSignal.any([deadline, runtime.getStore()?.signal, worker?.controller.signal].filter(Boolean));
    let client;
    let probing = false;
    const abort = () => { void client.close(); };
    try {
      client = await launchDirect({ cdpUrl: endpoint, timeout: clientTimeout }, signal);
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      probing = true;
      await client.send('Target.getBrowserContexts');
      signal.throwIfAborted();
    } catch (error) {
      await client?.close();
      if (deadline.aborted) throw new Error('CDP connection timed out after ' + timeout + ' ms');
      signal.throwIfAborted();
      if (probing) throw new Error('CDP endpoint did not respond as a browser-level connection');
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
    }
    return attachedBrowser(client, baseTimeout, worker?.browsers);
  },
};

function attachedBrowser(client, timeout, workerBrowsers, launched) {
  const contexts = new Set();
  const downloads = new Set();
  let disconnected = false;
  let closing;
  const browser = createBrowser(async (pageOptions, ownsPage) => {
    if (closing) throw new Error('CDP browser connection is closed');
    const settings = { timeout, ...launched, ...defined({ ...runtime.getStore()?.pageOptions, ...pageOptions }) };
    const { context } = await createRunnerContext(client, browser, { ...settings, ...contextTimeouts(settings) }, downloads, {
      ownsPage, onClosed: context => contexts.delete(context), isDisconnected: () => disconnected,
    });
    if (closing) {
      await context.close().catch(() => {});
      throw new Error('CDP browser connection is closed');
    }
    contexts.add(context);
    return context;
  });
  browser.close = () => closing ??= (async () => {
    try {
      const results = await Promise.allSettled([...contexts].map(context => context.close()));
      checkErrors(results.filter(result => result.status === 'rejected').map(result => result.reason));
    } finally {
      await client.close();
      workerBrowsers?.delete(browser);
    }
  })();
  client.once('disconnect', () => {
    disconnected = true;
    void browser.close().catch(() => {});
  });
  workerBrowsers?.add(browser);
  return browser;
}

function execute(units, options, workerIndex, shutdown, report, shared = false) {
  const controller = new AbortController();
  const browsers = new Set();
  return attachments.run({ controller, browsers, timeout: options.timeout }, () => executeWorker(units, options, workerIndex, shutdown, report, shared));
}

async function executeWorker(units, options, workerIndex, shutdown, report, shared) {
  let reported = 0;
  const attached = attachments.getStore();
  const { timeout, retries = 0 } = options;
  const browsers = new Map();
  const browserFixtures = new Map();
  const activeDownloads = new Set();
  let recycled = null;
  const targets = [];
  /** The browser that these options launch. Tests with equal launch options share one. */
  function targetFor({ headless, channel, launchOptions = {} }) {
    const known = targets.find(target => target.headless === headless && target.channel === channel
      && isDeepStrictEqual(target.launchOptions, launchOptions));
    if (known) return known;
    const target = { headless, channel, launchOptions };
    targets.push(target);
    return target;
  }
  const configured = mergeUse(options.use);
  const configTarget = targetFor({ ...configured, headless: options.headless ?? true });
  function getBrowser(target) {
    if (!browsers.has(target)) {
      const { headless, channel, launchOptions } = target;
      const launch = { ...browserOptions({ ...options, use: { channel, launchOptions } }), headless };
      const client = shared && target === configTarget
        ? Promise.resolve(sharedBrowserClient(launch.timeout))
        : launchDirect(launch, shutdown.signal);
      browsers.set(target, launchOptions.logger ? client.then(client => logProtocol(client, launchOptions.logger)) : client);
    }
    return browsers.get(target);
  }
  attached.launchDefaults = () => ({ ...browserOptions(options), headless: configTarget.headless, ...launchContext(configTarget.launchOptions) });
  const disposeRecycled = async slot => {
    if (!slot) return;
    await slot.ready.catch(() => {});
    const client = await browsers.get(slot.target)?.catch(() => {});
    await client?.send('Target.disposeBrowserContext', { browserContextId: slot.browserContextId }).catch(() => {});
  };
  function browserFor(target) {
    if (!browserFixtures.has(target)) {
      const createContext = (pageOptions, ownsPage) => newContext(browser, target, {
        ...(runtime.getStore()?.pageOptions ?? configured), ...pageOptions,
      }, { ownsPage }).then(result => result.context);
      const browser = createBrowser(createContext);
      browserFixtures.set(target, browser);
    }
    return browserFixtures.get(target);
  }
  async function newContext(browser, target, pageOptions, contextOptions) {
    const client = await getBrowser(target);
    const settings = { engine: options.engine, executablePath: options.executablePath, ...launchContext(target.launchOptions),
      ...defined(pageOptions), ...contextTimeouts({ timeout, ...pageOptions }) };
    return { ...await createRunnerContext(client, browser, settings, activeDownloads, contextOptions), target };
  }
  let closeError;
  const closeBrowser = async () => {
    attached.controller.abort();
    const detached = Promise.allSettled([...attached.browsers].map(browser => browser.close()));
    const slot = recycled;
    recycled = null;
    await disposeRecycled(slot);
    const closed = await Promise.allSettled([...browsers.values()].map(async browser => {
      const client = await browser.catch(error => {
        if (shutdown.signal.aborted && error !== shutdown.signal.reason) throw error;
      });
      await client?.close();
    }));
    const cleaned = await Promise.allSettled([...activeDownloads].map(downloads => downloads.close()));
    activeDownloads.clear();
    checkErrors([...closed, ...cleaned, ...await detached].filter(result => result.status === 'rejected').map(result => result.reason));
  };
  shutdown.cleanups.push(closeBrowser);
  const workerCache = new Map();
  const configuredFixtures = new Map();
  const workerInstances = [];
  const remaining = new Map();
  const started = new Map();

  async function tearDown(instances, errors, title) {
    for (const instance of instances.reverse()) {
      try { await withTimeout(() => instance.close(), timeout, title + ' fixture teardown'); }
      catch (error) { errors.push(error); }
    }
  }

  function testScope(entry, info) {
    const cache = new Map();
    const instances = [];
    let context, opening, page;
    let managedContext = null;

    const pageOptions = { timeout: info.timeout, ...mergeUse(options.use, entry.groups.map(group => group.options)) };
    const fixtureOptions = new Map(entry.groups.flatMap(group => [...group.fixtureOptions]));
    selectors.setTestIdAttribute(pageOptions.testIdAttribute || 'data-testid');
    const headless = options.cliHeadless ?? pageOptions.headless ?? pageOptions.launchOptions?.headless ?? true;
    const target = targetFor({ ...pageOptions, headless });
    const defaultBrowser = browserFor(target);
    function getContext(browserFixture) {
      return opening ??= runtime.getStore().withoutDeadline(() => runtime.exit(async () => {
        shutdown.signal.throwIfAborted();
        const recyclableOpts = canRecycleOptions(pageOptions);
        if (browserFixture === defaultBrowser && recyclableOpts) {
          const slot = recycled;
          recycled = null;
          if (slot && slot.target === target && sameEmulationOptions(slot.pageOptions, pageOptions)) {
            try {
              managedContext = await newContext(defaultBrowser, target, pageOptions, { slot });
              return context = managedContext.context;
            } catch {
              await disposeRecycled(slot);
            }
          } else if (slot) void disposeRecycled(slot);
          managedContext = await newContext(defaultBrowser, target, pageOptions);
          return context = managedContext.context;
        }
        return context = await browserFixture.newContext(pageOptions);
      }));
    }

    async function resolveFixture(name, fixtures, chain = [], worker = false) {
      const previous = chain.at(-1);
      const definition = previous?.name === name ? previous.definition.inherited : fixtures.get(name);
      runtime.getStore().signal.throwIfAborted();
      if (!definition) {
        if (name === 'browserName' || name === 'isMobile' || name === 'javaScriptEnabled') {
          if (worker && name !== 'browserName') throw new Error('Worker fixture cannot depend on test fixture: ' + name);
          if (name === 'javaScriptEnabled') {
            const value = pageOptions.javaScriptEnabled ?? true;
            return { instance: value, value };
          }
          const value = name === 'browserName' ? pageOptions.defaultBrowserType ?? 'chromium' : Boolean(pageOptions.isMobile ?? false);
          return { instance: value, value };
        }
        if (name === 'browser') {
          await runtime.getStore().withoutDeadline(() => runtime.exit(() => getBrowser(target)));
          const browserValue = browserFor(target);
          return { instance: browserValue, value: browserValue };
        }
        if (name === 'request') {
          if (worker) throw new Error('Worker fixture cannot depend on test fixture: ' + name);
          let instance = cache.get('request');
          if (!instance) {
            const { baseURL, extraHTTPHeaders, storageState, userAgent, ignoreHTTPSErrors, httpCredentials, proxy, clientCertificates } = pageOptions;
            const value = createRequestContext({ baseURL, extraHTTPHeaders, storageState, userAgent, ignoreHTTPSErrors, httpCredentials, proxy, clientCertificates }, () => runtime.getStore()?.signal);
            instance = { value, close: async () => (await value.catch(() => {}))?.dispose() };
            cache.set('request', instance);
            instances.push(instance);
          }
          return { instance, value: await instance.value };
        }
        if (name === 'context' || name === 'page' || name === 'baseURL') {
          if (worker) throw new Error('Worker fixture cannot depend on test fixture: ' + name);
          if (name === 'baseURL') return { instance: pageOptions.baseURL, value: pageOptions.baseURL };
          if (name === 'context') {
            const { value } = await resolveFixture('browser', fixtures, chain);
            const base = await getContext(value);
            return { instance: base, value: base };
          }
          const { value } = await resolveFixture('context', fixtures, chain);
          page ??= await runtime.getStore().withoutDeadline(() => runtime.exit(() => value.newPage()));
          return { instance: page, value: page };
        }
        if (previous?.name === name) {
          throw new Error('Fixture dependency cycle: ' + [...chain.map(item => item.name), name].join(' -> '));
        }
        throw new Error('Unknown fixture: ' + name);
      }
      if (worker && definition.scope !== 'worker') throw new Error('Worker fixture cannot depend on test fixture: ' + name);
      const override = fixtureOptions.get(definition.optionKey);
      if (override?.value !== undefined) return { instance: override, value: override.value };
      if (definition.configurable && options.use?.[name] !== undefined) {
        if (!configuredFixtures.has(name)) configuredFixtures.set(name, { instance: {}, value: options.use[name] });
        return configuredFixtures.get(name);
      }
      if (chain.some(item => item.definition === definition)) {
        throw new Error('Fixture dependency cycle: ' + [...chain.map(item => item.name), name].join(' -> '));
      }
      const isWorker = definition.scope === 'worker';
      const dependencies = [];
      const args = [];
      const names = fixtureNames(definition.setup);
      if (!names) throw new Error('Fixture setup must destructure its dependencies: ' + name);
      for (const dep of names) {
        const { instance, value } = await resolveFixture(dep, fixtures, [...chain, { name, definition }], isWorker);
        dependencies.push(instance);
        args.push([dep, value]);
      }
      runtime.getStore().signal.throwIfAborted();
      const table = isWorker ? workerCache : cache;
      let entries = table.get(definition);
      if (!entries) table.set(definition, entries = []);
      let instance = entries.find(record => record.dependencies.every((dep, index) => dep === dependencies[index]))?.instance;
      if (!instance) {
        instance = startFixture(name, definition.setup, Object.fromEntries(args), info);
        entries.push({ dependencies, instance });
        (isWorker ? workerInstances : instances).push(instance);
      }
      return { instance, value: await instance.value };
    }

    return {
      async auto(scope, fixtures = entry.fixtures) {
        runtime.getStore().pageOptions = pageOptions;
        for (const [name, definition] of fixtures) {
          if (definition.scope === scope && definition.auto) await resolveFixture(name, fixtures);
        }
      },
      async invoke(callback, fixtures = entry.fixtures) {
        runtime.getStore().pageOptions = pageOptions;
        const args = [];
        const names = fixtureNames(callback) ?? [...new Set(['page', 'isMobile', 'browserName', 'javaScriptEnabled',
          'baseURL', 'request', ...fixtures.keys()])];
        for (const name of names) args.push([name, (await resolveFixture(name, fixtures)).value]);
        runtime.getStore().signal.throwIfAborted();
        return callback(Object.fromEntries(args), info);
      },
      async close(errors) {
        await tearDown(instances, errors, entry.name);
        await opening?.catch(() => {});
        if (errors.length === 0 && !shutdown.signal.aborted && managedContext?.canRecycle() && !recycled) {
          const primary = managedContext.getPrimary();
          const desc = primary.recycleDescriptor();
          primary.dispose();
          const ready = Page.resetForRecycle(
            managedContext.client, managedContext.browserContextId,
            desc.targetId, desc.sessionId, desc.frameId, desc.origins,
          );
          void ready.catch(() => {});
          recycled = {
            browserContextId: managedContext.browserContextId,
            target: managedContext.target,
            pageOptions,
            ...desc,
            ready,
          };
          return;
        }
        try { await context?.close(); }
        catch (error) { errors.push(error); }
      },
    };
  }

  function callbackFixtures(entry, fixtures) {
    return fixtures === entry.fixtures || !fixtures.size ? entry.fixtures : new Map([...fixtures, ...entry.fixtures]);
  }

  function invokeHook(scope, entry, { callback, fixtures }) {
    return scope.invoke(callback, callbackFixtures(entry, fixtures));
  }

  async function allHooks(entry, info, group, kind) {
    if (!group.hooks[kind].length) return;
    const scope = testScope(entry, info);
    const errors = [];
    for (const hook of group.hooks[kind]) {
      try { await withTimeout(() => invokeHook(scope, entry, hook), info.timeout, group.title + ' ' + kind); }
      catch (error) {
        errors.push(error);
        if (kind === 'beforeAll') break;
      }
    }
    await scope.close(errors);
    checkErrors(errors);
  }

  async function run(entry, info) {
    const { groups, body, name } = entry;
    const scope = testScope(entry, info);
    await withTimeout(async () => {
      await scope.auto('worker');
      for (const group of groups) {
        for (const kind of hookNames) {
          for (const hook of group.hooks[kind]) {
            if (hook.fixtures !== entry.fixtures) await scope.auto('worker', callbackFixtures(entry, hook.fixtures));
          }
        }
      }
    }, info.timeout, name + ' worker fixture setup');
    for (const group of groups) {
      if (!started.has(group)) {
        started.set(group, null);
        try { await allHooks(entry, info, group, 'beforeAll'); }
        catch (error) { started.set(group, { error }); }
      }
      if (started.get(group)) throw started.get(group).error;
    }
    const entered = [];
    const errors = [];
    try {
      await withTimeout(async signal => {
        for (const group of groups) {
          for (const { callback, fixtures, description } of group.skips) {
            if (await scope.invoke(callback, callbackFixtures(entry, fixtures))) throw new Skip(description);
          }
        }
        await scope.auto('test');
        for (const group of groups) {
          entered.push(group);
          for (const hook of group.hooks.beforeEach) {
            await invokeHook(scope, entry, hook);
            signal.throwIfAborted();
          }
        }
        await scope.invoke(body);
      }, info.timeout, name, info);
    } catch (error) {
      errors.push(error);
    } finally {
      for (const group of entered.reverse()) {
        for (const hook of group.hooks.afterEach) {
          try { await withTimeout(() => invokeHook(scope, entry, hook), info.timeout, group.title + ' afterEach', info); }
          catch (error) { errors.push(error); }
        }
      }
      await scope.close(errors);
    }
    checkErrors(errors);
  }
  timerHook.enable();
  const release = containStrayErrors(report);
  try {
    for await (const cases of units) {
      for (const { groups } of cases) for (const group of groups) remaining.set(group, (remaining.get(group) ?? 0) + 1);
      for (const entry of cases) {
        shutdown.signal.throwIfAborted();
        const configuration = Object.assign({}, ...entry.groups.map(group => group.configuration));
        const entryTimeout = configuration.timeout ?? timeout;
        const entryRetries = configuration.retries ?? retries;
        const info = {
          workerIndex, parallelIndex: workerIndex, title: entry.title, titlePath: [...entry.titlePath],
          file: entry.file, retry: 0, timeout: entryTimeout,
        };
        let result;
        const began = performance.now();
        const endingGroups = [...entry.groups].reverse().filter(group => remaining.get(group) === 1);
        const test = activeTest = { errors: [] };
        for (let retry = entry.retry ?? 0; retry <= entryRetries; retry++) {
          shutdown.signal.throwIfAborted();
          if (retry) report.retry?.(retry);
          info.retry = retry;
          info.timeout = entryTimeout;
          try { await run(entry, info); result = { name: entry.name, status: 'passed' }; }
          catch (error) { result = failure(entry.name, error); }
          // A rejection that nothing handles surfaces only after pending promises settle.
          await settled();
          for (const error of test.errors.splice(0)) {
            if (result.status === 'failed') result.error += '\n' + errorText(error);
            else result = failure(entry.name, error);
          }
          for (const group of endingGroups) {
            if (result.status === 'failed' && retry < entryRetries && !started.get(group)?.error) continue;
            if (!started.has(group)) continue;
            try { await allHooks(entry, info, group, 'afterAll'); }
            catch (error) {
              if (result.status === 'failed') result.error += '\n' + errorText(error);
              else result = failure(entry.name, error);
            } finally { started.delete(group); }
          }
          if (result.status !== 'failed') break;
          if (retry < entryRetries) {
            for (const group of entry.groups) {
              if (started.get(group)?.error) started.delete(group);
            }
          }
        }
        for (const group of entry.groups) remaining.set(group, remaining.get(group) - 1);
        report.add({ ...result, duration: Math.round(performance.now() - began) });
        test.index = reported++;
      }
    }
    const errors = [];
    await tearDown(workerInstances, errors, 'Worker');
    if (errors.length) report.amend(reported - 1, errors.map(errorText).join('\n'));
  } finally {
    timerHook.disable();
    try { await closeBrowser(); }
    catch (error) { closeError = closeErrorText(error); }
    await settled();
    release();
    activeTest = undefined;
  }
  return { closeError };
}

const workerFlag = '--bloodwright-test-worker';

export function legacyTypeScriptArgs() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return (major > 22 || major === 22 && minor >= 7) && !nodeModule.stripTypeScriptTypes
    ? ['--experimental-transform-types'] : [];
}

async function workerExitedWithin(child, timeout) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return true;
  try {
    await once(child, 'exit', { signal: AbortSignal.timeout(timeout) });
    return true;
  } catch (error) {
    if (error.name === 'AbortError') return false;
    throw error;
  }
}

function forkWorker() {
  const execArgv = legacyTypeScriptArgs().filter(flag => process.execArgv.includes(flag) || process.features.typescript === 'transform');
  const child = fork(fileURLToPath(import.meta.url), [workerFlag], { execArgv });
  // An early spawn failure also fails the first send, which is what reports it.
  child.on('error', () => {});
  return child;
}

/** Runs units in one worker. A worker that dies fails only its running test and hands back the rest as `unfinished`. */
function worker(child, unit, nextUnit, tests, knownFiles, options, workerIndex, shutdown, sharing, project) {
  return new Promise((resolve, reject) => {
    sharing?.serve(child);
    shutdown.cleanups.push(async signal => {
      if (child.connected) child.send({ type: 'shutdown', signal }, () => {});
      if (await workerExitedWithin(child, 2500)) return;
      child.kill('SIGKILL');
      if (!await workerExitedWithin(child, 500)) throw new Error('Test worker did not exit: ' + child.pid);
    });
    let reply;
    const report = collectResults();
    let done = 0, attempt = unit.retry ?? 0;
    function send(message) {
      child.send(message, error => {
        // A dead worker also emits `exit`, which settles its tests.
        if (error && !shutdown.signal.aborted && child.exitCode === null && child.signalCode === null) {
          child.kill();
          reject(error);
        }
      });
    }
    child.on('message', message => {
      switch (message.type) {
        case 'cdp': return;
        case 'result':
          report.add(message.result);
          done++;
          attempt = 0;
          return;
        case 'amend': report.amend(message.index, message.error); return;
        case 'retry': attempt = message.retry; return;
        case 'ready':
          if (shutdown.signal.aborted) return;
          unit = nextUnit();
          done = 0;
          send(unit ?? null);
          return;
        default: reply = message;
      }
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      const { results } = report;
      if (reply?.error) return reject(new Error(reply.error));
      if (code === 0 && reply) return resolve({ results, closeError: reply.closeError });
      const exit = 'Test worker exited with ' + (signal ?? code);
      const [running, ...rest] = unit?.ids.slice(done) ?? [];
      if (shutdown.signal.aborted || !running && !results.length) return reject(new Error(exit));
      if (!running) {
        report.amend(results.length - 1, exit + ' after its tests ran');
        return resolve({ results, crashed: true });
      }
      const entry = tests.get(running);
      const retries = Object.assign({}, ...entry.groups.map(group => group.configuration)).retries ?? options.retries ?? 0;
      if (attempt < retries) return resolve({ results, unfinished: { file: unit.file, ids: [running, ...rest], retry: attempt + 1 } });
      report.add({ name: entry.name, status: 'failed', duration: 0, error: exit + ' while running this test' });
      resolve({ results, crashed: true, unfinished: rest.length ? { file: unit.file, ids: rest } : undefined });
    });
    send({ unit, knownFiles, options, workerIndex, shared: Boolean(sharing), project });
  });
}

// The next unit from the parent, skipping shared-browser traffic on the same channel.
async function nextMessage(signal) {
  for await (const [message] of on(process, 'message', { signal })) {
    if (message?.type !== 'cdp' && message?.type !== 'cdp-closed') return message;
  }
}

async function* workerUnits(unit, knownFiles, { signal }, project) {
  const roots = createSpecRoots(knownFiles);
  const loaded = new Map();
  while (unit) {
    const { file, ids, retry } = unit;
    let byId = loaded.get(file);
    if (!byId) {
      const cases = await collectSpecs([file], roots);
      byId = new Map(cases.map(entry => [entry.id, entry]));
      loaded.set(file, byId);
    }
    const selected = ids.map(id => byId.get(id));
    if (selected.some(entry => !entry || entry.skipped)) throw new Error('Worker and parent discovered different tests');
    yield selected.map((entry, index) => ({ ...inProject(entry, project), retry: index ? undefined : retry }));
    signal.throwIfAborted();
    [unit] = await Promise.all([
      nextMessage(signal),
      new Promise((resolve, reject) => process.send({ type: 'ready' }, error => error ? reject(error) : resolve())),
    ]);
  }
}

const workerReport = Object.fromEntries(Object.entries({
  add: result => ({ type: 'result', result }),
  amend: (index, error) => ({ type: 'amend', index, error }),
  retry: retry => ({ type: 'retry', retry }),
}).map(([name, message]) => [name, (...args) => { if (process.connected) process.send(message(...args), () => {}); }]));

function workerMain() {
  process.once('message', async ({ unit, knownFiles, options, workerIndex, shared, project }) => {
    await withSignalCleanup(async shutdown => {
      let reply;
      try {
        reply = await assertions.run(options.expect,
          () => execute(workerUnits(unit, knownFiles, shutdown, project), options, workerIndex, shutdown, workerReport, shared));
      } catch (error) { reply = { error: errorText(error) }; }
      if (shutdown.signal.aborted || !process.connected) return;
      await new Promise(resolve => process.send(reply, () => {
        if (process.connected) process.disconnect();
        resolve();
      }));
    }, true);
  });
}

function workUnits(active, parallel, fullyParallel) {
  const ordered = new Map();
  const units = [];
  for (const entry of active) {
    const root = entry.groups[0];
    const mode = entry.groups.findLast(group => group.configuration.mode !== undefined)?.configuration.mode;
    if (!root.serial && (mode === 'parallel' || (mode !== 'default' && parallel && (fullyParallel || !root.wholeFile)))) {
      units.push({ file: entry.file, ids: [entry.id] });
    } else {
      let unit = ordered.get(entry.file);
      if (!unit) {
        unit = { file: entry.file, ids: [] };
        ordered.set(entry.file, unit);
        units.push(unit);
      }
      unit.ids.push(entry.id);
    }
  }
  return units.sort((a, b) => b.ids.length - a.ids.length);
}

function titleFilter(grep, project) {
  if (grep === undefined) return () => true;
  const patterns = [grep].flat().map(value => {
    const literal = typeof value === 'string' && /^\/(.*)\/([a-z]*)$/.exec(value);
    return literal ? new RegExp(literal[1], literal[2])
      : typeof value === 'string' ? new RegExp(value, 'i') : new RegExp(value);
  });
  return entry => patterns.some(pattern => {
    pattern.lastIndex = 0;
    return pattern.test([project, ...entry.titlePath].filter(Boolean).join(' '));
  });
}

export async function runTests(paths = [], options = {}) {
  return withSignalCleanup(shutdown => run(paths, options, shutdown));
}

function inProject(entry, project) {
  return project ? { ...entry, name: '[' + project + '] ' + entry.name } : entry;
}

async function run(paths, { config: configPath, project: selected, workers: cliWorkers, timeout: cliTimeout,
  grep: cliGrep, durations = false, headless: cliHeadless, ...options }, shutdown) {
  const { config, root, configured } = await loadConfig(configPath, setLoaderActive);
  const workers = workerCount(cliWorkers ?? config.workers);
  const projects = projectOptions(config, root, selected === undefined ? undefined : [selected].flat(), specPattern);
  for (const project of projects) {
    const found = await specFiles(paths.length ? paths : [project.testDir], configured ? project.matchesFile : undefined);
    if (configured && paths.length) {
      const testDir = await realpath(project.testDir);
      project.files = new Set(found.filter(file => {
        const within = relative(testDir, file);
        return !isAbsolute(within) && within !== '..' && !within.startsWith('..' + sep);
      }));
    } else project.files = new Set(found);
  }
  const files = [...new Set(projects.flatMap(project => [...project.files]))];
  const discovered = await collect(files);
  if (config.forbidOnly && discovered.some(entry => entry.focused)) throw new Error('test.only and test.describe.only are forbidden');
  for (const project of projects) {
    const grep = titleFilter(cliGrep ?? project.grep, project.name);
    const invert = titleFilter(project.grepInvert, project.name);
    project.cases = discovered.filter(entry => project.files.has(entry.file) && grep(entry)
      && (project.grepInvert === undefined || !invert(entry)));
    if (!Number.isSafeInteger(project.retries ?? 0) || (project.retries ?? 0) < 0) {
      throw new Error('Retries must be a non-negative integer');
    }
  }
  const total = projects.reduce((sum, project) => sum + project.cases.length, 0);
  if (!total) throw new Error('No tests found');
  const focused = projects.some(project => project.cases.some(entry => entry.focused && !entry.skipped));
  const runs = projects.map(project => {
    const active = project.cases.filter(entry => !entry.skipped && (!focused || entry.focused))
      .map(entry => inProject(entry, project.name));
    return { project, active, units: workUnits(active, project.fullyParallel ?? !configured, project.fullyParallel === true) };
  }).filter(({ active }) => active.length);
  const reports = [];
  // Workers boot while the web servers start, and load no test file until they get their first unit.
  const booted = config.webServer && workers > 1 && runs.length
    ? Array.from({ length: Math.min(workers, runs[0].units.length) }, forkWorker) : [];
  let closeWebServers;
  try {
    closeWebServers = await startWebServers(config.webServer, root, shutdown);
    for (const { project, active, units } of runs) {
      const { use, retries, expect } = project;
      if (workers > 1) checkTransferable(use);
      const execution = { ...options, use, retries, cliHeadless, headless: cliHeadless ?? use.headless ?? use.launchOptions?.headless,
        timeout: operationTimeout(cliTimeout ?? project.timeout),
        expect: { timeout: expect?.timeout === undefined ? undefined : operationTimeout(expect.timeout), toPass: expect?.toPass } };
      reports.push(...await runProject(active, units, files, workers, execution, shutdown, project.name, booted));
    }
  } finally {
    for (const child of booted) child.kill();
    await closeWebServers?.();
  }
  return reportResults(reports, total, durations, shutdown);
}

/** Workers receive `use` as JSON, which would silently change a function, RegExp or Date. */
function checkTransferable(use) {
  for (const [name, value] of Object.entries(use)) {
    if (value !== undefined && !isDeepStrictEqual(JSON.parse(JSON.stringify(value) ?? 'null'), value)) {
      throw new Error('use.' + name + ' must be plain JSON data to run with more than one worker. Use --workers 1');
    }
  }
}

async function runProject(active, units, files, workers, execution, shutdown, project, booted) {
  if (workers === 1) {
    const report = collectResults();
    const { closeError } = await assertions.run(execution.expect, () => execute([active], execution, 0, shutdown, report));
    return [{ results: report.results, closeError }];
  }
  const queue = [...units];
  const tests = new Map(active.map(entry => [entry.id, entry]));
  const sharing = execution.shareBrowser ? shareBrowser(browserOptions(execution), shutdown.signal) : undefined;
  if (sharing) shutdown.cleanups.push(sharing.close);
  async function runSlot(index) {
    const reports = [];
    let unit = queue.shift();
    while (unit) {
      const report = await worker(booted.shift() ?? forkWorker(), unit, () => queue.shift(), tests, files, execution, index,
        shutdown, sharing, project);
      reports.push(report);
      unit = report.unfinished ?? (report.crashed ? queue.shift() : undefined);
    }
    return reports;
  }
  const batches = await Promise.allSettled(Array.from({ length: Math.min(workers, units.length) }, (_, index) => runSlot(index)));
  await sharing?.close();
  const error = batches.find(batch => batch.status === 'rejected');
  if (error) throw error.reason;
  return batches.flatMap(batch => batch.value);
}

function reportResults(reports, total, durations, shutdown) {
  shutdown.signal.throwIfAborted();
  const results = reports.flatMap(report => report.results);
  for (const { name, status, duration, error } of results) {
    const line = { passed: 'PASS ', failed: 'FAIL ', skipped: 'SKIP ' }[status] + name
      + (durations ? ' (' + duration + ' ms)' : '');
    if (status === 'failed') console.error(line + '\n' + error);
    else if (durations) console.log(line);
  }
  const passed = results.filter(result => result.status === 'passed').length;
  const failed = results.filter(result => result.status === 'failed').length;
  const skipped = total - passed - failed;
  console.log(passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped');
  const closeErrors = reports.filter(report => report.closeError !== undefined)
    .map(report => report.closeError.replace(/\s*\n\s*/g, ' '));
  if (closeErrors.length) throw new Error('Browser teardown failed: ' + closeErrors.join('; '));
  return { passed, failed, skipped };
}

if (process.send && process.argv[2] === workerFlag && process.argv[1] === fileURLToPath(import.meta.url)) workerMain();
