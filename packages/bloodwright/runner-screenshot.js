import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

function screenshotFormat({ type, path, quality }) {
  const format = type ?? (/\.jpe?g$/i.test(path ?? '') ? 'jpeg' : /\.webp$/i.test(path ?? '') ? 'webp' : 'png');
  if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('type: expected one of (png|jpeg|webp)');
  if (quality === undefined) return format;
  if (format === 'png') throw new Error('options.quality is unsupported for the png screenshots');
  if (typeof quality !== 'number') throw new Error('Expected options.quality to be a number but found ' + typeof quality);
  if (!Number.isInteger(quality)) throw new Error('Expected options.quality to be an integer');
  if (quality < 0 || quality > 100) throw new Error('Expected options.quality to be between 0 and 100 (inclusive), got ' + quality);
  return format;
}

// Runs in each frame. Leaves a function in the page that undoes the changes.
async function prepareDocument({ style, hideCaret, stopAnimations, key }) {
  const roots = [];
  (function collect(root) {
    roots.push(root);
    for (const { shadowRoot } of root.querySelectorAll('*')) if (shadowRoot) collect(shadowRoot);
  })(document);
  const undo = [];
  window[Symbol.for(key)] = () => { for (const step of undo) step(); };
  for (const root of roots) {
    if (style) {
      const tag = document.createElement('style');
      tag.textContent = style;
      (root === document ? document.documentElement : root).append(tag);
      undo.push(() => tag.remove());
    }
    if (hideCaret) {
      for (const el of root.querySelectorAll('input,textarea,[contenteditable]')) {
        const [value, priority] = [el.style.getPropertyValue('caret-color'), el.style.getPropertyPriority('caret-color')];
        el.style.setProperty('caret-color', 'transparent', 'important');
        undo.push(() => el.style.setProperty('caret-color', value, priority));
      }
    }
    if (stopAnimations) {
      const canceled = new Set();
      const stop = () => {
        for (const animation of root.getAnimations()) {
          if (!animation.effect || animation.playbackRate === 0 || canceled.has(animation)) continue;
          if (typeof ScrollTimeline !== 'undefined' && animation.timeline instanceof ScrollTimeline) continue;
          try {
            if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
            else {
              animation.cancel();
              canceled.add(animation);
            }
          } catch { /* An animation without a target cannot be changed. */ }
        }
      };
      stop();
      for (const event of ['transitionrun', 'animationstart']) {
        root.addEventListener(event, stop);
        undo.push(() => root.removeEventListener(event, stop));
      }
      undo.push(() => { for (const animation of canceled) try { animation.play(); } catch { /* Its target is gone. */ } });
    }
  }
  await document.fonts.ready;
}

function restoreDocument(key) {
  window[Symbol.for(key)]?.();
  delete window[Symbol.for(key)];
}

// Runs in the main frame, over everything else there.
function coverBoxes({ boxes, color, key }) {
  const host = document.createElement('div');
  host.popover = 'manual';
  host.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;background:none;border:0;padding:0;overflow:visible;pointer-events:none';
  for (const { x, y, width, height } of boxes) {
    const cover = document.createElement('div');
    cover.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
    cover.style.backgroundColor = color;
    host.append(cover);
  }
  document.documentElement.append(host);
  host.showPopover();
  const restore = window[Symbol.for(key)];
  window[Symbol.for(key)] = () => { host.remove(); restore?.(); };
}

async function maskedBoxes(locators) {
  const handles = (await Promise.all(locators.map(locator => locator.elementHandles()))).flat();
  try { return (await Promise.all(handles.map(handle => handle.boundingBox()))).filter(Boolean); }
  finally { await Promise.all(handles.map(handle => handle.dispose())); }
}

const queues = new WeakMap();

/** Takes a screenshot of the box that `locate` gives once the page has the requested look. */
export function elementScreenshot(page, locate, options = {}) {
  const format = screenshotFormat(options);
  // A screenshot changes the page for a moment, so two cannot overlap.
  const taken = (queues.get(page) ?? Promise.resolve()).then(() => capture(page, locate, format, options));
  queues.set(page, taken.catch(() => {}));
  return taken;
}

async function capture(page, locate, format, options) {
  const { path, quality, style, caret, animations, mask = [], maskColor = '#F0F', omitBackground, scale } = options;
  const key = 'bloodwright.screenshot';
  const prepare = { style, hideCaret: caret !== 'initial', stopAnimations: animations === 'disabled', key };
  const inFrames = (fn, arg) => Promise.all(page.frames().map(frame => frame.evaluate(fn, arg).catch(() => {})));
  const transparent = omitBackground && format !== 'jpeg';
  try {
    await inFrames(prepareDocument, prepare);
    const box = await locate();
    if (!box) throw new Error('Node is either not visible or not an HTMLElement');
    if (!box.width || !box.height) throw new Error('Node has 0 ' + (box.width ? 'height' : 'width') + '.');
    const view = await page.evaluate(() => ({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, ratio: devicePixelRatio }));
    const boxes = mask.length ? await maskedBoxes(mask) : [];
    if (boxes.length) await page.evaluate(coverBoxes, { boxes, color: maskColor, key });
    if (transparent) await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const [x, y] = [Math.floor(box.x + view.x + 1e-3), Math.floor(box.y + view.y + 1e-3)];
    const clip = {
      x, y, width: Math.ceil(box.x + view.x + box.width - 1e-3) - x, height: Math.ceil(box.y + view.y + box.height - 1e-3) - y,
      scale: scale === 'css' ? 1 / view.ratio : 1,
    };
    const { data } = await page.send('Page.captureScreenshot', {
      format, clip, captureBeyondViewport: box.width > view.width || box.height > view.height,
      ...(format !== 'png' && { quality: quality ?? (format === 'jpeg' ? 80 : 100) }),
    });
    const image = Buffer.from(data, 'base64');
    if (path !== undefined) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, image);
    }
    return image;
  } finally {
    if (transparent) await page.send('Emulation.setDefaultBackgroundColorOverride').catch(() => {});
    await inFrames(restoreDocument, key);
  }
}
