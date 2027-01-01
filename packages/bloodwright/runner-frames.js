/** Whether the selectors start from a frame or from the element of a handle, rather than from the page's document. */
export function hasFrameSelector(selectors) {
  return selectors.some(s => s.kind === 'frame' || s.kind === 'element' || (s.kind === 'or' && hasFrameSelector(s.query)));
}

export function isTransientFrameError(error) {
  return /Could not find object with given id|Cannot find context with|Execution context was destroyed|No frame for given id|Frame with the given id|Ref frame is no longer attached|Session with given id not found|Target closed/i.test(error?.message ?? '');
}

// Operations that answer with one item for each element.
const listOperations = new Set(['texts', 'expect-all']);

/** What a handle gives once a navigation has replaced the document of its element. */
function staleElement(operation, { selectors, readKey }) {
  if (operation === 'state' && selectors.length === 1) return { count: 1, visible: false };
  if (readKey === 'box') return { count: 1, box: null };
  throw new Error('Element is not attached to the DOM');
}

function emptyResult(operation, returnByValue) {
  if (!returnByValue) return { value: 0 };
  if (operation === 'count') return 0;
  if (listOperations.has(operation)) return [];
  if (operation === 'state') return { count: 0, visible: false };
  return { count: 0 };
}

async function emptyElementsObject(page) {
  const { result } = await page.send('Runtime.evaluate', { expression: '[]', returnByValue: false });
  return { ...result, sessionId: undefined };
}

const frameHostMetaFn = `function (parentFrame) {
  const skipped = el => !Element.prototype.checkVisibility.call(el);
  const visibleRect = el => {
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.visibility === 'visible' && rect.width > 0 && rect.height > 0 && !skipped(el);
  };
  const isAriaHidden = el => {
    const view = el.ownerDocument.defaultView;
    if (el.closest('[aria-hidden="true"]') || view.getComputedStyle(el).visibility !== 'visible') return true;
    for (let p = el; p; p = p.parentElement) {
      if (view.getComputedStyle(p).display === 'none') return true;
    }
    return skipped(el);
  };
  const baseX = parentFrame ? parentFrame.offsetX : 0;
  const baseY = parentFrame ? parentFrame.offsetY : 0;
  const baseVisible = parentFrame ? parentFrame.visible : true;
  const baseAriaHidden = parentFrame ? parentFrame.ariaHidden : false;
  const baseInBox = parentFrame ? parentFrame.inBox : true;
  return this.map(el => {
    if (!el || (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME')) return null;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      offsetX: baseX + rect.left + el.clientLeft + (parseFloat(style.paddingLeft) || 0),
      offsetY: baseY + rect.top + el.clientTop + (parseFloat(style.paddingTop) || 0),
      visible: baseVisible && visibleRect(el),
      ariaHidden: baseAriaHidden || isAriaHidden(el),
      inBox: baseInBox && el.getClientRects().length > 0 && style.visibility === 'visible',
    };
  });
}`;

const scrollAncestorIfOffscreenFn = `function (scroll) {
  const view = this.ownerDocument.defaultView;
  let rect = this.getBoundingClientRect();
  if (scroll !== 'none'
      && (rect.bottom <= 0 || rect.top >= view.innerHeight || rect.right <= 0 || rect.left >= view.innerWidth)) {
    this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    rect = this.getBoundingClientRect();
  }
  const style = view.getComputedStyle(this);
  return {
    offsetX: rect.left + this.clientLeft + (parseFloat(style.paddingLeft) || 0),
    offsetY: rect.top + this.clientTop + (parseFloat(style.paddingTop) || 0),
  };
}`;

