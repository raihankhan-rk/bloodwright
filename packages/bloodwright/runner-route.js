import { readFile } from 'node:fs/promises';

const escape = char => /[\\^$.*+?()[\]{}|]/.test(char) ? '\\' + char : char;

export function globPattern(glob, separator = '/') {
  let source = '^';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === '\\' && i + 1 < glob.length) source += escape(glob[++i]);
    else if (char === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === separator && (i === 1 || glob[i - 2] === separator)) {
          source += '(?:.*/)?';
          i++;
        } else source += '.*';
      } else source += '[^' + separator + ']*';
    } else if (char === '?') source += '[^' + separator + ']';
    else if (char === '{' && glob.indexOf('}', i + 1) !== -1) { source += '(?:'; braces++; }
    else if (char === '}' && braces) { source += ')'; braces--; }
    else if (char === ',' && braces) source += '|';
    else source += escape(char);
  }
  return new RegExp(source + '$');
}

export function globUrlMatcher(url, baseURL) {
  if (baseURL && !url.startsWith('*')) {
    const tokens = [];
    const escaped = url.replace(/[?{}\\]/g, token => 'bwrouteglob' + (tokens.push(token) - 1) + 'token');
    url = new URL(escaped, baseURL).href.replace(/bwrouteglob(\d+)token/g, (text, index) => tokens[index] ?? text);
  }
  const pattern = globPattern(url);
  return href => pattern.test(href);
}

function matcher(url, baseURL) {
  if (typeof url === 'function') return href => url(new URL(href));
  if (url instanceof RegExp) return href => new RegExp(url).test(href);
  if (typeof url !== 'string') throw new TypeError('Route URL must be a string, RegExp or function');
  return globUrlMatcher(url, baseURL);
}

export class Routes {
  entries = [];

  constructor(baseURL, update) {
    this.baseURL = baseURL;
    this.update = update;
  }

  async route(url, handler, { times = Infinity } = {}) {
    if (typeof handler !== 'function') throw new TypeError('Expected a route handler');
    if (times !== Infinity && (!Number.isSafeInteger(times) || times < 1)) {
      throw new TypeError('Route times must be a positive integer');
    }
    const entry = { url, handler, times, match: matcher(url, this.baseURL) };
    this.entries.unshift(entry);
    try { await this.update(); }
    catch (error) {
      this.remove(entry);
      throw error;
    }
  }

  remove(entry) {
    this.entries = this.entries.filter(candidate => candidate !== entry);
  }

  async unroute(url, handler) {
    this.entries = this.entries.filter(entry => {
      const same = entry.url === url || entry.url instanceof RegExp && url instanceof RegExp
        && String(entry.url) === String(url);
      return !same || handler !== undefined && entry.handler !== handler;
    });
    await this.update();
  }

  async unrouteAll() {
    this.entries = [];
    await this.update();
  }
}

const errorReasons = Object.fromEntries([
  'Aborted', 'AccessDenied', 'AddressUnreachable', 'BlockedByClient', 'BlockedByResponse', 'ConnectionAborted',
  'ConnectionClosed', 'ConnectionFailed', 'ConnectionRefused', 'ConnectionReset', 'InternetDisconnected',
  'NameNotResolved', 'TimedOut', 'Failed',
].map(reason => [reason.toLowerCase(), reason]));

const headers = values => Object.entries(values ?? {}).filter(([, value]) => value !== undefined)
  .map(([name, value]) => ({ name: name.toLowerCase(), value: String(value) }));
const encode = value => Buffer.from(value).toString('base64');

export function findCredentials(credentials, url) {
  const origin = new URL(url).origin.toLowerCase();
  return [credentials ?? []].flat().find(entry => !entry.origin || entry.origin.toLowerCase() === origin);
}

const proxyCredentials = ({ proxy }) => proxy?.username ? { username: proxy.username, password: proxy.password ?? '' } : undefined;

export class PageRoutes {
  #enabled = false;
  #handlesAuth = false;
  #answered = new Set();
  #networkEnabled = false;
  #updating = Promise.resolve();
  #pending = new Set();
  #requests = new Map();
  #waiting = new Map();
  errors = [];

  constructor(page, context, send) {
    this.page = page;
    this.context = context;
    this.send = send;
    this.routes = new Routes(page.options.baseURL, () => this.update());
    page.on('protocol', this.onProtocol);
  }

