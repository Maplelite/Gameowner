import {
  ContentConflictError,
  coreEvents,
  isOwnTableName,
  type ContentAuditEntry,
  type ContentRegistry,
  type ContentRow,
  type ContentSnapshot,
  type ContentTypeDef,
  type ContentTypeInfo,
  type DraftRow,
  type PublishResult,
  type ValidationContext,
  type ValidationIssue,
} from '@mmorpg/sdk';
import { assertIdentifier, type CorePersistence } from '../db/persistence.js';
import type { CoreEventBus } from '../events.js';
import type { CoreLogger } from '../logger.js';
import type { Ownership } from '../owner.js';

export const KEEP_VERSIONS = 20;
const PUBLISH_LOCK = 0x6d6d70;
const DRAFTS = 0;

type AnyDef = ContentTypeDef;
type Row = Record<string, unknown>;

interface Registered {
  def: AnyDef;
  owner: string;
  columns: string[];
}

/**
 * Arrays and objects are stored in jsonb columns as JSON text. node-postgres would send an
 * array as a Postgres array literal, which jsonb rejects. Bytes go to bytea as they are
 * (map chunks).
 */
function toColumn(value: unknown): unknown {
  return value !== null &&
    typeof value === 'object' &&
    !(value instanceof Date) &&
    !(value instanceof Uint8Array)
    ? JSON.stringify(value)
    : value;
}

class Snapshot implements ContentSnapshot {
  constructor(
    readonly versionId: number,
    private readonly data: Map<string, Map<string, Row>>,
  ) {}

  all<D extends AnyDef>(def: D): ReadonlyMap<string, ContentRow<D>> {
    return (this.data.get(def.id) ?? new Map()) as ReadonlyMap<string, ContentRow<D>>;
  }

  get<D extends AnyDef>(def: D, key: string | number): ContentRow<D> | undefined {
    return this.data.get(def.id)?.get(String(key)) as ContentRow<D> | undefined;
  }
}

/**
 * Content registry (design 2.1, 2.5, 2.9.1, 2.26.5). Editing writes drafts (rows with
 * content_version_id 0); publish validates them and copies them into a new immutable
 * version; the server hot-swaps the in-memory snapshot. The last 20 versions are kept.
 * Stored rows are never rewritten: older rows are upgraded in memory on load.
 */
export class CoreContent {
  private readonly types = new Map<string, Registered>();
  private readonly validators = new Map<string, (ctx: ValidationContext) => void>();
  private active: Snapshot = new Snapshot(DRAFTS, new Map());
  /** The next draft snapshot's version id: below zero, one lower each time (B4.8b). */
  private nextDraftView = -1;

  constructor(
    private readonly db: CorePersistence,
    private readonly gameId: number,
    private readonly events: CoreEventBus,
    private readonly log: CoreLogger,
    private readonly ownership: Ownership,
  ) {}

  get activeVersion(): number {
    return this.active.versionId;
  }

  snapshot(): ContentSnapshot {
    return this.active;
  }

  forOwner(owner: string): ContentRegistry {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const content = this;
    return {
      register: (def) => this.register(owner, def),
      snapshot: () => this.snapshot(),
      get activeVersion() {
        return content.activeVersion;
      },
      draftSnapshot: () => this.draftSnapshot(),
      saveDraft: (def, row, options) =>
        this.saveDraft(def, row, { ...options, author: options?.author ?? owner }),
      saveDrafts: (rows, options) => this.saveDrafts(rows, options?.author ?? owner),
      writeDrafts: (rows, options) => this.writeDrafts(rows, options?.author ?? owner),
      deleteDraft: (def, key, options) =>
        this.deleteDraft(def, key, options?.author ?? owner, options?.expectedRevision),
      drafts: (def) => this.drafts(def),
      draft: (def, key) => this.draft(def, key),
      types: () => this.listTypes(),
      audit: (filter) => this.audit(filter),
      addValidator: (name, fn) => this.addValidator(owner, name, fn),
      validate: (options) => this.validate(options),
      publish: (options) => this.publish(options),
      publishRows: (options) => this.publishRows(options),
      rollback: (versionId, options) => this.rollback(versionId, options),
      versions: () => this.versions(),
    };
  }

  register(owner: string, def: AnyDef): void {
    if (owner !== 'core' && !def.id.startsWith(`${owner}.`)) {
      throw new Error(`content type "${def.id}" must be in the "${owner}." namespace`);
    }
    if (this.types.has(def.id)) throw new Error(`content type ${def.id} is already registered`);
    assertIdentifier(def.table);
    if (owner !== 'core' && !isOwnTableName(owner, def.table)) {
      throw new Error(`content table ${def.table} does not belong to ${owner}`);
    }
    const columns = Object.keys(def.schema.shape);
    columns.forEach(assertIdentifier);
    if (!columns.includes(def.key))
      throw new Error(`${def.id}: key ${def.key} is not in the schema`);
    for (let v = 1; v < def.schemaVersion; v++) {
      if (!def.migrations?.[v])
        throw new Error(`${def.id}: missing migration from schema version ${v}`);
    }
    this.types.set(def.id, { def, owner, columns });
    this.ownership.add(owner, () => this.types.delete(def.id));
  }

