import { createHash } from 'node:crypto';
import type { GameData } from '@mmorpg/sdk';
import { plain, type LibraryEntry } from './transfer.js';

/** The layout of a game saved as files; a folder in a newer one is refused. */
export const GAME_FILES_FORMAT = 1;

/** One file of a saved game. `path` is inside the game's folder, with forward slashes. */
export interface TreeFile {
  path: string;
  data: Buffer;
}

/** What game.json says about the folder. */
export interface TreeInfo {
  format: number;
  engine: string;
  world: string;
  madeAt: string;
  serverRole: string;
  contentVersion: number;
  counts: { types: number; rows: number; assets: number; locales: number; modules: number };
}

/** What `<type>/_type.json` says about a content type. */
export interface TypeInfo {
  type: string;
  module: string;
  schemaVersion: number;
  /** The row field that names a row; each row's file is called after it. */
  key: string | null;
}

/** A file of the asset manifest. */
export interface ManifestAsset {
  hash: string;
  file: string;
  mime: string;
  size: number;
  name?: string;
  kind?: string;
  width?: number | null;
  height?: number | null;
  tags?: string[];
}

/** A type's key column, for naming and sorting its rows. */
export type KeyOf = (type: string) => string | undefined;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
};

/** A name safe as a folder name and as a part of a web address. */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** The file in a content type's folder that says what the type is; the others are rows. */
export const TYPE_FILE = '_type.json';

/** Folders and files at the top of a game folder that are not content types. */
const RESERVED = new Set(['strings', 'settings', 'assets', 'game.json']);

/**
 * The file name of a row, from its key: lowercase letters, digits, dashes, and dots and
 * underscores after the first letter stay; everything else (capitals too, which a disk that
 * ignores case would mix up) is written as %XX. So no row can be called `_type`. A very long
 * key is cut and given a short hash. A Windows device name (con, nul...) has its first letter
 * escaped. The key itself is inside the file.
 */
export function rowFileName(key: unknown): string {
  const text = String(key);
  let out = '';
  for (const [i, ch] of [...text].entries()) {
    if (/[a-z0-9-]/.test(ch) || (i > 0 && /[._]/.test(ch))) out += ch;
    else {
      for (const byte of Buffer.from(ch, 'utf8')) {
        out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
      }
    }
  }
  if (out.length > 120) {
    out = `${out.slice(0, 80)}~${createHash('sha1').update(text).digest('hex').slice(0, 12)}`;
  }
  // Windows cannot hold a file called con, nul, aux, prn, com1... (whatever the extension):
  // the first letter is escaped so git for Windows can check the branch out.
  const stem = out.split('.')[0]!;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(stem)) {
    out = `%${out.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}${out.slice(1)}`;
  }
  return `${out || '%00'}.json`;
}

/** Keys sorted, deep: the same value always gives the same text. */
export function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, stable(x)]),
    );
  }
  return v;
}

/** Two-space JSON with a final newline, so a diff shows exactly what changed. */
export const jsonFile = (v: unknown): Buffer =>
  Buffer.from(`${JSON.stringify(stable(v), null, 2)}\n`, 'utf8');

