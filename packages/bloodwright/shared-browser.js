import { CDPClient, launchDirect } from './direct.js';

// Lets forked test workers drive one browser through their parent's CDP pipe, over the fork IPC
// channel, so sharing never opens a debugging port. Each worker keeps its own BrowserContexts.
export function shareBrowser(options, signal) {
  let launching;
  const launch = () => launching ??= launchDirect(options, signal);

  function serve(child) {
    const sessions = new Set();
    const contexts = new Set();
    let client;

    const reply = message => {
      if (child.connected) child.send({ type: 'cdp', data: JSON.stringify(message) }, () => {});
    };
    const onEvent = message => { if (sessions.has(message.sessionId)) reply(message); };
    const onDisconnect = () => { if (child.connected) child.send({ type: 'cdp-closed' }, () => {}); };

    async function forward(data) {
      const { id, method, params, sessionId } = JSON.parse(data);
      try {
        if (!client) {
          const launched = await launch();
          if (!client) {
            client = launched;
            client.on('event', onEvent);
            client.once('disconnect', onDisconnect);
          }
        }
        const result = await client.send(method, params, sessionId);
        if (method === 'Target.attachToTarget') sessions.add(result.sessionId);
        if (method === 'Target.createBrowserContext') contexts.add(result.browserContextId);
        if (method === 'Target.disposeBrowserContext') contexts.delete(params.browserContextId);
        reply({ id, result });
      } catch (error) {
        reply({ id, error: { message: error.message, code: error.code } });
      }
    }

    child.on('message', message => { if (message.type === 'cdp') void forward(message.data); });
    child.once('exit', () => {
      client?.off('event', onEvent);
      client?.off('disconnect', onDisconnect);
      for (const browserContextId of contexts) {
        void client.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
      }
    });
  }

  async function close() {
    const client = await launching?.catch(() => {});
    await client?.close();
  }

  return { serve, close };
}

export function sharedBrowserClient(timeout) {
  let listener;
  let closed = false;
  const transport = {
    send: data => process.send({ type: 'cdp', data }),
    close() {
      closed = true;
      if (listener) process.off('message', listener);
    },
    isOpen: () => !closed && process.connected,
    listen({ message, close }) {
      listener = received => {
        if (received?.type === 'cdp') message(received.data);
        else if (received?.type === 'cdp-closed') close('Shared browser closed');
      };
      process.on('message', listener);
    },
  };
  return new CDPClient(transport, timeout);
}
