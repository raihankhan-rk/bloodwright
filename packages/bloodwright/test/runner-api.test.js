import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  expect(2n).toBeGreaterThanOrEqual(2);
  expect(1).not.toBeGreaterThanOrEqual(2);
  assert.throws(() => expect(1).toBeGreaterThanOrEqual(2), /toBeGreaterThanOrEqual/);
  assert.throws(() => expect(undefined).toBeGreaterThanOrEqual(2), /Expected a number/);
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
  await expect.poll(() => 2).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => 1).not.toBe(2);
  await assert.rejects(expect.poll(() => 1, { timeout: 50, message: 'count' }).toBe(2), /count: Expected polled 1 toBe 2/);
  await assert.rejects(expect.poll(() => { throw new Error('probe failed'); }).toBe(1), /probe failed/);
});

test('expect.poll fails a probe that resolves after the timeout or never', async () => {
  const late = () => new Promise(resolve => setTimeout(resolve, 200, 1));
  await assert.rejects(expect.poll(late, { timeout: 50 }).toBe(1), /Expected polled/);
  await assert.rejects(expect.poll(() => new Promise(() => {}), { timeout: 50 }).toBe(1), /Expected polled/);
});

test('expect(callback).toPass retries sync and async callbacks and reports the last error', async () => {
  await expect(() => {}).toPass();
  let attempts = 0;
  const intervals = [1, 2];
  await expect(async () => expect(++attempts).toBe(4)).toPass({ timeout: 500, intervals });
  assert.equal(attempts, 4);
  assert.deepEqual(intervals, [1, 2]);
  await expect(() => { throw new Error('rejected'); }).not.toPass();
  const lastError = new Error('last attempt');
  let failed = 0;
  await assert.rejects(expect(() => {
    throw ++failed === 1 ? new Error('first attempt') : lastError;
  }).toPass({ timeout: 100, intervals: [1] }), error => error === lastError);
  await assert.rejects(expect(() => new Promise(() => {})).toPass({ timeout: 25, intervals: [] }), /Timed out/);
});