  addValidator(owner: string, name: string, fn: (ctx: ValidationContext) => void): void {
    const id = `${owner}.${name}`;
    this.validators.set(id, fn);
    this.ownership.add(owner, () => this.validators.delete(id));
  }

  private entry(def: AnyDef): Registered {
    const entry = this.types.get(def.id);
    if (!entry) throw new Error(`content type ${def.id} is not registered`);
    return entry;
  }

  /** Upgrades a stored row to the running schema version (pure, in memory). */
  private upgrade(entry: Registered, row: Row, from: number): Row {
    const { def } = entry;
    if (from > def.schemaVersion) {
      throw new Error(
        `${def.id} content uses schema version ${from}, newer than module ${entry.owner} supports (${def.schemaVersion})`,
      );
    }
    let out = row;
    for (let v = from; v < def.schemaVersion; v++) out = def.migrations![v]!(out);
    return out;
  }

  private async loadRows(
    entry: Registered,
    versionId: number,
    key?: string | number,
  ): Promise<{ row: Row; revision: number }[]> {
    const rows = await this.db.query(
      `SELECT ${entry.columns.join(', ')}, revision, schema_version FROM ${entry.def.table}
       WHERE game_id = $1 AND content_version_id = $2
       ${key === undefined ? '' : `AND ${entry.def.key} = $3`} ORDER BY ${entry.def.key}`,
      key === undefined ? [this.gameId, versionId] : [this.gameId, versionId, key],
    );
    return rows.map((r) => {
      const { revision, schema_version, ...data } = r;
      return {
        row: this.upgrade(entry, data, schema_version as number),
        revision: revision as number,
      };
    });
  }

  private async loadSnapshot(versionId: number): Promise<Snapshot> {
    const data = new Map<string, Map<string, Row>>();
    for (const entry of this.types.values()) {
      const map = new Map<string, Row>();
      for (const { row } of await this.loadRows(entry, versionId)) {
        const parsed = entry.def.schema.safeParse(row);
        if (!parsed.success) {
          throw new Error(
            `${entry.def.id} row ${String(row[entry.def.key])} in version ${versionId} is invalid`,
          );
        }
        map.set(String(parsed.data[entry.def.key]), Object.freeze(parsed.data));
      }
      data.set(entry.def.id, map);
    }
    return new Snapshot(versionId, data);
  }

  /** Loads the active version. Call after every module has registered its types. */
  async loadActive(): Promise<void> {
    const rows = await this.db.query<{ active_version_id: number }>(
      'SELECT active_version_id FROM core_content_state WHERE game_id = $1',
      [this.gameId],
    );
    const id = rows[0]?.active_version_id ?? DRAFTS;
    this.active = id === DRAFTS ? new Snapshot(DRAFTS, new Map()) : await this.loadSnapshot(id);
  }

  /**
   * The drafts as a snapshot of their own (B4.8b, a test play): read again at each call,
   * with a version id below zero that no published version has. A row that does not fit its
   * schema is left out and listed; nothing is published or activated.
   */
  async draftSnapshot(): Promise<{ snapshot: ContentSnapshot; skipped: ValidationIssue[] }> {
    const data = new Map<string, Map<string, Row>>();
    const skipped: ValidationIssue[] = [];
    for (const entry of this.types.values()) {
      const map = new Map<string, Row>();
      let rows: { row: Row }[] = [];
      try {
        rows = await this.loadRows(entry, DRAFTS);
      } catch (err) {
        skipped.push({
          severity: 'error',
          contentType: entry.def.id,
          message: (err as Error).message,
        });
      }
      for (const { row } of rows) {
        const parsed = entry.def.schema.safeParse(row);
        const key = String(row[entry.def.key]);
        if (!parsed.success) {
          const issue = parsed.error.issues[0]!;
          skipped.push({
            severity: 'error',
            contentType: entry.def.id,
            key,
            message: `${issue.path.join('.')}: ${issue.message}`,
          });
          continue;
        }
        map.set(String(parsed.data[entry.def.key]), Object.freeze(parsed.data));
      }
      data.set(entry.def.id, map);
    }
    return { snapshot: new Snapshot(this.nextDraftView--, data), skipped };
  }