function compareKeys(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The rows of a type in key order (rows with the same key stay in their order). */
export function sortRows(rows: Record<string, unknown>[], key: string | undefined) {
  if (!key) return rows;
  return [...rows].sort((a, b) => compareKeys(a[key], b[key]));
}

export interface TreeInput {
  game: GameData;
  library: LibraryEntry[];
  /** The bytes of each file of `game.assets`, by hash. */
  bytes: (hash: string) => Promise<Uint8Array | undefined>;
  keyOf: KeyOf;
  world: string;
  engine: string;
  serverRole: string;
  contentVersion: number;
  now: Date;
}

/**
 * The game as readable files (H4b), laid out for git: one file per row, in a folder per
 * content type (`items.item/12.json`), so two people's changes to different rows never meet
 * in one file. Each type's folder also has `_type.json` (the type, its module, its schema
 * version and the key field), which is how a type with no rows is kept. The translations are
 * `strings/<locale>.json`, each module's settings that belong to the game
 * `settings/<module>.json`, and the asset files `assets/files/<hash>.<ext>` with
 * `assets/manifest.json`. Built from what a game transfer holds (B4.8b), so it never holds
 * accounts, characters, secrets or the server's own settings. `game.json` comes with the
 * time it was made; a saver leaves it out when it compares.
 */
export async function buildTree(input: TreeInput): Promise<{ files: TreeFile[]; info: TreeInfo }> {
  const { game } = input;
  const files: TreeFile[] = [];
  const names = new Set<string>();
  const add = (path: string, data: Buffer | unknown) => {
    if (names.has(path)) throw new Error(`Two files would be called ${path}.`);
    names.add(path);
    files.push({ path, data: Buffer.isBuffer(data) ? data : jsonFile(data) });
  };

  for (const c of game.content) {
    if (!SAFE_NAME.test(c.type) || RESERVED.has(c.type)) {
      throw new Error(`The content type ${c.type} has an odd name.`);
    }
    const key = input.keyOf(c.type);
    const info: TypeInfo = {
      type: c.type,
      module: c.module,
      schemaVersion: c.schemaVersion,
      key: key ?? null,
    };
    add(`${c.type}/${TYPE_FILE}`, info);
    for (const row of sortRows(c.rows, key)) {
      if (!key || row[key] === undefined) {
        throw new Error(`A row of ${c.type} has no ${key ?? 'key'}.`);
      }
      add(`${c.type}/${rowFileName(row[key])}`, plain(row));
    }
  }
  const locales = Object.keys(game.strings).sort();
  for (const locale of locales) {
    if (!SAFE_NAME.test(locale)) throw new Error(`The language ${locale} has an odd name.`);
    add(`strings/${locale}.json`, game.strings[locale]);
  }
  const modules = Object.keys(game.settings).sort();
  for (const m of modules) {
    if (!SAFE_NAME.test(m)) throw new Error(`The module ${m} has an odd name.`);
    add(`settings/${m}.json`, game.settings[m]);
  }
  const named = new Map(input.library.map((l) => [l.hash, l]));
  const manifest: ManifestAsset[] = [];
  for (const a of [...game.assets].sort((x, y) => (x.hash < y.hash ? -1 : 1))) {
    const data = await input.bytes(a.hash);
    if (!data) continue;
    const ext = MIME_EXTENSIONS[a.mime] ?? 'bin';
    const file = `assets/files/${a.hash}.${ext}`;
    add(file, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    const lib = named.get(a.hash);
    manifest.push({
      hash: a.hash,
      file,
      mime: a.mime,
      size: data.length,
      ...(lib && {
        name: lib.name,
        kind: lib.kind,
        width: lib.width,
        height: lib.height,
        tags: lib.tags,
      }),
    });
  }
  add('assets/manifest.json', { format: GAME_FILES_FORMAT, assets: manifest });
  const info: TreeInfo = {
    format: GAME_FILES_FORMAT,
    engine: input.engine,
    world: input.world,
    madeAt: input.now.toISOString(),
    serverRole: input.serverRole,
    contentVersion: input.contentVersion,
    counts: {
      types: game.content.length,
      rows: game.content.reduce((n, c) => n + c.rows.length, 0),
      assets: manifest.length,
      locales: locales.length,
      modules: modules.length,
    },
  };
  add('game.json', info);
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, info };
}

// ---------------------------------------------------------------- reading a folder back

/** A problem found in a game folder. */
export interface FolderIssue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

/** A game folder read back: the data a transfer takes, and what was wrong with the files. */
export interface FolderGame {
  info: TreeInfo | undefined;
  game: GameData;
  library: LibraryEntry[];
  issues: FolderIssue[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads the files of a saved game (the same paths `buildTree` makes) back into game data,
 * checking what the files themselves can show: the format, that each file is JSON of the
 * right shape, that each row sits in the file its key names, and that each asset file
 * matches its hash. The engine's schemas are checked after that, by the transfer check.
 */
export function readTree(files: Map<string, Buffer>): FolderGame {
  const issues: FolderIssue[] = [];
  const bad = (path: string, message: string) => issues.push({ severity: 'error', path, message });
  const parse = (path: string): unknown => {
    const data = files.get(path);
    if (!data) return undefined;
    try {
      return JSON.parse(data.toString('utf8'));
    } catch {
      bad(path, 'This file is not valid JSON.');
      return undefined;
    }
  };
  const game: GameData = { content: [], strings: {}, settings: {}, assets: [] };
  const library: LibraryEntry[] = [];

  let info: TreeInfo | undefined;
  const head = parse('game.json');
  if (!isObject(head)) {
    if (!files.has('game.json')) {
      bad('game.json', 'game.json is missing: this is not a game folder.');
    }
  } else {
    info = head as unknown as TreeInfo;
    if (typeof head.format !== 'number' || head.format < 1) {
      bad('game.json', 'game.json has no format number.');
    } else if (head.format > GAME_FILES_FORMAT) {
      bad('game.json', 'This folder was made by a newer engine. Update this one first.');
    }
  }

  // Content types: a top-level folder that is not one of the other parts of the game.
  const folders = new Map<string, string[]>();
  for (const path of [...files.keys()].sort()) {
    const [top, ...rest] = path.split('/');
    if (rest.length === 0 || RESERVED.has(top!)) continue;
    folders.set(top!, [...(folders.get(top!) ?? []), rest.join('/')]);
  }
  for (const [folder, inside] of folders) {
    const typeInfo = parse(`${folder}/${TYPE_FILE}`);
    if (typeInfo === undefined) {
      if (!files.has(`${folder}/${TYPE_FILE}`)) {
        bad(`${folder}/${TYPE_FILE}`, `This folder has no ${TYPE_FILE}: what content type is it?`);
      }
      continue;
    }
    if (
      !isObject(typeInfo) ||
      typeof typeInfo.type !== 'string' ||
      typeof typeInfo.module !== 'string' ||
      typeof typeInfo.schemaVersion !== 'number'
    ) {
      bad(`${folder}/${TYPE_FILE}`, 'This file needs type, module, schemaVersion and key.');
      continue;
    }
    if (typeInfo.type !== folder) {
      bad(`${folder}/${TYPE_FILE}`, `This folder is for ${typeInfo.type}: rename it.`);
      continue;
    }
    const key = typeof typeInfo.key === 'string' ? typeInfo.key : undefined;
    const rows: Record<string, unknown>[] = [];
    for (const name of inside) {
      if (name === TYPE_FILE) continue;
      const path = `${folder}/${name}`;
      if (name.includes('/') || !name.endsWith('.json')) {
        issues.push({
          severity: 'warning',
          path,
          message: 'This file is not a row; it is ignored.',
        });
        continue;
      }
      const row = parse(path);
      if (row === undefined) continue;
      if (!isObject(row)) {
        bad(path, 'A row file holds one object.');
        continue;
      }
      if (!key || !(key in row)) {
        bad(path, `This row has no ${key ?? 'key'}.`);
        continue;
      }
      if (name !== rowFileName(row[key])) {
        bad(
          path,
          `This row's ${key} is ${String(row[key])}: the file should be called ${rowFileName(row[key])}.`,
        );
        continue;
      }
      rows.push(row);
    }
    game.content.push({
      type: typeInfo.type,
      module: typeInfo.module,
      schemaVersion: typeInfo.schemaVersion,
      rows: sortRows(rows, key),
    });
  }

  for (const path of [...files.keys()].sort()) {
    const dir = path.split('/')[0];
    if (dir === 'strings' && path.endsWith('.json')) {
      const v = parse(path);
      const locale = path.slice('strings/'.length, -'.json'.length);
      if (v === undefined) continue;
      if (!isObject(v) || !Object.values(v).every((x) => typeof x === 'string')) {
        bad(path, 'A strings file is an object of texts.');
        continue;
      }
      game.strings[locale] = v as Record<string, string>;
    } else if (dir === 'settings' && path.endsWith('.json')) {
      const v = parse(path);
      if (v === undefined) continue;
      if (!isObject(v)) {
        bad(path, 'A settings file is an object.');
        continue;
      }
      game.settings[path.slice('settings/'.length, -'.json'.length)] = v;
    }
  }

  const manifest = parse('assets/manifest.json');
  if (manifest === undefined) {
    if (!files.has('assets/manifest.json')) {
      bad('assets/manifest.json', 'The asset manifest is missing.');
    }
  } else if (!isObject(manifest) || !Array.isArray(manifest.assets)) {
    bad('assets/manifest.json', 'The manifest needs a list of assets.');
  } else {
    for (const a of manifest.assets as ManifestAsset[]) {
      if (!isObject(a) || typeof a.hash !== 'string' || typeof a.file !== 'string') {
        bad('assets/manifest.json', 'An asset entry needs a hash and a file.');
        continue;
      }
      const data = files.get(a.file);
      if (!data) {
        bad(a.file, `The manifest names this file for ${a.hash.slice(0, 12)}, and it is missing.`);
        continue;
      }
      if (createHash('sha256').update(data).digest('hex') !== a.hash) {
        bad(a.file, 'The file does not match its hash in the manifest.');
        continue;
      }
      game.assets.push({ hash: a.hash, mime: String(a.mime), size: data.length, data });
      if (typeof a.name === 'string') {
        library.push({
          hash: a.hash,
          name: a.name,
          kind: a.kind === 'audio' ? 'audio' : 'image',
          mime: String(a.mime),
          size: data.length,
          width: a.width ?? null,
          height: a.height ?? null,
          tags: Array.isArray(a.tags) ? a.tags.map(String) : [],
        });
      }
    }
    const listed = new Set((manifest.assets as ManifestAsset[]).map((a) => a.file));
    for (const path of files.keys()) {
      if (path.startsWith('assets/files/') && !listed.has(path)) {
        issues.push({ severity: 'warning', path, message: 'This file is not in the manifest.' });
      }
    }
  }
  return { info, game, library, issues };
}
