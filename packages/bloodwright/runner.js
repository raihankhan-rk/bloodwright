import { AsyncLocalStorage, createHook } from 'node:async_hooks';
import { fork } from 'node:child_process';
import { on, once } from 'node:events';
import { readdir, realpath, stat } from 'node:fs/promises';
import nodeModule, { register } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MessageChannel } from 'node:worker_threads';
import { launchDirect } from './direct.js';
import { shareBrowser, sharedBrowserClient } from './shared-browser.js';
import { operationTimeout } from './launcher.js';
import { expect as pageExpect, Page } from './runner-page.js';
import { Routes } from './runner-route.js';
import { applyStorageState, saveStorageState } from './runner-storage.js';
import { assertions, loadConfig, projectOptions, startWebServers, workerCount } from './runner-config.js';

export { Locator, Page } from './runner-page.js';
export { defineConfig } from './runner-config.js';

const hookNames = ['beforeEach', 'afterEach', 'beforeAll', 'afterAll'];
const runtime = new AsyncLocalStorage();
export const expect = Object.assign(actual => pageExpect(actual, false, runtime.getStore()?.signal), { poll: pageExpect.poll });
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
  return { title, mode, options: {}, hooks: Object.fromEntries(hookNames.map(name => [name, []])), entries: [] };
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
  test.step = async (title, body) => {
    const pending = runtime.getStore()?.pendingSteps;
    const step = { label: title };
    pending?.add(step);
    try { return await body(); }
    finally { pending?.delete(step); }
  };
  test.skip = (title, body) => {
    if (typeof title === 'string' && typeof body === 'function') return define(title, body, 'skip', fixtures);
    if (!runtime.getStore()) throw new Error('Conditional test.skip is only supported inside a test or hook');
    if (title === undefined || title === true) throw new Skip(typeof body === 'string' ? body : '');
    if (title !== false) throw new TypeError('Expected a boolean skip condition');
  };
  test.describe = (title, body) => describe(title, body);
  test.describe.skip = (title, body) => describe(title, body, 'skip');
  test.describe.only = (title, body) => describe(title, body, 'only');
  test.describe.serial = (title, body) => describe(title, body, 'serial');
  test.use = options => {
    const { viewport, baseURL, colorScheme, reducedMotion } = options;
    for (const key of Object.keys(options)) {
      if (!['viewport', 'baseURL', 'colorScheme', 'reducedMotion', 'storageState', 'extraHTTPHeaders', 'headless'].includes(key)) {
        throw new Error('Unsupported lightweight runner fixture option: ' + key);
      }
    }
    if (![undefined, null, 'light', 'dark', 'no-preference'].includes(colorScheme)) {
      throw new TypeError('colorScheme must be light, dark, no-preference, or null');
    }
    if (![undefined, null, 'reduce', 'no-preference'].includes(reducedMotion)) {
      throw new TypeError('reducedMotion must be reduce, no-preference, or null');
    }
    if (viewport !== undefined && viewport !== null
        && !['width', 'height'].every(key => Number.isInteger(viewport[key]) && viewport[key] > 0)) {
      throw new TypeError('viewport must contain positive integer width and height, or be null');
    }
    if (baseURL !== undefined) new URL(baseURL);
    Object.assign(activeSuite().options, options);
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
      const [valueOrSetup, { scope = inherited?.scope ?? (name === 'browser' ? 'worker' : 'test'), auto = inherited?.auto ?? false } = {}] =
        isTuple ? value : [value];
      const setup = typeof valueOrSetup === 'function' ? valueOrSetup : async ({}, use) => use(valueOrSetup);
      if (!['test', 'worker'].includes(scope)) {
        throw new TypeError('Invalid lightweight runner fixture: ' + name);
      }
      extended.set(name, { setup, scope, auto, inherited });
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
      root.wholeFile ||= group.mode === 'serial' || group.hooks.beforeAll.length > 0 || group.hooks.afterAll.length > 0;
      root.serial ||= group.mode === 'serial';
      const groups = [...parents, group];
      skipped ||= group.mode === 'skip';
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

async function withTimeout(fn, timeout, title) {
  const controller = new AbortController();
  const scope = {
    signal: controller.signal, timers: timeout ? new Set() : undefined, timedOut: false,
    pendingSteps: timeout ? new Set() : undefined,
  };
  let remaining = timeout;
  let timer, startedAt;
  function expire() {
    scope.timedOut = true;
    const pending = [...scope.pendingSteps].map(step => step.label + (step.reason ? ': ' + step.reason : ''));
    const detail = pending.length ? ' while waiting for ' + pending.join('; ') : '';
    controller.abort(new Error('Timed out after ' + timeout + ' ms: ' + title + detail));
    for (const pending of scope.timers) clearTimeout(pending);
  }
  function arm() {
    startedAt = performance.now();
    timer = setTimeout(expire, Math.max(0, remaining));
  }
  scope.withoutDeadline = async operation => {
    if (!timeout) return operation();
    clearTimeout(timer);
    remaining -= performance.now() - startedAt;
    try { return await operation(); }
    finally { arm(); }
  };
  if (timeout) arm();
  let abort;
  const canceled = new Promise((_, reject) => {
    abort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([canceled, runtime.run(scope, fn, controller.signal)]); }
  finally {
    clearTimeout(timer);
    scope.timers = undefined;
    controller.signal.removeEventListener('abort', abort);
    controller.abort();
  }
}

const errorText = error => error?.stack ?? String(error);
function failure(name, error) {
  return error instanceof Skip ? { name, status: 'skipped' }
    : { name, status: 'failed', error: errorText(error) };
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
      process.exit(exitCode);
    })();
  }
  const interrupt = () => stop('SIGINT', 130);
  const terminate = () => stop('SIGTERM', 143);
  function onMessage(message) {
    if (message?.type !== 'shutdown') return;
    if (message.signal === 'SIGINT') interrupt();
    else if (message.signal === 'SIGTERM') terminate();
  }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  if (worker) process.on('message', onMessage);
  try {
    return await run({ signal: controller.signal, cleanups });
  } finally {
    await stopping;
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
    if (worker) process.off('message', onMessage);
  }
}

