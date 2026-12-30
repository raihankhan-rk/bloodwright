# Memory and latency benchmark

Use Linux with readable `/proc/<pid>/smaps_rollup`, Node 22, and Chrome for Testing. Set
`BLOODWRIGHT_BENCH_CHROME` to that executable (defaults to `google-chrome` on PATH).
For all five configurations, install Blood Browser on PATH or set
`BLOODWRIGHT_BENCH_BLOOD` to its executable. If Blood Browser is not found, both Blood
configurations are listed as skipped.

```sh
npm ci --ignore-scripts --prefix packages/bloodwright
node benchmarks/run.mjs --smoke
node benchmarks/run.mjs --runs 5 --json results.json --markdown results.md
```

`--smoke` runs all three workloads once for each of the three Chrome configurations.
The default is three runs per configuration/workload. The reports use medians of
successful trials; JSON includes individual timings, PSS, RSS, private and committed
memory, and sampled process counts. Failed trials are reported and produce exit status 1; usage/setup errors
produce status 2.

- **Blank tab:** time to launch the browser and open a configured page, excluding
  Node process startup and cleanup. Verify the page is blank.
- **SPA navigation:** navigate from the local landing page to the form fixture,
  enter text, toggle a checkbox, and verify the form state with DOM evaluation.
  This is a synthetic navigation/form workload, not a complete SPA.
- **Computer-use loop:** five rounds of accessibility snapshot, PNG screenshot,
  coordinate click, and DOM evaluation. Check the button name, screenshot
  signature and size, and click counter. This does not run a model.

The workloads have no external page dependencies and use the parity fixture server
on loopback. Every trial has a fresh worker, browser/profile and 800×600 page.
The workloads use the same fixture input and invariants, not identical wire calls
(e.g. Playwright ARIA snapshot vs. raw CDP AX tree). Playwright's stock defaults
differ from the Bloodwright low-memory launch; that comparison is end to end,
not driver-only. Within each Bloodwright browser
pair, executable and launch flags match. Chrome runs with its sandbox disabled,
as in stock Playwright by default;
run the harness only with trusted local fixtures.

