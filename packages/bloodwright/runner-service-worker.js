import { createHandle } from './runner-handles.js';
import { consoleMessage } from './runner-messages.js';
import { Worker } from './runner-worker.js';

/** The service workers of a context. They outlive pages, so handles and waits use the context in place of a page. */
export class ServiceWorkers {
  #client;
  #context;
  #host;
  #workers = new Map();
  #settings;

  constructor(client, context, { settings, getScope, closeReason, emulation }) {
    this.#client = client;
    this.#context = context;
    this.#settings = emulation;
    this.#host = {
      client, options: settings, isClosed: () => context.isClosed(),
      get signal() { return getScope()?.signal; },
      get closeReason() { return closeReason(); },
      sendTo: (sessionId, method, params) => client.send(method, params, sessionId),
      release: (objectId, sessionId) => client.send('Runtime.releaseObject', { objectId }, sessionId).catch(() => {}),
    };
    client.on('event', this.#onEvent);
  }

  list() { return [...this.#workers.values()]; }

  attached({ sessionId, url }) {
    const worker = new Worker(this.#host, sessionId, url);
    this.#workers.set(sessionId, worker);
    for (const [method, params] of [['Runtime.enable', {}], ...this.#settings(), ['Runtime.runIfWaitingForDebugger', {}]]) {
      void this.#client.send(method, params, sessionId).catch(() => {});
    }
    this.#context.emit('serviceworker', worker);
  }

  #onEvent = ({ method, params, sessionId }) => {
    if (method === 'Target.detachedFromTarget') {
      const worker = this.#workers.get(params.sessionId);
      this.#workers.delete(params.sessionId);
      worker?.close();
      return;
    }
    const worker = this.#workers.get(sessionId);
    if (!worker) return;
    if (method === 'Inspector.workerScriptLoaded') worker.started();
    else if (method === 'Runtime.consoleAPICalled' && params.executionContextId !== 0) {
      const message = consoleMessage(null, worker, params, object => createHandle(this.#host, worker, sessionId, object));
      worker.emit('console', message);
      this.#context.emit('console', message);
    }
  };

  close() {
    this.#client.off('event', this.#onEvent);
    for (const worker of this.#workers.values()) worker.close();
    this.#workers.clear();
  }
}
