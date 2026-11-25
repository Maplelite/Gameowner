import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { setImmediate as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createGzip, gunzip } from 'node:zlib';
import type {
  GameData,
  GameImportReport,
  ModuleContext,
  ServerRole,
  TransferIssue,
} from '@mmorpg/sdk';
import { buildTree, type TreeFile, type TreeInfo } from './gamefiles.js';
import { EditorFailure, type Editor } from './service.js';

/** The game file's format; a file in a newer one is refused (made by a newer engine). */
export const GAME_FILE_FORMAT = 1;
/** A part of an upload: the browser sends a game file in pieces this big or smaller. */
export const PART_BYTES = 8 * 1_048_576;
/** An upload nobody finished goes after this long. */
const UPLOAD_MS = 30 * 60_000;
/** A file is read in steps of about this many bytes, so ticks and players go on meanwhile. */
const STEP_BYTES = 4 * 1_048_576;

const gunzipAsync = promisify(gunzip);

/** What the asset library knows about a file, as the game file carries it (no uploader). */
export interface LibraryEntry {
  hash: string;
  name: string;
  kind: 'image' | 'audio';
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  tags: string[];
}

/** Where a game file came from, as its first line says. */
export interface GameFileHeader {
  kind: 'game';
  format: number;
  exportedAt: string;
  from: { role: ServerRole; contentVersion: number };
}

/** A game file read back: the game, the asset library, and where it came from. */
export interface GameFile {
  header: GameFileHeader;
  game: GameData;
  library: LibraryEntry[];
  /** How big the file was, compressed and not. */
  bytes: number;
  rawBytes: number;
}

/** The kernel's import report with what the editor adds: both servers and its library. */
export interface TransferReport extends GameImportReport {
  from: GameFileHeader['from'] & { exportedAt: string };
  to: { role: ServerRole; contentVersion: number };
  library: { added: number; changed: number; removed: number };
  file: { bytes: number; rows: number; assets: number };
}

/** A file that is not a game file, or one that cannot be read. */
export class GameFileError extends EditorFailure {
  constructor(code: string, message: string) {
    super(400, code, { message });
  }
}

type Line =
  | GameFileHeader
  | { kind: 'type'; type: string; module: string; schemaVersion: number; rows: number }
  | { kind: 'row'; type: string; row: Record<string, unknown> }
  | { kind: 'asset'; hash: string; mime: string; size: number; data: string }
  | { kind: 'library'; asset: LibraryEntry }
  | { kind: 'strings'; locale: string; strings: Record<string, string> }
  | { kind: 'settings'; module: string; values: Record<string, unknown> }
  | { kind: 'end'; lines: number; sha256: string };

