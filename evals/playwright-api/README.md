# Playwright API coverage

This measures `bloodwright test`, the standalone runner that works without Playwright, on `main` at commit `a7f01ce` against Playwright `1.66.1`. `main` can have runner APIs that the latest npm release lacks. It does not measure the `bloodwright-core/compat` and `bloodwright-core/test` adapters, which run on an installed Playwright.

**Of 1,010 public APIs and behaviors checked, Bloodwright supports 447, partly supports 96, and lacks 467.**

On Playwright's own page tests, run at commit dfdecc9, 512 of the 2,440 that pass on stock Playwright pass on Bloodwright (21%).

## Counts by area

<!-- counts:start -->

| Area | Supported | Partial | Missing | Total |
|---|---:|---:|---:|---:|
| Locators and selectors | 38 | 24 | 48 | 110 |
| Page and page objects | 118 | 24 | 59 | 201 |
| Frames and handles | 22 | 20 | 63 | 105 |
| Network and API requests | 55 | 11 | 35 | 101 |
| Context, browser, launch | 72 | 0 | 95 | 167 |
| Assertions | 58 | 9 | 14 | 81 |
| Test declarations, testInfo, fixtures | 27 | 6 | 44 | 77 |
| Config, projects, use options, loading | 54 | 1 | 56 | 111 |
| CLI and reporters | 3 | 1 | 53 | 57 |
| **Total** | **447** | **96** | **467** | **1010** |

<!-- counts:end -->

When a parent such as `Frame` (60 entries) or `ElementHandle` (37) has no usable entry point, all its members count as missing, so they weigh more in the count than in real suites.

## Run the checks

You need Node.js 22.12 or later, `openssl`, and Chrome or Chromium. From the repository root:

```sh
npm ci --ignore-scripts --prefix packages/bloodwright
(cd packages/bloodwright && npx playwright install ffmpeg)
node evals/playwright-api/run.mjs --strict
```

This runs the same checks on stock Playwright and on Bloodwright, and prints the share of the mapped APIs that Bloodwright fully supports. With `--strict` it exits 1 if an API in [supported.txt](supported.txt) regressed, or if a check fails on stock Playwright and so proves nothing. Failed checks that matter for that decision run up to three times.

- **One API:** `--only Locator.click` runs the checks whose id contains that text and prints each result.
- **Another commit:** `--ref dfdecc9` checks Bloodwright as it was at that commit. It reproduces the first published counts: 272 supported, 89 partial, 649 missing.
- **Faster:** `--engine bloodwright` skips stock Playwright.

## Add a newly supported API

1. Implement it, then run its checks with `--only`. All of them must pass.
2. Add checks for behavior the existing ones miss. Each check must also pass on stock Playwright.

Do not edit the counts or `supported.txt`. After a merge, CI on `main` adds newly supported APIs to `supported.txt` and rewrites the counts in this report, the READMEs and the migration guide, so parallel pull requests do not conflict. If an API should no longer count as supported, remove its line from `supported.txt` in the same pull request.

Checks live in two places. Any new file in either is picked up, so a new file also avoids conflicts:

- [checks](checks): page-level checks, `P('Class.member#aspect', async ({ page, context, browser, S }) => { ... })`, where `S` is the address of the fixture server.
- [projects](projects): checks that run a small test project through the command line, for test declarations, config, CLI flags and reporters.

The id before `#` must be in [apis.json](apis.json), the list of the mapped APIs.

## Gaps most likely to break real suites

