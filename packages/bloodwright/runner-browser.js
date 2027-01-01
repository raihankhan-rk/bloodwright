import { EventEmitter } from 'node:events';
import { CDPSession } from './runner-cdp-session.js';
import { manageListeners } from './runner-events.js';

/**
 * The parts of Playwright's Browser that do not depend on how it was launched.
 * `getClient` returns the browser's connection, and `state.client` is that connection once it is open.
 */
export function browserBase({ browserType, getClient, state }) {
  const contexts = new Set();
  const browser = manageListeners(new EventEmitter());
  return Object.assign(browser, {
    browserType,
    contexts: () => [...contexts],
    isConnected: () => Boolean(state.client) && !state.disconnected,
    version: () => state.version,
    async newBrowserCDPSession() { return CDPSession.attach(await getClient()); },
    async [Symbol.asyncDispose]() { await browser.close(); },
    contextOpened(context) {
      contexts.add(context);
      context.once('close', () => contexts.delete(context));
      browser.emit('context', context);
    },
    /** A context whose page the next test takes over ends without closing. */
    contextReleased: context => contexts.delete(context),
  });
}

/** Records the connection of a browser, and announces when it ends. */
export async function connected(browser, state, client) {
  const { product } = await client.send('Browser.getVersion');
  state.version = product.slice(product.indexOf('/') + 1);
  state.client = client;
  client.once('disconnect', () => {
    state.disconnected = true;
    browser.emit('disconnected', browser);
  });
}
