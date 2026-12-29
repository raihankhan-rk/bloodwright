# Native Bloodwright driver

Install the [Blood 0.0.26 release](https://github.com/anomalyco/blood/releases/tag/v0.0.26)
for Linux x86-64, keeping the executable and bundled `std-store` together.
Native compilation needs Clang 16 or later. `blood.toml` records the driver
and toolchain version; Blood uses [`package.blood`](package.blood) as its
build manifest.

```sh
cd driver
blood check
blood test
blood build -o ./build/bloodwright
./build/bloodwright probe
BLOODWRIGHT_BROWSER_PATH=/path/to/browser ./build/bloodwright probe
```

`probe` resolves the executable override or searches PATH, preferring Blood Browser.
It creates a private profile, launches a headless browser with a loopback-only CDP
listener on an OS-assigned port, and reads the browser's `DevToolsActivePort`.
It requires HTTP 200 and a nonempty `Browser` field from `/json/version`, prints
the version, then stops the browser process group and removes the profile.
The browser can leave its own temporary files outside the profile when stopped.
This first probe requires the port file; it does not implement a stderr
fallback or support attaching to an existing browser. Chrome's sandbox is
left enabled. Use `--no-sandbox` only for trusted local probes on hosts where
the Chrome sandbox cannot run.

## Native CLI client

`driver/install.sh` builds the binary and links it as `~/.local/bin/bloodwright`.
The npm and PyPI packages neither contain nor need it.

With a daemon already running, the binary itself serves `open`, `snapshot [--diff]`,
`click`, `fill`, `type`, `press`, `hover`, `select`, `text`, `eval`, `back`, `forward`,
`reload`, `close`, `--session` and `--help`. Every other command or option, and
the first command that has to start the daemon, runs `node cli.js` with the same
arguments. A build inside a checkout finds `cli.js` itself on Linux; elsewhere set
`BLOODWRIGHT_NODE_CLI` to its path. It only talks to a daemon owned by the same
user. Linux is the only platform tested.

## Capability boundaries

Discovery needs environment/filesystem access; launch and teardown own the
process handle and profile; the health check needs networking and a clock,
and connects only to the spawned browser's loopback port. The package declares
those capabilities plus entropy for the profile name and stdio for CLI output.
These declarations are not an OS sandbox.

Future WebSocket and Playwright protocol layers should receive only the CDP
transport or narrow browser-session interfaces, not inherit filesystem,
environment, or process authority. The driver does not implement those layers
and is not used by the JS/Python SDKs or the Phase 4 benchmarks. The CLI client
also connects to the daemon's Unix socket and runs `node`.