  onProtocol = (method, params) => {
    if (method === 'Fetch.requestPaused') {
      this.#pending.add(params.requestId);
      const event = this.#requests.get(params.networkId);
      if (event?.request.url === params.request.url) {
        this.#requests.delete(params.networkId);
        void this.dispatch(params, event);
      } else if (!params.networkId) void this.dispatch(params);
      else {
        const start = event => {
          clearTimeout(timer);
          this.#waiting.delete(params.networkId);
          void this.dispatch(params, event);
        };
        const timer = setTimeout(start, 25).unref();
        this.#waiting.set(params.networkId, { start, timer, url: params.request.url });
      }
    } else if (method === 'Fetch.authRequired') {
      void this.#authenticate(params);
    } else if (this.#enabled && method === 'Network.requestWillBeSent') {
      const wait = this.#waiting.get(params.requestId);
      if (wait?.url === params.request.url) wait.start(params);
      else this.#requests.set(params.requestId, params);
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      this.#requests.delete(params.requestId);
    }
  };

  async #authenticate({ requestId, request, authChallenge }) {
    const credentials = authChallenge.source === 'Proxy' ? proxyCredentials(this.page.options) : findCredentials(this.page.options.httpCredentials, request.url);
    const answer = this.#answered.has(requestId) ? { response: 'CancelAuth' }
      : credentials ? { response: 'ProvideCredentials', username: credentials.username, password: credentials.password }
        : { response: 'Default' };
    if (credentials) this.#answered.add(requestId);
    await this.send('Fetch.continueWithAuth', { requestId, authChallengeResponse: answer }).catch(() => {});
  }

  update() {
    const operation = this.#updating.then(async () => {
      if (this.page.isClosed()) return;
      const handlesAuth = Boolean([this.page.options.httpCredentials ?? []].flat().length || proxyCredentials(this.page.options));
      const enabled = handlesAuth
        || Boolean(this.routes.entries.length || this.context?.entries.length || this.#pending.size);
      if (enabled === this.#enabled && handlesAuth === this.#handlesAuth) return;
      if (enabled) {
        if (!this.#networkEnabled) {
          await this.send('Network.enable');
          this.#networkEnabled = true;
        }
        this.#enabled = true;
        try {
          await this.send('Network.setCacheDisabled', { cacheDisabled: true });
          await this.send('Fetch.enable', { patterns: [{ urlPattern: '*' }], handleAuthRequests: handlesAuth });
          this.#handlesAuth = handlesAuth;
        } catch (error) {
          this.#enabled = false;
          await this.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
          throw error;
        }
      } else {
        await this.send('Fetch.disable');
        this.#enabled = false;
        this.#handlesAuth = false;
        this.#answered.clear();
        this.#requests.clear();
        await this.send('Network.setCacheDisabled', { cacheDisabled: false });
      }
    });
    this.#updating = operation.catch(() => {});
    return operation;
  }

  dispose() {
    this.page.off('protocol', this.onProtocol);
    this.routes.entries = [];
    this.#pending.clear();
    this.#requests.clear();
    for (const { timer } of this.#waiting.values()) clearTimeout(timer);
    this.#waiting.clear();
  }

  async dispatch({ requestId, request, resourceType }, event) {
    const overrides = {};
    const rawPostData = () => {
      if (overrides.postData != null) return overrides.postData;
      if (request.postDataEntries?.length && request.postDataEntries.every(entry => entry.bytes !== undefined)) {
        return Buffer.concat(request.postDataEntries.map(entry => Buffer.from(entry.bytes, 'base64')));
      }
      return request.postData ?? null;
    };
    const postData = () => {
      const data = rawPostData();
      return typeof data === 'string' || data === null ? data : Buffer.from(data).toString();
    };
    const requestValue = {
      url: () => overrides.url ?? request.url,
      method: () => overrides.method ?? request.method,
      headers: () => Object.fromEntries(headers(overrides.headers ?? request.headers).map(({ name, value }) => [name, value])),
      postData,
      postDataJSON: () => {
        const data = postData();
        const type = requestValue.headers()['content-type'];
        return data === null ? null : /^application\/x-www-form-urlencoded(?:;|$)/i.test(type ?? '')
          ? Object.fromEntries(new URLSearchParams(data)) : JSON.parse(data);
      },
      resourceType: () => (event?.type ?? resourceType)?.toLowerCase() ?? 'other',
      isNavigationRequest: () => event ? event.type === 'Document' && event.requestId === event.loaderId : resourceType === 'Document',
    };
    let handled = false;
    const finish = async (method, params) => {
      try {
        await this.send(method, { requestId, ...params });
      } catch (error) {
        if (error.message !== 'Invalid InterceptionId.') throw error;
      }
      handled = true;
      this.#pending.delete(requestId);
      await this.update();
    };
    const next = async () => finish('Fetch.continueRequest', {
      ...overrides,
      headers: overrides.headers === undefined ? undefined : headers(overrides.headers),
      postData: overrides.postData === undefined ? undefined : encode(overrides.postData),
    });
    const chain = [this.routes, this.context].filter(Boolean)
      .flatMap(table => table.entries.map(entry => ({ table, entry })));
    const dispatchNext = async () => {
      while (chain.length) {
        const { table, entry } = chain.shift();
        if (!table.entries.includes(entry) || !entry.match(request.url)) continue;
        if (--entry.times === 0) {
          table.remove(entry);
          await table.update();
        }
        let action;
        const handle = fn => (...args) => {
          if (action || handled) return Promise.reject(new Error('Route is already handled'));
          action = fn(...args);
          action.catch(() => {});
          return action;
        };
        await entry.handler({
          request: () => requestValue,
          fetch: async ({ url = requestValue.url(), method = requestValue.method(), headers: supplied,
            postData, maxRedirects, maxRetries, timeout } = {}) => {
            if (action || handled) throw new Error('Route is already handled');
            const replaceBody = postData != null || overrides.postData != null;
            const outgoing = Object.fromEntries(headers(supplied ?? requestValue.headers())
              .filter(({ name }) => !name.startsWith(':')
                && (supplied != null || (name !== 'cookie' && name !== 'host'))
                && (!replaceBody || (name !== 'content-length' && name !== 'transfer-encoding')))
              .map(({ name, value }) => [name, value]));
            const data = postData ?? rawPostData();
            return this.page.request.fetch(url, { method, headers: outgoing, maxRedirects, maxRetries, timeout,
              ...(data == null ? {} : { data: data instanceof Uint8Array ? Buffer.from(data) : data }) });
          },
          continue: handle(async options => { Object.assign(overrides, options); await next(); }),
          fallback: handle(async options => { Object.assign(overrides, options); await dispatchNext(); }),
          abort: handle(async (code = 'failed') => {
            if (!Object.hasOwn(errorReasons, code)) throw new Error('Unknown route abort code: ' + code);
            await finish('Fetch.failRequest', { errorReason: errorReasons[code] });
          }),
          fulfill: handle(async ({ response, status = response ? response.status() : 200, headers: supplied,
            contentType, body, json, path } = {}) => {
            const base = headers(response?.headers()).filter(({ name }) =>
              !['content-encoding', 'transfer-encoding', 'content-length'].includes(name));
            const values = Object.fromEntries([...base, ...headers(supplied)].map(({ name, value }) => [name, value]));
            if (response && body === undefined && json === undefined && path === undefined) body = await response.body();
            if (path !== undefined) body = await readFile(path);
            if (json !== undefined) {
              body = JSON.stringify(json);
              values['content-type'] ??= 'application/json';
            }
            if (contentType !== undefined) values['content-type'] = contentType;
            if (body !== undefined) values['content-length'] ??= Buffer.byteLength(body).toString();
            const origin = requestValue.headers().origin;
            const url = new URL(requestValue.url());
            if (origin && (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin.trim()
                && !Object.hasOwn(values, 'access-control-allow-origin')) {
              values['access-control-allow-origin'] = origin;
              values['access-control-allow-credentials'] = 'true';
              values.vary = values.vary ? values.vary + ', Origin' : 'Origin';
            }
            const responseHeaders = headers(values).flatMap(header => response && header.name === 'set-cookie'
              ? header.value.split('\n').map(value => ({ name: header.name, value })) : [header]);
            await finish('Fetch.fulfillRequest', { responseCode: status, responseHeaders,
              body: body === undefined ? undefined : encode(body) });
          }),
        }, requestValue);
        await action;
        return;
      }
      await next();
    };
    try { await dispatchNext(); }
    catch (error) {
      if (this.page.isClosed()) return;
      this.errors.push(error);
      if (!handled) {
        await this.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
        this.#pending.delete(requestId);
        await this.update().catch(() => {});
      }
    }
  }
}
