![Bloodwright](docs/assets/banner.png)

<p align="center">
  <strong>A fast, low-resource Playwright alternative built for AI agents.</strong><br>
  <code>bloodwright test</code> is a drop-in runner replacement for specs that use the <a href="packages/bloodwright/README.md#lightweight-runner">supported Playwright APIs</a>.<br>
  Use Chrome, Chromium, Edge, Brave, Blood Browser, or a remote CDP endpoint.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/bloodwright-core"><img alt="npm: bloodwright-core" src="https://img.shields.io/npm/v/bloodwright-core?label=bloodwright-core"></a>
  <a href="https://pypi.org/project/bloodwright/"><img alt="PyPI: bloodwright" src="https://img.shields.io/pypi/v/bloodwright?label=bloodwright"></a>
  <a href="https://pepy.tech/projects/bloodwright"><img alt="PyPI downloads: bloodwright" src="https://img.shields.io/pepy/dt/bloodwright"></a>
  <a href="https://www.npmjs.com/package/bloodwright-core"><img alt="npm downloads/month: bloodwright-core" src="https://img.shields.io/npm/dm/bloodwright-core"></a>
  <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/license-Apache%202.0-blue"></a>
  <img alt="Node.js 22.4+" src="https://img.shields.io/badge/Node.js-22.4%2B-3c873a">
  <img alt="Python 3.10+" src="https://img.shields.io/badge/Python-3.10%2B-3776ab">
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#python">Python</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="docs/MIGRATION.md">Migration</a> ·
  <a href="docs/BROWSER_SUPPORT.md">Browser support</a> ·
  <a href="#limitations-and-caveats">Limitations</a> ·
  <a href="#contribute">Contribute</a>
</p>

**Stable `0.6.2`.** Bloodwright ships as `bloodwright-core` on npm and `bloodwright` on PyPI. Blood Browser is optional; it uses unaudited TLS, and its workers are not a security sandbox. Use it only with trusted fixtures and no credentials. See the [security policy](SECURITY.md).

## Quickstart

### AI agents: observe, act, verify

![Agent workflow demo on stock Chrome](docs/assets/agent-workflow-demo.gif)

Give your agent this task: approve the release checklist as **Ada Lovelace**, verify the confirmation, and save a trace. The CLI keeps the same browser session open across commands. This demo needs Node.js 22.4+ and stock Chrome on your PATH as `google-chrome`, but no Playwright or web server.

Install `bloodwright-core@0.6.2` from npm in a scratch directory. No repository checkout is needed.

```sh
demo_dir=$(mktemp -d)
cd "$demo_dir"
npm install bloodwright-core@0.6.2
export BLOODWRIGHT_BROWSER_PATH=google-chrome
export BLOODWRIGHT_DAEMON_DIR="$PWD/daemon"
```

Keep `bloodwright-core` installed locally: the unscoped `bloodwright` npm package is unrelated.

```sh
npx bloodwright -s demo run-trace start ./agent-run.json
npx bloodwright -s demo open 'data:text/html,<title>Release checklist</title><h1>Release checklist</h1><label>Reviewer <input id="reviewer"></label><button onclick="const name = document.getElementById(&quot;reviewer&quot;).value.trim(); if (name) { this.nextElementSibling.textContent = &quot;Approved by &quot; + name; this.textContent = &quot;Approved&quot;; this.disabled = true; }">Approve release</button><p role="status">Pending</p>' --engine chromium
npx bloodwright -s demo snapshot --interactive
npx bloodwright -s demo snapshot
npx bloodwright -s demo fill e3 'Ada Lovelace'
npx bloodwright -s demo click e4 --json
npx bloodwright -s demo snapshot --diff
npx bloodwright -s demo text '[role=status]'
npx bloodwright -s demo run-trace stop
npx bloodwright -s demo close
```

The interactive snapshot finds the controls. The full snapshot includes **Pending** and sets the baseline for the diff; use its latest refs, `e3` for **Reviewer** and `e4` for **Approve release**. The click reports `outcome.status: "succeeded"` and `retrySafe: false`. The diff shows the disabled **Approved** button and the new status; the separate text check prints `Approved by Ada Lovelace`.

