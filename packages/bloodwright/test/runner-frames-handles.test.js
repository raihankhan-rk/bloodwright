import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { passesOnBothTools } from './fixtures/both-tools.js';

const fixtures = new URL('fixtures/frames/', import.meta.url);
const chrome = process.env.BLOODWRIGHT_TEST_CHROME;
const live = { skip: !chrome && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests', timeout: 120_000 };

for (const spec of (await readdir(fixtures)).filter(name => name.endsWith('.spec.mjs'))) {
  test(`${spec} passes on Playwright and Bloodwright`, live, async t => {
    await passesOnBothTools(t, await readFile(new URL(spec, fixtures), 'utf8'), chrome);
  });
}
