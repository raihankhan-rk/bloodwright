#!/usr/bin/env bash
# Rebuilds packages/bloodwright/playwright-selectors.js from Playwright's own selector parser and engines.
# Usage: bash scripts/playwright-selectors/build.sh   (needs git, node, npx, python3, network)
set -euo pipefail
version=1.66.1
here=$(cd "$(dirname "$0")" && pwd)
target=$here/../../packages/bloodwright/playwright-selectors.js
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -c advice.detachedHead=false clone -q --depth 1 --branch "v$version" https://github.com/microsoft/playwright "$work/playwright"
packages=$work/playwright/packages
python3 "$here/extract.py" "$packages/injected/src/injectedScript.ts" > "$work/engines.ts"
echo "export { parseSelector, visitAllSelectorParts } from '@isomorphic/selectorParser';" > "$work/parser.ts"
bundle() {
  npx --yes esbuild@0.28.2 "$work/$1.ts" --bundle --minify --charset=ascii --legal-comments=none --log-level=warning \
    "--alias:@isomorphic=$packages/isomorphic" "--alias:@injected=$packages/injected/src" "${@:2}"
}
bundle parser --format=esm --platform=neutral > "$work/parser.js"
bundle engines --format=iife --global-name=bundle > "$work/engines.js"
WORK=$work VERSION=$version node > "$target" <<'NODE'
const { readFileSync } = require('node:fs');
const { WORK, VERSION } = process.env;
const engines = '(() => {' + readFileSync(WORK + '/engines.js', 'utf8').trim() + 'return bundle.engines})()';
const notice = readFileSync(WORK + '/playwright/NOTICE', 'utf8').trim().split('\n').map(line => (' * ' + line).trimEnd()).join('\n');
process.stdout.write(`/**
 * Playwright ${VERSION}'s selector parser and selector engines, from https://github.com/microsoft/playwright.
 * Changed from the original: scripts/playwright-selectors takes the engines out of InjectedScript, lets them run one
 * selector part at a time, and bundles and minifies them.
 *
${notice}
 *
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** An expression for the page that creates the selector engines. */
export const enginesSource = ${JSON.stringify(engines)};
${readFileSync(WORK + '/parser.js', 'utf8')}`);
NODE
