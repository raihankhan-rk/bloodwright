import type { A11yReport, ConsoleReport, Cookie, LcpReport, MemoryReport, NetworkReport } from './devtools.js';
import type { LaunchOptions } from './direct.js';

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

export interface OpenOptions extends SessionOptions,
  Pick<LaunchOptions, 'engine' | 'executablePath' | 'cdpUrl' | 'headless' | 'lowMemory' | 'timeout'> {
  url: string;
  /** Record console messages, issues, and network traffic from before the first navigation. */
  capture?: boolean;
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
}

type SessionPage = PageInfo & { session: string };

export class SessionManager {
  open(options: OpenOptions): Promise<SessionPage>;
  snapshot(options?: SessionOptions & { diff?: boolean; interactive?: boolean }): Promise<SessionSnapshot>;
  click(options: TargetOptions): Promise<void>;
  fill(options: TargetOptions & { value: string }): Promise<void>;
  type(options: TargetOptions & { text: string }): Promise<void>;
  press(options: TimedOptions & { target?: string; key: string }): Promise<void>;
  hover(options: TargetOptions): Promise<void>;
  select(options: TargetOptions & { value: string }): Promise<string[]>;
  text(options?: TimedOptions & { target?: string }): Promise<{ text: string }>;
  eval(options: SessionOptions & { expression: string }): Promise<{ value: unknown }>;
  screenshot(options?: TimedOptions & { path?: string; fullPage?: boolean }): Promise<{ path: string } | { base64: string }>;
  back(options?: TimedOptions): Promise<SessionPage>;
  forward(options?: TimedOptions): Promise<SessionPage>;
  reload(options?: TimedOptions): Promise<SessionPage>;
  tabs(options?: SessionOptions): Promise<{ session: string; tabs: (PageInfo & { active: boolean })[] }>;
  newTab(options?: TimedOptions & { url?: string }): Promise<SessionPage>;
  switchTab(options: SessionOptions & { index: number }): Promise<SessionPage>;
  closeTab(options?: SessionOptions & { index?: number }): Promise<{ session: string; tabIndex: number }>;
  wait(options: TimedOptions & { target: number | string }): Promise<void>;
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