This section and the next describe commit dfdecc9. Later commits close some of these gaps; the list of [every API](#every-api) is current.

| # | Gap | What happens today |
|---|---|---|
| 1 | Selectors beyond CSS: XPath, `>>` chains, `:visible`, `:nth-match()`, `id=` | Throws a syntax or "unsupported engine" error |
| 2 | `filter()` and `locator()` with `has`, `hasNot`, `hasNotText`, `visible` | **Option is ignored**, so the locator matches too much |
| 3 | `locator(sel, { hasText })` | **Option is ignored** |
| 4 | `getByRole` with `checked`, `disabled`, `expanded`, `level`, `pressed`, `selected`, `includeHidden`, `description` | **Option is ignored** |
| 5 | `locale`, `permissions`, `userAgent`, `isMobile`, `launchOptions`, `ignoreHTTPSErrors` and similar | **Accepted, no effect** |
| 6 | `page.on()` for request, download, popup, worker | Handler never runs |
| 7 | `page.waitForSelector()` | Not a function |
| 8 | `clear()`, `blur()`, `selectText()`, `setChecked()`, `tap()` | Not a function |
| 9 | `force: true` | Still waits for the covered element and times out |
| 10 | `testInfo` beyond title, file, retry, timeout and indexes; `test.info()` | Undefined |
| 11 | `test.slow`, `test.fixme`, `test.fail`, `test.info` | Not a function; can stop the whole file from loading |
| 12 | `toBeInViewport`, `toHaveRole`, `toHaveAccessibleName`, `toHaveValues` and similar | Not a function |
| 13 | `expect.any`, `expect.objectContaining` and similar | Not a function |
| 14 | `expect().resolves` and `.rejects` | Undefined |
| 15 | `reporter` in the config; `--reporter` | Config value has no effect; the flag is rejected |
| 16 | `context.cookies()`, `addCookies()` | Not a function |
| 17 | `globalSetup`; project `dependencies` | **Never run / order not kept**, without an error |
| 18 | Trace, screenshot and video on failure | **Accepted, no file is written** |
| 19 | `toHaveScreenshot`, `toMatchSnapshot` | Not a function |

## Gaps that can give a wrong pass

Bloodwright gives no error in these cases, so check for them before you trust a passing suite.

- **Ignored locator options:** see rows 2 to 4 above.
- **`trial: true`:** really clicks the element.
- **`page.evaluate()` with a `Date`:** returns `{}`, and a `Date` argument does not arrive as a `Date`.
- **Config keys with no effect:** `shard` runs every test on every shard. `failOnFlakyTests`, `maxFailures` and `repeatEach` also do nothing.
- **Project `teardown`:** ran before the tests that depend on its setup.
- **`browserName: 'firefox'` and `channel`:** the tests run on the given Chromium anyway.

Three more defects stop or break suites that use supported-looking calls:

- **Strict page methods:** `page.click('button')` throws when two elements match. Playwright uses the first.
- **URL globs:** `page.waitForURL('**/b')` times out. A RegExp or function works.
- **Worker crash:** an unhandled rejection or `process.exit` ends the whole run with no results. Playwright fails that test and continues.

## Cross-check with Playwright's own page tests

The tests in Playwright's `tests/page` were bundled outside its repository. Of 2,658 tests, stock Playwright passed 2,440, skipped 27 and failed 191. Most of those 191 need image baselines, internal helpers or matchers that the bundle did not include. The table covers only the 2,440 that passed.

| Result on Bloodwright | Tests |
|---|---:|
| Passed | 512 |
| Failed | 1,376 |
| Started and never finished | 35 |
| Did not run | 517 |

- **Did not run:** mostly files that failed to load, or tests that ask for the missing `headless` fixture. `expect-builtins` and `expect-boolean` account for 364. The shim may have caused 36, in `page-request-fulfill` and `page-request-intercept`.
- **Not a real-suite pass rate:** these tests use old handle APIs heavily. `page.$`, `page.$eval` and `page.evaluateHandle` alone are the first error in 376 failures.
- **Shim:** missing runner calls such as `test.fixme` and `test.slow` were filled in so the tests could load.

## How each API was checked

- **Supported** means every check passes, **partial** means some do, **missing** means none do.
- **No check yet:** `ConnectOverCDPOptions.isLocal` counts as missing until someone finds an effect that a check can see.
- **Signature only:** a few checks for interactive or rare APIs, such as `Debugger.next`, only prove that the method exists.
- **Left out of the counts:** Android and Electron methods, plain data fields and the single device names.

The [page-tests](page-tests) directory holds the scripts for the cross-check above, which use the paths of the original machine, and Bloodwright's results. The stock Playwright output was not kept. The 512 passes can be recounted from `results-dfdecc9.ndjson`; the 2,440 baseline and the split of the other results cannot.

## Every API

<!-- apis:start -->

### Missing (467)

- **Locator:** `tap`, `setChecked`, `isChecked`, `isDisabled`, `isEditable`, `isEnabled`, `isHidden`, `screenshot`, `selectText`, `page`, `allInnerTexts`, `and`, `within`, `visible`, `normalize`, `describe`, `description`, `toString`, `blur`, `clear`, `dragTo`, `drop`, `elementHandle`, `waitForFunction`, `highlight`, `hideHighlight`, `ariaSnapshot`, `ariaSnapshotJSON`, `getByAltText`, `getByTitle`
- **FrameLocator:** `getByAltText`, `getByTitle`
- **SelectorEngine:** `css-visible`, `css-nth-match`, `css-right-of`, `xpath`, `xpath-prefix`, `chained`, `nth=`, `visible=`, `id=`, `data-testid=`, `role=`, `role-pressed`, `star`, `internal-has`
- **Selectors:** `setTestIdAttribute`, `register`
- **Page:** `tap`, `setChecked`, `innerHTML`, `isChecked`, `isDisabled`, `isEditable`, `isEnabled`, `isHidden`, `dragAndDrop`, `getByAltText`, `getByTitle`, `getByRef`, `addScriptTag`, `waitForNavigation`, `waitForSelector`, `$`, `$$`, `$eval`, `$$eval`, `frame`, `exposeFunction`, `exposeBinding`, `pdf`, `ariaSnapshot`, `ariaSnapshotJSON`, `requestGC`, `video`, `addLocatorHandler`, `removeLocatorHandler`, `waitForRequest`, `pause`, `routeFromHAR`, `routeWebSocket`, `cancelPickLocator`, `hideHighlight`, `pickLocator`
- **Touchscreen:** `tap`
- **WebStorage:** `getItem`, `setItem`, `items`, `removeItem`, `clear`
- **Coverage:** `startJSCoverage`, `stopJSCoverage`, `startCSSCoverage`, `stopCSSCoverage`
- **Screencast:** `start`, `stop`, `showActions`, `hideActions`, `showOverlays`, `hideOverlays`, `showChapter`, `showOverlay`
- **WebMCP:** `tools`, `callTool`
- **Video:** `path`, `saveAs`, `delete`
- **Frame:** `tap`, `setChecked`, `isChecked`, `isDisabled`, `isEditable`, `isEnabled`, `isHidden`, `dragAndDrop`, `getByAltText`, `getByTitle`, `goto`, `setContent`, `content`, `title`, `url`, `addScriptTag`, `addStyleTag`, `waitForLoadState`, `waitForURL`, `waitForNavigation`, `waitForSelector`, `$`, `$$`, `$eval`, `$$eval`, `frameElement`
- **ElementHandle:** `click`, `dblclick`, `hover`, `tap`, `check`, `uncheck`, `setChecked`, `fill`, `focus`, `press`, `type`, `selectOption`, `setInputFiles`, `dispatchEvent`, `getAttribute`, `innerHTML`, `innerText`, `textContent`, `inputValue`, `isChecked`, `isDisabled`, `isEditable`, `isEnabled`, `isHidden`, `isVisible`, `screenshot`, `boundingBox`, `scrollIntoViewIfNeeded`, `selectText`, `$`, `$$`, `$eval`, `$$eval`, `waitForSelector`, `waitForElementState`, `contentFrame`, `ownerFrame`
- **WebSocket:** `event:socketerror`
- **WebSocketRoute:** `send`, `onMessage`, `close`, `url`, `protocols`, `onClose`, `connectToServer`, `[Symbol.asyncDispose]`
- **APIRequestContext:** `opt:signal`, `[Symbol.asyncDispose]`, `cookies`, `addCookies`, `clearCookies`, `tracing`
- **APIResponse:** `[Symbol.asyncDispose]`, `serverAddr`, `securityDetails`, `timing`
- **Request:** `allHeaders`, `headersArray`, `headerValue`, `postDataBuffer`, `frame`, `response`, `existingResponse`, `serviceWorker`, `sizes`, `timing`
- **Response:** `allHeaders`, `headersArray`, `headerValues`, `serverAddr`, `securityDetails`, `httpVersion`
- **BrowserContext:** `exposeFunction`, `exposeBinding`, `newCDPSession`, `serviceWorkers`, `backgroundPages`, `event:serviceworker`, `routeFromHAR`, `routeWebSocket`
- **CDPSession:** `send`, `event:T`, `detach`, `event:close`
- **BrowserContextOptions:** `acceptDownloads`, `bypassCSP`, `contrast`, `forcedColors`, `locateOnlyVisible`, `proxy`, `recordHar`, `recordVideo`, `serviceWorkers`, `clientCertificates`, `logger`
- **Browser:** `contexts`, `isConnected`, `version`, `browserType`, `newBrowserCDPSession`, `event:context`, `startTracing`, `stopTracing`, `close`, `event:disconnected`, `removeAllListeners`, `bind`, `unbind`, `[Symbol.asyncDispose]`
- **BrowserType:** `launch`, `launchPersistentContext`, `launchServer`, `connect`, `name`, `executablePath`
- **LaunchOptions:** `args`, `headless`, `timeout`, `slowMo`, `chromiumSandbox`, `env`, `downloadsPath`, `ignoreDefaultArgs`, `channel`, `proxy`, `tracesDir`, `artifactsDir`, `handleSIGINT`, `handleSIGTERM`, `handleSIGHUP`, `logger`
- **(export):** `firefox`, `webkit`, `_electron`, `_android`, `selectors`, `errors`, `mergeTests`
- **Tracing:** `start`, `stop`, `startChunk`, `stopChunk`, `group`, `groupEnd`, `startHar`, `stopHar`
- **Credentials:** `install`, `create`, `get`, `delete`
- **Debugger:** `pausedDetails`, `requestPause`, `resume`, `next`, `runTo`, `event:pausedstatechanged`
- **BrowserServer:** `event:close`, `close`, `kill`, `process`, `wsEndpoint`, `[Symbol.asyncDispose]`
- **ConnectOverCDPOptions:** `headers`, `slowMo`, `isLocal`, `noDefaults`, `artifactsDir`
- **LocatorAssertions:** `toContainClass`, `toHaveAccessibleDescription`, `toHaveAccessibleErrorMessage`, `toHaveAccessibleName`, `toHaveId`, `toHaveJSProperty`, `toHaveRole`, `toHaveValues`, `failure-message`, `toHaveScreenshot`
- **PageAssertions:** `toMatchAriaSnapshot`, `toHaveScreenshot`
- **APIResponseAssertions:** `toBeOK`
- **SnapshotAssertions:** `toMatchSnapshot`
- **TestType:** `fixme`, `fail`, `slow`, `abort`, `info`, `expect`, `describe.fixme`, `describe.serial`, `describe.parallel`
- **TestInfo:** `line`, `column`, `fn`, `repeatEachIndex`, `status`, `expectedStatus`, `annotations`, `attachments`, `errors`, `tags`, `locks`, `testId`, `duration`, `config`, `project`, `snapshotDir`, `outputDir`, `snapshotSuffix`, `snapshotPath`, `error`, `outputPath`, `attach`, `setTimeout`, `skip`, `fixme`, `fail`, `slow`
- **TestStepInfo:** `annotations`, `attach`, `skip`, `titlePath`
- **WorkerInfo:** `project`, `config`
- **Fixture:** `playwright`
- **Isolation:** `worker-restart-after-failure`
- **UseOption:** `contrast`, `forcedColors`, `bypassCSP`, `acceptDownloads`, `serviceWorkers`, `clientCertificates`, `locateOnlyVisible`, `browserName`, `reuseContext`, `proxy`, `testIdAttribute`, `connectOptions`, `screenshot`, `trace`, `video`, `actionTimeout`
- **TestConfig:** `repeatEach`, `maxFailures`, `globalSetup`, `globalTeardown`, `metadata`, `name`, `outputDir`, `preserveOutput`, `quiet`, `reportSlowTests`, `globalTimeout`, `respectGitIgnore`, `retryStrategy`, `snapshotDir`, `snapshotPathTemplate`, `tag`, `updateSnapshots`, `updateSourceMethod`, `ignoreSnapshots`, `failOnFlakyTests`, `captureGitInfo`, `build`, `reporter`, `tsconfig`, `shard`
- **TestProject:** `dependencies`, `teardown`, `repeatEach`, `metadata`, `outputDir`, `snapshotDir`, `snapshotPathTemplate`, `ignoreSnapshots`, `respectGitIgnore`, `workers`, `webServer`
- **Loader:** `cjs-require`, `ts-decorators`, `json-import`, `jsx-type-module-js`
- **CLI:** `--grep-invert`, `--retries`, `--list`, `--max-failures`, `-x`, `--repeat-each`, `--forbid-only`, `--fully-parallel`, `--pass-with-no-tests`, `--shard`, `--global-timeout`, `--quiet`, `--output`, `--no-deps`, `--update-snapshots`, `--ignore-snapshots`, `--trace`, `--tsconfig`, `--fail-on-flaky-tests`, `--browser`, `--shuffle`, `--test-list`, `--only-changed`, `--last-failed`, `file-filter`, `file:line`, `--reporter`
- **Reporter:** `onBegin`, `onTestBegin`, `onTestEnd`, `onStepBegin`, `onStepEnd`, `onStdOut`, `onStdErr`, `onEnd`, `onExit`, `printsToStdio`, `preprocess`, `onError`
- **Suite:** `allTests`, `entries`, `project`, `titlePath`
- **TestCase:** `ok`, `outcome`, `titlePath`
- **TestRun:** `exclude`, `fail`, `fixme`, `mode`, `skip`, `skipSharding`
- **TestStep:** `titlePath`

### Partial (96)

| API | Failed checks |
|---|---|
| `Locator.click` | force, scroll, signal |
| `Locator.dblclick` | force, scroll, signal |
| `Locator.hover` | force, scroll, signal |
| `Locator.check` | signal |
| `Locator.uncheck` | signal |
| `Locator.fill` | signal |
| `Locator.focus` | signal |
| `Locator.press` | delay, signal |
| `Locator.type` | delay, signal |
| `Locator.selectOption` | handle, signal |
| `Locator.setInputFiles` | signal |
| `Locator.dispatchEvent` | signal |
| `Locator.getAttribute` | signal |
| `Locator.innerHTML` | signal |
| `Locator.innerText` | signal |
| `Locator.textContent` | signal |
| `Locator.inputValue` | signal |
| `Locator.filter` | has, hasNot, hasNotText, visible |
| `Locator.locator` | has, hasText, locator-arg, options |
| `Locator.getByTestId` | regex |
| `Locator.getByRole` | checked, description, disabled, expanded, includeHidden, pressed, selected |
| `FrameLocator.getByTestId` | regex |
| `FrameLocator.getByRole` | checked, description, disabled, expanded, includeHidden, pressed, selected |
| `FrameLocator.locator` | options |
| `Page.click` | force, scroll, signal |
| `Page.dblclick` | force, scroll, signal |
| `Page.hover` | force, scroll, signal |
| `Page.check` | signal |
| `Page.uncheck` | signal |
| `Page.fill` | signal |
| `Page.focus` | signal |
| `Page.press` | delay, signal |
| `Page.type` | delay, signal |
| `Page.selectOption` | signal |
| `Page.setInputFiles` | signal |
| `Page.dispatchEvent` | signal |
| `Page.getAttribute` | signal |
| `Page.innerText` | signal |
| `Page.textContent` | signal |
| `Page.inputValue` | signal |
| `Page.getByTestId` | regex |
| `Page.getByRole` | checked, description, disabled, expanded, includeHidden, pressed, selected |
| `Page.locator` | options |
| `Page.goto` | referer |
| `Page.waitForURL` | basic use |
| `Page.emulateMedia` | contrast, forcedColors |
| `Page.screenshot` | basic use, animations, clip, mask, omitBackground, path-type, style |
| `Keyboard.down` | basic use |
| `Frame.click` | force, scroll, signal |
| `Frame.dblclick` | force, scroll, signal |
| `Frame.hover` | force, scroll, signal |
| `Frame.check` | signal |
| `Frame.uncheck` | signal |
| `Frame.fill` | signal |
| `Frame.focus` | signal |
| `Frame.press` | delay, signal |
| `Frame.type` | delay, signal |
| `Frame.selectOption` | signal |
| `Frame.setInputFiles` | signal |
| `Frame.dispatchEvent` | signal |
| `Frame.getAttribute` | signal |
| `Frame.innerHTML` | signal |
| `Frame.innerText` | signal |
| `Frame.textContent` | signal |
| `Frame.inputValue` | signal |
| `Frame.getByTestId` | regex |
| `Frame.getByRole` | checked, description, disabled, expanded, includeHidden, pressed, selected |
| `Frame.locator` | options |
| `APIRequestContext.fetch` | request |
| `APIRequest.newContext` | proxy |
| `Request.url` | basic use |
| `Request.method` | basic use |
| `Request.headers` | basic use |
| `Request.postData` | basic use |
| `Request.postDataJSON` | basic use |
| `Request.resourceType` | basic use |
| `Request.isNavigationRequest` | basic use |
| `Request.failure` | basic use |
| `Route.fulfill` | path |
| `LocatorAssertions.toBeChecked` | checked-false, indeterminate |
| `LocatorAssertions.toBeEnabled` | enabled-false |
| `LocatorAssertions.toBeVisible` | visible-false |
| `LocatorAssertions.toContainText` | ignoreCase, useInnerText |
| `LocatorAssertions.toHaveAttribute` | ignoreCase, presence |
| `LocatorAssertions.toHaveCSS` | pseudo |
| `LocatorAssertions.toHaveText` | ignoreCase, useInnerText |
| `LocatorAssertions.toMatchAriaSnapshot` | name-file |
| `PageAssertions.toHaveURL` | ignoreCase, predicate |
| `TestType.()` | details |
| `TestType.skip` | details |
| `TestType.step` | skip, stepInfo-timeout |
| `TestType.extend` | override-storageState |
| `TestType.describe` | anonymous, details |
| `Fixture.browser` | basic use |
| `TestProject.name` | basic use |
| `CLI.--workers` | basic use |

### Supported (447)

- **Locator:** `isVisible`, `boundingBox`, `scrollIntoViewIfNeeded`, `count`, `all`, `allTextContents`, `first`, `last`, `nth`, `or`, `pressSequentially`, `elementHandles`, `evaluate`, `evaluateAll`, `evaluateHandle`, `waitFor`, `contentFrame`, `frameLocator`, `getByLabel`, `getByPlaceholder`, `getByText`
- **FrameLocator:** `getByLabel`, `getByPlaceholder`, `getByText`, `frameLocator`, `first`, `last`, `nth`, `owner`
- **SelectorEngine:** `css`, `css-has-text`, `css-text`, `css-text-is`, `css-has`, `css-is`, `text`, `text-quoted`, `comma`
- **Page:** `isVisible`, `getByLabel`, `getByPlaceholder`, `getByText`, `frameLocator`, `setContent`, `content`, `title`, `url`, `evaluate`, `evaluateHandle`, `addStyleTag`, `waitForFunction`, `waitForLoadState`, `waitForTimeout`, `goBack`, `goForward`, `reload`, `context`, `mainFrame`, `frames`, `isClosed`, `close`, `opener`, `bringToFront`, `viewportSize`, `setViewportSize`, `addInitScript`, `setDefaultTimeout`, `setDefaultNavigationTimeout`, `setExtraHTTPHeaders`, `consoleMessages`, `clearConsoleMessages`, `pageErrors`, `clearPageErrors`, `requests`, `workers`, `waitForResponse`, `waitForEvent`, `event:close`, `event:console`, `event:crash`, `event:domcontentloaded`, `event:load`, `event:dialog`, `event:download`, `event:frameattached`, `event:framenavigated`, `event:framedetached`, `event:pageerror`, `event:popup`, `event:request`, `event:requestfinished`, `event:requestfailed`, `event:response`, `event:worker`, `event:websocket`, `event:filechooser`, `once`, `off`, `removeListener`, `removeAllListeners`, `[Symbol.asyncDispose]`, `request`, `route`, `unroute`, `unrouteAll`, `event:dialogclosed`
- **Keyboard:** `press`, `type`, `insertText`, `up`
- **Mouse:** `click`, `dblclick`, `move`, `down`, `up`, `wheel`
- **Dialog:** `accept`, `dismiss`, `message`, `type`, `defaultValue`, `page`, `auto-dismiss`
- **ConsoleMessage:** `text`, `type`, `args`, `location`, `page`, `timestamp`, `worker`
- **Download:** `path`, `saveAs`, `suggestedFilename`, `url`, `page`, `failure`, `delete`, `createReadStream`, `cancel`
- **FileChooser:** `setFiles`, `isMultiple`, `page`, `element`
- **Worker:** `evaluate`, `evaluateHandle`, `url`, `event:close`, `event:console`, `waitForEvent`
- **Clock:** `install`, `fastForward`, `runFor`, `pauseAt`, `resume`, `setFixedTime`, `setSystemTime`
- **Frame:** `isVisible`, `getByLabel`, `getByPlaceholder`, `getByText`, `frameLocator`, `evaluate`, `evaluateHandle`, `waitForFunction`, `waitForTimeout`, `name`, `parentFrame`, `childFrames`, `page`, `isDetached`
- **JSHandle:** `evaluate`, `evaluateHandle`, `jsonValue`, `asElement`, `getProperty`, `getProperties`, `dispose`, `[Symbol.asyncDispose]`
- **WebSocket:** `url`, `isClosed`, `event:framereceived`, `event:framesent`, `event:close`, `waitForEvent`
- **APIRequestContext:** `get`, `post`, `put`, `patch`, `delete`, `head`, `opt:data`, `opt:form`, `opt:multipart`, `opt:params`, `opt:headers`, `opt:failOnStatusCode`, `opt:maxRedirects`, `opt:timeout`, `opt:ignoreHTTPSErrors`, `opt:maxRetries`, `storageState`, `dispose`, `cookie-sharing`
- **APIResponse:** `json`, `text`, `body`, `headers`, `headersArray`, `ok`, `status`, `statusText`, `url`, `dispose`
- **Request:** `redirectedFrom`, `redirectedTo`
- **Response:** `url`, `status`, `statusText`, `ok`, `headers`, `headerValue`, `body`, `text`, `json`, `finished`, `frame`, `request`, `fromServiceWorker`
- **Route:** `abort`, `continue`, `fallback`, `request`, `fetch`
- **BrowserContext:** `addCookies`, `cookies`, `clearCookies`, `grantPermissions`, `clearPermissions`, `setGeolocation`, `setOffline`, `setExtraHTTPHeaders`, `setHTTPCredentials`, `setDefaultTimeout`, `setDefaultNavigationTimeout`, `addInitScript`, `newPage`, `pages`, `browser`, `close`, `isClosed`, `storageState`, `setStorageState`, `waitForEvent`, `[Symbol.asyncDispose]`, `event:page`, `event:console`, `event:dialog`, `event:request`, `event:response`, `event:requestfinished`, `event:requestfailed`, `event:weberror`, `event:download`, `event:pageclose`, `event:pageload`, `event:framenavigated`, `event:frameattached`, `event:framedetached`, `event:dialogclosed`, `route`, `unroute`, `unrouteAll`, `removeAllListeners`, `event:backgroundpage`, `event:close`
- **WebError:** `error`, `page`, `location`
- **BrowserContextOptions:** `baseURL`, `colorScheme`, `reducedMotion`, `deviceScaleFactor`, `extraHTTPHeaders`, `geolocation`, `hasTouch`, `httpCredentials`, `ignoreHTTPSErrors`, `isMobile`, `javaScriptEnabled`, `locale`, `offline`, `permissions`, `screen`, `storageState`, `strictSelectors`, `timezoneId`, `userAgent`, `viewport`
- **DeviceDescriptor:** `spread`
- **devices:** `catalog`
- **Browser:** `newContext`, `newPage`
- **BrowserType:** `connectOverCDP`
- **(export):** `request`, `mergeExpects`
- **GenericAssertions:** `toBe`, `toBeCloseTo`, `toBeDefined`, `toBeFalsy`, `toBeGreaterThan`, `toBeGreaterThanOrEqual`, `toBeInstanceOf`, `toBeLessThan`, `toBeLessThanOrEqual`, `toBeNaN`, `toBeNull`, `toBeTruthy`, `toBeUndefined`, `toContain`, `toContainEqual`, `toEqual`, `toHaveLength`, `toHaveProperty`, `toMatch`, `toMatchObject`, `toStrictEqual`, `toThrow`, `toThrowError`, `resolves`, `rejects`
- **AsymmetricMatchers:** `any`, `anything`, `arrayContaining`, `arrayOf`, `closeTo`, `objectContaining`, `stringContaining`, `stringMatching`, `not`
- **Expect:** `soft`, `message`, `poll`, `extend`, `configure`, `toPass`
- **LocatorAssertions:** `toBeAttached`, `toBeDisabled`, `toBeEditable`, `toBeEmpty`, `toBeFocused`, `toBeHidden`, `toBeInViewport`, `toHaveClass`, `toHaveCount`, `toHaveValue`
- **PageAssertions:** `toHaveTitle`
- **ExpectMatcherUtils:** `matcherHint`, `printDiffOrStringify`, `printExpected`, `printReceived`, `printWithType`, `diff`, `stringify`
- **TestType:** `only`, `setTimeout`, `beforeAll`, `beforeEach`, `afterEach`, `afterAll`, `use`, `describe.skip`, `describe.only`, `describe.configure`
- **TestInfo:** `title`, `titlePath`, `file`, `workerIndex`, `retry`, `parallelIndex`, `timeout`
- **WorkerInfo:** `workerIndex`, `parallelIndex`
- **Fixture:** `page`, `context`, `browserName`, `request`
- **Isolation:** `unhandled-rejection`, `exit`, `timeout-pending-action`, `leaked-context`
- **UseOption:** `viewport`, `reducedMotion`, `colorScheme`, `deviceScaleFactor`, `locale`, `timezoneId`, `userAgent`, `permissions`, `hasTouch`, `ignoreHTTPSErrors`, `screen`, `contextOptions`, `headless`, `channel`, `defaultBrowserType`, `isMobile`, `launchOptions`, `storageState`, `extraHTTPHeaders`, `baseURL`, `httpCredentials`, `offline`, `javaScriptEnabled`, `navigationTimeout`, `geolocation`
- **TestConfig:** `grep`, `grepInvert`, `timeout`, `retries`, `workers`, `fullyParallel`, `forbidOnly`, `expect`, `testMatch`, `testIgnore`, `testDir`, `webServer`
- **TestProject:** `use`, `retries`, `timeout`, `fullyParallel`, `testIgnore`, `testMatch`, `testDir`, `expect`, `grep`, `grepInvert`, `default`
- **Loader:** `ts-extensionless`, `ts-index-dir`, `ts-param-props`, `namespace-enum`, `type-import`, `import-playwright`
- **CLI:** `--grep`, `--timeout`, `--project`

<!-- apis:end -->