const hitTestAncestorFn = `function (x, y, force, scroll) {
  const doc = this.ownerDocument;
  const view = doc.defaultView;
  const measure = () => {
    const rect = this.getBoundingClientRect();
    const style = view.getComputedStyle(this);
    const ox = rect.left + this.clientLeft + (parseFloat(style.paddingLeft) || 0);
    const oy = rect.top + this.clientTop + (parseFloat(style.paddingTop) || 0);
    return { px: x + ox, py: y + oy };
  };
  let { px, py } = measure();
  if (scroll !== 'none' && (px < 0 || py < 0 || px >= view.innerWidth || py >= view.innerHeight)) {
    this.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    ({ px, py } = measure());
    if (px < 0 || py < 0 || px >= view.innerWidth || py >= view.innerHeight) {
      view.scrollBy(px - view.innerWidth / 2, py - view.innerHeight / 2);
      ({ px, py } = measure());
    }
  }
  if (px < 0 || py < 0 || px >= view.innerWidth || py >= view.innerHeight) {
    if (force) throw new Error('Element is outside of the viewport');
    return { blocked: 'element outside the viewport' };
  }
  if (force) return { x: px, y: py };
  const isShadowRoot = node => node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && node.host;
  const elementAtPoint = (target, px, py) => {
    const roots = [];
    for (let root = target.getRootNode(); isShadowRoot(root); root = root.host.getRootNode()) roots.unshift(root);
    let hit = doc.elementFromPoint(px, py);
    for (const root of roots) {
      if (hit !== root.host) break;
      hit = root.elementsFromPoint(px, py)[0];
    }
    return hit;
  };
  const hit = elementAtPoint(this, px, py);
  if (hit !== this) {
    const target = hit ? '<' + hit.localName + '>' : 'no element';
    return { blocked: 'element covered by ' + target + ' at (' + px + ', ' + py + ')' };
  }
  return { x: px, y: py };
}`;

function splitAtLastFrame(selectors) {
  for (let i = selectors.length - 1; i >= 0; i--) {
    if (selectors[i].kind === 'frame') {
      return [selectors.slice(0, i + 1), selectors.slice(i + 1)];
    }
  }
  return [[], selectors];
}

function splitFrameSegments(selectors) {
  const segments = [];
  let current = [];
  for (const selector of selectors) {
    if (selector.kind === 'frame') {
      segments.push(Object.assign(current, { frameId: selector.id }));
      current = [];
    } else {
      current.push(selector);
    }
  }
  segments.push(current);
  return segments;
}

