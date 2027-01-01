/* Runs the loader in Node's hooks thread, for versions without `module.registerHooks()`. */
import { importEdges, loadModule, recordImport, redirect, setUpLoader } from './runner-loader.js';

export function initialize({ port }) {
  port.on('message', ({ settings, edges }) => {
    if (settings) setUpLoader(settings);
    port.postMessage(edges ? importEdges() : null);
  });
}

export async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(redirect(specifier, context.parentURL) ?? specifier, context);
  recordImport(result.url, context.parentURL);
  return result;
}

export async function load(url, context, nextLoad) {
  const loaded = loadModule(url);
  // Without a source, Node loads CommonJS through `require()`, which the main thread hooks.
  if (loaded?.format === 'commonjs') return { format: 'commonjs', source: null, shortCircuit: true };
  return loaded ?? nextLoad(url, context);
}
