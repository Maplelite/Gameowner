import type { z } from 'zod';
import type { EventDef } from './events.js';
import type { HttpSession, RateLimit } from './protocol.js';

// ---------------------------------------------------------------- persistence (2.5, 2.9.1)

export interface Migration {
  /** Unique within the module and applied in array order, for example `0001_init`. */
  id: string;
  sql: string;
}

export interface Queryable {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<R[]>;
}

export interface Transaction extends Queryable {
  /**
   * Locks rows with SELECT ... FOR UPDATE in a fixed order (sorted keys), so two
   * operations cannot deadlock or both succeed on the same row (design 2.20.3).
   */
  lockRows<R extends Record<string, unknown> = Record<string, unknown>>(
    table: string,
    keyColumn: string,
    keys: readonly (string | number)[],
  ): Promise<R[]>;
}

export interface WriteBehind {
  /** Queues a save. Repeated marks for one key collapse into one flush. */
  markDirty(key: string, flush: () => Promise<void>): void;
  /** Saves now, for high-value events such as level-up, rare drop, trade or craft. */
  flushNow(key?: string): Promise<void>;
}

export interface Persistence extends Queryable {
  registerMigrations(migrations: Migration[]): void;
  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  readonly writeBehind: WriteBehind;
}

// ---------------------------------------------------------------- platform services

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export interface Metrics {
  counter(name: string): { inc(n?: number): void };
  gauge(name: string): { set(v: number): void };
  histogram(name: string): { observe(v: number): void };
}

export interface Permissions {
  /** Permissions are granted to roles in config. '*' grants everything. */
  can(roles: readonly string[], permission: string): boolean;
}

export interface AuditLog {
  write(entry: {
    actor: string;
    action: string;
    target?: string;
    data?: Record<string, unknown>;
  }): Promise<void>;
  /**
   * Deletion (design 2.26.7): each mention of one of `words` (an email, a character name)
   * becomes `[deleted]`, and the entry keeps what was done and when. A mention is a whole
   * value, without case: an entry's actor or target, or a string anywhere in its data.
   * Keys, numbers, true, false, null and longer text that holds a word stay as they are.
   * With `about`, only entries whose actor or target is one of those refs change, and the
   * kernel's GM command entries (their parameters may name them): a name can be someone
   * else's later. Without it, every entry of the game changes, and so does the author of
   * content versions and content edits (an email). Returns how many entries changed.
   */
  anonymize(words: string[], about?: string[]): Promise<number>;
}

export interface Mailer {
  /**
   * How mail goes out right now (B3.1f): `log` writes it to the server log and sends
   * nothing, `smtp` sends it. Read at the moment it matters, as a change applies at once.
   */
  readonly mode: 'log' | 'smtp';
  send(mail: { to: string; subject: string; text: string }): Promise<void>;
}

export interface Jobs {
  /** Runs fn every intervalMs (for timed purges). Errors are logged, never thrown. */
  every(name: string, intervalMs: number, fn: () => Promise<void> | void): () => void;
}

/** A problem with a settings value, by the dotted path of its field. */
export interface SettingsIssue {
  path: string;
  message: string;
}

/**
 * A line the settings screen shows under a field (B3.1c): `text`, and a `value` the screen
 * offers to copy, such as the address to enter in another service's console.
 */
export interface SettingsNote {
  text: string;
  value?: string;
}

/** What the settings screen needs to know beyond the schema (B4.2c). */
export interface SettingsInfo<T> {
  /**
   * Dotted paths of fields the module reads only when it starts, such as a job's interval
   * (`'jobs.interval'`, or a whole object): a change applies after the next restart, and
   * the settings screen says so.
   */
  restart?: string[];
  /**
   * Secrets that are cleared when one of their fields changes, by the secret's dotted path:
   * `{ 'mail.password': ['mail.host', 'mail.user'] }`. Whoever points the settings somewhere
   * new must enter the secret again, so it cannot be sent to a server of theirs.
   */
  boundSecrets?: Record<string, string[]>;
  /**
   * Checks the schema cannot make; a save with problems is refused. Formula fields
   * (`formula(context)`) are checked by the kernel already.
   */
  check?(value: T): SettingsIssue[] | Promise<SettingsIssue[]>;
  /**
   * Notes the screen shows under fields, by dotted path, worked out from the value in
   * effect (B3.1c): for example each sign-in provider's redirect address.
   */
  notes?(value: T): Record<string, SettingsNote>;
  /**
   * The Test button of the server app's Keys page (H2c) for a secret of this module: tries
   * `secret` against the service it belongs to (for example a token against its repository)
   * and answers a sentence for the owner. `value` is the group's settings in effect. Return
   * undefined for a secret the module has no test for. Must send the secret only to the
   * address its `boundSecrets` fields name, must have a timeout, and must never put the
   * secret in the sentence.
   */
  testSecret?(
    path: string,
    value: T,
    secret: string,
  ): Promise<{ ok: boolean; message: string } | undefined>;
}

