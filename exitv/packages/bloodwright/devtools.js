import { open } from 'node:fs/promises';
import { DirectPage } from './direct-session.js';

const maxEntries = 1_000;
const maxIssues = 100;
const namedRoles = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'slider',
  'spinbutton', 'switch', 'tab', 'menuitem', 'img', 'image',
]);
const traceCategories = [
  'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
  'blink.user_timing', 'loading', 'v8.execute', 'disabled-by-default-v8.cpu_profiler',
];

const lowercaseKeys = headers => Object.fromEntries(
  Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));

function argumentText({ value, unserializableValue, description, type, subtype }) {
  if (value !== undefined) return typeof value === 'string' ? value : JSON.stringify(value);
  return unserializableValue ?? description ?? subtype ?? type;
}

function measureLcp() {
  return new Promise(resolve => {
    if (!PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')) {
      resolve({ supported: false, lcp: null, issues: [] });
      return;
    }
    const entries = [];
    const observer = new PerformanceObserver(list => entries.push(...list.getEntries()));
    observer.observe({ type: 'largest-contentful-paint', buffered: true });
    setTimeout(() => {
      entries.push(...observer.takeRecords());
      observer.disconnect();
      const entry = entries.at(-1);
      if (!entry) return resolve({ supported: true, lcp: null, issues: [] });
      const [navigation] = performance.getEntriesByType('navigation');
      const activation = navigation?.activationStart ?? 0;
      const since = time => Math.max(0, time - activation);
      const resource = entry.url ? performance.getEntriesByName(entry.url, 'resource')[0] : undefined;
      const time = since(entry.startTime);
      const ttfb = Math.min(time, since(navigation?.responseStart ?? 0));
      const requested = resource ? Math.min(time, Math.max(ttfb, since(resource.requestStart || resource.startTime))) : ttfb;
      const loaded = resource ? Math.min(time, Math.max(requested, since(resource.responseEnd))) : ttfb;
      const { element } = entry;
      const description = element && element.localName + (element.id ? '#' + element.id : '')
        + [...element.classList].map(name => '.' + name).join('');
      const issues = [];
      const issue = (rule, message) => issues.push({ rule, element: description, message });
      if (element?.localName === 'img') {
        if (element.loading === 'lazy') issue('lcp-lazy-loaded', 'The LCP image uses loading="lazy"');
        if (element.fetchPriority !== 'high') issue('lcp-no-fetchpriority', 'The LCP image does not set fetchpriority="high"');
        if (!element.hasAttribute('width') || !element.hasAttribute('height')) {
          issue('lcp-unsized-image', 'The LCP image has no width and height attributes');
        }
      } else if (entry.url && element && !['video', 'image'].includes(element.localName)) {
        issue('lcp-css-background', 'The LCP image is a CSS background, which the preload scanner cannot discover');
      }
      resolve({ supported: true, issues, lcp: {
        time: Math.round(time), ttfb: Math.round(ttfb), loadDelay: Math.round(requested - ttfb),
        loadDuration: Math.round(loaded - requested), renderDelay: Math.round(time - loaded),
        size: entry.size, element: description ?? null, url: entry.url || null,
      } });
    }, 100);
  });
}

function lowContrast(limit) {
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
    .getContext('2d', { willReadFrequently: true });
  const rgba = color => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const blend = (top, bottom) => [0, 1, 2].map(i => top[i] * top[3] + bottom[i] * (1 - top[3]));
  const luminance = color => color.slice(0, 3)
    .map(channel => channel / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
  function background(element) {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== 'none') return;
      const color = rgba(style.backgroundColor);
      if (color[3]) layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reduceRight((below, layer) => blend(layer, below), [255, 255, 255]);
  }
  const issues = [];
  for (const element of document.body?.querySelectorAll('*') ?? []) {
    if (issues.length === limit) break;
    const text = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.data).join('').trim();
    if (!text || element.matches('script,style,noscript,option,:disabled')) continue;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const behind = background(element);
    if (!behind) continue;
    const style = getComputedStyle(element);
    const [light, dark] = [luminance(blend(rgba(style.color), behind)), luminance(behind)].sort((a, b) => b - a);
    const ratio = (light + 0.05) / (dark + 0.05);
    const size = parseFloat(style.fontSize);
    const required = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < required) issues.push({
      rule: 'low-contrast',
      element: element.localName + (element.id ? '#' + element.id : ''),
      message: 'Contrast ' + ratio.toFixed(2) + ':1 is below ' + required + ':1 for ' + JSON.stringify(text.slice(0, 60)),
    });
  }
  return issues;
}

// The mode passed to open() only applies to new files, and these outputs can contain credentials.
async function openPrivate(path, flags) {
  const file = await open(path, flags, 0o600);
  try {
    if ((await file.stat()).isFile()) await file.chmod(0o600);
  } catch (error) {
    await file.close();
    throw error;
  }
  return file;
}

class DevTools {
  #send;
  #subscribe;
  #detach;
  #capturing;
  #subscriptions = [];
  #messages = [];
  #requests = new Map();
  #unsupported = [];

