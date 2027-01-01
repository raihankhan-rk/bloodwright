import { AsyncLocalStorage, createHook } from 'node:async_hooks';
import { fork } from 'node:child_process';
import { EventEmitter, on, once } from 'node:events';
import { existsSync } from 'node:fs';
import { readdir, realpath, rm, stat } from 'node:fs/promises';
import nodeModule, { register } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setImmediate as settled } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { MessageChannel } from 'node:worker_threads';
import { launchDirect } from './direct.js';
import { shareBrowser, sharedBrowserClient } from './shared-browser.js';
import { browserPath, operationTimeout, timeoutSignal } from './launcher.js';
import { disposable, installBinding } from './runner-bindings.js';
import { devices } from './runner-devices.js';
import { cookieFilter, filterCookies, fromProtocolCookie, toProtocolCookie } from './runner-cookies.js';
import { listenForClients } from './runner-browser-server.js';
import { browserBase, connected } from './runner-browser.js';
import { CDPSession } from './runner-cdp-session.js';
import { Credentials } from './runner-credentials.js';
import { Debugger } from './runner-debugger.js';
import { closedMessage, manageListeners, TimeoutError, waitForEvent } from './runner-events.js';
import { Frame } from './runner-handles.js';
import { expect, setExpectScope } from './runner-expect.js';
import { checkHeaders, DownloadStore, initScriptSource, Page, selectors } from './runner-page.js';
import { Routes } from './runner-route.js';
import { ServiceWorkers } from './runner-service-worker.js';
import { logProtocol, observeContext, observePage } from './runner-observe.js';
import { contextProxyParams } from './runner-proxy.js';
import { WebSocketRoutes } from './runner-websocket.js';
import { APIRequestContext, createRequestContext, request } from './runner-request.js';
import { applyStorageState, saveStorageState } from './runner-storage.js';
import { withLocation } from './runner-location.js';
import { runStep } from './runner-steps.js';
import { currentTestInfo, modifierAnnotation, recorded, serializeError, setCurrentTestInfo, SkipTest, TestInfo, TestTimeout } from './runner-test-info.js';
import { canIgnoreUse, checkChoices, checkContextOptions, checkFileLaunchOptions, contextTimeouts, defined, launchContext, launchSettings, mergeUse } from './runner-options.js';
import { watchTargets } from './runner-targets.js';
import { assertions, decodeConfig, encodeConfig, fullConfig, loadConfig, projectOptions, startWebServers, workerCount } from './runner-config.js';

export { ElementHandle, Frame, JSHandle } from './runner-handles.js';
export { FrameLocator, Locator, Page, selectors } from './runner-page.js';
export { expect, mergeExpects } from './runner-expect.js';
export { defineConfig } from './runner-config.js';
export { devices, request };
export const errors = { TimeoutError };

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

function suite(title, location) {
  return { title, location, annotations: [], tags: [], locks: [], configuration: {}, options: {}, fixtureOptions: new Map(), modifiers: [],
    hooks: Object.fromEntries(hookNames.map(name => [name, []])), entries: [] };
}

const isDetails = value => value !== null && typeof value === 'object';

function parseDetails(details = {}, location) {
  const list = key => details[key] === undefined ? [] : [details[key]].flat();
  for (const tag of list('tag')) {
    if (typeof tag !== 'string' || !tag.startsWith('@')) throw new Error("Tag must start with '@'");
  }
  for (const annotation of list('annotation')) {
    if (typeof annotation?.type !== 'string') throw new TypeError('details.annotation.type must be a string');
  }
  for (const lock of list('lock')) if (typeof lock !== 'string') throw new TypeError('details.lock must be a string');
  return {
    tags: list('tag'), locks: list('lock'), annotations: list('annotation').map(annotation => ({ ...annotation, location })),
  };
}

function define(fixtures, { type, only = false }, location, title, details, body) {
  if (typeof details === 'function') [details, body] = [{}, details];
  if (typeof title !== 'string' || typeof body !== 'function') throw new TypeError('Expected a test title and callback');
  const declared = parseDetails(details, location);
  if (type) declared.annotations.push({ type, location });
  activeSuite().entries.push({ title, body, fixtures, location, only, ...declared });
}

function checkMode(group, parents) {
  const { mode } = group.configuration;
  if (mode !== 'parallel') return;
  const outer = parents.map(parent => parent.configuration.mode).findLast(parent => parent === 'serial' || parent === 'default');
  if (outer) throw new Error('describe with parallel mode cannot be nested inside describe with ' + outer + ' mode');
}

function describe({ type, only = false, mode }, location, title, details, body) {
  if (typeof title === 'function') [title, details, body] = ['', {}, title];
  else if (typeof details === 'function') [details, body] = [{}, details];
  if (typeof title !== 'string' || typeof body !== 'function') throw new TypeError('Expected a suite title and callback');
  const parent = activeSuite();
  const previous = current;
  const child = { ...suite(title, location), ...parseDetails(details, location), only, parent };
  if (type) child.annotations.push({ type, location });
  if (mode) child.configuration.mode = mode;
  checkMode(child, parentsOf(child));
  parent.entries.push(child);
  current = child;
  try {
    if (body()?.then) throw new Error('test.describe callbacks must be synchronous');
  } finally { current = previous; }
}

function parentsOf(group) {
  const parents = [];
  for (let { parent } = group; parent; { parent } = parent) parents.unshift(parent);
  return parents;
}

const activeTestInfo = () => runtime.getStore()?.info ?? currentTestInfo();

/** Options that choose the browser. They hold for a whole file, because each value needs another browser. */
const newBrowserOptions = ['launchOptions', 'channel', 'connectOptions'];
const builtInOptions = new Set(['viewport', 'testIdAttribute', 'baseURL', 'colorScheme', 'reducedMotion', 'storageState', 'extraHTTPHeaders', 'headless',
  'timezoneId', 'isMobile', 'javaScriptEnabled', 'defaultBrowserType', 'ignoreHTTPSErrors', 'geolocation', 'permissions', 'userAgent',
  'locale', 'offline', 'deviceScaleFactor', 'hasTouch', 'screen', 'httpCredentials', 'navigationTimeout',
  'actionTimeout', 'acceptDownloads', 'bypassCSP', 'contrast', 'forcedColors', 'locateOnlyVisible', 'serviceWorkers', 'reuseContext',
  'contextOptions', 'proxy', 'clientCertificates', ...newBrowserOptions]);
const optionDefaults = { viewport: { width: 1280, height: 720 }, colorScheme: 'light', isMobile: false, javaScriptEnabled: true,
  defaultBrowserType: 'chromium', ignoreHTTPSErrors: false, locale: 'en-US', offline: false, hasTouch: false,
  testIdAttribute: 'data-testid', actionTimeout: 0, navigationTimeout: 0, acceptDownloads: true, bypassCSP: false,
  serviceWorkers: 'allow', contextOptions: {}, launchOptions: {} };
/** The fixtures that exist once per worker without a definition in the suite. */
const workerBuiltIns = new Set(['browser', 'browserName', 'playwright', 'headless', 'defaultBrowserType', ...newBrowserOptions]);

