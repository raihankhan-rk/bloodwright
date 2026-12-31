import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export async function saveStorageState(client, browserContextId, pages, { path } = {}) {
  const { cookies } = await client.send('Storage.getCookies', { browserContextId });
  const origins = new Map();
  for (const page of pages) {
    if (page.isClosed() || !/^https?:/.test(page.url())) continue;
    const state = await page.evaluate(() => ({
      origin: location.origin,
      localStorage: Object.entries(localStorage).map(([name, value]) => ({ name, value })),
    }));
    if (state.localStorage.length) origins.set(state.origin, state);
  }
  const state = {
    cookies: cookies.map(({ name, value, domain, path, expires, httpOnly, secure, sameSite, partitionKey }) => ({
      name, value, domain, path, expires, httpOnly, secure, sameSite: sameSite ?? 'Lax',
      ...(partitionKey && { partitionKey: partitionKey.topLevelSite, _crHasCrossSiteAncestor: partitionKey.hasCrossSiteAncestor }),
    })),
    origins: [...origins.values()],
  };
  return writeStorageState(state, { path });
}

export async function writeStorageState(state, { path } = {}) {
  if (path !== undefined) {
    await mkdir(dirname(resolve(path)), { recursive: true });
    await writeFile(path, JSON.stringify(state, null, 2), { mode: 0o600 });
    if (process.platform !== 'win32') await chmod(path, 0o600);
  }
  return state;
}

export async function applyStorageState(client, browserContextId, createPage, state) {
  if (typeof state === 'string') state = JSON.parse(await readFile(state, 'utf8'));
  if (!state || typeof state !== 'object' || Array.isArray(state)
      || state.cookies !== undefined && !Array.isArray(state.cookies)
      || state.origins !== undefined && !Array.isArray(state.origins)) {
    throw new TypeError('Expected storageState with cookies and origins arrays');
  }
  if (state.cookies?.length) {
    const cookies = state.cookies.map(({ partitionKey, _crHasCrossSiteAncestor, ...cookie }) => ({
      ...cookie,
      ...(partitionKey && { partitionKey: { topLevelSite: partitionKey, hasCrossSiteAncestor: _crHasCrossSiteAncestor ?? true } }),
    }));
    await client.send('Storage.setCookies', { browserContextId, cookies });
  }
  if (!state.origins?.length) return;
  const origins = state.origins.map(({ origin, localStorage }) => {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || !Array.isArray(localStorage)) {
      throw new TypeError('Expected an HTTP(S) origin and localStorage array in storageState');
    }
    return { origin: url.origin, localStorage };
  });
  // Seed storage in a temporary page so opening or reloading test pages never reapplies it.
  const page = await createPage();
  try {
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.addInitScript(entries => {
      for (const { origin, localStorage: values } of entries) {
        if (location.origin === origin) for (const { name, value } of values) localStorage.setItem(name, value);
      }
    }, origins);
    for (const { origin } of origins) await page.goto(origin);
  } finally {
    await page.close();
  }
}
