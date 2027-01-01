// Locator, page and API response assertions, with the rules and messages of Playwright 1.66.1
// (https://github.com/microsoft/playwright). Copyright (c) Microsoft Corporation. Licensed under the Apache License, Version 2.0.
import { inspect as describe } from 'node:util';
import { matchesAriaSnapshot, parseAriaSnapshot } from './runner-aria.js';
import { getUtils } from './runner-expect-library.js';
import { isTransientFrameError } from './runner-frames.js';
import { callElement, contextLost, inspectSource, Locator, Page, within } from './runner-page.js';
import { APIResponse } from './runner-request.js';
import { roleUtils } from './runner-role-utils.js';

// Runs in the page. It reports what one element has, and the caller compares.
async function readElement(roles, element, { expression, name, pseudo, useInnerText, checked, indeterminate }, visible, textOf) {
  const oneLine = text => text.replace(/\n/g, '↵').replace(/\t/g, '⇆');
  const trim = (text, length) => text.length > length ? text.slice(0, length - 1) + '…' : text;
  function preview(node) {
    const tag = node.nodeName.toLowerCase();
    const booleans = ['checked', 'selected', 'disabled', 'readonly', 'multiple'];
    const attributes = trim([...node.attributes].filter(item => item.name !== 'style')
      .map(item => !item.value && booleans.includes(item.name) ? ' ' + item.name : ` ${item.name}="${item.value}"`)
      .sort((a, b) => a.length - b.length).join(''), 500);
    if (/^(AREA|BASE|BR|COL|COMMAND|EMBED|HR|IMG|INPUT|KEYGEN|LINK|MENUITEM|META|PARAM|SOURCE|TRACK|WBR)$/.test(node.nodeName)) {
      return oneLine(`<${tag}${attributes}/>`);
    }
    const onlyText = node.childNodes.length <= 5 && [...node.childNodes].every(child => child.nodeType === Node.TEXT_NODE);
    return oneLine(`<${tag}${attributes}>${trim(onlyText ? node.textContent : '…', 50)}</${tag}>`);
  }
  if (Array.isArray(element)) return { count: element.length, previews: element.slice(0, 10).map(preview) };
  const result = received => ({ count: 1, preview: preview(element), received });
  const state = (matches, received) => ({ ...result(received), matches });
  function control() {
    let node = element;
    if (!node.matches('input, textarea, select') && !node.isContentEditable) {
      node = node.closest('button, [role=button], [role=checkbox], [role=radio]') || node;
    }
    if (!node.matches('a, input, textarea, button, select, option, optgroup, [role=link], [role=button], [role=checkbox], [role=radio]')
        && !node.isContentEditable) node = node.closest('label')?.control || node;
    return node;
  }
  const doc = element.ownerDocument;
  switch (expression) {
    case 'preview': return result();
    case 'title': return result(doc.title);
    case 'url': return result(doc.location.href);
    case 'attached': return state(true, 'attached');
    case 'visible': return state(visible(element), visible(element) ? 'visible' : 'hidden');
    case 'disabled': {
      const disabled = roles.getAriaDisabled(control());
      return state(disabled, disabled ? 'disabled' : 'enabled');
    }
    case 'editable': {
      const target = control();
      const disabled = roles.getAriaDisabled(target);
      const readonly = roles.getReadonly(target);
      if (readonly === 'error') {
        return { error: 'Element is not an <input>, <textarea>, <select> or [contenteditable] and does not have a role allowing [aria-readonly]' };
      }
      return state(!disabled && !readonly, disabled ? 'disabled' : readonly ? 'readOnly' : 'editable');
    }
    case 'checked': {
      if (indeterminate && checked !== undefined) return { error: "Can't assert indeterminate and checked at the same time" };
      const received = (indeterminate ? roles.getCheckedAllowMixed : roles.getCheckedWithoutMixed)(control());
      if (received === 'error') return { error: 'Not a checkbox or radio button' };
      return state(indeterminate ? received === 'mixed' : received === (checked !== false),
        received === 'mixed' ? 'mixed' : received ? 'checked' : 'unchecked');
    }
    case 'empty': {
      const empty = !(element.matches('input, textarea') ? element.value : element.textContent?.trim());
      return state(empty, empty ? 'empty' : 'notEmpty');
    }
    case 'focused': {
      const focused = element.getRootNode().activeElement === element && doc.hasFocus();
      return state(focused, focused ? 'focused' : 'inactive');
    }
    case 'attribute present': {
      const present = element.hasAttribute(name);
      return state(present, present ? 'attribute present' : 'attribute not present');
    }
    case 'attribute': return result(element.getAttribute(name));
    case 'class': return result(element.classList.toString());
    case 'css': return result(doc.defaultView.getComputedStyle(element, pseudo ? '::' + pseudo : undefined).getPropertyValue(name));
    case 'id': return result(element.id);
    case 'text': {
      const text = useInnerText ? element.innerText : textOf(element);
      return text === undefined ? { error: 'Unknown expect matcher: to.have.text' } : result(text);
    }
    case 'accessible name': return result(roles.getElementAccessibleNameText(element, false));
    case 'accessible description': return result(roles.getElementAccessibleDescription(element, false).text);
    case 'accessible error message': return result(roles.getElementAccessibleErrorMessage(element));
    case 'role': return result(roles.getAriaRole(element) || '');
    case 'value': {
      const target = control();
      return target.matches('input, textarea, select') ? result(target.value) : { error: 'Not an input element' };
    }
    case 'values': {
      const target = control();
      if (!target.matches('select') || !target.multiple) return { error: 'Not a select element with a multiple attribute' };
      return result([...target.selectedOptions].map(option => option.value));
    }
  }
}

