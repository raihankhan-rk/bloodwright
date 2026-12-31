import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findNativeBinary, getNativePlatform, NATIVE_PLATFORMS, spawnNativeBinary } from 'bloodwright-core/native';

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bloodwright-native-discovery-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('labels native targets using Node platform and architecture names', () => {
  for (const target of [...NATIVE_PLATFORMS, 'darwin-x64', 'win32-x64']) {
    assert.equal(getNativePlatform(...target.split('-')), target);
  }
  assert.equal(getNativePlatform(), process.platform + '-' + process.arch);
});

test('discovers override, bundled, then host checkout binaries', async t => {
  const root = await fixture(t);
  const packageDir = join(root, 'packages', 'bloodwright');
  const binaryName = process.platform === 'win32' ? 'bloodwright.exe' : 'bloodwright';
  const bundled = join(packageDir, 'native', getNativePlatform(), binaryName);
  const checkout = join(root, 'driver', 'build', binaryName);
  const override = join(root, 'override');
  for (const file of [bundled, checkout, override]) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, '');
  }
  const options = { packageDir };
  assert.equal(findNativeBinary({ ...options, env: { BLOODWRIGHT_NATIVE_BIN: override } }), override);
  assert.equal(findNativeBinary({ ...options, env: { BLOODWRIGHT_NATIVE_BIN: root } }), bundled);
  assert.equal(findNativeBinary({ ...options, env: {}, includeBundled: false }), checkout);
  await rm(bundled);
  assert.equal(findNativeBinary({ ...options, env: { BLOODWRIGHT_NATIVE_BIN: override + '.missing' } }), checkout);
  assert.equal(findNativeBinary({ ...options, env: {}, platform: 'other', repoDriverPath: checkout }), null);
  await rm(checkout);
  assert.equal(findNativeBinary({ ...options, env: {} }), null);
});

test('mcp --native falls back to Node MCP when the package has no binary', async t => {
  const packageDir = await fixture(t);
  for (const name of await readdir(dirname(cli))) {
    if (name.endsWith('.js') || name === 'package.json') {
      await copyFile(join(dirname(cli), name), join(packageDir, name));
    }
  }
  const result = spawnSync(process.execPath, [join(packageDir, 'cli.js'), 'mcp', '--native'], {
    encoding: 'utf8', timeout: 5_000, env: { ...process.env, BLOODWRIGHT_NATIVE_BIN: packageDir },
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /native binary unavailable for .+, falling back to Node direct-CDP MCP server/);
  assert.ok(JSON.parse(result.stdout).result.tools.some(({ name }) => name === 'browser_open'));
});

test('mcp --native forwards arguments and the exit code to and from the native binary', {
  skip: process.platform === 'win32' && 'the native stub is a POSIX shell script',
}, async t => {
  const binary = join(await fixture(t), 'bloodwright');
  await writeFile(binary, '#!/bin/sh\nprintf "%s\\n" "$BLOODWRIGHT_NODE_CLI" "$@"\nexit 7\n', { mode: 0o755 });
  const args = ['mcp', '--native', '--warm', '--profile', 'path with spaces', '--engine', 'chromium'];
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8', timeout: 5_000, env: { ...process.env, BLOODWRIGHT_NATIVE_BIN: binary },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 7, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split('\n'), [cli, ...args]);
});

test('rejects a spawn error and removes the signal forwarding handlers', async t => {
  const counts = () => ['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal));
  const before = counts();
  await assert.rejects(spawnNativeBinary([], { binaryPath: join(await fixture(t), 'absent') }), { code: 'ENOENT' });
  assert.deepEqual(counts(), before);
});
