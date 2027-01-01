import { EventEmitter } from 'node:events';
import { STATUS_CODES } from 'node:http';
import { closedMessage, waitForEvent } from './runner-events.js';

const historyLimit = 100;
const lowerCase = headers => Object.fromEntries(Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));

function parsePostData(data, contentType = '') {
  if (data === null) return null;
  if (contentType.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(data));
  try { return JSON.parse(data); }
  catch { throw new Error('POST data is not a valid JSON object: ' + data); }
}

export class Request {
  #event;
  #frame;
  #headers;
  #redirectedFrom;
  #redirectedTo = null;
  #response = Promise.withResolvers();
  #received = null;
  #failure = null;

  constructor(event, frame, redirectedFrom) {
    this.#event = event;
    this.#frame = frame;
    this.#headers = lowerCase(event.request.headers);
    this.#redirectedFrom = redirectedFrom;
    if (redirectedFrom) redirectedFrom.#redirectedTo = this;
  }

  url() { return this.#event.request.url; }
  method() { return this.#event.request.method; }
  resourceType() {
    const type = (this.#event.type ?? 'Other').toLowerCase();
    return ['document', 'stylesheet', 'image', 'media', 'font', 'script', 'texttrack', 'xhr', 'fetch', 'eventsource', 'websocket', 'manifest', 'ping', 'cspreport'].includes(type) ? type : 'other';
  }
  headers() { return { ...this.#headers }; }
  async allHeaders() { return this.headers(); }
  async headerValue(name) { return this.#headers[name.toLowerCase()] ?? null; }
  postDataBuffer() {
    const entries = (this.#event.request.postDataEntries ?? []).filter(entry => entry.bytes);
    return entries.length ? Buffer.concat(entries.map(entry => Buffer.from(entry.bytes, 'base64'))) : null;
  }
  postData() { return this.postDataBuffer()?.toString('utf8') ?? null; }
  postDataJSON() { return parsePostData(this.postData(), this.#headers['content-type']); }
  isNavigationRequest() { return this.#event.type === 'Document' && this.#event.requestId === this.#event.loaderId; }
  serviceWorker() { return null; }
  redirectedFrom() { return this.#redirectedFrom; }
  redirectedTo() { return this.#redirectedTo; }
  failure() { return this.#failure === null ? null : { errorText: this.#failure }; }
  response() { return this.#response.promise; }
  existingResponse() { return this.#received; }
  frame() {
    if (!this.#frame) throw new Error('Frame for this navigation request is not available');
    return this.#frame;
  }

  get isFavicon() { return this.url().endsWith('/favicon.ico') || Boolean(this.#redirectedFrom?.isFavicon); }

  respond(response) {
    this.#received = response;
    this.#response.resolve(response);
  }
  fail(errorText) {
    this.#failure = errorText;
    this.#response.resolve(null);
  }
}

export class Response {
  #request;
  #payload;
  #headers;
  #readBody;
  #body;
  #finished = Promise.withResolvers();

  constructor(request, payload, readBody) {
    this.#request = request;
    this.#payload = payload;
    this.#headers = lowerCase(payload.headers);
    this.#readBody = readBody;
  }

  url() { return this.#payload.url; }
  status() { return this.#payload.status; }
  statusText() { return this.#payload.statusText || STATUS_CODES[this.status()] || ''; }
  ok() { return this.status() === 0 || this.status() >= 200 && this.status() <= 299; }
  headers() { return { ...this.#headers }; }
  async allHeaders() { return this.headers(); }
  async headerValue(name) { return this.#headers[name.toLowerCase()] ?? null; }
  fromServiceWorker() { return Boolean(this.#payload.fromServiceWorker); }
  request() { return this.#request; }
  frame() { return this.#request.frame(); }
  /** Resolves with null, or with the error when loading the body failed. */
  async finished() {
    const errorText = await this.#finished.promise;
    return errorText ? new Error(errorText) : null;
  }
  async body() {
    return this.#body ??= this.#finished.promise.then(errorText => {
      if (errorText) throw new Error('Response body is unavailable: the request failed');
      return this.#readBody();
    });
  }
  async text() { return (await this.body()).toString('utf8'); }
  async json() { return JSON.parse(await this.text()); }

  finish(errorText = null) { this.#finished.resolve(errorText); }
}

export class WebSocket extends EventEmitter {
  #page;
  #url;
  #closed = false;
  announced = false;

  constructor(page, url) {
    super();
    this.#page = page;
    this.#url = url.replace(/#.*$/, '');
  }

  url() { return this.#url; }
  isClosed() { return this.#closed; }

  async waitForEvent(event, options = {}) {
    const { predicate, timeout = this.#page.options.timeout, signal } = typeof options === 'function' ? { predicate: options } : options;
    const closed = () => new Error(closedMessage(this.#page.closeReason));
    return waitForEvent(this, event, { predicate, timeout, signal, scope: this.#page.signal, failures: [
      [this, 'socketerror', () => new Error('Socket error')],
      [this, 'close', () => new Error('Socket closed')],
      [this.#page, 'close', closed],
    ] }).promise;
  }

  frame(name, { opcode, payloadData }) {
    if (payloadData) this.emit(name, { payload: opcode === 2 ? Buffer.from(payloadData, 'base64') : payloadData });
  }
  close() {
    this.#closed = true;
    this.emit('close', this);
  }
}

/** Turns the network events of a page, its out-of-process frames and its workers into page and context events. */
export class PageNetwork {
  #page;
  #emit;
  #requests = new Map();
  #sockets = new Map();
  #history = [];

  constructor(page, emit) {
    this.#page = page;
    this.#emit = emit;
  }

  requests() { return [...this.#history]; }
  request(requestId) { return this.#requests.get(requestId); }

  #response(request, payload, sessionId, requestId) {
    const response = new Response(request, payload, async () => {
      const { body, base64Encoded } = await this.#page.sendTo(sessionId, 'Network.getResponseBody', { requestId });
      return Buffer.from(body, base64Encoded ? 'base64' : 'utf8');
    });
    request.respond(response);
    if (!request.isFavicon) this.#emit('response', response);
    return response;
  }

  #finish(key, event, errorText) {
    const request = this.#requests.get(key);
    this.#requests.delete(key);
    const response = request.existingResponse();
    response?.finish(errorText);
    if (event === 'requestfailed') request.fail(errorText);
    if (!request.isFavicon) this.#emit(event, request);
  }

  #start(key, event, sessionId, worker) {
    if (event.request.url.startsWith('data:')) return;
    let redirectedFrom = null;
    if (event.redirectResponse && this.#requests.has(key)) {
      redirectedFrom = this.#requests.get(key);
      this.#response(redirectedFrom, event.redirectResponse, sessionId, event.requestId);
      this.#finish(key, 'requestfinished');
    }
    const frame = event.frameId ? this.#page.frameById(event.frameId) : worker ? this.#page.mainFrame() : undefined;
    if (!frame) return;
    const request = new Request(event, frame, redirectedFrom);
    this.#requests.set(key, request);
    if (request.isFavicon) return;
    this.#history.push(request);
    if (this.#history.length > historyLimit) this.#history.splice(0, this.#history.length - historyLimit);
    this.#emit('request', request);
  }

  #announce(socket) {
    if (socket.announced) return;
    socket.announced = true;
    this.#emit('websocket', socket);
  }

  onProtocol(method, params, sessionId, worker) {
    if (!method.startsWith('Network.')) return;
    // A navigation can start in one process and end in another, so its id alone identifies it.
    const key = params.requestId;
    if (method === 'Network.requestWillBeSent') return this.#start(key, params, sessionId, worker);
    const request = this.#requests.get(key);
    if (request) {
      if (method === 'Network.responseReceived') this.#response(request, params.response, sessionId, key);
      else if (method === 'Network.loadingFinished') this.#finish(key, 'requestfinished');
      else if (method === 'Network.loadingFailed') {
        const emptied = request.existingResponse()?.status() === 204 && !request.isNavigationRequest();
        if (emptied) this.#finish(key, 'requestfinished');
        else this.#finish(key, 'requestfailed', params.errorText || params.blockedReason || '');
      }
      return;
    }
    if (method === 'Network.webSocketCreated') return void this.#sockets.set(key, new WebSocket(this.#page, params.url));
    const socket = this.#sockets.get(key);
    if (!socket) return;
    if (method === 'Network.webSocketWillSendHandshakeRequest') this.#announce(socket);
    else if (method === 'Network.webSocketHandshakeResponseReceived') {
      const { status, statusText } = params.response;
      if (status >= 400) socket.emit('socketerror', `${statusText}: ${status}`);
    } else if (method === 'Network.webSocketFrameSent') socket.frame('framesent', params.response);
    else if (method === 'Network.webSocketFrameReceived') socket.frame('framereceived', params.response);
    else if (method === 'Network.webSocketFrameError') {
      this.#announce(socket);
      socket.emit('socketerror', params.errorMessage);
    } else if (method === 'Network.webSocketClosed') {
      this.#announce(socket);
      this.#sockets.delete(key);
      socket.close();
    }
  }

  dispose() {
    for (const request of this.#requests.values()) {
      request.existingResponse()?.finish('Target closed');
      request.fail('Target closed');
    }
    this.#requests.clear();
    this.#sockets.clear();
  }
}