const source = {
  name: '__bwExpect',
  script: `(() => {
    const roles = (${roleUtils})();
    const readElement = (...args) => (${readElement})(roles, ...args);
    const inspect = ${inspectSource};
    return args => inspect({ ...args, readElement });
  })()`,
};

// Runs in the page's own world, where its properties are.
function readProperty(element, { path, expected }) {
  function equals(a, b) {
    if (a === b) return true;
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      if (a.constructor !== b.constructor) return false;
      if (Array.isArray(a)) return a.length === b.length && a.every((item, index) => equals(item, b[index]));
      if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags;
      if (a.valueOf !== Object.prototype.valueOf) return a.valueOf() === b.valueOf();
      if (a.toString !== Object.prototype.toString) return a.toString() === b.toString();
      const keys = Object.keys(a);
      return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equals(a[key], b[key]));
    }
    return Number.isNaN(a) && Number.isNaN(b);
  }
  const keys = path.split('.');
  const last = keys.pop();
  let target = element;
  for (const key of keys) {
    if (typeof target !== 'object' || !(key in target)) return { matches: false };
    target = target[key];
  }
  return { received: target[last], matches: equals(target[last], expected) };
}

const normalize = text => text.replace(/[\u200b\u00ad]/g, '').trim().replace(/\s+/g, ' ');

function textMatcher(expected, { ignoreCase, whitespace, substring } = {}) {
  if (expected instanceof RegExp || typeof expected !== 'string') {
    const flags = new Set(expected.flags);
    if (ignoreCase === false) flags.delete('i');
    if (ignoreCase) flags.add('i');
    const pattern = new RegExp(expected.source, [...flags].join(''));
    return text => {
      pattern.lastIndex = 0;
      return pattern.test(text);
    };
  }
  const clean = text => {
    if (whitespace) text = normalize(text);
    return ignoreCase ? text.toLocaleLowerCase() : text;
  };
  const wanted = clean(expected);
  return substring ? text => clean(text).includes(wanted) : text => clean(text) === wanted;
}

function matchSequence(matchers, received) {
  let index = 0;
  for (const text of received) if (index < matchers.length && matchers[index](text)) index++;
  return index === matchers.length;
}

const hasClasses = expected => {
  const names = expected.split(/\s+/).filter(Boolean);
  return received => {
    const classes = received.split(/\s+/);
    return names.every(name => classes.includes(name));
  };
};

// Groups the lines that repeat while an assertion retries.
function compressLog(log) {
  const lines = [];
  for (let start = 0; start < log.length;) {
    let count = 1, length = 1;
    for (let size = 1; start + size * 2 <= log.length; size++) {
      let repeats = 1;
      while (start + size * (repeats + 1) <= log.length
        && Array.from({ length: size }, (_, i) => i).every(i => log[start + i] === log[start + size * repeats + i])) repeats++;
      if (repeats > 1 && repeats * size > count * length) { count = repeats; length = size; }
    }
    for (let i = 0; i < length; i++) {
      const line = log[start + i];
      const indent = '  ' + line.match(/^\s*/)[0];
      const prefix = count + ' × ';
      lines.push(indent + (count === 1 ? '- ' : i ? ' '.repeat(prefix.length - 2) + '- ' : prefix) + line.trim());
    }
    start += length * count;
  }
  return lines;
}

