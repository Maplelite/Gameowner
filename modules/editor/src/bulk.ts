import {
  ContentConflictError,
  type ContentTypeDef,
  type ContentTypeInfo,
  type ModuleContext,
  type ValidationIssue,
} from '@mmorpg/sdk';
import { formulasOf } from './formulas.js';
import { canonical, EditorFailure, toJson, type Editor } from './service.js';
import type { Lease, Leases } from './leases.js';

type Row = Record<string, unknown>;

export interface FieldIssue {
  path: string;
  message: string;
}

/**
 * What a row of a sheet or a template run does: `new`, `changed` and `same` save (same is
 * skipped); `invalid`, `conflict`, `leased` and `lease_required` stop the whole save.
 */
export type RowStatus =
  'new' | 'changed' | 'same' | 'invalid' | 'conflict' | 'leased' | 'lease_required';

const REFUSED: RowStatus[] = ['invalid', 'conflict', 'leased', 'lease_required'];

export interface RowReport {
  /** The file line, or the row's place in a grid or a template run. */
  line: number;
  type: string;
  key: string | null;
  status: RowStatus;
  /** The draft revision it was read at; after a save, the revision saved. */
  revision: number;
  /** Field errors: the schema, cell text, formula fields, duplicate keys. */
  issues: FieldIssue[];
  /** What publish's checks would say about the row (rules across rows, missing text). */
  checks: { severity: 'error' | 'warning'; message: string }[];
  /** A conflict: the revision saved now, and who saved it. */
  theirs?: { revision: number; author: string | null; at: Date | null };
  /** A lease refusal: the resource, and who holds it (423) or nobody (428). */
  resource?: string;
  holder?: string;
  /** The row as it would be saved, for a template's preview. */
  row?: Row;
}

export interface BulkReport {
  /** Nothing stops a save. */
  ok: boolean;
  saved: boolean;
  /** Problems with the whole sheet or template, such as an unknown column. */
  errors: { message: string; column?: string; line?: number }[];
  rows: RowReport[];
  summary: { rows: number; new: number; changed: number; same: number; refused: number };
  /** New publish problems this would cause on rows it does not hold. */
  elsewhere: ValidationIssue[];
}

/** A row read from a sheet or made by a template, before any check. */
export interface Candidate {
  info: ContentTypeInfo;
  line: number;
  /** Null when nothing of it could be read. */
  row: Row | null;
  revision: number;
  /** Problems found while reading it (cell text). */
  issues: FieldIssue[];
}

interface Save {
  def: ContentTypeDef;
  row: Row;
  expectedRevision: number;
}

const issueId = (i: ValidationIssue) =>
  `${i.severity}|${i.contentType ?? ''}|${i.key ?? ''}|${i.message}`;

/**
 * Bulk saves (B4.2b): every row of a sheet or a template run is checked before anything is
 * saved, the way a single save checks one row (the type's schema, the revision it was read
 * at, its edit lock), plus formula fields and keys listed twice. Publish's own checks run
 * over the drafts as they would be, so the report shows what publish will say. Then all the
 * rows save in one transaction, or none do.
 */