const closeErrorText = error => error?.message ?? String(error);

function browserOptions({ timeout, shareBrowser: _, expectTimeout: _expect, retries: _retries, use: _use, cliHeadless: _headless, ...options }) {
  return { ...options, timeout: timeout && Math.max(timeout, 30_000) };
}

function sameEmulationOptions(a = {}, b = {}) {
  const va = a.viewport, vb = b.viewport;
  const sameVp = (va === vb) || (Boolean(va && vb) && va.width === vb.width && va.height === vb.height);
  return sameVp && a.colorScheme === b.colorScheme && a.reducedMotion === b.reducedMotion;
}

async function execute(units, options, workerIndex, shutdown, shared = false) {
  const results = [];
  const { timeout, retries = 0 } = options;
  const browsers = new Map();
  const browserFixtures = new Map();
  let recycled = null;
  function getBrowser(headless) {
    if (!browsers.has(headless)) {
      const launch = { ...browserOptions(options), headless };
      browsers.set(headless, shared && headless === (options.headless ?? true)
        ? Promise.resolve(sharedBrowserClient(launch.timeout))
        : launchDirect(launch, shutdown.signal));
    }
    return browsers.get(headless);
  }
  const disposeRecycled = async slot => {
    if (!slot) return;
    await slot.ready.catch(() => {});
    const client = await browsers.get(slot.headless)?.catch(() => {});
    await client?.send('Target.disposeBrowserContext', { browserContextId: slot.browserContextId }).catch(() => {});
  };
  function browserFor(headless) {
    if (!browserFixtures.has(headless)) browserFixtures.set(headless, {
      newContext: pageOptions => newContext(browserFixtures.get(headless), headless, pageOptions),
    });
    return browserFixtures.get(headless);
  }
  async function newContext(browserValue, headless, pageOptions = {}) {
    const client = await getBrowser(headless);
    const { browserContextId } = await client.send('Target.createBrowserContext', { disposeOnDetach: true });
    const pages = new Set();
    const routes = new Routes(pageOptions.baseURL, () => Promise.all([...pages].map(page => page.routing.update())));
    const createPage = contextRoutes => Page.create(client, browserContextId, {
      timeout, engine: options.engine, executablePath: options.executablePath, ...pageOptions,
    }, () => runtime.getStore(), contextRoutes);
    let closing;
    const context = {
      browser: () => browserValue,
      async newPage() {
        if (closing) throw new Error('Browser context is closed');
        const page = await createPage(routes);
        pages.add(page);
        page.context = () => context;
        await page.routing.update();
        return page;
      },
      route: (...args) => routes.route(...args),
      unroute: (...args) => routes.unroute(...args),
      unrouteAll: () => routes.unrouteAll(),
      storageState: options => saveStorageState(client, browserContextId, pages, options),
      close() {
        return closing ??= (async () => {
          for (const page of pages) page.dispose();
          await client.send('Target.disposeBrowserContext', { browserContextId });
          checkErrors([...pages].flatMap(page => page.routing.errors));
        })();
      },
    };
    if (pageOptions.storageState !== undefined) {
      try { await applyStorageState(client, browserContextId, () => createPage(), pageOptions.storageState); }
      catch (error) {
        await context.close().catch(() => {});
        throw error;
      }
    }
    return context;
  }
  let closeError;
  const closeBrowser = async () => {
    const slot = recycled;
    recycled = null;
    await disposeRecycled(slot);
    const closed = await Promise.allSettled([...browsers.values()].map(async browser => {
      const client = await browser.catch(error => {
        if (shutdown.signal.aborted && error !== shutdown.signal.reason) throw error;
      });
      await client?.close();
    }));
    checkErrors(closed.filter(result => result.status === 'rejected').map(result => result.reason));
  };
  shutdown.cleanups.push(closeBrowser);
  const workerCache = new Map();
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

    const pageOptions = Object.assign({ timeout }, options.use, ...entry.groups.map(group => group.options));
    const headless = options.cliHeadless ?? pageOptions.headless ?? options.headless ?? true;
    const defaultBrowser = browserFor(headless);
    function getContext(browserFixture) {
      return opening ??= runtime.getStore().withoutDeadline(() => runtime.exit(async () => {
        shutdown.signal.throwIfAborted();
        const recyclableOpts = pageOptions.storageState === undefined && pageOptions.extraHTTPHeaders === undefined;
        if (browserFixture === defaultBrowser && recyclableOpts) {
          const client = await getBrowser(headless);
          const slot = recycled;
          if (slot && slot.headless === headless && sameEmulationOptions(slot.pageOptions, pageOptions)) {
            recycled = null;
            try {
              const { frameId } = await slot.ready;
              let primaryUsed = false;
              let extraPages = false;
              let primaryPage = null;
              let explicitClose = false;
              let routesTouched = false;
              const pages = new Set();
              const routes = new Routes(pageOptions.baseURL, () => Promise.all([...pages].map(p => p.routing.update())));
              let closing;
              const ctx = {
                browser: () => defaultBrowser,
                async newPage() {
                  if (closing) throw new Error('Browser context is closed');
                  if (!primaryUsed) {
                    primaryUsed = true;
                    const p = Page.fromSession(
                      client, slot.targetId, slot.sessionId, frameId,
                      { timeout, engine: options.engine, executablePath: options.executablePath, ...pageOptions },
                      () => runtime.getStore(),
                      routes,
                      slot.motionEv, slot.motionPromise, slot.isoWorld, slot.isoInstalled,
                    );
                    primaryPage = p;
                    pages.add(p);
                    p.context = () => ctx;
                    await p.routing.update();
                    return p;
                  }
                  extraPages = true;
                  const p = await Page.create(client, slot.browserContextId, {
                    timeout, engine: options.engine, executablePath: options.executablePath, ...pageOptions,
                  }, () => runtime.getStore(), routes);
                  pages.add(p);
                  p.context = () => ctx;
                  await p.routing.update();
                  return p;
                },
                route: (...args) => { routesTouched = true; return routes.route(...args); },
                unroute: (...args) => { routesTouched = true; return routes.unroute(...args); },
                unrouteAll: () => { routesTouched = true; return routes.unrouteAll(); },
                storageState: opts => saveStorageState(client, slot.browserContextId, pages, opts),
                close() {
                  explicitClose = true;
                  return closing ??= (async () => {
                    for (const p of pages) p.dispose();
                    await client.send('Target.disposeBrowserContext', { browserContextId: slot.browserContextId });
                    checkErrors([...pages].flatMap(p => p.routing.errors));
                  })();
                },
              };
              managedContext = {
                browserContextId: slot.browserContextId,
                client,
                headless,
                getPrimary: () => primaryPage,
                canRecycle: () => !explicitClose && !extraPages && !routesTouched
                  && Boolean(primaryPage?.isRecyclable()) && primaryPage.routing.errors.length === 0,
              };
              return context = ctx;
            } catch {
              await client.send('Target.disposeBrowserContext', { browserContextId: slot.browserContextId }).catch(() => {});
            }
          } else if (slot) {
            recycled = null;
            void disposeRecycled(slot);
          }
          const { browserContextId } = await client.send('Target.createBrowserContext', { disposeOnDetach: true });
          let primaryPage = null;
          let extraPages = false;
          let explicitClose = false;
          let routesTouched = false;
          const pages = new Set();
          const routes = new Routes(pageOptions.baseURL, () => Promise.all([...pages].map(p => p.routing.update())));
          let closing;
          const ctx = {
            browser: () => defaultBrowser,
            async newPage() {
              if (closing) throw new Error('Browser context is closed');
              const p = await Page.create(client, browserContextId, {
                timeout, engine: options.engine, executablePath: options.executablePath, ...pageOptions,
              }, () => runtime.getStore(), routes);
              if (!primaryPage) primaryPage = p;
              else extraPages = true;
              pages.add(p);
              p.context = () => ctx;
              await p.routing.update();
              return p;
            },
            route: (...args) => { routesTouched = true; return routes.route(...args); },
            unroute: (...args) => { routesTouched = true; return routes.unroute(...args); },
            unrouteAll: () => { routesTouched = true; return routes.unrouteAll(); },
            storageState: opts => saveStorageState(client, browserContextId, pages, opts),
            close() {
              explicitClose = true;
              return closing ??= (async () => {
                for (const p of pages) p.dispose();
                await client.send('Target.disposeBrowserContext', { browserContextId });
                checkErrors([...pages].flatMap(p => p.routing.errors));
              })();
            },
          };
          managedContext = {
            browserContextId,
            client,
            headless,
            getPrimary: () => primaryPage,
            canRecycle: () => !explicitClose && !extraPages && !routesTouched
              && Boolean(primaryPage?.isRecyclable()) && primaryPage.routing.errors.length === 0,
          };
          return context = ctx;
        }
        return context = await browserFixture.newContext(pageOptions);
      }));
    }

    async function resolveFixture(name, fixtures, chain = [], worker = false) {
      const previous = chain.at(-1);
      const definition = previous?.name === name ? previous.definition.inherited : fixtures.get(name);
      runtime.getStore().signal.throwIfAborted();
      if (!definition) {
        if (name === 'browser') {
          await runtime.getStore().withoutDeadline(() => runtime.exit(() => getBrowser(headless)));
          const browserValue = browserFor(headless);
          return { instance: browserValue, value: browserValue };
        }
        if (name === 'context' || name === 'page') {
          if (worker) throw new Error('Worker fixture cannot depend on test fixture: ' + name);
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
        for (const [name, definition] of fixtures) {
          if (definition.scope === scope && definition.auto) await resolveFixture(name, fixtures);
        }
      },
      async invoke(callback, fixtures = entry.fixtures) {
        const args = [];
        const names = fixtureNames(callback) ?? ['page', ...fixtures.keys()];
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
            headless: managedContext.headless,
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

  function hookFixtures(entry, fixtures) {
    return fixtures === entry.fixtures || !fixtures.size ? entry.fixtures : new Map([...fixtures, ...entry.fixtures]);
  }

  function invokeHook(scope, entry, { callback, fixtures }) {
    return scope.invoke(callback, hookFixtures(entry, fixtures));
  }

  async function allHooks(entry, info, group, kind) {
    if (!group.hooks[kind].length) return;
    const scope = testScope(entry, info);
    const errors = [];
    for (const hook of group.hooks[kind]) {
      try { await withTimeout(() => invokeHook(scope, entry, hook), timeout, group.title + ' ' + kind); }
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
            if (hook.fixtures !== entry.fixtures) await scope.auto('worker', hookFixtures(entry, hook.fixtures));
          }
        }
      }
    }, timeout, name + ' worker fixture setup');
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
        await scope.auto('test');
        for (const group of groups) {
          entered.push(group);
          for (const hook of group.hooks.beforeEach) {
            await invokeHook(scope, entry, hook);
            signal.throwIfAborted();
          }
        }
        await scope.invoke(body);
      }, timeout, name);
    } catch (error) {
      errors.push(error);
    } finally {
      for (const group of entered.reverse()) {
        for (const hook of group.hooks.afterEach) {
          try { await withTimeout(() => invokeHook(scope, entry, hook), timeout, group.title + ' afterEach'); }
          catch (error) { errors.push(error); }
        }
      }
      await scope.close(errors);
    }
    checkErrors(errors);
  }
  timerHook.enable();
  try {
    for await (const cases of units) {
      for (const { groups } of cases) for (const group of groups) remaining.set(group, (remaining.get(group) ?? 0) + 1);
      for (const entry of cases) {
        shutdown.signal.throwIfAborted();
        const info = {
          workerIndex, parallelIndex: workerIndex, title: entry.title, titlePath: [...entry.titlePath],
          file: entry.file, retry: 0, timeout,
        };
        let result;
        const began = performance.now();
        const endingGroups = [...entry.groups].reverse().filter(group => remaining.get(group) === 1);
        for (let retry = 0; retry <= retries; retry++) {
          shutdown.signal.throwIfAborted();
          info.retry = retry;
          try { await run(entry, info); result = { name: entry.name, status: 'passed' }; }
          catch (error) { result = failure(entry.name, error); }
          for (const group of endingGroups) {
            if (result.status === 'failed' && retry < retries && !started.get(group)?.error) continue;
            if (!started.has(group)) continue;
            try { await allHooks(entry, info, group, 'afterAll'); }
            catch (error) {
              if (result.status === 'failed') result.error += '\n' + errorText(error);
              else result = failure(entry.name, error);
            } finally { started.delete(group); }
          }
          if (result.status !== 'failed') break;
          if (retry < retries) {
            for (const group of entry.groups) {
              if (started.get(group)?.error) started.delete(group);
            }
          }
        }
        for (const group of entry.groups) remaining.set(group, remaining.get(group) - 1);
        results.push({ ...result, duration: Math.round(performance.now() - began) });
      }
    }
    const errors = [];
    await tearDown(workerInstances, errors, 'Worker');
    if (errors.length) {
      const last = results.at(-1);
      const details = errors.map(errorText).join('\n');
      if (last.status === 'failed') last.error += '\n' + details;
      else Object.assign(last, { status: 'failed', error: details });
    }
  } finally {
    timerHook.disable();
    try { await closeBrowser(); }
    catch (error) { closeError = closeErrorText(error); }
  }
  return { results, closeError };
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