const abortMessage = ({ reason }) => {
  const detail = reason instanceof Error ? reason.message : String(reason ?? '');
  return detail && ': ' + detail;
};

// Looks at the page until the answer is the wanted one. `read` gives { matches, received, line } or { missing } or { error }.
async function retry(state, receiver, matcherName, { timeout = state.timeout, signal: userSignal } = {}, read) {
  const isNot = Boolean(state.isNot);
  const page = receiver instanceof Page ? receiver : receiver.page;
  const scope = page.getScope();
  const target = receiver instanceof Locator ? receiver.toString() : '';
  if (userSignal?.aborted) return { matches: isNot, timeout, errorMessage: 'Error: The assertion was aborted' + abortMessage(userSignal) };
  const signals = [scope?.signal, userSignal].filter(Boolean);
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  const deadline = timeout ? performance.now() + timeout : Infinity;
  const lines = [];
  let last;
  const finish = details => {
    const log = [(state.title || `Expect "${state.isSoft ? 'soft ' : ''}${isNot ? 'not ' : ''}${matcherName}"`) + (target && ' ' + target)
      + (timeout ? ` with timeout ${timeout}ms` : ''), ...target ? ['waiting for ' + target] : [], ...lines, ...details.note ? [details.note] : []];
    return { matches: isNot, received: last?.received, timeout, log: compressLog(log),
      errorMessage: last?.missing ? 'Error: element(s) not found' : undefined, ...details };
  };
  return page.trackStep('expect(' + (target ? 'locator' : 'page') + ').' + matcherName + '()', async () => {
    for (let interval = 0;; interval = Math.min(100, Math.max(8, interval * 2))) {
      try {
        if (interval) await within(new Promise(() => {}), Math.min(interval, deadline - performance.now()), signal);
        if (interval && performance.now() >= deadline) return finish({ timedOut: true });
        // As in Playwright, the first look gets an answer even with a tiny timeout. A page that hangs still ends the wait.
        const limit = interval ? deadline - performance.now() : Math.max(1_000, deadline - performance.now());
        const result = await (limit === Infinity && !signal ? read() : within(read(), Math.min(limit, 2 ** 31 - 1), signal));
        if (!result) return finish({ timedOut: true });
        if (result.error) return finish({ errorMessage: 'Error: ' + result.error, received: undefined });
        if (!result.missing && result.matches !== isNot) return { matches: !isNot };
        last = result;
        if (result.line) lines.push('  locator resolved to ' + result.line);
        if (!result.missing && !Array.isArray(result.received)) lines.push(`  unexpected value "${result.received}"`);
      } catch (error) {
        if (scope?.finished) return { matches: !isNot };
        scope?.signal?.throwIfAborted();
        if (userSignal?.aborted) return finish({ note: 'operation was aborted' + abortMessage(userSignal) });
        const replaced = contextLost.test(error.message) || isTransientFrameError(error);
        if (!replaced || page.isClosed()) return finish({ errorMessage: 'Error: ' + error.message.split('\n    at ')[0].replace(/^Error: /, '') });
      }
    }
  });
}

const root = [{ kind: 'css', query: ':root' }];

/** What one element, or the page, has for an expression. */
async function readOne(receiver, value, compare = result => result.matches) {
  const locator = receiver instanceof Locator;
  const result = await (locator ? receiver.page : receiver).inspect(
    { selectors: locator ? receiver.selectors : root, operation: 'expect', value }, { source, userGesture: false });
  if (result.error) return result;
  if (result.count > 1) return { error: strictMessage(receiver, result) };
  if (!result.count) return { missing: true };
  return { matches: result.received !== null && compare(result), received: result.received, line: result.preview };
}

const strictMessage = (locator, { count, previews = [] }) => `strict mode violation: ${String(locator).split('.contentFrame().').at(-1)} resolved to ${count} elements:`
  + previews.map((preview, index) => `\n    ${index + 1}) ${preview}`).join('') + (previews.length < count ? '\n    ...' : '') + '\n';

const elementCount = count => count + ' element' + (count === 1 ? '' : 's');