export class Bulk {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly leases: Leases,
  ) {}

  /** Checks rows without saving anything: the dry run. */
  async check(
    who: Editor,
    candidates: Candidate[],
    errors: BulkReport['errors'] = [],
    options: { rows?: boolean } = {},
  ): Promise<{ report: BulkReport; saves: Save[] }> {
    const drafts = new Map<string, Map<string, { row: Row; revision: number }>>();
    for (const c of candidates) {
      if (drafts.has(c.info.id)) continue;
      const rows = await this.ctx.content.drafts(c.info.def);
      drafts.set(
        c.info.id,
        new Map(
          rows.map((d) => [
            String((d.row as Row)[c.info.key]),
            d as { row: Row; revision: number },
          ]),
        ),
      );
    }
    const leaseCache = new Map<string, Lease | undefined>();
    const leaseOf = async (resource: string) => {
      if (!leaseCache.has(resource)) leaseCache.set(resource, await this.leases.current(resource));
      return leaseCache.get(resource);
    };

    const reports: RowReport[] = [];
    const parsed: (Row | null)[] = [];
    /** The lines each key is on, to find keys listed twice. */
    const linesOf = new Map<string, number[]>();
    for (const c of candidates) {
      const report: RowReport = {
        line: c.line,
        type: c.info.id,
        key: null,
        status: 'invalid',
        revision: c.revision,
        issues: [...c.issues],
        checks: [],
      };
      reports.push(report);
      let row: Row | null = null;
      if (c.row) {
        const result = c.info.def.schema.safeParse(c.row);
        if (result.success) row = result.data as Row;
        else {
          for (const i of result.error.issues) {
            const path = i.path.join('.');
            // A cell that could not be read is missing here: say so once.
            if (!report.issues.some((x) => x.path === path)) {
              report.issues.push({ path, message: i.message });
            }
          }
        }
        const key = (row ?? c.row)[c.info.key];
        if (key !== undefined && key !== null && key !== '') report.key = String(key);
      }
      if (row) {
        for (const f of formulasOf(c.info.def.schema, row)) {
          if (!this.ctx.expressions.hasContext(f.context)) continue;
          for (const e of this.ctx.expressions.check(f.source, f.context)) {
            report.issues.push({
              path: f.path,
              message: `formula: ${e.message} (at character ${e.position + 1})`,
            });
          }
        }
      }
      if (report.key !== null) {
        const id = `${c.info.id}/${report.key}`;
        linesOf.set(id, [...(linesOf.get(id) ?? []), c.line]);
      }
      parsed.push(row);
    }
    // A key listed twice is an error on every row that lists it.
    for (const [n, report] of reports.entries()) {
      const lines = report.key === null ? undefined : linesOf.get(`${report.type}/${report.key}`);
      if (lines && lines.length > 1) {
        report.issues.push({
          path: candidates[n]!.info.key,
          message: `the key ${report.key} is listed more than once (at ${lines.join(', ')})`,
        });
      }
    }

    const saves: Save[] = [];
    const dryRun: { def: ContentTypeDef; row: Row }[] = [];
    for (const [n, c] of candidates.entries()) {
      const report = reports[n]!;
      const row = parsed[n];
      if (!row || report.issues.length > 0) continue;
      const key = report.key!;
      const draft = drafts.get(c.info.id)!.get(key);
      if (options.rows) report.row = toJson(row);
      if (draft && canonical(draft.row) === canonical(row)) {
        report.status = 'same';
        report.revision = draft.revision;
        continue;
      }
      dryRun.push({ def: c.info.def, row });
      const now = draft?.revision ?? 0;
      if (now !== c.revision) {
        const [last] = await this.ctx.content.audit({ contentType: c.info.id, key, limit: 1 });
        report.status = 'conflict';
        report.theirs = { revision: now, author: last?.author ?? null, at: last?.at ?? null };
        continue;
      }
      report.status = draft ? 'changed' : 'new';
      const lease = c.info.def.lease;
      if (lease) {
        const resources = new Set([
          lease(row as never),
          ...(draft ? [lease(draft.row as never)] : []),
        ]);
        for (const resource of resources) {
          const held = await leaseOf(resource);
          if (held?.holderId === who.id) continue;
          report.status = held ? 'leased' : 'lease_required';
          report.resource = resource;
          if (held) report.holder = held.holderName;
          break;
        }
      }
      if (report.status === 'new' || report.status === 'changed') {
        saves.push({ def: c.info.def, row, expectedRevision: c.revision });
      }
    }

    // Publish's checks over the drafts as they would be, and as they are, to tell which
    // problems are new elsewhere.
    const elsewhere: ValidationIssue[] = [];
    if (candidates.length > 0) {
      const after = await this.ctx.content.validate({ with: dryRun });
      const before =
        dryRun.length > 0 ? new Set((await this.ctx.content.validate()).map(issueId)) : null;
      const byRow = new Map(reports.map((r) => [`${r.type}/${r.key}`, r]));
      for (const issue of after) {
        const report =
          issue.key !== undefined ? byRow.get(`${issue.contentType}/${issue.key}`) : undefined;
        if (report) {
          // An invalid row was not checked: what publish says is about the draft it would replace.
          if (report.status !== 'invalid') {
            report.checks.push({ severity: issue.severity, message: issue.message });
          }
        } else if (before && !before.has(issueId(issue))) elsewhere.push(issue);
      }
    }

    const count = (s: RowStatus) => reports.filter((r) => r.status === s).length;
    const refused = reports.filter((r) => REFUSED.includes(r.status)).length;
    return {
      report: {
        ok: errors.length === 0 && refused === 0,
        saved: false,
        errors,
        rows: reports,
        summary: {
          rows: reports.length,
          new: count('new'),
          changed: count('changed'),
          same: count('same'),
          refused,
        },
        elsewhere,
      },
      saves,
    };
  }

  /**
   * Checks the rows and, when nothing stops it, saves them all in one transaction. A refused
   * save answers 422 `not_saved` with the report; a row changed between the check and the
   * save answers 409 `conflict` with a fresh report, and nothing is saved either way.
   */
  async commit(
    who: Editor,
    candidates: Candidate[],
    errors: BulkReport['errors'],
    /** The audit log entry; the kernel puts `editor.` before the action. */
    audit: { action: string; target: string; data?: Record<string, unknown> },
    options: { rows?: boolean } = {},
  ): Promise<BulkReport> {
    const { report, saves } = await this.check(who, candidates, errors, options);
    if (!report.ok) throw new EditorFailure(422, 'not_saved', { ...report });
    let saved: { contentType: string; key: string; revision: number }[];
    try {
      saved = await this.ctx.content.saveDrafts(saves, { author: who.name });
    } catch (err) {
      if (!(err instanceof ContentConflictError)) throw err;
      const again = await this.check(who, candidates, errors, options);
      throw new EditorFailure(409, 'conflict', { ...again.report });
    }
    const revisions = new Map(saved.map((s) => [`${s.contentType}/${s.key}`, s.revision]));
    for (const r of report.rows) {
      const revision = revisions.get(`${r.type}/${r.key}`);
      if (revision !== undefined) r.revision = revision;
    }
    await this.ctx.audit.write({
      actor: who.name,
      action: audit.action,
      target: audit.target,
      data: {
        ...audit.data,
        new: report.summary.new,
        changed: report.summary.changed,
        same: report.summary.same,
      },
    });
    return { ...report, saved: true };
  }
}
