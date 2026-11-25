import {
  z,
  type CompiledExpression,
  type ContentTypeInfo,
  type ExprEnv,
  type ExprFunctionDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { Bulk, BulkReport, Candidate, FieldIssue } from './bulk.js';
import { describeSchema, type FieldSpec } from './schema.js';
import { getPath, setPath, specAt } from './sheet.js';
import { EditorFailure, type Editor, type EditorService } from './service.js';
import { missingTextMessage } from './strings.js';

type Row = Record<string, unknown>;

/** Formula contexts of template fields (design 2.19.1): numbers, and true or false. */
export const TEMPLATE_CONTEXT = 'editor.template';
export const TEMPLATE_FLAG_CONTEXT = 'editor.template_flag';

const VARIABLES = { level: 'number', index: 'number', count: 'number' } as const;
const FUNCTIONS: ExprFunctionDef[] = [
  // A number field of the base row, such as base(hp) or base(stats.hp).
  { name: 'base', params: ['key'], returns: 'number' },
  // The same field in the row made for the level before (the base row's at the first level).
  { name: 'prev', params: ['key'], returns: 'number' },
];

export function defineTemplateContexts(ctx: ModuleContext): void {
  for (const [name, returns] of [
    [TEMPLATE_CONTEXT, 'number'],
    [TEMPLATE_FLAG_CONTEXT, 'boolean'],
  ] as const) {
    ctx.expressions.defineContext({
      name,
      returns,
      variables: { ...VARIABLES },
      functions: FUNCTIONS,
    });
  }
}

const part = z.object({
  type: z.string().min(1).max(200),
  /** A draft row the made rows start from; `base` fields go on top of it. */
  baseKey: z.string().max(200).optional(),
  base: z.record(z.string(), z.unknown()).prefault({}),
  /**
   * Per field path: a formula for a number or a true-or-false field, or a pattern for text,
   * with formulas in braces (`slime_{level}`). The key field needs one, so each level gets
   * its own row.
   */
  fields: z.record(z.string(), z.string().max(4000)).prefault({}),
  /** Default-language text for text-key fields, as patterns: `Slime (level {level})`. */
  texts: z.record(z.string(), z.string().max(4000)).prefault({}),
  /**
   * For rows that are there already: `fields` sets only the template's fields on them and
   * keeps the rest; `replace` makes them from the base row again.
   */
  existing: z.enum(['fields', 'replace']).default('fields'),
});

/**
 * A template (B4.2b): one pattern that makes a family of rows, one per level, such as a
 * monster from level 1 to 30 with its stats from a formula of the level. Parts of other
 * types (the monster's drops, its stat rows) are made for the same levels and saved with it.
 */
/** Levels stay small whole numbers, so counting them up is exact. */
const LEVEL = z.number().int().min(-1_000_000).max(1_000_000);

export const templateSchema = z.object({
  levels: z.object({
    from: LEVEL,
    to: LEVEL,
    step: z.number().int().positive().max(1_000_000).default(1),
  }),
  parts: z.array(part).min(1).max(8),
});

export type TemplateDefinition = z.output<typeof templateSchema>;

export interface StoredTemplate {
  name: string;
  definition: unknown;
  updatedAt: Date;
}

/** Text a template writes in the default language. */
export interface TemplateText {
  key: string;
  text: string;
  status: 'new' | 'changed' | 'same';
}

type Piece = string | { source: string; compiled: CompiledExpression };

/** A pattern's text and formula pieces: `slime_{level}` is "slime_" then the formula level. */
function piecesOf(pattern: string): { pieces: string[]; formulas: string[] } | { error: string } {
  const pieces: string[] = [];
  const formulas: string[] = [];
  let i = 0;
  let text = '';
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '{') {
      const end = pattern.indexOf('}', i);
      if (end < 0) return { error: 'a { has no }' };
      pieces.push(text);
      formulas.push(pattern.slice(i + 1, end));
      text = '';
      i = end + 1;
    } else if (ch === '}') {
      return { error: 'a } has no {' };
    } else {
      text += ch;
      i++;
    }
  }
  pieces.push(text);
  return { pieces, formulas };
}

const asNumber = (v: unknown): number =>
  typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0;

const formatNumber = (n: number): string =>
  Number.isInteger(n) ? String(n) : String(Math.round(n * 1e6) / 1e6);