async function readAll(locator, value, compare) {
  const received = await locator.page.inspect({ selectors: locator.selectors, operation: 'expect-all', value }, { source, userGesture: false });
  return { received, matches: compare(received), line: elementCount(received.length) };
}

async function readJSProperty(locator, path, expected) {
  const { objectId, sessionId, value: count } = await locator.page.inspect({ selectors: locator.selectors, operation: 'element' },
    { returnByValue: false, userGesture: false });
  if (!objectId) return count ? readOne(locator, { expression: 'preview' }) : { missing: true };
  try {
    const result = await callElement(locator.page, objectId, readProperty, { path, expected }, sessionId);
    return { ...result, line: (await readOne(locator, { expression: 'preview' })).line };
  } finally {
    await locator.page.release(objectId, sessionId);
  }
}

function checkReceiver(receiver, type, matcherName) {
  if (receiver instanceof type) return;
  const received = receiver !== null && typeof receiver === 'object'
    ? receiver.constructor?.name + ' ' + describe(receiver) : String(receiver);
  throw new Error(`${matcherName} can be only used with ${type.name} object, was called with ${received}`);
}

function formatMessage(state, { matcherName, expectation, receiver, target, expected, received, diff, timedOut, timeout, errorMessage, log }) {
  const utils = getUtils();
  const diffLines = diff?.split('\n');
  if (diffLines?.length === 2) [expected, received, diff] = [...diffLines, undefined];
  const pad = !errorMessage && expected?.startsWith('Expected:') && (!received || received.startsWith('Received:')) ? ' ' : '';
  return utils.DIM_COLOR('expect(') + utils.RECEIVED_COLOR(receiver ?? (target ? 'locator' : 'page'))
    + utils.DIM_COLOR(')' + (state.promise ? '.' + state.promise : '') + (state.isNot ? '.not' : '') + '.') + matcherName
    + utils.DIM_COLOR('(') + utils.EXPECTED_COLOR(expectation) + utils.DIM_COLOR(')') + ' failed\n\n'
    + (target ? `Locator: ${pad}${target}\n` : '')
    + (expected ? expected + '\n' : '')
    + (received ? received + '\n' : '')
    + (timedOut && timeout ? `Timeout: ${pad}${timeout}ms\n` : '')
    + (diff ? diff + '\n' : '')
    + (errorMessage ? errorMessage + (errorMessage.endsWith('\n') ? '' : '\n') : '')
    + (log?.some(Boolean) ? `\nCall log:\n${utils.DIM_COLOR(log.join('\n'))}\n` : '');
}

function report(state, receiver, matcherName, expected, expectation, result, print) {
  const pass = result.matches;
  if (pass === !state.isNot) return { name: matcherName, pass, expected, message: () => '' };
  const target = receiver instanceof Locator ? receiver.toString() : undefined;
  return {
    name: matcherName, pass, expected, actual: result.received, log: result.log, timeout: result.timedOut ? result.timeout : undefined,
    message: () => formatMessage(state, { ...result, received: undefined, matcherName, expectation, target, ...print(getUtils(), pass) }),
  };
}

/** A state that an element is in or not, such as visible. */
async function expectState(state, receiver, matcherName, options, { expected, argument = '', value, missing, negate = false }) {
  checkReceiver(receiver, Locator, matcherName);
  const isNot = Boolean(state.isNot);
  const result = await retry(state, receiver, matcherName, options, async () => {
    const found = await readOne(receiver, value, ({ matches }) => matches !== negate);
    // A state that also holds, or is absent, without an element.
    if (found.missing && missing !== undefined && missing !== isNot) return { matches: missing };
    return found;
  });
  return report(state, receiver, matcherName, expected, argument, result, (_utils, pass) => ({
    expected: `Expected: ${pass ? 'not ' : ''}${expected}`,
    received: result.errorMessage ? '' : `Received: ${pass ? expected : result.received}`,
  }));
}

