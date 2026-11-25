import type { ContentTypeInfo, ModuleContext } from '@mmorpg/sdk';
import type { BulkReport, Candidate, FieldIssue } from './bulk.js';
import { CsvError, readCsv, writeCsv, type CsvRow } from './csv.js';
import { describeSchema, type FieldSpec } from './schema.js';
import {
  cellsOf,
  getPath,
  guardCell,
  looseValueOf,
  READ_KEY,
  REVISION,
  SCHEMA,
  setPath,
  sheetColumns,
  unguardCell,
  unsheetable,
  valueOf,
  type Column,
} from './sheet.js';
import { canonical, EditorFailure, type EditorService } from './service.js';

type Row = Record<string, unknown>;

/** A sheet as the grid shows it: the columns, and every draft row as cell text. */
export interface SheetView {
  id: string;
  key: string;
  schemaVersion: number;
  leased: boolean;
  columns: Column[];
  rows: { key: string; revision: number; status: 'added' | 'changed' | 'same'; cells: string[] }[];
  removed: string[];
}

/** Cells to read: a header and rows, from a CSV file or from the grid. */
export interface SheetInput {
  header: string[];
  rows: CsvRow[];
  /** From a file: text cells may carry the apostrophe that keeps spreadsheets from running them. */
  guarded: boolean;
}

/**
 * The spreadsheet view and its files (B4.2b): any content type as a grid of cell text,
 * exported and imported as CSV. The columns come from the type's schema, so no type needs
 * code of its own (review D3). Cells read back into rows here; the rows are checked and saved
 * by Bulk, the same way for a file and for the grid.
 */