export async function inspectAcrossFrames(page, args, { returnByValue = true, userGesture = true, mainWorld = false }, helpers) {
  const { source, decode, thrown, needsEngines, installEngines } = helpers;
  const toRelease = [];

  async function resolveContextId(frameCtx, wantMainWorld) {
    if (frameCtx.isSessionMainFrame) return undefined;
    if (wantMainWorld) {
      const mainCtx = await page.getFrameDefaultContextId(frameCtx.sessionId, frameCtx.frameId);
      if (mainCtx !== undefined) return mainCtx;
    }
    const { executionContextId } = await page.sendTo(frameCtx.sessionId, 'Page.createIsolatedWorld', {
      frameId: frameCtx.frameId, worldName: page.isoWorld,
    });
    return executionContextId;
  }

  async function evalInspect(frameCtx, frameArgs, { byValue = returnByValue, gesture = userGesture } = {}) {
    let frameMeta = frameCtx.frame;
    if (byValue && frameCtx.ancestors.length
        && (frameArgs.operation === 'click' || frameArgs.operation === 'hover' || frameArgs.operation === 'check')) {
      let offsetX = 0, offsetY = 0;
      for (const ancestor of frameCtx.ancestors) {
        const res = await page.sendTo(ancestor.sessionId, 'Runtime.callFunctionOn', {
          objectId: ancestor.objectId,
          functionDeclaration: scrollAncestorIfOffscreenFn,
          arguments: [{ value: frameArgs.scroll }],
          returnByValue: true,
        });
        if (res.exceptionDetails) throw thrown(res.exceptionDetails);
        const step = decode(res.result);
        offsetX += step.offsetX;
        offsetY += step.offsetY;
      }
      if (frameMeta) frameMeta = { ...frameMeta, offsetX, offsetY };
    }
    const payload = { ...frameArgs, engineCount: args.engineCount, ...(frameMeta && { frame: frameMeta }) };
    const [root] = payload.selectors;
    const element = root?.kind === 'element' ? root : undefined;
    const contextId = element ? undefined : await resolveContextId(frameCtx, mainWorld || !byValue);
    const call = prepare => {
      const options = { awaitPromise: true, returnByValue: byValue, userGesture: gesture };
      const body = '{ const inspect = ' + source.script + ';' + prepare + 'return inspect(' + JSON.stringify(payload) + ', this); }';
      return element
        ? page.sendTo(element.sessionId, 'Runtime.callFunctionOn', { ...options, objectId: element.objectId, functionDeclaration: 'function () ' + body })
        : page.sendTo(frameCtx.sessionId, 'Runtime.evaluate', { ...options, expression: '(() => ' + body + ')()', ...(contextId !== undefined && { contextId }) });
    };
    let response;
    try { response = await call(''); }
    catch (error) {
      if (!element || !isTransientFrameError(error)) throw error;
      return staleElement(frameArgs.operation, frameArgs);
    }
    if (response.result.value === needsEngines) response = await call('(' + installEngines() + ').call(inspect);');
    if (response.exceptionDetails) throw thrown(response.exceptionDetails);
    if (!byValue) return { ...response.result, sessionId: frameCtx.sessionId, frameId: frameCtx.frameId };
    const value = decode(response.result);
    if (value && typeof value === 'object' && value.point && frameCtx.ancestors.length) {
      let { x, y } = value.point;
      for (let i = frameCtx.ancestors.length - 1; i >= 0; i--) {
        const ancestor = frameCtx.ancestors[i];
        const hitRes = await page.sendTo(ancestor.sessionId, 'Runtime.callFunctionOn', {
          objectId: ancestor.objectId,
          functionDeclaration: hitTestAncestorFn,
          arguments: [{ value: x }, { value: y }, { value: frameArgs.force }, { value: frameArgs.scroll }],
          returnByValue: true,
        });
        if (hitRes.exceptionDetails) throw thrown(hitRes.exceptionDetails);
        const step = decode(hitRes.result);
        if (step.blocked) return { count: 1, reason: step.blocked };
        x = step.x;
        y = step.y;
      }
      return { ...value, point: { x, y } };
    }
    return value;
  }

  /** An array in the page that holds only the element of a known frame, as the 'elements' operation returns it. */
  async function frameOwner({ sessionId }, frameId) {
    const { backendNodeId } = await page.sendTo(sessionId, 'DOM.getFrameOwner', { frameId });
    const { object } = await page.sendTo(sessionId, 'DOM.resolveNode', { backendNodeId });
    try {
      const { result } = await page.sendTo(sessionId, 'Runtime.callFunctionOn', {
        objectId: object.objectId, functionDeclaration: 'function () { return [this]; }',
      });
      return result;
    } finally { void page.release(object.objectId, sessionId); }
  }

  async function stepIntoFrames(parentCtx, prefixSelectors, oopifs) {
    let arrayRes;
    try {
      arrayRes = prefixSelectors.frameId ? await frameOwner(parentCtx, prefixSelectors.frameId) : await evalInspect(parentCtx, { selectors: prefixSelectors, operation: 'elements' }, {
        byValue: false, gesture: false,
      });
    } catch (error) {
      if (isTransientFrameError(error)) return [];
      throw error;
    }
    if (!arrayRes?.objectId) return [];
    const arrayObjectId = arrayRes.objectId;
    try {
      const metaRes = await page.sendTo(parentCtx.sessionId, 'Runtime.callFunctionOn', {
        objectId: arrayObjectId,
        functionDeclaration: frameHostMetaFn,
        arguments: [{ value: parentCtx.frame ?? null }],
        returnByValue: true,
      });
      if (metaRes.exceptionDetails) throw thrown(metaRes.exceptionDetails);
      const metas = decode(metaRes.result);
      if (!Array.isArray(metas) || !metas.some(Boolean)) return [];

      const { result: props } = await page.sendTo(parentCtx.sessionId, 'Runtime.getProperties', {
        objectId: arrayObjectId, ownProperties: true,
      });
      const propByIndex = new Map();
      for (const prop of props ?? []) {
        if (prop.value?.objectId) propByIndex.set(prop.name, prop.value.objectId);
      }

      const children = [];
      for (let i = 0; i < metas.length; i++) {
        const meta = metas[i];
        const elObjectId = propByIndex.get(String(i));
        if (!meta || !elObjectId) {
          if (elObjectId) await page.release(elObjectId, parentCtx.sessionId);
          continue;
        }
        toRelease.push([elObjectId, parentCtx.sessionId]);
        let node;
        try {
          ({ node } = await page.sendTo(parentCtx.sessionId, 'DOM.describeNode', { objectId: elObjectId }));
        } catch (error) {
          if (isTransientFrameError(error)) continue;
          throw error;
        }
        if (!node?.frameId) continue;
        const oopif = oopifs.find(o => o.frameId === node.frameId);
        children.push({
          sessionId: oopif ? oopif.sessionId : parentCtx.sessionId,
          frameId: node.frameId,
          isSessionMainFrame: Boolean(oopif),
          frame: meta,
          ancestors: [
            ...parentCtx.ancestors,
            { sessionId: parentCtx.sessionId, objectId: elObjectId },
          ],
        });
      }
      return children;
    } finally {
      await page.release(arrayObjectId, parentCtx.sessionId);
    }
  }

  async function runChain(selectors, operation, extraArgs, oopifs) {
    const segments = splitFrameSegments(selectors);
    let frames = [{
      sessionId: undefined,
      frameId: page.sessionInfo().frameId,
      isSessionMainFrame: true,
      frame: null,
      ancestors: [],
    }];
    for (let i = 0; i < segments.length - 1; i++) {
      const next = [];
      for (const frameCtx of frames) {
        const children = await stepIntoFrames(frameCtx, segments[i], oopifs);
        next.push(...children);
      }
      frames = next;
      if (!frames.length) {
        if (segments.at(-1)[0]?.kind === 'element') return staleElement(operation, { ...extraArgs, selectors: segments.at(-1) });
        return !returnByValue && operation === 'elements'
          ? emptyElementsObject(page)
          : emptyResult(operation, returnByValue);
      }
    }

    const tail = segments[segments.length - 1];
    if (frames.length === 1) {
      try {
        return await evalInspect(frames[0], { ...extraArgs, selectors: tail, operation });
      } catch (error) {
        if (isTransientFrameError(error)) {
          return !returnByValue && operation === 'elements'
            ? emptyElementsObject(page)
            : emptyResult(operation, returnByValue);
        }
        throw error;
      }
    }

    const lastSel = tail[tail.length - 1];
    if (lastSel?.kind === 'nth') {
      const base = tail.slice(0, -1);
      const counts = await Promise.all(frames.map(f =>
        evalInspect(f, { selectors: base, operation: 'count' }, { byValue: true, gesture: false })
          .catch(error => { if (isTransientFrameError(error)) return 0; throw error; })));
      const total = counts.reduce((sum, n) => sum + n, 0);
      const targetIndex = lastSel.index < 0 ? total + lastSel.index : lastSel.index;
      if (targetIndex < 0 || targetIndex >= total) {
        return !returnByValue && operation === 'elements'
          ? emptyElementsObject(page)
          : emptyResult(operation, returnByValue);
      }
      let offset = 0;
      for (let i = 0; i < frames.length; i++) {
        if (targetIndex < offset + counts[i]) {
          return evalInspect(frames[i], {
            ...extraArgs,
            selectors: [...base, { kind: 'nth', index: targetIndex - offset }],
            operation,
          });
        }
        offset += counts[i];
      }
    }

    if (operation === 'count') {
      const counts = await Promise.all(frames.map(f =>
        evalInspect(f, { selectors: tail, operation: 'count' }, { byValue: true, gesture: false })
          .catch(error => { if (isTransientFrameError(error)) return 0; throw error; })));
      return counts.reduce((sum, n) => sum + n, 0);
    }
    if (listOperations.has(operation)) {
      const parts = await Promise.all(frames.map(f =>
        evalInspect(f, { ...extraArgs, selectors: tail, operation }, { byValue: true, gesture: false })
          .catch(error => { if (isTransientFrameError(error)) return []; throw error; })));
      return parts.flat();
    }
    if (operation === 'state') {
      const states = await Promise.all(frames.map(f =>
        evalInspect(f, { selectors: tail, operation: 'state' }, { byValue: true, gesture: false })
          .catch(error => { if (isTransientFrameError(error)) return { count: 0, visible: false }; throw error; })));
      const total = states.reduce((sum, s) => sum + s.count, 0);
      return { count: total, visible: total === 1 && states.some(s => s.visible) };
    }

    const counts = await Promise.all(frames.map(f =>
      evalInspect(f, { selectors: tail, operation: 'count' }, { byValue: true, gesture: false })
        .catch(error => { if (isTransientFrameError(error)) return 0; throw error; })));
    const total = counts.reduce((sum, n) => sum + n, 0);
    if (total === 0) {
      return !returnByValue && operation === 'elements'
        ? emptyElementsObject(page)
        : emptyResult(operation, returnByValue);
    }
    if (total > 1 && operation !== 'elements') {
      return returnByValue ? { count: total } : { value: total };
    }
    const matchingIndex = counts.findIndex(n => n > 0);
    return evalInspect(frames[matchingIndex], { ...extraArgs, selectors: tail, operation });
  }

  try {
    const oopifs = await page.oopifSessions();
    const { selectors, operation, ...extraArgs } = args;
    const orIndex = selectors.findIndex(s => s.kind === 'or');
    if (orIndex !== -1) {
      const left = selectors.slice(0, orIndex);
      let endOr = orIndex;
      const orBranches = [];
      while (endOr < selectors.length && selectors[endOr].kind === 'or') {
        orBranches.push(selectors[endOr].query);
        endOr++;
      }
      const tail = selectors.slice(endOr);
      const [leftHost, leftInner] = splitAtLastFrame(left);
      const leftHostKey = JSON.stringify(leftHost);
      const splitBranches = orBranches.map(branch => splitAtLastFrame(branch));
      if (leftHost.length > 0 && !hasFrameSelector(tail)
        && splitBranches.every(([host]) => JSON.stringify(host) === leftHostKey)) {
        return await runChain(
          [...leftHost, ...leftInner, ...splitBranches.map(([, inner]) => ({ kind: 'or', query: inner })), ...tail],
          operation, extraArgs, oopifs,
        );
      }
      const branches = [left, ...orBranches];
      const runBranch = (branch, op, extra = extraArgs, opts = { returnByValue, userGesture }) =>
        hasFrameSelector(branch)
          ? runChain(branch, op, extra, oopifs)
          : page.inspect({ ...extra, selectors: branch, operation: op }, opts);
      if (tail.length === 0) {
        if (operation === 'count') {
          const counts = await Promise.all(branches.map(b => runBranch(b, 'count', {}, { returnByValue: true, userGesture: false })));
          return counts.reduce((sum, n) => sum + n, 0);
        }
        if (listOperations.has(operation)) {
          const parts = await Promise.all(branches.map(b => runBranch(b, operation, extraArgs, { returnByValue: true, userGesture: false })));
          return parts.flat();
        }
        if (operation === 'state') {
          const states = await Promise.all(branches.map(b => runBranch(b, 'state', {}, { returnByValue: true, userGesture: false })));
          const total = states.reduce((sum, s) => sum + s.count, 0);
          return { count: total, visible: total === 1 && states.some(s => s.visible) };
        }
        const counts = await Promise.all(branches.map(b => runBranch(b, 'count', {}, { returnByValue: true, userGesture: false })));
        const total = counts.reduce((sum, n) => sum + n, 0);
        if (total === 0) return emptyResult(operation, returnByValue);
        if (total > 1) return returnByValue ? { count: total } : { value: total };
        return await runBranch(branches[counts.findIndex(n => n > 0)], operation);
      }
    }
    return await runChain(selectors, operation, extraArgs, oopifs);
  } finally {
    await Promise.all(toRelease.map(([objectId, sessionId]) => page.release(objectId, sessionId)));
  }
}
