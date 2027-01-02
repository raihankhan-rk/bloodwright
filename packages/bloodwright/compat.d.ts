import type { Browser, BrowserType } from 'playwright';
import type { LaunchOptions } from './direct.js';

export * from 'playwright';
export { CDPClient, connectDirect, launchDirect } from './direct.js';
export type { ConnectOptions, LaunchOptions } from './direct.js';

export type PlaywrightLaunchOptions = Omit<LaunchOptions, 'profile' | 'engine'> & {
  /** Chromium by default; set 'blood' to run Blood Browser, or 'auto' to prefer it when it is installed. */
  engine?: LaunchOptions['engine'];
  slowMo?: number;
  headers?: Record<string, string>;
  proxy?: { server: string; bypass?: string; username?: string; password?: string };
  downloadsPath?: string;
};

export const chromium: Omit<BrowserType, 'launch'> & {
  launch(options?: PlaywrightLaunchOptions): Promise<Browser>;
};
