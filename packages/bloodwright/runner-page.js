import { randomBytes } from 'node:crypto';
import { createReadStream, mkdtempSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { STATUS_CODES } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { DirectPage, modifierMask } from './direct-session.js';
import { operationTimeout } from './launcher.js';
import { matchesAriaSnapshot, parseAriaSnapshot } from './runner-aria.js';
import { closedMessage, manageListeners, TimeoutError, waitForEvent } from './runner-events.js';
import { globUrlMatcher, PageRoutes } from './runner-route.js';
import { assertions } from './runner-config.js';
import { userAgentMetadata } from './runner-emulation.js';
import { answerBinding, bindingChannel, disposable, installBinding } from './runner-bindings.js';
import { Clock } from './runner-clock.js';
import { PageMessages } from './runner-messages.js';
import { PageNetwork } from './runner-network.js';
import { Worker } from './runner-worker.js';
import { watchTargets } from './runner-targets.js';
import { hasFrameSelector, inspectAcrossFrames } from './runner-frames.js';
import { createHandle, elementHandles, Frame, thrown } from './runner-handles.js';
import { argumentSource, decodeResult, encodeArgument, functionSource, remoteValue, resultSource } from './runner-serialize.js';

function buildMotionTrackerSource(ev) {
  const q = JSON.stringify(ev + '_q');
  const p = JSON.stringify(ev + '_p');
  const h = JSON.stringify(ev + '_h');
  const ei = JSON.stringify(ev + '_i');
  const eo = JSON.stringify(ev + '_o');
  return `(() => {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof location !== 'undefined' && location.href === 'about:blank') return;
  const _rApply = Reflect.apply;
  const _defProps = Object.defineProperties;
  const _perf = window.performance;
  const _pNow = (_perf && typeof Performance !== 'undefined' && Performance.prototype.now) ? Performance.prototype.now : () => Date.now();
  const _now = () => (_perf ? _rApply(_pNow, _perf, []) : Date.now());
  const _raf = window.requestAnimationFrame;
  const _caf = window.cancelAnimationFrame;
  const _st  = window.setTimeout;
  const _ct  = window.clearTimeout;
  const _si  = window.setInterval;
  const _ci  = window.clearInterval;
  const _pd  = Event.prototype.preventDefault;
  const _sAdd = Set.prototype.add;
  const _sDel = Set.prototype.delete;
  const _sHas = Set.prototype.has;
  const _sSize = Object.getOwnPropertyDescriptor(Set.prototype, 'size').get;
  const _toLow = String.prototype.toLowerCase;
  const _slice = Array.prototype.slice;
  const _toNum = Number;
  const _isFin = Number.isFinite;
  const _preserveMeta = (wrapped, orig) => {
    try {
      _defProps(wrapped, {
        name: { value: orig.name, configurable: true },
        length: { value: orig.length, configurable: true },
      });
    } catch {}
    return wrapped;
  };
  const _classifyDelay = (hasDelay, raw) => {
    if (!hasDelay || raw === undefined || raw === null) return { isShort: true, ms: 0 };
    if (typeof raw === 'number') {
      const isShort = !_isFin(raw) || raw <= 250 || raw > 2147483647;
      return { isShort, ms: raw };
    }
    if (typeof raw === 'string') {
      const ms = _toNum(raw);
      const isShort = !_isFin(ms) || ms <= 250 || ms > 2147483647;
      return { isShort, ms };
    }
    if (typeof raw === 'boolean') return { isShort: true, ms: raw ? 1 : 0 };
    // Never coerce BigInt, Symbol, or objects (which may have side-effecting valueOf/toString)
    // ahead of native WebIDL validation; fail closed by treating them as short timers if native accepts them.
    return { isShort: true, ms: 0 };
  };
  const _addEL = typeof EventTarget !== 'undefined' ? EventTarget.prototype.addEventListener : null;
  const _hoverNames = new Set([
    'mousemove','mouseenter','mouseover','mouseleave','mouseout',
    'pointermove','pointerenter','pointerover','pointerleave','pointerout',
  ]);
  const activeRafs = new Set();
  const activeShort = new Set();
  const activeIntv = new Set();
  const canTrackCancellation = id => typeof id === 'number' || typeof id === 'string' || id === null || id === undefined;
  let lastRafAt = -1e9, lastTimerAt = -1e9, lastScrollAt = -1e9, internalDepth = 0;
  let hasHoverListener = false, hasShadow = false;
  if (typeof _addEL === 'function') {
    const wrappedAddEL = {
      addEventListener(type, listener) {
        if (internalDepth === 0) {
          if (typeof type !== 'string') hasHoverListener = true;
          else if (_rApply(_sHas, _hoverNames, [_rApply(_toLow, type, [])])) hasHoverListener = true;
        }
        return _rApply(_addEL, this, arguments);
      }
    }.addEventListener;
    EventTarget.prototype.addEventListener = _preserveMeta(wrappedAddEL, _addEL);
  }
  const _hoverProps = [
    'onmousemove','onmouseenter','onmouseover','onmouseleave','onmouseout',
    'onpointermove','onpointerenter','onpointerover','onpointerleave','onpointerout',
  ];
  const _wrapDom0Host = host => {
    if (!host) return;
    for (let i = 0; i < _hoverProps.length; i++) {
      const prop = _hoverProps[i];
      const desc = Object.getOwnPropertyDescriptor(host, prop);
      if (desc && desc.configurable && typeof desc.set === 'function') {
        const origGet = desc.get;
        const origSet = desc.set;
        Object.defineProperty(host, prop, {
          configurable: true,
          enumerable: desc.enumerable,
          get: origGet,
          set(v) {
            if (v != null) hasHoverListener = true;
            return _rApply(origSet, this, [v]);
          },
        });
      }
    }
  };
  _wrapDom0Host(typeof HTMLElement !== 'undefined' && HTMLElement.prototype);
  _wrapDom0Host(typeof SVGElement !== 'undefined' && SVGElement.prototype);
  _wrapDom0Host(typeof Element !== 'undefined' && Element.prototype);
  _wrapDom0Host(typeof Document !== 'undefined' && Document.prototype);
  _wrapDom0Host(typeof Window !== 'undefined' && Window.prototype);
  _wrapDom0Host(window);
  if (typeof Element !== 'undefined') {
    const _origAttach = Element.prototype.attachShadow;
    if (typeof _origAttach === 'function') {
      Element.prototype.attachShadow = _preserveMeta({
        attachShadow(init) {
          hasShadow = true;
          return _rApply(_origAttach, this, arguments);
        }
      }.attachShadow, _origAttach);
    }
    const _origSetHtml = Element.prototype.setHTMLUnsafe;
    if (typeof _origSetHtml === 'function') {
      Element.prototype.setHTMLUnsafe = _preserveMeta({
        setHTMLUnsafe(html) {
          hasShadow = true;
          return _rApply(_origSetHtml, this, arguments);
        }
      }.setHTMLUnsafe, _origSetHtml);
    }
  }
  if (typeof _raf === 'function') {
    window.requestAnimationFrame = _preserveMeta(function requestAnimationFrame(cb) {
      const recv = this == null ? window : this;
      if (internalDepth > 0 || typeof cb !== 'function') return _rApply(_raf, recv, arguments);
      let id = 0;
      id = _rApply(_raf, recv, [function(ts) {
        _rApply(_sDel, activeRafs, [id]);
        lastRafAt = _now();
        try { return cb(ts); } finally { lastRafAt = _now(); }
      }]);
      if (id) _rApply(_sAdd, activeRafs, [id | 0]);
      return id;
    }, _raf);
  }
  if (typeof _caf === 'function') {
    window.cancelAnimationFrame = _preserveMeta(function cancelAnimationFrame(id) {
      const result = _rApply(_caf, this == null ? window : this, arguments);
      if (canTrackCancellation(id)) _rApply(_sDel, activeRafs, [id | 0]);
      return result;
    }, _caf);
  }
  if (typeof _st === 'function') {
    window.setTimeout = _preserveMeta(function setTimeout(cb) {
      const recv = this == null ? window : this;
      if (internalDepth > 0) return _rApply(_st, recv, arguments);
      const hasDelay = arguments.length >= 2;
      const rawDelay = hasDelay ? arguments[1] : undefined;
      const { isShort, ms } = _classifyDelay(hasDelay, rawDelay);
      if (typeof cb !== 'function') {
        const id = _rApply(_st, recv, arguments);
        if (isShort) {
          const clamped = (!_isFin(ms) || ms < 0 || ms > 2147483647) ? 0 : ms;
          const exp = _now() + clamped;
          if (exp > lastTimerAt) lastTimerAt = exp;
        }
        return id;
      }
      const args = arguments.length > 2 ? _rApply(_slice, arguments, [2]) : null;
      let id = 0;
      const wrapped = function() {
        if (isShort) _rApply(_sDel, activeShort, [id]);
        lastTimerAt = _now();
        try { return args ? _rApply(cb, window, args) : _rApply(cb, window, []); } finally { lastTimerAt = _now(); }
      };
      id = _rApply(_st, recv, hasDelay ? [wrapped, rawDelay] : [wrapped]);
      if (isShort && id) _rApply(_sAdd, activeShort, [id | 0]);
      return id;
    }, _st);
  }
  if (typeof _ct === 'function') {
    window.clearTimeout = _preserveMeta(function clearTimeout(id) {
      const result = _rApply(_ct, this == null ? window : this, arguments);
      if (canTrackCancellation(id)) {
        const n = id | 0;
        _rApply(_sDel, activeShort, [n]);
        _rApply(_sDel, activeIntv, [n]);
      }
      return result;
    }, _ct);
  }
  if (typeof _si === 'function') {
    window.setInterval = _preserveMeta(function setInterval(cb) {
      const recv = this == null ? window : this;
      if (internalDepth > 0) return _rApply(_si, recv, arguments);
      const hasDelay = arguments.length >= 2;
      const rawDelay = hasDelay ? arguments[1] : undefined;
      const { isShort } = _classifyDelay(hasDelay, rawDelay);
      let id = 0;
      if (typeof cb === 'function') {
        const args = arguments.length > 2 ? _rApply(_slice, arguments, [2]) : null;
        const wrapped = function() {
          lastTimerAt = _now();
          try { return args ? _rApply(cb, window, args) : _rApply(cb, window, []); } finally { lastTimerAt = _now(); }
        };
        id = _rApply(_si, recv, hasDelay ? [wrapped, rawDelay] : [wrapped]);
      } else {
        id = _rApply(_si, recv, arguments);
      }
      if (isShort && id) _rApply(_sAdd, activeIntv, [id | 0]);
      return id;
    }, _si);
  }
  if (typeof _ci === 'function') {
    window.clearInterval = _preserveMeta(function clearInterval(id) {
      const result = _rApply(_ci, this == null ? window : this, arguments);
      if (canTrackCancellation(id)) {
        const n = id | 0;
        _rApply(_sDel, activeIntv, [n]);
        _rApply(_sDel, activeShort, [n]);
      }
      return result;
    }, _ci);
  }
  internalDepth++;
  try {
    window.addEventListener('scroll', ev => {
      const t = ev && ev.target;
      if (t && t.nodeType === 1 && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      lastScrollAt = _now();
    }, { capture: true, passive: true });
    document.addEventListener(${ei}, () => { internalDepth++; });
    document.addEventListener(${eo}, () => { if (internalDepth > 0) internalDepth--; });
    document.addEventListener(${p}, ev => { _rApply(_pd, ev, []); });
    document.addEventListener(${h}, ev => { if (!hasHoverListener && !hasShadow) _rApply(_pd, ev, []); });
    document.addEventListener(${q}, ev => {
      const now = _now();
      if (document.readyState !== 'complete') return;
      if (document.fonts && document.fonts.status === 'loading') return;
      if (_rApply(_sSize, activeRafs, []) > 0 || _rApply(_sSize, activeIntv, []) > 0 || _rApply(_sSize, activeShort, []) > 0) return;
      if (now < lastRafAt || now < lastTimerAt || now < lastScrollAt) return;
      if ((now - lastRafAt) < 60 || (now - lastTimerAt) < 60 || (now - lastScrollAt) < 60) return;
      _rApply(_pd, ev, []);
    });
  } finally {
    internalDepth--;
  }
})()`;
}

const assertionTimeout = () => assertions.getStore() ?? 5_000;
const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function matches(actual, expected, contains = false) {
  if (expected instanceof RegExp) return new RegExp(expected).test(actual);
  return contains ? normalize(actual).includes(normalize(expected)) : normalize(actual) === normalize(expected);
}

function matchesExact(actual, expected) {
  return expected instanceof RegExp ? new RegExp(expected).test(actual) : actual === expected;
}

export async function within(promise, ms, signal) {
  const { promise: ended, resolve, reject } = Promise.withResolvers();
  const timer = setTimeout(resolve, ms);
  const abort = () => reject(signal.reason);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([promise, ended]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// `strict` fails a probe that has not passed by the deadline, for probes that run user code.
export async function poll(probe, timeout, message, signal, strict = false, intervals) {
  const ms = operationTimeout(timeout);
  const deadline = ms ? performance.now() + ms : Infinity;
  for (let attemptIndex = 0, interval = 8;; attemptIndex++, interval = Math.min(100, interval * 2)) {
    signal?.throwIfAborted();
    const attempt = probe(deadline - performance.now());
    // A page that is busy or navigating can hold an attempt past the deadline.
    const result = await (ms ? within(attempt, Math.max(0, deadline - performance.now()), signal) : attempt);
    signal?.throwIfAborted();
    if (result !== undefined && (!strict || performance.now() < deadline)) return result;
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    const pause = intervals ? intervals[attemptIndex] ?? intervals.at(-1) ?? 1_000 : interval;
    await delay(Math.min(pause, remaining), undefined, { signal });
    if (performance.now() >= deadline) break;
  }
  throw new TimeoutError(typeof message === 'function' ? message() : message);
}

async function inspect({ selectors, operation, value, remaining, previous, motionEv, readKey, position, frame }) {
  const normalize = text => String(text ?? '').replace(/\s+/g, ' ').trim();
  const match = (text, query) => {
    text = normalize(text);
    if (query.pattern !== undefined) return new RegExp(query.pattern, query.flags).test(text);
    return query.exact ? text === query.text : text.toLowerCase().includes(query.text.toLowerCase());
  };
  const textOf = el => el.matches('input[type=button],input[type=submit],input[type=reset]')
    ? el.value : el.textContent;
  function assertionText(el) {
    if (el.matches?.('script,style,noscript,head,head *')) return '';
    if (el.matches?.('input[type=button],input[type=submit],input[type=reset]')) return el.value;
    let text = '';
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) text += child.nodeValue;
      else if (child.nodeType === Node.ELEMENT_NODE) text += assertionText(child);
    }
    return text + (el.shadowRoot ? assertionText(el.shadowRoot) : '');
  }
  const styleOf = (el, pseudo) => el.ownerDocument.defaultView.getComputedStyle(el, pseudo);
  function frameChain(el) {
    const frames = [];
    for (let win = el.ownerDocument.defaultView; win && win !== window;) {
      const frame = win.frameElement;
      if (!frame) break;
      frames.push(frame);
      win = frame.ownerDocument.defaultView;
    }
    return frames;
  }
  function frameOffset(el) {
    let x = frame?.offsetX ?? 0, y = frame?.offsetY ?? 0;
    for (const host of frameChain(el)) {
      const rect = host.getBoundingClientRect();
      const style = styleOf(host);
      x += rect.left + host.clientLeft + (parseFloat(style.paddingLeft) || 0);
      y += rect.top + host.clientTop + (parseFloat(style.paddingTop) || 0);
    }
    return [x, y];
  }
  const generated = (el, pseudo) => {
    const content = styleOf(el, pseudo).content;
    return /^".*"$/.test(content) ? content.slice(1, -1) : '';
  };
  const labelText = el => generated(el, '::before') + textOf(el) + generated(el, '::after');
  const ariaLabel = el => {
    const refs = el.getAttribute('aria-labelledby')?.trim().split(/\s+/)
      .map(id => el.ownerDocument.getElementById(id)).filter(Boolean);
    return normalize(refs?.length ? refs.map(labelText).join(' ') : '')
      || normalize(el.getAttribute('aria-label'));
  };
  const label = el => ariaLabel(el) || [...(el.labels ?? [])].map(labelText).join(' ');
  const authorName = el => ariaLabel(el) || normalize(el.getAttribute('title'));
  const authorNamedRoles = new Set([
    'region', 'navigation', 'main', 'complementary', 'banner', 'contentinfo', 'form', 'search', 'dialog', 'alertdialog',
  ]);
  const accessibleName = (el, role) => {
    if (authorNamedRoles.has(role)) return authorName(el);
    if (role === 'group' && el.tagName === 'FIELDSET') {
      const legend = el.querySelector(':scope > legend');
      return ariaLabel(el) || (legend ? normalize(labelText(legend)) : '') || normalize(el.title);
    }
    const labeled = normalize(label(el));
    if (labeled) return labeled;
    if (el.matches('textarea,input:not([type=button],[type=submit],[type=reset],[type=image],[type=hidden])')) {
      return normalize(el.title) || normalize(el.getAttribute('placeholder'));
    }
    return el.getAttribute('alt') || labelText(el) || el.title;
  };
  const roles = {
    A: 'link', AREA: 'link', BUTTON: 'button', LI: 'listitem', UL: 'list', OL: 'list', DL: 'list',
    DT: 'term', DD: 'definition', TEXTAREA: 'textbox', OPTION: 'option', OUTPUT: 'status',
    TABLE: 'table', TR: 'row', TD: 'cell', TH: 'columnheader', IMG: 'img', NAV: 'navigation',
    MAIN: 'main', ARTICLE: 'article', ASIDE: 'complementary', DIALOG: 'dialog', SEARCH: 'search', FIELDSET: 'group',
    SUMMARY: 'button', PROGRESS: 'progressbar', METER: 'meter', HR: 'separator',
  };
  function role(el) {
    const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
    if (explicit) return explicit;
    if (/^H[1-6]$/.test(el.tagName)) return 'heading';
    if (el.tagName === 'SECTION' || el.tagName === 'FORM') {
      return authorName(el) ? (el.tagName === 'SECTION' ? 'region' : 'form') : 'generic';
    }
    if (el.tagName === 'FOOTER' || el.tagName === 'HEADER') {
      return el.parentElement?.closest('article, aside, main, nav, section, [role="article"], [role="complementary"], [role="main"], [role="navigation"], [role="region"]')
        ? 'generic' : el.tagName === 'FOOTER' ? 'contentinfo' : 'banner';
    }
    if (el.matches('a:not([href]),area:not([href])')) return;
    if (el.tagName === 'SELECT') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (el.tagName === 'INPUT') {
      if (['button', 'submit', 'reset', 'image'].includes(el.type)) return 'button';
      if (['checkbox', 'radio'].includes(el.type)) return el.type;
      if (el.type === 'range') return 'slider';
      if (el.type === 'number') return 'spinbutton';
      if (['text', 'email', 'tel', 'url', 'search'].includes(el.type)) {
        return el.list ? 'combobox' : el.type === 'search' ? 'searchbox' : 'textbox';
      }
      return;
    }
    return roles[el.tagName];
  }
  // Content that the browser skips, as in a closed details element, can still have a size and visible styles.
  const skipped = el => !Element.prototype.checkVisibility.call(el);
  function visible(el) {
    const visibleRect = node => {
      const rect = node.getBoundingClientRect();
      return styleOf(node).visibility === 'visible' && rect.width > 0 && rect.height > 0 && !skipped(node);
    };
    return (frame ? frame.visible : true) && visibleRect(el) && frameChain(el).every(visibleRect);
  }
  function ariaHidden(el) {
    if (frame?.ariaHidden) return true;
    for (const node of [el, ...frameChain(el)]) {
      if (node.closest('[aria-hidden="true"]') || styleOf(node).visibility !== 'visible') return true;
      for (let parent = node; parent; parent = parent.parentElement) {
        if (styleOf(parent).display === 'none') return true;
      }
    }
    // As in Playwright, options count even while their select shows only one. display: contents has no box to check.
    return !el.matches('select *') && styleOf(el).display !== 'contents' && skipped(el);
  }
  const enabled = el => !el.matches(':disabled') && !el.closest('[aria-disabled="true"]');
  const checked = el => el.matches(':checked') || el.getAttribute('aria-checked') === 'true';
  const shadowParent = el => el.parentElement ?? el.getRootNode().host;
  function queryOpenRoots(root, query) {
    const matches = [...root.querySelectorAll(query)];
    function appendShadow(host) {
      if (host.shadowRoot) matches.push(...queryOpenRoots(host.shadowRoot, query));
    }
    appendShadow(root);
    for (const host of root.querySelectorAll('*')) appendShadow(host);
    return matches;
  }
  function select(selectors) {
    let nodes = [document];
    for (const selector of selectors) {
      const { kind, query, index, name, includeHidden } = selector;
      if (kind === 'or') {
        nodes = [...new Set([...nodes, ...select(query)])].sort((a, b) => {
          if (a === b) return 0;
          if (a.ownerDocument !== b.ownerDocument) {
            const aPath = [...frameChain(a).reverse(), a], bPath = [...frameChain(b).reverse(), b];
            const index = aPath.findIndex((node, i) => node !== bPath[i]);
            if (index === -1) return -1;
            if (!bPath[index]) return 1;
            [a, b] = [aPath[index], bPath[index]];
          }
          return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
        });
      } else if (kind === 'nth') {
        const node = nodes.at(index);
        nodes = node ? [node] : [];
      } else if (kind === 'filter') {
        nodes = nodes.filter(el => (!selector.leaf || !el.matches('script,style,noscript,head,head *'))
          && match(assertionText(el), query));
        if (selector.leaf) {
          const ancestors = new Set();
          for (const el of nodes) for (let parent = shadowParent(el); parent; parent = shadowParent(parent)) ancestors.add(parent);
          nodes = nodes.filter(el => !ancestors.has(el));
        }
      } else if (kind === 'css') {
        nodes = [...new Set(nodes.flatMap(el => queryOpenRoots(el, query)))];
      } else if (kind === 'frame') {
        nodes = nodes.flatMap(el => {
          if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') return [];
          try {
            return el.contentDocument ? [el.contentDocument] : [];
          } catch (error) {
            if (error.name !== 'SecurityError') throw error;
            return [];
          }
        });
      } else {
        nodes = [...new Set(nodes.flatMap(el => queryOpenRoots(el, '*')))].filter(el => {
          if (kind === 'role') return role(el) === query && (includeHidden || !ariaHidden(el))
            && (!name || match(accessibleName(el, query), name));
          if (kind === 'label') return match(label(el), query) && (el.labels?.length
            || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby'));
          if (kind === 'placeholder') return el.hasAttribute('placeholder') && match(el.getAttribute('placeholder'), query);
          if (kind === 'testId') return el.getAttribute('data-testid') === query;
          return !el.matches('script,style,noscript,head,head *') && match(assertionText(el), query);
        });
        if (kind === 'text') {
          const ancestors = new Set();
          for (const el of nodes) for (let parent = shadowParent(el); parent; parent = shadowParent(parent)) ancestors.add(parent);
          nodes = nodes.filter(el => !ancestors.has(el));
        }
      }
    }
    return nodes;
  }
  const nodes = select(selectors);
  if (operation === 'elements') return nodes;
  if (operation === 'count') return nodes.length;
  if (operation === 'texts') return nodes.map(textOf);
  if (operation === 'assertion-texts') return nodes.map(assertionText);
  if (operation === 'classes') return nodes.map(el => el.getAttribute('class') ?? '');
  if (operation === 'state') return { count: nodes.length, visible: nodes.length === 1 && visible(nodes[0]) };
  if (operation === 'element') return nodes.length === 1 ? nodes[0] : nodes.length;
  if (operation === 'file-input') {
    if (nodes.length !== 1) return nodes.length;
    const target = nodes[0].closest('label')?.control ?? nodes[0];
    if (!target.matches('input[type=file]')) throw new Error('Locator does not point to a file input');
    if (value.multiple && !target.multiple && !target.webkitdirectory) {
      throw new Error('Non-multiple file input can only accept a single file');
    }
    if (value.directory && !target.webkitdirectory) throw new Error('File input does not support directories');
    if (value.hasFiles && !value.directory && target.webkitdirectory) {
      throw new Error('File input requires a path to a directory');
    }
    return target;
  }
  if (nodes.length !== 1) return { count: nodes.length };
  let [el] = nodes;
  if (operation === 'assertion-text') return { count: 1, text: assertionText(el) };
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  if (operation === 'viewport-ratio') {
    const { setTimeout, requestAnimationFrame } = globalThis[Symbol.for('bloodwright.clock')]?.native ?? globalThis;
    const ratio = await new Promise(resolve => {
      const finish = result => {
        observer.disconnect();
        resolve(result);
      };
      const observer = new IntersectionObserver(([entry]) => finish(entry.intersectionRatio));
      observer.observe(el);
      // The observer runs with a frame, which a headless browser may not produce without a request.
      requestAnimationFrame(() => {});
      // A page that renders no frames has no answer yet, and the caller tries again until its timeout.
      setTimeout(() => finish(null), 500);
    });
    return { count: 1, ratio };
  }
  if (operation === 'css') {
    const style = styleOf(el);
    return { count: 1, css: style.getPropertyValue(value) || String(style[value] ?? '') };
  }
  if (operation === 'read') {
    if (readKey === 'editable') {
      const control = el.matches('input,textarea,select');
      const content = el.isContentEditable;
      const aria = el.getAttribute('aria-readonly');
      if (!control && !content && aria === null) throw new Error('Locator does not point to an editable control');
      return { count: 1, editable: enabled(el) && !el.readOnly && aria !== 'true' };
    }
    if (readKey === 'text') return { count: 1, text: textOf(el) };
    if (readKey === 'checked') return { count: 1, checked: checked(el) };
    if (readKey === 'enabled') return { count: 1, enabled: enabled(el) };
    if (readKey === 'focused') return { count: 1, focused: el.getRootNode().activeElement === el };
    if (readKey === 'empty') return { count: 1, empty: el.matches('input,textarea') ? el.value === '' : !el.textContent?.trim() };
    if (readKey === 'value') return { count: 1, value: el.matches('input,textarea,select') ? el.value : undefined };
    if (readKey === 'attribute') return { count: 1, attribute: value === undefined ? undefined : el.getAttribute(value) };
    if (readKey === 'innerText') return { count: 1, innerText: el.innerText ?? textOf(el) };
    if (readKey === 'innerHTML') return { count: 1, innerHTML: el.innerHTML };
    const bounds = () => {
      if (!el.getClientRects().length || styleOf(el).visibility !== 'visible' || (frame && !frame.inBox)) return null;
      const { x, y, width, height } = el.getBoundingClientRect();
      const [offsetX, offsetY] = frameOffset(el);
      return { x: x + offsetX, y: y + offsetY, width, height };
    };
    if (readKey === 'box') return { count: 1, box: bounds() };
    return { count: 1, visible: visible(el), enabled: enabled(el), checked: checked(el),
      focused: el.getRootNode().activeElement === el,
      box: bounds(),
      text: textOf(el), innerText: el.innerText ?? textOf(el),
      empty: el.matches('input,textarea') ? el.value === '' : !el.textContent?.trim(),
      value: el.matches('input,textarea,select') ? el.value : undefined,
      attribute: value === undefined ? undefined : el.getAttribute(value) };
  }
  const blocked = reason => ({ count: 1, reason });
  if (operation === 'selectOption') el = el.closest('label')?.control ?? el;
  if (operation !== 'hover' && !enabled(el)) return blocked('element disabled');
  if (operation === 'focus') {
    el.focus?.();
    return el.contains(doc.activeElement) ? { count: 1 } : blocked('element not focusable');
  }
  if (!visible(el)) return blocked('element not visible');
  if (operation === 'selectOption') {
    if (el.localName !== 'select') throw new Error('Locator does not point to a select element');
    const remaining = new Set(value);
    const selected = [];
    for (const option of el.options) {
      if (option.matches(':disabled')) continue;
      const matches = [...remaining].filter(criteria => Object.entries(criteria).every(([key, expected]) =>
        key === 'valueOrLabel' ? option.value === expected || option.label === expected : option[key] === expected));
      if (!matches.length) continue;
      selected.push(option);
      if (!el.multiple) {
        remaining.clear();
        break;
      }
      for (const criteria of matches) remaining.delete(criteria);
    }
    if (remaining.size) return blocked('matching options not found or disabled');
    el.selectedIndex = -1;
    for (const option of selected) option.selected = true;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { count: 1, values: selected.map(option => option.value) };
  }
  if (operation === 'fill') {
    if (!el.readOnly && el.matches('input:is([type=color],[type=date],[type=datetime-local],[type=month],[type=range],[type=time],[type=week])')) {
      const probe = el.cloneNode();
      probe.value = value;
      if (probe.value !== value && el.type !== 'range') throw new Error('Invalid value for ' + el.type + ' input: ' + value);
      el.focus();
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { count: 1, assigned: true };
    }
    if (el.readOnly || !(el.isContentEditable || el.matches('textarea, input:not([type]), input:is([type=text],[type=search],[type=url],[type=tel],[type=email],[type=password],[type=number])'))) {
      throw new Error('Locator does not point to an editable text field');
    }
    el.focus();
    if (el.isContentEditable) {
      const range = doc.createRange();
      range.selectNodeContents(el);
      const selection = view.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } else el.select();
    return { count: 1 };
  }
  if (operation === 'check') {
    if (!el.matches('input:is([type=checkbox],[type=radio]),[role=checkbox],[role=radio],[role=switch]')) {
      throw new Error('Locator does not point to a checkbox or radio button');
    }
    if (checked(el) === value) return { count: 1 };
  }
  function box() {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height, ...frameOffset(el)];
  }
  const isShadowRoot = node => node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && node.host;
  function elementAtPoint(target, x, y) {
    const roots = [];
    for (let root = target.getRootNode(); isShadowRoot(root); root = root.host.getRootNode()) roots.unshift(root);
    let hit = target.ownerDocument.elementFromPoint(x, y);
    for (const root of roots) {
      if (hit !== root.host) break;
      hit = root.elementsFromPoint(x, y)[0];
    }
    return hit;
  }
  function receivesPointer(hit) {
    for (let node = hit; node; node = node.assignedSlot ?? (isShadowRoot(node) ? node.host : node.parentNode)) {
      if (node === el) return true;
    }
    return false;
  }
  function clickPoint([x, y, width, height]) {
    if (position) return { x: x + el.clientLeft + position.x, y: y + el.clientTop + position.y };
    let left = Math.max(0, x), right = Math.min(view.innerWidth, x + width);
    let top = Math.max(0, y), bottom = Math.min(view.innerHeight, y + height);
    if (left >= right || top >= bottom) return;
    const center = () => ({ x: (left + right) / 2, y: (top + bottom) / 2 });
    const viewportPoint = center();
    if (receivesPointer(elementAtPoint(el, viewportPoint.x, viewportPoint.y))) return viewportPoint;
    for (let parent = el.parentElement; parent && parent !== doc.scrollingElement; parent = parent.parentElement) {
      const { overflowX, overflowY } = styleOf(parent);
      if (overflowX === 'visible' && overflowY === 'visible') continue;
      const rect = parent.getBoundingClientRect();
      const clipX = rect.left + parent.clientLeft, clipY = rect.top + parent.clientTop;
      if (overflowX !== 'visible') {
        left = Math.max(left, clipX);
        right = Math.min(right, clipX + parent.clientWidth);
      }
      if (overflowY !== 'visible') {
        top = Math.max(top, clipY);
        bottom = Math.min(bottom, clipY + parent.clientHeight);
      }
    }
    if (left < right && top < bottom) return center();
  }
  function hitTest(point) {
    if (!point) return blocked('element outside the viewport');
    let { x, y } = point;
    const covered = hit => blocked('element covered by ' + (hit ? '<' + hit.localName + '>' : 'no element')
      + ' at (' + x + ', ' + y + ')');
    const hit = elementAtPoint(el, x, y);
    if (!receivesPointer(hit)) return covered(hit);
    for (const frame of frameChain(el)) {
      const rect = frame.getBoundingClientRect();
      x += rect.left + frame.clientLeft;
      y += rect.top + frame.clientTop;
      const frameHit = elementAtPoint(frame, x, y);
      if (frameHit !== frame) return covered(frameHit);
    }
    return { count: 1, point: { x, y }, localPoint: point };
  }
  const sameBox = (a, b) => a.every((value, index) => value === b[index]);
  const timing = globalThis[Symbol.for('bloodwright.clock')]?.native ?? globalThis;
  const enterInt = () => { if (motionEv) document.dispatchEvent(new Event(motionEv + '_i')); };
  const exitInt = () => { if (motionEv) document.dispatchEvent(new Event(motionEv + '_o')); };
  const internalRaf = cb => { enterInt(); try { return timing.requestAnimationFrame(cb); } finally { exitInt(); } };
  const internalSt = (cb, ms) => { enterInt(); try { return timing.setTimeout(cb, ms); } finally { exitInt(); } };
  const paintOnlyProps = new Set([
    'color', 'background-color',
    'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'outline-color',
    'text-decoration', 'text-decoration-line', 'text-decoration-color', 'text-decoration-style', 'text-decoration-thickness',
    'caret-color', 'cursor', 'accent-color',
  ]);
  const hoverAttributes = '[onmousemove],[onmouseenter],[onmouseover],[onmouseleave],[onmouseout],'
    + '[onpointermove],[onpointerenter],[onpointerover],[onpointerleave],[onpointerout]';
  const keyframeMeta = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  // A colour transition cannot move an element or change what is on top of it.
  const isPaintOnlyAnimation = ({ effect }) => {
    const frames = effect?.getKeyframes?.();
    return Boolean(frames?.length) && frames.every(frame => Object.keys(frame).every(key => keyframeMeta.has(key)
      || paintOnlyProps.has(key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()))));
  };
  const rootHasAnim = root => {
    if (!root || typeof root.getAnimations !== 'function') return false;
    const anims = root.getAnimations();
    for (let i = 0; i < anims.length; i++) {
      if ((anims[i].playState === 'running' || anims[i].pending) && !isPaintOnlyAnimation(anims[i])) return true;
    }
    return false;
  };
  const hasAnim = node => {
    const seenDocs = new Set();
    let cur = node;
    while (cur && cur.nodeType === 1) {
      const rn = cur.getRootNode ? cur.getRootNode() : cur.ownerDocument;
      if (rn && !seenDocs.has(rn)) { seenDocs.add(rn); if (rootHasAnim(rn)) return true; }
      if (cur.ownerDocument && !seenDocs.has(cur.ownerDocument)) { seenDocs.add(cur.ownerDocument); if (rootHasAnim(cur.ownerDocument)) return true; }
      const next = cur.assignedSlot || cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
      if (next) { cur = next; continue; }
      const cw = cur.ownerDocument && cur.ownerDocument.defaultView;
      cur = (cw && cw !== window.top && cw.frameElement) ? cw.frameElement : null;
    }
    return false;
  };
  const probeDocMotion = doc => {
    if (!motionEv || !doc) return 0;
    const present = new Event(motionEv + '_p', { cancelable: true });
    doc.dispatchEvent(present);
    if (!present.defaultPrevented) return 0;
    if (doc.readyState !== 'complete') return -1;
    if (doc.fonts && doc.fonts.status === 'loading') return -1;
    const ev = new Event(motionEv + '_q', { cancelable: true });
    doc.dispatchEvent(ev);
    return ev.defaultPrevented ? 1 : -1;
  };
  const probeTreeMotion = node => {
    let w = node.ownerDocument && node.ownerDocument.defaultView;
    let sawTracked = false;
    while (w) {
      const st = probeDocMotion(w.document);
      if (st < 0) return -1;
      if (st === 1) sawTracked = true;
      if (w === window.top) break;
      if (!w.frameElement) return -1;
      try { w = w.parent; } catch { return -1; }
    }
    return sawTracked ? 1 : 0;
  };
  const mayRunHoverCode = doc => {
    const probe = new Event(motionEv + '_h', { cancelable: true });
    doc.dispatchEvent(probe);
    return !probe.defaultPrevented;
  };
  // The box comparison above already includes `:hover` styles. With no hover code to run, no moving
  // animation, and no pending page timer or frame, nothing is left that could move the element later.
  const hoverSettled = node => motionEv && !node.ownerDocument.querySelector(hoverAttributes)
    && !mayRunHoverCode(node.ownerDocument) && node.ownerDocument.defaultView === window.top && probeTreeMotion(node) === 1;
  if (previous) {
    if (!sameBox(previous.box, box())) return blocked('element position not stable');
    if (hasAnim(el) || (previous.recheckHover && !hoverSettled(el))) {
      const settled = await new Promise(resolve => {
        const timer = remaining === undefined ? undefined : internalSt(() => {
          timing.cancelAnimationFrame(frame);
          resolve(false);
        }, Math.max(0, remaining));
        let frame = internalRaf(() => {
          const first = box();
          if (!sameBox(previous.box, first)) {
            timing.clearTimeout(timer);
            resolve(false);
            return;
          }
          frame = internalRaf(() => {
            timing.clearTimeout(timer);
            resolve(sameBox(first, box()));
          });
        });
      });
      if (!el.isConnected) return { count: 0 };
      if (!settled) return blocked('element position not stable');
    }
    return hitTest(previous.localPoint);
  }
  let scrolled = false;
  let initial = hitTest(clickPoint(box()));
  if (initial.reason) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    scrolled = true;
    initial = hitTest(clickPoint(box()));
  }
  if (initial.reason) return initial;
  const noHoverEffect = (node, hitPoint) => {
    if (!motionEv) return false;
    const hoverProps = ['onmousemove', 'onmouseenter', 'onmouseover', 'onmouseleave', 'onmouseout',
      'onpointermove', 'onpointerenter', 'onpointerover', 'onpointerleave', 'onpointerout'];
    const isPaintOnlyStyle = style => {
      if (!style) return false;
      for (let i = 0; i < style.length; i++) {
        const prop = style[i];
        if (!prop || prop.startsWith('--') || !paintOnlyProps.has(prop)) return false;
      }
      return true;
    };
    const splitTopComma = sel => {
      const parts = [];
      let cur = '', q = '', esc = false, pd = 0, bd = 0;
      for (let i = 0; i < sel.length; i++) {
        const ch = sel[i];
        if (esc) { cur += ch; esc = false; continue; }
        if (ch === '\\') { cur += ch; esc = true; continue; }
        if (q) { cur += ch; if (ch === q) q = ''; continue; }
        if (ch === '"' || ch === "'") { cur += ch; q = ch; continue; }
        if (ch === '(') pd++; else if (ch === ')') pd--;
        else if (ch === '[') bd++; else if (ch === ']') bd--;
        if (pd === 0 && bd === 0 && ch === ',') { parts.push(cur.trim()); cur = ''; continue; }
        cur += ch;
      }
      if (cur.trim()) parts.push(cur.trim());
      return parts;
    };
    const extractHoverHost = sel => {
      let q = '', esc = false, pd = 0, bd = 0, hitIdx = -1;
      for (let i = 0; i < sel.length; i++) {
        const ch = sel[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (q) { if (ch === q) q = ''; continue; }
        if (ch === '"' || ch === "'") { q = ch; continue; }
        if (ch === '(') pd++; else if (ch === ')') pd--;
        else if (ch === '[') bd++; else if (ch === ']') bd--;
        if (ch === ':' && /^:hover(?![a-z0-9_-])/i.test(sel.slice(i))) {
          if (pd !== 0 || bd !== 0 || hitIdx !== -1) return null;
          hitIdx = i;
        }
      }
      if (hitIdx === -1) return '';
      const prefix = sel.slice(0, hitIdx).trim();
      if (!prefix || /[\s>+~]$/.test(prefix)) return '*';
      return prefix;
    };
    const startNode = (hitPoint && node.ownerDocument.elementFromPoint(hitPoint.x, hitPoint.y)) || node;
    const affectedSet = new Set();
    const addChain = el => {
      for (let cur = el; cur && cur.nodeType === 1; ) {
        if (cur.shadowRoot) return false;
        for (let i = 0; i < hoverProps.length; i++) {
          if (cur[hoverProps[i]] != null) return false;
        }
        affectedSet.add(cur);
        cur = cur.assignedSlot || cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
      }
      return true;
    };
    if (!addChain(startNode)) return false;
    const targetDoc = node.ownerDocument;
    if (targetDoc) {
      const prevHovered = targetDoc.querySelectorAll(':hover');
      for (let i = 0; i < prevHovered.length; i++) {
        if (!addChain(prevHovered[i])) return false;
      }
    }
    const affectedNodes = [...affectedSet];
    let w = node.ownerDocument && node.ownerDocument.defaultView;
    let rulesLeft = 400;
    const matchesAnyAffected = hostSel => {
      if (hostSel === '*') return true;
      for (let i = 0; i < affectedNodes.length; i++) {
        try { if (affectedNodes[i].matches(hostSel)) return true; }
        catch { return true; }
      }
      return false;
    };
    const scanSheet = (sheet, isTopDoc, inHoverScope) => {
      if (!sheet) return false;
      let rules;
      try { rules = sheet.cssRules; } catch { return false; }
      return scanRules(rules, isTopDoc, inHoverScope);
    };
    const scanRules = (rules, isTopDoc, inHoverScope) => {
      if (!rules) return true;
      for (let i = 0; i < rules.length; i++) {
        if (--rulesLeft < 0) return false;
        const r = rules[i];
        if (r.type === 3 || ('href' in r && 'styleSheet' in r)) {
          if (!scanSheet(r.styleSheet, isTopDoc, inHoverScope)) return false;
          continue;
        }
        if (('start' in r || 'end' in r) && (/:hover\b/i.test(r.start || '') || /:hover\b/i.test(r.end || ''))) {
          return false;
        }
        if (inHoverScope && r.style && !isPaintOnlyStyle(r.style)) return false;
        const hasNested = Boolean(r.cssRules && r.cssRules.length > 0);
        let childHoverScope = inHoverScope;
        if (r.selectorText && /:hover\b/i.test(r.selectorText)) {
          const selfSafe = isPaintOnlyStyle(r.style);
          if (!selfSafe || hasNested) {
            if (!isTopDoc) return false;
            let matchedHost = false;
            const parts = splitTopComma(r.selectorText);
            for (let p = 0; p < parts.length; p++) {
              if (!/:hover\b/i.test(parts[p])) continue;
              const hostSel = extractHoverHost(parts[p]);
              if (hostSel === null || matchesAnyAffected(hostSel)) { matchedHost = true; break; }
            }
            if (matchedHost) {
              if (!selfSafe) return false;
              childHoverScope = true;
            }
          }
        }
        if (hasNested && !scanRules(r.cssRules, isTopDoc, childHoverScope)) return false;
      }
      return true;
    };
    while (w) {
      const doc = w.document;
      if (!doc) return false;
      const isTargetDoc = (doc === node.ownerDocument);
      if (mayRunHoverCode(doc)) return false;
      for (let i = 0; i < hoverProps.length; i++) {
        const k = hoverProps[i];
        if (w[k] != null || doc[k] != null) return false;
      }
      if (doc.querySelector(hoverAttributes)) return false;
      if (doc.querySelector('template[shadowrootmode]')) return false;
      const sheets = doc.styleSheets;
      if (sheets) {
        for (let i = 0; i < sheets.length; i++) {
          if (!scanSheet(sheets[i], isTargetDoc, false)) return false;
        }
      }
      const adopted = doc.adoptedStyleSheets;
      if (adopted) {
        for (let i = 0; i < adopted.length; i++) {
          if (!scanSheet(adopted[i], isTargetDoc, false)) return false;
        }
      }
      if (w === window.top) break;
      if (!w.frameElement) return false;
      try { w = w.parent; } catch { return false; }
    }
    return true;
  };
  const finishStability = (stable, fast = false, recheckHover = false) => {
    if (!el.isConnected) return { count: 0 };
    if (!stable) return blocked('element position not stable');
    if (!visible(el)) return blocked('element not visible');
    if (operation !== 'hover' && !enabled(el)) return blocked('element disabled');
    const res = { ...hitTest(clickPoint(stable)), box: stable };
    if (fast && res.point && (operation === 'click' || operation === 'check')) {
      res.fastPipeline = true;
    } else if (recheckHover && res.point && operation !== 'hover') {
      res.recheckHover = true;
    }
    return res;
  };
  const animBefore = hasAnim(el);
  const treeMotion = probeTreeMotion(el);
  const canFastClick = !frame && view === window && (operation === 'click' || operation === 'check')
    && !scrolled && !animBefore && treeMotion === 1;
  const hoverSafe = canFastClick ? noHoverEffect(el, initial.localPoint) : false;
  const hoverGuardRejected = canFastClick && !hoverSafe;
  const stable = await new Promise(resolve => {
    const timer = remaining === undefined ? undefined : internalSt(() => {
      timing.cancelAnimationFrame(frame);
      resolve();
    }, Math.max(0, remaining));
    let frame = internalRaf(() => {
      const first = box();
      frame = internalRaf(() => {
        timing.clearTimeout(timer);
        const second = box();
        resolve(sameBox(first, second) ? second : undefined);
      });
    });
  });
  return finishStability(stable, canFastClick && hoverSafe, hoverGuardRejected);
}

