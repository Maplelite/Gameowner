import {
  ContentConflictError,
  type ContentAuditEntry,
  type ContentTypeInfo,
  type HttpSession,
  type ModuleContext,
  type PublishResult,
  type ValidationIssue,
} from '@mmorpg/sdk';
import { Leases, type Lease } from './leases.js';
import { settingsSchema } from './settings.js';

type Row = Record<string, unknown>;

/** Who is editing: the signed-in account and how others see them. */
export interface Editor {
  id: number;
  name: string;
}

export function editorOf(session: HttpSession): Editor {
  return { id: session.accountId, name: session.name ?? `account ${session.accountId}` };
}

/** A refused editor request, with the HTTP status the route answers. */
export class EditorFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export interface RowChange {
  contentType: string;
  key: string;
  change: 'added' | 'changed' | 'removed';
  /** The last edit's author and time, from the audit table. */
  author: string | null;
  at: Date | null;
}

/** Bytes become base64 text in JSON, which the content schemas accept back (map chunks). */
/** How long one diff answers every editor (see EditorService.diff). */
export const DIFF_FRESH_MS = 60_000;

export function toJson(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v;
  }
  return out;
}

/** A stable text form of a row, to tell whether a draft differs from the live row. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.entries(v as Row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
    return v;
  });
}

/**
 * The editor API (design 21, 2.26.8) over the kernel registries; it knows no gameplay
 * module (review D3). Drafts save with the revision the editor read, so a row changed by
 * someone else since is a conflict that shows both versions. Rows of a leased type (maps)
 * save only for the holder of the lease. Publishes run one at a time (the kernel's advisory
 * lock), and every edit is in the content audit table.
 */
export class EditorService {
  readonly leases: Leases;

  constructor(private readonly ctx: ModuleContext) {
    this.leases = new Leases(ctx);
  }

  async leaseSeconds(): Promise<number> {
    return (await this.ctx.settings.get(settingsSchema)).leaseSeconds;
  }

  types(): ContentTypeInfo[] {
    return this.ctx.content.types().sort((a, b) => a.id.localeCompare(b.id));
  }

  type(id: string): ContentTypeInfo {
    const info = this.ctx.content.types().find((t) => t.id === id);
    if (!info) throw new EditorFailure(404, 'unknown_type');
    return info;
  }

  /** Every draft row of a type, with how it differs from the live version. */
  /**
   * Every draft row of a type, with how it differs from the live version. `where` keeps
   * rows whose fields equal the given values, such as `{ map: '1' }` for one map's chunks.
   */
  async rows(
    typeId: string,
    where: Record<string, string> = {},
  ): Promise<{
    rows: { key: string; row: Row; revision: number; status: 'added' | 'changed' | 'same' }[];
    removed: string[];
  }> {
    const info = this.type(typeId);
    const fields = Object.keys(info.def.schema.shape);
    const filters = Object.entries(where).filter(([field]) => fields.includes(field));
    const matches = (row: Row) => filters.every(([field, value]) => String(row[field]) === value);
    const live = new Map(
      [...this.ctx.content.snapshot().all(info.def)].filter(([, row]) => matches(row as Row)),
    );
    const drafts = (await this.ctx.content.drafts(info.def)).filter((d) => matches(d.row as Row));
    const keys = new Set<string>();
    const rows = drafts.map(({ row, revision }) => {
      const key = String((row as Row)[info.key]);
      keys.add(key);
      const was = live.get(key);
      const status: 'added' | 'changed' | 'same' = !was
        ? 'added'
        : canonical(was) === canonical(row)
          ? 'same'
          : 'changed';
      return { key, row: toJson(row as Row), revision, status };
    });
    return { rows, removed: [...live.keys()].filter((k) => !keys.has(k)) };
  }

  async row(
    typeId: string,
    key: string,
  ): Promise<{ row: Row | null; revision: number; live: Row | null; lease: Lease | null }> {
    const info = this.type(typeId);
    const draft = await this.ctx.content.draft(info.def, key);
    const live = this.ctx.content.snapshot().get(info.def, key);
    const resource = draft && info.def.lease?.(draft.row as never);
    return {
      row: draft ? toJson(draft.row as Row) : null,
      revision: draft?.revision ?? 0,
      live: live ? toJson(live as Row) : null,
      lease: (resource && (await this.leases.current(resource))) || null,
    };
  }

  /** The lease resources a save or delete of this row touches, before and after. */
  private async checkLeases(info: ContentTypeInfo, editor: Editor, rows: Row[]): Promise<void> {
    if (!info.def.lease) return;
    for (const resource of new Set(rows.map((r) => info.def.lease!(r as never)))) {
      const lease = await this.leases.current(resource);
      if (lease?.holderId === editor.id) continue;
      throw lease
        ? new EditorFailure(423, 'leased', { resource, lease })
        : new EditorFailure(428, 'lease_required', { resource });
    }
  }

  /** The conflict body: the row as it is now, and who changed it last. */
  private async conflict(info: ContentTypeInfo, key: string, yours: unknown): Promise<never> {
    const theirs = await this.ctx.content.draft(info.def, key);
    const [last] = await this.ctx.content.audit({ contentType: info.id, key, limit: 1 });
    throw new EditorFailure(409, 'conflict', {
      yours,
      theirs: theirs ? { row: toJson(theirs.row as Row), revision: theirs.revision } : null,
      changedBy: last ? { author: last.author, action: last.action, at: last.at } : null,
    });
  }