/**
 * Templates (B4.2b): makes the rows of a template, previews them through the same checks a
 * sheet import has, and saves them in one transaction. Formulas run in the kernel's
 * expression engine (design 2.19.1) with the level, its index and the count as variables.
 * Saved templates are editor working data (`editor_templates`), never game content.
 */
export class Templates {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly editor: EditorService,
    private readonly bulk: Bulk,
    private readonly maxRows: () => number,
  ) {}

  async list(): Promise<StoredTemplate[]> {
    const rows = await this.ctx.db.query<{ name: string; definition: unknown; updated_at: Date }>(
      `SELECT name, definition, updated_at FROM editor_templates WHERE game_id = $1 ORDER BY name`,
      [this.ctx.gameId],
    );
    return rows.map((r) => ({ name: r.name, definition: r.definition, updatedAt: r.updated_at }));
  }

  async save(name: string, definition: TemplateDefinition): Promise<StoredTemplate> {
    const [row] = await this.ctx.db.query<{ updated_at: Date }>(
      `INSERT INTO editor_templates (game_id, name, definition) VALUES ($1, $2, $3)
       ON CONFLICT (game_id, name) DO UPDATE SET definition = EXCLUDED.definition, updated_at = now()
       RETURNING updated_at`,
      [this.ctx.gameId, name, JSON.stringify(definition)],
    );
    return { name, definition, updatedAt: row!.updated_at };
  }

  async remove(name: string): Promise<boolean> {
    const rows = await this.ctx.db.query(
      'DELETE FROM editor_templates WHERE game_id = $1 AND name = $2 RETURNING name',
      [this.ctx.gameId, name],
    );
    return rows.length > 0;
  }

  /**
   * The rows a template makes, ready for Bulk. `expect` holds the revision each row was
   * previewed at (`<type>/<key>`); without it, the revision now.
   */
  async plan(
    definition: TemplateDefinition,
    expect?: Record<string, number>,
  ): Promise<{ candidates: Candidate[]; errors: BulkReport['errors']; texts: TemplateText[] }> {
    const errors: BulkReport['errors'] = [];
    const { from, to, step } = definition.levels;
    const levels: number[] = [];
    if (to < from) errors.push({ message: 'the last level is lower than the first' });
    else {
      const count = Math.floor((to - from) / step) + 1;
      if (count * definition.parts.length > this.maxRows()) {
        errors.push({
          message: `a template makes at most ${this.maxRows()} rows; this one makes ${count * definition.parts.length}`,
        });
      } else for (let i = 0; i < count; i++) levels.push(from + i * step);
    }
    const candidates: Candidate[] = [];
    const texts: TemplateText[] = [];
    const strings = this.ctx.strings.translations(this.ctx.strings.defaultLocale);
    for (const [n, p] of definition.parts.entries()) {
      const info = this.editor.type(p.type);
      const where = definition.parts.length > 1 ? `part ${n + 1} (${info.id})` : info.id;
      const made = await this.part(info, p, levels, where, errors, expect);
      if (!made) continue;
      candidates.push(...made.candidates);
      for (const t of made.texts) {
        const now = strings[t.key];
        texts.push({
          ...t,
          status: now === undefined ? 'new' : now === t.text ? 'same' : 'changed',
        });
      }
    }
    return { candidates: errors.length > 0 ? [] : candidates, errors, texts };
  }

  private async part(
    info: ContentTypeInfo,
    p: TemplateDefinition['parts'][number],
    levels: number[],
    where: string,
    errors: BulkReport['errors'],
    expect?: Record<string, number>,
  ): Promise<{ candidates: Candidate[]; texts: Omit<TemplateText, 'status'>[] } | null> {
    const spec = describeSchema(info.def.schema);
    const before = errors.length;
    const fail = (column: string, message: string) =>
      errors.push({ column: `${where} ${column}`.trim(), message });

    let base: Row = {};
    if (p.baseKey !== undefined) {
      const draft = await this.ctx.content.draft(info.def, p.baseKey);
      if (!draft) fail('', `there is no row ${p.baseKey} to start from`);
      else base = structuredClone(draft.row as Row);
    }
    for (const [k, v] of Object.entries(p.base)) base[k] = structuredClone(v);

    /** Compiles a formula, or notes why it does not compile. */
    const compile = (source: string, context: string, column: string) => {
      const problems = this.ctx.expressions.check(source, context);
      if (problems.length > 0) {
        for (const e of problems) fail(column, `${e.message} (at character ${e.position + 1})`);
        return null;
      }
      const compiled = this.ctx.expressions.compile(source, context);
      for (const fn of ['base', 'prev']) {
        for (const key of compiled.keys[fn] ?? []) {
          const s = specAt(spec, key);
          if (s?.kind !== 'number' && s?.kind !== 'boolean') {
            fail(column, `${fn}(${key}): ${info.id} has no number field ${key}`);
          }
        }
      }
      return compiled;
    };
    const pattern = (source: string, column: string): Piece[] | null => {
      const read = piecesOf(source);
      if ('error' in read) {
        fail(column, read.error);
        return null;
      }
      const out: Piece[] = [];
      for (const [i, text] of read.pieces.entries()) {
        if (text !== '') out.push(text);
        const f = read.formulas[i];
        if (f === undefined) continue;
        const compiled = compile(f, TEMPLATE_CONTEXT, column);
        if (!compiled) return null;
        out.push({ source: f, compiled });
      }
      return out;
    };

    type Field = { path: string; spec: FieldSpec } & (
      { kind: 'number' | 'flag'; compiled: CompiledExpression } | { kind: 'text'; pieces: Piece[] }
    );
    const fields: Field[] = [];
    for (const [path, source] of Object.entries(p.fields)) {
      const s = specAt(spec, path);
      if (!s) {
        fail(path, `${info.id} has no field ${path}`);
        continue;
      }
      if (s.kind === 'number') {
        const compiled = compile(source, TEMPLATE_CONTEXT, path);
        if (compiled) fields.push({ path, spec: s, kind: 'number', compiled });
      } else if (s.kind === 'boolean') {
        const compiled = compile(source, TEMPLATE_FLAG_CONTEXT, path);
        if (compiled) fields.push({ path, spec: s, kind: 'flag', compiled });
      } else if (s.kind === 'string' || s.kind === 'enum' || s.kind === 'literal') {
        const pieces = pattern(source, path);
        if (pieces) fields.push({ path, spec: s, kind: 'text', pieces });
      } else fail(path, 'only number, true-or-false and text fields take a formula');
    }
    const textFields: { path: string; pieces: Piece[] }[] = [];
    for (const [path, source] of Object.entries(p.texts)) {
      const s = specAt(spec, path);
      if (s?.kind !== 'string' || !s.text) {
        fail(path, `${path} is not a text field (a string key) of ${info.id}`);
        continue;
      }
      const pieces = pattern(source, path);
      if (pieces) textFields.push({ path, pieces });
    }
    if (levels.length > 1 && !(info.key in p.fields)) {
      fail(
        info.key,
        `give the key field a formula or a pattern, or every level makes the same row`,
      );
    }
    if (errors.length > before) return null;

    const drafts = new Map(
      (await this.ctx.content.drafts(info.def)).map((d) => [String((d.row as Row)[info.key]), d]),
    );
    // The key first, so a row that is there already can be the start.
    const order = [...fields].sort(
      (a, b) => Number(b.path === info.key) - Number(a.path === info.key),
    );
    const candidates: Candidate[] = [];
    const texts: Omit<TemplateText, 'status'>[] = [];
    let prev: Row = base;
    for (const [index, level] of levels.entries()) {
      const issues: FieldIssue[] = [];
      // A field the row leaves out reads as its default.
      const read = (row: Row, k: string) => asNumber(getPath(row, k) ?? specAt(spec, k)?.default);
      const env: ExprEnv = {
        variables: { level, index, count: levels.length },
        functions: {
          base: (k) => read(base, String(k)),
          prev: (k) => read(prev, String(k)),
        },
      };
      const run = (f: Field): unknown => {
        if (f.kind === 'text') {
          return f.pieces
            .map((piece) =>
              typeof piece === 'string' ? piece : formatNumber(piece.compiled.evaluateNumber(env)),
            )
            .join('');
        }
        if (f.kind === 'flag') return f.compiled.evaluate(env) === true;
        let n = f.compiled.evaluateNumber(env);
        if (!Number.isFinite(n)) throw new Error('the formula gives no finite number');
        if (f.spec.kind === 'number') {
          if (f.spec.step) n = Math.round(n / f.spec.step) * f.spec.step;
          if (f.spec.int) n = Math.round(n);
        }
        return n;
      };
      let row: Row = structuredClone(base);
      for (const f of order) {
        let value: unknown;
        try {
          value = run(f);
        } catch (err) {
          issues.push({ path: f.path, message: err instanceof Error ? err.message : String(err) });
          continue;
        }
        if (f.path === info.key) {
          const existing = drafts.get(String(value));
          if (existing && p.existing === 'fields') row = structuredClone(existing.row as Row);
        }
        setPath(row, f.path, value);
      }
      for (const t of textFields) {
        const key = getPath(row, t.path);
        if (typeof key !== 'string' || key === '') continue;
        try {
          const text = t.pieces
            .map((piece) =>
              typeof piece === 'string' ? piece : formatNumber(piece.compiled.evaluateNumber(env)),
            )
            .join('');
          texts.push({ key, text });
        } catch (err) {
          issues.push({ path: t.path, message: err instanceof Error ? err.message : String(err) });
        }
      }
      const key = String(row[info.key]);
      const id = `${info.id}/${key}`;
      candidates.push({
        info,
        line: level,
        row,
        revision: expect ? (expect[id] ?? 0) : (drafts.get(key)?.revision ?? 0),
        issues,
      });
      prev = row;
    }
    // One string key with a different text per level: the text field needs a pattern too.
    const textOf = new Map<string, string>();
    for (const t of texts) {
      const was = textOf.get(t.key);
      if (was !== undefined && was !== t.text) {
        fail(t.key, `every level names the string key ${t.key}: give its field a pattern too`);
        return null;
      }
      textOf.set(t.key, t.text);
    }
    return { candidates, texts: [...textOf].map(([key, text]) => ({ key, text })) };
  }

  /** The rows a template would make, checked, and the revision of each to run it with. */
  async preview(
    who: Editor,
    definition: TemplateDefinition,
  ): Promise<BulkReport & { texts: TemplateText[]; revisions: Record<string, number> }> {
    const { candidates, errors, texts } = await this.plan(definition);
    const { report } = await this.bulk.check(who, candidates, errors, { rows: true });
    this.dropWrittenTexts(report, texts);
    return { ...report, texts, revisions: revisionsOf(report) };
  }

  /** Makes and saves the rows, all or none, then writes their default-language text. */
  async run(
    who: Editor,
    definition: TemplateDefinition,
    expect: Record<string, number>,
  ): Promise<BulkReport & { texts: TemplateText[] }> {
    const { candidates, errors, texts } = await this.plan(definition, expect);
    const types = [...new Set(definition.parts.map((p) => p.type))].join(', ');
    let report: BulkReport;
    try {
      report = await this.bulk.commit(
        who,
        candidates,
        errors,
        { action: 'template', target: types, data: { levels: definition.levels } },
        { rows: true },
      );
    } catch (err) {
      if (err instanceof EditorFailure)
        this.dropWrittenTexts(err.body as unknown as BulkReport, texts);
      throw err;
    }
    const locale = this.ctx.strings.defaultLocale;
    for (const t of texts) {
      if (t.status !== 'same') await this.ctx.strings.setTranslation(t.key, locale, t.text);
    }
    this.dropWrittenTexts(report, texts);
    return { ...report, texts };
  }

  /** The publish check's "no default text" warning, for text the template writes itself. */
  private dropWrittenTexts(report: BulkReport, texts: TemplateText[]): void {
    if (!report.rows || texts.length === 0) return;
    const locale = this.ctx.strings.defaultLocale;
    const written = new Map<string, Set<string>>();
    for (const r of report.rows) {
      let messages = written.get(r.type);
      if (!messages) {
        messages = new Set(texts.map((t) => missingTextMessage(r.type, t.key, locale)));
        written.set(r.type, messages);
      }
      r.checks = r.checks.filter((c) => !messages.has(c.message));
    }
  }
}

function revisionsOf(report: BulkReport): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of report.rows) {
    if (r.key === null) continue;
    out[`${r.type}/${r.key}`] =
      r.status === 'conflict' ? (r.theirs?.revision ?? r.revision) : r.revision;
  }
  return out;
}