export interface Settings {
  /**
   * The module's settings for the current game, parsed with defaults. Stored as rows in
   * core_module_settings, edited in the editor's settings screen. Secret fields
   * (`secret()`) are never in it: read them with `ctx.secrets.get`.
   */
  get<S extends z.ZodTypeAny>(schema: S): Promise<z.output<S>>;
  /** Replaces the stored settings as they are (tests and tools). Secret fields are left out. */
  set(value: Record<string, unknown>): Promise<void>;
  /**
   * Lists the module's settings in the editor's settings screen, as a form generated from
   * the schema (B4.2c). Call it once, in register. Every field needs a default, since a
   * new game has nothing saved.
   */
  register<S extends z.ZodTypeAny>(schema: S, info?: SettingsInfo<z.output<S>>): void;
  /**
   * Runs fn when the module's settings or secrets change: at once when a change is saved,
   * and once a minute for changes made elsewhere. For modules that keep settings in memory.
   */
  watch(fn: () => void | Promise<void>): () => void;
}

/** The module's own secrets (B4.2c), decrypted on the server only. */
export interface Secrets {
  /**
   * A secret field of the module's settings, by its dotted path. Undefined when it is not
   * set, or was stored with a key the server no longer has. Never send it to a client, a
   * log or the audit log.
   */
  get(path: string): Promise<string | undefined>;
}

/** Whether a secret is set; its value is never given out. */
export interface SecretState {
  path: string;
  set: boolean;
  updatedAt: Date | null;
  /** False when it was stored with a key the server no longer has: enter it again. */
  readable: boolean;
}

/** One form of the settings screen: a module's settings, or the server's own config. */
export interface ConfigGroup {
  /** The module's id, or `server` for the server's editable config. */
  id: string;
  schema: z.ZodTypeAny;
  /** What is in effect, defaults filled in. Secret fields are left out. */
  value: Record<string, unknown>;
  /**
   * What each field is when nothing is saved for it: the module's defaults, or for the
   * server the values from its environment.
   */
  defaults: Record<string, unknown>;
  /** What was saved in the screen: only the fields that differ from the defaults. */
  saved: Record<string, unknown>;
  /** Raised by every save; a save names the revision it started from. */
  revision: number;
  updatedAt: Date | null;
  /** Fields whose change applies after a restart. */
  restart: string[];
  /**
   * Fields saved with a value the running server does not use yet (server only): a restart
   * field until the next start, a live one until the server reloads it (within a minute,
   * when another process saved it).
   */
  pending: string[];
  /** Secrets cleared when one of their fields changes (`SettingsInfo.boundSecrets`). */
  boundSecrets: Record<string, string[]>;
  /** Notes under fields, by dotted path (`SettingsInfo.notes`). */
  notes: Record<string, SettingsNote>;
  secrets: SecretState[];
  /** Why the stored settings do not fit the schema; saving replaces them. */
  issues: SettingsIssue[];
}

export type ConfigSaveResult =
  | {
      ok: true;
      group: ConfigGroup;
      changed: string[];
      /** Secrets cleared because a field they are bound to changed: enter them again. */
      clearedSecrets: string[];
    }
  | { ok: false; error: 'not_found' }
  | { ok: false; error: 'invalid'; issues: SettingsIssue[] }
  | { ok: false; error: 'conflict'; group: ConfigGroup };

export type SecretResult =
  | { ok: true; secret: SecretState; action: 'set' | 'replaced' | 'cleared' | 'unchanged' }
  | { ok: false; error: 'not_found' | 'secrets_unavailable' | 'invalid' };

/**
 * All configuration, for the editor's settings screen (B4.2c): every module's settings, the
 * server's editable config, and the secrets. Only modules whose manifest says `configAdmin`
 * may use it. Each change is checked against its schema, written to the audit log as `by`
 * (the account that made it) with the module it came through, and applied at once (or
 * marked for a restart).
 */
export interface ConfigAdmin {
  /** Whether the server has its encryption key (SECRETS_KEY), so secrets can be stored. */
  readonly secretsAvailable: boolean;
  /** The server's group first, then every loaded module that registered settings. */
  groups(): Promise<ConfigGroup[]>;
  group(id: string): Promise<ConfigGroup | undefined>;
  /**
   * Saves a group. Fields left out keep their value; a field equal to its default is not
   * stored, so it follows the default. Refused when the group changed since `revision`.
   */
  save(
    id: string,
    values: Record<string, unknown>,
    options: { by: string; revision: number },
  ): Promise<ConfigSaveResult>;
  /** Enters or replaces a secret (a `secret()` field of the group, by dotted path). */
  setSecret(id: string, path: string, value: string, by: string): Promise<SecretResult>;
  clearSecret(id: string, path: string, by: string): Promise<SecretResult>;
}