  /** Saves a draft row the editor read at `revision` (0 for a new row). */
  async save(
    editor: Editor,
    typeId: string,
    key: string,
    input: { row?: unknown; revision: number },
  ): Promise<{ row: Row; revision: number }> {
    const info = this.type(typeId);
    const parsed = info.def.schema.safeParse(input.row);
    if (!parsed.success) {
      throw new EditorFailure(400, 'invalid', {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const row = parsed.data as Row;
    if (String(row[info.key]) !== key) throw new EditorFailure(400, 'key_mismatch');
    const before = await this.ctx.content.draft(info.def, key);
    await this.checkLeases(info, editor, before ? [before.row as Row, row] : [row]);
    try {
      const saved = await this.ctx.content.saveDraft(info.def, row as never, {
        expectedRevision: input.revision,
        author: editor.name,
      });
      return { row: toJson(saved.row as Row), revision: saved.revision };
    } catch (err) {
      if (err instanceof ContentConflictError) return this.conflict(info, key, input.row);
      throw err;
    }
  }

  /**
   * Saves many rows of one type (a map's changed chunks), one after another. Each answers
   * on its own: a conflict or a refused lease on one row does not stop the others.
   */
  async saveMany(
    editor: Editor,
    typeId: string,
    rows: { row?: unknown; revision: number }[],
  ): Promise<{
    ok: boolean;
    results: (
      | { key: string; ok: true; revision: number }
      | { key: string; ok: false; error: string; [k: string]: unknown }
    )[];
  }> {
    const info = this.type(typeId);
    const results = [];
    for (const input of rows) {
      const key = String((input.row as Row | undefined)?.[info.key] ?? '');
      try {
        const saved = await this.save(editor, typeId, key, input);
        results.push({ key, ok: true as const, revision: saved.revision });
      } catch (err) {
        if (!(err instanceof EditorFailure)) throw err;
        results.push({ key, ok: false as const, error: err.code, ...err.body });
      }
    }
    return { ok: results.every((r) => r.ok), results };
  }

  async remove(editor: Editor, typeId: string, key: string, revision: number): Promise<void> {
    const info = this.type(typeId);
    const before = await this.ctx.content.draft(info.def, key);
    if (before) await this.checkLeases(info, editor, [before.row as Row]);
    try {
      await this.ctx.content.deleteDraft(info.def, key, {
        author: editor.name,
        expectedRevision: revision,
      });
    } catch (err) {
      if (err instanceof ContentConflictError) return this.conflict(info, key, null);
      throw err;
    }
  }

  validate(): Promise<ValidationIssue[]> {
    return this.ctx.content.validate();
  }

  /** The last diff and when it was asked for (21 November: every open editor asked every 5 s). */
  private lastDiff: { at: number; result: Promise<RowChange[]> } | null = null;

  /**
   * What a publish would change, row by row, with the author and time of each change. Walking
   * every row is heavy (34,000 rows kept one core busy on the live server), so callers within
   * DIFF_FRESH_MS share one answer, and a save, publish or discard asks again (forgetDiff).
   */
  diff(): Promise<RowChange[]> {
    const now = Date.now();
    if (this.lastDiff && now - this.lastDiff.at < DIFF_FRESH_MS) return this.lastDiff.result;
    const result = this.computeDiff();
    this.lastDiff = { at: now, result };
    result.catch(() => {
      if (this.lastDiff?.result === result) this.lastDiff = null;
    });
    return result;
  }

  /** After a change to drafts or the live content: the next diff is worked out again. */
  forgetDiff(): void {
    this.lastDiff = null;
  }

  private async computeDiff(): Promise<RowChange[]> {
    const changes: RowChange[] = [];
    for (const info of this.types()) {
      const { rows, removed } = await this.rows(info.id);
      const changed = [
        ...rows
          .filter((r) => r.status !== 'same')
          .map((r) => ({ key: r.key, change: r.status as 'added' | 'changed' })),
        ...removed.map((key) => ({ key, change: 'removed' as const })),
      ];
      if (changed.length === 0) continue;
      // The newest audit entry of each changed row; a big import pushes older ones back, so
      // this pages back until every row is found (or 20 pages are read).
      const last = new Map<string, ContentAuditEntry>();
      const wanted = new Set(changed.map((c) => c.key));
      let beforeId: number | undefined;
      for (let page = 0; page < 20 && last.size < wanted.size; page++) {
        const entries = await this.ctx.content.audit({
          contentType: info.id,
          beforeId,
          limit: 1000,
        });
        for (const e of entries) if (wanted.has(e.key) && !last.has(e.key)) last.set(e.key, e);
        if (entries.length < 1000) break;
        beforeId = entries[entries.length - 1]!.id;
      }
      for (const c of changed) {
        const e = last.get(c.key);
        changes.push({
          contentType: info.id,
          key: c.key,
          change: c.change,
          author: e?.author ?? null,
          at: e?.at ?? null,
        });
      }
    }
    return changes;
  }

  publish(editor: Editor, note: string): Promise<PublishResult> {
    return this.ctx.content.publish({ author: editor.name, note });
  }

  async rollback(editor: Editor, versionId: number): Promise<void> {
    try {
      await this.ctx.content.rollback(versionId, { author: editor.name });
    } catch (err) {
      throw new EditorFailure(409, 'rollback_refused', { message: (err as Error).message });
    }
  }
}
