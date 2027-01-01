export interface ConsoleMessage {
  level: string;
  source: string;
  text: string;
  url?: string;
  line?: number;
}
export interface ConsoleReport {
  messages: ConsoleMessage[];
  /** CDP domains the browser rejected. */
  unsupported: string[];
}
export interface NetworkRequest {
  url: string;
  method: string;
  type?: string;
  status?: number;
  failure?: string;
  /** Lowercase names; includes Cookie and Set-Cookie. */
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  blockedCookies: { name?: string; line?: string; reasons: string[] }[];
}
export interface NetworkReport {
  requests: NetworkRequest[];
  unsupported: string[];
}
export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}
export interface Issue {
  rule: string;
  element?: string | null;
  message: string;
}
export interface LcpReport {
  supported: boolean;
  lcp: {
    time: number; ttfb: number; loadDelay: number; loadDuration: number; renderDelay: number;
    size: number; element: string | null; url: string | null;
  } | null;
  issues: Issue[];
}
export interface A11yReport {
  text: string;
  issues: Issue[];
}
export interface MemoryReport {
  jsHeapUsedBytes: number;
  jsHeapTotalBytes: number;
  domNodes: number;
  documents: number;
  eventListeners: number;
}
export interface DevTools {
  /** Starts recording console messages, issues, and network traffic. */
  capture(): Promise<void>;
  console(options?: { clear?: boolean }): Promise<ConsoleReport>;
  /** `clear` keeps requests that are still in flight. */
  network(options?: { clear?: boolean }): Promise<NetworkReport>;
  /** Cookies for the current page, or every cookie in its browser context with `all`. */
  cookies(options?: { all?: boolean }): Promise<Cookie[]>;
  /** Deletes the current page's cookies, or every cookie in its browser context with `all`, and returns them. */
  clearCookies(options?: { all?: boolean }): Promise<Cookie[]>;
  lcp(): Promise<LcpReport>;
  a11y(): Promise<A11yReport>;
  memory(): Promise<MemoryReport>;
  heapSnapshot(path: string): Promise<{ path: string }>;
  startTrace(): Promise<void>;
  stopTrace(path: string): Promise<{ path: string }>;
  detach(): Promise<void>;
}

/** Accepts a Playwright Chromium page or a lightweight runner page. */
export function attachDevTools(page: object): Promise<DevTools>;
