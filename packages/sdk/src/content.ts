import type { z } from 'zod';

/**
 * A content type registered with the content registry (design 2.1, 2.5, 2.26.5).
 *
 * Content lives in the module's own normalized table. Besides the fields in `schema`
 * (one column each, same names), every content table has the standard columns from
 * contentTableSql: game_id, content_version_id (0 is the draft set), revision and
 * schema_version. Publish copies draft rows into a new immutable content version.
 */
export interface ContentTypeDef<S extends z.ZodObject<z.ZodRawShape> = z.ZodObject<z.ZodRawShape>> {
  /** `<module>.<name>`. */
  readonly id: string;
  readonly table: string;
  readonly schema: S;
  /** Column that identifies a row within one content version. Checked at registration. */
  readonly key: string;
  readonly schemaVersion: number;
  /** migrations[n] upgrades a row from schema version n to n + 1. Pure functions. */
  readonly migrations?: Readonly<
    Record<number, (row: Record<string, unknown>) => Record<string, unknown>>
  >;
  /** Cross-row checks run at publish over the full draft set. */
  validate?(rows: z.output<S>[], ctx: ValidationContext): void;
  /**
   * Rows naming the same lease are edited by one person at a time (design 2.26.8): a map and
   * its layers, regions and portals all name `map:<id>`. The editor saves such a row only for
   * the holder of its lease.
   */
  lease?(row: z.output<S>): string;
  /**
   * String keys a row names outside its `textKey()` fields (the dialogue in a command list,
   * B6.9b). The Text panel lists them and publish checks they have text.
   */
  textKeys?(row: z.output<S>): string[];
}

/** A registered content type, for tools such as the editor that work on every type. */
export interface ContentTypeInfo {
  id: string;
  /** The module that registered it. */
  module: string;
  table: string;
  key: string;
  schemaVersion: number;
  def: ContentTypeDef;
}

/** One line of the content audit table: every draft save and delete, and every rollback. */
export interface ContentAuditEntry {
  id: number;
  /** `*` for a rollback, which changes every type. */
  contentType: string;
  /** The row key; the version id for a rollback. */
  key: string;
  action: 'save' | 'delete' | 'rollback';
  author: string;
  /** The draft revision a save wrote. */
  revision: number | null;
  at: Date;
}

/** A draft save or delete expected a revision that is no longer the current one. */
export class ContentConflictError extends Error {
  constructor(
    readonly contentType: string,
    readonly key: string,
    /** The revision saved now; 0 when the row was deleted. */
    readonly currentRevision: number,
  ) {
    super(`${contentType} ${key} was changed by someone else (revision ${currentRevision})`);
  }
}

export function defineContentType<S extends z.ZodObject<z.ZodRawShape>>(
  def: ContentTypeDef<S>,
): ContentTypeDef<S> {
  return def;
}

export type ContentRow<D> = D extends ContentTypeDef<infer S> ? z.output<S> : never;

export interface ValidationIssue {
  severity: 'error' | 'warning';
  contentType?: string;
  key?: string;
  message: string;
}

export interface ValidationContext {
  /**
   * A problem, with the key of the row it is about. A check added with addValidator also
   * names the row's content type, so tools can show it with the row (B4.2b).
   */
  error(message: string, key?: string, contentType?: string): void;
  warning(message: string, key?: string, contentType?: string): void;
  /** Draft rows of another registered content type, for reference checks. */
  rows<D extends ContentTypeDef>(def: D): ContentRow<D>[];
  /**
   * While a game file is checked for import (B4.8b), the translations of a locale as the
   * import leaves them (the file's); a check of text reads these, not `ctx.strings`.
   * Absent at a publish.
   */
  translations?(locale: string): Readonly<Record<string, string>>;
}

/** An immutable, fully migrated view of one content version. */
export interface ContentSnapshot {
  readonly versionId: number;
  all<D extends ContentTypeDef>(def: D): ReadonlyMap<string, ContentRow<D>>;
  get<D extends ContentTypeDef>(def: D, key: string | number): ContentRow<D> | undefined;
}

export interface PublishResult {
  ok: boolean;
  versionId?: number;
  issues: ValidationIssue[];
}

export interface DraftRow<T> {
  row: T;
  revision: number;
}