export class Sheets {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly editor: EditorService,
  ) {}

  /** A type's columns; types with map layers (bytes) or secrets have no sheet. */
  columns(info: ContentTypeInfo): Column[] {
    const spec = describeSchema(info.def.schema) as Extract<FieldSpec, { kind: 'object' }>;
    const blocked = unsheetable(spec);
    if (blocked.length > 0) {
      throw new EditorFailure(400, 'no_sheet', { fields: blocked });
    }
    return sheetColumns(spec, info.key);
  }

  async view(typeId: string): Promise<SheetView> {
    const info = this.editor.type(typeId);
    const columns = this.columns(info);
    const { rows, removed } = await this.editor.rows(typeId);
    return {
      id: info.id,
      key: info.key,
      schemaVersion: info.schemaVersion,
      leased: Boolean(info.def.lease),
      columns,
      rows: rows.map((r) => ({
        key: r.key,
        revision: r.revision,
        status: r.status,
        cells: cellsOf(r.row, columns),
      })),
      removed,
    };
  }

  /** The draft rows as a CSV file, with the key and revision each was read at, and the schema version. */
  async csv(typeId: string): Promise<string> {
    const view = await this.view(typeId);
    return writeCsv([
      [...view.columns.map((c) => c.path), READ_KEY, REVISION, SCHEMA],
      ...view.rows.map((r) => [
        ...r.cells.map((cell, i) => (isTextColumn(view.columns[i]!) ? guardCell(cell) : cell)),
        guardCell(r.key),
        String(r.revision),
        String(view.schemaVersion),
      ]),
    ]);
  }

  /** Reads CSV text, or answers why it cannot be read. */
  parse(text: string, maxRows: number): { input: SheetInput | null; errors: BulkReport['errors'] } {
    try {
      const { header, rows } = readCsv(text, { maxRows, maxColumns: 1000 });
      return { input: { header, rows, guarded: true }, errors: [] };
    } catch (err) {
      if (!(err instanceof CsvError)) throw err;
      return { input: null, errors: [{ message: err.message, line: err.line }] };
    }
  }

  /**
   * The rows a sheet holds, ready for Bulk. A cell left blank takes the field's default (or
   * none); a column the sheet leaves out keeps the row's draft value, so a sheet of a few
   * columns changes only those. `#key` and `#revision` are the key and revision the row was
   * read at (blank for a new row), and `#schema` the schema version it was written with: an
   * older row is upgraded by the type's migrations, a newer one refused.
   */
  async candidates(
    typeId: string,
    input: SheetInput,
  ): Promise<{ candidates: Candidate[]; errors: BulkReport['errors'] }> {
    const info = this.editor.type(typeId);
    const columns = this.columns(info);
    const byPath = new Map(columns.map((c) => [c.path, c]));
    let errors: BulkReport['errors'] = [];
    const unknownErrors = new Set<BulkReport['errors'][number]>();
    const used: Used[] = [];
    const seen = new Set<string>();
    input.header.forEach((name, i) => {
      if (name === '') {
        if (input.rows.some((r) => (r.cells[i] ?? '') !== '')) {
          errors.push({ column: `column ${i + 1}`, message: 'a column with cells has no name' });
        }
        used.push(null);
        return;
      }
      if (seen.has(name)) errors.push({ column: name, message: 'the column is there twice' });
      seen.add(name);
      if (name === REVISION || name === SCHEMA || name === READ_KEY) {
        used.push({ meta: name });
        return;
      }
      const column = byPath.get(name);
      if (column) used.push({ column });
      else {
        // Refused below unless a row is of an older version, which may have had the field.
        const error = { column: name, message: `${info.id} has no field ${name}` };
        errors.push(error);
        unknownErrors.add(error);
        used.push({ unknown: name });
      }
    });
    if (!seen.has(info.key)) {
      errors.push({ column: info.key, message: `the sheet needs the key column ${info.key}` });
    }

    const cellAt = (cells: string[], i: number) => {
      const raw = cells[i] ?? '';
      const u = used[i];
      // Unknown columns are an older version's fields, and may be text; so may keys.
      const text =
        u &&
        ('unknown' in u ||
          ('meta' in u && u.meta === READ_KEY) ||
          ('column' in u && isTextColumn(u.column)));
      return input.guarded && text ? unguardCell(raw) : raw;
    };
    const rows = input.rows.map((r) => ({
      ...r,
      ...this.metaOf(info, used, (i) => cellAt(r.cells, i)),
    }));
    // A column the schema does not have is fine only in rows of an older version.
    const unknown = used.flatMap((u, i) => (u && 'unknown' in u ? [{ name: u.unknown, i }] : []));
    if (rows.some((r) => r.version < info.schemaVersion)) {
      errors = errors.filter((e) => !unknownErrors.has(e));
    }
    if (errors.length > 0) return { candidates: [], errors };

    const keyColumn = byPath.get(info.key)!;
    const keyAt = used.findIndex((u) => u !== null && 'column' in u && u.column === keyColumn);
    const drafts = new Map(
      (await this.ctx.content.drafts(info.def)).map((d) => [
        String((d.row as Row)[info.key]),
        d.row as Row,
      ]),
    );
    const candidates: Candidate[] = rows.map(
      ({ line, cells, revision, version, readKey, issues }) => {
        const cell = (i: number) => cellAt(cells, i);
        if (cells.slice(input.header.length).some((c) => c !== '')) {
          issues.push({
            path: '',
            message: `the row has ${cells.length} cells and the header ${input.header.length}`,
          });
        }
        if (version > info.schemaVersion || version < 1) {
          issues.push({
            path: SCHEMA,
            message: `the row is from schema version ${version} of ${info.module}, and this server has ${info.schemaVersion}: update the server first`,
          });
          return { info, line, row: null, revision, issues };
        }
        let row: Row;
        if (version === info.schemaVersion) {
          for (const u of unknown) {
            if (cell(u.i) !== '') {
              issues.push({ path: u.name, message: `${info.id} has no field ${u.name}` });
            }
          }
          // The key first: an existing row is the start, so columns left out keep their values.
          const key = valueOf(cell(keyAt), keyColumn);
          const current = 'value' in key ? drafts.get(String(key.value)) : undefined;
          row = current ? structuredClone(current) : {};
          used.forEach((u, i) => {
            if (!u || !('column' in u)) return;
            const read = valueOf(cell(i), u.column);
            if ('error' in read) issues.push({ path: u.column.path, message: read.error });
            else if ('absent' in read) setPath(row, u.column.path, undefined, true);
            else setPath(row, u.column.path, read.value);
          });
        } else {
          const old = this.olderRow(info, columns, used, cell, version, drafts);
          if ('error' in old) {
            issues.push({ path: SCHEMA, message: old.error });
            return { info, line, row: null, revision, issues };
          }
          row = old.row;
        }
        const key = row[info.key];
        if (readKey !== null && key !== undefined && String(key) !== readKey) {
          issues.push({
            path: info.key,
            message: `the row was read as ${readKey}: a saved row's key cannot change (to make a new row, clear ${READ_KEY} and ${REVISION})`,
          });
        }
        return { info, line, row, revision, issues };
      },
    );
    return { candidates, errors };
  }

  /** A row's `#revision`, `#schema` and `#key` cells. */
  private metaOf(info: ContentTypeInfo, used: Used[], cell: (i: number) => string) {
    const issues: FieldIssue[] = [];
    let revision = 0;
    let version = info.schemaVersion;
    let readKey: string | null = null;
    used.forEach((u, i) => {
      if (!u || !('meta' in u)) return;
      const raw = cell(i);
      const text = raw.trim();
      if (text === '') return;
      if (u.meta === READ_KEY) {
        readKey = raw;
        return;
      }
      const n = Number(text);
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(n)) {
        issues.push({ path: u.meta, message: 'must be a whole number' });
      } else if (u.meta === REVISION) revision = n;
      else version = n;
    });
    return { revision, version, readKey: readKey as string | null, issues };
  }

  /**
   * A row written with an older schema version: its cells are read by their names, as the
   * current schema reads them where it can and as plain values where it cannot (a field
   * renamed or retyped since), then upgraded by the type's migrations. For a row that is
   * there already, a field keeps its draft value unless the sheet names its column or the
   * migrations made it from the sheet's cells.
   */
  private olderRow(
    info: ContentTypeInfo,
    columns: Column[],
    used: Used[],
    cell: (i: number) => string,
    version: number,
    drafts: Map<string, Row>,
  ): { row: Row } | { error: string } {
    const old: Row = {};
    const named = new Set<string>();
    used.forEach((u, i) => {
      if (!u || 'meta' in u) return;
      const path = 'column' in u ? u.column.path : u.unknown;
      named.add(path);
      const text = cell(i);
      if (text === '') return;
      const read = 'column' in u ? valueOf(text, u.column) : null;
      setPath(old, path, read && 'value' in read ? read.value : looseValueOf(text));
    });
    let migrated: Row;
    try {
      migrated = this.migrate(info, old, version);
    } catch (err) {
      return {
        error: `the migration from schema version ${version} failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const key = migrated[info.key];
    const draft = key === undefined ? undefined : drafts.get(String(key));
    if (!draft) return { row: migrated };
    // What the migrations give a row with no cells but its key: fields they fill in alone.
    let alone: Row = {};
    try {
      alone = this.migrate(info, { [info.key]: key }, version);
    } catch {
      // Every field then counts as made from the sheet.
    }
    const row = structuredClone(draft);
    for (const c of columns) {
      const value = getPath(migrated, c.path);
      if (named.has(c.path) || canonical(value) !== canonical(getPath(alone, c.path))) {
        setPath(row, c.path, structuredClone(value), value === undefined);
      }
    }
    return { row };
  }

  private migrate(info: ContentTypeInfo, row: Row, from: number): Row {
    let out = structuredClone(row);
    for (let v = from; v < info.schemaVersion; v++) out = info.def.migrations![v]!(out) as Row;
    return out;
  }
}

/** What each column of a sheet holds: a field, one of the sheet's own columns, or a name the schema does not have. */
type Used = { column: Column } | { meta: string } | { unknown: string } | null;

const isTextColumn = (c: Column) => c.spec.kind === 'string' || c.spec.kind === 'enum' || c.json;
