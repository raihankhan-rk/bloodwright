import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const native = process.env.BLOODWRIGHT_TEST_NATIVE_CLI;
const browser = process.env.BLOODWRIGHT_TEST_CHROME;
const skip = !(native && browser) && 'set BLOODWRIGHT_TEST_NATIVE_CLI and BLOODWRIGHT_TEST_CHROME';

const page = `<!doctype html><title>Form</title><h1>Sign "up" é</h1>
<form><label>Name <input id=name></label><input type=date id=day><textarea aria-label=Notes></textarea>
<label><input type=checkbox checked> Terms</label><select aria-label=Plan><option>Free<option selected>Pro</select>
<button type=button onclick="out.textContent += '[' + document.getElementById('name').value + ']'">Save</button><button disabled>Off</button></form>
<p id=out></p><ul><li><a href="/next">Next</a></li><li>Two <b>bold</b> words</li></ul>
<div style="position:relative"><button id=under>Under</button><div style="position:absolute;inset:0"></div></div>`;

function connect(t, command, args) {
  const child = spawn(command, args, {
    env: { ...process.env, BLOODWRIGHT_BROWSER_PATH: browser }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(async () => {
    if (child.exitCode === null) {
      child.stdin.end();
      await once(child, 'exit');
    }
  });
  let id = 0;
  const send = async line => {
    child.stdin.write(line + '\n');
    const { value, done } = await lines.next();
    assert.equal(done, false, 'MCP stream ended before a response');
    return JSON.parse(value);
  };
  const request = (method, params) => send(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }));
  const call = async (name, args = {}) => (await request('tools/call', { name, arguments: args })).result;
  return { child, send, request, call };
}

