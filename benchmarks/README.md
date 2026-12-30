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

## Agent-task cost on stock Chrome

The [harness](agent-task-cost.mjs) runs five loopback-only tasks: Dashboard
CRUD, E-commerce Cart, Settings Wizard, Modal Confirmation, and Multi-page
Handoff. It compares Bloodwright MCP, Bloodwright's stateful CLI, and
Playwright MCP (Playwright's own agent tools). All three run headless against
the same stock Chrome executable, with each tool's own launch defaults.
Each attempt starts with a fresh profile and process tree. Arms run serially
and rotate their starting order each round.

### Scripted ref driver

This is the default driver. No model, API key, or network service is required.

From the repo root on Linux with Node 22.4+, Python 3, and stock Chrome:

```sh
npm ci --ignore-scripts --prefix packages/bloodwright
npm install --prefix /tmp/bw-bench-deps --no-audit --no-fund --save-exact \
  @playwright/mcp@0.0.88 gpt-tokenizer@4.1.2
node benchmarks/agent-task-cost.mjs --smoke
node benchmarks/agent-task-cost.mjs --runs 5 --output benchmarks/agent-task-cost-results.json
```

Use `--chrome /path/to/chrome` to select a specific binary instead of
`google-chrome` on PATH, or `--deps` to select another npm prefix. Smoke mode
runs Dashboard CRUD and Multi-page Handoff once per arm and exits nonzero if
any attempt fails.

The fixed driver finds each action target by its accessible name and role in
the returned accessibility snapshot, and submits the actual tool ref. It
also reads the handoff code from the second page's snapshot. Bloodwright
requests a fresh full snapshot on initial navigation and after following
links to new pages, then requests diffs for same-page updates. Playwright
uses the snapshot returned with an action when available, otherwise it asks
for one. A trial succeeds only if the fixture HTTP server receives and
validates the completion payload and the expected page visits. A missing
ref, tool error, timeout, or failed verification scores as a failure without
a retry.

- **Time** is wall-clock time from cold tool startup through server
  verification or failure. It excludes profile/fixture setup, post-run
  tokenization, and teardown.
- **Memory** is independently sampled peak PSS and summed RSS for the
  tool and its browser process tree, including reparented children but
  excluding the harness and fixture server. There is a 20 ms delay between
  samples, so short peaks can be missed. Memory-time uses peak PSS times
  wall-clock seconds (MiB·s), not integrated memory.
- **Page tokens** count what the driver sees: each MCP text block or CLI
  stdout/stderr stream, including generated code, metadata and error text
  when returned. Each is tokenized separately with `o200k_base`; requests,
  tool schemas, initialization, transport framing, and cleanup are excluded.
- **Cost** applies illustrative rates of $2.50 per million page tokens and
  $0.05 per GiB-hour: `pageTokens / 1e6 × $2.50 + MiB·s / (1024 × 3600) × $0.05`.
  Cost per 1,000 successes is the sum of all attempt costs divided by the
  success count, then multiplied by 1,000. Effective time, memory-time and
  tokens use the same denominator. Failures count toward all of the sums and
  medians; with no successes the effective values are null. The rates are a
  scoring model, not actual spend or a claim about model billing.

#### Measured results

Five rounds on an Ubuntu 22.04.5 x64 VM (Linux `6.8.0-1060-aws`, 4 logical
Intel Xeon CPUs, 15,984 MiB RAM) with Node `22.12.0` and Python `3.10.12`.
The run passed the Chrome for Testing `156.0.8078.47` binary directly with
`--chrome`, bypassing the host's PATH wrapper. Bloodwright ran from source
at `7a91c7c` (`0.5.1`); Playwright MCP `0.0.88` used Playwright
`1.67.0-alpha-2026-12-17`. The [raw JSON](agent-task-cost-results.json)
contains exact versions, rates, summaries and all 75 trial rows.

| Arm | Successes | Median ms | Median peak PSS (MiB) | Median peak RSS (MiB) | Median MiB·s | Median page tokens | USD / 1,000 successes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bloodwright MCP | 25/25 (100%) | 403 | 203.7 | 777.1 | 81.8 | 909 | $2.113 |
| Bloodwright CLI | 25/25 (100%) | 942 | 220.8 | 833.1 | 205.4 | 899 | $2.085 |
| Playwright MCP | 25/25 (100%) | 3,004 | 348.9 | 1,125.6 | 1,045.5 | 3,104 | $6.608 |

| Arm | Effective ms / success | Effective MiB·s / success | Effective tokens / success |
| --- | ---: | ---: | ---: |
| Bloodwright MCP | 418.9 | 84.8 | 844.8 |
| Bloodwright CLI | 1,095.7 | 241.5 | 832.6 |
| Playwright MCP | 3,408.9 | 1,185.2 | 2,636.8 |

Neither Bloodwright arm lost to Playwright MCP on the aggregate metrics or
per-task medians in this run; all three tied on completion. The Bloodwright
CLI lost to Bloodwright MCP on time, peak PSS, peak RSS, and memory-time,
but MCP returned more tokens and scored slightly higher in modeled cost.
Tokens account for most of the score at these rates. Playwright includes
generated code and other metadata alongside its snapshots, so the token
gap measures whole responses, not just the accessibility trees. These
results cover short, cold, scripted tasks on stock Chrome only. They do
not establish model accuracy, general-purpose savings, or performance on
Blood Browser.

### Model-driven (`gemini-3.5-flash-lite`)

Gemini receives a plain-language goal and calls `snapshot`, `click`,
`fill`, and `done` at temperature 0. The harness returns actual tool
responses and lets the model recover from tool errors within 15 turns.
Bloodwright gives the model a full snapshot on the first read and after
navigation and diffs for same-page updates; Playwright provides its native
snapshots and action responses. The same server-side verification, not
Gemini's `done` claim, decides success.

After installing the dependencies above, make `GEMINI_API_KEY` available
in the environment through your secret manager. This mode sends the
synthetic fixture goals and tool responses to Gemini and makes billable API
calls. Reproduce the 45-trial run from the repo root:

```sh
: "${GEMINI_API_KEY:?Set GEMINI_API_KEY in your environment first}"
node benchmarks/agent-task-cost.mjs --driver model --model gemini-3.5-flash-lite \
  --runs 3 --max-turns 15 --chrome /path/to/chrome \
  --output benchmarks/agent-task-cost-model-results.json
```

The live run used the same Chrome for Testing `156.0.8078.47` binary,
VM, Node, and Playwright MCP versions as the scripted run, with the
Bloodwright `0.5.1` source at `c9d45e1`. The
[raw model JSON](agent-task-cost-model-results.json) records all 45 trials.
None of the tool responses hit the 64 KiB limit for model feedback.

Wall time here includes Gemini API time. Gemini tokens are from the API's
`usageMetadata` for all turns; output includes thinking tokens when
reported. Page tokens still measure tool responses using `o200k_base` and
do not enter the model-driven cost formula. The score uses reference rates
of $0.30 per million input tokens, $2.50 per million output tokens, and
$0.05 per GiB-hour of peak-PSS memory-time. These are scoring assumptions,
not a statement of current Gemini rates or actual charges. As in the
scripted driver, every attempt contributes to cost, including failures.

#### Aggregate results

Times, memory, turns, and token columns are medians over 15 attempts per
arm. Token columns are medians computed independently, so the median total
need not equal the sum of the input and output medians.

| Arm | Successes | Time (ms) | Peak PSS (MiB) | Peak RSS (MiB) | MiB·s | Page tokens | Gemini input | Gemini output | Gemini total | Turns | Modeled USD / 1,000 successes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bloodwright MCP | 15/15 (100%) | 5,720.7 | 203.6 | 779.6 | 1,179.7 | 646 | 8,938 | 144 | 9,142 | 10 | $3.171545 |
| Bloodwright CLI | 15/15 (100%) | 6,470.3 | 219.6 | 830.5 | 1,428.9 | 699 | 9,380 | 144 | 9,578 | 10 | $3.143812 |
| Playwright MCP | 15/15 (100%) | 7,261.0 | 343.4 | 1,117.6 | 2,510.7 | 1,829 | 10,489 | 145 | 10,611 | 8 | $4.419948 |

| Arm | Effective ms / success | Effective MiB·s / success | Effective page tokens / success | Effective Gemini total tokens / success |
| --- | ---: | ---: | ---: | ---: |
| Bloodwright MCP | 5,999.9 | 1,221.8 | 731.9 | 9,304.1 |
| Bloodwright CLI | 6,700.6 | 1,470.5 | 716.1 | 9,209.7 |
| Playwright MCP | 8,377.9 | 2,872.5 | 1,664.8 | 13,429.5 |

**Aggregate tradeoffs:** Both Bloodwright arms lost to Playwright MCP on
median turns (10 vs. 8); none lost on the other aggregate columns. Compared
with Bloodwright MCP, the CLI lost on median and effective time and
memory-time, median peak PSS/RSS, and median page, input, and total tokens.
Bloodwright MCP lost to the CLI on effective page and total tokens and
modeled cost. Median Gemini output tokens, turns, and success rates tied.

#### Per-task results

Each row passed 3/3 attempts. Times, memory, tokens, and turns are medians;
cost is total modeled cost divided by successes, scaled to 1,000.

| Task | Arm | Time (ms) | Peak PSS (MiB) | Peak RSS (MiB) | MiB·s | Page tokens | Gemini input | Gemini output | Gemini total | Turns | Modeled USD / 1,000 successes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Dashboard CRUD | Bloodwright MCP | 5,720.7 | 206.2 | 784.3 | 1,179.7 | 1,144 | 12,092 | 144 | 12,236 | 10 | $4.003658 |
| Dashboard CRUD | Bloodwright CLI | 6,470.3 | 223.4 | 838.5 | 1,429.7 | 1,131 | 12,137 | 144 | 12,281 | 10 | $4.020292 |
| Dashboard CRUD | Playwright MCP | 7,150.1 | 344.2 | 1,123.4 | 2,461.1 | 1,998 | 10,489 | 122 | 10,611 | 7 | $3.482695 |
| E-commerce Cart | Bloodwright MCP | 7,825.0 | 205.0 | 781.4 | 1,592.9 | 1,000 | 14,844 | 235 | 15,079 | 14 | $5.055985 |
| E-commerce Cart | Bloodwright CLI | 8,461.6 | 221.0 | 830.5 | 1,872.2 | 990 | 14,935 | 235 | 15,170 | 14 | $5.100071 |
| E-commerce Cart | Playwright MCP | 10,926.8 | 343.5 | 1,118.7 | 3,751.8 | 2,417 | 28,007 | 235 | 28,242 | 13 | $8.560515 |
| Settings Wizard | Bloodwright MCP | 7,007.0 | 203.4 | 779.6 | 1,421.2 | 646 | 8,938 | 204 | 9,142 | 12 | $3.382185 |
| Settings Wizard | Bloodwright CLI | 7,572.1 | 219.4 | 829.0 | 1,644.9 | 699 | 9,380 | 198 | 9,578 | 12 | $3.164049 |
| Settings Wizard | Playwright MCP | 9,507.0 | 341.1 | 1,115.8 | 3,257.2 | 1,829 | 15,089 | 190 | 15,279 | 10 | $5.041019 |
| Modal Confirmation | Bloodwright MCP | 4,704.3 | 198.6 | 772.9 | 930.5 | 438 | 4,280 | 107 | 4,387 | 8 | $1.564204 |
| Modal Confirmation | Bloodwright CLI | 5,363.8 | 215.3 | 827.1 | 1,149.5 | 424 | 4,308 | 107 | 4,415 | 8 | $1.575506 |
| Modal Confirmation | Playwright MCP | 7,121.1 | 336.4 | 1,106.2 | 2,413.6 | 1,082 | 7,308 | 108 | 7,416 | 8 | $2.496782 |
| Multi-page Handoff | Bloodwright MCP | 5,053.1 | 203.0 | 779.2 | 1,033.4 | 391 | 4,973 | 138 | 5,111 | 9 | $1.851692 |
| Multi-page Handoff | Bloodwright CLI | 5,842.5 | 220.6 | 833.1 | 1,270.3 | 377 | 5,009 | 138 | 5,147 | 9 | $1.859142 |
| Multi-page Handoff | Playwright MCP | 7,193.7 | 348.8 | 1,126.0 | 2,510.7 | 1,100 | 7,098 | 145 | 7,243 | 8 | $2.518726 |

- **Against Playwright MCP:** Both Bloodwright arms took more turns on every
  task except Modal Confirmation, which tied. Both lost on Gemini input,
  output, total tokens, and cost for Dashboard CRUD, and on Gemini output
  tokens for Settings Wizard. Bloodwright MCP also used more Gemini output
  tokens in two of the three Multi-page Handoff rounds, despite a lower
  median there.
- **Bloodwright CLI vs. MCP:** The CLI lost on median time, peak PSS/RSS,
  memory-time, Gemini input, and Gemini total tokens for all five tasks. It
  lost on modeled cost for four tasks and on median page tokens for Settings
  Wizard. MCP lost on median page tokens for the other four tasks and on
  Gemini output tokens and modeled cost for Settings Wizard. On Settings
  Wizard, MCP's effective page and Gemini total tokens per success were also
  higher than the CLI's, despite lower medians. The arms tied on median
  turns and completion for every task, and on median Gemini output tokens
  outside Settings Wizard.

These runs measure five local fixtures with one model and one Chrome build.
They do not establish a general success rate or billing forecast.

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
