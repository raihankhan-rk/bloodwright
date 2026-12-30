import type { A11yReport, ConsoleReport, Cookie, LcpReport, MemoryReport, NetworkReport } from './devtools.js';
import type { LaunchOptions } from './direct.js';
import type { SnapshotBudget } from './snapshot.js';

export interface SessionOptions {
  session?: string;
  signal?: AbortSignal;
}

interface TimedOptions extends SessionOptions {
  timeout?: number;
}

interface TargetOptions extends TimedOptions {
  target: string;
}

export interface SnapshotOptions extends SnapshotBudget {
  selector?: string;
  viewportOnly?: boolean;
}

export interface FusedSnapshotOptions extends SnapshotOptions {
  snapshot?: 'full' | 'diff';
}

export interface OpenOptions extends SessionOptions, FusedSnapshotOptions,
  Pick<LaunchOptions, 'engine' | 'executablePath' | 'cdpUrl' | 'headless' | 'lowMemory' | 'timeout' | 'profile'> {
  url: string;
  /** Record console messages, issues, and network traffic from before the first navigation. */
  capture?: boolean;
  blockMedia?: boolean;
  maxTabs?: number;
}

export interface PageInfo {
  url: string;
  title: string;
  tabIndex: number;
}

export interface SessionSnapshot {
  session: string;
  url: string;
  title: string;
  text: string;
  isDiff: boolean;
  changed: boolean;
  refsCount: number;
  truncated: boolean;
  totalNodes: number;
}

type SessionPage = PageInfo & { session: string };
type Observation = { snapshot: SessionSnapshot; snapshotError?: undefined }
  | { snapshot?: undefined; snapshotError: string };
type PressOptions = TimedOptions & { target?: string; key: string };
type FillOptions = TargetOptions & { value: string };
type ClickOptions = TargetOptions & { force?: boolean };
type TypeOptions = TargetOptions & { text: string };
type WaitOptions = TimedOptions & { target: number | string };
type SelectObservation = Observation & { values: string[] };

interface Mutation<Options, Plain = void, Fused = Observation> {
  (options: Options & FusedSnapshotOptions & Required<Pick<FusedSnapshotOptions, 'snapshot'>>): Promise<Fused>;
  (options: Options & FusedSnapshotOptions & { snapshot?: undefined }): Promise<Plain>;
  (options: Options & FusedSnapshotOptions): Promise<Plain | Fused>;
}

type Navigation = Mutation<TimedOptions, SessionPage, SessionPage & Observation>
  & ((options?: undefined) => Promise<SessionPage>);

type Step<Action, Options> = { action: Action } & Omit<Options, keyof SessionOptions>;
export type BatchStep =
  | Step<'open', OpenOptions>
  | Step<'click', ClickOptions & FusedSnapshotOptions>
  | Step<'hover', TargetOptions & FusedSnapshotOptions>
  | Step<'fill' | 'select', FillOptions & FusedSnapshotOptions>
  | Step<'type', TypeOptions & FusedSnapshotOptions>
  | Step<'press', PressOptions & FusedSnapshotOptions>
  | Step<'back' | 'forward' | 'reload', TimedOptions & FusedSnapshotOptions>
  | Step<'wait', WaitOptions>;

export interface BatchOptions extends FusedSnapshotOptions {
  steps: readonly BatchStep[];
  stopOnError?: boolean;
  timeout?: number;
}

export interface BatchError {
  stepIndex: number;
  action: string;
  error: string;
}

interface BatchSuccess {
  stepsCompleted: number;
  results: (SessionPage | Observation | string[] | BatchError | null)[];
  snapshot?: SessionSnapshot;
  snapshotError?: string;
}

export type BatchResult = BatchSuccess & (BatchError | { error?: never });

export class SessionManager {
  constructor(options?: { profileDir?: string; maxTabs?: number; idleTimeoutMs?: number; driver?: 'direct' | 'playwright' });
  /** Launch a browser ahead of the first `open` with matching launch options. */
  warm(options?: Pick<LaunchOptions, 'engine' | 'executablePath' | 'cdpUrl' | 'headless' | 'lowMemory' | 'timeout'>): void;
  open: Mutation<OpenOptions, SessionPage, SessionPage & Observation>;
  snapshot(options?: SessionOptions & SnapshotOptions & { diff?: boolean }): Promise<SessionSnapshot>;
  click: Mutation<ClickOptions>;
  fill: Mutation<FillOptions>;
  type: Mutation<TypeOptions>;
  press: Mutation<PressOptions>;
  hover: Mutation<TargetOptions>;
  select: Mutation<FillOptions, string[], SelectObservation>;
  batch(session: string | undefined, options: BatchOptions, signal?: AbortSignal): Promise<BatchResult>;
  text(options?: TimedOptions & { target?: string }): Promise<{ text: string }>;
  eval(options: SessionOptions & { expression: string }): Promise<{ value: unknown }>;
  screenshot(options?: TimedOptions & { path?: string; fullPage?: boolean }): Promise<{ path: string } | { base64: string }>;
  back: Navigation;
  forward: Navigation;
  reload: Navigation;
  tabs(options?: SessionOptions): Promise<{ session: string; tabs: (PageInfo & { active: boolean })[] }>;
  newTab(options?: TimedOptions & { url?: string }): Promise<SessionPage>;
  switchTab(options: SessionOptions & { index: number }): Promise<SessionPage>;
  closeTab(options?: SessionOptions & { index?: number }): Promise<{ session: string; tabIndex: number }>;
  wait(options: WaitOptions): Promise<void>;
  console(options?: SessionOptions & { clear?: boolean }): Promise<ConsoleReport & { session: string }>;
  network(options?: SessionOptions & { clear?: boolean }): Promise<NetworkReport & { session: string }>;
  cookies(options?: SessionOptions & { all?: boolean; clear?: boolean }): Promise<{ session: string; cookies: Cookie[] }>;
  perf(options?: SessionOptions): Promise<LcpReport & { session: string }>;
  a11y(options?: SessionOptions): Promise<A11yReport & { session: string }>;
  memory(options?: SessionOptions): Promise<MemoryReport & { session: string }>;
  heapSnapshot(options: SessionOptions & { path: string }): Promise<{ path: string }>;
  traceStart(options?: SessionOptions): Promise<void>;
  traceStop(options: SessionOptions & { path: string }): Promise<{ path: string }>;
  listSessions(): string[];
  status(options?: SessionOptions): Promise<{
    session: string; open: boolean; tabs: number; url: string | null; title: string | null; tabIndex: number | null;
  }>;
  close(options?: SessionOptions): Promise<{ session: string; closed: boolean }>;
  closeAll(): Promise<void>;
}
