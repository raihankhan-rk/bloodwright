const watchers = new WeakMap();

// The browser attaches to each new page before its first script runs, so a popup gets its context's settings in time.
class TargetWatcher {
  #sessions = new Map();
  #waiting = new Map();
  #contexts = new Map();

  constructor(client) {
    this.client = client;
    client.on('event', this.#event);
    client.once('disconnect', () => {
      for (const { reject } of this.#waiting.values()) reject(new Error('Browser disconnected'));
    });
    this.ready = client.send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }, { type: 'service_worker' }],
    });
    void this.ready.catch(() => {});
  }

  #event = ({ method, params, sessionId: parent }) => {
    if (parent) return;
    if (method === 'Target.detachedFromTarget') {
      for (const [targetId, sessionId] of this.#sessions) if (sessionId === params.sessionId) this.#sessions.delete(targetId);
      return;
    }
    if (method !== 'Target.attachedToTarget' || params.targetInfo.type === 'browser') return;
    const { sessionId, targetInfo: { type, targetId, browserContextId, openerId, url } } = params;
    const context = this.#contexts.get(browserContextId);
    if (!context) {
      const release = () => this.client.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      void this.client.send('Runtime.runIfWaitingForDebugger', {}, sessionId).then(release, release);
    } else if (type === 'service_worker') context.serviceWorker({ sessionId, url });
    else if (openerId) context.popup({ targetId, sessionId, openerId, url });
    else if (this.#waiting.has(targetId)) {
      this.#waiting.get(targetId).resolve(sessionId);
      this.#waiting.delete(targetId);
    } else this.#sessions.set(targetId, sessionId);
  };

  watch(browserContextId, popup, serviceWorker = () => {}) { this.#contexts.set(browserContextId, { popup, serviceWorker }); }
  unwatch(browserContextId) { this.#contexts.delete(browserContextId); }

  /** The session of a page that this client created. */
  session(targetId) {
    const sessionId = this.#sessions.get(targetId);
    if (sessionId) {
      this.#sessions.delete(targetId);
      return sessionId;
    }
    const waiter = Promise.withResolvers();
    this.#waiting.set(targetId, waiter);
    return waiter.promise;
  }
}

export function watchTargets(client) {
  let watcher = watchers.get(client);
  if (!watcher) watchers.set(client, watcher = new TargetWatcher(client));
  return watcher;
}
