import type { ModuleContext } from '@mmorpg/sdk';
import { EditorFailure, type Editor } from './service.js';

export interface LibraryAsset {
  hash: string;
  name: string;
  kind: 'image' | 'audio';
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  tags: string[];
  uploadedBy: string;
  /** Art a part of the game's seed put: listed for use, not the library's to edit or remove. */
  seeded: boolean;
  uploadedAt: Date;
  url: string;
}

/** Largest upload: 16 MB. */
export const MAX_ASSET_BYTES = 16 * 1_048_576;
const MAX_IMAGE_SIDE = 8192;

const starts = (data: Uint8Array, bytes: number[], at = 0) =>
  bytes.every((b, i) => data[at + i] === b);
const ascii = (data: Uint8Array, text: string, at = 0) =>
  starts(
    data,
    [...text].map((c) => c.charCodeAt(0)),
    at,
  );

/**
 * What a file is, from its first bytes; the name and the browser's claim are not trusted.
 * Only images and sounds the game can use are accepted.
 */
export function sniff(data: Uint8Array): { kind: 'image' | 'audio'; mime: string } | undefined {
  if (starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: 'image', mime: 'image/png' };
  }
  if (ascii(data, 'RIFF') && ascii(data, 'WEBP', 8)) return { kind: 'image', mime: 'image/webp' };
  if (starts(data, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg' };
  if (ascii(data, 'OggS')) return { kind: 'audio', mime: 'audio/ogg' };
  if (ascii(data, 'RIFF') && ascii(data, 'WAVE', 8)) return { kind: 'audio', mime: 'audio/wav' };
  if (ascii(data, 'ID3') || (data[0] === 0xff && ((data[1] ?? 0) & 0xe0) === 0xe0)) {
    return { kind: 'audio', mime: 'audio/mpeg' };
  }
  return undefined;
}

/** A PNG's size from its header (IHDR), without decoding the image. */
export function pngSize(data: Uint8Array): { width: number; height: number } | undefined {
  if (data.length < 24 || !ascii(data, 'IHDR', 12)) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

type Row = {
  hash: string;
  name: string;
  kind: 'image' | 'audio';
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  tags: string[];
  uploaded_by: string;
  uploaded_at: Date;
};

/**
 * The asset library (design 21: asset manager): uploads go to the kernel's asset store by
 * hash; the library keeps a name and tags for each. The same bytes uploaded twice are one
 * asset.
 */
export class AssetLibrary {
  constructor(private readonly ctx: ModuleContext) {}

  private toAsset(r: Row): LibraryAsset {
    return {
      hash: r.hash,
      name: r.name,
      kind: r.kind,
      mime: r.mime,
      size: r.size,
      width: r.width,
      height: r.height,
      tags: r.tags,
      uploadedBy: r.uploaded_by,
      seeded: false,
      uploadedAt: r.uploaded_at,
      url: this.ctx.assets.url(r.hash, r.mime),
    };
  }

  async upload(
    editor: Editor,
    input: { name: string; tags: string[]; data: Uint8Array },
  ): Promise<LibraryAsset> {
    if (input.data.length === 0) throw new EditorFailure(400, 'empty_file');
    if (input.data.length > MAX_ASSET_BYTES) throw new EditorFailure(413, 'file_too_large');
    const type = sniff(input.data);
    if (!type) throw new EditorFailure(415, 'unsupported_file');
    let size: { width: number; height: number } | undefined;
    if (type.mime === 'image/png') {
      size = pngSize(input.data);
      if (!size) throw new EditorFailure(415, 'unsupported_file');
      if (size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE) {
        throw new EditorFailure(413, 'image_too_large');
      }
    }
    const stored = await this.ctx.assets.put(input.data, type.mime);
    const rows = await this.ctx.db.query<Row>(
      `INSERT INTO editor_assets
         (game_id, hash, name, kind, mime, size, width, height, tags, uploaded_by, uploaded_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (game_id, hash) DO UPDATE SET name = EXCLUDED.name, tags = EXCLUDED.tags
       RETURNING *`,
      [
        this.ctx.gameId,
        stored.hash,
        input.name,
        type.kind,
        type.mime,
        stored.size,
        size?.width ?? null,
        size?.height ?? null,
        JSON.stringify(input.tags),
        editor.name,
        editor.id,
      ],
    );
    return this.toAsset(rows[0]!);
  }

  /** A purged account (B3.2b): the assets it added keep no name of it. */
  async forget(accountId: number): Promise<void> {
    await this.ctx.db.query(
      `UPDATE editor_assets SET uploaded_by = '[deleted]', uploaded_by_id = NULL
       WHERE game_id = $1 AND uploaded_by_id = $2`,
      [this.ctx.gameId, accountId],
    );
  }

  async list(filter: { kind?: string; tag?: string; q?: string } = {}): Promise<LibraryAsset[]> {
    const where = ['game_id = $1'];
    const params: unknown[] = [this.ctx.gameId];
    if (filter.kind) {
      params.push(filter.kind);
      where.push(`kind = $${params.length}`);
    }
    if (filter.tag) {
      params.push(JSON.stringify([filter.tag]));
      where.push(`tags @> $${params.length}::jsonb`);
    }
    if (filter.q) {
      params.push(`%${filter.q.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`name ILIKE $${params.length}`);
    }
    const rows = await this.ctx.db.query<Row>(
      `SELECT * FROM editor_assets WHERE ${where.join(' AND ')} ORDER BY uploaded_at DESC, name`,
      params,
    );
    const own = new Set(rows.map((r) => r.hash));
    // Files a module put in the store with a name (art a seed brings in) are listed too.
    const seeded: LibraryAsset[] = [];
    if (!filter.kind || filter.kind === 'image') {
      for (const a of await this.ctx.assets.labelled()) {
        if (own.has(a.hash) || !a.mime.startsWith('image/')) continue;
        if (filter.tag && !a.tags.includes(filter.tag)) continue;
        if (filter.q && !a.name.toLowerCase().includes(filter.q.toLowerCase())) continue;
        const size = a.mime === 'image/png' ? pngSize(a.head) : undefined;
        seeded.push({
          hash: a.hash,
          name: a.name,
          kind: 'image',
          mime: a.mime,
          size: a.size,
          width: size?.width ?? null,
          height: size?.height ?? null,
          tags: a.tags,
          uploadedBy: 'seed',
          seeded: true,
          uploadedAt: a.at,
          url: a.url,
        });
      }
    }
    return [...rows.map((r) => this.toAsset(r)), ...seeded];
  }

  async update(hash: string, change: { name?: string; tags?: string[] }): Promise<LibraryAsset> {
    const rows = await this.ctx.db.query<Row>(
      `UPDATE editor_assets SET name = COALESCE($3, name), tags = COALESCE($4::jsonb, tags)
       WHERE game_id = $1 AND hash = $2 RETURNING *`,
      [
        this.ctx.gameId,
        hash,
        change.name ?? null,
        change.tags ? JSON.stringify(change.tags) : null,
      ],
    );
    if (!rows[0]) throw new EditorFailure(404, 'unknown_asset');
    return this.toAsset(rows[0]);
  }

  /**
   * Takes an asset out of the library. Its bytes stay in the store: published content
   * versions may still name them, and a rollback must find them.
   */
  async remove(hash: string): Promise<void> {
    await this.ctx.db.query('DELETE FROM editor_assets WHERE game_id = $1 AND hash = $2', [
      this.ctx.gameId,
      hash,
    ]);
  }
}