  async saveDraft<D extends AnyDef>(
    def: D,
    row: ContentRow<D>,
    options: { expectedRevision?: number; author: string },
  ): Promise<DraftRow<ContentRow<D>>> {
    const entry = this.entry(def);
    const parsed = def.schema.parse(row) as Row;
    const key = parsed[def.key];
    return this.db.transaction(async (tx) => {
      const existing = await tx.query<{ revision: number }>(
        `SELECT revision FROM ${def.table} WHERE game_id = $1 AND content_version_id = 0 AND ${def.key} = $2 FOR UPDATE`,
        [this.gameId, key],
      );
      const current = existing[0]?.revision ?? 0;
      if (options.expectedRevision !== undefined && options.expectedRevision !== current) {
        throw new ContentConflictError(def.id, String(key), current);
      }
      const revision = await this.writeDraft(
        tx,
        entry,
        parsed,
        current + 1,
        options.expectedRevision,
      );
      await tx.query(
        `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author, revision)
         VALUES ($1, $2, $3, 'save', $4, $5)`,
        [this.gameId, def.id, String(key), options.author, revision],
      );
      return { row: parsed as ContentRow<D>, revision };
    });
  }

  /**
   * Inserts or replaces one draft row inside a transaction, and answers the revision saved.
   * A key that was new when it was read has no row to lock, so another save may insert it
   * meanwhile: with `expected`, that row is replaced only if it is still at that revision,
   * or this is a ContentConflictError; without, it is replaced at the revision after its own.
   */
  private async writeDraft(
    tx: { query: CorePersistence['query'] },
    entry: Registered,
    parsed: Row,
    revision: number,
    expected?: number,
  ): Promise<number> {
    const { def, columns: cols } = entry;
    const values = cols.map((c) => toColumn(parsed[c]));
    const placeholders = cols.map((_, i) => `$${i + 4}`);
    const written = await tx.query<{ revision: number }>(
      `INSERT INTO ${def.table} AS t (game_id, content_version_id, revision, schema_version, ${cols.join(', ')})
       VALUES ($1, 0, $2, $3, ${placeholders.join(', ')})
       ON CONFLICT (game_id, content_version_id, ${def.key}) DO UPDATE SET
         revision = ${expected === undefined ? 't.revision + 1' : 'EXCLUDED.revision'},
         schema_version = EXCLUDED.schema_version,
         ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}
       ${expected === undefined ? '' : `WHERE t.revision = $${cols.length + 4}`}
       RETURNING revision`,
      [
        this.gameId,
        revision,
        def.schemaVersion,
        ...values,
        ...(expected === undefined ? [] : [expected]),
      ],
    );
    if (written[0]) return written[0].revision;
    const key = parsed[def.key];
    const [now] = await tx.query<{ revision: number }>(
      `SELECT revision FROM ${def.table} WHERE game_id = $1 AND content_version_id = 0 AND ${def.key} = $2`,
      [this.gameId, key],
    );
    throw new ContentConflictError(def.id, String(key), now?.revision ?? 0);
  }

  /**
   * Many draft rows in one transaction (B4.2b): every saved row is locked and its revision
   * checked before any is written, and a new key someone else saved meanwhile fails its
   * write, so a conflict saves nothing.
   */
  async saveDrafts(
    items: { def: AnyDef; row: Row; expectedRevision: number }[],
    author: string,
  ): Promise<{ contentType: string; key: string; revision: number }[]> {
    const byType = new Map<string, { entry: Registered; rows: { row: Row; expected: number }[] }>();
    const seen = new Set<string>();
    for (const item of items) {
      const entry = this.entry(item.def);
      const row = item.def.schema.parse(item.row) as Row;
      const id = `${item.def.id}/${String(row[item.def.key])}`;
      if (seen.has(id)) throw new Error(`${id} is in the list twice`);
      seen.add(id);
      const group = byType.get(item.def.id) ?? { entry, rows: [] };
      group.rows.push({ row, expected: item.expectedRevision });
      byType.set(item.def.id, group);
    }
    if (seen.size === 0) return [];
    return this.db.transaction(async (tx) => {
      const current = new Map<string, number>();
      for (const { entry, rows } of byType.values()) {
        const { def } = entry;
        const found = await tx.query<{ k: unknown; revision: number }>(
          `SELECT ${def.key} AS k, revision FROM ${def.table}
           WHERE game_id = $1 AND content_version_id = 0 AND ${def.key} = ANY($2) FOR UPDATE`,
          [this.gameId, rows.map((r) => r.row[def.key])],
        );
        for (const f of found) current.set(`${def.id}/${String(f.k)}`, f.revision);
        for (const { row, expected } of rows) {
          const key = String(row[def.key]);
          const now = current.get(`${def.id}/${key}`) ?? 0;
          if (now !== expected) throw new ContentConflictError(def.id, key, now);
        }
      }
      const saved: { contentType: string; key: string; revision: number }[] = [];
      for (const { entry, rows } of byType.values()) {
        const { def } = entry;
        const keys: string[] = [];
        const revisions: number[] = [];
        for (const { row, expected } of rows) {
          const key = String(row[def.key]);
          const revision = await this.writeDraft(tx, entry, row, expected + 1, expected);
          keys.push(key);
          revisions.push(revision);
          saved.push({ contentType: def.id, key, revision });
        }
        await tx.query(
          `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author, revision)
           SELECT $1, $2, k, 'save', $3, r FROM unnest($4::text[], $5::int[]) AS t(k, r)`,
          [this.gameId, def.id, author, keys, revisions],
        );
      }
      return saved;
    });
  }

