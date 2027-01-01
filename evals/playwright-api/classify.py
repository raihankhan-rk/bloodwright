import json,re,collections
D='probes/'; b={}; eff={}
for f in ['bw.ndjson','bw.runner.ndjson']:
    for l in open(D+f):
        d=json.loads(l); b[d['id']]=d
g=collections.OrderedDict()
for k,d in b.items(): g.setdefault(k.split('#')[0],[]).append((k,d))
st={};why={}
for u,v in g.items():
    bad=[k for k,d in v if d['s']!='pass']; st[u]='S' if not bad else 'M' if len(bad)==len(v) else 'P'
    if bad:
        e=re.sub(r'\s+',' ',(next(d for k,d in v if k==bad[0]).get('e') or '').split(' || ')[0])[:110]
        why[u]=(('fails: '+', '.join(k.split('#')[1] if '#' in k else 'base' for k in bad)+'. ') if st[u]=='P' else '')+e
def o(s,w,*us):
    for u in us:
        assert u in st,u
        st[u]=s; why[u]=w
R=lambda p,s:[f'{p}.{x}' for x in s.split()]
o('P','reviewed: works on route.request(); page never emits request events',*R('Request','url method headers postData postDataJSON resourceType isNavigationRequest'))
o('P','reviewed: page.waitForEvent() works; page.on() never fires','Page.event:download','Page.event:filechooser')
o('P','reviewed: works with a path and fullPage; throws with no arguments; clip, mask, style, type ignored or broken','Page.screenshot')
o('P','reviewed: key names work, physical codes such as KeyA throw','Keyboard.down')
o('P','reviewed: handle comes only from page.addStyleTag()','JSHandle.evaluate','JSHandle.dispose')
o('P','reviewed: cookies and localStorage work; indexedDB is not captured','BrowserContext.storageState')
o('P','reviewed: closes its pages; no close event','BrowserContext.close')
o('P','read from source, not run: clears by name, domain and path; probe setup needs addCookies','BrowserContext.clearCookies')
o('P','fixture exists, but most of its methods are missing','Fixture.context','Fixture.browser')
o('P','reviewed: selects projects and labels results; testInfo.project is missing','TestProject.name')
o('S','reviewed: works; the first check also used >>','SelectorEngine.css-has-text')
o('S','reviewed: works','CLI.--project','TestProject.grep','TestProject.grepInvert')
for n in 'click dblclick hover fill focus check uncheck press type selectOption setInputFiles dispatchEvent getAttribute innerText textContent inputValue'.split():
    u='Page.'+n
    if st[u]!='M': why[u]='always strict: throws when the selector matches more than one element, where Playwright uses the first. '+why.get(u,''); st[u]='P'
o('P','reviewed: RegExp and function work; a string is compared exactly, so globs such as **/b time out','Page.waitForURL')
o('P','reviewed: options or tag objects throw','TestType.()','TestType.skip','TestType.describe')
o('S','reviewed: works, also inside a describe','TestType.use')
o('P','always strict, even when the option is off','BrowserContextOptions.strictSelectors')
o('M','accepted without error and has no effect','BrowserContextOptions.logger')
ig='accepted without error and has no effect'
o('M',ig,*R('UseOption','bypassCSP ignoreHTTPSErrors acceptDownloads serviceWorkers clientCertificates locateOnlyVisible channel browserName reuseContext launchOptions proxy connectOptions'))
o('M',ig,*R('TestConfig','metadata name outputDir preserveOutput quiet reportSlowTests respectGitIgnore retryStrategy snapshotDir snapshotPathTemplate tag updateSnapshots updateSourceMethod ignoreSnapshots failOnFlakyTests captureGitInfo build reporter tsconfig shard'))
o('M',ig,*R('TestProject','teardown outputDir snapshotDir snapshotPathTemplate ignoreSnapshots respectGitIgnore workers'))
o('P','the fixture value is right; the page is not emulated as mobile','UseOption.isMobile')
sig=[u for u,v in g.items() if st[u]=='P' and not why[u].startswith('re') and {k.split('#')[-1] for k,d in v if d['s']!='pass'}=={'signal'}]
# No entry point exists, so these follow from a missing parent API.
derived={'Page':'event:dialogclosed cancelPickLocator hideHighlight pickLocator','BrowserContext':'removeAllListeners event:backgroundpage event:close','Browser':'removeAllListeners bind unbind [Symbol.asyncDispose]','CDPSession':'event:close','WebSocketRoute':'[Symbol.asyncDispose]','BrowserServer':'event:close close kill process wsEndpoint [Symbol.asyncDispose]','Debugger':'event:pausedstatechanged','WebMCP':'callTool','Suite':'allTests entries project titlePath','TestCase':'ok outcome titlePath','TestRun':'exclude fail fixme mode skip skipSharding','TestStep':'titlePath','ExpectMatcherUtils':'matcherHint printDiffOrStringify printExpected printReceived printWithType diff stringify','TestProject':'webServer default','ConnectOverCDPOptions':'headers slowMo isLocal noDefaults artifactsDir'}
for c,ns in derived.items():
    for n in ns.split(): st[f'{c}.{n}']='M'; why[f'{c}.{n}']='derived, not run: no entry point or not read by the code'
def area(u):
    c=u.split('.')[0]
    if c in('GenericAssertions','AsymmetricMatchers','Expect','LocatorAssertions','PageAssertions','APIResponseAssertions','SnapshotAssertions','ExpectMatcherUtils'):return 'Assertions'
    if c in('TestType','TestInfo','TestStepInfo','WorkerInfo','Fixture','Isolation'):return 'Test declarations, testInfo, fixtures'
    if c in('UseOption','TestConfig','TestProject','Loader'):return 'Config, projects, `use` options, loading'
    if c in('CLI','Reporter','Suite','TestCase','TestRun','TestStep'):return 'CLI and reporters'
    if c in('Locator','FrameLocator','SelectorEngine','Selectors'):return 'Locators and selectors'
    if c in('Page','Keyboard','Mouse','Touchscreen','Dialog','ConsoleMessage','Download','FileChooser','Clock','WebStorage','Coverage','Screencast','WebMCP','Video','Worker'):return 'Page and page objects'
    if c in('Frame','ElementHandle','JSHandle'):return 'Frames and handles'
    if c in('Request','Response','Route','WebSocket','WebSocketRoute','APIRequest','APIRequestContext','APIResponse'):return 'Network and API requests'
    return 'Context, browser, launch'
if __name__=='__main__':
    C=collections.Counter(st.values()); print(len(st),C,'signal-only partial',len(sig), 'derived',sum(len(x.split()) for x in derived.values()))
    a=collections.defaultdict(collections.Counter)
    for u,s in st.items(): a[area(u)][s]+=1
    for k,v in a.items(): print(k,dict(v),sum(v.values()))
    print(why.get('Page.waitForSelector'),st.get('Page.waitForSelector'),st['Page.$'], [u for u in st if st[u]=='P' and u.startswith('TestType')])
    print('supported:',' '.join(u for u in st if st[u]=='S' and area(u) in('Config, projects, `use` options, loading','Context, browser, launch','CLI and reporters')))