`run-trace stop` finalizes `./agent-run.json` with the observations, changes, and action outcomes. In this demo the filled name is redacted in the saved trace, even in the recorded confirmation. See [local agent run traces](docs/AGENTS.md#local-agent-run-traces) and [action outcomes](docs/AGENTS.md#action-outcomes) for details.

**MCP setup.** Add this configuration to your MCP client to expose Bloodwright's `browser_open`, `browser_snapshot`, and `browser_click` tools. `--warm` starts a standby browser ahead of the first request. Use an HTTP or HTTPS page with MCP; it does not accept the CLI demo's `data:` URL by default. See the [agent guide](docs/AGENTS.md) for the agent skill and more MCP options.

```json
{
  "mcpServers": {
    "bloodwright": {
      "command": "npx",
      "args": ["-y", "--package=bloodwright-core@0.6.2", "bloodwright", "mcp", "--warm"],
      "env": { "BLOODWRIGHT_BROWSER_PATH": "google-chrome" }
    }
  }
}
```

### Direct CDP (JS/TS)

Install with `npm install bloodwright-core` if you need it as a runtime dependency. With Chrome or Chromium on your PATH, `engine: 'chromium'` (Python: `engine="chromium"`) selects a Chromium-family browser even if Blood Browser is installed.

```ts
import { launchDirect } from 'bloodwright-core';

const cdp = await launchDirect({ engine: 'chromium' });
try {
  console.log(await cdp.send('Browser.getVersion'));
} finally {
  await cdp.close();
}
```

`bloodwright-core/direct` remains an alias. For existing Playwright code, install the optional `playwright` peer and import from `bloodwright-core/compat` ([migration guide](docs/MIGRATION.md)). Without Playwright, the CLI and MCP accept snapshot refs and CSS selectors.

### Python

For Python 3.10+, install [Bloodwright from PyPI](https://pypi.org/project/bloodwright/):

```sh
pip install bloodwright
# Or, in a uv project:
uv add bloodwright
```

```python
from bloodwright import launch_direct

with launch_direct(engine="chromium") as cdp:
    print(cdp.send("Browser.getVersion")["product"])
```

To keep using Playwright in Python, install `bloodwright[playwright]` and see the [Python package guide](python/README.md).

### Test runner (`bloodwright test`)

With Node.js 22.4+ and a CDP-compatible browser installed, run:

```sh
npm install -D bloodwright-core
npx bloodwright test ./tests
```

The [lightweight runner](packages/bloodwright/README.md#lightweight-runner) runs a subset of Playwright specs without loading Playwright, including supported `playwright.config.*` options and projects. For APIs or config options outside that subset, keep running `playwright test` with the [`bloodwright-core/test` adapter](packages/bloodwright/README.md#playwright-compatibility).

## What's new in `0.6.2`

- **Safer batch recovery:** Don't replay actions whose outcome is uncertain, distinguish failures before dispatch, and redact recovery traces ([#101](https://github.com/raihankhan-rk/bloodwright/pull/101), [#103](https://github.com/raihankhan-rk/bloodwright/pull/103)).
- **Runner performance and compatibility:** Batch WebSocket sends, verify static clicks without waiting for an animation frame, fail closed when context recycling fails, and preserve native cancellation ID coercion ([#82](https://github.com/raihankhan-rk/bloodwright/pull/82), [#102](https://github.com/raihankhan-rk/bloodwright/pull/102)).

## Also in `0.6.1`

- **Routing, storage, and config:** Intercept requests with `page.route()` and `context.route()`, save and restore cookies and local storage with `storageState`, and use supported Playwright configuration options and projects ([#96](https://github.com/raihankhan-rk/bloodwright/pull/96)).
- **Runner API parity:** Use TypeScript enums, the `toBeAttached`, `toPass`, and `toBeGreaterThanOrEqual` matchers, the `locator.pressSequentially()`, `locator.all()`, and `locator.setInputFiles()` methods, and `page.clock` to control browser time ([#97](https://github.com/raihankhan-rk/bloodwright/pull/97)).
- **Viewport size:** Read the configured viewport with `page.viewportSize()` ([#95](https://github.com/raihankhan-rk/bloodwright/pull/95)).

## Also in `0.6.0`

- **Verified action outcomes:** Agent actions report what happened and whether a retry is safe ([#86](https://github.com/raihankhan-rk/bloodwright/pull/86)).
- **Local agent run traces:** The CLI saves observations, changes, and action outcomes, with input values redacted by default ([#89](https://github.com/raihankhan-rk/bloodwright/pull/89)).
- **Stock Chrome workflow demo:** The Quickstart walks through observing, acting, verifying, and saving a trace; a release test checks the workflow ([#91](https://github.com/raihankhan-rk/bloodwright/pull/91)).
- **Brave profile cleanup:** Temporary profiles left behind by interrupted runs are cleaned up ([#90](https://github.com/raihankhan-rk/bloodwright/pull/90)).
- **Runner assertion parity:** `toEqual` ignores undefined object properties, matching Playwright. Thanks to [ahad-hossin](https://github.com/ahad-hossin) ([#81](https://github.com/raihankhan-rk/bloodwright/pull/81)).

## Also in `0.5.1`

- **Native MCP startup and snapshots:** `--warm` starts a standby browser and opens its first tab ahead of time. Snapshots use `DOMSnapshot` on supported pages and fall back to the accessibility tree otherwise.
- **Persistent profiles and click diagnostics:** Reuse browser profiles across sessions. Blocked clicks identify the obstructing element, and force-click can skip obstruction and disabled checks.
- **Native MCP frames and diagnostics:** Snapshots include nested cross-site iframes and support actions on their refs. Console and network capture each retain the newest 1,000 entries.

## Also in `0.5.0`

- **Direct CDP for the CLI and MCP:** Both now drive the browser over direct CDP by default. Other Playwright selectors (`>>`, `role=`, `:has-text()`, XPath) and Playwright's actionability waits need the optional `playwright` package and `BLOODWRIGHT_DRIVER=playwright`.
- **Warm and shared browsers:** `bloodwright mcp --warm` keeps a standby browser, and `bloodwright test --share-browser` runs all workers against one browser.
- **Snapshots and tool schema:** Full-page snapshots of supported plain HTML are built from `DOMSnapshot`, with Chrome's accessibility tree used for everything else, and the MCP tool schema is smaller.
- **Optional native binaries:** npm and PyPI ship the Blood [driver](driver/README.md) on supported platforms. It provides a thin CLI and an opt-in `mcp --native` server with fewer tools. The regular Node and Python direct-CDP clients need no Blood toolchain.

## Also in `0.3.0`

- **Direct CDP by default:** The `bloodwright-core` import no longer requires Playwright. Use `bloodwright-core/compat` for the previous adapter exports; existing `bloodwright-core/direct` imports still work.
- **Windows launches:** Retry when Chromium temporarily locks `DevToolsActivePort` ([#59](https://github.com/raihankhan-rk/bloodwright/issues/59)).

## Also in `0.2.1`

- **Runner APIs:** Adds `page.emulateMedia`, `setViewportSize`, `addInitScript`, `waitForFunction`, and `mouse`; `keyboard.type` and `insertText`; locator `hover`, `focus`, `evaluate`, and `boundingBox`; more `expect` matchers and `expect.poll`; `test.use({ colorScheme, reducedMotion })`; and the `--grep` and `--durations` options. See the [lightweight runner](packages/bloodwright/README.md#lightweight-runner).
- **DevTools diagnostics:** `bloodwright-core/devtools` and new CLI commands cover console, network, cookies, performance, accessibility, memory, heap snapshots, and traces over CDP on Chrome and Chromium. Blood Browser support depends on [blood-browser#833](https://github.com/context-dot-dev/blood-browser/issues/833). See [DevTools diagnostics](packages/bloodwright/README.md#devtools-diagnostics).
- **Runner fixtures:** `bloodwright test` supports `test.extend()` with test- and worker-scoped fixtures and passes `testInfo` to tests, hooks, and fixtures.
- **Faster runner startup and scheduling:** The browser starts only when a test, hook, or fixture asks for `page`. With several workers and spec files, whole files are assigned to workers.
- **Runner and launcher reliability:** Clicks wait for the target to stop moving, locator timeouts say why they failed, results print before browser teardown errors, and `SIGINT`/`SIGTERM` shut down browsers and workers.
- **Browser shutdown on Linux:** Closing Google Chrome no longer stalls until it is force-killed, which could leave it running after an interrupted multi-worker test run.
- **Key presses in direct CDP:** `DirectPage.press` now sets `KeyboardEvent.code`.

## Also in `0.2.0`

- **Lightweight test runner:** `bloodwright test ./tests --workers 2` runs a subset of Playwright specs over direct CDP without loading Playwright. It supports the `page` fixture, CSS and basic role/text locators, hooks, and `test.use({ viewport, baseURL })`; use `playwright test` with the adapter for configs, projects, and the full API. See the [lightweight runner](packages/bloodwright/README.md#lightweight-runner).
- **CDP pipe for direct launches:** On Linux and macOS, `launchDirect()` talks to a local browser over a private CDP pipe (fd 3/4) instead of a WebSocket. Pass `{ transport: 'websocket' }` to opt out; Windows, `cdpUrl`, and `connectDirect()` still use WebSocket.
- **Key presses in direct CDP:** `DirectPage.press` sends correct virtual-key codes for punctuation and non-ASCII characters, and `pressSequentially` types tabs as `Tab`.
- **Windows daemon:** Claiming and cleaning up the daemon directory retries on `EBUSY`.

## Also in `0.1.0`

`0.1.0` is the first stable release on npm and PyPI. It hardens what the `0.1.0` alphas shipped:

- **Browser lifecycle:** On Linux and macOS, closing a browser that Bloodwright started itself (direct CDP, Blood Browser, or a startup page) stops its whole process group. On both, the CLI daemon removes Chromium profiles left by a daemon that crashed or was killed. A CLI command that times out no longer ends its session.
- **MCP server:** Tool arguments are validated, navigation is limited to HTTP(S) and `about:blank` by default, screenshots stay inside an output directory, and request size, batch size, and concurrency are capped. See [MCP server](docs/AGENTS.md#mcp-server).
- **Browser environment:** The JS and Python launchers strip inherited environment variables with secret-like names, such as API keys and tokens, before starting a browser.
- **Windows daemon:** The daemon restricts its runtime directory and token file to your account. See the [security policy](SECURITY.md#local-daemon-and-cdp).
- **Docs:** [WebDriver BiDi browsers](docs/MIGRATION.md#webdriver-bidi-browsers) through the stock `firefox` export, [bot detection and user agents](docs/MIGRATION.md#bot-detection-and-user-agents), and private and committed memory in the [benchmark harness](#linux-memory-metric-matters).

### Also in alpha.4

- **Playwright is optional in JS/TS:** Direct CDP, the CLI, and MCP run without Playwright. Install `playwright` for the compatibility adapter or `@playwright/test` for the runner adapter.
- **Shorter ARIA snapshots:** CLI and MCP snapshots omit text that repeats its parent's accessible name.
- **Local Chromium uses Playwright's pipe:** The JS and Python Playwright adapters launch local Chromium-family browsers through Playwright's pipe for most managed launches, while Blood Browser and remote CDP connections still use WebSockets. See the [migration guide](docs/MIGRATION.md).

### Also in alpha.3

- **Lower memory on Chrome and Chromium:** Managed launches disable the back/forward cache and the preloaded omnibox popup in low-memory mode. On Linux they also run the network service in the browser process. See the [benchmarks](#benchmarks) and [launch options](docs/MIGRATION.md#swap-the-import).
- **Opt-in audio and video:** On managed Chrome/Chromium launches, set `autoplay: true` (Python: `autoplay=True`) to allow media to play without a user gesture. Set `muteAudio: true` (Python: `mute_audio=True`) to silence output without stopping playback. Both are off by default. See [audio and video](docs/MIGRATION.md#audio-and-video) for examples.

### Also in alpha.2

- **Playwright Test:** Swap your import to [`bloodwright-core/test`](packages/bloodwright/README.md#playwright-test) to keep the `@playwright/test` runner and use Bloodwright's Chromium fixture. Firefox and WebKit stay on stock Playwright.
- **JS/TS launch options:** Managed launches now support [`slowMo`, `channel`, `chromiumSandbox`, `ignoreDefaultArgs`, `proxy`, and `downloadsPath`](packages/bloodwright/README.md#launch-options).
- **Stateful CLI and MCP:** A local daemon keeps named sessions across CLI invocations. Use `bloodwright snapshot --diff` or set `diff: true` on the stdio MCP server's snapshot tool to return only ARIA changes since the previous snapshot of that tab. See the [agent setup guide](docs/AGENTS.md) and [CLI/MCP benchmark](benchmarks/README.md#stateful-cli-and-mcp-comparison).
- **Context parity ([#17](https://github.com/raihankhan-rk/bloodwright/issues/17)):** Managed launches without a startup page hide the implicit CDP context from `browser.contexts()` in JS/TS and `browser.contexts` in Python, matching stock Playwright. Attaching to an existing browser still exposes its contexts.

## How it works

![Playwright JS/TS, Python sync/async, or direct CDP → Bloodwright launcher or attach → the CDP browser you choose](docs/assets/architecture.png)

**Pair it with Blood Browser.** [Blood Browser](https://github.com/context-dot-dev/blood-browser) is the optional lightweight browser engine; Bloodwright is the browser-agnostic launcher and adapter. In the synthetic [benchmarks](benchmarks/README.md) it used the least memory, but it does not run every app yet: Blood Browser `0.1.12` refuses a page's 1,025th ES module, which breaks large unbundled apps such as Vite dev servers (see [limitations](#where-bloodwright-loses)). You can point the same automation code at Chrome, Chromium, or another CDP browser without switching APIs. Compatibility still depends on what the browser implements in CDP and on the web platform.

**Direct CDP without a driver.** Use `launchDirect` and `connectDirect` from `bloodwright-core` in JS/TS or `launch_direct` and `connect_direct` from `bloodwright` in Python. For Playwright APIs such as locators and assertions, use the optional [compatibility adapter](docs/MIGRATION.md#swap-the-import).

- **Auto-detect:** Omit `engine` to prefer Blood Browser when installed, then fall back to Chrome, Chromium, Edge, or Brave. Set `engine: 'chromium'` when you compare against stock Playwright so both runs use a Chromium-family browser.
- **Launch a specific binary:** Set `executablePath` / `executable_path`. Local Chromium-family launches use low-memory flags by default.
- **Attach to a running browser:** Pass `cdpUrl` / `cdp_url` to connect without launching anything.
- **WebDriver BiDi browsers:** The `firefox` export from `bloodwright-core/compat` is stock Playwright, so it can launch browsers that speak [WebDriver BiDi](https://w3c.github.io/webdriver-bidi/), such as [Hemoglobin](https://github.com/G-man3207/Hemoglobin), with `channel: 'moz-firefox'` and `executablePath`. See [BiDi browsers](docs/MIGRATION.md#webdriver-bidi-browsers).

The [migration guide](docs/MIGRATION.md) also covers Python async, stock Java and .NET clients, and raw CDP without the Playwright driver.

## Benchmarks

**`bloodwright test` (`0.6.2`) was 5.73× faster and used 36% less memory than stock Playwright `1.66.1` on an 80-spec suite with 4 workers** (2.96 s and 923 MiB PSS vs. 16.95 s and 1,438 MiB PSS on Chrome 156; with `--share-browser`, it ran in 4.67 s and 651 MiB PSS — 3.63× faster and 55% less memory). On the same stock Chrome 156 binary, the JS/TS direct CDP path (`bloodwright-core/direct`) was faster and used **39–40% less PSS** than stock Playwright in all three Linux library workloads, and the Playwright-compatible adapter (`bloodwright-core`) was faster and used **18–20% less PSS**.

### Agent-task cost on stock Chrome

#### Scripted ref driver

Five local browser tasks, five rounds, one stock Chrome for Testing 156 binary
(`0.6.2`). A deterministic driver acted on snapshot refs; no model was used.
The cost score combines page tokens, time, and peak memory, and includes all
attempts in the numerator. Every attempt in this run passed.

| Tool | Successes | Median time | Median peak PSS | Median page tokens | Modeled USD / 1,000 successes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bloodwright MCP | 25/25 | 377 ms | 203.6 MiB | 909 | $2.113 |
| Bloodwright CLI | 25/25 | 971 ms | 222.4 MiB | 899 | $2.085 |
| Playwright MCP | 25/25 | 3,251 ms | 349.0 MiB | 3,104 | $6.608 |

Bloodwright CLI was slower and used more memory than Bloodwright MCP, but
returned fewer tokens and scored slightly lower in modeled cost. See the
[method, reproduction commands, and raw data](benchmarks/README.md#agent-task-cost-on-stock-chrome).

#### Model-driven (`gemini-3.5-flash-lite`)

Gemini chose the actions on the same five fixtures and stock Chrome binary
(`0.6.2`). All 45 attempts passed server-side verification. The table shows
medians except for success rate and modeled cost; page tokens are a
tool-output measure, not Gemini's billed token counts.

| Tool | Successes | Time (ms) | Peak PSS (MiB) | Page tokens | Gemini input | Gemini output | Gemini total | Turns | Modeled USD / 1,000 successes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bloodwright MCP | 15/15 (100%) | 5,258.0 | 204.6 | 646 | 8,938 | 152 | 9,138 | 11 | $3.222686 |
| Bloodwright CLI | 15/15 (100%) | 5,430.6 | 221.7 | 758 | 10,717 | 144 | 10,926 | 10 | $3.297398 |
| Playwright MCP | 15/15 (100%) | 6,530.2 | 345.2 | 1,829 | 10,489 | 136 | 10,611 | 8 | $4.384170 |

Both Bloodwright arms needed more turns overall (11 and 10 vs. 8) and more
median Gemini output tokens than Playwright MCP, and lost on Gemini tokens and
modeled cost for Dashboard CRUD. Bloodwright CLI was slower, used more memory,
and had higher median Gemini input/total tokens than Bloodwright MCP. See the
[full results, tradeoffs, and reproduction commands](benchmarks/README.md#model-driven-gemini-35-flash-lite).

### Test runner: `bloodwright test` (`0.6.2`)

![bloodwright test 0.6.2: 80 specs with 4 workers in 2.96 s and 923 MiB PSS (4.67 s / 651 MiB with --share-browser), vs. 11.78 s / 1,266 MiB for the Bloodwright adapter and 16.95 s / 1,438 MiB for Playwright 1.66.1](docs/assets/benchmarks.png)

Each runner ran the same Playwright specs against the same Chrome for Testing `156.0.8078.47` binary, headless with the sandbox on, with Node `22.12.0` on a 4-CPU Linux x64 VM (Ubuntu 22.04.5 LTS). Bloodwright ran from the `0.6.2` source checkout (`benchmarks/runner-bench.mjs`). Each cell shows the median of five alternating runs: wall time / total process-tree PSS (browser plus Node). All trials passed. The Bloodwright adapter runs the specs through `@playwright/test` with `bloodwright-core/test`. Full numbers and raw JSON are in the [benchmark docs](benchmarks/README.md#bloodwright-062-test-runner-comparison).

| Workload | `bloodwright test` | `bloodwright test --share-browser` | Bloodwright adapter | Stock Playwright `1.66.1` |
| --- | ---: | ---: | ---: | ---: |
| 6 specs, 1 worker | **756 ms / 268 MiB** | — | 3,132 ms / 457 MiB | 3,350 ms / 519 MiB |
| 6 specs, 2 workers | **842 ms** / 453 MiB | 853 ms / **355 MiB** | 2,266 ms / 711 MiB | 2,774 ms / 822 MiB |
| 80 specs, 4 workers | **2.96 s** / 923 MiB | 4.67 s / **651 MiB** | 11.78 s / 1,266 MiB | 16.95 s / 1,438 MiB |

`bloodwright test` supports a subset of Playwright Test (see the [lightweight runner](packages/bloodwright/README.md#lightweight-runner)); suites that need configs or projects still run through the adapter.

### Linux: Chrome 156 (`0.6.2`)

Five alternating runs via `benchmarks/run.mjs` on Bloodwright `0.6.2`, stock Playwright `1.66.1`, Chrome for Testing `156.0.8078.47`, and Node `22.12.0` on a 4-CPU, 16 GiB Linux x64 VM (sandbox disabled, matching stock Playwright's headless default). Each cell shows median elapsed time in ms / browser-plus-Node peak memory in MiB PSS. PSS apportions shared memory across processes. Blood Browser was not installed on this host and was skipped.

| Browser | Workload | Stock Playwright `1.66.1` | `bloodwright-core` adapter | `bloodwright-core/direct` |
| --- | --- | ---: | ---: | ---: |
| Chrome for Testing `156.0.8078.47` | Blank tab | 402.8 / 313.0 | 374.5 / 256.1 | **138.8 / 190.6** |
| Chrome for Testing `156.0.8078.47` | SPA navigation | 68.5 / 348.0 | 45.6 / 279.5 | **31.1 / 207.2** |
| Chrome for Testing `156.0.8078.47` | Computer-use loop | 262.5 / 355.7 | 206.7 / 286.3 | **176.2 / 213.1** |

An earlier nine-run [PR #20](https://github.com/raihankhan-rk/bloodwright/pull/20) comparison (`0.1.0-alpha.3`) on Playwright Chromium `161.0.8219.4` showed the same memory ordering (direct: 301.8–325.9 MiB PSS vs. stock Playwright: 408.6–435.5 MiB PSS), though the adapter was slower than stock Playwright on SPA navigation and computer-use loop on that build.

### Linux: memory metric matters

Multi-process Chrome looks much bigger in summed RSS than in PSS, because RSS counts each shared page once per process. The computer-use loop below shows every metric the [harness](benchmarks/README.md) reports, as five-run peak medians in MiB for browser plus Node. It ran from the `0.1.0-alpha.4` source checkout with Playwright `1.66.1`, Chrome for Testing `156.0.8078.47` and Blood Browser `0.1.12` on a 4-CPU, 16 GiB Linux VM.

| Configuration | PSS | RSS | Private | Committed |
| --- | ---: | ---: | ---: | ---: |
| Stock Playwright + Chrome | 347.8 | 1,064.2 | 205.0 | 3,160.0 |
| `bloodwright-core` adapter + Chrome | 284.7 | 809.9 | 160.1 | 2,344.2 |
| `bloodwright-core/direct` + Chrome | 224.2 | 746.0 | 97.5 | 2,266.2 |
| `bloodwright-core` adapter + Blood Browser | 136.9 | 183.6 | 104.1 | 293.6 |
| `bloodwright-core/direct` + Blood Browser | 66.5 | 99.8 | 40.5 | 167.2 |

Against stock Playwright + Chrome, the adapter with Blood Browser used 2.5x less PSS but 5.8x less RSS. Committed is Linux's private writable address space, an analog of Windows commit charge rather than the same counter; Blood Browser's Windows build may allocate differently, so check commit on Windows separately.

### macOS: headless stock browser

A separate headless stock Chrome/Chromium comparison reported wins in **5 of 5 runs** for `bloodwright-core/direct` versus stock Playwright: **1.41 s vs. 1.82 s** and **783 vs. 1,040 MiB RSS** (direct vs. stock). PR #20 does not specify the macOS browser build or package versions. RSS counts shared memory differently from Linux PSS, so don't compare the memory totals across these benchmarks.

These are end-to-end comparisons, not driver-only measurements: Playwright's default launch flags differ from Bloodwright's low-memory defaults. Results depend on the browser build, workload, and host. Benchmarks that pair Bloodwright with Blood Browser change both the browser and the automation setup; they don't predict gains on stock Chrome. See the [benchmark harness](benchmarks/README.md) for workloads and measurement details.

<a id="where-bloodwright-loses"></a>

## Limitations and caveats

The default adapter still uses Playwright's driver. It launches local Chrome and Chromium through Playwright's own pipe transport with Bloodwright's flags, and attaches over CDP for Blood Browser, `cdpUrl`, and startup pages. It is not the direct CDP path, and a memory win does not guarantee a speedup. Stick with stock Playwright if you need its native protocol or don't need Bloodwright's browser selection and launch controls.

- **Launch options:** Managed `chromium.launch` rejects Playwright options it does not handle, such as `firefoxUserPrefs` or `tracesDir`. The Python package does not support `downloads_path` or `proxy`.
- **Blood Browser compatibility:** Blood Browser `0.1.12` loads at most 1,024 ES modules per page and stops at an import depth of 192. Apps served unbundled, such as a Vite dev server, can exceed that: lazy routes then fail with `Failed to fetch dynamically imported module` and the tests time out. Run such suites on Chrome or Chromium, or against a production build. Its web-platform and CDP coverage is still incomplete; check your suite before you compare timings.
- **Real test suites:** The adapter keeps Playwright's driver and test runner, so on stock Chromium expect a suite to take about as long as stock Playwright; only the [`bloodwright test` runner](#test-runner-bloodwright-test-020) skips Playwright. On a 4-CPU Linux VM with 2 workers and the same Chromium headless shell `160.0.8195.19`, 32 motion and UI specs from an open-source Vite app took a median of 130.5 s with stock Playwright `1.66.0` and 119.8 s with the adapter over two alternating runs, all passing. Measure your own suite with the [suite benchmark](benchmarks/README.md#real-playwright-test-suites).
- **Low-memory tradeoffs:** The defaults change browser behavior, including disabling the back/forward cache. Use `lowMemory: false` / `low_memory=False` if your tests depend on behavior changed by those flags.
- **Media and codecs:** `autoplay` and `muteAudio` / `mute_audio` apply only when Bloodwright launches a Chromium-family browser, not when it attaches to an existing CDP endpoint. Codec availability depends on the browser build. Blood Browser ignores these options; its media playback and codec support depend on the upstream browser.
- **Agent CLI and MCP server:** The CLI daemon and the stdio MCP server run in their own process. On a short scripted task, that adds startup time and memory compared with calling stock Playwright in-process. The [CLI/MCP benchmark](benchmarks/README.md#stateful-cli-and-mcp-comparison) compares them with other agent tools, such as `@playwright/mcp`. Diff snapshots shrink output only between snapshots of the same page. After a navigation, the next snapshot is a full snapshot with new refs.
- **Bot detection:** Bloodwright does not hide automation. On Chromium it sends the same `HeadlessChrome` user agent and `navigator.webdriver` value as stock Playwright. Blood Browser's user agent ends in `blood-browser/0.1`, so sites can identify it. See [bot detection and user agents](docs/MIGRATION.md#bot-detection-and-user-agents).
- **Persistent contexts and other engines:** `launchPersistentContext` (`launch_persistent_context` in Python), Firefox, WebKit, and WebDriver BiDi browsers still use stock Playwright. Bloodwright's launcher, direct client, CLI, and MCP server speak CDP only.
- **Platforms:** CI runs the JS/TS and Python test suites, the parity eval, and a benchmark smoke test on Linux with Chrome, and the CLI daemon tests on Windows. macOS has no CI job. In Python, a managed browser exits with its launching process only where `bash` is available (Linux and macOS).
- **Protocol fidelity:** CDP attachment (Blood Browser, `cdpUrl`) is slower on busy pages and has lower fidelity than Playwright's native protocol. Bloodwright does not ship a Playwright-protocol server, and a CDP URL is not a Playwright Test `connect` endpoint.
- **Direct CDP:** You get protocol commands, not Playwright locators, auto-waiting, or assertions.

See [tested browser support](docs/BROWSER_SUPPORT.md), the [compatibility limits](docs/MIGRATION.md#compatibility-limits), and the [parity roadmap](docs/ARCHITECTURE.md).

## Contribute

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md). Bloodwright is licensed under [Apache 2.0](LICENSE).

## Agent Skill and MCP server

Add the Agent Skill with `npx skills add raihankhan-rk/bloodwright --skill bloodwright`. See [using Bloodwright with agents](docs/AGENTS.md) for MCP server setup.
