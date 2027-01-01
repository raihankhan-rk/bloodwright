import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { serverWebSocketTransport, webSocketAccept } from '../cdp-transport.js';
import { chromium } from '../runner.js';

/** A Playwright server that announces the given browser. */
async function playwrightServer(t, browser) {
  const requests = [];
  const server = createServer();
  server.on('upgrade', (request, socket, head) => {
    requests.push(request.headers);
    socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
      + webSocketAccept(request.headers['sec-websocket-key']) + '\r\n\r\n');
    const transport = serverWebSocketTransport(socket, head);
    const send = message => transport.send(JSON.stringify(message));
    const create = (guid, initializer) => send({ guid: '', method: '__create__', params: { type: guid, guid, initializer } });
    transport.listen({
      message(data) {
        const { id } = JSON.parse(data);
        if (browser === 'refused') return send({ id, error: { error: { name: 'Error', message: 'Executable is missing' } } });
        if (browser) create('browser', { name: browser });
        create('playwright', { preLaunchedBrowser: browser && { guid: 'browser' } });
        send({ id, result: { playwright: { guid: 'playwright' } } });
      },
      error() {}, close() {},
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { endpoint: 'ws://127.0.0.1:' + server.address().port, requests };
}

test('connect() names a browser that it cannot drive', async t => {
  const { endpoint, requests } = await playwrightServer(t, 'firefox');
  await assert.rejects(chromium.connect(endpoint, { launchOptions: { args: ['--\u00e9'] }, headers: { 'x-own': '1' } }), /server that runs firefox/);
  assert.equal(requests[0]['x-playwright-browser'], 'chromium');
  assert.equal(requests[0]['x-playwright-launch-options'], '{"args":["--\\u00e9"]}');
  assert.equal(requests[0]['x-own'], '1');
});

test('connect() passes on what a Playwright server reports', async t => {
  await assert.rejects(chromium.connect((await playwrightServer(t)).endpoint), /Malformed endpoint/);
  await assert.rejects(chromium.connect((await playwrightServer(t, 'refused')).endpoint), /Executable is missing/);
});

test('connect() rejects exposeNetwork', async () => {
  await assert.rejects(chromium.connect('ws://127.0.0.1:1', { exposeNetwork: '*' }), /does not support exposeNetwork/);
});