/** A value as JSON for the file: bytes become base64 text, which content schemas read back. */
export function plain(v: unknown): unknown {
  if (v instanceof Uint8Array)
    return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
  if (Array.isArray(v)) return v.map(plain);
  if (v instanceof Date) return v.toISOString();
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return v;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The date in a file name: `game-test-2026-10-31.game.gz`. */
const fileName = (role: ServerRole, at: Date) =>
  `game-${role}-${at.toISOString().slice(0, 10)}.game.gz`;

interface Upload {
  id: string;
  accountId: number;
  parts: Buffer[];
  size: number;
  touched: number;
  file?: GameFile;
}

/**
 * Moving a whole game between servers as one file (B4.8b): a gzip file of JSON lines. The
 * first says what it is (`format`, where it came from); then each content type with its
 * rows (bytes as base64), each file of the asset store with the library's name and tags
 * for it, the translations, each module's settings that belong to the game; the last line
 * counts the lines and holds the sha256 of all before it, so a cut or damaged file is
 * refused. Never player data, secrets, the server's own config, authors or emails.
 * The kernel (`ctx.transfer`) checks an import as a whole and writes it in one
 * transaction, or nothing; the library rows go in the same transaction.
 */
export class GameFiles {
  private readonly uploads = new Map<string, Upload>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly maxBytes: () => number,
    private readonly now: () => number = Date.now,
  ) {}

  /** The game as `ctx.transfer` reads it, with the files of the asset library too. */
  private async game(library: LibraryEntry[]): Promise<GameData> {
    return this.ctx.transfer.read({ files: library.map((r) => r.hash) });
  }

  private async library(): Promise<LibraryEntry[]> {
    const rows = await this.ctx.db.query<LibraryEntry & Record<string, unknown>>(
      `SELECT hash, name, kind, mime, size, width, height, tags FROM editor_assets
       WHERE game_id = $1 ORDER BY hash`,
      [this.ctx.gameId],
    );
    return rows.map((r) => ({
      hash: r.hash,
      name: r.name,
      kind: r.kind,
      mime: r.mime,
      size: r.size,
      width: r.width,
      height: r.height,
      tags: r.tags,
    }));
  }

  /** What an export would hold, for the Transfer tab. */
  async summary(): Promise<{
    role: ServerRole;
    contentVersion: number;
    types: number;
    rows: number;
    assets: number;
    assetBytes: number;
    locales: string[];
    modules: string[];
  }> {
    const game = await this.game(await this.library());
    return {
      role: this.ctx.serverRole,
      contentVersion: this.ctx.content.activeVersion,
      types: game.content.length,
      rows: game.content.reduce((n, c) => n + c.rows.length, 0),
      assets: game.assets.length,
      assetBytes: game.assets.reduce((n, a) => n + a.size, 0),
      locales: Object.keys(game.strings).sort(),
      modules: Object.keys(game.settings).sort(),
    };
  }

  /**
   * The published game as readable files (H4b), built from the same data an export holds.
   * Refused before anything is published.
   */
  async tree(world: string): Promise<{ files: TreeFile[]; info: TreeInfo }> {
    const version = this.ctx.content.activeVersion;
    if (version <= 0)
      throw new EditorFailure(409, 'nothing_published', {
        message: 'Nothing is published on this server yet. Publish first, then make the files.',
      });
    const library = await this.library();
    const game = await this.game(library);
    const keys = new Map(this.ctx.content.types().map((t) => [t.id, t.key]));
    return buildTree({
      game,
      library,
      bytes: async (hash) => (await this.ctx.assets.get(hash))?.data,
      keyOf: (type) => keys.get(type),
      world,
      engine: process.env.ENGINE_VERSION || this.ctx.manifest.version,
      serverRole: this.ctx.serverRole,
      contentVersion: version,
      now: new Date(this.now()),
    });
  }

  /**
   * The game as players have it now, as one file, made while it is sent: the files are
   * read one at a time. Refused before anything is published.
   */
  async export(who: Editor): Promise<{ stream: Readable; name: string }> {
    const version = this.ctx.content.activeVersion;
    if (version <= 0)
      throw new EditorFailure(409, 'nothing_published', {
        message: 'Nothing is published on this server yet. Publish first, then make the files.',
      });
    const library = await this.library();
    const game = await this.game(library);
    const at = new Date(this.now());
    const header: GameFileHeader = {
      kind: 'game',
      format: GAME_FILE_FORMAT,
      exportedAt: at.toISOString(),
      from: { role: this.ctx.serverRole, contentVersion: version },
    };
    const rows = game.content.reduce((n, c) => n + c.rows.length, 0);
    await this.ctx.audit.write({
      actor: `account:${who.id}`,
      action: 'game.exported',
      target: `content-version:${version}`,
      data: { types: game.content.length, rows, assets: game.assets.length },
    });
    const ctx = this.ctx;
    async function* lines(): AsyncGenerator<string> {
      const hash = createHash('sha256');
      let count = 0;
      const line = (value: Line) => {
        const text = `${JSON.stringify(value)}\n`;
        hash.update(text);
        count++;
        return text;
      };
      yield line(header);
      for (const c of game.content) {
        yield line({
          kind: 'type',
          type: c.type,
          module: c.module,
          schemaVersion: c.schemaVersion,
          rows: c.rows.length,
        });
        for (const row of c.rows) {
          yield line({ kind: 'row', type: c.type, row: plain(row) as Record<string, unknown> });
        }
      }
      for (const a of game.assets) {
        const stored = await ctx.assets.get(a.hash);
        if (!stored) continue;
        yield line({
          kind: 'asset',
          hash: a.hash,
          mime: stored.mime,
          size: stored.data.length,
          data: Buffer.from(stored.data).toString('base64'),
        });
      }
      for (const asset of library) yield line({ kind: 'library', asset });
      for (const [locale, strings] of Object.entries(game.strings)) {
        yield line({ kind: 'strings', locale, strings });
      }
      for (const [module, values] of Object.entries(game.settings)) {
        yield line({ kind: 'settings', module, values });
      }
      yield `${JSON.stringify({ kind: 'end', lines: count, sha256: hash.digest('hex') })}\n`;
    }
    return {
      stream: Readable.from(lines()).pipe(createGzip()),
      name: fileName(header.from.role, at),
    };
  }

  /**
   * Reads a game file: refused when it is not one, is damaged or cut short, or too big. It
   * is unpacked off the main thread and read in steps, so the server plays on meanwhile.
   */
  async read(bytes: Buffer): Promise<GameFile> {
    let raw: Buffer;
    try {
      raw = await gunzipAsync(bytes, { maxOutputLength: this.maxBytes() });
    } catch (err) {
      if (err instanceof RangeError) {
        throw new GameFileError(
          'game_too_large',
          'The game file is larger than this server takes (the transferMaxMb setting).',
        );
      }
      throw new GameFileError('not_a_game_file', 'This is not a game file (it is not gzip).');
    }
    // Line by line from the bytes: a large game would not fit in one string.
    const spans: [number, number][] = [];
    for (let at = 0, step = STEP_BYTES; at < raw.length;) {
      const nl = raw.indexOf(10, at);
      const stop = nl < 0 ? raw.length : nl;
      if (stop > at) spans.push([at, stop]);
      at = stop + 1;
      if (at > step) {
        step = at + STEP_BYTES;
        await pause();
      }
    }
    const parse = (span: [number, number] | undefined): Record<string, unknown> => {
      try {
        const v: unknown = span && JSON.parse(raw.toString('utf8', span[0], span[1]));
        if (isObject(v)) return v;
      } catch {
        // Below.
      }
      throw new GameFileError('damaged', 'The game file is damaged: a line cannot be read.');
    };
    const header = parse(spans[0]);
    if (header.kind !== 'game') {
      throw new GameFileError('not_a_game_file', 'This is not a game file.');
    }
    if (typeof header.format !== 'number' || header.format > GAME_FILE_FORMAT) {
      throw new GameFileError(
        'unknown_format',
        'The game file was made by a newer engine. Update this server first.',
      );
    }
    const last = spans.at(-1)!;
    const end = parse(last);
    const hash = createHash('sha256');
    for (let at = 0; at < last[0]; at += STEP_BYTES) {
      hash.update(raw.subarray(at, Math.min(at + STEP_BYTES, last[0])));
      await pause();
    }
    const sum = hash.digest('hex');
    if (end.kind !== 'end' || end.lines !== spans.length - 1 || end.sha256 !== sum) {
      throw new GameFileError('damaged', 'The game file is damaged or cut short.');
    }
    const game: GameData = { content: [], strings: {}, settings: {}, assets: [] };
    const types = new Map<string, GameData['content'][number]>();
    const library: LibraryEntry[] = [];
    let read = 0;
    for (const span of spans.slice(1, -1)) {
      read += span[1] - span[0];
      if (read > STEP_BYTES) {
        read = 0;
        await pause();
      }
      const line = parse(span);
      switch (line.kind) {
        case 'type': {
          const entry = {
            type: String(line.type),
            module: String(line.module),
            schemaVersion: Number(line.schemaVersion),
            rows: [] as Record<string, unknown>[],
          };
          // A type twice is refused by the import's check, which names it.
          types.set(entry.type, entry);
          game.content.push(entry);
          break;
        }
        case 'row': {
          const entry = types.get(String(line.type));
          if (!entry || !isObject(line.row)) {
            throw new GameFileError('damaged', 'The game file is damaged: a row has no type.');
          }
          entry.rows.push(line.row);
          break;
        }
        case 'asset':
          game.assets.push({
            hash: String(line.hash),
            mime: String(line.mime),
            size: Number(line.size),
            data: new Uint8Array(Buffer.from(String(line.data), 'base64')),
          });
          break;
        case 'library':
          if (isObject(line.asset)) library.push(line.asset as unknown as LibraryEntry);
          break;
        case 'strings':
          if (isObject(line.strings)) {
            game.strings[String(line.locale)] = line.strings as Record<string, string>;
          }
          break;
        case 'settings':
          if (isObject(line.values)) game.settings[String(line.module)] = line.values;
          break;
        default:
          throw new GameFileError('damaged', 'The game file has a line this server does not know.');
      }
    }
    const from = isObject(header.from) ? header.from : {};
    return {
      header: {
        kind: 'game',
        format: header.format,
        exportedAt: String(header.exportedAt ?? ''),
        from: {
          role: from.role === 'live' ? 'live' : 'test',
          contentVersion: Number(from.contentVersion ?? 0),
        },
      },
      game,
      library,
      bytes: bytes.length,
      rawBytes: raw.length,
    };
  }

  // ---------------------------------------------------------------- uploads in parts

  private sweep(): void {
    const now = this.now();
    for (const [id, u] of this.uploads) if (now - u.touched > UPLOAD_MS) this.uploads.delete(id);
  }

  /** Starts an upload; one per person at a time, so a new one replaces the last. */
  begin(who: Editor): string {
    this.sweep();
    for (const [id, u] of this.uploads) if (u.accountId === who.id) this.uploads.delete(id);
    const id = randomUUID();
    this.uploads.set(id, { id, accountId: who.id, parts: [], size: 0, touched: this.now() });
    return id;
  }

  private upload(who: Editor, id: string): Upload {
    this.sweep();
    const u = this.uploads.get(id);
    if (!u || u.accountId !== who.id) throw new EditorFailure(404, 'not_found');
    u.touched = this.now();
    return u;
  }

  /** The next part of an upload, in order. */
  part(who: Editor, id: string, index: number, data: unknown): { size: number } {
    const u = this.upload(who, id);
    if (!Buffer.isBuffer(data) || data.length === 0) throw new EditorFailure(400, 'bad_request');
    if (index !== u.parts.length)
      throw new EditorFailure(409, 'part_out_of_order', { next: u.parts.length });
    if (u.size + data.length > this.maxBytes()) {
      this.uploads.delete(id);
      throw new GameFileError(
        'game_too_large',
        'The game file is larger than this server takes (the transferMaxMb setting).',
      );
    }
    u.parts.push(data);
    u.size += data.length;
    u.file = undefined;
    return { size: u.size };
  }

  discard(who: Editor, id: string): boolean {
    const u = this.uploads.get(id);
    if (!u || u.accountId !== who.id) return false;
    return this.uploads.delete(id);
  }

  private async file(who: Editor, id: string): Promise<GameFile> {
    const u = this.upload(who, id);
    if (u.parts.length === 0) throw new EditorFailure(400, 'bad_request');
    if (u.file) return u.file;
    const size = u.size;
    const file = await this.read(Buffer.concat(u.parts));
    // A part that came meanwhile makes it another file.
    if (u.size === size) u.file = file;
    return file;
  }

  // ---------------------------------------------------------------- check and import

  /** What importing an uploaded game file would do here. Changes nothing. */
  async check(who: Editor, id: string): Promise<TransferReport> {
    const file = await this.file(who, id);
    return this.report(file, await this.ctx.transfer.check(file.game));
  }

  /**
   * Imports an uploaded game file: everything or nothing, in one transaction with the
   * library rows. The upload goes once it is in.
   */
  async import(who: Editor, id: string, note: string): Promise<TransferReport> {
    const file = await this.file(who, id);
    const library = await this.libraryPlan(file);
    const result = await this.ctx.transfer.apply(file.game, {
      by: `account:${who.id}`,
      note: note || `game imported from a ${file.header.from.role} server`,
      within: async (tx) => {
        await tx.query('DELETE FROM editor_assets WHERE game_id = $1 AND NOT (hash = ANY($2))', [
          this.ctx.gameId,
          library.rows.map((r) => r.hash),
        ]);
        for (const r of library.rows) {
          await tx.query(
            `INSERT INTO editor_assets
               (game_id, hash, name, kind, mime, size, width, height, tags, uploaded_by, uploaded_by_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (game_id, hash) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind,
               mime = EXCLUDED.mime, size = EXCLUDED.size, width = EXCLUDED.width,
               height = EXCLUDED.height, tags = EXCLUDED.tags`,
            [
              this.ctx.gameId,
              r.hash,
              r.name,
              r.kind,
              r.mime,
              r.size,
              r.width,
              r.height,
              JSON.stringify(r.tags),
              who.name,
              who.id,
            ],
          );
        }
      },
    });
    if (result.applied) this.uploads.delete(id);
    return this.report(file, result, library);
  }

  /** The library rows the file brings, and how they differ from this server's. */
  private async libraryPlan(file: GameFile): Promise<{
    rows: LibraryEntry[];
    counts: TransferReport['library'];
    issues: TransferIssue[];
  }> {
    const here = new Map((await this.library()).map((r) => [r.hash, r]));
    const known = new Set([
      ...file.game.assets.map((a) => a.hash),
      ...(await this.ctx.assets.list()).map((a) => a.hash),
    ]);
    const rows: LibraryEntry[] = [];
    const issues: TransferIssue[] = [];
    const counts = { added: 0, changed: 0, removed: 0 };
    for (const r of file.library) {
      if (typeof r.hash !== 'string' || typeof r.name !== 'string' || !known.has(r.hash)) {
        issues.push({
          severity: 'warning',
          message: `the library names a file that is not in the game file: ${String(r.name)}`,
        });
        continue;
      }
      const entry: LibraryEntry = {
        hash: r.hash,
        name: r.name.slice(0, 200),
        kind: r.kind === 'audio' ? 'audio' : 'image',
        mime: String(r.mime),
        size: Number(r.size),
        width: r.width ?? null,
        height: r.height ?? null,
        tags: Array.isArray(r.tags) ? r.tags.map(String).slice(0, 20) : [],
      };
      const was = here.get(r.hash);
      if (!was) counts.added++;
      else if (JSON.stringify(was) !== JSON.stringify(entry)) counts.changed++;
      rows.push(entry);
    }
    const kept = new Set(rows.map((r) => r.hash));
    for (const hash of here.keys()) if (!kept.has(hash)) counts.removed++;
    return { rows, counts, issues };
  }

  private async report(
    file: GameFile,
    result: GameImportReport,
    library?: Awaited<ReturnType<GameFiles['libraryPlan']>>,
  ): Promise<TransferReport> {
    const lib = library ?? (await this.libraryPlan(file));
    const role = this.ctx.serverRole;
    const issues = [...result.issues, ...lib.issues];
    if (role === 'live' && !result.applied) {
      issues.push({
        severity: 'warning',
        message:
          'This is the live server: players on a field map move to the imported content when their map empties, or at once with world.refresh.',
      });
    }
    if (file.header.from.role === role) {
      issues.push({
        severity: 'warning',
        message: `The file comes from a ${role} server too.`,
      });
    }
    const leases = await this.ctx.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM editor_leases WHERE game_id = $1 AND expires_at > now()',
      [this.ctx.gameId],
    );
    if ((leases[0]?.n ?? 0) > 0 && !result.applied) {
      issues.push({
        severity: 'warning',
        message: `${leases[0]!.n} maps are open in the editor: saving them after the import will show a conflict.`,
      });
    }
    return {
      ...result,
      issues,
      from: { ...file.header.from, exportedAt: file.header.exportedAt },
      to: { role, contentVersion: this.ctx.content.activeVersion },
      library: lib.counts,
      file: {
        bytes: file.bytes,
        rows: file.game.content.reduce((n, c) => n + c.rows.length, 0),
        assets: file.game.assets.length,
      },
    };
  }
}
