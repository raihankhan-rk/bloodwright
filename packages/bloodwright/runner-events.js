import { operationTimeout } from './launcher.js';

export class TimeoutError extends Error {
  name = 'TimeoutError';
}

export class AbortError extends Error {
  name = 'AbortError';
}

export const closedMessage = reason => reason || 'Target page, context or browser has been closed';

/**
 * Resolves with the next `event` that satisfies the predicate.
 * `failures` lists `[emitter, event, createError]` for events that end the wait,
 * and `scope` is the running test's own signal.
 */
export function waitForEvent(emitter, event, { predicate, timeout, signal, scope, failures = [], settled } = {}) {
  const ms = operationTimeout(timeout);
  const { promise, resolve, reject } = Promise.withResolvers();
  const cleanups = [];
  const listen = (target, name, listener) => {
    target.on(name, listener);
    cleanups.push(() => target.off(name, listener));
  };
  let done = false;
  const finish = (settle, value) => {
    if (done) return;
    done = true;
    for (const cleanup of cleanups) cleanup();
    settled?.();
    settle(value);
  };
  const fail = error => finish(reject, error);
  listen(emitter, event, async value => {
    try { if (!predicate || await predicate(value)) finish(resolve, value); }
    catch (error) { fail(error); }
  });
  for (const [target, name, createError] of failures) {
    if (target !== emitter || name !== event) listen(target, name, value => fail(createError(value)));
  }
  const abortOn = (source, error) => {
    if (!source || done) return;
    const abort = () => fail(error());
    if (source.aborted) return abort();
    source.addEventListener('abort', abort, { once: true });
    cleanups.push(() => source.removeEventListener('abort', abort));
  };
  abortOn(scope, () => scope.reason);
  abortOn(signal, () => new AbortError('The operation was aborted', { cause: signal.reason }));
  if (ms && !done) {
    const timer = setTimeout(() => fail(new TimeoutError(`Timeout ${ms}ms exceeded while waiting for event "${event}"`)), ms);
    cleanups.push(() => clearTimeout(timer));
  }
  // A caller may end the test before it awaits this.
  void promise.catch(() => {});
  return { promise, fail };
}