/** One text of an element or the page, such as its value. */
async function expectText(state, receiver, matcherName, expected, options, { value, rules, matcher, type = Locator }) {
  checkReceiver(receiver, type, matcherName);
  if (typeof expected !== 'string' && typeof expected?.test !== 'function') {
    const utils = getUtils();
    const errorMessage = `Error: ${utils.EXPECTED_COLOR('expected')} value must be a string or regular expression\n`
      + utils.printWithType('Expected', expected, utils.printExpected);
    const target = receiver instanceof Locator ? receiver.toString() : undefined;
    throw new Error(formatMessage(state, { matcherName, expectation: 'expected', target, errorMessage }));
  }
  matcher ??= textMatcher(expected, rules);
  const result = await retry(state, receiver, matcherName, options, () => readOne(receiver, value, ({ received }) => matcher(received)));
  return report(state, receiver, matcherName, expected, 'expected', result, (utils, pass) => {
    const isText = typeof expected === 'string';
    const expectedLabel = 'Expected' + (isText ? rules?.substring ? ' substring' : '' : ' pattern');
    const receivedLabel = 'Received' + (isText && !rules?.substring ? '' : ' string');
    const received = result.received || '';
    if (pass) {
      const found = isText ? { index: received.indexOf(expected), length: expected.length }
        : (match => ({ index: match?.index ?? -1, length: match?.[0].length }))(expected.exec?.(received));
      return { expected: `${expectedLabel}: not ${utils.printExpected(expected)}`,
        received: result.errorMessage ? undefined : `${receivedLabel}: ${printPart(utils, received, found)}` };
    }
    if (result.errorMessage) return { expected: `${expectedLabel}: ${utils.printExpected(expected)}` };
    return { diff: utils.printDiffOrStringify(expected, received, expectedLabel, receivedLabel, false) };
  });
}

