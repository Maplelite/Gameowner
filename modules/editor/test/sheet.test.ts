import { describe, expect, it } from 'vitest';
import { formula, ref, refsOf, secret, textKey, z } from '@mmorpg/sdk';
import { maps, portals } from '@mmorpg/module-core-world';
import {
  CsvError,
  describeSchema,
  readCsv,
  sheetColumns,
  valueOf,
  writeCsv,
  type Column,
  type FieldSpec,
} from '../src/index.js';
import { cellOf, getPath, guardCell, unguardCell, unsheetable } from '../src/sheet.js';

const limits = { maxRows: 100, maxColumns: 50 };

describe('CSV files (B4.2b)', () => {
  it('reads quotes, doubled quotes, line breaks in cells, CRLF and a byte order mark', () => {
    const text =
      '\uFEFFid,name,note\r\n1,"Slime, green","says ""hi""\r\nand more"\r\n\r\n2,Bat,\r\n';
    const { header, rows, delimiter } = readCsv(text, limits);
    expect(delimiter).toBe(',');
    expect(header).toEqual(['id', 'name', 'note']);
    expect(rows).toEqual([
      { line: 2, cells: ['1', 'Slime, green', 'says "hi"\r\nand more'] },
      // The blank line is skipped; lines count the break inside the quoted cell.
      { line: 5, cells: ['2', 'Bat', ''] },
    ]);
  });

  it('takes semicolons (Excel in many languages) and tabs (a paste from a spreadsheet)', () => {
    expect(readCsv('id;hp\n1;2,5\n', limits)).toMatchObject({
      delimiter: ';',
      rows: [{ cells: ['1', '2,5'] }],
    });
    expect(readCsv('id\thp\n1\t20\n', limits)).toMatchObject({
      delimiter: '\t',
      rows: [{ cells: ['1', '20'] }],
    });
  });

  it('refuses broken files with the line, and files over the limits', () => {
    expect(() => readCsv('id,name\n1,"open\n2,x\n', limits)).toThrow(CsvError);
    let error: unknown;
    try {
      readCsv('id,name\n1,"a"b\n', limits);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(CsvError);
    expect(error).toMatchObject({ line: 2, message: expect.stringContaining('closing quote') });
    const many = ['id', ...Array.from({ length: 101 }, (_, i) => String(i))].join('\n');
    expect(() => readCsv(many, limits)).toThrow('more than 100 rows');
    expect(() => readCsv('a,b,c\n', { maxRows: 10, maxColumns: 2 })).toThrow('more than 2 cells');
    expect(() => readCsv('', limits)).toThrow('empty');
  });

  it('writes what it reads back the same', () => {
    const rows = [
      ['id', 'text'],
      ['1', 'plain'],
      ['2', 'a, b'],
      ['3', 'say "x"'],
      ['4', 'two\nlines'],
      ['5', ' padded '],
      ['6', ''],
    ];
    const text = writeCsv(rows);
    expect(text.startsWith('\uFEFFid,text\r\n')).toBe(true);
    const back = readCsv(text, limits);
    expect([back.header, ...back.rows.map((r) => r.cells)]).toEqual(rows);
  });

  it('reads a file of a million quotes in linear time', () => {
    const text = `id,x\n1,"${'""'.repeat(500_000)}"\n`;
    const start = performance.now();
    expect(readCsv(text, limits).rows[0]!.cells[1]).toHaveLength(500_000);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

const spec = describeSchema(
  z.object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    kind: z.string().default('prop'),
    title: textKey().default(''),
    hp: z.number().int().default(10),
    speed: z.number().nullable().default(null),
    boss: z.boolean().default(false),
    rank: z.enum(['common', 'elite']).default('common'),
    note: z.string().optional(),
    formula: formula('x.y').default(''),
    nick: z.string().nullable().default('x'),
    tags: z.array(z.string()).default([]),
    stats: z.object({ str: z.number().default(1), dex: z.number().default(1) }).prefault({}),
    drop: z.object({ item: z.string() }).nullable().default(null),
  }),
) as Extract<FieldSpec, { kind: 'object' }>;
const columns = sheetColumns(spec, 'id');
const col = (path: string) => columns.find((c) => c.path === path)!;

describe('cells (B4.2b)', () => {
  it('spreads objects into columns and keeps lists and objects that may be none as JSON', () => {
    expect(columns.map((c) => [c.path, c.json])).toEqual([
      ['id', false],
      ['name', false],
      ['kind', false],
      ['title', false],
      ['hp', false],
      ['speed', false],
      ['boss', false],
      ['rank', false],
      ['note', false],
      ['formula', false],
      ['nick', false],
      ['tags', true],
      ['stats.str', false],
      ['stats.dex', false],
      ['drop', true],
    ]);
    // Map layers and secrets have no cells, wherever they are.
    expect(
      unsheetable(
        describeSchema(
          z.object({
            data: z.custom<Uint8Array>((v) => v instanceof Uint8Array),
            name: z.string(),
            key: secret().default(''),
            login: z.object({ token: secret().optional(), user: z.string() }),
            keys: z.array(secret()).default([]),
          }),
        ),
      ),
    ).toEqual(['data', 'key', 'login.token', 'keys[]']);
  });

  it('reads blank as the default, none or empty text, and refuses what it cannot read', () => {
    expect(valueOf('', col('hp'))).toEqual({ value: 10 });
    expect(valueOf('', col('speed'))).toEqual({ value: null });
    expect(valueOf('', col('note'))).toEqual({ absent: true });
    expect(valueOf('', col('name'))).toEqual({ value: '' });
    expect(valueOf('', col('id'))).toEqual({ error: 'needs a value' });
    expect(valueOf('""', col('kind'))).toEqual({ value: '' });
    expect(valueOf(' 12 ', col('hp'))).toEqual({ value: 12 });
    expect(valueOf('-1.5e2', col('speed'))).toEqual({ value: -150 });
    expect(valueOf('null', col('speed'))).toEqual({ value: null });
    expect(valueOf('12,000', col('hp'))).toEqual({ error: expect.stringContaining('thousands') });
    expect(valueOf('1,5', col('speed'))).toEqual({ error: expect.stringContaining('dot') });
    expect(valueOf('ten', col('hp'))).toEqual({ error: 'is not a number' });
    expect(valueOf('99999999999999999999', col('hp'))).toEqual({ error: 'is too large' });
    expect(valueOf('TRUE', col('boss'))).toEqual({ value: true });
    expect(valueOf('no', col('boss'))).toEqual({ value: false });
    expect(valueOf('maybe', col('boss'))).toEqual({ error: 'must be true or false' });
    expect(valueOf('["a","b"]', col('tags'))).toEqual({ value: ['a', 'b'] });
    expect(valueOf('[a', col('tags'))).toEqual({ error: 'is not valid JSON' });
    // Text that looks like a number stays text.
    expect(valueOf('007', col('name'))).toEqual({ value: '007' });
  });

  it('reads a long number cell in time in proportion to its length', () => {
    // One way to match each number, so a cell of digits with a bad end does not backtrack.
    expect(valueOf(`${'1'.repeat(100_000)}x`, col('hp'))).toEqual({ error: 'is not a number' });
    expect(valueOf(`${'1'.repeat(60)}.5x`, col('speed'))).toEqual({ error: 'is not a number' });
    expect(valueOf('1.', col('speed'))).toEqual({ value: 1 });
    expect(valueOf('.5', col('speed'))).toEqual({ value: 0.5 });
    expect(valueOf('2.5E3', col('speed'))).toEqual({ value: 2500 });
  });

  it('writes every value so it reads back the same', () => {
    const cases: [string, unknown][] = [
      ['hp', 10],
      ['hp', -3],
      ['speed', null],
      ['speed', 2.5],
      ['kind', ''],
      ['kind', 'prop'],
      ['name', ''],
      ['title', ''],
      ['boss', true],
      ['note', undefined],
      ['note', ''],
      ['tags', []],
      ['tags', ['x']],
      ['drop', null],
      ['drop', { item: 'gel' }],
      ['formula', '-level * 2'],
      // Text that is the word for none or for empty text, as it is.
      ['kind', '""'],
      ['kind', 'null'],
      ['kind', "'null"],
      ['name', '""'],
      ['note', '""'],
      ['note', '\'\'""'],
      ['nick', 'null'],
      ['nick', "'null"],
      ['nick', null],
      ['nick', ''],
    ];
    for (const [path, value] of cases) {
      const c: Column = col(path);
      const read = valueOf(cellOf(value, c), c);
      if (value === undefined) expect(read).toEqual({ absent: true });
      else expect(read, `${path} ${JSON.stringify(value)}`).toEqual({ value });
    }
  });

  it('reads an exported file back the same, text that looks like a word for none included', () => {
    const row = { id: 1, name: '""', kind: 'null', nick: 'null', note: '""', title: "'=x" };
    const text = writeCsv([
      columns.map((c) => c.path),
      columns.map((c) => {
        const cell = cellOf(getPath(row, c.path), c);
        return c.spec.kind === 'string' ? guardCell(cell) : cell;
      }),
    ]);
    const back = readCsv(text, limits);
    const read: Record<string, unknown> = {};
    back.header.forEach((path, i) => {
      const c = col(path);
      const cell = back.rows[0]!.cells[i]!;
      const v = valueOf(c.spec.kind === 'string' ? unguardCell(cell) : cell, c);
      if ('value' in v) read[path] = v.value;
    });
    expect(read).toMatchObject(row);
  });

  it('keeps spreadsheets from running text as a formula, and reads it back', () => {
    for (const text of ['=1+2', '+x', '-level', '@cmd', "'quoted", "''", '""', 'plain']) {
      const guarded = guardCell(text);
      if (/^[=+\-@']/.test(text)) expect(guarded.startsWith("'")).toBe(true);
      expect(unguardCell(guarded)).toBe(text);
    }
    // What a spreadsheet saves after showing the guarded cell: the apostrophe is gone.
    expect(unguardCell('=1+2')).toBe('=1+2');
    expect(unguardCell("'hello")).toBe("'hello");
  });
});

describe('references (B4.2b)', () => {
  it('finds the rows a row names through ref() marks, in lists and nested objects', () => {
    const schema = z.object({
      id: z.number(),
      map: ref('core-world.map', z.number().int()).nullable().default(null),
      tracks: z.array(ref('audio.def', z.string())).default([]),
      needs: z.array(z.object({ skill: ref('skills.skill', z.number()) })).default([]),
    });
    expect(refsOf(schema, { id: 1, map: 3, tracks: ['a', ''], needs: [{ skill: 9 }] })).toEqual([
      { contentType: 'core-world.map', key: '3', path: 'map' },
      { contentType: 'audio.def', key: 'a', path: 'tracks.0' },
      { contentType: 'skills.skill', key: '9', path: 'needs.0.skill' },
    ]);
    expect(refsOf(schema, { id: 1, map: null })).toEqual([]);
  });

  it('marks real reference fields, and the form spec names the type', () => {
    expect(describeSchema(portals.schema)).toMatchObject({
      fields: { map: { ref: 'core-world.map' }, target_map: { ref: 'core-world.map' } },
    });
    expect(describeSchema(maps.schema)).toMatchObject({
      fields: {
        return_map: { kind: 'number', nullable: true, ref: 'core-world.map' },
        tilesets: { kind: 'array', item: { ref: 'core-world.tileset' } },
      },
    });
  });
});
