import { PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

/** Bytes the JavaScript heap grew by per call of `fn` over `times` calls (Infinity on a GC). */
async function measure(fn: () => void, times: number): Promise<number> {
  gc();
  gc();
  let collections = 0;
  const watch = new PerformanceObserver((list) => (collections += list.getEntries().length));
  watch.observe({ entryTypes: ['gc'] });
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < times; i++) fn();
  const after = process.memoryUsage().heapUsed;
  await new Promise((resolve) => setTimeout(resolve, 20));
  watch.disconnect();
  // A collection while measuring would hide what was made.
  return collections > 0 ? Infinity : (after - before) / times;
}

/**
 * Bytes made per call of `fn`, for frame code that should make no objects (B2.19): the
 * least of a few runs of `times` calls, after as many to warm up. Code the engine has not
 * compiled yet boxes numbers it reads, so the first runs make more than the steady state.
 */
export async function bytesPerCall(fn: () => void, times = 2000, runs = 4): Promise<number> {
  for (let i = 0; i < times; i++) fn();
  let least = Infinity;
  for (let r = 0; r < runs; r++) least = Math.min(least, await measure(fn, times));
  return least;
}