test('runner locators support attachment, indexed lists, sequential keys, and file inputs', live, async t => {
  const path = await spec(t, `
    import assert from 'node:assert/strict';
    import { setTimeout as delay } from 'node:timers/promises';
    import { test, expect } from '@playwright/test';

    test('attachment and list', async ({ page }) => {
      await page.setContent('<ul><li hidden>first</li><li>second</li></ul>');
      const items = page.locator('li');
      const missing = page.locator('#missing');
      expect(await missing.all()).toEqual([]);
      await expect(missing).not.toBeAttached();
      await expect(missing).toBeAttached({ attached: false });
      await expect(items.first()).toBeAttached();
      await expect(items.first()).not.toBeAttached({ attached: false });
      await assert.rejects(expect(items).toBeAttached(), /Strict locator matched 2 elements/);
      await assert.rejects(expect(missing).toBeAttached({ timeout: 25 }), /toBeAttached/);
      const listed = await items.all();
      expect(await Promise.all(listed.map(item => item.textContent()))).toEqual(['first', 'second']);
      await page.evaluate(() => {
        setTimeout(() => document.querySelector('li').id = 'missing', 25);
      });
      await expect(missing).toBeAttached();
    });

    test('sequential keys', async ({ page }) => {
      await page.setContent('<textarea></textarea><input>');
      const field = page.locator('textarea');
      await page.evaluate(() => {
        window.keys = [];
        document.addEventListener('keydown', event => keys.push(event.key));
      });
      await field.pressSequentially('');
      expect(await page.evaluate('keys')).toEqual([]);
      await field.pressSequentially('A+\\nB\\t!', { delay: 2 });
      await expect(field).toHaveValue('A+\\nB');
      await expect(page.locator('input')).toHaveValue('!');
      expect(await page.evaluate('keys')).toEqual(['A', '+', 'Enter', 'B', 'Tab', '!']);
      await assert.rejects(page.locator('#missing').pressSequentially('a', { timeout: 25 }), /element not found/);
    });

    test('sequential keys stop when the typing timeout expires', async ({ page }) => {
      await page.setContent('<input>');
      const field = page.locator('input');
      await assert.rejects(field.pressSequentially('abc', { delay: 350, timeout: 200 }), /Timed out.*pressSequentially/);
      await delay(400);
      const typed = await field.inputValue();
      assert.ok('a'.startsWith(typed));
      await field.pressSequentially('d', { delay: 5, timeout: 0 });
      assert.equal(await field.inputValue(), typed + 'd');
    });

    test('file inputs', async ({ page }) => {
      await page.setContent('<label for="file">Upload</label><input id="file" type="file" multiple hidden>'
        + '<input id="one" type="file"><input id="text">');
      const input = page.locator('#file');
      const upload = page.locator('label');
      await page.evaluate(() => {
        window.fileEvents = [];
        for (const type of ['input', 'change']) document.addEventListener(type, event => fileEvents.push(event.type));
      });
      const read = () => input.evaluate(el => Promise.all(Array.from(el.files, async file =>
        [file.name, file.type, await file.text()])));
      await upload.setInputFiles('local.txt');
      assert.deepEqual(await read(), [['local.txt', 'text/plain', 'local file']]);
      await input.setInputFiles(['local.txt']);
      const payload = { name: 'memory.txt', mimeType: 'application/x-bloodwright', buffer: Buffer.from('file π') };
      await input.setInputFiles(payload);
      assert.deepEqual(await read(), [['memory.txt', 'application/x-bloodwright', 'file π']]);
      const empty = { ...payload, name: 'empty', buffer: Buffer.alloc(0) };
      await input.setInputFiles([payload, empty]);
      assert.deepEqual(await read(), [['memory.txt', 'application/x-bloodwright', 'file π'], ['empty', 'application/x-bloodwright', '']]);
      await input.setInputFiles([]);
      assert.deepEqual(await read(), []);
      assert.deepEqual((await page.evaluate('fileEvents')).slice(-4), ['input', 'change', 'input', 'change']);
      await assert.rejects(input.setInputFiles('no-such-file.txt'), /ENOENT/);
      await assert.rejects(page.locator('#text').setInputFiles([]), /file input/);
      await assert.rejects(page.locator('#one').setInputFiles([payload, empty]), /single file/);
      await assert.rejects(page.locator('input[type=file]').setInputFiles([]), /Strict locator matched 2 elements/);
      await assert.rejects(page.locator('#missing').setInputFiles([], { timeout: 25 }), /element not found/);
    });
  `);
  const cwd = dirname(path);
  await writeFile(join(cwd, 'local.txt'), 'local file');
  const { stdout } = await exec(process.execPath, [cli, 'test', path, '--executable-path', executablePath], { cwd, timeout: 40_000 });
  assert.match(stdout, /4 passed, 0 failed, 0 skipped/);
});