// ---------------------------------------------------------------- localization (2.26.6)

export interface StringTable {
  /** The locale text falls back to (config `defaultLocale`). */
  readonly defaultLocale: string;
  /** Registers keys with default text. Keys must start with `<module>.`. */
  register(strings: Record<string, string>): void;
  /** Formats `{name}` placeholders. Falls back to the default locale, then the key. */
  t(key: string, params?: Record<string, string | number>, locale?: string): string;
  has(key: string): boolean;
  setTranslation(key: string, locale: string, text: string): Promise<void>;
  /** Removes a translation row; the key falls back again. */
  removeTranslation(key: string, locale: string): Promise<void>;
  /** Registered keys missing a translation row in the locale. */
  missing(locale: string): string[];
  /** Every registered key with the default text it was registered with. */
  defaults(): Record<string, string>;
  /** The translation rows of one locale, for registered keys and content keys alike. */
  translations(locale: string): Record<string, string>;
  /** Locales that have at least one translation row. */
  locales(): string[];
  /**
   * The languages players may pick in their settings, the default first. Only the default
   * until the editor sets more: the game is in the default language for everyone.
   */
  playerLocales(): string[];
  /** Sets the extra languages players may pick (the editor's setting); unknown ones are ignored. */
  setPlayerLocales(locales: readonly string[]): void;
}

// ---------------------------------------------------------------- reset clock (2.19.4)

export interface ResetClockConfig {
  timezone: string;
  /** Local time of the daily reset, `HH:MM`. */
  dailyTime: string;
  /** Day of the weekly reset, 0 = Sunday. */
  weeklyDay: number;
}

export interface ResetClock {
  readonly config: ResetClockConfig;
  nextDaily(after?: Date): Date;
  nextWeekly(after?: Date): Date;
  lastDaily(at?: Date): Date;
  lastWeekly(at?: Date): Date;
}

export interface ResetEvent {
  /** The reset boundary that fired, not the time it was noticed. */
  boundary: Date;
}

// ---------------------------------------------------------------- sessions (2.26.1)

export type ClaimResult = { ok: true } | { ok: false; reason: 'already_online'; processId: string };

export interface SessionRegistry {
  /** One live session per character across all processes, backed by a unique constraint. */
  claim(characterId: number): Promise<ClaimResult>;
  release(characterId: number): Promise<void>;
  isLive(characterId: number): Promise<boolean>;
  readonly processId: string;
}

// ---------------------------------------------------------------- http

export interface HttpRequest {
  params: Record<string, string>;
  query: Record<string, string | string[] | undefined>;
  /** Parsed JSON, or a Buffer for `application/octet-stream` and `application/gzip`. */
  body: unknown;
  headers: Record<string, string | string[] | undefined>;
  ip: string;
  /** The signed-in account, or null for an anonymous request. */
  session: HttpSession | null;
}

export interface HttpReply {
  status: number;
  /** JSON, text, a Buffer, or a readable stream (a large download, sent as it is made). */
  body?: unknown;
  /** A list sends the header once per value (several `set-cookie` headers). */
  headers?: Record<string, string | string[]>;
}

export interface HttpRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Mounted under /api/<module>. Segments starting with ':' are parameters. */
  path: string;
  /**
   * 'public' (the default) serves anyone; 'signed-in' needs a session. A route with a
   * `permission` needs a session whose roles grant it. Refusals are 401 without a
   * session and 403 without the permission.
   */
  access?: 'public' | 'signed-in';
  permission?: string;
  /** Largest request body in bytes (default 1 MB), for uploads. */
  bodyLimit?: number;
  /**
   * Requests allowed (B3.1b): per address on a public route, whatever cookies come with
   * it; per account on a route that needs a session, where tries without a valid one
   * count per address. Over it the answer is 429 `rate_limited` with a `retry-after`,
   * before the handler runs. The server config `routeRateLimits` can replace it.
   */
  rateLimit?: RateLimit;
  /**
   * Needs a session that passed two-step sign-in (an authenticator code at login),
   * whatever the auth module's own settings say: 403 `mfa_required` otherwise (B4.2c).
   */
  mfa?: boolean;
  handler(req: HttpRequest): Promise<HttpReply> | HttpReply;
}

/** A stored file: what the asset store keeps and serves. */
export interface StoredAsset {
  /** sha256 of the bytes, lowercase hex. */
  hash: string;
  mime: string;
  size: number;
  /** Where clients fetch it: `/assets/<hash>.<ext>`, cached for good. */
  url: string;
}

