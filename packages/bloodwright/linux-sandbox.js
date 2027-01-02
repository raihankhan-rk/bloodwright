import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const helpers = [
  '/opt/google/chrome/chrome-sandbox', '/opt/microsoft/msedge/msedge-sandbox',
  '/opt/brave.com/brave/chrome-sandbox', '/usr/lib/chromium/chrome-sandbox',
];
// CAP_SETGID, CAP_SETUID, CAP_SYS_CHROOT and CAP_SYS_ADMIN, which containers often take away even from setuid programs.
const helperCapabilities = [6n, 7n, 18n, 21n].reduce((mask, bit) => mask | 1n << bit, 0n);

function read(path) {
  try { return readFileSync(path, 'utf8').trim(); } catch { return ''; }
}

/** Ubuntu and some hardened kernels let only approved programs create the user namespaces that Chrome's sandbox prefers. */
function restricted() {
  return process.platform === 'linux' && (read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns') === '1'
    || read('/proc/sys/kernel/unprivileged_userns_clone') === '0' || read('/proc/sys/user/max_user_namespaces') === '0');
}

export function canRunHelper(status = read('/proc/self/status')) {
  const bounding = /^CapBnd:\s*([0-9a-f]+)$/mi.exec(status)?.[1];
  return /^NoNewPrivs:\s*0$/m.test(status) && bounding !== undefined
    && (BigInt('0x' + bounding) & helperCapabilities) === helperCapabilities;
}

/** A root-owned setuid program that nobody else can change, as Chrome requires. */
function isHelper(path) {
  try {
    const { mode, uid } = statSync(path);
    return uid === 0 && (mode & 0o4001) === 0o4001 && (mode & 0o022) === 0;
  } catch {
    return false;
  }
}

/** An installed browser's setuid sandbox helper. Any Chromium build can use it: `CHROME_DEVEL_SANDBOX` is Chromium's own setting for that. */
function findHelper(env) {
  const configured = env.CHROME_DEVEL_SANDBOX;
  const candidates = configured === undefined ? helpers : [configured];
  return canRunHelper() ? candidates.find(isHelper) : undefined;
}

function sandboxed({ chromiumSandbox, args = [] }) {
  return chromiumSandbox !== false && !args.some(arg => arg === '--no-sandbox' || arg === '--disable-setuid-sandbox');
}

/** Whether `chrome-headless-shell`, which no system approves by default, would exit at launch because it cannot start its sandbox. */
export function shellSandboxBlocked(options) {
  return sandboxed(options) && restricted() && !findHelper({ ...process.env, ...options.env });
}

/** What `chrome-headless-shell` needs to keep its sandbox on a system that blocks user namespaces. */
export function shellSandbox(executablePath, options) {
  if (basename(executablePath) !== 'chrome-headless-shell' || !sandboxed(options) || !restricted()) return { args: [], env: {} };
  const helper = findHelper({ ...process.env, ...options.env });
  // Without the switch, Chrome tries a namespace first and exits when it is refused.
  return helper ? { args: ['--disable-namespace-sandbox'], env: { CHROME_DEVEL_SANDBOX: helper } } : { args: [], env: {} };
}

export const sandboxHelp = 'This system blocks the browser\'s sandbox. Install Google Chrome, whose sandbox helper Bloodwright can use, '
  + 'or set `chromiumSandbox: false` if you trust every page you open.';
