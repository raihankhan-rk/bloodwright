![Bloodwright](docs/assets/banner.png)

<p align="center"><strong>A fast, low-resource Playwright alternative built for AI agents.</strong></p>

## Three wins on stock Chrome

Bloodwright `0.6.2` on Linux x64 with Google Chrome for Testing `156.0.8078.47` in every comparison. Memory is median peak proportional set size (PSS), which apportions shared pages across the process tree.

- **Faster test suites:** On 80 specs with 4 workers, `bloodwright test` took **2.96 s and 923 MiB PSS** vs. **16.95 s and 1,438 MiB PSS** for stock Playwright `1.66.1`. [Runner benchmark](benchmarks/README.md#bloodwright-062-test-runner-comparison)
- **Faster scripted agent tasks:** Bloodwright's direct-CDP MCP server took **377 ms and 203.6 MiB PSS** vs. **3,251 ms and 349.0 MiB PSS** for Playwright MCP `0.0.88` (medians; both passed 25/25 attempts). [Scripted benchmark](benchmarks/README.md#measured-results)
- **Lower modeled agent cost:** With Gemini `gemini-3.5-flash-lite`, Bloodwright MCP scored **$3.22 vs. $4.38 per 1,000 successes** for Playwright MCP `0.0.88` (both passed 15/15 attempts). The score uses model tokens and peak-PSS memory-time, not actual billing; Bloodwright needed more turns. [Model-driven benchmark](benchmarks/README.md#aggregate-results)

These are end-to-end results for the measured workloads, not guarantees for your suite. See [benchmarks and reproduction commands](benchmarks/README.md).

### Native Blood binary benchmarks

The optional [native Blood driver](driver/README.md) (`bloodwright-driver`) compared with Node direct CDP. Values are medians except sizes; memory is driver-only, not the browser process-tree peak PSS above.

| Metric (native vs. Node) | Linux x64 · Chrome for Testing `156.0.8078.47` (25 runs) | macOS 26.6.2 arm64 · Chrome `154.0.8037.93` (5 runs) |
| --- | --- | --- |
| Binary vs. Node runtime size | **1.22 MB** vs. ~119.8 MB | **1.15 MB** vs. 68.29 MB |
| MCP init | **1.12 ms** vs. 49.33 ms (44× faster) | **2.25 ms** vs. 41.55 ms (18.5× faster) |
| End-to-end | **261.35 ms** vs. 301.07 ms (cold, 13.2% faster) | 705.98 ms vs. **687.17 ms** (~2.7% slower on the local fixture) |
| Driver memory | PSS: **1,410 KiB** (~1.4 MiB) vs. 54,578 KiB (~53.3 MiB), 97.4% lower | RSS: **2.64 MiB** vs. 51.78 MiB, 94.9% lower; footprint: **1.31 MiB** vs. 18.91 MiB |

On Windows and Linux with glibc < 2.36, `mcp --native` automatically falls back to Node direct CDP.

## Quickstart

Use an installed Chrome or Chromium. Set `BLOODWRIGHT_BROWSER_PATH` to select a specific executable. You'll need Node.js 22.4+ for npm or Python 3.10+ for PyPI.

### Existing Playwright suites

**JS/TS:** In your test project, try the lightweight runner on [supported specs](packages/bloodwright/README.md#lightweight-runner) without rewriting imports:

```sh
npm install -D bloodwright-core
npx bloodwright test ./tests
```

To keep the full Playwright Test runner, keep `@playwright/test` installed, import `test` and `expect` from [`bloodwright-core/test`](packages/bloodwright/README.md#playwright-test), and keep running `npx playwright test`. For code that calls Playwright directly, install `playwright` and switch imports to `bloodwright-core/compat`. The `bloodwright-core` package root is direct CDP, not the Playwright adapter.

**Python:** Run `python -m pip install 'bloodwright[playwright]'`, then change `playwright.sync_api` to `bloodwright.sync_api` (or `playwright.async_api` to `bloodwright.async_api`) wherever your suite creates the browser. Keep your existing test runner. See the [migration guide](docs/MIGRATION.md) for examples and compatibility limits.

### MCP and AI agents

Add this to your MCP client. It runs the direct-CDP server without Playwright.

```json
{
  "mcpServers": {
    "bloodwright": {
      "command": "npx",
      "args": ["-y", "--package=bloodwright-core", "bloodwright", "mcp"]
    }
  }
}
```

For CLI-based agents, install the skill with `npx skills add raihankhan-rk/bloodwright --skill bloodwright` or try the [stock Chrome walkthrough](docs/AGENTS.md#cli-walkthrough-observe-act-verify). See the [agent guide](docs/AGENTS.md) for browser selection and tool options.

## Platform support

The optional [native Blood driver](driver/README.md) ships prebuilt with npm and PyPI for **Linux x64/arm64 (glibc 2.36+)** and **macOS arm64 (macOS 15+)**. On Windows, macOS x64, and older glibc, `mcp --native` automatically falls back to Node direct CDP; the Python SDK uses direct CDP without a native binary. Native Blood is a driver, not Blood Browser. Chrome and Chromium do not require either.

[Browser support](docs/BROWSER_SUPPORT.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache 2.0 license](LICENSE)