async function serve(t) {
  const server = createServer((request, response) => {
    // Never answered, so a navigation or a load event waiting on it times out.
    if (request.url === '/hang') return;
    if (request.url === '/slow') return response.end('<title>Slow</title><img src="/hang">');
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(request.url === '/' ? page : '<title>Next</title><button onclick="alert(1); this.textContent=\'seen\'">Ask</button>');
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${server.address().port}/`;
}

test('native MCP server answers like mcp.js', { skip }, async t => {
  const url = await serve(t);
  const node = connect(t, process.execPath, [cli, 'mcp', '--engine', 'chromium']);
  const server = connect(t, resolve(native), ['mcp', '--native']);
  for (const client of [node, server]) await client.request('initialize', { protocolVersion: '2025-11-25' });
  // Script stack positions depend on the sender's source layout.
  const answer = async (client, name, args) => {
    const result = await client.call(name, args);
    result.content[0].text = result.content[0].text.replace(/\n\s+at [^\n]+/g, '');
    return result;
  };
  const same = async (name, args) => {
    const expected = await answer(node, name, args);
    const actual = await answer(server, name, args);
    assert.deepEqual(actual, expected, `${name} ${JSON.stringify(args)}`);
    return expected.content[0].text;
  };

  await same('browser_snapshot');
  await same('browser_open', { url, engine: 'chromium', timeout: 10_000 });
  const snapshot = await same('browser_snapshot');
  const ref = label => `@${snapshot.match(new RegExp(`"${label}" \\[ref=(e\\d+)\\]`))[1]}`;
  await same('browser_snapshot', { interactive: true });
  await same('browser_snapshot');
  await same('browser_fill', { target: ref('Name'), value: 'Zoë "q" \\ $x' });
  await same('browser_eval', {
    expression: 'window.keys = [], ["keydown", "keypress", "keyup"].forEach(type => addEventListener(type, '
      + 'event => keys.push([type, event.key, event.code, event.keyCode]), true)), 1',
  });
  await same('browser_type', { target: '#name', text: 'aZ 09!)$;:=+,<-_.>/?`~[{\\|]}\'"é\n\t' });
  await same('browser_eval', { expression: 'keys' });
  await same('browser_fill', { target: '#day', value: '2026-01-02' });
  await same('browser_fill', { target: '#day', value: 'soon' });
  await same('browser_fill', { target: 'textarea', value: 'a\nb' });
  await same('browser_click', { target: ref('Save'), snapshot: 'diff' });
  await same('browser_snapshot', { diff: true });
  await same('browser_text', { target: '#out' });
  await same('browser_click', { target: '#under' });
  await same('browser_click', { target: '@e999' });
  await same('browser_click', { target: 'button' });
  for (const expression of [
    '() => 10n', '() => -0', '() => NaN', '() => -Infinity', 'async () => 11n', '() => ({ big: 12n, not: NaN })',
    '() => [1, "two", null]', '() => "text"', '() => null', '() => {}', '() => () => 1',
    'document.title', '({ b: 1.5, a: [null, "é\\n", 1e21] })', 'undefined', 'null', '() => 7', '10n', '-0',
    'function () { return 1; }', ' function named() { return 2; };\n', 'async function () { return 3; }',
    'function f() { return 4; } f() + 1', 'function g() {} 6', 'functional => 8', 'var functions = 9; functions',
  ]) await same('browser_eval', { expression });
  await same('browser_batch', {
    steps: [{ action: 'fill', target: '#name', value: 'Ada' }, { action: 'click', target: ref('Save') }],
    snapshot: 'diff',
  });
  await same('browser_snapshot');
  await same('browser_batch', {
    steps: [{ action: 'click', target: '#name', snapshot: 'full', interactive: true }], snapshot: 'diff',
  });
  await same('browser_snapshot', { interactive: true });
  await same('browser_batch', {
    steps: [{ action: 'click', target: '#name', snapshot: 'full' }], snapshot: 'diff', interactive: true,
  });
  await same('browser_batch', { steps: [{ action: 'click', target: '@e999' }] });
  await same('browser_batch', { steps: [{ action: 'click', target: '@e999' }, { action: 'fill', target: '#name' }] });
  await same('browser_batch', { steps: [{ action: 'open', url: 'file:///etc/passwd' }] });
  await same('browser_click', { target: ref('Next'), snapshot: 'full' });
  await same('browser_open', { url: `${url}next` });
  await same('browser_click', { target: 'button', snapshot: 'full' });
  for (const engine of ['auto', 'chromium']) {
    await same('browser_eval', { expression: 'localStorage.setItem("kept", "yes")' });
    await same('browser_open', { url, engine });
    await same('browser_eval', { expression: 'localStorage.getItem("kept")' });
    await same('browser_eval', { expression: 'localStorage.setItem("kept", "yes")' });
    await same('browser_open', { url, engine });
    await same('browser_eval', { expression: 'localStorage.getItem("kept")' });
  }
  await same('browser_eval', { expression: 'localStorage.setItem("kept", "yes")' });
  await same('browser_batch', {
    steps: [{ action: 'open', url, engine: 'auto' }, { action: 'click', target: '#name' }], snapshot: 'diff',
  });
  await same('browser_eval', { expression: 'localStorage.getItem("kept")' });
  await same('browser_open', { url: 'file:///etc/passwd' });
  await same('browser_open', {});
  await same('browser_open', { url, extra: true });
  await same('browser_close');
  await same('browser_close');
  await same('browser_batch', { steps: [{ action: 'open', url, engine: 'chromium', snapshot: 'full' }], snapshot: 'diff' });
});

test('native MCP server speaks JSON-RPC and exits with its input', { skip }, async t => {
  const server = connect(t, resolve(native), ['mcp', '--native']);
  assert.equal((await server.send('{')).error.code, -32700);
  assert.equal((await server.send('{"jsonrpc":"2.0","id":1}')).error.code, -32600);
  assert.equal((await server.request('nope')).error.code, -32601);
  server.child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.deepEqual((await server.request('ping')).result, {});
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual((await server.request('initialize', { protocolVersion: '2025-11-25' })).result.serverInfo,
    { name: 'bloodwright-native', version: manifest.version });
  const batch = await server.send('[{"jsonrpc":"2.0","id":7,"method":"ping"},{"jsonrpc":"2.0","method":"x"}]');
  assert.deepEqual(batch, [{ jsonrpc: '2.0', id: 7, result: {} }]);
  assert.equal((await server.send('x'.repeat(1_100_000))).error.message, 'JSON-RPC line exceeds 1 MiB');
  assert.deepEqual((await server.request('ping')).result, {});
  const { tools } = (await server.request('tools/list')).result;
  assert.deepEqual(tools.map(tool => tool.name),
    ['open', 'snapshot', 'click', 'fill', 'type', 'text', 'eval', 'batch', 'close'].map(name => `browser_${name}`));
  assert.equal((await server.call('browser_open', { url: 'about:blank' })).isError, undefined);
  server.child.stdin.end();
  assert.equal((await once(server.child, 'exit'))[0], 0);
});