export interface ContentRegistry {
  register<D extends ContentTypeDef>(def: D): void;
  /** The active version. Spaces keep the snapshot they were created with. */
  snapshot(): ContentSnapshot;
  readonly activeVersion: number;
  /**
   * The drafts as they are saved now, as a snapshot of their own (B4.8b: a test play of
   * unpublished changes). Its version id is below zero and new at each call, so nothing
   * takes it for a published version. A draft that does not fit its schema is left out and
   * listed in `skipped`. Nothing is published or activated.
   */
  draftSnapshot(): Promise<{ snapshot: ContentSnapshot; skipped: ValidationIssue[] }>;
  /**
   * Writes a draft row. With expectedRevision set, a newer saved revision is a conflict.
   * `author` is the person or system making the edit (defaults to the module id).
   */
  saveDraft<D extends ContentTypeDef>(
    def: D,
    row: ContentRow<D>,
    options?: { expectedRevision?: number; author?: string },
  ): Promise<DraftRow<ContentRow<D>>>;
  /**
   * Writes many draft rows, of one type or several, in one transaction (B4.2b: a
   * spreadsheet import or a template run): all of them or none. Each names the revision it
   * was read at (0 for a new row); one that changed since is a ContentConflictError and
   * nothing is saved. Every row gets its own audit entry.
   */
  saveDrafts(
    rows: { def: ContentTypeDef; row: Record<string, unknown>; expectedRevision: number }[],
    options?: { author?: string },
  ): Promise<{ contentType: string; key: string; revision: number }[]>;
  /**
   * Writes many draft rows with no revision check, a few hundred to a statement, each row
   * replacing any draft of its key: for a seed writing a whole world at a start, where a
   * transaction a row made a first start take many minutes. Every row gets its audit entry.
   */
  writeDrafts(
    rows: { def: ContentTypeDef; row: Record<string, unknown> }[],
    options?: { author?: string },
  ): Promise<void>;
  /** With expectedRevision set, a row saved since (or already gone) is a conflict. */
  deleteDraft<D extends ContentTypeDef>(
    def: D,
    key: string | number,
    options?: { author?: string; expectedRevision?: number },
  ): Promise<void>;
  drafts<D extends ContentTypeDef>(def: D): Promise<DraftRow<ContentRow<D>>[]>;
  /** One draft row, or undefined when there is none. */
  draft<D extends ContentTypeDef>(
    def: D,
    key: string | number,
  ): Promise<DraftRow<ContentRow<D>> | undefined>;
  /** Every registered content type. */
  types(): ContentTypeInfo[];
  /** The content audit table, newest first (design 2.26.8, review C3). */
  audit(filter?: {
    contentType?: string;
    key?: string;
    author?: string;
    /** Entries older than this id, to page back. */
    beforeId?: number;
    limit?: number;
  }): Promise<ContentAuditEntry[]>;
  /** Registers a check that runs over every draft at publish (for example condition references). */
  addValidator(name: string, validate: (ctx: ValidationContext) => void): void;
  /**
   * Runs every check publish runs over the drafts. With `with`, those rows are checked as if
   * they were saved (a dry run, B4.2b): each takes the place of its key's draft, or adds one.
   */
  validate(options?: {
    with?: { def: ContentTypeDef; row: Record<string, unknown> }[];
  }): Promise<ValidationIssue[]>;
  publish(options: { author: string; note?: string }): Promise<PublishResult>;
  /**
   * Publishes only the named draft rows (E12: an update's own rows): the new version is the
   * active one with those drafts put in, every other draft stays a draft and is not
   * checked, and the checks run over the published game plus just those rows. A named row
   * with no draft, or a failing check, refuses the whole call and changes nothing. A named
   * row may carry `row`: that row is checked and published instead of the draft's (the
   * draft stays as it is), so an update can publish its addition on top of the live row
   * without the owner's unpublished edits of it. The base is the version the database
   * holds when the lock is taken.
   */
  publishRows(options: {
    author: string;
    note?: string;
    rows: {
      def: ContentTypeDef;
      key: string | number;
      row?: Record<string, unknown>;
      /** Takes the row out of the game (its draft must be gone already): an update's leftovers. */
      remove?: boolean;
    }[];
  }): Promise<PublishResult>;
  rollback(versionId: number, options: { author: string }): Promise<void>;
  versions(): Promise<{ id: number; createdAt: Date; author: string; note: string }[]>;
}

/** Columns every content table needs, as SQL for the module's migration. */
export const CONTENT_STANDARD_COLUMNS_SQL = `
  game_id integer NOT NULL DEFAULT 1,
  content_version_id bigint NOT NULL REFERENCES core_content_versions(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1,
  schema_version integer NOT NULL`;

/**
 * CREATE TABLE statement for a content table. `columns` is the SQL for the module's own
 * columns, including the key column.
 */
export function contentTableSql(table: string, columns: string, keyColumn: string): string {
  return `CREATE TABLE ${table} (${CONTENT_STANDARD_COLUMNS_SQL},
  ${columns.trim()},
  PRIMARY KEY (game_id, content_version_id, ${keyColumn})
);`;
}
