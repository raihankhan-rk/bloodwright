import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import { createBrotliDecompress, createGunzip, createUnzip } from 'node:zlib';
import { getDomain } from 'tldts';
import { operationTimeout } from './launcher.js';
import { loadCertificates } from './runner-certificates.js';
import { proxyAgent } from './runner-proxy.js';
import { findCredentials } from './runner-route.js';
import { writeStorageState } from './runner-storage.js';

const cookieKey = ({ name, domain, path, partitionKey }) => JSON.stringify([name, domain, path, partitionKey]);
const redirects = new Set([301, 302, 303, 307, 308]);
const decoders = { gzip: createGunzip, 'x-gzip': createGunzip, deflate: createUnzip, br: createBrotliDecompress };

function domainMatches(host, domain) {
  return domain.startsWith('.') ? host === domain.slice(1) || host.endsWith(domain) : host === domain;
}

function matchesCookie(url, cookie) {
  return !cookie.partitionKey && (cookie.expires === -1 || cookie.expires > Date.now() / 1000)
    && (!cookie.secure || url.protocol === 'https:' || url.hostname === 'localhost')
    && domainMatches(url.hostname, cookie.domain)
    && (url.pathname === cookie.path || url.pathname.startsWith(cookie.path.endsWith('/') ? cookie.path : cookie.path + '/'));
}

function parseCookie(line, url) {
  const [pair, ...attributes] = line.split(';');
  const equal = pair.indexOf('=');
  if (equal <= 0) return;
  const cookie = {
    name: pair.slice(0, equal).trim(), value: pair.slice(equal + 1).trim(), domain: url.hostname,
    path: url.pathname.slice(0, url.pathname.lastIndexOf('/')) || '/', expires: -1,
    httpOnly: false, secure: false, sameSite: 'Lax',
  };
  let maxAge;
  for (const attribute of attributes) {
    const [raw, ...parts] = attribute.trim().split('=');
    const value = parts.join('=').trim();
    switch (raw.toLowerCase()) {
      case 'domain': {
        const host = value.toLowerCase().replace(/^\./, '');
        if (!host || !domainMatches(url.hostname, '.' + host)) return;
        if (getDomain(host, { allowPrivateDomains: true })) cookie.domain = '.' + host;
        else if (host !== url.hostname) return;
        break;
      }
      case 'path': if (value.startsWith('/')) cookie.path = value; break;
      case 'expires': if (Number.isFinite(Date.parse(value))) cookie.expires = Date.parse(value) / 1000; break;
      case 'max-age': if (/^-?\d+$/.test(value)) maxAge = Number(value); break;
      case 'httponly': cookie.httpOnly = true; break;
      case 'secure': cookie.secure = true; break;
      case 'partitioned': return;
      case 'samesite': cookie.sameSite = ({ strict: 'Strict', lax: 'Lax', none: 'None' })[value.toLowerCase()] ?? 'Lax'; break;
    }
  }
  if (!cookie.name || (cookie.secure && url.protocol !== 'https:' && url.hostname !== 'localhost')) return;
  if (/^__secure-/i.test(cookie.name) && !cookie.secure) return;
  if (/^__host-/i.test(cookie.name) && (!cookie.secure || cookie.domain.startsWith('.') || cookie.path !== '/')) return;
  if (maxAge !== undefined) cookie.expires = maxAge <= 0 ? 0 : Date.now() / 1000 + maxAge;
  return cookie;
}

function params(value) {
  return value instanceof URLSearchParams || typeof value === 'string'
    ? new URLSearchParams(value) : new URLSearchParams(Object.entries(value).map(([key, item]) => [key, String(item)]));
}

async function requestBody({ data, form, multipart }, headers) {
  if ([data, form, multipart].filter(value => value !== undefined).length > 1) {
    throw new TypeError('Specify only one of data, form, or multipart');
  }
  let body, type;
  if (data !== undefined) {
    if (typeof data === 'string' || Buffer.isBuffer(data)) {
      body = Buffer.from(data);
      type = 'application/octet-stream';
    } else {
      body = Buffer.from(JSON.stringify(data));
      type = 'application/json';
    }
  } else if (form !== undefined) {
    body = Buffer.from(params(form).toString());
    type = 'application/x-www-form-urlencoded';
  } else if (multipart !== undefined) {
    const fields = multipart instanceof FormData ? multipart : new FormData();
    if (fields !== multipart) {
      for (const [key, value] of Object.entries(multipart)) {
        if (value && typeof value === 'object' && Buffer.isBuffer(value.buffer)) {
          fields.append(key, new Blob([value.buffer], { type: value.mimeType }), value.name);
        } else fields.append(key, value instanceof Blob ? value : String(value));
      }
    }
    const encoded = new globalThis.Response(fields);
    type = encoded.headers.get('content-type');
    body = Buffer.from(await encoded.arrayBuffer());
  }
  if (body) {
    if (!headers.has('content-type')) headers.set('content-type', type);
    if (!headers.has('content-length')) headers.set('content-length', String(body.length));
  }
  return body;
}

