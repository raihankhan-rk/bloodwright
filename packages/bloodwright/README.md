# bloodwright-core

Browser-agnostic, low-resource Playwright drop-in for Chrome, Chromium, Edge, Brave, [Blood Browser](https://github.com/context-dot-dev/blood-browser), or any CDP-compatible browser.

**Status: stable `0.2.1`.** Bloodwright reuses Playwright: it launches local Chrome and Chromium through Playwright's pipe and attaches to other CDP browsers, so you keep Playwright's locators and assertions, subject to your browser's support. Full Playwright parity has not been established.

## Install

Requires Node.js 22.4+ and an installed CDP-compatible browser.

For the Playwright drop-in adapter:

```sh
npm install bloodwright-core playwright
```

For `bloodwright-core/direct`, the `bloodwright` CLI, or `bloodwright mcp`, run `npm install bloodwright-core`. Playwright is an optional peer: CLI and MCP use direct CDP when it is absent and accept snapshot refs (such as `@e1`) and CSS selectors. Install `playwright` for Playwright-specific selectors.

## Use

```ts
import { chromium } from 'bloodwright-core';

const browser = await chromium.launch({ engine: 'chromium' });
const page = await browser.newPage();
await page.goto('https://example.com');
await browser.close();
```

Omit `engine` to auto-detect a browser (Blood Browser first, then Chrome, Chromium, Edge, or Brave), set `executablePath` to select a binary, or pass `cdpUrl` to attach to a running browser.

### Launch options

`chromium.launch` also accepts these options; others throw.

- `channel`: run an installed `chrome`, `msedge` (and their `-beta`, `-dev`, `-canary` builds), or `chromium` (from `npx playwright install chromium`). `executablePath` takes precedence.
- `chromiumSandbox`: `false` adds `--no-sandbox`. Unlike Playwright, the sandbox is on by default.
- `ignoreDefaultArgs`: `true` or a list of flags to drop from Bloodwright's defaults. The CDP and profile flags it needs are always kept.
- `proxy`: `{ server, bypass, username, password }`. Credentials apply to contexts created with `browser.newContext` or `browser.newPage`, not the browser's default context.
- `downloadsPath`: directory for downloaded files. Playwright also keeps its temporary artifacts there.
- `autoplay`: `true` lets audio and video play without a user gesture.
- `muteAudio`: `true` silences audio output; media still plays.

`autoplay` and `muteAudio` are Bloodwright options for Chromium-family launches. See [audio and video](https://github.com/raihankhan-rk/bloodwright/blob/main/docs/MIGRATION.md#audio-and-video).

## Playwright Test

```sh
npm install bloodwright-core
npm install -D @playwright/test
```

```ts
// example.spec.ts
import { test, expect } from 'bloodwright-core/test';

test('has a title', async ({ page }) => {
  await page.goto('https://example.com');
  await expect(page).toHaveTitle('Example Domain');
});
```

Run it with `npx playwright test`. Chromium projects launch through Bloodwright; Firefox and WebKit projects use stock Playwright. `headless`, `channel`, `launchOptions`, and other `use` options work as usual. Set Bloodwright's own options, such as `engine`, `executablePath`, or `cdpUrl`, with `use: { bloodwright: { engine: 'chromium' } }`.

The package is ES modules only: on Node.js older than 22.12, set `"type": "module"` in your `package.json`.

### Lightweight runner

`bloodwright test ./tests --workers 2 --executable-path /path/to/chrome` runs a subset of Playwright specs without loading Playwright. It redirects ESM imports of `@playwright/test` and `bloodwright-core/test`, runs headlessly by default, and gives every test a fresh context. The default single worker runs in the CLI process. TypeScript specs need Node 22.7 or later.

This runner supports the `page` fixture, custom test- and worker-scoped fixtures through `test.extend()`, `testInfo`, CSS and basic DOM role/text locators, hooks, and `test.use({ viewport, baseURL, colorScheme, reducedMotion })`. It does not load Playwright configs or support Playwright projects or the full Playwright API. Keep using `playwright test` with the adapter for those features.

The supported subset includes:

- Page: `emulateMedia` (`colorScheme`, `reducedMotion`, `media`), `setViewportSize`, `addInitScript`, `waitForFunction`, `mouse`, and `keyboard.press`, `down`, `up`, `type`, and `insertText`.
- Locator: `hover`, `focus`, `evaluate`, and `boundingBox`, alongside the actions and queries declared in the package types.
- Matchers: `toBeNull`, `toBeGreaterThan`, `toBeLessThan`, `toMatchObject`, `toBeFocused`, `toHaveCSS`, and `expect.poll`, among others.

Pass `--grep <pattern>` (`-g`) to run only tests whose describe and test titles match. A plain pattern is a case-insensitive regular expression; `/pattern/flags` uses the given flags. Pass `--durations` to print every result with its duration.

The programmatic `runTests()` entry point supports one run per process. Start a new process for each run so imported setup modules execute again.

### DevTools diagnostics

`bloodwright-core/devtools` wraps standard CDP domains for console, network, cookie, performance, accessibility, and memory debugging. It accepts a Playwright Chromium page or a lightweight runner page.

```ts
import { attachDevTools } from 'bloodwright-core/devtools';

const devtools = await attachDevTools(page);
await devtools.capture(); // record from here on, across navigations
await page.goto('https://example.com');

console.log(await devtools.console()); // logs, uncaught errors, and browser issues
console.log(await devtools.network()); // headers, including Cookie and Set-Cookie
console.log(await devtools.cookies()); // includes HttpOnly cookies
console.log(await devtools.lcp()); // LCP timing breakdown and element issues
console.log(await devtools.a11y()); // accessibility tree, missing names, low contrast
console.log(await devtools.memory());
await devtools.heapSnapshot('page.heapsnapshot');
await devtools.startTrace();
await page.reload();
await devtools.stopTrace('trace.json'); // open in the DevTools Performance panel
await devtools.detach();
```

The CLI has the same tools for a named session:

```sh
bloodwright open https://example.com --capture
bloodwright console [--clear]
bloodwright network [--clear]
bloodwright cookies [--all] [--clear]
bloodwright perf
bloodwright a11y
bloodwright memory
bloodwright heap-snapshot page.heapsnapshot
bloodwright trace start
bloodwright reload
bloodwright trace stop trace.json
```

Console and network history starts with `open --capture` or the first `console` or `network` command, and keeps the latest 1,000 entries each. `network --clear` keeps requests still in flight. `cookies --clear` deletes the listed cookies: the current page's, or with `--all` every cookie in the context. Add `--json` for full records. Use a separate `--session` for a clean profile with its own cookies.

Network records, cookies, traces, and heap snapshots can contain credentials; handle the output as sensitive. The contrast check is a heuristic for text on solid backgrounds, not a full accessibility audit. These wrappers are tested on Chrome and Chromium. Blood Browser support depends on [blood-browser#833](https://github.com/context-dot-dev/blood-browser/issues/833); domains it rejects are listed in `unsupported`.

For raw CDP without Playwright:

```ts
import { connectDirect } from 'bloodwright-core/direct';

const cdp = await connectDirect(cdpUrl);
try {
  console.log(await cdp.send('Browser.getVersion'));
} finally {
  await cdp.close();
}
```

Use `launchDirect()` to start a local browser instead. It uses a private CDP pipe on POSIX and WebSocket on Windows. Pass `{ transport: 'websocket' }` to opt into WebSocket locally. Connecting to an existing browser with `cdpUrl` or `connectDirect()` still uses WebSocket.

See the [migration guide](https://github.com/raihankhan-rk/bloodwright/blob/main/docs/MIGRATION.md) and the [repository](https://github.com/raihankhan-rk/bloodwright) for more. Licensed under Apache 2.0.