function printPart(utils, text, { index, length }) {
  if (index === -1) return utils.printReceived(text);
  const escape = value => value.replace(/"|\\/g, '\\$&');
  return utils.RECEIVED_COLOR('"' + escape(text.slice(0, index)) + utils.INVERTED_COLOR(escape(text.slice(index, index + length)))
    + escape(text.slice(index + length)) + '"');
}

/** A value, such as a count or the texts of several elements. */
async function expectValue(state, receiver, matcherName, expected, options, read) {
  checkReceiver(receiver, Locator, matcherName);
  const result = await retry(state, receiver, matcherName, options, read);
  return report(state, receiver, matcherName, expected, 'expected', result, (utils, pass) => {
    if (pass) return { expected: `Expected: not ${utils.printExpected(expected)}`, received: result.errorMessage ? '' : `Received: ${utils.printReceived(result.received)}` };
    if (result.errorMessage) return { expected: `Expected: ${utils.printExpected(expected)}` };
    const { received } = result;
    const wanted = Array.isArray(expected) && Array.isArray(received)
      ? expected.map((item, index) => item instanceof RegExp && new RegExp(item).test(received[index]) ? received[index] : item) : expected;
    return { diff: utils.printDiffOrStringify(wanted, received, 'Expected', 'Received', false) };
  });
}

function expectList(state, locator, matcherName, expected, options, value, toMatcher, exactLength) {
  return expectValue(state, locator, matcherName, expected, options, () => {
    const matchers = expected.map(toMatcher);
    return readAll(locator, value, received => (!exactLength || received.length === matchers.length) && matchSequence(matchers, received));
  });
}

const textAssertion = (matcherName, expression, whitespace) => function (locator, expected, options = {}) {
  return expectText(this, locator, matcherName, expected, options, { value: { expression }, rules: { ignoreCase: options.ignoreCase, whitespace } });
};

const elementText = (matcherName, substring) => function (locator, expected, options = {}) {
  const value = { expression: 'text', useInnerText: options.useInnerText };
  const rules = { ignoreCase: options.ignoreCase, whitespace: true, substring };
  return Array.isArray(expected)
    ? expectList(this, locator, matcherName, expected, options, value, item => textMatcher(item, rules), !substring)
    : expectText(this, locator, matcherName, expected, options, { value, rules });
};

const stateAssertion = (matcherName, read) => function (locator, options) {
  return expectState(this, locator, matcherName, options, read(options ?? {}));
};

const option = (name, value) => value === false ? `{ ${name}: false }` : '';

async function expectURL(state, page, expected, options = {}) {
  const { ignoreCase } = options;
  const isPattern = globalThis.URLPattern && expected instanceof globalThis.URLPattern;
  const test = isPattern ? url => expected.test(url.href) : expected;
  const result = await retry(state, page, 'toHaveURL', options, async () => {
    const received = page.url();
    return { received, matches: Boolean(await test(new URL(ignoreCase ? received.toLocaleLowerCase() : received))) };
  });
  const aborted = result.errorMessage;
  return report(state, page, 'toHaveURL', undefined, 'expected', { ...result, log: undefined, timedOut: !aborted }, utils => ({
    expected: `Expected: predicate to ${state.isNot ? 'fail' : 'succeed'}`,
    received: aborted ? undefined : `Received: ${utils.printReceived(result.received ?? '')}`,
  }));
}

const isTextual = type => /^(text\/.*?|application\/(json|(x-)?javascript|xml.*?|ecmascript|graphql|x-www-form-urlencoded)|image\/svg(\+xml)?|application\/.*?(\+json|\+xml))(;\s*charset=.*)?$/.test(type);

export const webMatchers = {
  toBeAttached: stateAssertion('toBeAttached', ({ attached = true }) => ({
    expected: attached ? 'attached' : 'detached', argument: option('attached', attached), value: { expression: 'attached' }, missing: !attached, negate: !attached,
  })),
  toBeChecked: stateAssertion('toBeChecked', ({ checked, indeterminate }) => ({
    expected: indeterminate ? 'indeterminate' : checked === false ? 'unchecked' : 'checked',
    argument: indeterminate ? '{ indeterminate: true }' : option('checked', checked), value: { expression: 'checked', checked, indeterminate },
  })),
  toBeDisabled: stateAssertion('toBeDisabled', () => ({ expected: 'disabled', value: { expression: 'disabled' } })),
  toBeEditable: stateAssertion('toBeEditable', ({ editable = true }) => ({
    expected: editable ? 'editable' : 'readOnly', argument: option('editable', editable), value: { expression: 'editable' }, negate: !editable,
  })),
  toBeEmpty: stateAssertion('toBeEmpty', () => ({ expected: 'empty', value: { expression: 'empty' } })),
  toBeEnabled: stateAssertion('toBeEnabled', ({ enabled = true }) => ({
    expected: enabled ? 'enabled' : 'disabled', argument: option('enabled', enabled), value: { expression: 'disabled' }, negate: enabled,
  })),
  toBeFocused: stateAssertion('toBeFocused', () => ({ expected: 'focused', value: { expression: 'focused' } })),
  toBeHidden: stateAssertion('toBeHidden', () => ({ expected: 'hidden', value: { expression: 'visible' }, missing: true, negate: true })),
  toBeVisible: stateAssertion('toBeVisible', ({ visible = true }) => ({
    expected: visible ? 'visible' : 'hidden', argument: option('visible', visible), value: { expression: 'visible' }, missing: !visible, negate: !visible,
  })),
  async toBeInViewport(locator, options = {}) {
    checkReceiver(locator, Locator, 'toBeInViewport');
    const { ratio: wanted = 0 } = options;
    const result = await retry(this, locator, 'toBeInViewport', options, async () => {
      const { count, ratio } = await locator.inspect('viewport-ratio');
      if (!count) return this.isNot ? { matches: false } : { missing: true };
      const { error, line } = await readOne(locator, { expression: 'preview' });
      if (error) return { error };
      return { matches: ratio > 0 && ratio > wanted - 1e-9, received: 'viewport ratio ' + ratio, line,
        // A page that renders no frames has no answer yet.
        ...ratio === null && { missing: true } };
    });
    return report(this, locator, 'toBeInViewport', 'in viewport', '', result, (_utils, pass) => ({
      expected: `Expected: ${pass ? 'not ' : ''}in viewport`,
      received: result.errorMessage ? '' : `Received: ${pass ? 'in viewport' : result.received}`,
    }));
  },
  toContainText: elementText('toContainText', true),
  toHaveText: elementText('toHaveText', false),
  toHaveAccessibleDescription: textAssertion('toHaveAccessibleDescription', 'accessible description', true),
  toHaveAccessibleErrorMessage: textAssertion('toHaveAccessibleErrorMessage', 'accessible error message', true),
  toHaveAccessibleName: textAssertion('toHaveAccessibleName', 'accessible name', true),
  toHaveId(locator, expected, options) { return expectText(this, locator, 'toHaveId', expected, options, { value: { expression: 'id' } }); },
  toHaveValue(locator, expected, options) { return expectText(this, locator, 'toHaveValue', expected, options, { value: { expression: 'value' } }); },
  toHaveAttribute(locator, name, expected, options) {
    if (!options && typeof expected === 'object' && !(expected instanceof RegExp)) [expected, options] = [undefined, expected];
    return expected === undefined
      ? expectState(this, locator, 'toHaveAttribute', options ?? {}, { expected: 'have attribute', value: { expression: 'attribute present', name } })
      : expectText(this, locator, 'toHaveAttribute', expected, options, { value: { expression: 'attribute', name }, rules: { ignoreCase: options?.ignoreCase } });
  },
  toHaveClass(locator, expected, options) {
    const value = { expression: 'class' };
    return Array.isArray(expected) ? expectList(this, locator, 'toHaveClass', expected, options, value, item => textMatcher(item), true)
      : expectText(this, locator, 'toHaveClass', expected, options, { value });
  },
  toContainClass(locator, expected, options) {
    const value = { expression: 'class' };
    if (Array.isArray(expected)) {
      if (expected.some(item => item instanceof RegExp)) throw new Error('"expected" argument in toContainClass cannot contain RegExp values');
      return expectList(this, locator, 'toContainClass', expected, options, value, hasClasses, true);
    }
    if (expected instanceof RegExp) throw new Error('"expected" argument in toContainClass cannot be a RegExp value');
    return expectText(this, locator, 'toContainClass', expected, options, { value, matcher: typeof expected === 'string' ? hasClasses(expected) : undefined });
  },
  toHaveCount(locator, expected, options) {
    return expectValue(this, locator, 'toHaveCount', expected, options, async () => {
      const received = await locator.count();
      return { received, matches: received === expected, line: elementCount(received) };
    });
  },
  toHaveCSS(locator, name, expected, options) {
    return expectText(this, locator, 'toHaveCSS', expected, options, { value: { expression: 'css', name, pseudo: options?.pseudo } });
  },
  toHaveJSProperty(locator, name, expected, options) {
    return expectValue(this, locator, 'toHaveJSProperty', expected, options, () => readJSProperty(locator, name, expected));
  },
  toHaveRole(locator, expected, options) {
    if (typeof expected !== 'string') throw new Error('"role" argument in toHaveRole must be a string');
    return expectText(this, locator, 'toHaveRole', expected, options, { value: { expression: 'role' } });
  },
  toHaveValues(locator, expected, options) {
    return expectValue(this, locator, 'toHaveValues', expected, options, () => readOne(locator, { expression: 'values' },
      ({ received }) => received.length === expected.length && expected.every((item, index) => textMatcher(item)(received[index]))));
  },
  async toMatchAriaSnapshot(receiver, expected, options) {
    const isPage = receiver instanceof Page;
    if (!isPage) checkReceiver(receiver, Locator, 'toMatchAriaSnapshot');
    const locator = isPage ? receiver.locator('body') : receiver;
    const template = parseAriaSnapshot(expected);
    const result = await retry(this, receiver, 'toMatchAriaSnapshot', options, async () => {
      const tree = await locator.ariaNodes();
      return tree ? { matches: matchesAriaSnapshot(tree, template), received: [] } : { missing: true };
    });
    return report(this, receiver, 'toMatchAriaSnapshot', expected, 'expected', result, (utils, pass) => ({
      expected: `Expected: ${pass ? 'not ' : ''}${utils.EXPECTED_COLOR(expected)}`,
    }));
  },
  toHaveTitle(page, expected, options) {
    return expectText(this, page, 'toHaveTitle', expected, options, { type: Page, value: { expression: 'title' }, rules: { whitespace: true } });
  },
  toHaveURL(page, expected, options) {
    checkReceiver(page, Page, 'toHaveURL');
    if (typeof expected === 'function' || globalThis.URLPattern && expected instanceof globalThis.URLPattern) return expectURL(this, page, expected, options);
    if (typeof expected === 'string' && page.options.baseURL) {
      try { expected = new URL(expected, page.options.baseURL).href; } catch { /* Compared as written. */ }
    }
    return expectText(this, page, 'toHaveURL', expected, options, { type: Page, value: { expression: 'url' }, rules: { ignoreCase: options?.ignoreCase } });
  },
  async toBeOK(response) {
    checkReceiver(response, APIResponse, 'toBeOK');
    const pass = response.ok();
    if (pass === !this.isNot) return { pass, message: () => '' };
    const text = isTextual(response.headers()['content-type'] ?? '') ? await response.text() : undefined;
    return { pass, message: () => formatMessage(this, { matcherName: 'toBeOK', receiver: 'response', expectation: '', log: response.fetchLog })
      + (text === undefined ? '' : `\nResponse text:\n${getUtils().DIM_COLOR(text.slice(0, 1000))}`) };
  },
};
