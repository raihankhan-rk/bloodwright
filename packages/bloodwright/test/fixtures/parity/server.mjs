import { once } from 'node:events';
import { createServer } from 'node:http';
import { test as base } from '@playwright/test';

// Pages for specs that must behave the same under Bloodwright and Playwright Test.
const html = body => response => response.writeHead(200, { 'content-type': 'text/html' }).end(body);
const routes = {
  '/a': html('<title>A</title><h1>A</h1><a href="/b">go</a>'),
  '/b': html('<title>B</title><h1>B</h1>'),
  '/echo': (response, request) => response.writeHead(200, { 'content-type': 'application/json' })
    .end(JSON.stringify(request.headers)),
  '/slow': (response, request) => setTimeout(() => html('slow')(response), Number(/ms=(\d+)/.exec(request.url)?.[1] ?? 3_000)).unref(),
  '/csp': response => response.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "script-src 'none'" }).end('csp'),
  '/csp-frame': html('<iframe src="/csp"></iframe>'),
  '/download': response => response.writeHead(200, { 'content-disposition': 'attachment; filename=file.txt' }).end('data'),
  '/sw.js': response => response.writeHead(200, { 'content-type': 'text/javascript' }).end('self.onfetch = () => {};'),
  '/auth': (response, request) => {
    if (request.headers.authorization === 'Basic ' + btoa('user:pass')) return html('<title>In</title>')(response);
    response.writeHead(401, { 'www-authenticate': 'Basic realm="test"' }).end('denied');
  },
};

export const test = base.extend({
  url: [async ({}, use) => {
    const server = createServer((request, response) => {
      const route = routes[new URL(request.url, 'http://localhost').pathname];
      if (route) route(response, request);
      else response.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await use('http://localhost:' + server.address().port);
    server.close();
    server.closeAllConnections();
  }, { scope: 'worker' }],
});