  constructor(send, subscribe, detach) {
    this.#send = send;
    this.#subscribe = subscribe;
    this.#detach = detach;
  }

  async #evaluate(fn, arg) {
    const { result, exceptionDetails } = await this.#send('Runtime.evaluate', {
      expression: '(' + fn + ')(' + (JSON.stringify(arg) ?? '') + ')', awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  #message(level, source, text, url, line) {
    this.#messages.push({ level, source, text, url: url || undefined, line });
    if (this.#messages.length > maxEntries) this.#messages.shift();
  }

  #request(requestId) {
    let request = this.#requests.get(requestId);
    if (!request) {
      this.#requests.set(requestId, request = { hops: [], sent: [], received: [] });
      if (this.#requests.size > maxEntries) this.#requests.delete(this.#requests.keys().next().value);
    }
    return request;
  }

  async #startCapture() {
    const on = (method, listener) => this.#subscriptions.push(this.#subscribe(method, listener));
    on('Runtime.consoleAPICalled', ({ type, args, stackTrace }) => {
      const frame = stackTrace?.callFrames[0];
      this.#message(type, 'console', args.map(argumentText).join(' '), frame?.url, frame && frame.lineNumber + 1);
    });
    on('Runtime.exceptionThrown', ({ exceptionDetails: { exception, text, url, lineNumber } }) => {
      this.#message('error', 'exception', exception?.description ?? text, url, lineNumber + 1);
    });
    on('Log.entryAdded', ({ entry }) => {
      this.#message(entry.level, entry.source, entry.text, entry.url, entry.lineNumber);
    });
    on('Audits.issueAdded', ({ issue: { code, details } }) => {
      this.#message('issue', 'audits', code + ' ' + JSON.stringify(details));
    });
    on('Network.requestWillBeSent', ({ requestId, request, type, redirectResponse, redirectHasExtraInfo }) => {
      const { hops } = this.#request(requestId);
      if (redirectResponse && hops.length) {
        Object.assign(hops.at(-1), { response: redirectResponse, extraInfo: redirectHasExtraInfo });
      }
      hops.push({ url: request.url + (request.urlFragment ?? ''), method: request.method, type, headers: request.headers });
    });
    on('Network.requestWillBeSentExtraInfo', event => this.#request(event.requestId).sent.push(event));
    on('Network.responseReceived', ({ requestId, response, hasExtraInfo }) => {
      const hop = this.#requests.get(requestId)?.hops.at(-1);
      if (hop) Object.assign(hop, { response, extraInfo: hasExtraInfo });
    });
    on('Network.responseReceivedExtraInfo', event => this.#request(event.requestId).received.push(event));
    on('Network.loadingFailed', ({ requestId, errorText, blockedReason }) => {
      const request = this.#requests.get(requestId);
      const hop = request?.hops.at(-1);
      if (hop) hop.failure = blockedReason ?? errorText;
      if (request) request.done = true;
    });
    on('Network.loadingFinished', ({ requestId }) => {
      const request = this.#requests.get(requestId);
      if (request) request.done = true;
    });
    for (const domain of ['Runtime', 'Log', 'Audits', 'Network']) {
      try {
        await this.#send(domain + '.enable');
      } catch (error) {
        if (error.code !== -32601 && !/wasn't found|not supported/i.test(error.message)) throw error;
        this.#unsupported.push(domain);
      }
    }
  }

  capture() {
    return this.#capturing ??= this.#startCapture();
  }

  async console({ clear = false } = {}) {
    await this.capture();
    const messages = clear ? this.#messages.splice(0) : [...this.#messages];
    return { messages, unsupported: this.#unsupported.filter(domain => domain !== 'Network') };
  }

  async network({ clear = false } = {}) {
    await this.capture();
    const requests = [];
    for (const { hops, sent, received } of this.#requests.values()) {
      let extra = 0;
      for (const { url, method, type, headers, response, extraInfo, failure } of hops) {
        const hasExtra = extraInfo !== false;
        const request = hasExtra ? sent[extra] : undefined;
        const reply = hasExtra ? received[extra++] : undefined;
        requests.push({
          url, method, type, status: reply?.statusCode ?? response?.status, failure,
          requestHeaders: lowercaseKeys({ ...headers, ...request?.headers }),
          responseHeaders: lowercaseKeys({ ...response?.headers, ...reply?.headers }),
          blockedCookies: [
            ...(request?.associatedCookies ?? []).filter(item => item.blockedReasons.length)
              .map(item => ({ name: item.cookie.name, reasons: item.blockedReasons })),
            ...(reply?.blockedCookies ?? []).map(item => ({ line: item.cookieLine, reasons: item.blockedReasons })),
          ],
        });
      }
    }
    if (clear) {
      for (const [id, { done }] of this.#requests) if (done) this.#requests.delete(id);
    }
    return { requests, unsupported: this.#unsupported.filter(domain => domain === 'Network') };
  }

  async cookies({ all = false } = {}) {
    return (await this.#send(all ? 'Network.getAllCookies' : 'Network.getCookies')).cookies;
  }

  async clearCookies({ all = false } = {}) {
    const cookies = await this.cookies({ all });
    if (all) await this.#send('Network.clearBrowserCookies');
    else for (const { name, domain, path, partitionKey } of cookies) {
      await this.#send('Network.deleteCookies', { name, domain, path, partitionKey });
    }
    return cookies;
  }

  lcp() {
    return this.#evaluate(measureLcp);
  }

  async #describe(backendNodeId) {
    if (backendNodeId === undefined) return;
    const { node: { localName, attributes = [] } } = await this.#send('DOM.describeNode', { backendNodeId });
    const id = attributes.indexOf('id');
    return localName + (id % 2 === 0 ? '#' + attributes[id + 1] : '');
  }

  async a11y() {
    const { nodes } = await this.#send('Accessibility.getFullAXTree');
    const byId = new Map(nodes.map(node => [node.nodeId, node]));
    const lines = [];
    const unnamed = [];
    const pending = nodes.filter(node => !byId.has(node.parentId)).reverse().map(node => [node, 0]);
    while (pending.length) {
      const [node, depth] = pending.pop();
      const role = node.role?.value ?? 'none';
      const name = node.name?.value ?? '';
      const emit = !node.ignored && !['none', 'InlineTextBox'].includes(role) && (role !== 'generic' || name);
      if (emit) {
        let line = '  '.repeat(depth) + '- ' + role + (name ? ' ' + JSON.stringify(name) : '');
        for (const { name: state, value } of node.properties ?? []) {
          if (value.value !== undefined && value.value !== false && value.value !== '') {
            line += ' [' + state + (value.value === true ? '' : '=' + value.value) + ']';
          }
        }
        if (node.value?.value !== undefined) line += ' value=' + JSON.stringify(String(node.value.value));
        if (node.description?.value) line += ' description=' + JSON.stringify(node.description.value);
        lines.push(line);
        if (namedRoles.has(role) && !name.trim()) unnamed.push(node);
      }
      for (const id of [...node.childIds ?? []].reverse()) {
        if (byId.has(id)) pending.push([byId.get(id), depth + (emit ? 1 : 0)]);
      }
    }
    const issues = [];
    for (const node of unnamed.slice(0, maxIssues)) {
      issues.push({
        rule: 'missing-name', element: await this.#describe(node.backendDOMNodeId),
        message: 'The ' + node.role.value + ' has no accessible name',
      });
    }
    issues.push(...await this.#evaluate(lowContrast, maxIssues));
    return { text: lines.join('\n'), issues };
  }

  async memory() {
    await this.#send('Performance.enable');
    const { metrics } = await this.#send('Performance.getMetrics');
    await this.#send('Performance.disable');
    const values = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    return {
      jsHeapUsedBytes: values.JSHeapUsedSize, jsHeapTotalBytes: values.JSHeapTotalSize,
      domNodes: values.Nodes, documents: values.Documents, eventListeners: values.JSEventListeners,
    };
  }

  async heapSnapshot(path) {
    const file = await openPrivate(path, 'w');
    let written = Promise.resolve();
    const off = this.#subscribe('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => {
      written = written.then(() => file.writeFile(chunk));
      written.catch(() => {});
    });
    try {
      await this.#send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      await written;
    } finally {
      off();
      await file.close();
    }
    return { path };
  }

  async startTrace() {
    await this.#send('Tracing.start', {
      transferMode: 'ReturnAsStream', traceConfig: { includedCategories: traceCategories },
    });
  }

  async stopTrace(path) {
    // Opened before the trace ends so a bad path leaves it recording; appending keeps the old file until then.
    const file = await openPrivate(path, 'a');
    const { promise, resolve } = Promise.withResolvers();
    const off = this.#subscribe('Tracing.tracingComplete', resolve);
    try {
      await this.#send('Tracing.end');
      const { stream } = await promise;
      try {
        if ((await file.stat()).isFile()) await file.truncate();
        for (;;) {
          const { data, base64Encoded, eof } = await this.#send('IO.read', { handle: stream });
          await file.writeFile(base64Encoded ? Buffer.from(data, 'base64') : data);
          if (eof) break;
        }
      } finally {
        await this.#send('IO.close', { handle: stream });
      }
    } finally {
      off();
      await file.close();
    }
    return { path };
  }

  async detach() {
    for (const off of this.#subscriptions.splice(0)) off();
    await this.#detach?.();
  }
}

export async function attachDevTools(page) {
  if (page instanceof DirectPage) {
    const listeners = new Map();
    const dispatch = (method, params) => { for (const listener of listeners.get(method) ?? []) listener(params); };
    page.on('protocol', dispatch);
    return new DevTools((method, params) => page.send(method, params), (method, listener) => {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(listener);
      return () => listeners.get(method).delete(listener);
    }, () => page.off('protocol', dispatch));
  }
  const session = await page.context().newCDPSession(page);
  return new DevTools((method, params) => session.send(method, params), (method, listener) => {
    session.on(method, listener);
    return () => session.off(method, listener);
  }, () => session.detach());
}
