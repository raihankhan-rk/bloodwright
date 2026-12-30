import { readFile } from 'node:fs/promises';
import nodeModule from 'node:module';
import { extname } from 'node:path';

const runner = new URL('./runner.js', import.meta.url).href;
const configLoader = new URL('./runner-config.js', import.meta.url).href;
const extensions = ['.ts', '.mts', '.js', '.mjs', '/index.ts', '/index.js'];
let active = false;

export function initialize({ port }) {
  port.on('message', enabled => {
    active = enabled;
    port.postMessage(enabled);
  });
}

export async function resolve(specifier, context, nextResolve) {
  if (active && (specifier === '@playwright/test' || specifier === 'bloodwright-core/test')) {
    return { url: runner, shortCircuit: true };
  }
  if (active && /^\.\.?\//.test(specifier) && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier, context.parentURL);
    if (!extname(url.pathname)) {
      try { return await nextResolve(specifier, context); }
      catch (error) {
        const missing = new Set(['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT']);
        if (!missing.has(error.code)) throw error;
        for (const extension of extensions) {
          const candidate = new URL(url);
          candidate.pathname = candidate.pathname.replace(/\/$/, '') + extension;
          try { return await nextResolve(candidate.href, context); }
          catch (cause) { if (!missing.has(cause.code)) throw cause; }
        }
        throw error;
      }
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (active && url.startsWith('file:') && /\.(?:ts|mts)$/.test(new URL(url).pathname)) {
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major === 22 && minor < 7) throw new Error('TypeScript specs require Node.js 22.7 or later');
    const source = await readFile(new URL(url), 'utf8');
    if (nodeModule.stripTypeScriptTypes) {
      let javascript;
      try {
        javascript = nodeModule.stripTypeScriptTypes(source);
      } catch (error) {
        if (error.code !== 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX') throw error;
        javascript = nodeModule.stripTypeScriptTypes(source, { mode: 'transform', sourceMap: true, sourceUrl: url });
      }
      return { format: 'module', source: javascript, shortCircuit: true };
    }
    return { format: 'module-typescript', source, shortCircuit: true };
  }
  const result = await nextLoad(url, context);
  if (url === active?.config && result.format === 'commonjs') {
    return { format: 'module', shortCircuit: true, source:
      'import { loadCommonJSConfig } from ' + JSON.stringify(configLoader) + ';'
      + 'import { fileURLToPath } from "node:url"; export default loadCommonJSConfig(fileURLToPath(import.meta.url));' };
  }
  return result;
}
