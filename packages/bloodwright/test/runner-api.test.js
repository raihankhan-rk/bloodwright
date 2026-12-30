import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'bloodwright-core/runner';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const executablePath = process.env.BLOODWRIGHT_TEST_CHROME;
const live = { skip: !executablePath && 'Set BLOODWRIGHT_TEST_CHROME for live Chrome tests', timeout: 60_000 };

async function spec(t, source) {
  const root = await mkdtemp(join(tmpdir(), 'bloodwright-runner-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'api.spec.mjs');
  await writeFile(path, source);
  return path;
}

const run = (path, ...args) => exec(process.execPath, [cli, 'test', path, ...args], { timeout: 40_000 });

test('runner value matchers', () => {
  expect(null).toBeNull();
  expect(undefined).not.toBeNull();
  expect(2).toBeGreaterThan(1);
  expect(1n).toBeLessThan(2n);
  assert.throws(() => expect('2').not.toBeGreaterThan(1), /Expected a number/);
  expect({ a: 1, b: { c: [{ d: 2, e: 3 }], f: 4 } }).toMatchObject({ b: { c: [{ d: 2 }] } });
  expect({ a: [1, 2] }).not.toMatchObject({ a: [1] });
  expect({ a: 1 }).not.toMatchObject({ b: undefined });
  assert.throws(() => expect({ a: 1 }).toMatchObject({ a: 2 }), /toMatchObject/);
});

test('toEqual ignores undefined properties, array holes, and object types', () => {
  class Point { constructor(x) { this.x = x; } }
  expect({ a: undefined, b: 2 }).toEqual({ b: 2 });
  expect({ list: [{ b: 2 }] }).toEqual({ list: [{ a: undefined, b: 2 }] });
  expect([, 1]).toEqual([undefined, 1]);
  expect(new Point(1)).toEqual({ x: 1 });
  expect({ a: null }).not.toEqual({});
  expect({ a: 1 }).not.toEqual({ a: '1' });
  expect({ a: 1 }).not.toEqual({ b: undefined });
  expect([1, undefined]).not.toEqual([1]);
  expect({ at: new Date(0) }).not.toEqual({ at: new Date(1) });
  const loop = {}, other = {};
  loop.self = loop;
  other.self = other;
  expect(loop).toEqual(other);
  assert.throws(() => expect({ a: 1 }).toEqual({ a: 2 }), /toEqual/);
});

test('expect.poll retries until the matcher passes and reports the last value', async () => {
  let calls = 0;
  await expect.poll(() => ++calls).toBeGreaterThan(2);
  assert.equal(calls, 3);
  await expect.poll(async () => 1).not.toBe(2);
  await assert.rejects(expect.poll(() => 1, { timeout: 50, message: 'count' }).toBe(2), /count: Expected polled 1 toBe 2/);
  await assert.rejects(expect.poll(() => { throw new Error('probe failed'); }).toBe(1), /probe failed/);
});

test('expect.poll fails a probe that resolves after the timeout or never', async () => {
  const late = () => new Promise(resolve => setTimeout(resolve, 200, 1));
  await assert.rejects(expect.poll(late, { timeout: 50 }).toBe(1), /Expected polled/);
  await assert.rejects(expect.poll(() => new Promise(() => {}), { timeout: 50 }).toBe(1), /Expected polled/);
});

test('runner viewportSize reports the configured viewport and follows resizes', live, async (t) => {
  const path = await spec(t, `
    import assert from 'node:assert/strict';
    import { test, expect } from '@playwright/test';
    test('default viewport', async ({ page }) => {
      expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });
      assert.throws(() => page.viewportSize({}), /takes no arguments/);
    });
    for (const viewport of [{ width: 640, height: 480 }, null]) {
      test.describe(viewport ? 'custom' : 'native', () => {
        test.use({ viewport });
        test('resize', async ({ page }) => {
          expect(page.viewportSize()).toEqual(viewport);
          await page.setViewportSize({ width: 400, height: 300 });
          await page.goto('data:text/html,<title>resized</title>');
          expect(page.viewportSize()).toEqual({ width: 400, height: 300 });
        });
      });
    }
  `);
  const { stdout } = await run(path, '--executable-path', executablePath);
  assert.match(stdout, /3 passed, 0 failed, 0 skipped/);
});

test('runner page, keyboard, mouse, locator, and matcher APIs drive a real browser', live, async (t) => {
  const path = await spec(t, `
    import { test, expect } from '@playwright/test';
    test.use({ colorScheme: 'dark', reducedMotion: 'reduce' });
    const media = query => matchMedia(query).matches;
    test('apis', async ({ page }) => {
      expect(await page.evaluate(media, '(prefers-color-scheme: dark)')).toBe(true);
      expect(await page.evaluate(media, '(prefers-reduced-motion: reduce)')).toBe(true);
      await page.emulateMedia({ colorScheme: 'light' });
      expect(await page.evaluate(media, '(prefers-color-scheme: light)')).toBe(true);
      expect(await page.evaluate(media, '(prefers-reduced-motion: reduce)')).toBe(true);
      await page.emulateMedia({ media: 'print', reducedMotion: null });
      expect(await page.evaluate(media, 'print')).toBe(true);
      expect(await page.evaluate(media, '(prefers-reduced-motion: reduce)')).toBe(false);

      await page.setViewportSize({ width: 400, height: 300 });
      expect(await page.evaluate('[innerWidth, innerHeight]')).toEqual([400, 300]);

      await page.addInitScript(value => { window.injected = value; }, 'yes');
      await page.goto('data:text/html,<title>init</title>');
      expect(await page.evaluate('window.injected')).toBe('yes');

      await page.setContent('<style>body{margin:0}#box{position:absolute;left:10px;top:20px;width:100px;height:50px;color:rgb(255, 0, 0)}'
        + '#box:hover{width:120px}</style><div id="box">box</div><input id="name" style="position:absolute;top:100px">'
        + '<button id="off" disabled style="position:absolute;top:150px">off</button><p id="hidden" style="display:none">x</p>');
      await page.evaluate(() => {
        window.events = [];
        for (const type of ['mousedown', 'mouseup', 'dblclick', 'contextmenu']) {
          addEventListener(type, event => window.events.push(type + ':' + event.button + ':' + event.clientX));
        }
        setTimeout(() => { window.ready = 7; }, 100);
      });
      expect(await page.waitForFunction(offset => window.ready && window.ready + offset, 1)).toBe(8);

      const box = page.locator('#box');
      expect(await box.boundingBox()).toEqual({ x: 10, y: 20, width: 100, height: 50 });
      expect(await page.locator('#hidden').boundingBox()).toBeNull();
      await expect(box).toHaveCSS('width', '100px');
      await box.hover();
      await expect(box).toHaveCSS('width', '120px');
      await expect(box).toHaveCSS('color', /255, 0, 0/);
      await expect(box).not.toHaveCSS('color', 'blue', { timeout: 50 });
      await page.locator('#off').hover({ timeout: 1000 });
      expect(await box.evaluate((element, suffix) => element.id + suffix, '!')).toBe('box!');
      expect(await box.evaluate(element => element.offsetWidth)).toBeGreaterThan(0);

      const input = page.locator('#name');
      await expect(input).not.toBeFocused();
      await input.focus();
      await expect(input).toBeFocused();
      await page.keyboard.type('Ab 1');
      await page.keyboard.insertText(' é');
      await expect(input).toHaveValue('Ab 1 é');

      await page.mouse.click(300, 200);
      await page.mouse.dblclick(301, 200);
      await page.mouse.click(302, 200, { button: 'right' });
      await page.mouse.move(303, 200, { steps: 3 });
      await page.mouse.down();
      await page.mouse.up();
      const events = await page.evaluate('window.events');
      expect(events).toContain('mousedown:0:300');
      expect(events).toContain('dblclick:0:301');
      expect(events).toContain('contextmenu:2:302');
      expect(events.at(-1)).toBe('mouseup:0:303');

      await page.evaluate(() => { document.body.style.height = '2000px'; });
      await page.mouse.wheel(0, 200);
      await expect.poll(() => page.evaluate('scrollY')).toBeGreaterThan(0);
    });
    test('hover removes its target', async ({ page }) => {
      await page.setContent('<button onmouseenter="this.remove(); window.hovered = (window.hovered || 0) + 1">Vanishing</button>');
      await page.locator('button').hover({ timeout: 2000 });
      expect(await page.evaluate('window.hovered')).toBe(1);
    });
    test('waitForFunction rejects a late predicate', async ({ page }) => {
      for (const predicate of [() => new Promise(resolve => setTimeout(resolve, 300, true)), () => new Promise(() => {})]) {
        const message = await page.waitForFunction(predicate, undefined, { timeout: 50 }).then(() => 'passed', error => error.message);
        expect(message).toContain('Timed out waiting for function');
      }
    });
    test('waitForFunction times out', async ({ page }) => {
      await page.waitForFunction(() => false, undefined, { timeout: 50 });
    });
  `);
  const failure = await run(path, '--durations', '--executable-path', executablePath).then(() => assert.fail('expected a failure'), error => error);
  assert.match(failure.stdout, /PASS .* apis \(\d+ ms\)/, failure.stderr);
  assert.match(failure.stderr, /FAIL .* waitForFunction times out \(\d+ ms\)\n.*Timed out waiting for function/);
  assert.match(failure.stdout, /3 passed, 1 failed, 0 skipped/);
});

test('runner filters tests by title and reports a duration for each', async (t) => {
  const path = await spec(t, `
    import { test } from '@playwright/test';
    test.describe('cart', () => {
      test('adds an item', () => {});
      test('removes an item', () => {});
      test.skip('adds nothing', () => {});
    });
    test.only('checkout', () => {});
  `);
  const { stdout } = await run(path, '-g', 'CART adds', '--durations');
  assert.match(stdout, /PASS .* cart › adds an item \(\d+ ms\)/);
  assert.doesNotMatch(stdout, /removes|checkout/);
  assert.match(stdout, /1 passed, 0 failed, 1 skipped/);
  assert.match((await run(path, '--grep', '/removes/', '--workers', '2')).stdout, /1 passed, 0 failed, 0 skipped/);
  assert.equal((await run(path, '--grep', 'cart')).stdout.trim(), '2 passed, 0 failed, 1 skipped');
  await assert.rejects(run(path, '--grep', 'missing'), /No tests found/);
});