function textQuery(value, exact = false) {
  return value instanceof RegExp ? { pattern: value.source, flags: value.flags } : { text: normalize(value), exact };
}

const unsupportedPseudoClasses = new Set(['visible', 'right-of', 'left-of', 'above', 'below', 'near', 'nth-match', 'text-matches']);

// Split on a top-level separator, leaving quotes, escapes, brackets and parentheses intact.
function splitSelectorList(selector, separator) {
  const parts = [];
  let start = 0, depth = 0, quote = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === '\\') i++;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '(') depth++;
    else if ((ch === ']' || ch === ')') && depth > 0) depth--;
    else if (ch === separator && depth === 0) {
      parts.push(selector.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selector.slice(start));
  return parts;
}

// A text engine argument: quoted text, /regex/flags, or bare text.
function parseEngineValue(raw) {
  const value = raw.trim();
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
    let closedAt = -1;
    for (let i = 1; i < value.length; i++) {
      if (value[i] === '\\') i++;
      else if (value[i] === value[0]) { closedAt = i; break; }
    }
    if (closedAt === value.length - 1) {
      return { value: value.slice(1, -1).replace(/\\(["'\\])/g, '$1'), quoted: true };
    }
  }
  const regex = /^\/(.+)\/([a-z]*)$/s.exec(value);
  if (regex) {
    try { return { regex: new RegExp(regex[1], regex[2]) }; } catch { /* fall through to plain text */ }
  }
  return { value, quoted: false };
}

// Compile one selector list item into runner selector steps.
function parseSelectorPart(part) {
  let css = part.trim();
  if (!css) throw new Error('Invalid selector: empty selector');
  if (css.startsWith('text=')) {
    const { value, quoted, regex } = parseEngineValue(css.slice(5));
    if (regex) return [{ kind: 'text', query: textQuery(regex) }];
    return [{ kind: 'text', query: textQuery(value, quoted) }];
  }
  const engine = /^([a-z][a-z-]*)=/.exec(css);
  if (engine) {
    if (engine[1] === 'css') css = css.slice(4);
    else throw new Error('Unsupported selector engine "' + engine[1] + '="');
  }
  const steps = [];
  let filters = [];
  let base = '', index = 0, depth = 0, quote = '';
  const flush = () => {
    const trimmed = base.trim();
    if (!trimmed && !filters.length) return;
    steps.push(trimmed ? { kind: 'css', query: trimmed } : { kind: 'css', query: '*' });
    for (const filter of filters) steps.push(filter);
    base = '';
    filters = [];
  };
  while (index < css.length) {
    const ch = css[index];
    if (quote) {
      base += ch;
      if (ch === '\\') {
        if (index + 1 < css.length) base += css[++index];
      } else if (ch === quote) quote = '';
      index++;
      continue;
    }
    if (ch === '\\') {
      base += ch;
      if (index + 1 < css.length) base += css[++index];
      index++;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; base += ch; index++; continue; }
    if (ch === '[') { depth++; base += ch; index++; continue; }
    if (ch === ']') { if (depth > 0) depth--; base += ch; index++; continue; }
    if (depth === 0 && filters.length > 0 && /\s|>|\+|~/.test(ch)) {
      let next = index;
      while (next < css.length && /\s/.test(css[next])) next++;
      if (next >= css.length) break;
      const combinator = css[next];
      if (combinator === '+' || combinator === '~') {
        throw new Error('Unsupported selector: sibling combinator "' + combinator + '" after text pseudo-class');
      }
      flush();
      if (combinator === '>') {
        next++;
        while (next < css.length && /\s/.test(css[next])) next++;
        base = ':scope > ';
      }
      index = next;
      continue;
    }
    if (ch === ':' && depth === 0) {
      if (css[index + 1] === ':') { base += '::'; index += 2; continue; }
      const name = /^:([a-z][a-z-]*)/i.exec(css.slice(index))?.[1]?.toLowerCase();
      const open = name && css[index + 1 + name.length] === '(' ? index + 1 + name.length : -1;
      if (name && open !== -1) {
        // Find the matching close parenthesis, honoring quotes.
        let end = open + 1, inner = 0, innerQuote = '';
        for (; end < css.length; end++) {
          const c = css[end];
          if (innerQuote) {
            if (c === '\\') end++;
            else if (c === innerQuote) innerQuote = '';
          } else if (c === '"' || c === "'") innerQuote = c;
          else if (c === '(') inner++;
          else if (c === ')') { if (inner === 0) break; inner--; }
        }
        if (end >= css.length) throw new Error('Invalid selector: unterminated :' + name + '()');
        const arg = css.slice(open + 1, end);
        if (name === 'has-text' || name === 'text' || name === 'text-is') {
          const { value, regex } = parseEngineValue(arg);
          const query = regex ? textQuery(regex) : textQuery(value, name === 'text-is');
          filters.push(name === 'has-text' ? { kind: 'filter', query } : { kind: 'filter', query, leaf: true });
          index = end + 1;
          continue;
        }
        if (unsupportedPseudoClasses.has(name)) throw new Error('Unsupported selector engine ":' + name + '()"');
        base += css.slice(index, end + 1);
        index = end + 1;
        continue;
      }
      if (name && unsupportedPseudoClasses.has(name)) throw new Error('Unsupported selector engine ":' + name + '"');
    }
    base += ch;
    index++;
  }
  flush();
  if (!steps.length) throw new Error('Invalid selector: empty selector');
  return steps;
}

// A Playwright selector string: a comma list of items, each with an optional engine prefix.
function compileSelector(page, base, selector, options) {
  if (typeof selector !== 'string') throw new TypeError('Selector must be a string');
  const parts = selector.trimStart().startsWith('text=') ? [selector] : splitSelectorList(selector, ',');
  const compiled = parts.map(parseSelectorPart);
  let result;
  if (compiled.every(steps => steps.length === 1 && steps[0].kind === 'css')) {
    result = new Locator(page, [...base, { kind: 'css', query: compiled.map(steps => steps[0].query).join(', ') }]);
  } else {
    for (const steps of compiled) {
      const candidate = new Locator(page, [...base, ...steps]);
      result = result ? result.or(candidate) : candidate;
    }
  }
  return options === undefined ? result : result.filter(options);
}

const buttonBits = { left: 1, right: 2, middle: 4 };

class Mouse {
  #x = 0;
  #y = 0;
  #buttons = 0;

  constructor(page) {
    this.page = page;
  }

  #dispatch(type, params) {
    return this.page.send('Input.dispatchMouseEvent', { x: this.#x, y: this.#y, type, buttons: this.#buttons,
      ...params, modifiers: params?.modifiers ?? this.page.modifiers });
  }

  async move(x, y, { steps = 1, modifiers } = {}) {
    const fromX = this.#x, fromY = this.#y;
    const button = Object.keys(buttonBits).find(name => this.#buttons & buttonBits[name]) ?? 'none';
    for (let step = 1; step <= steps; step++) {
      this.#x = fromX + (x - fromX) * step / steps;
      this.#y = fromY + (y - fromY) * step / steps;
      await this.#dispatch('mouseMoved', { button, modifiers });
    }
  }

  down({ button = 'left', clickCount = 1, modifiers } = {}) {
    this.#buttons |= buttonBits[button];
    return this.#dispatch('mousePressed', { button, clickCount, modifiers });
  }

  up({ button = 'left', clickCount = 1, modifiers } = {}) {
    this.#buttons &= ~buttonBits[button];
    return this.#dispatch('mouseReleased', { button, clickCount, modifiers });
  }

  async click(x, y, { button, clickCount = 1, delay: hold = 0, fastPipeline = false, modifiers = this.page.modifiers } = {}) {
    const btn = button === undefined ? 'left' : button;
    if (!hold && (clickCount === 1 || (fastPipeline && clickCount === 2)) && Object.hasOwn(buttonBits, btn)) {
      const moveBtn = Object.keys(buttonBits).find(name => this.#buttons & buttonBits[name]) ?? 'none';
      let buttons = this.#buttons;
      const cmds = [
        ['Input.dispatchMouseEvent', { x, y, type: 'mouseMoved', buttons, button: moveBtn, modifiers }],
      ];
      for (let count = 1; count <= clickCount; count++) {
        buttons |= buttonBits[btn];
        cmds.push(['Input.dispatchMouseEvent', { x, y, type: 'mousePressed', buttons, button: btn, clickCount: count, modifiers }]);
        buttons &= ~buttonBits[btn];
        cmds.push(['Input.dispatchMouseEvent', { x, y, type: 'mouseReleased', buttons, button: btn, clickCount: count, modifiers }]);
      }
      await this.page.sendBatch(cmds);
      this.#x = x;
      this.#y = y;
      this.#buttons = buttons;
      return;
    }
    await this.move(x, y, { modifiers });
    for (let count = 1; count <= clickCount; count++) {
      await this.down({ button, clickCount: count, modifiers });
      if (hold) await delay(hold, undefined, { signal: this.page.signal });
      await this.up({ button, clickCount: count, modifiers });
    }
  }

  async downUp({ button = 'left', clickCount = 1, modifiers = this.page.modifiers } = {}) {
    let buttons = this.#buttons | buttonBits[button];
    const downParams = { x: this.#x, y: this.#y, type: 'mousePressed', buttons, button, clickCount, modifiers };
    buttons &= ~buttonBits[button];
    const upParams = { x: this.#x, y: this.#y, type: 'mouseReleased', buttons, button, clickCount, modifiers };
    await this.page.sendBatch([
      ['Input.dispatchMouseEvent', downParams],
      ['Input.dispatchMouseEvent', upParams],
    ]);
    this.#buttons = buttons;
  }

  dblclick(x, y, options) { return this.click(x, y, { ...options, clickCount: 2 }); }
  wheel(deltaX, deltaY) { return this.#dispatch('mouseWheel', { deltaX, deltaY }); }
  hasPressedButtons() { return this.#buttons !== 0; }
}

const scriptSource = (fn, arg) => typeof fn === 'function'
  ? functionSource(fn) + '(' + argumentSource(encodeArgument(arg)) + ')' : fn;

export async function initScriptSource(script, arg) {
  if (typeof script === 'object') script = script.content ?? await readFile(script.path, 'utf8');
  return scriptSource(script, arg);
}

/** Calls a function with an object that `Page.inspect()` or a handle returned. */
function callElement(page, { objectId, sessionId, frameId }, fn, arg, byValue = true) {
  const frame = page.frameById(frameId);
  const handle = createHandle(page, frame, sessionId, { type: 'object', objectId });
  return byValue ? handle.evaluate(fn, arg) : handle.evaluateHandle(fn, arg);
}

async function insertStyleTag({ url, content }) {
  const element = document.createElement(url === undefined ? 'style' : 'link');
  if (url === undefined) {
    element.type = 'text/css';
    element.textContent = content;
  } else {
    element.rel = 'stylesheet';
    element.href = url;
  }
  const loaded = new Promise((resolve, reject) => {
    element.addEventListener('load', resolve, { once: true });
    element.addEventListener('error', () => reject(new Error(
      url === undefined ? 'Failed to load inline stylesheet' : 'Failed to load stylesheet: ' + url,
    )), { once: true });
  });
  document.head.appendChild(element);
  await loaded;
  return element;
}

async function insertScriptTag({ url, content, type }) {
  const script = document.createElement('script');
  let failure;
  if (url) {
    script.src = url;
    if (type) script.type = type;
    const loaded = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(new Error('Failed to load script at ' + script.src));
    });
    document.head.appendChild(script);
    await loaded;
    return script;
  }
  script.type = type || 'text/javascript';
  script.text = content;
  script.onerror = error => { failure = error; };
  document.head.appendChild(script);
  if (failure) throw failure;
  return script;
}

async function setFiles(page, files, getElement, release = true) {
  const items = Array.isArray(files) ? files : [files];
  let paths, payloads, directory = false;
  if (items.length > 0 && items.every(item => typeof item === 'string')) {
    paths = items.map(item => resolve(item));
    const entries = await Promise.all(paths.map(path => stat(path)));
    directory = entries.some(entry => entry.isDirectory());
    if (directory && paths.length > 1) throw new Error('Expected a single directory path');
  } else {
    payloads = items.map(item => {
      if (typeof item?.name !== 'string' || typeof item.mimeType !== 'string' || !Buffer.isBuffer(item.buffer)) {
        throw new TypeError('Expected file paths or file payloads with name, mimeType, and buffer');
      }
      return { name: item.name, mimeType: item.mimeType, base64: item.buffer.toString('base64') };
    });
  }
  const target = await getElement({ hasFiles: items.length > 0, multiple: items.length > 1, directory });
  const { objectId, sessionId } = target;
  try {
    if (paths) await page.sendTo(sessionId, 'DOM.setFileInputFiles', { files: paths, objectId });
    else await callElement(page, target, (input, payloads) => {
      const transfer = new DataTransfer();
      for (const { name, mimeType, base64 } of payloads) {
        const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
        transfer.items.add(new File([bytes], name, { type: mimeType }));
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, payloads);
  } finally {
    if (release) await page.release(objectId, sessionId);
  }
}

export function checkHeaders(headers) {
  const entries = Object.entries(headers).filter(([, value]) => value !== undefined);
  for (const [name, value] of entries) {
    if (typeof value !== 'string') throw new Error(`Expected value of header "${name}" to be String, but "${typeof value}" is found.`);
  }
  return Object.fromEntries(entries);
}

const inspectSource = '(' + inspect + ')';
const isoInspectorSource = "if(typeof location!=='undefined'&&location.href==='about:blank'){}else{globalThis.__bwInspect=" + inspectSource + ';}';
const callInspector = 'function (args) { return (0, this)(args); }';

function mediaParams({ media, colorScheme, reducedMotion, forcedColors, contrast }) {
  return {
    media: media ?? '',
    features: [
      { name: 'prefers-color-scheme', value: colorScheme ?? '' },
      { name: 'prefers-reduced-motion', value: reducedMotion ?? '' },
      { name: 'forced-colors', value: forcedColors ?? '' },
      { name: 'prefers-contrast', value: contrast ?? '' },
    ],
  };
}

/** A function that checks a URL against a glob, RegExp or predicate, or accepts all when there is none. */
function urlMatcher(url, baseURL) {
  if (url === undefined || url === '') return () => true;
  if (typeof url === 'string') return globUrlMatcher(url, baseURL);
  if (url instanceof RegExp) return href => new RegExp(url).test(href);
  if (typeof url === 'function') return href => url(new URL(href));
  throw new TypeError('url: expected a string, RegExp or predicate function');
}

export class DownloadStore {
  #directory;
  #enabled;
  #pending = new Map();

  constructor(client, browserContextId, pages) {
    this.client = client;
    this.browserContextId = browserContextId;
    this.pages = pages;
  }

  #event = ({ method, params }) => {
    if (method === 'Browser.downloadWillBegin') {
      const page = this.pages().find(page => page.sessionInfo().frameId === params.frameId);
      if (!page) return;
      const { guid, url, suggestedFilename } = params;
      const { promise, resolve } = Promise.withResolvers();
      this.#pending.set(guid, resolve);
      const file = join(this.#directory, guid);
      let deleted = false;
      const path = async () => {
        const failure = await promise;
        if (failure) throw new Error(failure);
        return file;
      };
      const readable = async () => {
        if (deleted) throw new Error(closedMessage());
        return path();
      };
      page.announce('download', {
        page: () => page, url: () => url, suggestedFilename: () => suggestedFilename,
        path, failure: () => promise,
        async saveAs(destination) {
          const source = await readable();
          await mkdir(dirname(destination), { recursive: true });
          await copyFile(source, destination);
        },
        createReadStream: async () => createReadStream(await readable()),
        cancel: async () => {
          await this.client.send('Browser.cancelDownload', { guid, browserContextId: this.browserContextId });
        },
        async delete() {
          await path();
          deleted = true;
          await rm(file, { force: true });
        },
      });
    } else if (method === 'Browser.downloadProgress' && params.state !== 'inProgress') {
      this.#pending.get(params.guid)?.(params.state === 'completed' ? null : params.state);
      this.#pending.delete(params.guid);
    }
  };

  enable() {
    if (!this.#enabled) {
      this.#directory = mkdtempSync(join(tmpdir(), 'bloodwright-download-'));
      this.client.on('event', this.#event);
      this.#enabled = this.client.send('Browser.setDownloadBehavior', {
        browserContextId: this.browserContextId, behavior: 'allowAndName', downloadPath: this.#directory, eventsEnabled: true,
      });
    }
    return this.#enabled;
  }

  async close() {
    if (!this.#directory) return;
    this.client.off('event', this.#event);
    for (const resolve of this.#pending.values()) resolve('Browser context closed');
    this.#pending.clear();
    await rm(this.#directory, { recursive: true, force: true });
  }
}

// The lifecycle event of the browser for each load state. The runner tracks an idle network itself.
const lifecycleEvents = { load: 'load', domcontentloaded: 'DOMContentLoaded', networkidle: 'load', commit: 'commit' };

function checkWaitUntil(waitUntil) {
  if (!Object.hasOwn(lifecycleEvents, waitUntil)) throw new Error('waitUntil: expected one of (load|domcontentloaded|networkidle|commit)');
}

export class Page extends DirectPage {
  get request() { return this.context().request; }

  #clock;
  #closeContext;
  #geolocation;
  #inspector;
  #viewport;
  #motionEv = '_m' + randomBytes(5).toString('hex');
  #motionPromise;
  #tainted = false;
  #isoWorld = '__bw_iso_' + randomBytes(5).toString('hex');
  #isoInstalled = false;
  #isoContextId;
  #isoCreating;
  #frameContexts = new Map();
  #childFrames = new Map();
  #childRuntimeEnabled = new Set();
  #network;
  #requests = new Map();
  #traffic = new PageNetwork(this, (...args) => this.announce(...args));
  #messages = new PageMessages(this, (...args) => this.announce(...args));
  #workers = new Map();
  #dialog;
  #enabledEvents = new Map();
  #networkLoader;
  #domContentLoaded = false;
  #lastNetworkActivity = performance.now();
  #networkIdle = false;
  #extraHeaders;
  #opener;
  #bindings = new Map();
  #documentScripts = new Set();
  #locatorHandlers = new Set();
  #locatorHandlerRunning = false;

  constructor(client, targetId, options, getScope, contextRoutes) {
    super(client, targetId);
    // A page default overrides the context's, which may change later.
    this.options = Object.create(options);
    this.getScope = getScope;
    this.routing = new PageRoutes(this, contextRoutes, (method, params) => super.send(method, params));
    this.mouse = new Mouse(this);
    this.#clock = new Clock(this, (fn, arg) => this.#addInitScript(scriptSource(fn, arg)));
    this.media = {};
    manageListeners(this);
    this.on('newListener', event => this.#listenerAdded(event));
    this.on('removeListener', event => this.#listenerRemoved(event));
    this.on('protocol', (method, params) => {
      if (method === 'Runtime.executionContextCreated') {
        const ctx = params?.context;
        if (ctx?.auxData?.isDefault && ctx.auxData.frameId) {
          this.#frameContexts.set(ctx.auxData.frameId, ctx.id);
        }
        if (ctx?.name === this.#isoWorld && ctx.auxData?.isDefault === false
            && ctx.auxData?.frameId === this.sessionInfo().frameId) {
          this.#isoContextId = ctx.id;
        }
      } else if (method === 'Runtime.executionContextDestroyed') {
        for (const [frameId, id] of this.#frameContexts) {
          if (id === params?.executionContextId) this.#frameContexts.delete(frameId);
        }
        if (params?.executionContextId === this.#isoContextId) {
          this.#isoContextId = undefined;
          this.#isoCreating = undefined;
        }
      } else if (method === 'Runtime.executionContextsCleared') {
        this.#frameContexts.clear();
        const inspector = this.#inspector;
        this.#inspector = undefined;
        this.#isoContextId = undefined;
        this.#isoCreating = undefined;
        if (inspector) void inspector.then(id => this.release(id), () => {});
      } else if (method === 'Page.frameNavigated' && !params.frame.parentId) {
        this.#domContentLoaded = false;
        const inspector = this.#inspector;
        this.#inspector = undefined;
        if (inspector) void inspector.then(id => this.release(id), () => {});
      }
      this.#trackFrames(method, params);
      if (method === 'Page.lifecycleEvent' && params.name === 'init') {
        const main = params.frameId === this.sessionInfo().frameId;
        for (const [id, request] of this.#requests) {
          if ((main || request.frameId === params.frameId) && request.loaderId !== params.loaderId) this.#requests.delete(id);
        }
        if (main) {
          this.#networkLoader = params.loaderId;
          this.#resetNetworkIdle();
        }
      } else if (method === 'Network.requestWillBeSent') {
        const { requestId, frameId, loaderId, type } = params;
        const stale = frameId === this.sessionInfo().frameId && loaderId && this.#networkLoader
          && loaderId !== this.#networkLoader && type !== 'Document';
        if (!stale) {
          if (!this.#requests.size && performance.now() - this.#lastNetworkActivity >= 500) this.#networkIdle = true;
          this.#requests.set(requestId, { frameId, loaderId });
        }
      } else if (method === 'Page.frameDetached') {
        this.#frameContexts.delete(params.frameId);
        let removed = false;
        for (const [id, request] of this.#requests) {
          if (request.frameId === params.frameId) removed = this.#requests.delete(id) || removed;
        }
        if (removed && !this.#requests.size) this.#lastNetworkActivity = performance.now();
      }
      if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
        if (this.#requests.delete(params.requestId) && !this.#requests.size) this.#lastNetworkActivity = performance.now();
      }
      this.#observe(method, params);
      if (method === 'Runtime.bindingCalled') this.#bindingCalled(params);
      if (method === 'Page.loadEventFired') this.announce('load', this, { contextEvent: 'pageload' });
      else if (method === 'Page.domContentEventFired') {
        this.#domContentLoaded = true;
        this.emit('domcontentloaded', this);
      }
      else if (method === 'Inspector.targetCrashed') this.emit('crash', this);
      else if (method === 'Page.javascriptDialogOpening') this.#openDialog(params);
      else if (method === 'Page.javascriptDialogClosed') this.#closeDialog();
      else if (method === 'Page.fileChooserOpened' && params.backendNodeId !== undefined) void this.#fileChooser(params);
    });
    this.on('frameprotocol', (method, params, sessionId) => {
      this.#trackFrames(method, params);
      this.#observe(method, params, sessionId);
      if (method === 'Runtime.bindingCalled') this.#bindingCalled(params, sessionId);
      if (method === 'Page.javascriptDialogOpening') this.#openDialog(params, sessionId);
    });
    this.on('workerprotocol', (method, params, sessionId) => {
      const worker = this.#workers.get(sessionId);
      if (!worker) return;
      if (method === 'Inspector.workerScriptLoaded') worker.started();
      this.#observe(method, params, sessionId, worker);
    });
    Object.assign(this.keyboard, {
      insertText: text => this.send('Input.insertText', { text }),
      type: async (text, { delay: pause = 0, signal = this.signal } = {}) => {
        for (const char of text) {
          signal?.throwIfAborted();
          await this.press(char === '\n' ? 'Enter' : char === '\t' ? 'Tab' : char);
          if (pause) await delay(pause, undefined, { signal });
        }
      },
    });
  }

  #observe(method, params, sessionId, worker) {
    this.#traffic.onProtocol(method, params, sessionId, worker);
    this.#messages.onProtocol(method, params, sessionId, worker);
  }

  /** Emits an event on the page and its context, in Playwright's order. */
  announce(event, value, { contextEvent = event, contextValue = value, pageFirst = false } = {}) {
    const context = this.context?.();
    const handled = pageFirst && this.emit(event, value);
    const inContext = context?.emit(contextEvent, contextValue) ?? false;
    return (pageFirst ? handled : this.emit(event, value)) || inContext;
  }

  #openDialog({ type, message, defaultPrompt, hasBrowserHandler }, sessionId) {
    const answer = async (verb, params) => {
      if (this.#dialog?.value !== dialog || this.#dialog.handled) throw new Error(`Cannot ${verb} dialog which is already handled!`);
      this.#dialog.handled = true;
      await this.sendTo(sessionId, 'Page.handleJavaScriptDialog', params);
      this.#closeDialog();
    };
    const dialog = {
      page: () => this, type: () => type, message: () => message, defaultValue: () => defaultPrompt ?? '',
      accept: promptText => answer('accept', { accept: true, promptText }),
      dismiss: () => answer('dismiss', { accept: false }),
    };
    this.#dialog = { value: dialog, handled: false };
    if (!this.announce('dialog', dialog) && hasBrowserHandler !== false) {
      void (type === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {});
    }
  }

  #closeDialog() {
    const dialog = this.#dialog?.value;
    this.#dialog = undefined;
    if (dialog) this.announce('dialogclosed', dialog);
  }

  mainFrameNavigated(frame) { this.announce('framenavigated', frame); }

  // #openDialog answers the dialogs that nobody listens for.
  handlesDialogs() { return true; }

  targetFilter() { return [{ type: 'iframe' }, { type: 'worker' }]; }
  workers() { return [...this.#workers.values()]; }

  workerAttached(sessionId, { url }) {
    const worker = new Worker(this, sessionId, url);
    this.#workers.set(sessionId, worker);
    const commands = [
      ['Runtime.enable', {}], ['Network.enable', {}], ...this.frameCommands().filter(([method]) => method === 'Emulation.setUserAgentOverride'),
      ['Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'worker' }] }],
      ['Runtime.runIfWaitingForDebugger', {}],
    ];
    for (const [method, params] of commands) void this.client.send(method, params, sessionId).catch(() => {});
    this.emit('worker', worker);
  }

  workerDetached(sessionId) {
    const worker = this.#workers.get(sessionId);
    this.#workers.delete(sessionId);
    worker?.close();
  }

  frameByContext(sessionId, contextId) {
    const prefix = sessionId === undefined ? '' : sessionId + ':';
    for (const [key, id] of this.#frameContexts) {
      if (id === contextId && key.startsWith(prefix) && (prefix || !key.includes(':'))) return this.frameById(key.slice(prefix.length));
    }
  }

  async requests() { return this.#traffic.requests(); }
  async consoleMessages({ filter } = {}) { return this.#messages.console.list(filter); }
  async clearConsoleMessages() { this.#messages.console.clear(); }
  async pageErrors({ filter } = {}) { return this.#messages.errors.list(filter); }
  async clearPageErrors() { this.#messages.errors.clear(); }

  async #fileChooser({ backendNodeId, frameId, mode }) {
    const isMultiple = mode === 'selectMultiple';
    const { object } = await this.send('DOM.resolveNode', { backendNodeId });
    const element = createHandle(this, this.frameById(frameId), undefined, object);
    this.emit('filechooser', {
      page: () => this, isMultiple: () => isMultiple, element: () => element,
      setFiles: files => setFiles(this, files, async ({ multiple }) => {
        if (multiple && !isMultiple) throw new Error('File input does not support multiple files');
        return element.remote();
      }, false),
    });
  }

  #trackFrames(method, params) {
    if (method === 'Page.frameAttached') {
      const parent = this.#childFrames.get(params.parentFrameId)
        ?? (params.parentFrameId === this.sessionInfo().frameId ? this.mainFrame() : undefined);
      if (parent && !this.#childFrames.has(params.frameId)) this.announce('frameattached', this.childFrame(params.frameId, parent));
    } else if (method === 'Page.frameNavigated') {
      const frame = params.frame.id === this.sessionInfo().frameId ? this.mainFrame() : this.#childFrames.get(params.frame.id);
      if (!frame) return;
      for (const child of frame.childFrames()) this.#detachFrame(child);
      frame.navigated(params.frame);
      if (frame === this.mainFrame()) this.#messages.navigated();
      else this.announce('framenavigated', frame);
    } else if (method === 'Page.navigatedWithinDocument') {
      const frame = this.#childFrames.get(params.frameId);
      frame?.navigated({ url: params.url });
      if (frame) this.announce('framenavigated', frame);
    } else if (method === 'Page.frameDetached' && params.reason !== 'swap') {
      const frame = this.#childFrames.get(params.frameId);
      if (frame) this.#detachFrame(frame);
    }
  }

  async frameAttached(sessionId, frameId) {
    for (const method of ['Network.enable', 'Log.enable']) void this.client.send(method, {}, sessionId).catch(() => {});
    void this.getFrameDefaultContextId(sessionId, frameId);
    await this.client.send('Page.enable', {}, sessionId);
    const { frameTree } = await this.client.send('Page.getFrameTree', {}, sessionId);
    const add = ({ frame, childFrames = [] }, parent) => {
      const known = parent ? this.childFrame(frame.id, parent) : this.#childFrames.get(frameId);
      known?.navigated(frame);
      if (known) for (const child of childFrames) add(child, known);
    };
    add(frameTree);
  }

  #detachFrame(frame) {
    for (const child of frame.childFrames()) this.#detachFrame(child);
    for (const [id, known] of this.#childFrames) if (known === frame) this.#childFrames.delete(id);
    frame.detach();
    this.announce('framedetached', frame);
  }

  childFrame(id, parent) {
    let frame = this.#childFrames.get(id);
    if (!frame) this.#childFrames.set(id, frame = new Frame(this, id, parent));
    return frame;
  }

  frameById(id) { return this.#childFrames.get(id) ?? this.mainFrame(); }

  createMainFrame() { return new Frame(this); }
  frames() { return [this.mainFrame(), ...this.#childFrames.values()]; }
  evaluateHandle(expression, arg) { return this.mainFrame().evaluateHandle(expression, arg); }

  get clock() { return this.#clock; }
  get signal() { return this.getScope()?.signal; }

  async trackStep(label, action) {
    const pending = this.getScope()?.pendingSteps;
    const step = { label };
    pending?.add(step);
    try { return await action(step); }
    finally { pending?.delete(step); }
  }

  static async create(client, contextId, options, getScope, contextRoutes, closeContext) {
    const targets = watchTargets(client);
    await targets.ready;
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank', browserContextId: contextId });
    return Page.open(client, { targetId, session: targets.session(targetId) }, options, getScope, contextRoutes, closeContext);
  }

  /** Prepares a page the browser attached to and then lets it run. `prepare` can add settings before its first script. */
  static async open(client, { targetId, session }, options, getScope, contextRoutes, closeContext, prepare) {
    const page = new Page(client, targetId, options, getScope, contextRoutes);
    page.openSession = () => session;
    page.#closeContext = closeContext;
    try {
      const viewport = options.viewport === undefined ? { width: 1280, height: 720 } : options.viewport;
      page.#viewport = viewport && { width: viewport.width, height: viewport.height };
      const commands = [['Runtime.enable', {}], ['Network.enable', {}], ['Log.enable', {}], ['Emulation.setFocusEmulationEnabled', { enabled: true }]];
      if (viewport) commands.push(['Emulation.setDeviceMetricsOverride', {
        ...viewport, deviceScaleFactor: 1, mobile: false,
      }]);
      const { colorScheme, reducedMotion } = options;
      if (colorScheme !== undefined || reducedMotion !== undefined) {
        if (colorScheme !== undefined) page.media.colorScheme = colorScheme;
        if (reducedMotion !== undefined) page.media.reducedMotion = reducedMotion;
        commands.push(['Emulation.setEmulatedMedia', mediaParams(page.media)]);
      }
      commands.push(...page.frameCommands());
      await page.attach(commands);
      const { timezoneId } = options;
      if (timezoneId) {
        try { await page.send('Emulation.setTimezoneOverride', { timezoneId }); }
        catch (error) {
          if (error.message.includes('Invalid timezone')) throw new Error('Invalid timezone ID: ' + timezoneId, { cause: error });
          if (!error.message.includes('Timezone override is already in effect')) throw error;
        }
      }
      if (options.extraHTTPHeaders) await page.updateExtraHeaders();
      await page.routing.update();
      await prepare?.(page);
      await page.send('Runtime.runIfWaitingForDebugger');
      return page;
    } catch (error) {
      page.dispose();
      await client.send('Target.closeTarget', { targetId }).catch(() => {});
      throw error;
    }
  }

  static fromSession(client, targetId, sessionId, frameId, options, getScope, contextRoutes, motionEv, motionPromise, isoWorld, isoInstalled) {
    const page = new Page(client, targetId, options, getScope, contextRoutes);
    const viewport = options.viewport === undefined ? { width: 1280, height: 720 } : options.viewport;
    page.#viewport = viewport && { width: viewport.width, height: viewport.height };
    if (options.colorScheme !== undefined) page.media.colorScheme = options.colorScheme;
    if (options.reducedMotion !== undefined) page.media.reducedMotion = options.reducedMotion;
    if (motionEv) page.#motionEv = motionEv;
    if (motionPromise) page.#motionPromise = motionPromise;
    if (isoWorld) {
      page.#isoWorld = isoWorld;
      page.#isoInstalled = Boolean(isoInstalled);
    }
    page.attachExisting(sessionId, frameId, 'about:blank');
    return page;
  }

  static async resetForRecycle(client, browserContextId, targetId, sessionId, frameId, origins = []) {
    let currentFrameId = frameId;
    const { promise: loaded, resolve: onLoaded, reject: onLoadErr } = Promise.withResolvers();
    void loaded.catch(() => {});
    let loaderId;
    let sawLoad = false;
    const seenLoaders = new Set();
    let timedOut = false;
    const { promise: deadlinePromise, reject: onDeadline } = Promise.withResolvers();
    void deadlinePromise.catch(() => {});
    const timer = setTimeout(() => {
      timedOut = true;
      const err = new Error('Recycle timed out');
      onLoadErr(err);
      onDeadline(err);
    }, 2000);
    const onEvent = msg => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Page.javascriptDialogOpening') {
        const accept = msg.params?.type === 'beforeunload';
        void client.send('Page.handleJavaScriptDialog', { accept }, sessionId).catch(() => {});
      } else if (msg.method === 'Page.frameNavigated' && !msg.params.frame?.parentId) {
        currentFrameId = msg.params.frame.id;
      } else if (msg.method === 'Page.lifecycleEvent' && msg.params.frameId === currentFrameId && msg.params.name === 'load') {
        if (loaderId) {
          if (msg.params.loaderId === loaderId) { sawLoad = true; onLoaded(); }
        } else {
          seenLoaders.add(msg.params.loaderId);
        }
      }
    };
    const onDisc = () => {
      const err = new Error('CDP disconnected during recycle');
      onLoadErr(err);
      onDeadline(err);
    };
    client.on('event', onEvent);
    client.once('disconnect', onDisc);
    try {
      const runReset = async () => {
        const runBatch = (cmds, opts) => (typeof client.sendBatch === 'function'
          ? client.sendBatch(cmds, opts)
          : (opts?.settled ? Promise.allSettled : Promise.all).call(Promise, cmds.map(([m, p, s]) => client.send(m, p, s))));
        const [, navOutcome] = await runBatch([
          ['Runtime.evaluate', { expression: 'try{sessionStorage.clear();}catch{}' }, sessionId],
          ['Page.navigate', { url: 'about:blank' }, sessionId],
        ], { settled: true });
        if (navOutcome.status === 'rejected') throw navOutcome.reason;
        const nav = navOutcome.value;
        if (nav?.errorText) throw new Error(nav.errorText);
        loaderId = nav?.loaderId;
        if (loaderId && !sawLoad && !seenLoaders.has(loaderId)) await loaded;
        if (timedOut) throw new Error('Recycle timed out');
        const clearBatch = [
          ['Runtime.evaluate', { expression: "window.name = ''" }, sessionId],
          ...origins.map(origin => ['Storage.clearDataForOrigin', { origin, storageTypes: 'all' }, sessionId]),
          ['Storage.clearCookies', { browserContextId }],
          ['Network.clearBrowserCache', {}, sessionId],
          ['Browser.resetPermissions', { browserContextId }],
          ['Page.resetNavigationHistory', {}, sessionId],
          ['Target.getTargets', {}],
        ];
        const results = await runBatch(clearBatch);
        const targets = results.at(-1)?.targetInfos ?? [];
        const ctxTargets = targets.filter(t => t.browserContextId === browserContextId);
        if (ctxTargets.length !== 1 || ctxTargets[0].targetId !== targetId || ctxTargets[0].type !== 'page') {
          throw new Error('BrowserContext had unexpected targets during recycle');
        }
        return { frameId: currentFrameId };
      };
      return await Promise.race([runReset(), deadlinePromise]);
    } finally {
      clearTimeout(timer);
      client.off('event', onEvent);
      client.off('disconnect', onDisc);
    }
  }

  #isChromium() {
    return this.options.engine !== 'blood'
      && !/(?:^|[\\/])blood-browser(?:\.exe)?$/i.test(this.options.executablePath ?? '');
  }

  isRecyclable() {
    if (this.#tainted || this.isClosed() || !this.#isChromium()) return false;
    if (this.options.storageState !== undefined || this.options.extraHTTPHeaders !== undefined) return false;
    if (this.mouse.hasPressedButtons() || this.hasPressedKeys()) return false;
    if (Object.hasOwn(this.client, 'send')) return false;
    const { sessionId, frameId, sawSubframe, sawNonHttpOrigin } = this.sessionInfo();
    if (sawSubframe || sawNonHttpOrigin) return false;
    return Boolean(sessionId && frameId);
  }

  recycleDescriptor() {
    const { sessionId, frameId, origins } = this.sessionInfo();
    return {
      targetId: this.targetId,
      sessionId,
      frameId,
      origins,
      motionEv: this.#motionEv,
      motionPromise: this.#motionPromise ?? null,
      isoWorld: this.#isoWorld,
      isoInstalled: this.#isoInstalled,
    };
  }

  #ensureMotionTracker() {
    if (!this.#isChromium()) return Promise.resolve();
    if (!this.#motionPromise) {
      const p = this.sendBatch([
        ['Page.addScriptToEvaluateOnNewDocument', { source: buildMotionTrackerSource(this.#motionEv) }],
        ['Page.addScriptToEvaluateOnNewDocument', { source: isoInspectorSource, worldName: this.#isoWorld }],
      ]).then(() => {
        this.#isoInstalled = true;
      }, err => {
        if (this.#motionPromise === p) this.#motionPromise = undefined;
        throw err;
      });
      this.#motionPromise = p;
    }
    return this.#motionPromise;
  }

  async close() {
    this.#tainted = true;
    return this.#closeContext ? this.#closeContext() : super.close();
  }

  async [Symbol.asyncDispose]() { await this.close(); }

  setDefaultTimeout(timeout) { this.options.timeout = timeout; }
  setDefaultNavigationTimeout(timeout) { this.options.navigationTimeout = timeout; }

  get navigationTimeout() {
    const own = name => Object.hasOwn(this.options, name) ? this.options[name] : undefined;
    return own('navigationTimeout') ?? own('timeout') ?? this.options.navigationTimeout ?? this.options.timeout;
  }

  async setExtraHTTPHeaders(headers) {
    this.#tainted = true;
    this.#extraHeaders = checkHeaders(headers);
    await this.updateExtraHeaders();
  }

  async updateExtraHeaders() {
    await this.#ensureNetwork();
    const headers = new Map();
    for (const [name, value] of [...Object.entries(this.options.extraHTTPHeaders ?? {}), ...Object.entries(this.#extraHeaders ?? {})]) {
      headers.set(name.toLowerCase(), [name, value]);
    }
    await this.send('Network.setExtraHTTPHeaders', { headers: Object.fromEntries(headers.values()) });
  }

  setOpener(page) { this.#opener = page; }
  async opener() { return this.#opener && !this.#opener.isClosed() ? this.#opener : null; }

  async clearCache() { await this.send('Network.clearBrowserCache'); }

  send(method, params) {
    this.signal?.throwIfAborted();
    return super.send(method, params);
  }

  route(...args) {
    this.#tainted = true;
    return this.routing.routes.route(...args);
  }
  unroute(...args) {
    this.#tainted = true;
    return this.routing.routes.unroute(...args);
  }
  unrouteAll() {
    this.#tainted = true;
    return this.routing.routes.unrouteAll();
  }

  sendBatch(commands) {
    this.signal?.throwIfAborted();
    return super.sendBatch(commands);
  }

  dispose() {
    if (this.isClosed()) return;
    this.#traffic.dispose();
    this.routing.dispose();
    super.dispose();
    for (const sessionId of [...this.#workers.keys()]) this.workerDetached(sessionId);
    this.announce('close', this, { contextEvent: 'pageclose' });
  }

  evaluate(expression, arg) { return this.mainFrame().evaluate(expression, arg); }

  /** Evaluates out of reach of the page's own overrides. */
  async evaluateIsolated(fn, arg) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      contextId: await this.#ensureIsoContext(), expression: resultSource(scriptSource(fn, arg)), awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw thrown(exceptionDetails);
    return decodeResult(result);
  }

  async #installInspector() {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression: inspectSource });
    if (exceptionDetails) throw thrown(exceptionDetails);
    return result.objectId;
  }

  async #ensureIsoContext() {
    if (this.#isoContextId !== undefined) return this.#isoContextId;
    if (!this.#isoCreating) {
      const creating = (async () => {
        const frameId = this.sessionInfo().frameId;
        const { executionContextId } = await this.send('Page.createIsolatedWorld', {
          frameId, worldName: this.#isoWorld,
        });
        await this.send('Runtime.evaluate', {
          contextId: executionContextId,
          expression: 'if (!globalThis.__bwInspect) { ' + isoInspectorSource + ' }',
          returnByValue: true,
        });
        if (this.#isoCreating === creating) this.#isoContextId = executionContextId;
        return executionContextId;
      })().finally(() => {
        if (this.#isoCreating === creating) this.#isoCreating = undefined;
      });
      this.#isoCreating = creating;
    }
    return this.#isoCreating;
  }

  get isoWorld() { return this.#isoWorld; }

  async getFrameDefaultContextId(sessionId, frameId) {
    if (sessionId === undefined) return this.#frameContexts.get(frameId);
    const key = sessionId + ':' + frameId;
    if (this.#frameContexts.has(key)) return this.#frameContexts.get(key);
    if (!this.#childRuntimeEnabled.has(sessionId)) {
      this.#childRuntimeEnabled.add(sessionId);
      const onEvent = message => {
        if (message.sessionId !== sessionId) return;
        const { method, params } = message;
        if (method === 'Runtime.executionContextCreated') {
          const ctx = params?.context;
          if (ctx?.auxData?.isDefault && ctx.auxData.frameId) {
            this.#frameContexts.set(sessionId + ':' + ctx.auxData.frameId, ctx.id);
          }
        } else if (method === 'Runtime.executionContextDestroyed') {
          for (const [k, id] of this.#frameContexts) {
            if (k.startsWith(sessionId + ':') && id === params?.executionContextId) this.#frameContexts.delete(k);
          }
        } else if (method === 'Runtime.executionContextsCleared') {
          for (const k of [...this.#frameContexts.keys()]) {
            if (k.startsWith(sessionId + ':')) this.#frameContexts.delete(k);
          }
        }
      };
      this.client.on('event', onEvent);
      this.closedSignal.addEventListener('abort', () => this.client.off('event', onEvent), { once: true });
      try { await this.sendTo(sessionId, 'Runtime.enable', {}); }
      catch { return undefined; }
    }
    return this.#frameContexts.get(key);
  }

  async inspect(args, { returnByValue = true, userGesture = true } = {}) {
    const payload = this.#motionPromise ? { ...args, motionEv: this.#motionEv } : args;
    if (hasFrameSelector(args.selectors)) {
      return inspectAcrossFrames(this, payload, { returnByValue, userGesture }, { inspectSource, decode: remoteValue, thrown });
    }
    if (returnByValue && this.#isoInstalled && this.#isChromium() && this.url() !== 'about:blank') {
      const expr = 'globalThis.__bwInspect ? globalThis.__bwInspect(' + JSON.stringify(payload) + ') : { __needIso: true }';
      for (let attempt = 0; attempt < 2; attempt++) {
        let contextId = this.#isoContextId;
        if (contextId === undefined) {
          try { contextId = await this.#ensureIsoContext(); }
          catch { break; }
        }
        let response;
        try {
          response = await this.send('Runtime.evaluate', {
            contextId, expression: expr, awaitPromise: true, returnByValue: true, userGesture,
          });
        } catch (error) {
          if (this.#isoContextId === contextId) this.#isoContextId = undefined;
          if (!attempt && /Could not find object with given id|Cannot find context with|Execution context was destroyed/.test(error.message)) {
            continue;
          }
          throw error;
        }
        if (response.exceptionDetails) throw thrown(response.exceptionDetails);
        const val = remoteValue(response.result);
        if (val && typeof val === 'object' && val.__needIso) {
          if (this.#isoContextId === contextId) this.#isoContextId = undefined;
          try {
            await this.send('Runtime.evaluate', { contextId, expression: isoInspectorSource, returnByValue: true });
            if (this.#isoContextId === undefined) this.#isoContextId = contextId;
          } catch {
            if (this.#isoContextId === contextId) this.#isoContextId = undefined;
          }
          continue;
        }
        return val;
      }
    }
    for (let attempt = 0; ; attempt++) {
      const inspector = this.#inspector ??= this.#installInspector();
      let response;
      try {
        response = await this.send('Runtime.callFunctionOn', {
          objectId: await inspector, functionDeclaration: callInspector,
          arguments: [{ value: payload }], awaitPromise: true, returnByValue, userGesture,
        });
      } catch (error) {
        if (this.#inspector === inspector) this.#inspector = undefined;
        if (attempt || !/Could not find object with given id|Cannot find context with|Execution context was destroyed/.test(error.message)) {
          throw error;
        }
        continue;
      }
      if (response.exceptionDetails) throw thrown(response.exceptionDetails);
      return returnByValue ? remoteValue(response.result) : response.result;
    }
  }

  async emulateMedia(options = {}) {
    this.#tainted = true;
    Object.assign(this.media, Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)));
    await this.send('Emulation.setEmulatedMedia', mediaParams(this.media));
  }

  viewportSize() {
    if (arguments.length) throw new TypeError('page.viewportSize() takes no arguments');
    return this.#viewport && { ...this.#viewport };
  }

  async setViewportSize({ width, height }) {
    this.#tainted = true;
    this.#viewport = { width, height };
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  async addInitScript(script, arg) {
    return disposable(await this.installScript(await initScriptSource(script, arg)));
  }

  /** Runs a script in each new document of every frame, after `commands`. Returns a function that removes it. */
  async installScript(source, commands = []) {
    this.#tainted = true;
    const script = { source, commands };
    this.#documentScripts.add(script);
    const installed = [];
    const install = async sessionId => {
      const results = [...commands, ['Page.addScriptToEvaluateOnNewDocument', { source }]]
        .map(([method, params]) => this.sendTo(sessionId, method, params));
      installed.push({ sessionId, identifier: (await Promise.all(results)).at(-1).identifier });
    };
    try {
      await install();
      // A frame can go away meanwhile.
      if (this.#childFrames.size) await Promise.allSettled((await this.oopifSessions()).map(({ sessionId }) => install(sessionId)));
    } catch (error) {
      this.#documentScripts.delete(script);
      throw error;
    }
    return async () => {
      this.#documentScripts.delete(script);
      await Promise.allSettled(installed.map(({ sessionId, identifier }) =>
        this.sendTo(sessionId, 'Page.removeScriptToEvaluateOnNewDocument', { identifier })));
    };
  }

  /** Evaluates in each frame that has a document now, and does not wait for the others. */
  async evaluateEverywhere(expression) {
    const main = this.sessionInfo().frameId;
    const targets = [...this.#frameContexts].filter(([key]) => key !== main).map(([key, contextId]) => {
      const [sessionId] = key.includes(':') ? key.split(':') : [];
      return [sessionId, { expression, contextId }];
    });
    await Promise.allSettled([[undefined, { expression }], ...targets].map(([sessionId, params]) => this.sendTo(sessionId, 'Runtime.evaluate', params)));
  }

  hasBinding(name) { return this.#bindings.has(name); }

  async exposeBinding(name, callback) {
    if (this.#bindings.has(name)) throw new Error('Function "' + name + '" has been already registered');
    if (this.context().bindings.has(name)) throw new Error('Function "' + name + '" has been already registered in the browser context');
    this.#bindings.set(name, callback);
    try {
      const remove = await installBinding(this, name);
      return disposable(async () => {
        if (this.#bindings.get(name) !== callback) return;
        this.#bindings.delete(name);
        await remove();
      });
    } catch (error) {
      this.#bindings.delete(name);
      throw error;
    }
  }

  exposeFunction(name, callback) { return this.exposeBinding(name, (source, ...args) => callback(...args)); }

  #bindingCalled(params, sessionId) {
    if (params.name !== bindingChannel) return;
    void answerBinding(this, name => this.#bindings.get(name) ?? this.context().bindings.get(name), params, sessionId);
  }

  frameCommands() {
    const { userAgent, isMobile, javaScriptEnabled } = this.options;
    return [
      ...(userAgent === undefined ? [] : [['Emulation.setUserAgentOverride', { userAgent, userAgentMetadata: userAgentMetadata(userAgent, isMobile) }]]),
      ...(javaScriptEnabled === false ? [['Emulation.setScriptExecutionDisabled', { value: true }]] : []),
      ...(this.#geolocation ? [['Emulation.setGeolocationOverride', this.#geolocation]] : []),
      ...[...this.#documentScripts].flatMap(({ source, commands }) => [...commands, ['Page.addScriptToEvaluateOnNewDocument', { source }]]),
    ];
  }

  async setGeolocation(geolocation) {
    this.#tainted = true;
    this.#geolocation = geolocation;
    const [method, params] = geolocation
      ? ['Emulation.setGeolocationOverride', geolocation] : ['Emulation.clearGeolocationOverride', {}];
    await this.send(method, params);
    // A frame can go away meanwhile.
    await Promise.allSettled((await this.oopifSessions()).map(({ sessionId }) => this.sendTo(sessionId, method, params)));
  }

  setOffline(offline) {
    this.#tainted = true;
    return this.send('Network.emulateNetworkConditions', {
      offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
  }

  waitForTimeout(timeout) {
    return delay(operationTimeout(timeout), undefined, { signal: this.signal });
  }

  #waitForTraffic(event, urlOrPredicate, { timeout = this.options.timeout, signal } = {}) {
    const method = event === 'request' ? 'waitForRequest' : 'waitForResponse';
    let predicate;
    if (typeof urlOrPredicate === 'function') predicate = urlOrPredicate;
    else if (typeof urlOrPredicate === 'string' || urlOrPredicate instanceof RegExp) {
      const match = urlMatcher(urlOrPredicate, this.options.baseURL);
      predicate = item => match(item.url());
    } else throw new TypeError(method + ' expects a URL string, RegExp or predicate function');
    const promise = this.trackStep('page.' + method + '()', () => this.waitForEvent(event, { predicate, timeout, signal }));
    void promise.catch(() => {});
    return promise;
  }

  waitForResponse(urlOrPredicate, options) { return this.#waitForTraffic('response', urlOrPredicate, options); }
  waitForRequest(urlOrPredicate, options) { return this.#waitForTraffic('request', urlOrPredicate, options); }

  waitForEvent(event, options = {}) {
    const { predicate, timeout = this.options.timeout } = typeof options === 'function' ? { predicate: options } : options;
    const closed = () => new Error(closedMessage(this.closeReason));
    const promise = this.trackStep('page.waitForEvent(' + JSON.stringify(event) + ')', () => {
      if (this.isClosed()) throw closed();
      const { promise, fail } = waitForEvent(this, event, {
        predicate, timeout, signal: options.signal, scope: this.signal,
        failures: [...options.failures ?? [], [this, 'close', closed], [this, 'crash', () => new Error('Page crashed')], [this.client, 'disconnect', closed]],
      });
      void this.#enabledEvents.get(event)?.catch(fail);
      return promise;
    });
    void promise.catch(() => {});
    return promise;
  }

  /** Some events need a browser setting while anyone listens. The browser applies it before later actions. */
  #listenerAdded(event) {
    if (this.listenerCount(event) || this.isClosed()) return;
    let enabled;
    if (event === 'download') enabled = this.enableDownloads?.();
    else if (event === 'filechooser') enabled = super.send('Page.setInterceptFileChooserDialog', { enabled: true });
    else return;
    this.#tainted = true;
    this.#enabledEvents.set(event, enabled);
    void enabled?.catch(() => {});
  }

  #listenerRemoved(event) {
    if (event !== 'filechooser' || this.listenerCount(event) || this.isClosed()) return;
    void super.send('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
  }

  async #addInitScript(source) {
    this.#tainted = true;
    const { identifier } = await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
    return identifier;
  }

  addStyleTag({ url, path, content } = {}) {
    return this.trackStep('page.addStyleTag()', async () => {
      if (path) content = await readFile(path, 'utf8') + '/*# sourceURL=' + path.replace(/\n/g, '') + '*/';
      if (!url && !content) throw new Error('Provide an object with a `url`, `path` or `content` property');
      return this.evaluateHandle(insertStyleTag, { url, content });
    });
  }

  addScriptTag({ url, path, content, type = '' } = {}) {
    return this.trackStep('page.addScriptTag()', async () => {
      if (path) content = await readFile(path, 'utf8') + '\n//# sourceURL=' + path.replace(/\n/g, '');
      if (!url && !content) throw new Error('Provide an object with a `url`, `path` or `content` property');
      return this.#withPolicyErrors(() => this.evaluateHandle(insertScriptTag, { url, content, type }));
    });
  }

  /** Fails when the page's Content Security Policy blocks what `action` adds. */
  async #withPolicyErrors(action) {
    const blocked = Promise.withResolvers();
    const watch = message => {
      if (message.type() === 'error' && /Content[- ]Security[- ]Policy/.test(message.text())) blocked.resolve(message.text());
    };
    this.on('console', watch);
    try {
      let result, error, text;
      await Promise.race([action().then(value => { result = value; }, reason => { error = reason; }), blocked.promise.then(value => { text = value; })]);
      if (text !== undefined) throw new Error(text);
      if (error) throw error;
      return result;
    } finally {
      this.off('console', watch);
    }
  }

  async waitForSelector(selector, { state = 'visible', strict, timeout = this.options.timeout } = {}) {
    if (!['attached', 'detached', 'visible', 'hidden'].includes(state)) throw new Error('state: expected one of (attached|detached|visible|hidden)');
    return this.#target(selector, { strict }).waitForHandle(state, timeout);
  }

  /** Waits for the main frame to navigate, and returns the response of the new document. */
  waitForNavigation({ url, waitUntil = 'load', timeout = this.navigationTimeout, signal } = {}) {
    const promise = this.trackStep('page.waitForNavigation()', () => {
      checkWaitUntil(waitUntil);
      const matches = urlMatcher(url, this.options.baseURL);
      const ms = operationTimeout(timeout), started = performance.now();
      let latest;
      const onRequest = request => { if (request.isNavigationRequest() && request.frame() === this.mainFrame()) latest = request; };
      this.on('request', onRequest);
      return this.#navigationResponse(async () => {
        try {
          await this.waitForEvent('framenavigated', {
            timeout: ms, signal,
            predicate: frame => frame === this.mainFrame() && matches(frame.url()),
            failures: [[this, 'requestfailed', request => request === latest ? new Error(request.failure().errorText) : undefined]],
          });
        } finally { this.off('request', onRequest); }
        if (waitUntil !== 'commit') await this.waitForLoadState(waitUntil, { timeout: ms && Math.max(1, Math.floor(ms - (performance.now() - started))) });
      });
    });
    void promise.catch(() => {});
    return promise;
  }

  /** Runs `handler` when an action finds the locator visible, before it continues. */
  async addLocatorHandler(locator, handler, { times, noWaitAfter = false } = {}) {
    if (locator.page !== this) throw new Error('Locator must belong to the main frame of this page');
    if (times === 0) return;
    this.#tainted = true;
    this.#locatorHandlers.add({ locator, handler, times, noWaitAfter });
  }

  async removeLocatorHandler(locator) {
    for (const entry of this.#locatorHandlers) {
      if (isDeepStrictEqual(entry.locator.selectors, locator.selectors)) this.#locatorHandlers.delete(entry);
    }
  }

  get hasLocatorHandlers() { return this.#locatorHandlers.size > 0 && !this.#locatorHandlerRunning; }

  async runLocatorHandlers(remaining = Infinity) {
    for (const entry of this.#locatorHandlers) {
      if (!await entry.locator.isVisible()) continue;
      this.#locatorHandlerRunning = true;
      try {
        if (entry.times !== undefined) entry.times--;
        if (entry.times === 0) this.#locatorHandlers.delete(entry);
        const started = performance.now();
        // As in Playwright, the action continues and the error fails the test.
        try { await entry.handler(entry.locator); }
        catch (error) { void Promise.reject(error); }
        const left = remaining - (performance.now() - started);
        if (!entry.noWaitAfter) {
          const limit = Number.isFinite(left) ? Math.max(1, Math.floor(left)) : 0;
          const hidden = poll(async () => !await entry.locator.first().isVisible() || undefined, limit, 'Timed out', this.signal)
            .catch(error => { if (!(error instanceof TimeoutError)) throw error; });
          // This ends before the action's own time limit, so a later action can run the handler again.
          await (limit ? within(hidden, limit - 2, this.signal) : hidden);
        }
      } finally { this.#locatorHandlerRunning = false; }
    }
  }

  waitForFunction(fn, arg, options) {
    return this.trackStep('page.waitForFunction()', () => this.mainFrame().waitForFunction(fn, arg, options));
  }

  setContent(html, { timeout = this.navigationTimeout } = {}) {
    return this.trackStep('page.setContent()', async () => {
      await this.#ensureNetwork();
      this.#domContentLoaded = false;
      this.#resetNetworkIdle();
      await this.evaluate((html) => {
        document.open();
        document.write(html);
        document.close();
      }, html);
      await poll(async () => await this.evaluate('document.readyState') === 'complete' || undefined,
        timeout, 'Timed out waiting for page content to load', this.signal);
    });
  }

  #ensureNetwork() {
    return this.#network ??= this.send('Network.enable').catch(error => {
      this.#network = undefined;
      throw error;
    });
  }

  #resetNetworkIdle() {
    this.#networkIdle = false;
    this.#lastNetworkActivity = performance.now();
  }

  waitForLoadState(state = 'load', { timeout = this.navigationTimeout } = {}) {
    return this.trackStep('page.waitForLoadState(' + state + ')', async () => {
      if (!['load', 'domcontentloaded', 'networkidle'].includes(state)) throw new TypeError('Unknown load state: ' + state);
      if (state === 'networkidle') await this.#ensureNetwork();
      await poll(async () => {
        let ready;
        try { ready = await this.evaluate('document.readyState'); }
        catch (error) {
          if (!/context was destroyed|Cannot find context|navigated or closed/i.test(error.message)) throw error;
        }
        if (state === 'load') return ready === 'complete' || undefined;
        if (state === 'domcontentloaded') return (this.#domContentLoaded || ready === 'complete') || undefined;
        if (ready !== 'complete') return;
        if (!this.#requests.size && performance.now() - this.#lastNetworkActivity >= 500) this.#networkIdle = true;
        return this.#networkIdle || undefined;
      }, timeout, 'Timed out waiting for load state: ' + state, this.signal, true);
    });
  }

  async waitForURL(url, { timeout = this.navigationTimeout, waitUntil = 'load' } = {}) {
    let matches;
    if (typeof url === 'string') {
      const current = this.url();
      const base = url.startsWith('#') && URL.canParse(url, current) ? current : this.options.baseURL ?? current;
      const expected = new URL(url, base).href;
      matches = href => href === expected;
    } else if (url instanceof RegExp) {
      const pattern = new RegExp(url);
      matches = href => {
        pattern.lastIndex = 0;
        return pattern.test(href);
      };
    } else if (typeof url === 'function') {
      matches = href => url(new URL(href));
    } else {
      throw new TypeError('Expected a URL string, RegExp or predicate');
    }
    const ms = operationTimeout(timeout);
    const started = performance.now();
    if (!matches(this.url())) {
      await this.waitForEvent('framenavigated', { predicate: frame => matches(frame.url()), timeout: ms });
    }
    if (waitUntil !== 'commit') {
      await this.waitForLoadState(waitUntil, { timeout: ms ? Math.max(1, Math.floor(ms - (performance.now() - started))) : 0 });
    }
  }

  async #navigationResponse(navigate) {
    await this.#ensureNetwork();
    const requests = new Map();
    let loaderId;
    const onProtocol = (method, params) => {
      if (method === 'Network.requestWillBeSent' && params.requestId === params.loaderId) {
        requests.set(params.loaderId, this.#traffic.request(params.requestId));
      } else if (method === 'Page.frameNavigated' && !params.frame.parentId) loaderId = params.frame.loaderId;
    };
    this.on('protocol', onProtocol);
    try {
      await navigate();
      return requests.get(loaderId)?.existingResponse() ?? null;
    } finally {
      this.off('protocol', onProtocol);
    }
  }

  /** Navigates until a load state. `navigate` gets the time limit and the browser's name for the state. */
  async #navigateUntil(waitUntil, timeout, navigate) {
    checkWaitUntil(waitUntil);
    const ms = operationTimeout(timeout), started = performance.now();
    const response = await this.#navigationResponse(() => navigate({ timeout: ms, lifecycle: lifecycleEvents[waitUntil] }));
    if (waitUntil === 'networkidle') {
      await this.waitForLoadState('networkidle', { timeout: ms && Math.max(1, Math.floor(ms - (performance.now() - started))) });
    }
    return response;
  }

  goto(url, { timeout = this.navigationTimeout, waitUntil = 'load', referer } = {}) {
    return this.trackStep('page.goto()', async () => {
      const header = Object.entries(this.#extraHeaders ?? {}).find(([name]) => name.toLowerCase() === 'referer')?.[1];
      if (referer !== undefined && header !== undefined && header !== referer) {
        throw new Error('"referer" is already specified as extra HTTP header');
      }
      await this.#ensureMotionTracker().catch(() => {});
      const target = this.options.baseURL ? new URL(url, this.options.baseURL).href : url;
      return this.#navigateUntil(waitUntil, timeout, options => super.goto(target, { ...options, referer: referer ?? header }));
    });
  }

  reload({ timeout = this.navigationTimeout, waitUntil = 'load' } = {}) {
    return this.trackStep('page.reload()', () => this.#navigateUntil(waitUntil, timeout, options => super.reload(options)));
  }

  goBack({ timeout = this.navigationTimeout } = {}) { return super.goBack({ timeout }); }
  goForward({ timeout = this.navigationTimeout } = {}) { return super.goForward({ timeout }); }

  content() {
    return this.evaluate(() => (document.doctype ? new XMLSerializer().serializeToString(document.doctype) : '')
      + document.documentElement.outerHTML);
  }

  locator(css, options) { return new Locator(this).locator(css, options); }
  frameLocator(selector) { return new Locator(this).frameLocator(selector); }
  getByRole(role, options) { return new Locator(this).getByRole(role, options); }
  getByLabel(text, options) { return new Locator(this).getByLabel(text, options); }
  getByText(text, options) { return new Locator(this).getByText(text, options); }
  getByPlaceholder(text, options) { return new Locator(this).getByPlaceholder(text, options); }
  getByTestId(id) { return new Locator(this).getByTestId(id); }

  // Page methods use the first match unless `strict` or the context's `strictSelectors` is set. Locators are always strict.
  #target(selector, { strict = this.options.strictSelectors } = {}) {
    const locator = this.locator(selector);
    return strict ? locator : locator.first();
  }

  click(selector, options) { return this.#target(selector, options).click(options); }
  dblclick(selector, options) { return this.#target(selector, options).dblclick(options); }
  dispatchEvent(selector, type, eventInit, options) { return this.#target(selector, options).dispatchEvent(type, eventInit, options); }
  hover(selector, options) { return this.#target(selector, options).hover(options); }
  focus(selector, options) { return this.#target(selector, options).focus(options); }
  fill(selector, value, options) { return this.#target(selector, options).fill(value, options); }
  type(selector, text, options) { return this.#target(selector, options).type(text, options); }
  press(selector, key, options) {
    return typeof key === 'string' ? this.#target(selector, options).press(key, options) : super.press(selector, key, options);
  }
  setInputFiles(selector, files, options) { return this.#target(selector, options).setInputFiles(files, options); }
  check(selector, options) { return this.#target(selector, options).check(options); }
  uncheck(selector, options) { return this.#target(selector, options).uncheck(options); }
  selectOption(selector, values, options) { return this.#target(selector, options).selectOption(values, options); }
  textContent(selector, options) { return this.#target(selector, options).textContent(options); }
  innerText(selector, options) { return this.#target(selector, options).innerText(options); }
  inputValue(selector, options) { return this.#target(selector, options).inputValue(options); }
  getAttribute(selector, name, options) { return this.#target(selector, options).getAttribute(name, options); }
  isVisible(selector, options) { return this.#target(selector, options).isVisible(options); }
}

export class Locator {
  constructor(page, selectors = []) {
    this.page = page;
    this.selectors = selectors;
  }

  #add(kind, query, options) {
    return new Locator(this.page, [...this.selectors, { kind, query, ...options }]);
  }

  first() { return this.nth(0); }
  last() { return this.nth(-1); }
  nth(index) { return this.#add('nth', undefined, { index }); }
  or(other) {
    if (!(other instanceof Locator) || other.page !== this.page) throw new Error('Locator.or() requires locators on the same page');
    return this.#add('or', other.selectors);
  }
  filter({ hasText } = {}) { return hasText === undefined ? this : this.#add('filter', textQuery(hasText)); }
  locator(css, options) { return compileSelector(this.page, this.selectors, css, options); }
  frameLocator(selector) { return this.#add('css', selector).contentFrame(); }
  contentFrame() { return new FrameLocator(this.page, this.selectors); }
  getByRole(role, { name, exact, includeHidden } = {}) {
    return this.#add('role', role, { name: name === undefined ? undefined : textQuery(name, exact), includeHidden });
  }
  getByLabel(text, { exact } = {}) { return this.#add('label', textQuery(text, exact)); }
  getByText(text, { exact } = {}) { return this.#add('text', textQuery(text, exact)); }
  getByPlaceholder(text, { exact } = {}) { return this.#add('placeholder', textQuery(text, exact)); }
  getByTestId(id) { return this.#add('testId', id); }

  inspect(operation, value, options) {
    return this.page.inspect({ selectors: this.selectors, operation, value, ...options });
  }

  #unique(state) {
    if (state.count > 1) throw new Error('strict mode violation: locator resolved to ' + state.count + ' elements');
    return state;
  }

  #step(method, action) {
    const [selector] = this.selectors;
    const target = this.selectors.length === 1 && selector.kind === 'css' ? selector.query : this.selectors;
    return this.page.trackStep('locator(' + JSON.stringify(target) + ').' + method + '()', action);
  }

  #retry(probe, timeout, step, handlers = true) {
    return poll(async remaining => {
      if (this.page.hasLocatorHandlers && handlers) await this.page.runLocatorHandlers(remaining);
      const state = this.#unique(await probe(remaining));
      step.reason = state.reason ?? (state.count === 0 ? 'element not found' : undefined);
      return step.reason === undefined ? state : undefined;
    }, timeout, () => 'Timed out waiting for ' + step.label + ': ' + (step.reason ?? 'the page did not respond'), this.page.signal);
  }

  #find(operation, value, { timeout = this.page.options.timeout, readKey } = {}, step) {
    return this.#retry(() => this.inspect(operation, value, readKey ? { readKey } : undefined), timeout, step, operation !== 'read');
  }

  async #click(operation, value, { timeout = this.page.options.timeout, delay: hold = 0, clickCount = 1, button = 'left',
    modifiers, position } = {}, step) {
    const mask = modifiers === undefined ? this.page.modifiers : modifierMask(modifiers);
    const deadline = hold && timeout ? performance.now() + timeout : Infinity;
    const hit = await this.#retry(async remaining => {
      const state = await this.inspect(operation, value, { position, remaining: Number.isFinite(remaining) ? remaining : undefined });
      if (!state.point) return state;
      if (state.fastPipeline && operation !== 'hover' && hold === 0 && (clickCount === 1 || clickCount === 2)) {
        return state;
      }
      await this.page.mouse.move(state.point.x, state.point.y, { modifiers: mask });
      const moved = await this.inspect(operation, value, {
        previous: state,
        remaining: Number.isFinite(remaining) ? remaining : undefined,
      });
      return operation === 'hover' && moved.count === 0 ? state : moved;
    }, timeout, step);
    const { point, fastPipeline } = hit;
    if (!point || operation === 'hover') return;
    const { mouse } = this.page;
    if (fastPipeline && hold === 0 && (clickCount === 1 || clickCount === 2)) {
      await mouse.click(point.x, point.y, { button, clickCount, fastPipeline: true, modifiers: mask });
      return;
    }
    if (operation === 'click' && hold === 0 && clickCount === 1) {
      await mouse.downUp({ button, modifiers: mask });
    } else {
      const timedOut = () => new Error('Timed out waiting for ' + step.label);
      for (let count = 1; count <= clickCount; count++) {
        if (performance.now() >= deadline) throw timedOut();
        await mouse.down({ button, clickCount: count, modifiers: mask });
        try {
          const remaining = deadline - performance.now();
          if (hold && remaining > 0) {
            await delay(Math.min(hold, remaining), undefined, { signal: this.page.signal });
          }
          if (remaining <= 0 || hold >= remaining || performance.now() >= deadline) throw timedOut();
        } finally {
          await mouse.up({ button, clickCount: count, modifiers: mask });
        }
      }
    }
  }

  click(options) { return this.#step('click', step => this.#click('click', undefined, options, step)); }
  dblclick(options) { return this.#step('dblclick', step => this.#click('click', undefined, { ...options, clickCount: 2 }, step)); }
  async dispatchEvent(type, eventInit, options) {
    await this.evaluate((el, { type, eventInit }) => {
      const win = el.ownerDocument.defaultView;
      const constructors = {
        mouse: /^(click|dblclick|auxclick|contextmenu|mouse\w+)$/,
        focus: /^(blur|focus|focusin|focusout)$/,
        keyboard: /^key(down|press|up)$/,
        pointer: /^(pointer\w+|gotpointercapture|lostpointercapture)$/,
        drag: /^(drag\w*|drop)$/,
        touch: /^touch(start|move|end|cancel)$/,
        wheel: /^wheel$/,
        input: /^(beforeinput|input)$/,
      };
      const key = Object.keys(constructors).find(key => constructors[key].test(type));
      const constructor = key && win[key[0].toUpperCase() + key.slice(1) + 'Event'];
      const init = { bubbles: true, cancelable: true, composed: true, ...eventInit };
      const event = constructor ? new constructor(type, init) : new win.CustomEvent(type, init);
      el.dispatchEvent(event);
    }, { type, eventInit }, options);
  }

  async ariaNodes() {
    const result = await this.page.inspect({ selectors: this.selectors, operation: 'element' }, {
      returnByValue: false, userGesture: false,
    });
    if (!result.objectId) {
      this.#unique({ count: result.value });
      return;
    }
    const { objectId, sessionId } = result;
    try {
      const { node } = await this.page.sendTo(sessionId, 'DOM.describeNode', { objectId });
      const { nodes } = await this.page.sendTo(sessionId, 'Accessibility.queryAXTree', { backendNodeId: node.backendNodeId });
      const hrefs = new Map();
      await Promise.all(nodes.map(async ({ ignored, role, backendDOMNodeId }) => {
        if (ignored || role?.value !== 'link' || backendDOMNodeId === undefined) return;
        const link = backendDOMNodeId === node.backendNodeId ? node
          : (await this.page.sendTo(sessionId, 'DOM.describeNode', { backendNodeId: backendDOMNodeId })).node;
        const attributes = link.attributes ?? [];
        for (let i = 0; i < attributes.length; i += 2) {
          if (attributes[i] === 'href') hrefs.set(backendDOMNodeId, attributes[i + 1]);
        }
      }));
      return { nodes, root: node.backendNodeId, hrefs };
    } finally {
      await this.page.release(objectId, sessionId);
    }
  }
  hover(options) { return this.#step('hover', step => this.#click('hover', undefined, options, step)); }
  focus(options) {
    return this.#step('focus', async step => { await this.#find('focus', undefined, options, step); });
  }
  boundingBox(options) { return this.#read('boundingBox', 'box', undefined, options); }

  scrollIntoViewIfNeeded({ timeout = this.page.options.timeout } = {}) {
    return this.#step('scrollIntoViewIfNeeded', async step => {
      const { objectId, sessionId } = await this.#element('element', undefined, timeout, step);
      try { await this.page.sendTo(sessionId, 'DOM.scrollIntoViewIfNeeded', { objectId }); }
      finally { await this.page.release(objectId, sessionId); }
    });
  }

  #element(operation, value, timeout, step) {
    return poll(async remaining => {
      if (this.page.hasLocatorHandlers) await this.page.runLocatorHandlers(remaining);
      const result = await this.page.inspect({ selectors: this.selectors, operation, value }, {
        returnByValue: false, userGesture: false,
      });
      if (result.objectId) return result;
      this.#unique({ count: result.value });
      step.reason = 'element not found';
    }, timeout, () => 'Timed out waiting for ' + step.label + ': ' + (step.reason ?? 'the page did not respond'), this.page.signal);
  }

  #evaluate(method, fn, arg, timeout, byValue) {
    return this.#step(method, async step => {
      const element = await this.#element('element', undefined, timeout, step);
      try { return await callElement(this.page, element, fn, arg, byValue); }
      finally { await this.page.release(element.objectId, element.sessionId); }
    });
  }

  evaluate(fn, arg, { timeout = this.page.options.timeout } = {}) { return this.#evaluate('evaluate', fn, arg, timeout, true); }
  evaluateHandle(fn, arg, { timeout = this.page.options.timeout } = {}) {
    return this.#evaluate('evaluateHandle', fn, arg, timeout, false);
  }

  elementHandle({ timeout = this.page.options.timeout } = {}) {
    return this.#step('elementHandle', async step => {
      const { frameId, sessionId, ...object } = await this.#element('element', undefined, timeout, step);
      return createHandle(this.page, this.page.frameById(frameId), sessionId, object);
    });
  }

  /** Waits for a state and returns the element, or null when the state is `hidden` or `detached`. */
  async waitForHandle(state, timeout) {
    const ms = operationTimeout(timeout), started = performance.now();
    const left = () => ms && Math.max(1, Math.floor(ms - (performance.now() - started)));
    for (;;) {
      await this.waitFor({ state, timeout: left() });
      if (state === 'hidden' || state === 'detached') return null;
      const handle = await this.elementHandle({ timeout: left() });
      // The page can replace the element between the two steps.
      if (state === 'attached' || await handle.evaluate(element => element.isConnected).catch(() => false)) return handle;
      await handle.dispose();
    }
  }

  #elements() {
    return this.page.inspect({ selectors: this.selectors, operation: 'elements' }, { returnByValue: false });
  }

  elementHandles() {
    return this.#step('elementHandles', async () => {
      const { frameId, sessionId, ...object } = await this.#elements();
      return elementHandles(createHandle(this.page, this.page.frameById(frameId), sessionId, object));
    });
  }

  evaluateAll(fn, arg) {
    return this.#step('evaluateAll', async () => {
      const elements = await this.#elements();
      try { return await callElement(this.page, elements, fn, arg); }
      finally { await this.page.release(elements.objectId, elements.sessionId); }
    });
  }

  setInputFiles(files, { timeout = this.page.options.timeout } = {}) {
    return this.#step('setInputFiles', step =>
      setFiles(this.page, files, value => this.#element('file-input', value, timeout, step)));
  }
  fill(value, options) {
    return this.#step('fill', async step => {
      if (typeof value !== 'string') throw new TypeError('Locator.fill expects a string');
      const state = await this.#find('fill', value, options, step);
      if (state.assigned) return;
      if (value) await this.page.send('Input.insertText', { text: value });
      else await this.page.press('Backspace');
    });
  }

  type(text, options) {
    return this.#step('type', async step => {
      await this.#find('focus', undefined, options, step);
      await this.page.keyboard.type(text);
    });
  }

  pressSequentially(text, { delay, timeout = this.page.options.timeout } = {}) {
    return this.#step('pressSequentially', async step => {
      const ms = operationTimeout(timeout);
      const type = async signal => {
        await this.#find('focus', undefined, { timeout: ms }, step);
        signal?.throwIfAborted();
        await this.page.keyboard.type(text, { delay, signal });
        return true;
      };
      const scope = this.page.signal;
      if (!ms) {
        await type(scope);
        return;
      }
      const controller = new AbortController();
      const signal = scope ? AbortSignal.any([scope, controller.signal]) : controller.signal;
      const deadline = performance.now() + ms;
      try {
        if (await within(type(signal), ms, scope) && performance.now() < deadline) return;
        throw new Error('Timed out waiting for ' + step.label + (step.reason ? ': ' + step.reason : ''));
      } finally {
        controller.abort();
      }
    });
  }

  press(key, options) {
    return this.#step('press', async step => {
      await this.#find('focus', undefined, options, step);
      await this.page.press(key);
    });
  }

  #check(checked, options) {
    return this.#step(checked ? 'check' : 'uncheck', async step => {
      await this.#click('check', checked, options, step);
      if ((await this.#find('read', undefined, { ...options, readKey: 'checked' }, step)).checked !== checked) {
        throw new Error('Click did not change the checked state');
      }
    });
  }
  check(options) { return this.#check(true, options); }
  uncheck(options) { return this.#check(false, options); }
  selectOption(values, options) {
    return this.#step('selectOption', async step => {
      const criteria = (Array.isArray(values) ? values : [values]).map(value => {
        if (typeof value === 'string') return { valueOrLabel: value };
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid option selector');
        const { value: optionValue, label, index } = value;
        if ((optionValue === undefined || typeof optionValue === 'string')
            && (label === undefined || typeof label === 'string')
            && (index === undefined || Number.isInteger(index) && index >= 0)
            && [optionValue, label, index].some(part => part !== undefined)) {
          return Object.fromEntries(Object.entries({ value: optionValue, label, index }).filter(([, part]) => part !== undefined));
        }
        throw new TypeError('Invalid option selector');
      });
      return (await this.#find('selectOption', criteria, options, step)).values;
    });
  }
  #read(method, key, attribute, options) {
    return this.#step(method, async step => (await this.#find('read', attribute, { ...options, readKey: key }, step))[key]);
  }
  textContent(options) { return this.#read('textContent', 'text', undefined, options); }
  innerText(options) { return this.#read('innerText', 'innerText', undefined, options); }
  innerHTML(options) { return this.#read('innerHTML', 'innerHTML', undefined, options); }
  async inputValue(options) {
    const value = await this.#read('inputValue', 'value', undefined, options);
    if (value === undefined) throw new Error('Locator does not point to an input, textarea, or select');
    return value;
  }
  getAttribute(name, options) { return this.#read('getAttribute', 'attribute', name, options); }
  count() { return this.inspect('count'); }
  async all() { return Array.from({ length: await this.count() }, (_, index) => this.nth(index)); }
  allTextContents() { return this.inspect('texts'); }
  async isVisible() { return this.#unique(await this.inspect('state')).visible; }
  async waitFor({ state = 'visible', timeout = this.page.options.timeout } = {}) {
    const predicates = {
      attached: result => result.count === 1, detached: result => result.count === 0,
      visible: result => result.visible, hidden: result => !result.visible,
    };
    if (!Object.hasOwn(predicates, state)) throw new Error('Unknown locator state: ' + state);
    await this.#step('waitFor', () => poll(
      async remaining => {
        if (this.page.hasLocatorHandlers) await this.page.runLocatorHandlers(remaining);
        return predicates[state](this.#unique(await this.inspect('state'))) || undefined;
      },
      timeout, 'Timed out waiting for locator to be ' + state, this.page.signal,
    ));
  }
}

export class FrameLocator {
  constructor(page, hostSelectors) {
    this.page = page;
    this.hostSelectors = hostSelectors;
  }

  first() { return this.nth(0); }
  last() { return this.nth(-1); }
  nth(index) { return this.owner().nth(index).contentFrame(); }
  owner() { return new Locator(this.page, this.hostSelectors); }
  #inside() { return new Locator(this.page, [...this.hostSelectors, { kind: 'frame' }]); }
  frameLocator(selector) { return this.#inside().frameLocator(selector); }
  locator(css, options) { return this.#inside().locator(css, options); }
  getByRole(role, options) { return this.#inside().getByRole(role, options); }
  getByLabel(text, options) { return this.#inside().getByLabel(text, options); }
  getByText(text, options) { return this.#inside().getByText(text, options); }
  getByPlaceholder(text, options) { return this.#inside().getByPlaceholder(text, options); }
  getByTestId(id) { return this.#inside().getByTestId(id); }
}

const sync = {
  toBe: Object.is,
  toEqual: (actual, expected) => equals(actual, expected),
  toContain: (actual, expected) => actual.includes(expected),
  toBeTruthy: Boolean,
  toBeFalsy: actual => !actual,
  toMatch: (actual, expected) => expected instanceof RegExp ? new RegExp(expected).test(actual) : actual.includes(expected),
  toHaveLength: (actual, expected) => actual.length === expected,
  toHaveProperty: (actual, keyPath, ...expected) => {
    const path = parsePropertyPath(keyPath);
    if (!path.length) return false;
    let value = actual;
    for (const key of path) {
      if (value === null || value === undefined || !(key in Object(value))) return false;
      value = value[key];
    }
    return expected.length === 0 || equals(value, expected[0]);
  },
  toBeNull: actual => actual === null,
  toBeDefined: actual => actual !== undefined,
  toBeUndefined: actual => actual === undefined,
  toBeNaN: Number.isNaN,
  toBeInstanceOf: (actual, expected) => actual instanceof expected,
  toStrictEqual: isDeepStrictEqual,
  toBeGreaterThan: (actual, expected) => numeric(actual) > numeric(expected),
  toBeGreaterThanOrEqual: (actual, expected) => numeric(actual) >= numeric(expected),
  toBeLessThan: (actual, expected) => numeric(actual) < numeric(expected),
  toBeLessThanOrEqual: (actual, expected) => numeric(actual) <= numeric(expected),
  toBeCloseTo: (actual, expected, numDigits = 2) => {
    if (typeof actual !== 'number' || typeof expected !== 'number') throw new TypeError('toBeCloseTo expects numbers');
    if (actual === expected && !Number.isFinite(actual)) return true;
    return Math.abs(actual - expected) < 10 ** -numDigits / 2;
  },
  toThrow: (actual, expected) => {
    if (typeof actual !== 'function') throw new TypeError('toThrow expects a function');
    try { actual(); }
    catch (error) {
      const message = error?.message ?? String(error);
      if (expected === undefined) return true;
      if (typeof expected === 'string') return message.includes(expected);
      if (expected instanceof RegExp) return new RegExp(expected).test(message);
      if (typeof expected === 'function') return error instanceof expected;
      if (expected instanceof Error) return message === expected.message;
      throw new TypeError('Invalid toThrow expectation');
    }
    return false;
  },
  toMatchObject: (actual, expected) => {
    const asymmetric = matchesAsymmetric(actual, expected);
    if (asymmetric !== undefined) return asymmetric;
    if (!actual || typeof actual !== 'object' || !expected || typeof expected !== 'object') {
      throw new TypeError('toMatchObject expects objects');
    }
    return matchesObject(actual, expected);
  },
};

function parsePropertyPath(keyPath) {
  if (Array.isArray(keyPath)) return keyPath.map(String);
  if (typeof keyPath !== 'string') throw new TypeError('toHaveProperty expects a string or array key path');
  if (keyPath === '') return [''];
  const keys = [];
  let i = 0;
  while (i < keyPath.length) {
    if (keyPath[i] === '.') { i++; continue; }
    if (keyPath[i] === '[') {
      i++;
      const quote = keyPath[i] === '"' || keyPath[i] === "'" ? keyPath[i++] : '';
      let key = '';
      while (i < keyPath.length) {
        if (quote && keyPath[i] === '\\' && i + 1 < keyPath.length) { key += keyPath[++i]; i++; }
        else if (quote ? keyPath[i] === quote : keyPath[i] === ']') break;
        else key += keyPath[i++];
      }
      if (quote && keyPath[i] === quote) i++;
      if (keyPath[i] === ']') i++;
      keys.push(key);
    } else {
      let key = '';
      while (i < keyPath.length && keyPath[i] !== '.' && keyPath[i] !== '[') key += keyPath[i++];
      keys.push(key);
    }
  }
  return keys;
}

function numeric(value) {
  if (typeof value !== 'number' && typeof value !== 'bigint') throw new TypeError('Expected a number: ' + format(value));
  return value;
}

const enumerableKeys = value => Reflect.ownKeys(value)
  .filter(key => Object.prototype.propertyIsEnumerable.call(value, key));

const isString = value => Object.prototype.toString.call(value) === '[object String]';

class StringContaining {
  constructor(sample) {
    if (!isString(sample)) throw new TypeError('stringContaining expects a string');
    this.sample = sample;
  }

  asymmetricMatch(value) {
    return isString(value) && String.prototype.includes.call(value, this.sample);
  }
}

class ArrayContaining {
  constructor(sample) {
    this.sample = sample;
  }

  asymmetricMatch(value) {
    if (!Array.isArray(this.sample)) throw new TypeError('arrayContaining expects an array');
    return this.sample.length === 0 || Array.isArray(value)
      && this.sample.every(item => value.some(candidate => equals(candidate, item)));
  }
}

function matchesAsymmetric(actual, expected) {
  const left = typeof actual?.asymmetricMatch === 'function';
  const right = typeof expected?.asymmetricMatch === 'function';
  if (left !== right) return right ? expected.asymmetricMatch(actual) : actual.asymmetricMatch(expected);
}

// As in Playwright, undefined properties, array holes, and object types do not count.
function equals(actual, expected, comparing = new Map()) {
  const asymmetric = matchesAsymmetric(actual, expected);
  if (asymmetric !== undefined) return asymmetric;
  const type = Object.prototype.toString.call(expected);
  if (Object.prototype.toString.call(actual) !== type || !['[object Array]', '[object Object]'].includes(type)) {
    return isDeepStrictEqual(actual, expected);
  }
  if (comparing.has(actual)) return comparing.get(actual) === expected;
  comparing.set(actual, expected);
  const pass = type === '[object Array]'
    ? actual.length === expected.length
      && Array.from(expected).every((item, index) => equals(actual[index], item, comparing))
    : [...new Set([...enumerableKeys(actual), ...enumerableKeys(expected)])]
      .every(key => equals(actual[key], expected[key], comparing));
  comparing.delete(actual);
  return pass;
}

function matchesObject(actual, expected) {
  const asymmetric = matchesAsymmetric(actual, expected);
  if (asymmetric !== undefined) return asymmetric;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length
      && expected.every((item, index) => matchesObject(actual[index], item));
  }
  if (Object.prototype.toString.call(expected) !== '[object Object]') return isDeepStrictEqual(actual, expected);
  return Boolean(actual) && typeof actual === 'object' && enumerableKeys(expected)
    .every(key => key in actual && matchesObject(actual[key], expected[key]));
}
const format = (value) => value instanceof RegExp ? String(value)
  : JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item + 'n' : item instanceof RegExp ? String(item) : item) ?? String(value);

async function toPass(callback, negated, signal, { timeout = 0, intervals = [100, 250, 500, 1_000] } = {}) {
  let failed = false, lastError;
  await poll(async () => {
    try {
      await callback();
      return !negated || undefined;
    } catch (error) {
      failed = true;
      lastError = error;
      return negated || undefined;
    }
  }, timeout, () => {
    if (failed && !negated) throw lastError;
    return 'Timed out waiting for callback ' + (negated ? 'not toPass' : 'toPass');
  }, signal, true, intervals);
}

export function expect(actual, negated = false, signal) {
  const locator = actual instanceof Locator;
  const page = actual instanceof Page ? actual : locator ? actual.page : undefined;
  const message = (name, expected) => 'Expected ' + (locator ? 'locator' : page ? 'page' : format(actual))
    + ' ' + (negated ? 'not ' : '') + name + (expected === undefined ? '' : ' ' + format(expected));
  function retry(name, expected, timeout, probe) {
    const scope = page.getScope();
    return page.trackStep('expect(' + (locator ? 'locator' : 'page') + ').' + name + '()', () => poll(async remaining => {
      if (page.hasLocatorHandlers) await page.runLocatorHandlers(remaining);
      const pass = await probe();
      return pass !== undefined && Boolean(pass) !== negated || undefined;
    }, timeout ?? assertionTimeout(), message(name, expected), scope?.signal).catch(error => {
      if (!scope?.finished) throw error;
    }));
  }
  const web = (name, probe) => (expected, { timeout } = {}) => retry(name, expected, timeout, () => probe(expected));
  const state = (name, probe) => ({ timeout } = {}) => retry(name, undefined, timeout, probe);
  async function read(probe, attribute, operation = 'read') {
    const result = await actual.inspect(operation, attribute);
    if (result.count > 1) throw new Error('strict mode violation: locator resolved to ' + result.count + ' elements');
    return result.count ? probe(result) : undefined;
  }
  return {
    get not() { return expect(actual, !negated, signal); },
    ...Object.fromEntries(Object.entries(sync).map(([name, probe]) => [name, (...args) => {
      if (Boolean(probe(actual, ...args)) === negated) {
        throw new Error(message(name, args.length > 1 ? args : args[0]));
      }
    }])),
    ...(typeof actual === 'function' ? { toPass: options => toPass(actual, negated, signal, options) } : {}),
    ...(locator ? {
      toBeAttached: ({ attached = true, timeout } = {}) => retry('toBeAttached', attached, timeout, async () => {
        const { count } = await actual.inspect('state');
        if (count > 1) throw new Error('strict mode violation: locator resolved to ' + count + ' elements');
        return (count === 1) === attached;
      }),
      toBeVisible: state('toBeVisible', () => actual.isVisible()),
      toBeHidden: state('toBeHidden', async () => !(await actual.isVisible())),
      toBeEmpty: state('toBeEmpty', () => read(result => result.empty)),
      toHaveClass: web('toHaveClass', async expected => {
        const classes = await actual.inspect('classes');
        if (Array.isArray(expected)) {
          return classes.length === expected.length && expected.every((value, i) => matchesExact(classes[i], value));
        }
        if (classes.length > 1) throw new Error('strict mode violation: locator resolved to ' + classes.length + ' elements');
        return classes.length ? matchesExact(classes[0], expected) : undefined;
      }),
      toMatchAriaSnapshot: (expected, { timeout } = {}) => {
        const template = parseAriaSnapshot(expected);
        return retry('toMatchAriaSnapshot', expected, timeout, async () => {
          const tree = await actual.ariaNodes();
          return tree && matchesAriaSnapshot(tree, template);
        });
      },
      toHaveText: web('toHaveText', async expected => Array.isArray(expected)
        ? compareTexts(await actual.inspect('assertion-texts'), expected, false)
        : read(result => matches(result.text, expected), undefined, 'assertion-text')),
      toContainText: web('toContainText', async expected => Array.isArray(expected)
        ? compareTexts(await actual.inspect('assertion-texts'), expected, true)
        : read(result => matches(result.text, expected, true), undefined, 'assertion-text')),
      toHaveValue: web('toHaveValue', expected => read(result => result.value === undefined ? undefined : matchesExact(result.value, expected))),
      toHaveCount: web('toHaveCount', async expected => await actual.count() === expected),
      toHaveAttribute: (name, expected, { timeout } = {}) => retry('toHaveAttribute', name, timeout,
        () => read(({ attribute }) => attribute !== null && (expected === undefined || matchesExact(attribute, expected)), name)),
      toBeChecked: state('toBeChecked', () => read(result => result.checked)),
      toBeDisabled: state('toBeDisabled', () => read(result => !result.enabled)),
      toBeEnabled: state('toBeEnabled', () => read(result => result.enabled)),
      toBeEditable: ({ editable = true, timeout } = {}) => retry('toBeEditable', editable, timeout, async () => {
        const result = await actual.inspect('read', undefined, { readKey: 'editable' });
        if (result.count > 1) throw new Error('strict mode violation: locator resolved to ' + result.count + ' elements');
        return result.count ? result.editable === editable : undefined;
      }),
      toBeFocused: state('toBeFocused', () => read(result => result.focused)),
      toBeInViewport: ({ ratio = 0, timeout } = {}) => retry('toBeInViewport', ratio || undefined, timeout, async () => {
        const visible = await read(result => result.ratio, undefined, 'viewport-ratio');
        if (visible === null) return undefined;
        // As in Playwright, a missing element is not in the viewport.
        return visible > 0 && visible > ratio - 1e-9;
      }),
      toHaveCSS: (name, expected, { timeout } = {}) => retry('toHaveCSS', expected, timeout,
        () => read(({ css }) => matchesExact(css, expected), name, 'css')),
    } : page ? {
      toHaveTitle: web('toHaveTitle', async expected => matches(await actual.title(), expected)),
      toHaveURL: web('toHaveURL', expected => matches(actual.url(),
        typeof expected === 'string' && page.options.baseURL ? new URL(expected, page.options.baseURL).href : expected)),
    } : {}),
  };
}

function pollValue(probe, options, negated) {
  const { timeout = assertionTimeout(), message } = options;
  return {
    get not() { return pollValue(probe, options, !negated); },
    ...Object.fromEntries(Object.entries(sync).map(([name, matcher]) => [name, async (...args) => {
      let actual;
      await poll(async () => {
        actual = await probe();
        try { return Boolean(matcher(actual, ...args)) !== negated || undefined; }
        catch { return undefined; }
      }, timeout, () => (message ? message + ': ' : '') + 'Expected polled ' + format(actual) + ' '
        + (negated ? 'not ' : '') + name + (args.length === 0 ? '' : ' ' + format(args.length > 1 ? args : args[0])), undefined, true);
    }])),
  };
}

expect.poll = (probe, options = {}) => pollValue(probe, options, false);
expect.stringContaining = sample => new StringContaining(sample);
expect.arrayContaining = sample => new ArrayContaining(sample);

function compareTexts(actual, expected, contains) {
  if (!contains) return actual.length === expected.length && expected.every((text, index) => matches(actual[index], text));
  let index = 0;
  for (const text of actual) if (index < expected.length && matches(text, expected[index], true)) index++;
  return index === expected.length;
}
