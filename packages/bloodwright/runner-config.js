import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile, spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import Module, { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { devices } from './runner-devices.js';
import { checkSettings } from './runner-options.js';
import { globPattern } from './runner-route.js';

const names = ['ts', 'mts', 'js', 'mjs', 'cjs'].map(ext => 'playwright.config.' + ext);
export const assertions = new AsyncLocalStorage();

export function defineConfig(...configs) {
  let result = {};
  for (const config of configs) {
    const merged = { ...result, ...config, use: { ...result.use, ...config.use }, expect: { ...result.expect, ...config.expect } };
    if (result.webServer && config.webServer) merged.webServer = [result.webServer, config.webServer].flat();
    if (result.projects && config.projects) {
      const projects = new Map(result.projects.map(project => [project.name, project]));
      for (const project of config.projects) {
        const base = projects.get(project.name);
        projects.set(project.name, { ...base, ...project, use: { ...base?.use, ...project.use } });
      }
      merged.projects = [...projects.values()];
    }
    result = merged;
  }
  return result;
}

export async function loadConfig(explicit, setLoaderActive) {
  const entry = resolve(explicit ?? '.');
  const info = await stat(entry);
  let path = info.isDirectory() ? undefined : entry;
  if (!path) {
    for (const name of names) {
      const candidate = resolve(entry, name);
      try {
        if ((await stat(candidate)).isFile()) { path = candidate; break; }
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  if (!path) {
    if (explicit !== undefined) throw new Error('No Playwright config found in ' + entry);
    return { config: {}, root: entry, configured: false };
  }
  const url = pathToFileURL(path);
  await setLoaderActive({ config: url.href });
  try {
    const { default: config } = await import(url.href);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new TypeError('Playwright config must export an object');
    return { config, root: dirname(path), configured: true };
  } finally {
    await setLoaderActive(false);
  }
}

export function loadCommonJSConfig(path) {
  const require = Module.prototype.require;
  Module.prototype.require = function (specifier) {
    if (specifier === '@playwright/test' || specifier === 'bloodwright-core/test') return { defineConfig, devices };
    return require.apply(this, arguments);
  };
  try { return createRequire(path)(path); }
  finally { Module.prototype.require = require; }
}

function fileFilter(patterns, fallback) {
  if (patterns === undefined) return fallback;
  const matchers = [patterns].flat().map(pattern => typeof pattern === 'string'
    ? globPattern(isAbsolute(pattern) || pattern.startsWith('**/') ? pattern : '**/' + pattern)
    : new RegExp(pattern));
  return file => matchers.some(pattern => {
    pattern.lastIndex = 0;
    return pattern.test(file.replaceAll('\\', '/'));
  });
}

export function projectOptions(config, root, selected, specPattern) {
  const { webServer } = config;
  const defaultBaseURL = webServer && typeof webServer === 'object' && !Array.isArray(webServer)
    && webServer.port && !webServer.url ? `http://localhost:${webServer.port}` : undefined;
  const projects = (config.projects ?? [{}]).filter(project => selected?.length ? selected.some(name => {
    if (!project.name) return false;
    return globPattern(name.toLowerCase()).test(project.name.toLowerCase());
  }) : project.default !== false);
  if (selected?.length && !projects.length) throw new Error('No projects matched: ' + selected.join(', '));
  const resolved = projects.map(project => {
    const match = fileFilter(project.testMatch ?? config.testMatch, file => specPattern.test(file));
    const ignore = fileFilter(project.testIgnore ?? config.testIgnore, () => false);
    const merged = { ...config.use, ...project.use };
    const use = { ...merged.contextOptions, ...merged };
    if (defaultBaseURL !== undefined && !Object.hasOwn(use, 'baseURL')) use.baseURL = defaultBaseURL;
    return {
      ...config, ...project, testDir: resolve(root, project.testDir ?? config.testDir ?? '.'),
      use,
      matchesFile: file => match(file) && !ignore(file),
    };
  });
  const withoutEffect = checkSettings(config, projects.map((project, index) => ({ ...project, use: resolved[index].use })));
  if (withoutEffect.length) console.warn('bloodwright test ignores these config settings: ' + withoutEffect.join(', '));
  return resolved;
}

export function workerCount(workers = 1) {
  if (typeof workers === 'string' && /^\d+%$/.test(workers) && parseInt(workers) > 0) {
    return Math.max(1, Math.floor(availableParallelism() * parseInt(workers) / 100));
  }
  if (!Number.isSafeInteger(workers) || workers < 1) throw new Error('Workers must be a positive integer or percentage');
  return workers;
}

function available({ url, port }, signal) {
  if (url) return fetch(url, { signal, redirect: 'manual' }).then(async response => {
    await response.body?.cancel();
    return response.status >= 200 && response.status < 404;
  }, () => false);
  const connect = host => new Promise(resolve => {
    const socket = createConnection({ port, host, signal });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
  return Promise.all([connect('127.0.0.1'), connect('::1')]).then(results => results.some(Boolean));
}

export async function startWebServers(servers, root, shutdown) {
  const cleanups = [];
  async function close() { await Promise.all(cleanups.map(cleanup => cleanup())); }
  try {
    for (const options of [servers ?? []].flat()) {
      const { command, url, port, cwd = '.', env, timeout = 60_000, reuseExistingServer } = options;
      if (typeof command !== 'string' || !command || Boolean(url) === Boolean(port)) {
        throw new Error('webServer requires a command and exactly one of url or port');
      }
      if (url) {
        const { protocol } = new URL(url);
        if (protocol !== 'http:' && protocol !== 'https:') throw new Error('webServer.url must be HTTP(S)');
      }
      const deadline = AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeout)]);
      const probe = () => available(options, AbortSignal.any([deadline, AbortSignal.timeout(500)]));
      if (await probe()) {
        if (!reuseExistingServer) throw new Error('webServer is already listening at ' + (url ?? port));
        continue;
      }
      shutdown.signal.throwIfAborted();
      const detached = process.platform !== 'win32';
      const child = spawn(command, {
        cwd: resolve(root, cwd), env: { ...process.env, ...env }, shell: true, detached,
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      let error;
      const exited = new Promise(done => {
        child.once('error', cause => { error = cause; done(); });
        child.once('exit', (code, signal) => { error = new Error('webServer exited with ' + (signal ?? code)); done(); });
      });
      function kill(signal) {
        if (!child.pid) return;
        try {
          process.kill(-child.pid, signal);
        } catch (cause) { if (cause.code !== 'ESRCH') throw cause; }
      }
      let closing;
      const cleanup = () => closing ??= (async () => {
        if (detached) {
          kill('SIGTERM');
          await Promise.race([exited, delay(500, undefined, { ref: false })]);
          kill('SIGKILL');
        } else if (child.pid && child.exitCode === null && child.signalCode === null) {
          await new Promise(resolve => {
            execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, error => {
              if (error) child.kill();
              resolve();
            });
          });
        }
        await exited;
      })();
      cleanups.push(cleanup);
      shutdown.cleanups.push(cleanup);
      while (!deadline.aborted) {
        if (error) throw error;
        if (await probe()) break;
        if (!deadline.aborted) await Promise.race([exited, delay(25)]);
      }
      shutdown.signal.throwIfAborted();
      if (deadline.aborted) throw new Error('Timed out waiting for webServer: ' + (url ?? port));
      if (error) throw error;
    }
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}
