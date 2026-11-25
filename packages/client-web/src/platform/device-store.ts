import { MemoryBlobStore, type BlobEntry, type BlobStore } from '@mmorpg/client-core';

const DB = 'mmorpg-content';
/** The bytes by key, and beside them each key's size and last use (read without the bytes). */
const BLOBS = 'blobs';
const META = 'meta';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('storage failed'));
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('storage failed'));
    tx.onabort = () => reject(tx.error ?? new Error('storage failed'));
  });
}

/**
 * Downloads kept in IndexedDB (B3.10b): maps, tilesets and object sets by content hash.
 * IndexedDB can be missing, blocked (some private windows), full, or cleared by the browser
 * at any time; then nothing is kept and the game loads from the network as before.
 */
export class IndexedDbStore implements BlobStore {
  private db: Promise<IDBDatabase> | undefined;

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore(BLOBS);
          r.result.createObjectStore(META, { keyPath: 'key' });
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error ?? new Error('storage unavailable'));
        r.onblocked = () => reject(new Error('storage blocked'));
      });
      // A failed open is tried again next time.
      this.db.catch(() => (this.db = undefined));
    }
    return this.db;
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    const tx = (await this.open()).transaction([BLOBS, META], 'readwrite');
    const data = (await request(tx.objectStore(BLOBS).get(key))) as Uint8Array | undefined;
    if (!data) return undefined;
    // Marked used, for the size limit (the entries used longest ago go first).
    tx.objectStore(META).put({ key, size: data.byteLength, usedAt: Date.now() });
    return data;
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    const tx = (await this.open()).transaction([BLOBS, META], 'readwrite');
    tx.objectStore(BLOBS).put(data, key);
    tx.objectStore(META).put({ key, size: data.byteLength, usedAt: Date.now() });
    await finished(tx);
  }

  async delete(key: string): Promise<void> {
    const tx = (await this.open()).transaction([BLOBS, META], 'readwrite');
    tx.objectStore(BLOBS).delete(key);
    tx.objectStore(META).delete(key);
    await finished(tx);
  }

  async list(): Promise<BlobEntry[]> {
    const tx = (await this.open()).transaction(META, 'readonly');
    return (await request(tx.objectStore(META).getAll())) as BlobEntry[];
  }
}

/** The device's store, or one in memory where the browser has no IndexedDB. */
export function deviceStore(): BlobStore {
  try {
    if (typeof indexedDB !== 'undefined') return new IndexedDbStore();
  } catch {
    // Reading indexedDB itself can throw where storage is blocked.
  }
  return new MemoryBlobStore();
}