function worker(nextUnit, knownFiles, options, workerIndex, shutdown, sharing, project) {
  return new Promise((resolve, reject) => {
    const execArgv = legacyTypeScriptArgs().filter(flag => process.execArgv.includes(flag) || process.features.typescript === 'transform');
    const child = fork(fileURLToPath(import.meta.url), [workerFlag], { execArgv });
    sharing?.serve(child);
    shutdown.cleanups.push(async signal => {
      if (child.connected) child.send({ type: 'shutdown', signal }, () => {});
      if (await workerExitedWithin(child, 2500)) return;
      child.kill('SIGKILL');
      if (!await workerExitedWithin(child, 500)) throw new Error('Test worker did not exit: ' + child.pid);
    });
    let reply;
    function send(message) {
      child.send(message, error => {
        if (error && !shutdown.signal.aborted) {
          child.kill();
          reject(error);
        }
      });
    }
    child.on('message', message => {
      if (message.type === 'cdp') return;
      if (message.type !== 'ready') reply = message;
      else if (!shutdown.signal.aborted) send(nextUnit() ?? null);
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (reply?.error) reject(new Error(reply.error));
      else if (code !== 0 || !reply?.results) reject(new Error('Test worker exited with ' + (signal ?? code)));
      else resolve(reply);
    });
    send({ unit: nextUnit(), knownFiles, options, workerIndex, shared: Boolean(sharing), project });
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
    const { file, ids } = unit;
    let byId = loaded.get(file);
    if (!byId) {
      const cases = await collectSpecs([file], roots);
      byId = new Map(cases.map(entry => [entry.id, entry]));
      loaded.set(file, byId);
    }
    const selected = ids.map(id => byId.get(id));
    if (selected.some(entry => !entry || entry.skipped)) throw new Error('Worker and parent discovered different tests');
    yield selected.map(entry => inProject(entry, project));
    signal.throwIfAborted();
    [unit] = await Promise.all([
      nextMessage(signal),
      new Promise((resolve, reject) => process.send({ type: 'ready' }, error => error ? reject(error) : resolve())),
    ]);
  }
}

function workerMain() {
  process.once('message', async ({ unit, knownFiles, options, workerIndex, shared, project }) => {
    await withSignalCleanup(async shutdown => {
      let reply;
      try {
        reply = await assertions.run(options.expectTimeout,
          () => execute(workerUnits(unit, knownFiles, shutdown, project), options, workerIndex, shutdown, shared));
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
  const byFile = new Map();
  for (const entry of active) {
    let entries = byFile.get(entry.file);
    if (!entries) byFile.set(entry.file, entries = []);
    entries.push(entry);
  }
  return [...byFile.values()].flatMap(entries => !parallel || (fullyParallel ? entries[0].groups[0].serial : entries[0].groups[0].wholeFile)
    ? [{ file: entries[0].file, ids: entries.map(entry => entry.id) }]
    : entries.map(({ file, id }) => ({ file, ids: [id] })))
    .sort((a, b) => b.ids.length - a.ids.length);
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
  const reports = [];
  const closeWebServers = await startWebServers(config.webServer, root, shutdown);
  try {
    for (const project of projects) {
      const { use, retries, expect, fullyParallel } = project;
      const active = project.cases.filter(entry => !entry.skipped && (!focused || entry.focused))
        .map(entry => inProject(entry, project.name));
      if (!active.length) continue;
      const execution = { ...options, use, retries, cliHeadless, headless: cliHeadless ?? use.headless,
        timeout: operationTimeout(cliTimeout ?? project.timeout),
        expectTimeout: expect?.timeout === undefined ? undefined : operationTimeout(expect.timeout) };
      reports.push(...await runProject(active, files, workers, execution, fullyParallel ?? !configured,
        fullyParallel === true, shutdown, project.name));
    }
  } finally { await closeWebServers(); }
  return reportResults(reports, total, durations, shutdown);
}

async function runProject(active, files, workers, execution, parallel, fullyParallel, shutdown, project) {
  if (workers === 1) {
    return [await assertions.run(execution.expectTimeout, () => execute([active], execution, 0, shutdown))];
  }
  const units = workUnits(active, parallel, fullyParallel);
  let next = 0;
  const sharing = execution.shareBrowser ? shareBrowser(browserOptions(execution), shutdown.signal) : undefined;
  if (sharing) shutdown.cleanups.push(sharing.close);
  const batches = await Promise.allSettled(Array.from({ length: Math.min(workers, units.length) },
    (_, index) => worker(() => units[next++], files, execution, index, shutdown, sharing, project)));
  await sharing?.close();
  const error = batches.find(batch => batch.status === 'rejected');
  if (error) throw error.reason;
  return batches.map(batch => batch.value);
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
