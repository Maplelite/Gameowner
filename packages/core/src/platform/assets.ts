import { createHash } from 'node:crypto';
import type { AssetLabel, AssetStore, StoredAsset } from '@mmorpg/sdk';
import type { CorePersistence } from '../db/persistence.js';

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'application/json': 'json',
};

const HASH = /^[0-9a-f]{64}$/;

/**
 * The asset store (design 2.26.4): files by sha256, kept in the database so backups hold
 * them too, and served at /assets/<hash>.<ext> with a cache that never expires.
 */
export class CoreAssets implements AssetStore {
  constructor(
    private readonly db: CorePersistence,
    private readonly gameId: number,
  ) {}

  url(hash: string, mime: string): string {
    const ext = EXTENSIONS[mime];
    return `/assets/${hash}${ext ? `.${ext}` : ''}`;
  }

  async put(data: Uint8Array, mime: string, label?: AssetLabel): Promise<StoredAsset> {
    const hash = createHash('sha256').update(data).digest('hex');
    await this.db.query(
      `INSERT INTO core_assets (game_id, hash, mime, size, data, name, tags)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       ON CONFLICT (game_id, hash) DO UPDATE SET name = EXCLUDED.name, tags = EXCLUDED.tags
       WHERE core_assets.name IS NULL AND EXCLUDED.name IS NOT NULL`,
      [
        this.gameId,
        hash,
        mime,
        data.length,
        Buffer.from(data),
        label?.name ?? null,
        JSON.stringify(label?.tags ?? []),
      ],
    );
    return { hash, mime, size: data.length, url: this.url(hash, mime) };
  }

  async get(hash: string): Promise<(StoredAsset & { data: Uint8Array }) | undefined> {
    if (!HASH.test(hash)) return undefined;
    const rows = await this.db.query<{ mime: string; size: number; data: Buffer }>(
      'SELECT mime, size, data FROM core_assets WHERE game_id = $1 AND hash = $2',
      [this.gameId, hash],
    );
    const r = rows[0];
    return r && { hash, mime: r.mime, size: r.size, url: this.url(hash, r.mime), data: r.data };
  }

  async list(): Promise<{ hash: string; mime: string; size: number }[]> {
    return this.db.query<{ hash: string; mime: string; size: number }>(
      'SELECT hash, mime, size FROM core_assets WHERE game_id = $1 ORDER BY hash',
      [this.gameId],
    );
  }

  async labelled(): Promise<(StoredAsset & AssetLabel & { head: Uint8Array; at: Date })[]> {
    const rows = await this.db.query<{
      hash: string;
      mime: string;
      size: number;
      name: string;
      tags: string[];
      head: Buffer;
      at: Date;
    }>(
      `SELECT hash, mime, size, name, tags, substring(data FROM 1 FOR 24) AS head,
              created_at AS at
       FROM core_assets WHERE game_id = $1 AND name IS NOT NULL ORDER BY created_at DESC, name`,
      [this.gameId],
    );
    return rows.map((r) => ({ ...r, url: this.url(r.hash, r.mime) }));
  }

  /** Stores files inside a transaction (an imported game, B4.8b); ones kept already stay. */
  async putIn(
    tx: { query: CorePersistence['query'] },
    files: { hash: string; mime: string; data: Uint8Array }[],
  ): Promise<void> {
    for (const f of files) {
      await tx.query(
        `INSERT INTO core_assets (game_id, hash, mime, size, data) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (game_id, hash) DO NOTHING`,
        [this.gameId, f.hash, f.mime, f.data.length, Buffer.from(f.data)],
      );
    }
  }

  async has(hash: string): Promise<boolean> {
    if (!HASH.test(hash)) return false;
    const rows = await this.db.query('SELECT 1 FROM core_assets WHERE game_id = $1 AND hash = $2', [
      this.gameId,
      hash,
    ]);
    return rows.length > 0;
  }
}