function send(url, { method, headers, body, signal, ignoreHTTPSErrors, proxy, certificates }) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = transport(url, { method, headers: Object.fromEntries(headers), signal, agent: proxyAgent(proxy, url),
      secureContext: certificates?.get(url.origin),
      rejectUnauthorized: !ignoreHTTPSErrors }, res => {
      const decoder = method === 'HEAD' || [204, 205, 304].includes(res.statusCode) || res.headers['content-length'] === '0'
        ? undefined : Object.hasOwn(decoders, res.headers['content-encoding']) && decoders[res.headers['content-encoding']]();
      res.on('error', reject);
      const stream = decoder ? res.pipe(decoder) : res;
      const chunks = [];
      stream.on('data', chunk => chunks.push(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

class APIResponse {
  #body;
  constructor(url, res, body, release) {
    this.responseURL = url.href;
    this.responseStatus = res.statusCode;
    this.responseStatusText = res.statusMessage;
    this.rawHeaders = res.rawHeaders;
    this.#body = body;
    this.release = release;
  }

  ok() { return this.status() >= 200 && this.status() < 300; }
  status() { return this.responseStatus; }
  statusText() { return this.responseStatusText; }
  url() { return this.responseURL; }
  headers() {
    const headers = new Map();
    for (const { name, value } of this.headersArray()) {
      const lower = name.toLowerCase();
      const previous = headers.get(lower);
      headers.set(lower, previous === undefined ? value : previous + (lower === 'set-cookie' ? '\n' : ', ') + value);
    }
    return Object.fromEntries(headers);
  }
  headersArray() {
    const result = [];
    for (let i = 0; i < this.rawHeaders.length; i += 2) {
      result.push({ name: this.rawHeaders[i], value: this.rawHeaders[i + 1] });
    }
    return result;
  }
  async body() {
    if (!this.#body) throw new Error('Response body has been disposed');
    return this.#body;
  }
  async text() { return (await this.body()).toString(); }
  async json() { return JSON.parse(await this.text()); }
  async dispose() {
    this.#body = undefined;
    this.release(this);
  }
}

export class APIRequestContext {
  #controller = new AbortController();
  #responses = new Set();
  #cookies;
  #origins;
  #options;
  #browserCookies;
  #getSignal;

  constructor(options, state, browserCookies, getSignal) {
    this.#options = options;
    this.#cookies = new Map(state?.cookies?.map(cookie => [cookieKey(cookie), { ...cookie }]));
    this.#origins = state?.origins ?? [];
    this.#browserCookies = browserCookies;
    this.#getSignal = getSignal;
  }

  get(url, options) { return this.fetch(url, { ...options, method: 'GET' }); }
  post(url, options) { return this.fetch(url, { ...options, method: 'POST' }); }
  put(url, options) { return this.fetch(url, { ...options, method: 'PUT' }); }
  patch(url, options) { return this.fetch(url, { ...options, method: 'PATCH' }); }
  delete(url, options) { return this.fetch(url, { ...options, method: 'DELETE' }); }
  head(url, options) { return this.fetch(url, { ...options, method: 'HEAD' }); }

  async fetch(input, options = {}) {
    let url = new URL(input, this.#options.baseURL);
    if (options.params !== undefined) for (const [key, value] of params(options.params)) url.searchParams.append(key, value);
    let method = (options.method ?? 'GET').toUpperCase();
    const headers = new Headers(this.#options.extraHTTPHeaders);
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    if (this.#options.userAgent !== undefined && !headers.has('user-agent')) headers.set('user-agent', this.#options.userAgent);
    if (!headers.has('accept')) headers.set('accept', '*/*');
    if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate, br');
    const timeout = operationTimeout(options.timeout ?? this.#options.timeout);
    const maxRedirects = options.maxRedirects ?? this.#options.maxRedirects ?? 20;
    if (!Number.isInteger(maxRedirects) || maxRedirects < 0) throw new TypeError('maxRedirects must be a non-negative integer');
    const maxRetries = options.maxRetries ?? 0;
    if (!Number.isInteger(maxRetries) || maxRetries < 0) throw new TypeError('maxRetries must be a non-negative integer');
    const signals = [this.#controller.signal, this.#getSignal?.(), timeout ? AbortSignal.timeout(timeout) : undefined].filter(Boolean);
    const signal = AbortSignal.any(signals);
    signal.throwIfAborted();
    const authorize = ({ username, password }) => headers.set('authorization', 'Basic ' + Buffer.from(username + ':' + password).toString('base64'));
    const initial = findCredentials(this.#options.httpCredentials, url);
    if (initial?.send === 'always') authorize(initial);
    let body = await requestBody(options, headers);
    let count = 0, retries = 0;
    for (;;) {
      signal.throwIfAborted();
      if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('Expected an HTTP(S) URL');
      const outgoing = new Headers(headers);
      if (!outgoing.has('cookie')) {
        const cookies = await this.#allCookies();
        const matching = cookies.filter(cookie => matchesCookie(url, cookie)).sort((a, b) => b.path.length - a.path.length);
        if (matching.length) outgoing.set('cookie', matching.map(({ name, value }) => name + '=' + value).join('; '));
      }
      const { res, body: bytes } = await send(url, { method, headers: outgoing, body, signal, proxy: this.#options.proxy, certificates: await this.#certificates(),
        ignoreHTTPSErrors: options.ignoreHTTPSErrors ?? this.#options.ignoreHTTPSErrors }).catch(async error => {
        if (error.code !== 'ECONNRESET' || retries >= maxRetries) throw error;
        await delay(Math.min(250 * 2 ** retries++, 2_147_483_647), undefined, { signal });
        return {};
      });
      if (!res) continue;
      signal.throwIfAborted();
      const cookies = (res.headers['set-cookie'] ?? []).map(line => parseCookie(line, url)).filter(Boolean);
      if (cookies.length) {
        if (this.#browserCookies) await this.#browserCookies.set(cookies);
        else for (const cookie of cookies) this.#cookies.set(cookieKey(cookie), cookie);
      }
      signal.throwIfAborted();
      if (maxRedirects && redirects.has(res.statusCode) && res.headers.location) {
        if (count++ >= maxRedirects) throw new Error('Max redirect count exceeded');
        const destination = new URL(res.headers.location, url);
        if (url.origin !== destination.origin) {
          for (const key of ['authorization', 'cookie', 'proxy-authorization', 'host']) headers.delete(key);
        }
        if (((res.statusCode === 301 || res.statusCode === 302) && method === 'POST')
            || (res.statusCode === 303 && method !== 'GET' && method !== 'HEAD')) {
          method = 'GET';
          body = undefined;
          for (const key of ['content-type', 'content-length', 'transfer-encoding', 'content-encoding']) headers.delete(key);
        }
        url = destination;
        continue;
      }
      const credentials = findCredentials(this.#options.httpCredentials, url);
      if (res.statusCode === 401 && credentials && !headers.has('authorization')
          && res.headers['www-authenticate']?.trim().startsWith('Basic')) {
        authorize(credentials);
        continue;
      }
      if ((options.failOnStatusCode ?? this.#options.failOnStatusCode) && (res.statusCode < 200 || res.statusCode >= 400)) {
        throw new Error(method + ' ' + url + ': ' + res.statusCode + ' ' + res.statusMessage);
      }
      const response = new APIResponse(url, res, bytes, item => this.#responses.delete(item));
      this.#responses.add(response);
      return response;
    }
  }

  // Read on first use, because most suites have none.
  #certificates() { return this.#options.certificates ??= loadCertificates(this.#options.clientCertificates); }

  async #allCookies() {
    return this.#browserCookies ? this.#browserCookies.get() : [...this.#cookies.values()];
  }

  async storageState(options = {}) {
    this.#controller.signal.throwIfAborted();
    if (this.#browserCookies) return this.#browserCookies.storageState(options);
    const cookies = (await this.#allCookies()).filter(cookie => cookie.expires === -1 || cookie.expires > Date.now() / 1000);
    return writeStorageState({ cookies: cookies.map(cookie => ({ ...cookie })), origins: structuredClone(this.#origins) }, options);
  }

  async dispose() {
    this.#controller.abort(new Error('APIRequestContext has been disposed'));
    for (const response of this.#responses) await response.dispose();
    this.#cookies.clear();
  }
}

export async function createRequestContext(options = {}, getSignal) {
  const state = typeof options.storageState === 'string'
    ? JSON.parse(await readFile(options.storageState, 'utf8')) : options.storageState;
  if (state !== undefined && (!state || typeof state !== 'object' || Array.isArray(state)
      || state.cookies !== undefined && !Array.isArray(state.cookies)
      || state.origins !== undefined && !Array.isArray(state.origins))) {
    throw new TypeError('Expected storageState with cookies and origins arrays');
  }
  return new APIRequestContext({ ...options, extraHTTPHeaders: new Headers(options.extraHTTPHeaders) },
    state && structuredClone(state), undefined, getSignal);
}

export const request = { newContext: options => createRequestContext(options) };
