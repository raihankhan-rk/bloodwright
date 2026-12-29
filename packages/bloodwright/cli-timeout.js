export function batchRequestTimeout(steps, timeout) {
  if (timeout === 0) return 0;
  let budget = 1_000;
  for (const step of Array.isArray(steps) ? steps : []) {
    const target = step?.target;
    if (step?.action === 'wait' && (typeof target === 'number' || typeof target === 'string' && /^\d+$/.test(target))) {
      const duration = Number(target);
      if (Number.isSafeInteger(duration) && duration >= 0) budget += duration;
    } else {
      const duration = step?.timeout ?? timeout;
      if (duration === 0) return 0;
      if (Number.isSafeInteger(duration) && duration > 0) budget += duration * (step?.action === 'open' ? 2 : 1);
    }
    budget += 1_000;
  }
  return Math.min(2_147_483_647, Math.max(timeout + 1_000, budget));
}