Browser startup PSS samples the browser process tree. Total PSS also includes the
fresh Node worker (including Playwright's driver when used), not the parent runner
or fixture server. Each sample sums four metrics over the process tree:

- **PSS:** resident memory with shared pages apportioned across processes.
- **RSS:** resident memory with shared pages counted once per process, so it
  overstates multi-process browsers such as Chrome.
- **Private:** resident pages no other process maps (USS).
- **Committed:** `VmData` + `VmStk` from `/proc/<pid>/status`, private writable
  address space whether or not it is resident. This is the closest per-process
  Linux analog to Windows commit charge (Private Bytes), not the same counter:
  Linux overcommits, so allocators that reserve large writable regions upfront
  score high here even when little of it is touched.

Exited processes are omitted. Each peak column is the largest value of that metric
across startup, workload samples at roughly 50 ms intervals, and steady, so peaks
can come from different samples; brief spikes or processes that reparent between
samples can be missed. Steady is sampled after the workload
and before cleanup; for a blank tab, startup, peak and steady are the same sample.

Expect browser memory to dominate, with direct CDP potentially reducing client
overhead. Browser startup and PNG encoding can dominate latency; this harness
does not attribute causality to any one component. Run on an idle host and record
browser versions, runtime, CPU/memory constraints and trial spread. Trial order
reverses on alternate runs. Three runs are a baseline, not enough on their own for
a comparative performance claim under pstack's five-alternating-run checklist.

## Stateful CLI and MCP comparison

On Linux, use Node 22.4+, Python 3 (for a Linux child subreaper), and a headless
Chrome for Testing binary with a working sandbox. From the repo root:

```sh
npm ci --ignore-scripts --prefix packages/bloodwright
npm install --prefix /tmp/bw-bench-deps --no-audit --no-fund --save-exact \
  agent-browser@0.45.1 @playwright/mcp@0.0.88 gpt-tokenizer@4.1.2
node benchmarks/cli-mcp-bench.mjs --smoke --chrome /path/to/chrome
node benchmarks/cli-mcp-bench.mjs --chrome /path/to/chrome
```

Omit `--chrome` to use the pinned Chrome for Testing binary on the original
benchmark host; `--deps` overrides the temporary npm prefix. Full runs write
`benchmarks/cli-mcp-results.json` with versions, every trial, and per-task
medians of three runs. Use `--output` to choose a different report path.

The four arms drive the same local Dashboard CRUD, E-commerce Cart, and
Settings Wizard steps using stable CSS targets, with four explicit snapshot
checkpoints and final form-state verification per task. This is a scripted
tool comparison, not a model or autonomous-agent benchmark. Each trial uses a
fresh profile and tool process or daemon; arms run serially in varying order.
All use the same headless browser binary, but tool defaults (browser flags,
waits, and response formatting) differ. Bloodwright uses its source checkout
and diff-only snapshots; agent-browser uses a baseline followed by its native
`diff snapshot`; Playwright MCP uses explicit full snapshots and its default
action responses, including any automatic page updates it returns.

- **Tokens:** exact `o200k_base` counts summed separately for each CLI output
  stream or MCP text block; excludes commands, schemas, RPC framing, and
  cleanup. This is tool-output volume, not a model provider's billable tokens.
- **Latency:** tool startup/initialization through the final snapshot;
  excludes fixture setup, tokenization, post-task verification, and teardown.
- **Memory:** independently observed peak PSS and peak summed RSS in MiB, from
  `/proc/<pid>/smaps_rollup` sampled with a 20 ms delay between samples. Includes
  tool subprocesses, reparented daemons, and all Chrome descendants; excludes
  the fixture, sampler, and supervisor. This is not a cgroup memory peak:
  sampling can miss short spikes, and summed RSS double-counts shared pages.
  Prefer PSS for cross-tool comparison.

Three runs are descriptive, not enough to establish a general performance
ranking. Results are specific to the fixtures, host, and tool versions.

## Fused snapshots vs. stock Playwright

On Linux with Node 22.4+, readable `/proc/<pid>/smaps_rollup`, and Chrome on PATH:

```sh
npm ci --ignore-scripts --prefix packages/bloodwright
node benchmarks/fused-vs-playwright.mjs --json /tmp/fused-results.json
```

Set `BLOODWRIGHT_BENCH_CHROME` to use a particular Chrome binary for both arms.
The harness alternates arm order over three runs per quadrant by default
(`--runs 1` for a smoke run). Optional JSON records all trials and host/browser
metadata. The local HTTP fixtures have roughly 30 or 3,000 semantic nodes, with
6 or 750 cards and local SVGs; both arms run the same 2- or 20-action form
workflow and verify the final ordered commits. Each trial starts a fresh worker
and browser/profile. The Bloodwright worker runs a copy of the local package
without the optional Playwright peer to guarantee direct CDP.

- **Bloodwright:** one fused full baseline at open, then a fused diff per action
  for small tasks or two ten-action batches with one diff each for long tasks.
  Heavy pages use an 80-node snapshot budget and media blocking.
- **Stock Playwright:** default Chromium launch, an initial full body ARIA
  snapshot, and another full body ARIA snapshot after every action.
- **Metrics:** median wall time from browser launch through the last snapshot,
  excluding verification and cleanup; peak sampled PSS of the worker and browser
  processes (roughly 50 ms cadence); logical action/navigation and observation
  requests, including the baseline but not setup or verification; and total
  UTF-8 snapshot text size, including the baseline but excluding JSON framing.
  Round trips are API operations, not counts of CDP messages.

This compares two end-to-end workflows, not equally detailed output or the effect
of a single optimization. Memory peaks and timings vary by host; run on an idle
machine for comparison. Both headless launchers run without a sandbox, so use
trusted local fixtures only.

## Real Playwright Test suites

`suite.mjs` times a whole test suite under several configurations, so you can check
a speed or memory claim on your own app. Each configuration is a shell command; runs
alternate the order (A B C, then C B A) and each run's process group is stopped
before the next, so leftover dev servers can't leak into it. It reports elapsed
time, peak PSS of the browser processes the command started, and Playwright's
passed/failed/flaky counts plus `Test timeout of …ms exceeded` errors.

```sh
node benchmarks/suite.mjs --runs 5 --cwd /path/to/app \
  --config 'playwright=npx playwright test' \
  --config 'bloodwright-chromium=cd ../app-bloodwright && npx playwright test' \
  --json suite.json --markdown suite.md --logs suite-logs
```

For the Bloodwright configurations, use a second checkout of the app with
`@playwright/test` imports swapped for `bloodwright-core/test`, and pass
`bloodwright: { engine: 'chromium' }` (or `executablePath`) in `use` so auto-detect
can't pick Blood Browser. A test that times out is still counted once as failed, so
compare elapsed time only when both configurations pass the same tests. Record the
app commit, Node, browser builds and paths, `bloodwright-core` version, worker
count, CPU count and RAM with the results.

## Rival comparison

`rival-comparison.mjs` runs four MCP workloads (dashboard, store, a 500-row table, and a loop over all
three) and 40 specs on 4 workers, default and `--share-browser`, against one pinned browser binary on Linux:

```sh
npm ci --ignore-scripts --prefix packages/bloodwright
node benchmarks/rival-comparison.mjs --browser /path/to/chrome --runs 7 --json results.json
```

Arms alternate each round, every trial checks the resulting page or server state, and any failed check
aborts the run. The report records the browser version and SHA-256, commit, versions, and method.
`--baseline <cli.js>` adds another checkout of Bloodwright, or a server with the same tool names and
`test` flags, as an arm; no rival is bundled. Stock Chrome and Blood Browser results belong in separate reports.
Recorded results are in [rival-comparison-results.json](rival-comparison-results.json): stock Chrome, with
commit `07fca3a` (default driver, Playwright) as the `baseline` arm.

### Bloodwright `0.2.0` test runner comparison

This separate benchmark used the `main` checkout that shipped as Bloodwright `0.2.0`
([PR #40](https://github.com/raihankhan-rk/bloodwright/pull/40)), stock Playwright `1.66.1`,
and `Thimorrow/bloodwright` at `30c57ba`. Each configuration ran the same Playwright
specs on the same Chrome for Testing `156.0.8078.47` binary, headless with the sandbox
on, with Node `25.9.0` on a 4-CPU Linux x64 VM. The Bloodwright adapter ran the specs
through `@playwright/test` with `bloodwright-core/test`.

Each cell shows the median of five alternating runs: wall time / total process-tree
PSS (browser plus Node). All 60 trials passed.

| Workload | `bloodwright test` | Bloodwright adapter | Stock Playwright `1.66.1` | `Thimorrow/bloodwright` |
| --- | ---: | ---: | ---: | ---: |
| 6 specs, 1 worker | **756 ms / 248 MiB** | 2,019 ms / 460 MiB | 2,296 ms / 518 MiB | 1,980 ms / 439 MiB |
| 6 specs, 2 workers | **776 ms / 432 MiB** | 1,642 ms / 659 MiB | 2,106 ms / 767 MiB | 1,874 ms / 732 MiB |
| 80 specs, 4 workers | **4.93 s / 723 MiB** | 8.56 s / 1,409 MiB | 15.74 s / 1,519 MiB | 17.00 s / 1,279 MiB |

On the 80-spec suite, `bloodwright test` was 3.45× faster and used 43% less memory
than `Thimorrow/bloodwright`, and was 3.19× faster and used 52% less memory than
stock Playwright `1.66.1`.
