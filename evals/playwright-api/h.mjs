// Shared server and helpers. Every probe is one test titled "Class.member" or "Class.member#aspect".
import net from 'node:net'; import http from 'node:http'; import https from 'node:https'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import * as pw from '@playwright/test';
export { pw, assert, fs, path }; export const { test, expect } = pw;
export const tmp = n => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'probe-')), n);
const hits = []; export const seen = hits;
function handler(req, res) {
  const u = new URL(req.url, 'http://x'); let body = ''; req.on('data', d => body += d); req.on('end', () => {
    hits.push({ url: req.url, method: req.method, headers: req.headers, body });
    const html = (s, h = {}) => { res.writeHead(200, { 'content-type': 'text/html', ...h }); res.end(s); };
    switch (u.pathname) {
      case '/a': return html('<title>A</title><h1>A</h1><a href="/b">go</a>');
      case '/b': return html('<title>B</title><h1>B</h1>');
      case '/frame': return html('<title>F</title><iframe name="kid" id="kid" src="/inner"></iframe>');
      case '/inner': return html('<title>Inner</title><p id=p>inner</p><button onclick="this.textContent=\'ok\'">b</button><input id=i>');
      case '/json': res.writeHead(200, { 'content-type': 'application/json', 'x-a': '1', 'set-cookie': ['s1=1', 's2=2'] }); return res.end('{"a":1}');
      case '/echo': res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); return res.end(JSON.stringify({ method: req.method, headers: req.headers, body, url: req.url }));
      case '/slow': return setTimeout(() => html('slow'), +(u.searchParams.get('ms') ?? 700));
      case '/redirect': res.writeHead(302, { location: '/b' }); return res.end();
      case '/auth': if (req.headers.authorization === 'Basic ' + btoa('u:p')) return html('<title>authed</title>'); res.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); return res.end('no');
      case '/download': res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=f.txt' }); return res.end('data');
      case '/worker.js': res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('self.x=5;self.onmessage=()=>{console.log("from worker")};');
      case '/sw.js': res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('self.oninstall=()=>self.skipWaiting();self.onactivate=e=>e.waitUntil(clients.claim());self.onfetch=()=>{};');
      case '/sw': return html('<script>window.ready=navigator.serviceWorker.register("/sw.js").then(()=>navigator.serviceWorker.ready).then(()=>1)</script>');
      case '/s.js': res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('window.fromUrl=1;function cov(){return 1}');
      case '/s.css': res.writeHead(200, { 'content-type': 'text/css' }); return res.end('body{color:rgb(1,2,3)}');
      case '/cov': return html('<link rel=stylesheet href="/s.css"><script src="/s.js"></script>');
      case '/csp': return html('<title>csp</title>', { 'content-security-policy': "default-src 'none'" });
      case '/fail': req.socket.destroy(); return;
      case '/500': res.writeHead(500); return res.end('err');
      case '/404': res.writeHead(404); return res.end('nf');
      default: return html('<title>E</title>');
    }
  });
}
function upgrade(req, s) { const k = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.on('error', () => {}); s.on('data', d => { if ((d[0] & 15) === 8) s.end(Buffer.from([0x88, 0])); }); s.write('HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + k + '\r\n\r\n'); setTimeout(() => s.write(Buffer.from([0x81, 2, 104, 105])), 50); }
const listen = async s => { s.on('upgrade', upgrade); s.on('connect', (q, c) => { c.write('HTTP/1.1 200 OK\r\n\r\n'); c.on('error', () => {}); const o = net.connect(s.address().port, '127.0.0.1'); o.on('error', () => {}); c.pipe(o).pipe(c); }); await new Promise(r => s.listen(0, '127.0.0.1', r)); s.unref(); return s.address().port; };
export let S, TLS;
let booting; async function boot() { const c = new URL('../pw/tests/config/testserver/', import.meta.url);
  S = 'http://localhost:' + await listen(Object.assign(http.createServer(handler))); TLS = 'https://localhost:' + await listen(https.createServer({ key: fs.readFileSync(new URL('key.pem', c)), cert: fs.readFileSync(new URL('cert.pem', c)) }, handler)); }
const OUT = process.env.PROBE_OUT, done = new Set(process.env.PROBE_DONE ? fs.readFileSync(process.env.PROBE_DONE, 'utf8').split('\n') : []);
const rec = o => OUT && fs.appendFileSync(OUT, JSON.stringify(o) + '\n');
// An outcome is recorded by the probe itself, so a crashed worker still leaves evidence.
export function P(id, fn) { if (done.has(id)) return;
  test(id, async ({ page, context, browser }, info) => { await (booting ??= boot()); hits.length = 0; rec({ id, s: 'start' }); let t;
    try { await Promise.race([Promise.resolve(fn({ page, context, browser, info, S, TLS })), new Promise((_, r) => { t = setTimeout(() => r(new Error('probe timed out (10 s)')), 10000); })]); rec({ id, s: 'pass' }); }
    catch (e) { rec({ id, s: 'fail', e: String(e?.message ?? e).replace(/\x1b\[\d+m/g, '').slice(0, 260) }); throw e; } finally { clearTimeout(t); } }); }
// A rejected wait must be quick: proves the timeout option was honored.
export async function quick(p, max = 2500) { const t = Date.now(); await assert.rejects(p); assert(Date.now() - t < max, 'timeout not honored: ' + (Date.now() - t)); }
export const must = (v, what) => { if (typeof v !== 'function') throw new TypeError(what + ' is not a function'); return v; };
