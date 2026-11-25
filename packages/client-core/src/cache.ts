import { systemClock, type Clock } from './platform.js';

/** One kept download: its key, its size in bytes and when it was last used. */
export interface BlobEntry {
  key: string;
  size: number;
  usedAt: number;
}

/**
 * Bytes kept on the device (design 2.8, B3.10b): IndexedDB in the browser, files in the PC
 * and Android apps, memory for bots and tests. Any call may fail (a private window, a full
 * disk, storage the browser cleared); callers treat a failure as "not kept".
 */
export interface BlobStore {
  /** The bytes under `key`, marking them used now; undefined when not kept. */
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, data: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  /** Everything kept, for the size limit. */
  list(): Promise<BlobEntry[]>;
}

/** A store in memory: for bots, tests, and browsers that keep nothing. */
export class MemoryBlobStore implements BlobStore {
  private readonly data = new Map<string, { bytes: Uint8Array; usedAt: number }>();

  constructor(private readonly clock: Clock = systemClock) {}

  async get(key: string): Promise<Uint8Array | undefined> {
    const e = this.data.get(key);
    if (e) e.usedAt = this.clock.now();
    return e?.bytes;
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    this.data.set(key, { bytes: data, usedAt: this.clock.now() });
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async list(): Promise<BlobEntry[]> {
    return [...this.data].map(([key, e]) => ({ key, size: e.bytes.byteLength, usedAt: e.usedAt }));
  }
}

/** 128 MB: a few dozen maps with their tilesets and object sets. */
export const DEFAULT_CACHE_BYTES = 128 * 1024 * 1024;

/**
 * Downloads kept on the device by content hash (design 2.26.4, B3.10b: "A second visit to a
 * map loads from the device"). A key names its bytes for good (a hash never changes what it
 * holds), so a kept entry is never fetched again and never rewritten. Past the size limit
 * the entries used longest ago go first. When the store fails, everything still loads, from
 * the network.
 */
export class ContentCache {
  /** Loads served from the device, downloads, and store calls that failed. */
  readonly stats = { hits: 0, misses: 0, failures: 0 };
  private readonly loading = new Map<string, Promise<Uint8Array>>();

  constructor(
    private readonly store: BlobStore,
    private readonly limitBytes = DEFAULT_CACHE_BYTES,
  ) {}

  /** The bytes kept under `key`, or undefined (also when the store fails). */
  async read(key: string): Promise<Uint8Array | undefined> {
    try {
      const bytes = await this.store.get(key);
      if (bytes) this.stats.hits++;
      return bytes;
    } catch {
      this.stats.failures++;
      return undefined;
    }
  }

  /** Keeps bytes under `key`, then trims the store to the size limit. Never throws. */
  async write(key: string, data: Uint8Array): Promise<void> {
    try {
      await this.store.put(key, data);
      await this.trim(key);
    } catch {
      this.stats.failures++;
    }
  }

  /**
   * The bytes for a key: from the device when kept, else from `download` once (callers
   * asking at the same time share it), kept for next time.
   */
  get(key: string, download: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const running = this.loading.get(key);
    if (running) return running;
    const job = (async () => {
      const kept = await this.read(key);
      if (kept) return kept;
      this.stats.misses++;
      const bytes = await download();
      await this.write(key, bytes);
      return bytes;
    })().finally(() => this.loading.delete(key));
    this.loading.set(key, job);
    return job;
  }

  /** Drops the entries used longest ago until the store fits the limit; `keep` stays. */
  private async trim(keep: string): Promise<void> {
    const entries = await this.store.list();
    let total = entries.reduce((sum, e) => sum + e.size, 0);
    if (total <= this.limitBytes) return;
    entries.sort((a, b) => a.usedAt - b.usedAt);
    for (const e of entries) {
      if (total <= this.limitBytes) break;
      if (e.key === keep) continue;
      await this.store.delete(e.key);
      total -= e.size;
    }
  }
}

/** The content hash in a server asset URL (`/assets/<sha256>.<ext>`), if it is one. */
export function assetHash(url: string): string | undefined {
  return /\/assets\/([0-9a-f]{64})(?:\.[a-z0-9]+)?(?:[?#].*)?$/.exec(url)?.[1];
}