test('native navigation gives up at the caller\'s timeout', { skip }, async t => {
  const url = await serve(t);
  const server = connect(t, resolve(native), ['mcp', '--native']);
  await server.call('browser_open', { url });
  for (const path of ['hang', 'slow']) {
    const started = Date.now();
    const result = await server.call('browser_open', { url: url + path, timeout: 500 });
    assert.match(result.content[0].text, /Timeout 500ms exceeded/);
    assert.ok(Date.now() - started < 5_000);
  }
  assert.equal((await server.call('browser_open', { url })).isError, undefined);
});

test('native MCP --warm pre-warms standby browser and cleans up on exit', { skip }, async t => {
  const url = await serve(t);
  const warm = connect(t, resolve(native), ['mcp', '--native', '--warm', '--engine', 'chromium']);
  await warm.request('initialize', { protocolVersion: '2025-11-25' });
  warm.child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  // Let the standby browser finish attaching before the first open.
  await new Promise(resolve => setTimeout(resolve, 600));
  const result = await warm.call('browser_open', { url, engine: 'chromium', timeout: 10_000 });
  assert.equal(result.isError, undefined);
  assert.equal(JSON.parse(result.content[0].text).title, 'Form');
  // Closing and exiting without a second open leaves no error.
  assert.equal((await warm.call('browser_close')).isError, undefined);
  warm.child.stdin.end();
  assert.equal((await once(warm.child, 'exit'))[0], 0);

  // Starting with --warm and closing stdin immediately (never calling browser_open) exits cleanly.
  const unused = connect(t, resolve(native), ['mcp', '--native', '--warm', '--engine', 'chromium']);
  await unused.request('initialize', { protocolVersion: '2025-11-25' });
  unused.child.stdin.end();
  assert.equal((await once(unused.child, 'exit'))[0], 0);
});

test('native MCP DOMSnapshot fast path matches mcp.js on plain HTML and falls back cleanly', { skip }, async t => {
  const fixtures = [
    '<!doctype html><title>Plain Table</title><h1>Services</h1><table><thead><tr><th>Name</th><th>Action</th></tr></thead>'
      + '<tbody><tr><th>svc-1</th><td><button id="b1" onclick="document.getElementById(\'st\').textContent=\'ok\'">Edit svc-1</button></td></tr></tbody></table>'
      + '<form><label for="f1">Owner</label><input id="f1" value="ada"><button aria-pressed="false">Pin</button></form><p id="st">idle</p>',
    '<!doctype html><title>Fallback</title><select aria-label="Env"><option>dev</option><option selected>prod</option></select>'
      + '<div id="h"></div><script>h.attachShadow({mode:"open"}).innerHTML="<p>shadow</p>"</script>',
  ];
  let idx = 0;
  const httpServer = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fixtures[idx]);
  });
  await once(httpServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => { httpServer.close(); httpServer.closeAllConnections(); });
  const url = `http://127.0.0.1:${httpServer.address().port}/`;

  const node = connect(t, process.execPath, [cli, 'mcp', '--engine', 'chromium']);
  const server = connect(t, resolve(native), ['mcp', '--native', '--warm', '--engine', 'chromium']);
  for (const client of [node, server]) await client.request('initialize', { protocolVersion: '2025-11-25' });

  for (idx = 0; idx < fixtures.length; idx++) {
    await node.call('browser_open', { url });
    await server.call('browser_open', { url });
    const full = await server.call('browser_snapshot');
    assert.deepEqual(full, await node.call('browser_snapshot'));
    assert.deepEqual(
      await server.call('browser_snapshot', { interactive: true }),
      await node.call('browser_snapshot', { interactive: true }),
    );
    if (idx === 0) {
      assert.deepEqual(await server.call('browser_snapshot'), await node.call('browser_snapshot'));
      const btnRef = `@${full.content[0].text.match(/"Edit svc-1" \[ref=(e\d+)\]/)[1]}`;
      assert.deepEqual(
        await server.call('browser_click', { target: btnRef, snapshot: 'diff' }),
        await node.call('browser_click', { target: btnRef, snapshot: 'diff' }),
      );
      assert.deepEqual(
        await server.call('browser_fill', { target: '#f1', value: 'grace', snapshot: 'diff' }),
        await node.call('browser_fill', { target: '#f1', value: 'grace', snapshot: 'diff' }),
      );
    }
  }
});
