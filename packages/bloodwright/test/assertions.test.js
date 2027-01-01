import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const specs = join(root, 'test/fixtures/assertions');

function run(args, record) {
  return new Promise(resolve => execFile(process.execPath, args,
    { cwd: root, env: { ...process.env, ASSERTION_RECORD: record, FORCE_COLOR: '0' } },
    (_error, stdout, stderr) => resolve(stdout + stderr)));
}

const counts = output => ['passed', 'failed'].map(word => Number(output.match(new RegExp('(\\d+) ' + word))?.[1] ?? 0));

for (const [spec, expected] of [['values', [10, 0]], ['soft', [2, 4]]]) {
  test(`${spec} assertions give the same outcomes and messages as Playwright`, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'bloodwright-assertions-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = join(specs, spec + '.spec.mjs');
    const config = join(directory, 'playwright.config.mjs');
    await writeFile(config, `export default ${JSON.stringify({ testDir: specs, workers: 1, reporter: 'line', outputDir: join(directory, 'results') })}`);
    const [ours, theirs] = await Promise.all([
      run(['cli.js', 'test', file, '--workers', '1'], join(directory, 'ours')),
      run(['node_modules/@playwright/test/cli.js', 'test', '-c', config, spec + '.spec.mjs'], join(directory, 'theirs')),
    ]);
    assert.deepEqual(counts(theirs), expected, theirs);
    assert.deepEqual(counts(ours), expected, ours);
    const records = await Promise.all(['ours', 'theirs'].map(name => readFile(join(directory, name), 'utf8')));
    assert.deepEqual(records[0].split('\n'), records[1].split('\n'));
  });
}