function createTest(fixtures = new Map()) {
  const definer = options => withLocation((location, ...args) => define(fixtures, options, location, ...args));
  const describer = options => withLocation((location, ...args) => describe(options, location, ...args));
  const modifier = type => withLocation((location, ...args) => {
    if (current) {
      const [condition, details, body] = args;
      if (type !== 'slow' && typeof condition === 'string'
        && (typeof details === 'function' || isDetails(details) && typeof body === 'function')) {
        return define(fixtures, { type }, location, ...args);
      }
      const group = activeSuite();
      if (typeof condition === 'function') group.modifiers.push({ type, callback: condition, fixtures, description: details, location });
      else {
        const annotation = modifierAnnotation(type, location, args);
        if (annotation) group.annotations.push(annotation);
      }
      return;
    }
    const info = activeTestInfo();
    if (!info) throw new Error('test.' + type + '() can only be called inside test, describe block or fixture');
    if (typeof args[0] === 'function') throw new TypeError('Function-valued test.' + type + ' must be registered at file or describe scope');
    info.modify(type, location, args);
  });
  const test = definer({});
  test.only = definer({ only: true });
  test.skip = modifier('skip');
  test.fixme = modifier('fixme');
  test.fail = modifier('fail');
  test.fail.only = definer({ type: 'fail', only: true });
  test.slow = modifier('slow');
  test.expect = expect;
  test.info = () => {
    const info = activeTestInfo();
    if (!info) throw new Error('test.info() can only be called while test is running');
    return info;
  };
  test.abort = withLocation((location, message) => {
    const info = activeTestInfo();
    if (!info) throw new Error('test.abort() can only be called inside a test or fixture');
    info.abort(location, message);
  });
  test.setTimeout = timeout => {
    if (current) {
      activeSuite().configuration.timeout = operationTimeout(timeout);
      return;
    }
    const info = activeTestInfo();
    if (!info) throw new Error('test.setTimeout() can only be called from a test');
    info.setTimeout(operationTimeout(timeout));
  };
  test.step = withLocation(async (location, title, body, { timeout, box } = {}) => {
    const info = activeTestInfo();
    if (!info) throw new Error('test.step() can only be called from a test');
    const pending = runtime.getStore()?.pendingSteps;
    const step = { label: title };
    pending?.add(step);
    try { return await runStep(info, { location, title, body, timeout, box }); }
    finally { pending?.delete(step); }
  });
  test.step.skip = async () => {
    if (!activeTestInfo()) throw new Error('test.step() can only be called from a test');
  };
  test.describe = describer({});
  test.describe.skip = describer({ type: 'skip' });
  test.describe.fixme = describer({ type: 'fixme' });
  test.describe.only = describer({ only: true });
  test.describe.serial = describer({ mode: 'serial' });
  test.describe.serial.only = describer({ mode: 'serial', only: true });
  test.describe.parallel = describer({ mode: 'parallel' });
  test.describe.parallel.only = describer({ mode: 'parallel', only: true });
  test.describe.configure = withLocation((location, { mode, retries, timeout, lock }) => {
    const group = activeSuite();
    const { configuration } = group;
    if (mode !== undefined) {
      if (!['default', 'parallel', 'serial'].includes(mode)) throw new TypeError('Invalid describe mode: ' + mode);
      if (configuration.mode) throw new Error('"' + configuration.mode + '" mode is already assigned for the enclosing scope.');
      configuration.mode = mode;
      checkMode(group, parentsOf(group));
    }
    if (retries !== undefined) {
      if (!Number.isSafeInteger(retries) || retries < 0) throw new TypeError('Retries must be a non-negative integer');
      configuration.retries = retries;
    }
    if (timeout !== undefined) configuration.timeout = operationTimeout(timeout);
    if (lock !== undefined) group.locks.push(...parseDetails({ lock }, location).locks);
  });
  test.use = given => {
    // Playwright also takes [value, { option: true }].
    const options = Object.fromEntries(Object.entries(given).map(([key, value]) =>
      [key, Array.isArray(value) && value.length === 2 && value[1]?.option === true ? value[0] : value]));
    const { viewport, baseURL, timezoneId, launchOptions } = options;
    const group = activeSuite();
    // These force a new browser, so Playwright rejects them inside a describe group.
    if (!group.isRoot) {
      for (const key of newBrowserOptions) {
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
      const isBuiltIn = builtInOptions.has(key);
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
      if (newBrowserOptions.includes(name)) throw new Error('bloodwright test cannot override ' + name + ' in test.extend(). Set it in test.use() or the config.');
      const inherited = fixtures.get(name);
      const options = Array.isArray(value) && value[1];
      const isTuple = Array.isArray(value) && value.length === 2 && options
        && typeof options === 'object' && !Array.isArray(options)
        && (typeof value[0] === 'function'
          || ['option', 'scope', 'auto', 'box', 'timeout', 'title'].some(key => Object.hasOwn(options, key)));
      const [valueOrSetup, { scope = inherited?.scope ?? (workerBuiltIns.has(name) ? 'worker' : 'test'),
        auto = inherited?.auto ?? false, option = Boolean(inherited?.optionKey), timeout = inherited?.timeout,
        title = inherited?.title ?? name } = {}] = isTuple ? value : [value];
      const setup = typeof valueOrSetup === 'function' ? valueOrSetup : async ({}, use) => use(valueOrSetup);
      if (!['test', 'worker'].includes(scope)) {
        throw new TypeError('Invalid lightweight runner fixture: ' + name);
      }
      const optionKey = option === true ? inherited?.optionKey ?? {} : undefined;
      if (timeout !== undefined) operationTimeout(timeout);
      extended.set(name, { setup, scope, auto, inherited, optionKey, timeout, title, configurable: isTuple && options.option === true });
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

async function collect(files, rootDir) {
  if (collected) throw new Error('The lightweight runner supports one run per process; start a new process to run again');
  collected = true;
  return collectSpecs(files, createSpecRoots(files, rootDir));
}

async function collectSpecs(files, roots) {
  try {
    specRoots = roots;
    // Transformed TypeScript moves lines, so locations need its source map.
    nodeModule.setSourceMapsSupport?.(true, { nodeModules: false, generatedCode: false });
    await setLoaderActive(true);
    return await importSpecs(files);
  } finally {
    specRoots = undefined;
    if (loaderPort) await setLoaderActive(false);
  }
}

function createSpecRoots(knownFiles, rootDir) {
  const roots = new Map();
  for (const file of knownFiles) {
    const root = { ...suite(relative(rootDir, file), { file, line: 0, column: 0 }), isRoot: true };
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
    const focused = focusedTests(root);
    function walk(group, parents) {
      const { mode } = group.configuration;
      root.serial ||= mode === 'serial';
      root.wholeFile ||= root.serial || group.hooks.beforeAll.length > 0 || group.hooks.afterAll.length > 0;
      const groups = [...parents, group];
      for (const entry of group.entries) {
        if (entry.entries) walk(entry, groups);
        else {
          const titles = [...groups.slice(1).map(group => group.title).filter(Boolean), entry.title];
          const id = JSON.stringify([file, ...titles]);
          const titlePath = [root.title, ...titles];
          const name = [relative(process.cwd(), file), ...titles].join(' › ');
          if (ids.has(id)) throw new Error('Duplicate test title: ' + name);
          ids.add(id);
          const annotations = [...groups.flatMap(({ annotations, configuration, location }) =>
            [...(configuration.mode === 'serial' ? [{ type: 'serial', location }] : []), ...annotations]), ...entry.annotations];
          const inherited = groups.flatMap(({ tags }) => tags);
          cases.push({
            ...entry, groups, id, file, titlePath, name, annotations,
            skipped: annotations.some(({ type }) => type === 'skip' || type === 'fixme'),
            focused: focused?.has(entry) ?? false,
            grepTitle: [root.title, ...groups.slice(1).flatMap(({ title, tags }) => [...(title ? [title] : []), ...tags]),
              entry.title, ...entry.tags].join(' '),
            tags: [...titles.join(' ').match(/@\S+/g) ?? [], ...inherited, ...entry.tags],
            locks: [...entry.locks, ...groups.toReversed().flatMap(({ locks }) => locks)],
          });
        }
      }
    }
    walk(root, []);
  }
  return cases;
}

/** The tests that `only` selects in a suite, or undefined without one. An inner `only` outranks an outer one. */
function focusedTests(group) {
  let tests;
  for (const entry of group.entries) {
    const inner = entry.entries ? focusedTests(entry) ?? (entry.only ? new Set(testsIn(entry)) : undefined)
      : entry.only ? new Set([entry]) : undefined;
    if (inner) tests = new Set([...tests ?? [], ...inner]);
  }
  return tests;
}

const testsIn = group => group.entries.flatMap(entry => entry.entries ? testsIn(entry) : [entry]);

/** Runs `fn` within what remains of the time budget `slot`. `message` describes the timeout. */
async function withTimeout(fn, slot, message, info) {
  const controller = new AbortController();
  const scope = { signal: controller.signal, timers: new Set(), timedOut: false, pendingSteps: new Set(), info, test: activeTest,
    softErrors: info ? { push: error => info.record(error) } : [] };
  let paused = 0;
  let timer, startedAt = performance.now();
  const spend = () => {
    const now = performance.now();
    slot.elapsed += now - startedAt;
    startedAt = now;
  };
  function fail(error) {
    scope.timedOut = true;
    controller.abort(error);
    for (const pending of scope.timers ?? []) clearTimeout(pending);
  }
  function expire() {
    const pending = [...scope.pendingSteps].map(step => step.label + (step.reason ? ': ' + step.reason : ''));
    fail(new TestTimeout(message(slot.timeout) + (pending.length ? ' Waiting for ' + pending.join('; ') : '')));
  }
  scope.deadline = () => slot.timeout && !paused ? { timeout: slot.timeout, deadline: startedAt + slot.timeout - slot.elapsed } : undefined;
  function arm() {
    clearTimeout(timer);
    if (slot.timeout && !paused) timer = setTimeout(expire, Math.max(0, slot.timeout - slot.elapsed - (performance.now() - startedAt)));
  }
  scope.withoutDeadline = async operation => {
    if (++paused === 1) {
      clearTimeout(timer);
      spend();
    }
    try { return await operation(); }
    finally {
      if (--paused === 0 && !controller.signal.aborted) {
        startedAt = performance.now();
        arm();
      }
    }
  };
  const leave = info?.enter({ slot, update: () => { if (!controller.signal.aborted) arm(); } });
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
  catch (error) {
    if (info) throw error;
    errors.push(error);
  } finally {
    failPhase = outerPhase;
    clearTimeout(timer);
    if (!paused) spend();
    leave?.();
    scope.timers = undefined;
    controller.signal.removeEventListener('abort', abort);
    scope.finished = !controller.signal.aborted;
    controller.abort();
  }
  if (!info) checkErrors([...scope.softErrors, ...errors]);
  return result;
}

const serialSuite = ({ groups }) => groups.find(group => group.configuration.mode === 'serial');

/** Groups neighboring tests of one serial suite. Every other test is alone. */
function serialBlocks(cases) {
  const blocks = [];
  for (const entry of cases) {
    const serial = serialSuite(entry);
    if (serial && blocks.at(-1)?.serial === serial) blocks.at(-1).entries.push(entry);
    else blocks.push({ serial, entries: [entry] });
  }
  return blocks;
}

const errorText = error => error?.stack ?? String(error);

const testTimeout = (during = '') => timeout => 'Test timeout of ' + timeout + 'ms exceeded' + during + '.';
const hookTimeout = type => timeout => '"' + type + '" hook timeout of ' + timeout + 'ms exceeded.';
const fixtureTimeout = (title, phase) => timeout => 'Fixture "' + title + '" timeout of ' + timeout + 'ms exceeded during ' + phase + '.';
const workerTimeout = timeout => 'Worker teardown timeout of ' + timeout + 'ms exceeded.';
const exhausted = ({ timeout, elapsed }) => timeout > 0 && elapsed >= timeout - 1;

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
    get info() { return phase.info; },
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
    /** Runs what the fixture does from now on as part of `next`. */
    enter(next) { phase = next; },
    async close() {
      stopped = true;
      phase = runtime.getStore();
      released.resolve();
      if (used) await done;
    },
  };
}

function checkErrors(errors) {
  if (errors.length > 1) throw new Error(errors.map(errorText).join('\n'));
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

function browserOptions({ timeout, shareBrowser: _, expect: _expect, retries: _retries, use, cliHeadless: _headless,
  config: _config, projectIndex: _project, ...options }) {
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
// Playwright applies these again to a page it reuses. A change in any other context option needs a new context.
const reappliedOptions = new Set(['colorScheme', 'forcedColors', 'reducedMotion', 'contrast', 'screen', 'userAgent', 'viewport', 'testIdAttribute',
  'timeout', 'actionTimeout', 'navigationTimeout', 'contextOptions', ...workerBuiltIns]);
const canReuseOptions = options => Boolean(options.reuseContext) && !options.clientCertificates?.length && !options.recordHar;
const sameReuseOptions = (a, b) => {
  const fixed = options => Object.fromEntries(Object.entries(defined(options)).filter(([key]) => !reappliedOptions.has(key)));
  return isDeepStrictEqual(fixed(a), fixed(b));
};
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
  ownsPage, slot, existing, onClosed, isDisconnected,
} = {}) {
  let geolocation = checkGeolocation(settings.geolocation);
  const { frameId } = slot ? await slot.ready : {};
  // Certificates and HAR files load on demand, because few suites use them and every worker would pay for the import.
  const { checkRecordHar } = settings.recordHar ? await import('./runner-har.js') : {};
  checkRecordHar?.(settings.recordHar);
  const { certificateProxy, loadCertificates } = settings.clientCertificates ? await import('./runner-certificates.js') : {};
  const certificates = settings.certificates = await loadCertificates?.(settings.clientCertificates);
  const tunnel = certificates && await certificateProxy({ contexts: certificates, ignoreHTTPSErrors: settings.ignoreHTTPSErrors, proxy: settings.proxy });
  const { browserContextId } = slot ?? existing ?? await client.send('Target.createBrowserContext',
    { disposeOnDetach: true, ...tunnel?.params ?? contextProxyParams(settings.proxy) }).catch(error => { tunnel?.close(); throw error; });
  // The tunnel checks the server's certificate itself.
  const pageSettings = tunnel ? Object.create(settings, { ignoreHTTPSErrors: { value: true, enumerable: true } }) : settings;
  const getScope = () => runtime.getStore();
  const pages = new Set();
  const livePages = () => [...pages].filter(page => !page.isClosed());
  let recordings;
  const loadRecordings = async () => {
    const { HarRecordings } = await import('./runner-har.js');
    return recordings ??= new HarRecordings(livePages, client, settings.baseURL);
  };
  if (settings.recordHar) await (await loadRecordings()).start(settings.recordHar);
  const webSocketRoutes = new WebSocketRoutes(settings.baseURL);
  const routes = new Routes(settings.baseURL, () => Promise.all(livePages().map(page => page.routing.update())));
  const downloads = new DownloadStore(client, browserContextId, livePages, settings);
  const scripts = new Set();
  const bindings = new Map();
  const sessions = new Set();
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
  const closeServices = () => {
    serviceWorkers.close();
    activeDownloads.delete(downloads);
    return downloads.close();
  };
  const assertOpen = () => { if (closing) throw new Error(closedMessage(closeReason)); };
  function adopt(page) {
    if (settings.slowMo || settings.logger) observePage(page);
    pages.add(page);
    page.context = () => context;
    page.enableDownloads = () => {
      if (settings.noDefaults) return;
      activeDownloads.add(downloads);
      return downloads.enable();
    };
  }
  /** Installs a script in each page now and later. `install` returns a function that removes it from the page. */
  async function addScript(install) {
    assertOpen();
    const removals = [];
    const script = { install: async page => { removals.push(await install(page)); } };
    scripts.add(script);
    await Promise.all(livePages().map(script.install));
    return disposable(async () => {
      scripts.delete(script);
      await Promise.all(removals.map(remove => remove()));
    });
  }
  const applySettings = page => Promise.all([
    ...recordings?.addPage(page) ?? [],
    ...[...scripts].map(script => script.install(page)),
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
  targets.watch(browserContextId, target => { if (!closing) void openPopup(target).catch(() => {}); }, worker => {
    touched = true;
    if (!closing) serviceWorkers.attached(worker);
  });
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
        cookies: urls => context.cookies(urls),
        addCookies: cookies => context.addCookies(cookies),
        clearCookies: options => context.clearCookies(options),
        userAgent: async () => (await client.send('Browser.getVersion')).userAgent,
      }, () => getScope()?.signal);
    },
    async newPage() {
      assertOpen();
      if (ownsPage && opened) throw new Error('Please use browser.newContext()');
      const first = opened++ === 0;
      const page = first && slot?.reuse
        ? await Page.open(client, slot, pageSettings, getScope, routes)
        : first && slot ? Page.fromSession(client, slot.targetId, slot.sessionId, frameId, pageSettings, getScope, routes,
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
      if (!(first && slot?.reuse)) context.emit('page', page);
      return page;
    },
    async newCDPSession(target) {
      if (!(target instanceof Page) && !(target instanceof Frame)) throw new Error('browserContext.newCDPSession: page: expected Page or Frame');
      assertOpen();
      touched = true;
      const session = await CDPSession.attach(client, target instanceof Page ? target.targetId : await target.ownTargetId());
      sessions.add(session);
      session.once('close', () => sessions.delete(session));
      return session;
    },
    backgroundPages: () => [],
    serviceWorkers: () => serviceWorkers.list(),
    get debugger() { return contextDebugger; },
    get credentials() { return credentials; },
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
      return addScript(page => page.installScript(source));
    },
    bindings,
    async exposeBinding(name, callback) {
      if (bindings.has(name)) throw new Error('Function "' + name + '" has been already registered');
      if (livePages().some(page => page.hasBinding(name))) throw new Error('Function "' + name + '" has been already registered in one of the pages');
      bindings.set(name, callback);
      const { dispose } = await addScript(page => installBinding(page, name));
      return disposable(async () => {
        if (bindings.get(name) !== callback) return;
        bindings.delete(name);
        await dispose();
      });
    },
    exposeFunction: (name, callback) => context.exposeBinding(name, (source, ...args) => callback(...args)),
    webSocketRoutes,
    async routeWebSocket(url, handler) {
      touched = true;
      webSocketRoutes.add(url, handler);
      if (webSocketRoutes.size === 1) await addScript(page => page.webSockets.install());
      else await Promise.all(livePages().map(page => page.webSockets.install()));
    },
    route: (...args) => { touched = true; return routes.route(...args); },
    unroute: (...args) => { touched = true; return routes.unroute(...args); },
    unrouteAll: () => { touched = true; return routes.unrouteAll(); },
    async routeFromHAR(path, options = {}) {
      assertOpen();
      touched = true;
      if (options.update) await (await loadRecordings()).update(path, options);
      else await routes.route(options.url ?? '**/*', await (await import('./runner-har-router.js')).harHandler(path, options));
    },
    recordHar: async (path, options, page) => (await loadRecordings()).update(path, options, page),
    tracing: {
      startHar: async (path, options) => { assertOpen(); touched = true; return (await loadRecordings()).startHar(path, options); },
      stopHar: async () => (await loadRecordings()).stopHar(),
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
      const { cookies } = await client.send('Storage.getCookies', { browserContextId });
      const expired = cookies.filter(cookieFilter({ name, domain, path })).map(({ name, value, domain, path, secure, httpOnly, sameSite, partitionKey,
          sourceScheme, sourcePort }) => ({
        name, value, domain, path, secure, httpOnly, sameSite, partitionKey, sourceScheme, sourcePort, expires: 0,
      }));
      if (expired.length) await client.send('Storage.setCookies', { browserContextId, cookies: expired });
    },
    close({ reason } = {}) {
      closeReason ??= reason;
      // As in Playwright, the browser's own context closes with the browser.
      if (existing && !existing.closing) return browserValue.close({ reason });
      return closing ??= (async () => {
        await requestContext?.dispose();
        let harError;
        if (!isDisconnected?.()) await recordings?.saveAll().catch(error => { harError = error; });
        for (const page of pages) {
          page.closeReason ??= reason;
          page.dispose();
        }
        try {
          if (!existing && !isDisconnected?.()) await client.send('Target.disposeBrowserContext', { browserContextId });
          if (harError) throw harError;
        } finally {
          targets.unwatch(browserContextId);
          tunnel?.close();
          try { await closeServices(); }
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
  const contextDebugger = new Debugger(context);
  const credentials = new Credentials(context);
  const serviceWorkers = new ServiceWorkers(client, context, {
    settings, getScope, closeReason: () => closeReason,
    emulation: () => [
      ...settings.userAgent || settings.locale ? [['Emulation.setUserAgentOverride', { userAgent: settings.userAgent ?? '', acceptLanguage: settings.locale }]] : [],
      ...settings.timezoneId ? [['Emulation.setTimezoneOverride', { timezoneId: settings.timezoneId }]] : [],
      ...offline ? [['Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }]] : [],
    ],
  });
  if (settings.logger) observeContext(context, settings);
  context.on('newListener', event => {
    if (event !== 'download' || settings.noDefaults) return;
    touched = true;
    activeDownloads.add(downloads);
    void downloads.enable().catch(() => {});
  });
  if (existing) {
    await targets.ready;
    const { targetInfos } = await client.send('Target.getTargets');
    const open = targetInfos.filter(target => target.type === 'page' && target.browserContextId === browserContextId);
    await Promise.all(open.map(async ({ targetId }) => {
      await Page.open(client, { targetId, session: targets.session(targetId) }, pageSettings, getScope, routes, undefined, page => {
        adopt(page);
        return applySettings(page);
      });
    }));
  }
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
  // A reused context has its page from the start, as in Playwright.
  if (slot?.reuse) await context.newPage();
  return { context, browserContextId, client,
    canReuse: () => !closing && canReuseOptions(settings) && livePages().length > 0,
    /** Ends this context but keeps its first page, and returns that page reset for the next context. */
    reuse() {
      const origins = [...storageOrigins()];
      const [{ targetId }] = livePages();
      const pageSessions = livePages().map(page => page.sessionInfo().sessionId);
      for (const page of pages) page.dispose();
      for (const session of sessions) session.release();
      // Pages that open from now on belong to no test.
      targets.watch(browserContextId, () => {});
      const ended = (async () => {
        await requestContext?.dispose();
        await closeServices();
      })();
      closing = ended;
      const session = ended.then(() => Page.resetForReuse(client, browserContextId, targetId, pageSessions, origins));
      return { targetId, session, ready: session.then(() => ({})) };
    },
    getPrimary: () => primary,
    canRecycle: () => !closing && canRecycleOptions(settings) && !geolocation && opened === 1 && !requestContext && !touched && !scripts.size && !grantedPermissions.size && offline === undefined
      && Boolean(primary?.isRecyclable()) && primary.routing.errors.length === 0 };
}

function createBrowser(open, connection) {
  const browser = browserBase({ browserType: () => chromium, ...connection });
  const createContext = async (...args) => {
    const context = await open(...args);
    browser.contextOpened(context);
    return context;
  };
  return Object.assign(browser, {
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
  });
}

const attachments = new AsyncLocalStorage();

const launchOptionNames = new Set(['args', 'artifactsDir', 'channel', 'chromiumSandbox', 'downloadsPath', 'env', 'executablePath',
  'handleSIGHUP', 'handleSIGINT', 'handleSIGTERM', 'headless', 'ignoreDefaultArgs', 'logger', 'proxy', 'slowMo', 'timeout', 'tracesDir']);

export const chromium = {
  name: () => 'chromium',
  executablePath: () => browserPath(attachments.getStore()?.launchDefaults?.() ?? {}),
  /** Launches another browser. Options left out come from `use.launchOptions`, as in Playwright Test. */
  async launch(options = {}) {
    if (options.userDataDir) {
      throw new Error('userDataDir option is not supported in `browserType.launch`. Use `browserType.launchPersistentContext` instead');
    }
    if (options.port) throw new Error('Cannot specify a port without launching as a server.');
    const { client, settings } = await launchClient(options);
    return attachedBrowser(client, { launched: launchContext(settings) });
  },
  async launchPersistentContext(userDataDir, options = {}) {
    if (options.port) throw new Error('Cannot specify a port without launching as a server.');
    const entries = Object.entries(options);
    const contextOptions = Object.fromEntries(entries.filter(([key]) => key === 'proxy' || !launchOptionNames.has(key)));
    checkContextOptions(contextOptions);
    const { client, settings } = await launchClient(Object.fromEntries(entries.filter(([key]) => launchOptionNames.has(key))),
      { profile: userDataDir ? resolve(userDataDir) : undefined, startupPage: true });
    const { proxy: _, ...launched } = launchContext(settings);
    const { proxy: __, ...given } = contextOptions;
    const browser = await attachedBrowser(client, { launched, ownContext: given });
    return browser.contexts()[0];
  },
  async launchServer({ port, host, wsPath, ...options } = {}) {
    const { client } = await launchClient(options);
    const server = manageListeners(new EventEmitter());
    const child = client.process;
    const exited = new Promise(resolve => { child.once('exit', (code, signal) => { server.emit('close', code, signal); resolve(); }); });
    const browsers = attachments.getStore()?.browsers;
    let listening;
    const close = async () => {
      browsers?.delete(server);
      await client.close();
      await Promise.all([listening?.close(), exited]);
    };
    try {
      listening = await listenForClients(client, { port, host, path: wsPath && (wsPath.startsWith('/') ? wsPath : '/' + wsPath) });
    } catch (error) {
      await close();
      throw error;
    }
    browsers?.add(server);
    return Object.assign(server, {
      process: () => child,
      wsEndpoint: () => listening.endpoint,
      close,
      async kill() {
        child.kill('SIGKILL');
        await close();
      },
      [Symbol.asyncDispose]: close,
    });
  },
  /** Connects to a browser that `launchServer()` or `browser.bind()` shares. */
  async connect(endpoint, options = {}) {
    if (typeof endpoint !== 'string') ({ wsEndpoint: endpoint, ...options } = endpoint);
    if (!endpoint) throw new Error('options.wsEndpoint is required');
    const { headers, slowMo, timeout } = options;
    const client = await openConnection(endpoint, { headers, timeout },
      'chromium.connect() can only use a browser shared by bloodwright\'s launchServer() or browser.bind(). Playwright servers are not supported');
    return attachedBrowser(client, { launched: defined({ slowMo }) });
  },
  async connectOverCDP(endpoint, options = {}) {
    if (endpoint !== null && typeof endpoint === 'object') ({ wsEndpoint: endpoint = endpoint.endpointURL, ...options } = endpoint);
    if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Expected a CDP endpoint URL string');
    const unknown = options === null || typeof options !== 'object' ? [] : Reflect.ownKeys(options).filter(key => !connectOptionNames.has(key));
    if (options === null || typeof options !== 'object' || Array.isArray(options) || unknown.length) {
      throw new TypeError('Unsupported CDP connection option' + (unknown.length ? ': ' + unknown.map(String).join(', ') : ''));
    }
    const { headers, slowMo, artifactsDir, isLocal, noDefaults } = options;
    const client = await openConnection(endpoint, { headers, timeout: options.timeout }, 'CDP endpoint did not respond as a browser-level connection');
    return attachedBrowser(client, { launched: defined({ slowMo, downloadsPath: artifactsDir, remoteFiles: !isLocal }), ownContext: { viewport: null, noDefaults } });
  },
};

const unavailable = name => ({
  name: () => name,
  launch: async () => { throw new Error('bloodwright test does not launch ' + name + '. Run this suite with playwright test'); },
});
/** The value of the `playwright` fixture. */
const playwright = { chromium, firefox: unavailable('firefox'), webkit: unavailable('webkit'), devices, request, selectors, errors };

const connectOptionNames = new Set(['artifactsDir', 'headers', 'isLocal', 'noDefaults', 'slowMo', 'timeout']);

function connectionTimeout() {
  const timeout = attachments.getStore()?.timeout;
  return timeout === undefined ? 30_000 : timeout && Math.max(timeout, 30_000);
}

async function launchClient(options, { profile, startupPage } = {}) {
  const unknown = Object.keys(options).filter(key => !launchOptionNames.has(key));
  if (unknown.length) throw new Error('Unsupported browser launch options: ' + unknown.join(', '));
  const worker = attachments.getStore();
  const settings = { ...worker?.launchDefaults?.(), ...defined(options) };
  const signal = AbortSignal.any([runtime.getStore()?.signal, worker?.controller.signal].filter(Boolean));
  const launch = { ...launchSettings({ launchOptions: settings }), engine: settings.engine, headless: settings.headless, ...defined({ profile }) };
  if (startupPage) launch.args = [...launch.args ?? [], 'about:blank'];
  return { client: logProtocol(await launchDirect(launch, signal), settings.logger), settings };
}

async function openConnection(endpoint, options, silent) {
  const timeout = operationTimeout(options.timeout);
  if (!timeout) throw new TypeError('CDP connection timeout must be greater than zero');
  const baseTimeout = connectionTimeout();
  const deadline = timeoutSignal(timeout);
  const signal = AbortSignal.any([deadline, runtime.getStore()?.signal, attachments.getStore()?.controller.signal].filter(Boolean));
  let client;
  let probing = false;
  const abort = () => { void client.close(); };
  try {
    client = await launchDirect({ cdpUrl: endpoint, timeout: baseTimeout && Math.max(baseTimeout, timeout), headers: options.headers }, signal);
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    probing = true;
    await client.send('Target.getBrowserContexts');
    signal.throwIfAborted();
  } catch (error) {
    await client?.close();
    if (deadline.aborted) throw new Error('CDP connection timed out after ' + timeout + ' ms');
    signal.throwIfAborted();
    if (probing) throw new Error(silent);
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
  return client;
}

/** How the runner opens a context it can recycle in a browser on its own connection. */
const contextOpeners = new WeakMap();

/** A browser on its own connection. `ownContext` holds the options of the browser's default context, when that one is used too. */
async function attachedBrowser(client, { launched, ownContext }) {
  const timeout = connectionTimeout();
  const workerBrowsers = attachments.getStore()?.browsers;
  let existing, bound;
  const contexts = new Set();
  const downloads = new Set();
  const state = {};
  let closing;
  const openContext = async (pageOptions, contextOptions) => {
    if (closing) throw new Error('CDP browser connection is closed');
    const settings = { timeout, ...launched, ...defined({ ...runtime.getStore()?.pageOptions, ...pageOptions }) };
    const managed = await createRunnerContext(client, browser, { ...settings, ...contextTimeouts(settings) }, downloads, {
      ...contextOptions, onClosed: context => contexts.delete(context), isDisconnected: () => state.disconnected,
    });
    if (closing) {
      await managed.context.close().catch(() => {});
      throw new Error('CDP browser connection is closed');
    }
    contexts.add(managed.context);
    return managed;
  };
  const browser = createBrowser((pageOptions, ownsPage) => openContext(pageOptions, { ownsPage }).then(({ context }) => context),
    { getClient: () => client, state });
  contextOpeners.set(browser, openContext);
  const { contextReleased } = browser;
  browser.contextReleased = context => {
    contexts.delete(context);
    contextReleased(context);
  };
  browser.bind = async (_title, { host, port, wsPath } = {}) => {
    if (bound) throw new Error('Browser is already bound');
    bound = await listenForClients(client, { host, port, path: wsPath && (wsPath.startsWith('/') ? wsPath : '/' + wsPath) });
    return { endpoint: bound.endpoint };
  };
  browser.unbind = async () => {
    await bound?.close();
    bound = undefined;
  };
  browser.close = options => closing ??= (async () => {
    if (existing) existing.closing = true;
    try {
      await browser.unbind();
      const results = await Promise.allSettled([...contexts].map(context => context.close(options)));
      checkErrors(results.filter(result => result.status === 'rejected').map(result => result.reason));
    } finally {
      await client.close();
      workerBrowsers?.delete(browser);
    }
  })();
  await connected(browser, state, client);
  client.once('disconnect', () => {
    void browser.close().catch(() => {});
  });
  workerBrowsers?.add(browser);
  const own = ownContext && (await client.send('Target.getBrowserContexts')).defaultBrowserContextId;
  if (own) {
    existing = { browserContextId: own };
    const settings = { timeout, ...launched, ...defined({ ...ownContext.noDefaults === undefined && runtime.getStore()?.pageOptions, ...ownContext }) };
    try {
      const { context } = await createRunnerContext(client, browser, { ...settings, ...contextTimeouts(settings) }, downloads, {
        existing, onClosed: context => contexts.delete(context), isDisconnected: () => state.disconnected,
      });
      contexts.add(context);
      browser.contextOpened(context);
    } catch (error) {
      await browser.close().catch(() => {});
      throw error;
    }
  }
  return browser;
}

function execute(units, options, workerIndex, shutdown, report, shared = false) {
  const controller = new AbortController();
  const browsers = new Set();
  return attachments.run({ controller, browsers, timeout: options.timeout },
    () => executeWorker(units, options, workerIndex, shutdown, report, shared));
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
  /** The browser that these options launch or connect to. Tests with equal options share one. */
  function targetFor({ headless, channel, launchOptions = {}, connectOptions }) {
    const known = targets.find(target => target.headless === headless && target.channel === channel
      && isDeepStrictEqual(target.launchOptions, launchOptions) && isDeepStrictEqual(target.connectOptions, connectOptions));
    if (known) return known;
    const target = { headless, channel, launchOptions, connectOptions };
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
    await slot.client.send('Target.disposeBrowserContext', { browserContextId: slot.browserContextId }).catch(() => {});
  };
  /** Opens the browser of the `browser` fixture. */
  async function openBrowser(target) {
    const { headless, channel, launchOptions, connectOptions } = target;
    if (connectOptions) return target.connection ??= chromium.connect({ ...connectOptions, launchOptions: defined({ ...launchOptions, headless, channel }) });
    const browser = browserFor(target);
    await browser.opened();
    return browser;
  }
  function browserFor(target) {
    if (!browserFixtures.has(target)) {
      const createContext = (pageOptions, ownsPage) => newContext(browser, target, {
        ...(runtime.getStore()?.pageOptions ?? configured), ...pageOptions,
      }, { ownsPage }).then(result => result.context);
      const state = {};
      const browser = createBrowser(createContext, { getClient: () => getBrowser(target), state });
      browser.opened = () => state.opening ??= getBrowser(target).then(client => connected(browser, state, client));
      browser.close = async options => {
        await Promise.allSettled(browser.contexts().map(context => context.close(options)));
        await disposeRecycled(recycled);
        recycled = null;
        await (await getBrowser(target)).close();
      };
      browserFixtures.set(target, browser);
    }
    return browserFixtures.get(target);
  }
  async function newContext(browser, target, pageOptions, contextOptions) {
    const client = await getBrowser(target);
    const settings = { engine: options.engine, executablePath: options.executablePath, ...launchContext(target.launchOptions),
      ...defined(pageOptions), ...contextTimeouts({ timeout, ...pageOptions }) };
    return createRunnerContext(client, browser, settings, activeDownloads, contextOptions);
  }
  let closeError;
  const closeBrowser = async () => {
    attached.controller.abort();
    const slot = recycled;
    recycled = null;
    await disposeRecycled(slot);
    const detached = Promise.allSettled([...attached.browsers].map(browser => browser.close()));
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
  const { config } = options.config;
  const workerInfo = { config, project: options.config.projects[options.projectIndex].project, workerIndex, parallelIndex: workerIndex };
  const remaining = new Map();
  const started = new Map();

  async function tearDown(instances, errors, slot, message, info) {
    for (const instance of instances.reverse()) {
      const own = instance.slot;
      try { await withTimeout(() => instance.close(), own ?? slot, own ? fixtureTimeout(instance.title, 'teardown') : message, info); }
      catch (error) { errors.push(error); }
    }
  }

  function testScope(entry, info) {
    const cache = new Map();
    const instances = [];
    let context, opening, page;
    let managedContext = null;

    const pageOptions = { timeout: info.timeout, ...mergeUse(options.use, entry.groups.map(group => group.options)) };
    const baseOptions = { ...optionDefaults, ...pageOptions };
    const fixtureOptions = new Map(entry.groups.flatMap(group => [...group.fixtureOptions]));
    selectors.setTestIdAttribute(pageOptions.testIdAttribute || 'data-testid');
    const headless = options.cliHeadless ?? pageOptions.headless ?? pageOptions.launchOptions?.headless ?? true;
    const target = targetFor({ ...pageOptions, headless });
    let fixtureBrowser;
    function getContext(browserFixture) {
      return opening ??= runtime.getStore().withoutDeadline(() => runtime.exit(async () => {
        shutdown.signal.throwIfAborted();
        const recyclableOpts = canRecycleOptions(pageOptions) || canReuseOptions(pageOptions);
        const isConnected = target.connectOptions && browserFixture === await target.connection;
        if ((isConnected || browserFixture === browserFor(target)) && recyclableOpts) {
          fixtureBrowser = browserFixture;
          const open = async contextOptions => {
            managedContext = isConnected ? await contextOpeners.get(browserFixture)(pageOptions, contextOptions)
              : await newContext(browserFixture, target, pageOptions, contextOptions);
            browserFixture.contextOpened(managedContext.context);
            return context = managedContext.context;
          };
          const slot = recycled;
          recycled = null;
          const fits = slot && slot.target === target && (slot.reuse ? sameReuseOptions(slot.pageOptions, pageOptions)
            : !pageOptions.reuseContext && sameEmulationOptions(slot.pageOptions, pageOptions));
          if (fits) {
            try {
              return await open({ slot });
            } catch {
              await disposeRecycled(slot);
            }
          } else if (slot) void disposeRecycled(slot);
          return open();
        }
        return context = await browserFixture.newContext(pageOptions);
      }));
    }

    async function resolveFixture(name, fixtures, chain = [], worker = false) {
      const previous = chain.at(-1);
      const definition = previous?.name === name ? previous.definition.inherited : fixtures.get(name);
      runtime.getStore().signal.throwIfAborted();
      if (!definition) {
        if (worker && (builtInOptions.has(name) || ['request', 'context', 'page'].includes(name)) && !workerBuiltIns.has(name)) {
          throw new Error('Worker fixture cannot depend on test fixture: ' + name);
        }
        if (name === 'playwright') return { instance: playwright, value: playwright };
        if (name === 'browserName' || builtInOptions.has(name)) {
          const value = name === 'headless' ? headless : baseOptions[name === 'browserName' ? 'defaultBrowserType' : name];
          return { instance: value, value };
        }
        if (name === 'browser') {
          const browserValue = await runtime.getStore().withoutDeadline(() => runtime.exit(() => openBrowser(target)));
          return { instance: browserValue, value: browserValue };
        }
        if (name === 'request' || name === 'context') {
          if (chain.some(item => item.definition === name)) {
            throw new Error('Fixture dependency cycle: ' + [...chain.map(item => item.name), name].join(' -> '));
          }
          for (const option of builtInOptions) {
            if (!fixtures.has(option)) continue;
            pageOptions[option] = (await resolveFixture(option, fixtures, [...chain, { name, definition: name }])).value;
          }
          if (fixtures.has('contextOptions')) Object.assign(pageOptions, { ...pageOptions.contextOptions, ...pageOptions });
          if (name === 'context') selectors.setTestIdAttribute(pageOptions.testIdAttribute || 'data-testid');
        }
        if (name === 'request') {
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
        if (name === 'context' || name === 'page') {
          if (name === 'context') {
            const { value } = await resolveFixture('browser', fixtures, chain);
            const base = await getContext(value);
            return { instance: base, value: base };
          }
          const { value } = await resolveFixture('context', fixtures, chain);
          page ??= pageOptions.reuseContext && value.pages()[0] || await runtime.getStore().withoutDeadline(() => runtime.exit(() => value.newPage()));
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
        const start = () => {
          instance = startFixture(name, definition.setup, Object.fromEntries(args), isWorker ? { ...workerInfo } : info);
          entries.push({ dependencies, instance });
          (isWorker ? workerInstances : instances).push(instance);
          return instance.value;
        };
        if (definition.timeout === undefined && !isWorker) await start();
        else {
          const outer = runtime.getStore();
          const slot = { timeout: definition.timeout ?? timeout, elapsed: 0 };
          await outer.withoutDeadline(() => withTimeout(() => {
            runtime.getStore().pageOptions = pageOptions;
            const value = start();
            Object.assign(instance, { slot, title: definition.title });
            return value;
          }, slot, fixtureTimeout(definition.title, 'setup'), info));
          instance.enter(outer);
        }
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
      async close(errors, slot) {
        await tearDown(instances, errors, slot, testTimeout(' while tearing down fixtures'), info);
        await opening?.catch(() => {});
        if (errors.length === 0 && ['skipped', info.expectedStatus].includes(info.status) && !shutdown.signal.aborted && managedContext?.canReuse() && !recycled) {
          fixtureBrowser.contextReleased(managedContext.context);
          const slot = managedContext.reuse();
          void slot.ready.catch(() => {});
          recycled = { ...slot, reuse: true, browserContextId: managedContext.browserContextId, client: managedContext.client, target, pageOptions };
          return;
        }
        if (!pageOptions.reuseContext && errors.length === 0 && info.status === 'passed' && !shutdown.signal.aborted && managedContext?.canRecycle() && !recycled) {
          const primary = managedContext.getPrimary();
          const desc = primary.recycleDescriptor();
          primary.dispose();
          fixtureBrowser.contextReleased(managedContext.context);
          const ready = Page.resetForRecycle(
            managedContext.client, managedContext.browserContextId,
            desc.targetId, desc.sessionId, desc.frameId, desc.origins,
          );
          void ready.catch(() => {});
          recycled = {
            browserContextId: managedContext.browserContextId,
            client: managedContext.client,
            target,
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

  function needsOnlyWorkerFixtures({ callback, fixtures }, entry) {
    const available = callbackFixtures(entry, fixtures);
    return fixtureNames(callback)?.every(name => (available.get(name)?.scope ?? (workerBuiltIns.has(name) ? 'worker' : 'test')) === 'worker') ?? false;
  }

  /** The hooks of a suite for `kind`, after its conditional annotations, which run once when worker fixtures decide them. */
  function hooksOf(entry, group, kind) {
    const modifiers = group.modifiers.filter(modifier => kind === (needsOnlyWorkerFixtures(modifier, entry) ? 'beforeAll' : 'beforeEach'));
    return [...modifiers.map(modifier => async scope => {
      const info = activeTestInfo();
      const condition = await invokeHook(scope, entry, modifier);
      info.modify(modifier.type, modifier.location, [Boolean(condition), modifier.description]);
    }), ...group.hooks[kind].map(hook => scope => invokeHook(scope, entry, hook))];
  }

  async function allHooks(entry, info, group, kind) {
    const hooks = hooksOf(entry, group, kind);
    if (!hooks.length) return true;
    const scope = testScope(entry, info);
    const slot = { timeout, elapsed: 0 };
    let passed = true;
    for (const hook of hooks) {
      const error = await attempt(info, () => hook(scope), { timeout, elapsed: 0 }, hookTimeout(kind));
      if (error) passed = false;
      if (error instanceof SkipTest) break;
    }
    const errors = [];
    await scope.close(errors, slot);
    for (const error of errors) info.record(error);
    return passed && !errors.length;
  }

  /** Runs one phase of a test. Records its error in `info` and returns it. */
  async function attempt(info, fn, slot, message) {
    try { await withTimeout(fn, slot, message, info); }
    catch (error) {
      info.record(error);
      return error ?? new Error(String(error));
    }
  }

  async function setUpSuites(entry, info, scope) {
    const { groups } = entry;
    const failed = await attempt(info, async () => {
      await scope.auto('worker');
      for (const group of groups) {
        for (const kind of hookNames) {
          for (const hook of group.hooks[kind]) {
            if (hook.fixtures !== entry.fixtures) await scope.auto('worker', callbackFixtures(entry, hook.fixtures));
          }
        }
      }
    }, { timeout, elapsed: 0 }, testTimeout(' while setting up worker fixtures'));
    if (failed) return false;
    for (const group of groups) {
      let state = started.get(group);
      if (!state) {
        started.set(group, state = { annotations: [] });
        const known = new Set(info.annotations);
        state.failed = !await allHooks(entry, info, group, 'beforeAll');
        state.annotations = info.annotations.filter(annotation => !known.has(annotation));
        state.errors = [...info.errors];
      } else if (state.failed && info.status === 'passed') {
        info.status = 'failed';
        info.errors.push(...state.errors);
      }
      if (state.failed) return false;
    }
    return true;
  }

  async function run(entry, info) {
    const { groups, body } = entry;
    for (const group of groups) for (const annotation of started.get(group)?.annotations ?? []) info.annotate(annotation);
    if (info.expectedStatus === 'skipped') {
      info.status = 'skipped';
      return;
    }
    const scope = testScope(entry, info);
    const isSetUp = await setUpSuites(entry, info, scope);
    if (isSetUp) {
      let phase = '';
      await attempt(info, async signal => {
        await scope.auto('test');
        let failed = false;
        phase = ' while running "beforeEach" hook';
        for (const hook of groups.flatMap(group => hooksOf(entry, group, 'beforeEach'))) {
          try { await hook(scope); }
          catch (error) {
            if (signal.aborted) throw error;
            info.record(error);
            failed = true;
            if (error instanceof SkipTest) break;
          }
          signal.throwIfAborted();
        }
        phase = '';
        if (failed) throw recorded;
        await scope.invoke(body);
      }, info.slot, timeout => testTimeout(phase)(timeout));
    }
    info.duration = Math.trunc(info.slot.elapsed);
    const slot = { timeout: timeout && info.timeout && Math.max(timeout, info.timeout), elapsed: 0 };
    if (isSetUp) {
      for (const hook of groups.toReversed().flatMap(group => hooksOf(entry, group, 'afterEach'))) {
        if (exhausted(slot)) break;
        if (await attempt(info, () => hook(scope), slot, testTimeout(' while running "afterEach" hook')) instanceof SkipTest) break;
      }
    }
    const errors = [];
    await scope.close(errors, slot);
    for (const error of errors) info.record(error);
    info.duration += Math.trunc(slot.elapsed);
  }
  /** Runs a test, or the tests of a serial suite, which skip after a failure and retry together. */
  async function runBlock({ entries, serial }) {
    const totals = entries.map(({ name }) => ({ name, status: 'skipped', duration: 0 }));
    const tests = entries.map(() => ({ errors: [] }));
    const isInner = entry => group => serial !== undefined && entry.groups.indexOf(group) >= entry.groups.indexOf(serial);
    let retrying = true;
    for (let retry = entries[0].retry ?? 0; retrying; retry++) {
      retrying = false;
      for (const [index, entry] of entries.entries()) {
        shutdown.signal.throwIfAborted();
        const began = performance.now();
        const test = activeTest = tests[index];
        if (retry || serial) report.attempt?.({ retry, index, totals });
        const configuration = Object.assign({}, ...entry.groups.map(group => group.configuration));
        const info = new TestInfo(entry, {
          config: options.config, projectIndex: options.projectIndex, workerIndex, retry, timeout: configuration.timeout ?? timeout,
        });
        const hasFailed = () => info.outcome().status === 'failed';
        const end = async isEnding => {
          for (const group of entry.groups.toReversed()) {
            if (!started.has(group) || !isEnding(group)) continue;
            await allHooks(entry, info, group, 'afterAll');
            started.delete(group);
          }
        };
        const inner = isInner(entry), later = entries.slice(index + 1);
        setCurrentTestInfo(info);
        try {
          if (existsSync(info.outputDir)) await rm(info.outputDir, { recursive: true, force: true });
          await run(entry, info);
          // A rejection that nothing handles surfaces only after pending promises settle.
          await settled();
          for (const error of test.errors.splice(0)) info.record(error);
          await end(group => inner(group) && !later.some(({ groups }) => groups.includes(group)));
          if (hasFailed()) await end(inner);
          retrying = hasFailed() && retry < (configuration.retries ?? retries);
          if (hasFailed() || !later.length) {
            await end(group => !inner(group) && remaining.get(group) === entries.length && (!retrying || started.get(group).failed));
          }
        } finally { setCurrentTestInfo(undefined); }
        const total = totals[index];
        const outcome = info.outcome();
        // A test that passed in one attempt stays passed when a later attempt of its serial suite skips or fails it.
        if (total.status !== 'passed' && outcome.status !== 'skipped') Object.assign(total, { error: undefined }, outcome);
        total.duration += Math.round(performance.now() - began);
        if (!hasFailed()) continue;
        retrying = retry < (configuration.retries ?? retries);
        if (retrying) for (const group of entry.groups) if (started.get(group)?.failed) started.delete(group);
        break;
      }
    }
    for (const [index, entry] of entries.entries()) {
      for (const group of entry.groups) remaining.set(group, remaining.get(group) - 1);
      report.add(totals[index]);
      const test = tests[index];
      test.index = reported++;
      for (const error of test.errors.splice(0)) report.amend(test.index, errorText(error));
    }
  }
  timerHook.enable();
  const release = containStrayErrors(report);
  try {
    for await (const cases of units) {
      for (const { groups } of cases) for (const group of groups) remaining.set(group, (remaining.get(group) ?? 0) + 1);
      for (const block of serialBlocks(cases)) await runBlock(block);
    }
    const errors = [];
    await tearDown(workerInstances, errors, { timeout, elapsed: 0 }, workerTimeout);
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
    await once(child, 'exit', { signal: timeoutSignal(timeout) });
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
    let done = 0, started = { retry: unit.retry ?? 0, index: 0, totals: [] };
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
          started = { retry: 0, index: 0, totals: [] };
          return;
        case 'amend': report.amend(message.index, message.error); return;
        case 'attempt': started = message.running; return;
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
      const { entries = [] } = serialBlocks(unit?.ids.slice(done).map(id => tests.get(id)) ?? [])[0] ?? {};
      if (shutdown.signal.aborted || !entries.length && !results.length) return reject(new Error(exit));
      if (!entries.length) {
        report.amend(results.length - 1, exit + ' after its tests ran');
        return resolve({ results, crashed: true });
      }
      const { retry, index, totals } = started;
      const retries = Object.assign({}, ...entries[index].groups.map(group => group.configuration)).retries ?? options.retries ?? 0;
      if (retry < retries) return resolve({ results, unfinished: { file: unit.file, ids: unit.ids.slice(done), retry: retry + 1 } });
      for (const [position, { name }] of entries.entries()) {
        if (position === index) report.add({ name, status: 'failed', duration: 0, error: exit + ' while running this test' });
        else report.add(totals[position] ?? { name, status: 'skipped', duration: 0 });
      }
      const rest = unit.ids.slice(done + entries.length);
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

async function* workerUnits(unit, knownFiles, { signal }, project, rootDir) {
  const roots = createSpecRoots(knownFiles, rootDir);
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
  attempt: running => ({ type: 'attempt', running }),
}).map(([name, message]) => [name, (...args) => { if (process.connected) process.send(message(...args), () => {}); }]));

function workerMain() {
  process.once('message', async ({ unit, knownFiles, options, workerIndex, shared, project }) => {
    await withSignalCleanup(async shutdown => {
      let reply;
      try {
        options.config = decodeConfig(options.config);
        reply = await assertions.run(options.expect,
          () => execute(workerUnits(unit, knownFiles, shutdown, project, options.config.config.rootDir), options, workerIndex, shutdown, workerReport, shared));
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
    return pattern.test([project, entry.grepTitle].filter(Boolean).join(' '));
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
  const { config, root, path, configured } = await loadConfig(configPath, setLoaderActive);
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
  const resolved = fullConfig(config, root, path, { workers, defaultTimeout: operationTimeout(),
    timeout: cliTimeout === undefined ? undefined : operationTimeout(cliTimeout) });
  const discovered = await collect(files, resolved.config.rootDir);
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
  const focused = projects.some(project => project.cases.some(entry => entry.focused));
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
      const execution = { ...options, use, retries, cliHeadless, config: resolved, projectIndex: project.index,
        headless: cliHeadless ?? use.headless ?? use.launchOptions?.headless,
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
  const message = { ...execution, config: encodeConfig(execution.config) };
  const sharing = execution.shareBrowser ? shareBrowser(browserOptions(execution), shutdown.signal) : undefined;
  if (sharing) shutdown.cleanups.push(sharing.close);
  async function runSlot(index) {
    const reports = [];
    let unit = queue.shift();
    while (unit) {
      const report = await worker(booted.shift() ?? forkWorker(), unit, () => queue.shift(), tests, files, message, index,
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