  /** See ContentRegistry.writeDrafts: many rows, no revision check, a batch to a statement. */
  async writeDrafts(items: { def: AnyDef; row: Row }[], author: string): Promise<void> {
    // The last row of a key wins (one statement cannot change a row twice).
    const byType = new Map<string, { entry: Registered; rows: Map<string, Row> }>();
    for (const item of items) {
      const entry = this.entry(item.def);
      const row = item.def.schema.parse(item.row) as Row;
      const group = byType.get(item.def.id) ?? { entry, rows: new Map<string, Row>() };
      group.rows.set(String(row[item.def.key]), row);
      byType.set(item.def.id, group);
    }
    for (const { entry, rows } of byType.values()) {
      const { def, columns: cols } = entry;
      const all = [...rows.values()];
      // Postgres takes at most 65,535 parameters a statement.
      const per = Math.max(1, Math.min(500, Math.floor(60_000 / (cols.length + 1))));
      for (let at = 0; at < all.length; at += per) {
        const batch = all.slice(at, at + per);
        const params: unknown[] = [this.gameId, def.schemaVersion];
        const tuples = batch.map((row) => {
          const start = params.length;
          params.push(...cols.map((c) => toColumn(row[c])));
          return `($1, 0, 1, $2, ${cols.map((_, i) => `$${start + i + 1}`).join(', ')})`;
        });
        await this.db.transaction(async (tx) => {
          const written = await tx.query<{ k: unknown; revision: number }>(
            `INSERT INTO ${def.table} AS t (game_id, content_version_id, revision, schema_version, ${cols.join(', ')})
             VALUES ${tuples.join(', ')}
             ON CONFLICT (game_id, content_version_id, ${def.key}) DO UPDATE SET
               revision = t.revision + 1,
               schema_version = EXCLUDED.schema_version,
               ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}
             RETURNING ${def.key} AS k, revision`,
            params,
          );
          await tx.query(
            `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author, revision)
             SELECT $1, $2, k, 'save', $3, r FROM unnest($4::text[], $5::int[]) AS t(k, r)`,
            [
              this.gameId,
              def.id,
              author,
              written.map((w) => String(w.k)),
              written.map((w) => w.revision),
            ],
          );
        });
      }
    }
  }

  async deleteDraft(
    def: AnyDef,
    key: string | number,
    author: string,
    expectedRevision?: number,
  ): Promise<void> {
    this.entry(def);
    await this.db.transaction(async (tx) => {
      if (expectedRevision !== undefined) {
        const existing = await tx.query<{ revision: number }>(
          `SELECT revision FROM ${def.table} WHERE game_id = $1 AND content_version_id = 0 AND ${def.key} = $2 FOR UPDATE`,
          [this.gameId, key],
        );
        const current = existing[0]?.revision ?? 0;
        if (current !== expectedRevision) {
          throw new ContentConflictError(def.id, String(key), current);
        }
      }
      await tx.query(
        `DELETE FROM ${def.table} WHERE game_id = $1 AND content_version_id = 0 AND ${def.key} = $2`,
        [this.gameId, key],
      );
      await tx.query(
        `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author)
         VALUES ($1, $2, $3, 'delete', $4)`,
        [this.gameId, def.id, String(key), author],
      );
    });
  }

  listTypes(): ContentTypeInfo[] {
    return [...this.types.values()].map(({ def, owner }) => ({
      id: def.id,
      module: owner,
      table: def.table,
      key: def.key,
      schemaVersion: def.schemaVersion,
      def,
    }));
  }

