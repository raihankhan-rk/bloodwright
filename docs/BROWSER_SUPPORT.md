# Tested browser support

This matrix covers Bloodwright's CDP paths, not overall browser or Playwright parity. The reference browser is **Google Chrome for Testing 156.0.8078.47**, tested headless on Linux with Node.js 22.12.0 and Python 3.12.16. Remote CDP is a connection mode, not a browser: the tests attach to a separately launched instance of that Chrome build over loopback.

Reference run: JS/TS typecheck passed; the JS suite recorded **157 passed, 14 skipped, 0 failed** and the Python suite **30 passed, 1 skipped, 0 failed**. These totals include browser-independent tests.

- **supported** — the named capability passed a live test on this browser or endpoint.
- **partial** — a tested subset works, with the limit stated.
- **unsupported** — the path does not offer this capability by design.
- **untested** — no passing live test was recorded for this combination. Browser discovery, mocks, and skipped tests are not live evidence.

## Browser × path overview

An overview status describes the basic workflow for that path. See the capability tables for evidence and exceptions.

| Browser or endpoint | [Direct CDP](#direct-cdp) | [Test runner](#test-runner-bloodwright-test) | [CLI](#cli) | [MCP](#mcp) | [Native Blood](#native-blood-driver) |
| --- | --- | --- | --- | --- | --- |
| Chrome (Chrome for Testing 156.0.8078.47) | supported | supported | supported | supported | untested |
| Chromium | untested | untested | untested | untested | untested |
| Edge | untested | untested | untested | untested | untested |
| Brave | untested | untested | untested | untested | untested |
| Blood Browser | untested | untested | untested | untested | untested |
| Remote CDP (`cdpUrl`) | supported | unsupported | untested | untested | unsupported |
| Firefox / WebKit / WebDriver BiDi | unsupported | unsupported | unsupported | unsupported | unsupported |

The optional [`bloodwright-core/compat` and `bloodwright-core/test` Playwright adapters](../packages/bloodwright/README.md#playwright-compatibility) are separate from these five paths. Firefox, WebKit, and WebDriver BiDi are handled through Playwright, not the CDP paths below. The BiDi integration tests use `BLOODWRIGHT_TEST_BIDI`, not `BLOODWRIGHT_TEST_CHROME`.

## Direct CDP

The JS/TS and Python clients expose raw protocol commands, not Playwright locators or assertions. A pipe belongs to a locally spawned process; attaching to an existing browser uses WebSocket, with optional HTTP discovery.

| Capability | Chrome | Chromium | Edge | Brave | Blood Browser | Remote CDP | Firefox / WebKit / BiDi | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Local POSIX pipe launch and evaluation | supported | untested | untested | untested | untested | unsupported | unsupported | [launcher.test.js](../packages/bloodwright/test/launcher.test.js): startup page over the direct CDP pipe |
| Local WebSocket launch and browser version query | supported | untested | untested | untested | untested | unsupported | unsupported | [launcher.test.js](../packages/bloodwright/test/launcher.test.js): forced WebSocket transport |
| Local navigation, evaluation, PNG screenshot, and accessibility tree via raw CDP | supported | untested | untested | untested | untested | untested | unsupported | [test_bloodwright.py](../python/tests/test_bloodwright.py): `test_direct_navigation_evaluation_screenshot_accessibility_and_cleanup` |
| Attach over WebSocket via HTTP discovery without stopping the external browser on close | supported | untested | untested | untested | untested | supported | unsupported | [launcher.test.js](../packages/bloodwright/test/launcher.test.js): HTTP CDP discovery; [test_bloodwright.py](../python/tests/test_bloodwright.py): `test_remote_attach_keeps_browser_running` |
| Apply `autoplay`/`muteAudio` launch flags (`autoplay`/`mute_audio` in Python) | supported | untested | untested | untested | unsupported | unsupported | unsupported | [test_bloodwright.py](../python/tests/test_bloodwright.py): `test_direct_launch_applies_media_flags` (flag application, not codec coverage) |
| Launch a headed browser | untested | untested | untested | untested | unsupported | unsupported | unsupported | Blood Browser is headless-only; attach cannot change launch mode. |

## Test runner (`bloodwright test`)

This is the standalone CLI runner. It launches its own browser; the `test` command does not expose a remote CDP endpoint option.

| Capability | Chrome | Chromium | Edge | Brave | Blood Browser | Remote CDP | Firefox / WebKit / BiDi | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Navigate and interact through locators, keyboard, and mouse | supported | untested | untested | untested | untested | unsupported | unsupported | [runner.test.js](../packages/bloodwright/test/runner.test.js) (workflow locators); [runner-api.test.js](../packages/bloodwright/test/runner-api.test.js) (live page and input APIs) |
| Use lifecycle hooks, fresh contexts, and multiple workers | supported | untested | untested | untested | untested | unsupported | unsupported | [runner.test.js](../packages/bloodwright/test/runner.test.js): hook order and fresh contexts; two child processes and assertion results |
| Run Playwright-style specs | partial | untested | untested | untested | untested | unsupported | unsupported | [runner-api.test.js](../packages/bloodwright/test/runner-api.test.js) exercises the runner's own locator and matcher APIs; see the [runner's supported API subset](../packages/bloodwright/README.md#lightweight-runner). |

## CLI

This is the Node CLI and its daemon, using the default direct CDP driver.

| Capability | Chrome | Chromium | Edge | Brave | Blood Browser | Remote CDP | Firefox / WebKit / BiDi | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Open, evaluate, snapshot/diff, click and fill using refs or CSS | supported | untested | untested | untested | untested | untested | unsupported | [optional-playwright.test.js](../packages/bloodwright/test/optional-playwright.test.js) (packed CLI without Playwright); [daemon-cli.test.js](../packages/bloodwright/test/daemon-cli.test.js) (live daemon session) |
| Batch actions, change tabs, and navigate history | supported | untested | untested | untested | untested | untested | unsupported | [optional-playwright.test.js](../packages/bloodwright/test/optional-playwright.test.js): packed CLI batch, tab switch, back/forward/reload |
| Preserve a session across CLI processes and persist a local profile | supported | untested | untested | untested | untested | unsupported | unsupported | [daemon-cli.test.js](../packages/bloodwright/test/daemon-cli.test.js): session reuse and profile persistence; a profile cannot be set when attaching. |
| Inspect console, network, cookies, performance, accessibility, and memory; record traces and heap snapshots | supported | untested | untested | untested | untested | untested | unsupported | [devtools.test.js](../packages/bloodwright/test/devtools.test.js): CLI DevTools commands over direct CDP |
| Attach through `open --cdp-url` | untested | untested | untested | untested | untested | untested | unsupported | Option is implemented; the live CLI suite opens a local browser instead. |

## MCP

This is the Node stdio MCP server with the default direct CDP driver, not `mcp --native`.

| Capability | Chrome | Chromium | Edge | Brave | Blood Browser | Remote CDP | Firefox / WebKit / BiDi | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Open, snapshot/diff, click and fill using refs, batch, and close | supported | untested | untested | untested | untested | untested | unsupported | [mcp.test.js](../packages/bloodwright/test/mcp.test.js): real Chrome tools over CLI stdio |
| Return a PNG screenshot over MCP | supported | untested | untested | untested | untested | untested | unsupported | [mcp.test.js](../packages/bloodwright/test/mcp.test.js): PNG response in the live stdio test |
| Attach with `browser_open` and `cdpUrl` | untested | untested | untested | untested | untested | untested | unsupported | [mcp.test.js](../packages/bloodwright/test/mcp.test.js) validates and forwards endpoints with a mock, not a live attach. |

## Native Blood (`driver/`)

[Native Blood](../driver/README.md) is a driver, not Blood Browser. The table covers the local `probe`, commands handled by the native CLI client, and the native stdio MCP server. The native CLI can delegate to Node, including daemon startup; delegated operations are not evidence for the native path.

| Capability | Chrome | Chromium | Edge | Brave | Blood Browser | Remote CDP | Firefox / WebKit / BiDi | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Launch and query `/json/version` with `probe` | untested | untested | untested | untested | untested | unsupported | unsupported | [Probe instructions](../driver/README.md); probe only queries its own browser process. |
| Native CLI commands over the local Node daemon socket | untested | untested | untested | untested | untested | untested | unsupported | [native-cli.test.js](../packages/bloodwright/test/native-cli.test.js): live parity test skipped without the built driver. |
| Attach to an existing CDP endpoint from native code | unsupported | unsupported | unsupported | unsupported | unsupported | unsupported | unsupported | The probe and native MCP launch a browser; the native CLI delegates `--cdp-url` to Node. |
| `mcp --native`: open, snapshot, click, fill, batch, and close without Node | untested | untested | untested | untested | untested | unsupported | unsupported | [native-mcp.test.js](../packages/bloodwright/test/native-mcp.test.js): live tests skipped without the built driver; native MCP launches over a local pipe. |
| `mcp --native`: hover, select, screenshots, or multiple tabs | unsupported | unsupported | unsupported | unsupported | unsupported | unsupported | unsupported | [Native MCP limits](../driver/README.md#native-mcp-server): these tools are not exposed. |

## How to repeat these checks

From the repository root, use Node.js 22 and Python 3.10 or newer. Pick an absolute path to an installed browser binary. To repeat the reference run, substitute `google-chrome` and confirm `google-chrome --version`. Set the browser explicitly; a skipped test is not evidence of support. Some fixtures use Chrome-specific product strings and assumptions, so setting the variable selects a binary but does not guarantee a passing run. Use trusted fixtures and no credentials when testing Blood Browser.

```sh
# JS/TS
(
  cd packages/bloodwright
  npm ci --ignore-scripts
  npm run typecheck && BLOODWRIGHT_TEST_CHROME=/path/to/browser npm test
)

# Python
python3 -m venv ~/.venvs/bloodwright
~/.venvs/bloodwright/bin/python -m pip install './python[playwright]'
BLOODWRIGHT_TEST_CHROME=/path/to/browser ~/.venvs/bloodwright/bin/python -m unittest discover -s python/tests
```

The JS and Python suites include the live remote-attach tests; they start their own loopback CDP browser. Their results do not establish compatibility with other remote browsers or hosted providers.

To run the optional native checks, install [Blood 0.0.26 and Clang 16+](../driver/README.md) on Linux x86-64 and install the JS dependencies as above. The native CLI and MCP tests need both executable paths:

```sh
(
  cd driver
  blood check
  blood test
  blood build -o ./build/bloodwright
  BLOODWRIGHT_BROWSER_PATH=/path/to/browser ./build/bloodwright probe
)
(
  native="$PWD/driver/build/bloodwright"
  cd packages/bloodwright
  BLOODWRIGHT_TEST_NATIVE_CLI="$native" BLOODWRIGHT_TEST_CHROME=/path/to/browser \
    node --test --test-concurrency=1 test/native-cli.test.js test/native-mcp.test.js
)
```
