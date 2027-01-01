const mediaOptions = ['colorScheme', 'contrast', 'forcedColors', 'reducedMotion'];
const sameOptions = ['bypassCSP', 'deviceScaleFactor', 'hasTouch', 'ignoreHTTPSErrors', 'isMobile', 'javaScriptEnabled', 'locale', 'offline', 'screen',
  'serviceWorkers', 'timezoneId', 'userAgent'];
const nameValues = headers => Object.entries(headers ?? {}).map(([name, value]) => ({ name, value }));
const credentialList = credentials => credentials ? [credentials].flat() : [];

/** What the server has to set itself, because a popup can run scripts before a client reaches it. */
function contextOptions({ proxyServer, proxyBypassList }, settings) {
  const given = names => Object.fromEntries(names.filter(name => settings[name] !== undefined).map(name => [name, settings[name]]));
  return {
    ...given(sameOptions),
    ...Object.fromEntries(Object.entries(given(mediaOptions)).map(([name, value]) => [name, value ?? 'no-override'])),
    ...settings.viewport === null ? { noDefaultViewport: true } : given(['viewport']),
    ...proxyServer && { proxy: { server: proxyServer, bypass: proxyBypassList } },
    ...settings.geolocation && { geolocation: settings.geolocation },
    extraHTTPHeaders: nameValues(settings.extraHTTPHeaders),
    httpCredentials: credentialList(settings.httpCredentials),
    acceptDownloads: 'internal-browser-default',
  };
}

/**
 * Finds out which kind of server answers on an open connection. A Playwright server has its own protocol, so this asks it
 * for a DevTools session of the browser and carries every CDP message inside that. Chrome only refuses `initialize`.
 * @returns A transport that speaks CDP with either kind.
 */
export async function playwrightServerTransport(inner) {
  let handlers, ended;
  let receive = () => {};
  let id = 0;
  const calls = new Map();
  const objects = new Map();
  const finish = (kind, reason) => {
    if (ended) return;
    ended = { kind, reason };
    for (const { reject } of calls.values()) reject(new Error(reason));
    calls.clear();
    handlers?.[kind](reason);
  };
  inner.listen({
    message: data => receive(data),
    error: reason => finish('error', reason),
    close: reason => finish('close', reason),
  });
  const request = (guid, method, params) => {
    inner.send(JSON.stringify({ id: ++id, guid, method, params, metadata: {} }));
    return id;
  };
  const call = (guid, method, params) => new Promise((resolve, reject) => {
    if (ended) throw new Error(ended.reason);
    calls.set(request(guid, method, params), { resolve, reject });
  });
  const transport = methods => ({
    ...methods,
    close: () => inner.close(),
    isOpen: () => !ended && inner.isOpen(),
    listen(given) {
      handlers = given;
      if (ended) queueMicrotask(() => given[ended.kind](ended.reason));
    },
  });

  let tunnel;
  receive = data => {
    const message = JSON.parse(data);
    const { guid, method, params } = message;
    if (message.id) {
      const waiting = calls.get(message.id);
      calls.delete(message.id);
      // Playwright wraps its errors twice, and CDP once.
      const error = message.error?.error ?? message.error;
      if (error) waiting?.reject(Object.assign(new Error(error.message), { code: error.code }));
      else waiting?.resolve(message.result);
    } else if (method === '__create__' && !tunnel) objects.set(params.guid, params);
    else if (tunnel && guid === tunnel.guid) {
      if (method === 'event' && params.method === 'Target.receivedMessageFromTarget' && params.params.sessionId === tunnel.sessionId) {
        handlers?.message(params.params.message);
      } else if (method === 'close' || method === '__dispose__') finish('close', 'Playwright server closed the browser connection');
    }
  };

  let root;
  try {
    root = (await call('', 'initialize', { sdkLanguage: 'javascript' })).playwright;
  } catch (error) {
    if (error.code !== -32601) throw error;
    receive = data => handlers?.message(data);
    return transport({ send: inner.send, sendBatch: inner.sendBatch });
  }
  const browser = objects.get(root?.guid)?.initializer.preLaunchedBrowser;
  if (!browser) throw new Error('Malformed endpoint. Did you use BrowserType.launchServer method?');
  const name = objects.get(browser.guid)?.initializer.name;
  if (name !== 'chromium') {
    throw new Error(`chromium.connect() reached a Playwright server that runs ${name}. Bloodwright can only use Chromium through a Playwright server`);
  }
  // The server closes a client's contexts when the client goes away, and it leaves browser sessions open. A session of a
  // page that the server owns ends either way, so it can't keep pausing the pages of other clients.
  const { context } = await call(browser.guid, 'newContext', {});
  const { page } = await call(context.guid, 'newPage', {});
  const { session } = await call(context.guid, 'newCDPSession', { page });
  const cdp = async (method, params = {}) => (await call(session.guid, 'send', { method, params })).result;
  const { session: browserSession } = await call(browser.guid, 'newBrowserCDPSession', {});
  const { targetInfo: { targetId } } = (await call(browserSession.guid, 'send', { method: 'Target.getTargetInfo', params: {} })).result;
  tunnel = { guid: session.guid };
  // Chrome allows automatic attachment only to flat sessions. A session of the browser itself carries those.
  tunnel.sessionId = (await cdp('Target.attachToTarget', { targetId, flatten: false })).sessionId;
  // Chrome forgets the browser's target id once nothing is attached to it.
  await call(browserSession.guid, 'detach', {});
  const send = message => {
    request(session.guid, 'send', { method: 'Target.sendMessageToTarget', params: { sessionId: tunnel.sessionId, message } });
  };
  const createContext = async (params, settings) => {
    const given = contextOptions(params, settings);
    const { context } = await call(browser.guid, 'newContext', given);
    const scripts = new Set();
    // Without a listener the server answers dialogs itself.
    await call(context.guid, 'updateSubscription', { event: 'dialog', enabled: true });
    const { page } = await call(context.guid, 'newPage', {});
    const { session } = await call(context.guid, 'newCDPSession', { page });
    const { targetInfo } = (await call(session.guid, 'send', { method: 'Target.getTargetInfo', params: {} })).result;
    await call(page.guid, 'close', {});
    return {
      browserContextId: targetInfo.browserContextId,
      close: () => call(context.guid, 'close', {}),
      setOffline: offline => call(context.guid, 'setOffline', { offline }),
      setGeolocation: geolocation => call(context.guid, 'setGeolocation', { geolocation: geolocation ?? undefined }),
      setExtraHTTPHeaders: headers => call(context.guid, 'setExtraHTTPHeaders', { headers: nameValues(headers) }),
      setHTTPCredentials: credentials => call(context.guid, 'setHTTPCredentials', { httpCredentials: credentialList(credentials) }),
      async addInitScript(source) {
        const { disposable } = await call(context.guid, 'addInitScript', { source });
        const remove = async () => { if (scripts.delete(remove)) await call(disposable.guid, 'dispose', {}); };
        scripts.add(remove);
        return remove;
      },
      /** Takes back what a test changed, for the next test that gets this context. */
      async reset() {
        await Promise.all([
          ...[...scripts].map(remove => remove()),
          call(context.guid, 'setOffline', { offline: Boolean(given.offline) }),
          call(context.guid, 'setGeolocation', { geolocation: given.geolocation }),
          call(context.guid, 'setExtraHTTPHeaders', { headers: given.extraHTTPHeaders }),
          call(context.guid, 'setHTTPCredentials', { httpCredentials: given.httpCredentials }),
        ]);
      },
    };
  };
  return transport({ send, sendBatch: messages => messages.forEach(send), server: { createContext } });
}