test('runner clock controls real browser time, timers, and animation frames across documents', live, async t => {
  const path = await spec(t, `
    import assert from 'node:assert/strict';
    import { setTimeout as delay } from 'node:timers/promises';
    import { test } from '@playwright/test';
    const epoch = 946684800000;

    test('install controls Date in the current and next document', async ({ page }) => {
      await page.clock.install({ time: new Date(epoch) });
      const read = () => page.evaluate(() => [Date.now(), new Date().getTime(), Date(), Date.UTC(2000, 0, 1),
        new Date(123).getTime(), new Date() instanceof Date]);
      const [now, constructed, called, utc, explicit, instance] = await read();
      assert.ok(now >= epoch && now < epoch + 60_000);
      assert.ok(constructed >= now && constructed < epoch + 60_000);
      assert.ok(Date.parse(called) >= epoch && Date.parse(called) < epoch + 60_000);
      assert.deepEqual([utc, explicit, instance], [epoch, 123, true]);
      await page.goto('data:text/html,<script>window.started = Date.now()</script>');
      const started = await page.evaluate('window.started');
      assert.ok(started >= now && started < epoch + 60_000);
    });

    test('install defaults to the current time, and invalid arguments reject', async ({ page }) => {
      const start = Date.now();
      await page.clock.install();
      assert.ok(await page.evaluate('Date.now()') >= start);
      await assert.rejects(page.clock.install({ time: new Date(NaN) }), /Invalid clock date/);
      await assert.rejects(page.clock.setSystemTime('not a date'), /Invalid clock date/);
      await assert.rejects(page.clock.fastForward('01:60'), /Invalid clock ticks/);
      await assert.rejects(page.clock.runFor('1:00'), /only understands/);
      await assert.rejects(page.clock.runFor(-1), /Invalid clock ticks/);
      await assert.rejects(page.clock.fastForward(Infinity), /Invalid clock ticks/);
    });

    test('runFor visits every due timer, while fastForward coalesces ticks', async ({ page }) => {
      await page.clock.pauseAt('2000-01-01T00:00:00Z');
      await page.evaluate(() => {
        window.events = [];
        setTimeout(arg => {
          events.push([arg, performance.now()]);
          Promise.resolve().then(() => Promise.resolve()).then(() => events.push(['microtask', performance.now()]));
        }, 5, 'timeout');
        setTimeout(() => events.push(['late', performance.now()]), 35);
        window.interval = setInterval(() => events.push(['interval', performance.now()]), 10);
        requestAnimationFrame(stamp => {
          events.push(['frame', stamp]);
          requestAnimationFrame(next => events.push(['frame', next]));
        });
        clearTimeout(setTimeout(() => events.push(['cancelled']), 2));
        clearTimeout(setInterval(() => events.push(['cancelled']), 2));
        cancelAnimationFrame(requestAnimationFrame(() => events.push(['cancelled'])));
      });
      await page.clock.runFor(20);
      assert.deepEqual(await page.evaluate('events'), [
        ['timeout', 5], ['microtask', 5], ['interval', 10], ['frame', 16], ['interval', 20],
      ]);
      await page.clock.fastForward('00:01');
      assert.deepEqual(await page.evaluate('events.slice(5)').then(events => events.sort()), [
        ['frame', 1020], ['interval', 1020], ['late', 1020],
      ]);
      await page.clock.runFor(20);
      assert.deepEqual(await page.evaluate('events.slice(8)'), [['interval', 1030], ['interval', 1040]]);
      await page.evaluate('clearInterval(interval)');
      await page.clock.runFor('01:00:00');
      assert.equal(await page.evaluate('Date.now()'), epoch + 3_601_040);
      await page.clock.runFor(0);
      assert.equal(await page.evaluate('events.length'), 10);
    });

    test('pauseAt jumps once and resume restarts the live timer queue', async ({ page }) => {
      await page.clock.install({ time: epoch });
      await page.evaluate(() => {
        window.fired = 0;
        window.pending = setInterval(() => ++fired, 60_000);
      });
      const target = new Date(epoch + 120_000);
      await page.clock.pauseAt(target);
      assert.deepEqual(await page.evaluate('[Date.now(), fired]'), [target.getTime(), 1]);
      await assert.rejects(page.clock.pauseAt(epoch), /Cannot fast-forward.*past/);
      await page.evaluate(() => {
        clearInterval(pending);
        setTimeout(() => ++fired, 15);
      });
      await delay(60);
      assert.deepEqual(await page.evaluate('[Date.now(), fired]'), [target.getTime(), 1]);
      await page.clock.resume();
      await page.waitForFunction('fired === 2', undefined, { timeout: 2_000 });
      assert.ok(await page.evaluate('Date.now()') >= target.getTime() + 15);
    });

    test('locator pointer actions do not advance the paused clock', async ({ page }) => {
      await page.clock.pauseAt(epoch);
      await page.setContent('<button onclick="this.textContent = &quot;clicked&quot;">click</button>');
      await page.evaluate(() => setTimeout(() => { window.fired = true; }, 0));
      const button = page.locator('button');
      await button.hover({ timeout: 1_000 });
      await button.click({ timeout: 1_000 });
      assert.equal(await button.textContent(), 'clicked');
      assert.deepEqual(await page.evaluate('[Date.now(), Boolean(window.fired)]'), [epoch, false]);
    });

    test('fixed and system times change Date without rearranging scheduled timers', async ({ page }) => {
      await page.clock.setFixedTime(epoch);
      await page.evaluate(() => setTimeout(() => { window.fixedResult = [Date.now(), +new Date(), performance.now()]; }, 15));
      const result = await page.waitForFunction('window.fixedResult', undefined, { timeout: 2_000 });
      assert.deepEqual(result.slice(0, 2), [epoch, epoch]);
      assert.ok(result[2] >= 15);

      await page.clock.pauseAt(epoch);
      await page.evaluate(() => {
        window.fireTime = null;
        setTimeout(() => { window.fireTime = Date.now(); }, 100);
      });
      const changed = '1999-01-01T00:00:00Z';
      const changedTime = Date.parse(changed);
      await page.clock.setSystemTime(changed);
      assert.deepEqual(await page.evaluate('[Date.now(), fireTime]'), [changedTime, null]);
      await page.clock.runFor(99);
      assert.deepEqual(await page.evaluate('[Date.now(), fireTime]'), [changedTime + 99, null]);
      await page.clock.runFor(1);
      assert.deepEqual(await page.evaluate('[Date.now(), fireTime]'), [changedTime + 100, changedTime + 100]);
      const start = Date.now();
      await page.clock.setSystemTime();
      const current = await page.evaluate('Date.now()');
      assert.ok(current >= start && current <= Date.now());
    });

    test('subframes retain native time when the top document is paused', async ({ page }) => {
      const start = Date.now();
      await page.clock.pauseAt(epoch);
      const html = '<iframe srcdoc="<script>window.started = Date.now(); setTimeout(() => parent.frameTimerFired = true, 10);</script>"></iframe>';
      await page.goto('data:text/html,' + encodeURIComponent(html));
      await page.waitForFunction('window.frameTimerFired', undefined, { timeout: 2_000 });
      const frameTime = await page.evaluate('document.querySelector("iframe").contentWindow.started');
      assert.ok(frameTime >= start && frameTime <= Date.now());
      assert.equal(await page.evaluate('Date.now()'), epoch);
    });

    test('goto and reload give inline page code the current clock state', async ({ page }) => {
      const url = 'data:text/html,' + encodeURIComponent('<script>window.start = [Date.now(), performance.now()];'
        + 'window.fired = 0; setTimeout(() => ++fired, 25);</script>');
      await page.clock.pauseAt(epoch);
      await page.clock.setSystemTime(epoch + 10_000);
      await page.clock.runFor(100);
      await page.clock.fastForward(200);
      await page.goto(url);
      assert.deepEqual(await page.evaluate('[start, fired]'), [[epoch + 10_300, 300], 0]);
      await page.clock.runFor(25);
      assert.equal(await page.evaluate('fired'), 1);
      await page.reload();
      assert.deepEqual(await page.evaluate('[start, fired]'), [[epoch + 10_325, 325], 0]);
      await page.clock.setFixedTime(epoch);
      await page.reload();
      assert.deepEqual(await page.evaluate('[start, fired]'), [[epoch, 325], 0]);
      await page.clock.resume();
      await page.reload();
      await page.waitForFunction('fired === 1', undefined, { timeout: 2_000 });
      assert.equal(await page.evaluate('Date.now()'), epoch);
    });
  `);
  const { stdout } = await run(path, '--executable-path', executablePath);
  assert.match(stdout, /8 passed, 0 failed, 0 skipped/);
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