/**
 * The asset store (design 2.26.4): files by content hash, for images, sounds and atlases
 * that content names. The same bytes are stored once. Modules decide what they accept:
 * the store keeps what it is given.
 */
export interface AssetStore {
  /**
   * Stores a file. A `label` (name and tags) lists it in the editor's asset library; a file
   * that has a label already keeps it.
   */
  put(data: Uint8Array, mime: string, label?: AssetLabel): Promise<StoredAsset>;
  get(hash: string): Promise<(StoredAsset & { data: Uint8Array }) | undefined>;
  has(hash: string): Promise<boolean>;
  url(hash: string, mime: string): string;
  /** Every file of the game, without its bytes, by hash (B4.8b: a game file holds them all). */
  list(): Promise<{ hash: string; mime: string; size: number }[]>;
  /** The files that have a label, newest first, with the first 24 bytes (an image's size is there). */
  labelled(): Promise<(StoredAsset & AssetLabel & { head: Uint8Array; at: Date })[]>;
}

/** How the editor's library shows a file a module put in the store. */
export interface AssetLabel {
  name: string;
  tags: string[];
}

// ---------------------------------------------------------------- servers and game files (B4.8b)

/**
 * What a server is for (config `serverRole`, environment only): `test` to build and try
 * the game, `live` for players. The same code and modules run in both; the editor and the
 * game client say which one they are on, and a game moves from one to the other as a file.
 */
export type ServerRole = 'test' | 'live';

/**
 * A whole game as it moves between servers (B4.8b): its published content, files,
 * translations and the module settings that belong to the game. Never player data
 * (accounts, characters, sessions, logs), never secrets, never the server's own config.
 */
export interface GameData {
  /**
   * Every content type's rows of the live (active) version, at the schema version they
   * are in. Bytes may come as base64 text (the content schemas read it).
   */
  content: {
    type: string;
    module: string;
    schemaVersion: number;
    rows: Record<string, unknown>[];
  }[];
  /** Translation rows, by locale and key. */
  strings: Record<string, Record<string, string>>;
  /**
   * Each module's saved settings that belong to the game: what differs from the defaults,
   * without secrets, server-local fields (`serverLocal`) and fields bound to a secret.
   */
  settings: Record<string, Record<string, unknown>>;
  /**
   * The game's files: those its content names, and those `read` was asked for (the
   * editor's asset library). Read without their bytes (fetch them with `ctx.assets.get`).
   */
  assets: { hash: string; mime: string; size: number; data?: Uint8Array }[];
}

/** A problem a game file has here, with what it is about. */
export interface TransferIssue {
  severity: 'error' | 'warning';
  message: string;
  contentType?: string;
  key?: string;
  /** The module whose settings or content it is about. */
  module?: string;
}

/** What importing a game file does, or did, to this server. */
export interface GameImportReport {
  /** No errors: it can be imported (or was). */
  ok: boolean;
  applied: boolean;
  /** The content version the import made and activated. */
  versionId?: number;
  issues: TransferIssue[];
  /** Per content type in the file: rows added, changed, removed and the same, against the drafts here. */
  content: { type: string; added: number; changed: number; removed: number; same: number }[];
  /** Content types this server has that the file does not: they stay as they are. */
  kept: string[];
  /** Draft rows not published yet that the import replaces. */
  unpublished: number;
  assets: { added: number; present: number };
  strings: { added: number; changed: number; removed: number };
  /** Per module: the settings fields it changes, and those that stay as on this server. */
  settings: { module: string; changed: string[]; kept: string[] }[];
}

/**
 * Moving a whole game between servers (B4.8b), for a module whose manifest says
 * `configAdmin` (the editor); for any other each call is refused.
 */
export interface GameTransfer {
  /**
   * The game as players have it now: the active content version and the rest. Its files
   * are those the content names and those of `files` (by hash) this server has; files no
   * longer named stay on the server, out of the game.
   */
  read(options?: { files?: Iterable<string> }): Promise<GameData>;
  /** What importing `game` would change here, and its problems. Changes nothing. */
  check(game: GameData): Promise<GameImportReport>;
  /**
   * Checks `game` again and imports all of it in one transaction under the publish lock,
   * or nothing: the files, the drafts of the file's content types replaced by its rows
   * and published as a new active version, the translations, and the settings. The new
   * version is put into effect as a publish's is. `within` writes the caller's own rows in
   * the same transaction. Each import is in the audit log as `by`.
   */
  apply(
    game: GameData,
    options: { by: string; note?: string; within?: (tx: Transaction) => Promise<void> },
  ): Promise<GameImportReport>;
}

export interface Http {
  route(route: HttpRoute): void;
}

export type { EventDef };
