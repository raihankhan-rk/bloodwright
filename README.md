# ![Bloodwright](docs/assets/banner.png)

A fast, low-resource Playwright alternative built for AI agents.

## Quickstart

`bloodwright-core` pairs with [Blood Browser](https://github.com/context-dot-dev/blood-browser) by default through the optional npm dependency `@context-dot-dev/blood-browser`. If Blood Browser is unavailable, it looks for an installed Chrome or Chromium. Use `--engine chromium` to skip Blood Browser or set `BLOODWRIGHT_BROWSER_PATH` to select a specific executable.

### Node.js and TypeScript

With Node.js 22.4 or later, install the package in your project:

```sh
npm install bloodwright-core
```

Save as `browser.mjs` and run `node browser.mjs`:

```js
import { launchDirect } from 'bloodwright-core';

const cdp = await launchDirect();
try {
  const { product } = await cdp.send('Browser.getVersion');
  console.log(product);
} finally {
  await cdp.close();
}
```

The package root uses Chrome DevTools Protocol (CDP) directly and does not require Playwright. The optional Playwright API adapter lives at `bloodwright-core/compat`.

### CLI

From the same project, open a page, read its accessibility snapshot, and close the session:

```sh
npx bloodwright -s demo open 'data:text/html,<h1>Hello from Bloodwright</h1>' --engine chromium
npx bloodwright -s demo snapshot
npx bloodwright -s demo close
```

The session stays open between commands. The [CLI walkthrough](docs/AGENTS.md#cli-walkthrough-observe-act-verify) shows how to use snapshot refs to fill in a reviewer’s name, approve a release, and verify the result.

![Bloodwright fills the Reviewer field with Ada Lovelace, clicks Approve release, and reads “Approved by Ada Lovelace” from Chrome.](docs/assets/demo.gif)

### MCP

Add the stdio server to your MCP client:

```json
{
  "mcpServers": {
    "bloodwright": {
      "command": "npx",
      "args": ["-y", "--package=bloodwright-core", "bloodwright", "mcp", "--engine", "chromium"]
    }
  }
}
```

Call `browser_open` with `{"url":"https://example.com"}`, then `browser_snapshot` and `browser_close`. Keep `--package=bloodwright-core`: the npm package named `bloodwright` is unrelated.

### Python

With Python 3.10 or later:

```sh
python -m pip install bloodwright
```

```python
from bloodwright import launch_direct

with launch_direct(engine="chromium") as cdp:
    print(cdp.send("Browser.getVersion")["product"])
```

## Capabilities and docs

- **Browser automation:** Launch a local browser or attach to a live CDP endpoint. See the [Node.js API](packages/bloodwright/README.md#use-direct-cdp), [Python SDK](python/README.md), and [tested browser support](docs/BROWSER_SUPPORT.md).
- **Agent workflows:** Use accessibility snapshots and diffs, act on element refs, batch actions, and record local run traces. See the [agent guide](docs/AGENTS.md) and [action and snapshot options](packages/bloodwright/README.md#act-and-observe-in-one-request).
- **Playwright projects:** Try `npx bloodwright test ./tests` with [supported specs](packages/bloodwright/README.md#lightweight-runner). To keep the full Playwright Test runner, use [`bloodwright-core/test`](packages/bloodwright/README.md#playwright-test) with `@playwright/test`. For existing JS or Python scripts, see the [migration guide](docs/MIGRATION.md).
- **Native MCP:** The optional [native Blood driver](driver/README.md) ships for Linux x64/arm64 (glibc 2.36+) and macOS arm64 (macOS 15+). If the native binary is unavailable, including on Windows and macOS x64, `bloodwright mcp --native` falls back to Node direct CDP. The driver is separate from Blood Browser; you need neither to use Chrome or Chromium.

## Benchmarks

These are recorded Bloodwright `0.6.2` results on Ubuntu 22.04.5 x64 with stock, headless Chrome for Testing `156.0.8078.47`. The MCP workloads used Node direct CDP, not the native driver. Memory is median peak proportional set size (PSS) of the tool and browser process tree; PSS apportions shared pages across processes.

| Workload | Bloodwright | Playwright |
| --- | ---: | ---: |
| [Synthetic test runner (80 identical-page specs, 4 workers)](benchmarks/README.md#bloodwright-062-test-runner-comparison) | 2.96 s / 923 MiB | 16.95 s / 1,438 MiB |
| [Scripted MCP tasks, 25/25 successful attempts each](benchmarks/README.md#measured-results) | 377 ms / 203.6 MiB | 3,251 ms / 349.0 MiB |

[**Real open-source suites (2 workers, parity-verified)**](benchmarks/README.md#real-open-source-suites-parity-verified): Bloodwright `0.7.1` standalone was **1.11×–2.28× faster** than Playwright `1.66.1` on Chrome for Testing `156.0.8078.47`. Median wall times were 2.31 s vs 5.26 s for TodoMVC (24 tests), 3.36 s vs 4.47 s for Mermaid JSON-fold (6 tests), and 4.33 s vs 4.81 s for Astro Alpine (3 tests). Speedups shrink when app or server startup dominates. Suites that hit unsupported Playwright APIs are not comparable.

The runner was compared with Playwright `1.66.1`, and the scripted tasks with Playwright MCP `0.0.88`. These measurements describe specific workloads, not expected results on other platforms or browsers. See [benchmark methods, raw results, and reproduction commands](benchmarks/README.md), including the [model-driven MCP comparison](benchmarks/README.md#aggregate-results).

## Project links

[Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache 2.0 license](LICENSE)