  async audit(
    filter: {
      contentType?: string;
      key?: string;
      author?: string;
      beforeId?: number;
      limit?: number;
    } = {},
  ): Promise<ContentAuditEntry[]> {
    const where = ['game_id = $1'];
    const params: unknown[] = [this.gameId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(`${sql} $${params.length}`);
    };
    if (filter.contentType !== undefined) add('content_type =', filter.contentType);
    if (filter.key !== undefined) add('row_key =', filter.key);
    if (filter.author !== undefined) add('author =', filter.author);
    if (filter.beforeId !== undefined) add('id <', filter.beforeId);
    params.push(Math.min(Math.max(filter.limit ?? 100, 1), 1000));
    const rows = await this.db.query<{
      id: string;
      content_type: string;
      row_key: string;
      action: ContentAuditEntry['action'];
      author: string;
      revision: number | null;
      at: Date;
    }>(
      `SELECT id, content_type, row_key, action, author, revision, at FROM core_content_audit
       WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      contentType: r.content_type,
      key: r.row_key,
      action: r.action,
      author: r.author,
      revision: r.revision,
      at: r.at,
    }));
  }

  async draft<D extends AnyDef>(
    def: D,
    key: string | number,
  ): Promise<DraftRow<ContentRow<D>> | undefined> {
    const entry = this.entry(def);
    const [found] = await this.loadRows(entry, DRAFTS, key);
    return found && { row: def.schema.parse(found.row) as ContentRow<D>, revision: found.revision };
  }

  async drafts<D extends AnyDef>(def: D): Promise<DraftRow<ContentRow<D>>[]> {
    const entry = this.entry(def);
    const rows = await this.loadRows(entry, DRAFTS);
    return rows.map(({ row, revision }) => ({
      row: def.schema.parse(row) as ContentRow<D>,
      revision,
    }));
  }

  /**
   * `with` rows stand in for their keys' drafts (a dry run); `replace` gives a type's whole
   * draft set instead of the saved one, and `translations` the text checks read (a game
   * file being imported, B4.8b).
   */
  async validate(
    options: {
      with?: { def: AnyDef; row: Row }[];
      replace?: Map<string, Row[]>;
      translations?: Record<string, Record<string, string>>;
    } = {},
  ): Promise<ValidationIssue[]> {
    const issues: ValidationIssue[] = [];
    const parsedByType = new Map<string, Row[]>();
    const { translations } = options;
    // A dry run: these rows stand in for their keys' drafts.
    const overlay = new Map<string, Map<string, Row>>();
    for (const { def, row } of options.with ?? []) {
      this.entry(def);
      const rows = overlay.get(def.id) ?? new Map<string, Row>();
      rows.set(String(row[def.key]), row);
      overlay.set(def.id, rows);
    }
    for (const entry of this.types.values()) {
      const rows: Row[] = [];
      const extra = new Map(overlay.get(entry.def.id) ?? []);
      const check = (row: Row) => {
        const parsed = entry.def.schema.safeParse(row);
        const key = String(row[entry.def.key]);
        if (parsed.success) rows.push(parsed.data);
        else {
          for (const i of parsed.error.issues) {
            issues.push({
              severity: 'error',
              contentType: entry.def.id,
              key,
              message: `${i.path.join('.')}: ${i.message}`,
            });
          }
        }
      };
      const replaced = options.replace?.get(entry.def.id);
      const saved = replaced
        ? replaced.map((row) => ({ row }))
        : await this.loadRows(entry, DRAFTS);
      for (const { row } of saved) {
        const key = String(row[entry.def.key]);
        const instead = extra.get(key);
        extra.delete(key);
        check(instead ?? row);
      }
      for (const row of extra.values()) check(row);
      parsedByType.set(entry.def.id, rows);
    }
    const ctxFor = (contentType?: string): ValidationContext => ({
      error: (message, key, type) =>
        issues.push({ severity: 'error', contentType: type ?? contentType, key, message }),
      warning: (message, key, type) =>
        issues.push({ severity: 'warning', contentType: type ?? contentType, key, message }),
      rows: <D extends AnyDef>(def: D) => (parsedByType.get(def.id) ?? []) as ContentRow<D>[],
      ...(translations && { translations: (locale: string) => translations[locale] ?? {} }),
    });
    for (const entry of this.types.values()) {
      entry.def.validate?.(parsedByType.get(entry.def.id) ?? [], ctxFor(entry.def.id));
    }
    for (const fn of this.validators.values()) fn(ctxFor());
    return issues;
  }

  async publish(options: { author: string; note?: string }): Promise<PublishResult> {
    // Publishes are serialized across processes by an advisory lock (design 2.26.8).
    return this.db.withAdvisoryLock(PUBLISH_LOCK, async () => {
      const issues = await this.validate();
      if (issues.some((i) => i.severity === 'error')) return { ok: false, issues };
      const previous = this.active.versionId;
      const versionId = await this.db.transaction((tx) =>
        this.newVersion(tx, options.author, options.note ?? ''),
      );
      await this.activate(await this.loadSnapshot(versionId), previous);
      this.log.info('content published', { versionId, author: options.author });
      return { ok: true, versionId, issues };
    });
  }

  /**
   * Publishes only the named draft rows (E12: an update's own rows). The new version is the
   * active one with those drafts put in (a row of the same key is replaced, a new key is
   * added); every other draft stays a draft, untouched, and is not checked. The checks run
   * over the published game plus just those rows. If a named row has no draft, or any check
   * fails, nothing changes. With nothing published yet there is no game to add to, so the
   * new version holds just those rows.
   */
  async publishRows(options: {
    author: string;
    note?: string;
    rows: { def: AnyDef; key: string | number; row?: Record<string, unknown>; remove?: boolean }[];
  }): Promise<PublishResult> {
    const named = new Map<
      string,
      { entry: Registered; keys: Set<string>; given: Map<string, Row>; removed: Set<string> }
    >();
    const early: ValidationIssue[] = [];
    for (const { def, key, row, remove } of options.rows) {
      const entry = this.entry(def);
      const group = named.get(def.id) ?? {
        entry,
        keys: new Set<string>(),
        given: new Map(),
        removed: new Set<string>(),
      };
      group.keys.add(String(key));
      if (remove) group.removed.add(String(key));
      if (row) {
        const parsed = def.schema.safeParse(row);
        const problem = !parsed.success
          ? 'the row given to publish does not fit its schema'
          : String(parsed.data[def.key]) !== String(key)
            ? 'the row given to publish has another key'
            : undefined;
        if (problem) {
          early.push({
            severity: 'error',
            contentType: def.id,
            key: String(key),
            message: problem,
          });
        } else if (parsed.success) group.given.set(String(key), parsed.data as Row);
      }
      named.set(def.id, group);
    }
    if (early.length > 0) return { ok: false, issues: early };
    return this.db.withAdvisoryLock(PUBLISH_LOCK, async () => {
      const issues: ValidationIssue[] = [];
      // The base is the version the database holds now: another process may have published
      // since this one loaded its own.
      const state = await this.db.query<{ active_version_id: number }>(
        'SELECT active_version_id FROM core_content_state WHERE game_id = $1',
        [this.gameId],
      );
      const baseId = state[0]?.active_version_id ?? DRAFTS;
      const base =
        baseId === this.active.versionId
          ? this.active
          : baseId === DRAFTS
            ? new Snapshot(DRAFTS, new Map())
            : await this.loadSnapshot(baseId);
      const revisions = new Map<string, number>();
      // The published game, with each named draft in its place.
      const replace = new Map<string, Row[]>();
      for (const entry of this.types.values()) {
        const { def } = entry;
        const rows = new Map<string, Row>();
        for (const [k, row] of base.all(def)) rows.set(k, row as Row);
        const group = named.get(def.id);
        if (group) {
          const loaded = await this.loadRows(entry, DRAFTS);
          const found = new Map(loaded.map((d) => [String(d.row[def.key]), d.row]));
          for (const d of loaded) revisions.set(`${def.id}/${String(d.row[def.key])}`, d.revision);
          for (const key of group.keys) {
            const row = found.get(key);
            if (group.removed.has(key)) {
              // Out of the game: its draft must be gone too, or the next publish brings it back.
              if (row) {
                issues.push({
                  severity: 'error',
                  contentType: def.id,
                  key,
                  message: 'still has a draft, so it cannot be taken out',
                });
              }
              rows.delete(key);
              continue;
            }
            if (!row) {
              issues.push({
                severity: 'error',
                contentType: def.id,
                key,
                message: 'has no draft to publish',
              });
            } else rows.set(key, group.given.get(key) ?? row);
          }
        }
        replace.set(def.id, [...rows.values()]);
      }
      if (issues.length > 0) return { ok: false, issues };
      issues.push(...(await this.validate({ replace })));
      if (issues.some((i) => i.severity === 'error')) return { ok: false, issues };
      const previous = this.active.versionId;
      const only = new Map(
        [...named].map(([id, g]) => [
          id,
          {
            keys: [...g.keys],
            given: [...g.given].map(([key, row]) => ({
              row,
              revision: revisions.get(`${id}/${key}`) ?? 1,
            })),
          },
        ]),
      );
      const versionId = await this.db.transaction((tx) =>
        this.newVersion(tx, options.author, options.note ?? '', new Set(), only, base.versionId),
      );
      await this.activate(await this.loadSnapshot(versionId), previous);
      this.log.info('content published (named rows)', {
        versionId,
        author: options.author,
        rows: options.rows.length,
      });
      return { ok: true, versionId, issues };
    });
  }

  /**
   * Copies the drafts into a new version inside a transaction, makes it active and keeps
   * the last KEEP_VERSIONS. The types in `keep` copy the active version's rows instead,
   * so what players have of them stays and their drafts stay drafts (a game import that
   * does not carry them, B4.8b). With `only` (type id to keys), the version is the active
   * one with just those drafts put in. The caller puts it into effect after the commit
   * (`activateVersion`).
   */
  private async newVersion(
    tx: { query: CorePersistence['query'] },
    author: string,
    note: string,
    keep: ReadonlySet<string> = new Set(),
    only?: ReadonlyMap<string, { keys: string[]; given: { row: Row; revision: number }[] }>,
    base: number = this.active.versionId,
  ): Promise<number> {
    const [v] = await tx.query<{ id: number }>(
      'INSERT INTO core_content_versions (game_id, author, note) VALUES ($1, $2, $3) RETURNING id',
      [this.gameId, author, note],
    );
    const id = v!.id;
    for (const entry of this.types.values()) {
      const cols = entry.columns.join(', ');
      await tx.query(
        `INSERT INTO core_content_version_schemas (version_id, content_type, module_id, schema_version)
         VALUES ($1, $2, $3, $4)`,
        [id, entry.def.id, entry.owner, entry.def.schemaVersion],
      );
      if (only) {
        const { keys = [], given = [] } = only.get(entry.def.id) ?? {};
        const key = `${entry.def.key}::text`;
        const copy = `INSERT INTO ${entry.def.table} (game_id, content_version_id, revision, schema_version, ${cols})
           SELECT game_id, $2, revision, schema_version, ${cols} FROM ${entry.def.table}`;
        // The published rows, except those the named drafts replace; nothing published yet
        // means nothing to copy.
        if (base !== DRAFTS) {
          await tx.query(
            `${copy} WHERE game_id = $1 AND content_version_id = $3 AND ${key} <> ALL($4::text[])`,
            [this.gameId, id, base, keys],
          );
        }
        // Rows given in full are written as given; the others are copied from their drafts.
        const givenKeys = new Set(given.map((g) => String(g.row[entry.def.key])));
        const fromDrafts = keys.filter((k) => !givenKeys.has(k));
        if (fromDrafts.length > 0) {
          await tx.query(
            `${copy} WHERE game_id = $1 AND content_version_id = $3 AND ${key} = ANY($4::text[])`,
            [this.gameId, id, DRAFTS, fromDrafts],
          );
        }
        for (const { row, revision } of given) {
          await tx.query(
            `INSERT INTO ${entry.def.table} (game_id, content_version_id, revision, schema_version, ${cols})
             VALUES ($1, $2, $3, $4, ${entry.columns.map((_, j) => `$${5 + j}`).join(', ')})`,
            [
              this.gameId,
              id,
              revision,
              entry.def.schemaVersion,
              ...entry.columns.map((c) => toColumn(row[c])),
            ],
          );
        }
        continue;
      }
      const from = keep.has(entry.def.id) ? this.active.versionId : DRAFTS;
      // Kept, and nothing published yet: players have none of it, and still do not.
      if (keep.has(entry.def.id) && from === DRAFTS) continue;
      await tx.query(
        `INSERT INTO ${entry.def.table} (game_id, content_version_id, revision, schema_version, ${cols})
         SELECT game_id, $2, revision, schema_version, ${cols} FROM ${entry.def.table}
         WHERE game_id = $1 AND content_version_id = $3`,
        [this.gameId, id, from],
      );
    }
    await this.setActive(tx, id);
    await tx.query(
      `DELETE FROM core_content_versions WHERE game_id = $1 AND id <> 0 AND id NOT IN (
         SELECT id FROM core_content_versions WHERE game_id = $1 ORDER BY id DESC LIMIT $2)`,
      [this.gameId, KEEP_VERSIONS],
    );
    return id;
  }

  // ---------------------------------------------------------------- game files (B4.8b)

  /** Runs fn holding the publish lock, so no publish, rollback or import runs meanwhile. */
  withPublishLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.withAdvisoryLock(PUBLISH_LOCK, fn);
  }

  /** The active version's rows of every registered type, as players have them. */
  exportRows(): { type: string; module: string; schemaVersion: number; rows: Row[] }[] {
    return [...this.types.values()].map(({ def, owner }) => ({
      type: def.id,
      module: owner,
      schemaVersion: def.schemaVersion,
      rows: [...this.active.all(def).values()] as Row[],
    }));
  }

  /** The registered type of an id, with the module that owns it. */
  typeOf(id: string): { def: AnyDef; owner: string } | undefined {
    const entry = this.types.get(id);
    return entry && { def: entry.def, owner: entry.owner };
  }

  /** A row stored at schema version `from`, upgraded to the running one (pure, in memory). */
  upgradeRow(id: string, row: Row, from: number): Row {
    return this.upgrade(this.entry({ id } as AnyDef), row, from);
  }

  /** The drafts of a type as stored, upgraded but not parsed. */
  async draftRows(id: string): Promise<{ row: Row; revision: number }[]> {
    return this.loadRows(this.entry({ id } as AnyDef), DRAFTS);
  }

  /** The active version's rows of a type. */
  activeRows(id: string): ReadonlyMap<string, Row> {
    return this.active.all({ id } as AnyDef) as ReadonlyMap<string, Row>;
  }

  /**
   * Writes an imported game's rows inside its transaction (B4.8b): the drafts of each type
   * become exactly `rows` (parsed), each at the revision after the one it replaces, with an
   * audit entry per row saved or removed; then they become a new active version. A type
   * not in `types` keeps its active rows in it, and its drafts stay unpublished.
   * Returns its id; `activateVersion` puts it into effect after the commit.
   */
  async writeImport(
    tx: { query: CorePersistence['query'] },
    types: { id: string; rows: Row[] }[],
    author: string,
    note: string,
  ): Promise<number> {
    for (const { id, rows } of types) {
      const entry = this.entry({ id } as AnyDef);
      const { def, columns } = entry;
      const old = await tx.query<{ k: unknown; revision: number }>(
        `SELECT ${def.key} AS k, revision FROM ${def.table}
         WHERE game_id = $1 AND content_version_id = 0 FOR UPDATE`,
        [this.gameId],
      );
      const revisions = new Map(old.map((o) => [String(o.k), o.revision]));
      await tx.query(`DELETE FROM ${def.table} WHERE game_id = $1 AND content_version_id = 0`, [
        this.gameId,
      ]);
      // Many rows to a statement, under the 65535 parameters Postgres takes.
      const per = Math.max(1, Math.floor(30_000 / (columns.length + 2)));
      const keys: string[] = [];
      const written: number[] = [];
      for (let i = 0; i < rows.length; i += per) {
        const batch = rows.slice(i, i + per);
        const params: unknown[] = [this.gameId, def.schemaVersion];
        const values = batch.map((row) => {
          const key = String(row[def.key]);
          const revision = (revisions.get(key) ?? 0) + 1;
          keys.push(key);
          written.push(revision);
          const at = params.length;
          params.push(revision, ...columns.map((c) => toColumn(row[c])));
          const slots = columns.map((_, j) => `$${at + 2 + j}`);
          return `($1, 0, $${at + 1}, $2, ${slots.join(', ')})`;
        });
        await tx.query(
          `INSERT INTO ${def.table} (game_id, content_version_id, revision, schema_version, ${columns.join(', ')})
           VALUES ${values.join(', ')}`,
          params,
        );
      }
      const kept = new Set(keys);
      const removed = [...revisions.keys()].filter((k) => !kept.has(k));
      await tx.query(
        `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author, revision)
         SELECT $1, $2, k, 'save', $3, r FROM unnest($4::text[], $5::int[]) AS t(k, r)`,
        [this.gameId, def.id, author, keys, written],
      );
      await tx.query(
        `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author)
         SELECT $1, $2, k, 'delete', $3 FROM unnest($4::text[]) AS t(k)`,
        [this.gameId, def.id, author, removed],
      );
    }
    const imported = new Set(types.map((t) => t.id));
    const kept = new Set([...this.types.keys()].filter((id) => !imported.has(id)));
    return this.newVersion(tx, author, note, kept);
  }

  /** Puts a version written in a committed transaction into effect, as a publish does. */
  async activateVersion(versionId: number, previous: number): Promise<void> {
    await this.activate(await this.loadSnapshot(versionId), previous);
  }

  private async setActive(
    tx: { query: CorePersistence['query'] },
    versionId: number,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO core_content_state (game_id, active_version_id) VALUES ($1, $2)
       ON CONFLICT (game_id) DO UPDATE SET active_version_id = EXCLUDED.active_version_id`,
      [this.gameId, versionId],
    );
  }

  private async activate(snapshot: Snapshot, previous: number): Promise<void> {
    this.active = snapshot;
    this.events.emit(coreEvents.contentActivated.name, {
      versionId: snapshot.versionId,
      previousVersionId: previous,
    });
  }

  async rollback(versionId: number, options: { author: string }): Promise<void> {
    await this.db.withAdvisoryLock(PUBLISH_LOCK, async () => {
      const found = await this.db.query(
        'SELECT 1 FROM core_content_versions WHERE id = $1 AND game_id = $2',
        [versionId, this.gameId],
      );
      if (found.length === 0)
        throw new Error(
          `content version ${versionId} does not exist (only the last ${KEEP_VERSIONS} are kept)`,
        );
      const schemas = await this.db.query<{
        content_type: string;
        module_id: string;
        schema_version: number;
      }>(
        'SELECT content_type, module_id, schema_version FROM core_content_version_schemas WHERE version_id = $1',
        [versionId],
      );
      for (const s of schemas) {
        const entry = this.types.get(s.content_type);
        if (entry && s.schema_version > entry.def.schemaVersion) {
          throw new Error(
            `cannot roll back to version ${versionId}: ${s.content_type} was published with schema version ${s.schema_version}, but module ${s.module_id} supports ${entry.def.schemaVersion}`,
          );
        }
      }
      const snapshot = await this.loadSnapshot(versionId);
      const previous = this.active.versionId;
      await this.db.transaction(async (tx) => {
        await this.setActive(tx, versionId);
        await tx.query(
          `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author)
           VALUES ($1, '*', $2, 'rollback', $3)`,
          [this.gameId, String(versionId), options.author],
        );
      });
      await this.activate(snapshot, previous);
    });
  }

  async versions(): Promise<{ id: number; createdAt: Date; author: string; note: string }[]> {
    const rows = await this.db.query<{
      id: number;
      created_at: Date;
      author: string;
      note: string;
    }>(
      'SELECT id, created_at, author, note FROM core_content_versions WHERE game_id = $1 ORDER BY id DESC',
      [this.gameId],
    );
    return rows.map((r) => ({ id: r.id, createdAt: r.created_at, author: r.author, note: r.note }));
  }
}
