import { describe, expect, it } from 'vitest';
import {
  assetHash,
  ContentCache,
  MemoryBlobStore,
  type BlobEntry,
  type BlobStore,
  type Clock,
} from '../src/index.js';

/** A clock tests move by hand. */
function manualClock(): Clock & { at: number } {
  return {
    at: 0,
    now() {
      return this.at;
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
}

const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill);

/** A store that fails every call, as a blocked private window does. */
const broken: BlobStore = {
  get: () => Promise.reject(new Error('blocked')),
  put: () => Promise.reject(new Error('blocked')),
  delete: () => Promise.reject(new Error('blocked')),
  list: () => Promise.reject(new Error('blocked')),
};

describe('content kept on the device (B3.10b)', () => {
  it('downloads a hash once and serves it from the device after that', async () => {
    const cache = new ContentCache(new MemoryBlobStore());
    let downloads = 0;
    const download = async () => (downloads++, bytes(10, 7));
    expect(await cache.get('map:abc', download)).toEqual(bytes(10, 7));
    expect(await cache.get('map:abc', download)).toEqual(bytes(10, 7));
    expect(downloads).toBe(1);
    expect(cache.stats).toEqual({ hits: 1, misses: 1, failures: 0 });
  });

  it('shares one download between callers asking at the same time', async () => {
    const cache = new ContentCache(new MemoryBlobStore());
    let downloads = 0;
    let finish!: () => void;
    const download = () =>
      new Promise<Uint8Array>((resolve) => {
        downloads++;
        finish = () => resolve(bytes(4));
      });
    const a = cache.get('asset:x', download);
    const b = cache.get('asset:x', download);
    await new Promise((r) => setTimeout(r, 0));
    finish();
    expect(await Promise.all([a, b])).toEqual([bytes(4), bytes(4)]);
    expect(downloads).toBe(1);
  });

  it('keeps under its size limit by dropping what was used longest ago', async () => {
    const clock = manualClock();
    const store = new MemoryBlobStore(clock);
    const cache = new ContentCache(store, 25);
    const keys = async () => (await store.list()).map((e: BlobEntry) => e.key).sort();
    for (const key of ['a', 'b']) {
      clock.at++;
      await cache.write(key, bytes(10));
    }
    // a is read again: b is now the one used longest ago.
    clock.at++;
    await cache.read('a');
    clock.at++;
    await cache.write('c', bytes(10));
    expect(await keys()).toEqual(['a', 'c']);
    // Larger than the limit alone, it is still kept (the map in use must load).
    clock.at++;
    await cache.write('big', bytes(40));
    expect(await keys()).toEqual(['big']);
  });

  it('loads from the network when the store fails, and never throws for it', async () => {
    const cache = new ContentCache(broken);
    let downloads = 0;
    const download = async () => (downloads++, bytes(3));
    expect(await cache.get('map:abc', download)).toEqual(bytes(3));
    expect(await cache.get('map:abc', download)).toEqual(bytes(3));
    expect(downloads).toBe(2);
    expect(await cache.read('map:abc')).toBeUndefined();
    await cache.write('map:abc', bytes(3));
    expect(cache.stats.failures).toBeGreaterThanOrEqual(4);
  });

  it('passes a failed download on and keeps nothing for it', async () => {
    const store = new MemoryBlobStore();
    const cache = new ContentCache(store);
    await expect(cache.get('asset:y', () => Promise.reject(new Error('offline')))).rejects.toThrow(
      'offline',
    );
    expect(await store.list()).toEqual([]);
    // A later try downloads again.
    expect(await cache.get('asset:y', async () => bytes(2))).toEqual(bytes(2));
  });

  it('finds the content hash in a server asset URL, and only there', () => {
    const hash = 'a'.repeat(64);
    expect(assetHash(`/assets/${hash}.png`)).toBe(hash);
    expect(assetHash(`http://game.example/assets/${hash}`)).toBe(hash);
    expect(assetHash('/assets/lpc-tiles/demo.png')).toBeUndefined();
    expect(assetHash(`/assets/${hash.slice(1)}.png`)).toBeUndefined();
  });
});
