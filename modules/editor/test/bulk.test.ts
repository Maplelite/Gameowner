import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  contentTableSql,
  defineContentType,
  defineModule,
  formula,
  ref,
  textKey,
  z,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import world, { maps, portals } from '@mmorpg/module-core-world';
import editor, { readCsv, writeCsv } from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;

/**
 * Monsters, as a game would make them (mobs are a later block): a content type with no
 * editor code of its own. Schema version 2 added the element; version 3 renamed `atk` to
 * `attack` and made speed a number (it was `slow` or `fast`).
 */
const monsters = defineContentType({
  id: 'bestiary.monster',
  table: 'bestiary_monsters',
  key: 'id',
  schemaVersion: 3,
  migrations: {
    1: (row) => ({ ...row, element: row.element ?? 'fire' }),
    2: ({ atk, ...row }) => {
      if (row.speed !== undefined && row.speed !== 'slow' && row.speed !== 'fast') {
        throw new Error('speed must be slow or fast');
      }
      return {
        ...row,
        ...(atk !== undefined && { attack: atk }),
        ...(row.speed !== undefined && { speed: row.speed === 'fast' ? 2 : 0.5 }),
      };
    },
  },
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    family: z.string().min(1),
    level: z.number().int().min(1).max(200),
    hp: z.number().int().positive(),
    attack: z.number().int().nonnegative().default(0),
    speed: z.number().min(0).max(10).multipleOf(0.5).default(1),
    boss: z.boolean().default(false),
    element: z.enum(['none', 'fire', 'water']).default('none'),
    map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
    drops: z.array(z.object({ item: z.string(), chance: z.number().min(0).max(1) })).default([]),
    damage: formula('bestiary.damage').default(''),
    stats: z
      .object({ str: z.number().int().default(1), dex: z.number().int().default(1) })
      .prefault({}),
  }),
  validate(rows, ctx) {
    for (const r of rows)
      if (r.boss && r.hp < 100) ctx.error('a boss needs 100 hp or more', String(r.id));
  },
});

/** What a monster drops: a second type a template fills for the same levels. */
const drops = defineContentType({
  id: 'bestiary.drop',
  table: 'bestiary_drops',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().min(1),
    monster: ref('bestiary.monster', z.number().int().positive()),
    item: z.string().min(1),
    chance: z.number().min(0).max(1),
  }),
  validate(rows, ctx) {
    const ids = new Set(ctx.rows(monsters).map((m) => m.id));
    const bosses = new Set(
      ctx
        .rows(monsters)
        .filter((m) => m.boss)
        .map((m) => m.id),
    );
    for (const r of rows) {
      if (!ids.has(r.monster)) ctx.error(`no monster ${r.monster}`, r.key);
      if (bosses.has(r.monster) && r.chance < 0.1)
        ctx.error('a boss drops 1 time in 10 or more', r.key);
    }
  },
});

const bestiary = defineModule({
  manifest: {
    id: 'bestiary',
    version: '1.0.0',
    layer: 'gameplay',
    tables: ['bestiary_monsters', 'bestiary_drops'],
  },
  register(ctx) {
    ctx.expressions.defineContext({
      name: 'bestiary.damage',
      returns: 'number',
      variables: { level: 'number' },
      // drop(gel) names a drop row, so "where is this used" finds the formula.
      functions: [{ name: 'drop', params: ['key'], returns: 'number', keyType: drops.id }],
    });
    ctx.db.registerMigrations([
      {
        id: '0001_bestiary',
        sql: `${contentTableSql(
          'bestiary_monsters',
          `id integer NOT NULL, name text NOT NULL, family text NOT NULL, level integer NOT NULL,
           hp integer NOT NULL, attack integer NOT NULL, speed double precision NOT NULL,
           boss boolean NOT NULL, element text NOT NULL, map integer, drops jsonb NOT NULL,
           damage text NOT NULL, stats jsonb NOT NULL`,
          'id',
        )}
        ${contentTableSql(
          'bestiary_drops',
          'key text NOT NULL, monster integer NOT NULL, item text NOT NULL, chance double precision NOT NULL',
          'key',
        )}`,
      },
    ]);
    ctx.content.register(monsters);
    ctx.content.register(drops);
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, world, bestiary, editor], {
    // A viewer reads and checks, but may not save.
    roles: {
      designer: ['editor.view', 'editor.edit'],
      publisher: ['editor.*'],
      viewer: ['editor.view'],
    },
  });
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

/** A signed-in person with roles, calling the editor API. */
async function staff(email: string, ...roles: string[]) {
  const cookie = await signUp(ts, email);
  for (const role of roles) {
    const r = await ts.server.commands.execute(
      'accounts.role',
      { email, role },
      { kind: 'console', roles: [] },
    );
    expect(r.ok).toBe(true);
  }
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // A CSV file.
    }
    // The assertions check the shape; any keeps them short.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: json as Record<string, any>, text, headers: res.headers };
  };
  return {
    get: (path: string) => call('GET', path),
    put: (path: string, body: unknown) => call('PUT', path, body),
    post: (path: string, body: unknown = {}) => call('POST', path, body),
    del: (path: string) => call('DELETE', path),
  };
}

const HEADER = ['id', 'name', 'family', 'level', 'hp', 'attack', 'boss', 'element', 'map', 'drops'];

/** A hundred monsters as a designer would type them in a spreadsheet. */
function hundred(): string[][] {
  return Array.from({ length: 100 }, (_, i) => {
    const level = i + 1;
    return [
      String(level),
      `bestiary.m${level}.name`,
      level <= 50 ? 'slime' : 'bat',
      String(level),
      String(20 + level * 12),
      String(level * 3),
      level % 25 === 0 ? 'TRUE' : 'false',
      level % 2 ? 'water' : '',
      '',
      level === 1 ? '[{"item":"gel","chance":0.5}]' : '',
    ];
  });
}

const csv = (header: string[], rows: string[][]) => writeCsv([header, ...rows]);
type Report = {
  ok: boolean;
  saved: boolean;
  errors: { message: string; column?: string; line?: number }[];
  rows: {
    line: number;
    key: string | null;
    status: string;
    revision: number;
    issues: { path: string; message: string }[];
    checks: { severity: string; message: string }[];
    theirs?: { revision: number; author: string };
    holder?: string;
    resource?: string;
  }[];
  summary: Record<string, number>;
};

async function auditCount(): Promise<number> {
  return withClient(async (c) => {
    const r = await c.query<{ n: string }>(
      "SELECT count(*) AS n FROM core_content_audit WHERE content_type = 'bestiary.monster'",
    );
    return Number(r.rows[0]!.n);
  });
}

/** Who the content audit names for a type's saves. */
async function auditAuthors(type = 'bestiary.monster'): Promise<string[]> {
  return withClient(async (c) => {
    const r = await c.query<{ author: string }>(
      'SELECT DISTINCT author FROM core_content_audit WHERE content_type = $1 ORDER BY author',
      [type],
    );
    return r.rows.map((x) => x.author);
  });
}

describe('done when: a hundred rows edited from a spreadsheet and published with validation', () => {
  it('checks every row before saving any, saves all at once, and publishes', async () => {
    const dee = await staff('dee@example.com', 'designer', 'publisher');

    // A sheet with mistakes in three rows: nothing of it is saved.
    const rows = hundred();
    rows[9]![4] = 'ten';
    rows[19]![7] = 'ice';
    rows[29]![0] = '29';
    const bad = csv(HEADER, rows);
    const checked = await dee.post('/sheets/bestiary.monster/check', { csv: bad });
    expect(checked.status).toBe(200);
    const report = checked.body as Report;
    expect(report).toMatchObject({ ok: false, saved: false, errors: [] });
    expect(report.summary).toMatchObject({ rows: 100, new: 96, refused: 4 });
    const invalid = report.rows.filter((r) => r.status === 'invalid');
    expect(invalid.map((r) => [r.line, r.key, r.issues.map((i) => i.path)])).toEqual([
      [11, '10', ['hp']],
      [21, '20', ['element']],
      [30, '29', ['id']],
      [31, '29', ['id']],
    ]);
    expect(invalid[0]!.issues[0]!.message).toBe('is not a number');
    expect(invalid[1]!.issues[0]!.message).toMatch(/none.*fire.*water/);
    expect(invalid[2]!.issues[0]!.message).toContain('listed more than once (at 30, 31)');

    const refused = await dee.post('/sheets/bestiary.monster/import', { csv: bad, name: 'm.csv' });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ error: 'not_saved', ok: false, saved: false });
    expect((await dee.get('/content/bestiary.monster')).body.rows).toEqual([]);
    expect(await auditCount()).toBe(0);

    // Fixed, it saves all hundred in one go, each with its own audit entry.
    const good = csv(HEADER, hundred());
    const imported = await dee.post('/sheets/bestiary.monster/import', {
      csv: good,
      name: 'm.csv',
    });
    expect(imported.status).toBe(200);
    expect(imported.body).toMatchObject({
      ok: true,
      saved: true,
      summary: { new: 100, refused: 0 },
    });
    // The bosses (levels 25, 50, 75, 100) have enough hp; the checks warn of the missing names.
    expect(imported.body.rows[0].checks).toEqual([
      { severity: 'warning', message: 'bestiary.monster: string bestiary.m1.name has no en text' },
    ]);
    const saved = (await dee.get('/content/bestiary.monster')).body.rows as {
      key: string;
      row: Record<string, unknown>;
      revision: number;
    }[];
    expect(saved).toHaveLength(100);
    expect(saved.find((r) => r.key === '1')!.row).toMatchObject({
      id: 1,
      hp: 32,
      boss: false,
      element: 'water',
      speed: 1,
      drops: [{ item: 'gel', chance: 0.5 }],
      stats: { str: 1, dex: 1 },
    });
    expect(saved.find((r) => r.key === '2')!.row.element).toBe('none');
    expect(await auditCount()).toBe(100);
    // Each row's audit entry names who imported it.
    expect(await auditAuthors()).toEqual(['dee@example.com']);
    const log = await withClient((c) =>
      c.query("SELECT actor, target, data FROM core_audit_log WHERE action = 'editor.import'"),
    );
    expect(log.rows).toEqual([
      {
        actor: 'dee@example.com',
        target: 'bestiary.monster',
        data: { file: 'm.csv', rows: 100, new: 100, changed: 0, same: 0 },
      },
    ]);

    // Export, edit the hundred in the spreadsheet: every hp up 5, and one boss too weak.
    const exported = await dee.get('/sheets/bestiary.monster/csv');
    expect(exported.headers.get('content-type')).toContain('text/csv');
    expect(exported.headers.get('content-disposition')).toContain('bestiary.monster.csv');
    const file = readCsv(exported.text, { maxRows: 1000, maxColumns: 100 });
    expect(file.header.slice(-3)).toEqual(['#key', '#revision', '#schema']);
    const hp = file.header.indexOf('hp');
    const edited = file.rows.map((r) => {
      const cells = [...r.cells];
      cells[hp] = String(Number(cells[hp]) + 5);
      if (cells[0] === '25') cells[hp] = '50';
      return cells;
    });
    const second = await dee.post('/sheets/bestiary.monster/import', {
      csv: csv(file.header, edited),
    });
    expect(second.body).toMatchObject({ saved: true, summary: { changed: 100 } });
    // Rules across rows do not stop a save (drafts may be unfinished); they show, and publish refuses.
    const weak = (second.body as Report).rows.find((r) => r.key === '25')!;
    expect(weak.checks).toContainEqual({
      severity: 'error',
      message: 'a boss needs 100 hp or more',
    });
    await ts.server.settings.set('editor', { missingStrings: 'off' });
    const blocked = await dee.post('/publish', { note: 'monsters' });
    expect(blocked.status).toBe(422);
    expect(blocked.body.issues).toEqual([
      {
        severity: 'error',
        contentType: 'bestiary.monster',
        key: '25',
        message: 'a boss needs 100 hp or more',
      },
    ]);

    // Fixed from the grid (cells, as the spreadsheet view sends them), then published.
    const view = await dee.get('/sheets/bestiary.monster');
    const row25 = view.body.rows.find((r: { key: string }) => r.key === '25');
    const columns = (view.body.columns as { path: string }[]).map((c) => c.path);
    const cells = [...row25.cells];
    cells[columns.indexOf('hp')] = '400';
    const fixed = await dee.post('/sheets/bestiary.monster/import', {
      header: [...columns, '#revision'],
      rows: [{ line: 1, cells: [...cells, String(row25.revision)] }],
    });
    expect(fixed.body).toMatchObject({ saved: true, summary: { changed: 1 } });
    expect(fixed.body.rows[0].checks).toEqual([]);
    const published = await dee.post('/publish', { note: 'monsters' });
    expect(published.body).toMatchObject({ ok: true });
    const live = ts.server.content.snapshot().all(monsters);
    expect(live.size).toBe(100);
    expect(live.get('1')).toMatchObject({ hp: 37 });
    expect(live.get('25')).toMatchObject({ hp: 400, boss: true });
    expect((await dee.get('/diff')).body.changes).toEqual([]);

    // Exported and read back unchanged, nothing changes: no saves, no revisions, no audit.
    const before = await auditCount();
    const again = await dee.post('/sheets/bestiary.monster/import', {
      csv: (await dee.get('/sheets/bestiary.monster/csv')).text,
    });
    expect(again.body).toMatchObject({ saved: true, summary: { same: 100, changed: 0, new: 0 } });
    expect(await auditCount()).toBe(before);
  });
});

describe('sheet rules (B4.2b)', () => {
  const monster = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    family: 'slime',
    level: id,
    hp: 20,
    ...extra,
  });

  it('turns a stale revision into a conflict and saves nothing', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const bo = await staff('bo@example.com', 'designer');
    for (const id of [1, 2, 3]) {
      await ana.put(`/content/bestiary.monster/${id}`, { row: monster(id), revision: 0 });
    }
    const file = readCsv((await ana.get('/sheets/bestiary.monster/csv')).text, {
      maxRows: 10,
      maxColumns: 100,
    });
    // Bo saves row 2 after Ana exported.
    await bo.put('/content/bestiary.monster/2', { row: monster(2, { hp: 99 }), revision: 1 });
    const hp = file.header.indexOf('hp');
    const rows = file.rows.map((r) => r.cells.map((c, i) => (i === hp ? '50' : c)));
    // A new row with a key that is there already is a conflict too, not an overwrite.
    rows.push(['3', ...Array<string>(file.header.length - 1).fill('')]);
    const checked = (
      await ana.post('/sheets/bestiary.monster/check', { csv: csv(file.header, rows) })
    ).body as Report;
    expect(checked.rows.map((r) => [r.key, r.status])).toEqual([
      ['1', 'changed'],
      ['2', 'conflict'],
      ['3', 'invalid'],
      ['3', 'invalid'],
    ]);
    expect(checked.rows[1]!.theirs).toMatchObject({ revision: 2, author: 'bo@example.com' });
    const refused = await ana.post('/sheets/bestiary.monster/import', {
      csv: csv(file.header, rows),
    });
    expect(refused.status).toBe(422);
    expect((await ana.get('/content/bestiary.monster/1')).body.row.hp).toBe(20);

    const fresh = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(['id', 'family', 'level', 'hp'], [['3', 'slime', '3', '21']]),
    });
    expect(fresh.body.rows[0]).toMatchObject({ status: 'conflict', theirs: { revision: 1 } });
  });

  it('keeps fields a sheet leaves out, and reads older schema versions through migrations', async () => {
    const ana = await staff('ana@example.com', 'designer');
    await ana.put('/content/bestiary.monster/1', {
      row: monster(1, { attack: 7, element: 'water' }),
      revision: 0,
    });
    const few = await ana.post('/sheets/bestiary.monster/import', {
      csv: csv(['id', 'hp', '#revision'], [['1', '33', '1']]),
    });
    expect(few.body).toMatchObject({ saved: true, summary: { changed: 1 } });
    const row = async (id: number) => (await ana.get(`/content/bestiary.monster/${id}`)).body.row;
    expect(await row(1)).toMatchObject({ hp: 33, attack: 7, element: 'water' });

    // Schema version 1 had no element, `atk` for attack and speed as slow or fast: the
    // file's own names and values go through the migrations.
    const old = await ana.post('/sheets/bestiary.monster/import', {
      csv: csv(
        ['id', 'family', 'level', 'hp', 'atk', 'speed', '#schema'],
        [['5', 'bat', '5', '40', '9', 'fast', '1']],
      ),
    });
    expect(old.body).toMatchObject({ saved: true, summary: { new: 1 } });
    expect(await row(5)).toMatchObject({ attack: 9, speed: 2, element: 'fire' });

    // An old row for a row that is there: only what the file holds changes. The element the
    // migration would give, and the attack the file leaves out, stay as the draft has them.
    const partial = await ana.post('/sheets/bestiary.monster/import', {
      csv: csv(
        ['id', 'family', 'level', 'hp', '#revision', '#schema'],
        [['1', 'slime', '1', '44', '2', '1']],
      ),
    });
    expect(partial.body).toMatchObject({ saved: true, summary: { changed: 1 } });
    expect(await row(1)).toMatchObject({ hp: 44, attack: 7, element: 'water', speed: 1 });
    const renamed = await ana.post('/sheets/bestiary.monster/import', {
      csv: csv(['id', 'atk', '#revision', '#schema'], [['1', '12', '3', '2']]),
    });
    expect(renamed.body).toMatchObject({ saved: true, summary: { changed: 1 } });
    expect(await row(1)).toMatchObject({ hp: 44, attack: 12, element: 'water' });

    // A migration that fails is that row's problem; a field no version had is refused in
    // rows of this version.
    const mixed = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(
        ['id', 'family', 'level', 'hp', 'speed', 'atk', '#schema'],
        [
          ['9', 'bat', '1', '5', 'medium', '', '1'],
          ['10', 'bat', '1', '5', 'slow', '3', '1'],
          ['11', 'bat', '1', '5', '1', '3', ''],
        ],
      ),
    });
    expect(mixed.status).toBe(200);
    expect(
      (mixed.body as Report).rows.map((r) => [r.key, r.status, r.issues.map((i) => i.message)]),
    ).toEqual([
      [null, 'invalid', ['the migration from schema version 1 failed: speed must be slow or fast']],
      ['10', 'new', []],
      ['11', 'invalid', ['bestiary.monster has no field atk']],
    ]);

    const newer = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(['id', 'family', 'level', 'hp', '#schema'], [['6', 'bat', '6', '40', '4']]),
    });
    expect(newer.body.rows[0]).toMatchObject({ status: 'invalid' });
    expect(newer.body.rows[0].issues[0].message).toContain(
      'schema version 4 of bestiary, and this server has 3',
    );
  });

  it('refuses a saved row whose key changed, so its revision cannot land on another row', async () => {
    const ana = await staff('ana@example.com', 'designer');
    for (const id of [1, 2]) {
      await ana.put(`/content/bestiary.monster/${id}`, { row: monster(id), revision: 0 });
    }
    // Row 2's cells, read at revision 1, with row 1's key typed over its own.
    const view = await ana.get('/sheets/bestiary.monster');
    const two = view.body.rows.find((r: { key: string }) => r.key === '2');
    const columns = (view.body.columns as { path: string }[]).map((c) => c.path);
    const cells = [...two.cells];
    cells[columns.indexOf('id')] = '1';
    cells[columns.indexOf('hp')] = '77';
    const moved = await ana.post('/sheets/bestiary.monster/import', {
      header: [...columns, '#key', '#revision'],
      rows: [{ line: 2, cells: [...cells, '2', String(two.revision)] }],
    });
    expect(moved.status).toBe(422);
    expect(moved.body.rows[0]).toMatchObject({
      status: 'invalid',
      issues: [{ path: 'id', message: expect.stringContaining('read as 2') }],
    });
    // The same in a file: the export names each row's key.
    const file = readCsv((await ana.get('/sheets/bestiary.monster/csv')).text, {
      maxRows: 10,
      maxColumns: 100,
    });
    const rows = file.rows.filter((r) => r.cells[0] === '2').map((r) => ['1', ...r.cells.slice(1)]);
    const refused = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(file.header, rows),
    });
    expect(refused.body.rows[0]).toMatchObject({ status: 'invalid' });
    expect((await ana.get('/content/bestiary.monster/1')).body.row.hp).toBe(20);
  });

  it('refuses unknown columns, a missing key column, bad formulas and types without a sheet', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const unknown = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(['id', 'colour', 'id'], [['1', 'red', '1']]),
    });
    expect(unknown.body).toMatchObject({ ok: false, rows: [] });
    expect(unknown.body.errors).toEqual([
      { column: 'colour', message: 'bestiary.monster has no field colour' },
      { column: 'id', message: 'the column is there twice' },
    ]);
    const keyless = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(['hp'], [['1']]),
    });
    expect(keyless.body.errors).toEqual([
      { column: 'id', message: 'the sheet needs the key column id' },
    ]);
    const broken = await ana.post('/sheets/bestiary.monster/check', { csv: 'id,hp\n1,"2\n' });
    expect(broken.body.errors).toEqual([{ line: 2, message: 'a quoted cell is never closed' }]);

    const formulas = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(['id', 'family', 'level', 'hp', 'damage'], [['1', 'x', '1', '5', 'level * (2']]),
    });
    expect(formulas.body.rows[0]).toMatchObject({ status: 'invalid' });
    expect(formulas.body.rows[0].issues[0]).toMatchObject({ path: 'damage' });
    expect(formulas.body.rows[0].issues[0].message).toMatch(/^formula: /);

    // Map layers are bytes: the map editor edits them.
    expect((await ana.get('/sheets/core-world.map-chunk')).body).toEqual({
      error: 'no_sheet',
      fields: ['data'],
    });
    expect((await ana.get('/sheets/nope.nope')).status).toBe(404);
  });

  it('writes text that starts like a formula so spreadsheets do not run it', async () => {
    const ana = await staff('ana@example.com', 'designer');
    await ana.put('/content/bestiary.monster/1', {
      row: monster(1, { family: '=HYPERLINK("x")', damage: '-level * 2' }),
      revision: 0,
    });
    const text = (await ana.get('/sheets/bestiary.monster/csv')).text;
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).toContain("'-level * 2");
    const back = await ana.post('/sheets/bestiary.monster/check', { csv: text });
    expect(back.body).toMatchObject({ ok: true, summary: { same: 1 } });
  });

  it('saves leased rows (portals) only for the holder of the map lock', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const bo = await staff('bo@example.com', 'designer');
    await ana.post('/leases', { resource: 'map:1' });
    await ana.put('/content/core-world.map/1', {
      row: maps.schema.parse({ id: 1, width: 16, height: 16 }),
      revision: 0,
    });
    await ana.del('/leases/map:1');
    const header = ['id', 'map', 'x', 'y', 'target_map', 'target_x', 'target_y'];
    const sheet = csv(header, [
      ['1', '1', '10', '10', '1', '50', '50'],
      ['2', '1', '20', '20', '1', '60', '60'],
    ]);
    const needs = (await bo.post('/sheets/core-world.portal/check', { csv: sheet })).body as Report;
    expect(needs.rows.map((r) => [r.status, r.resource])).toEqual([
      ['lease_required', 'map:1'],
      ['lease_required', 'map:1'],
    ]);
    await ana.post('/leases', { resource: 'map:1' });
    const held = (await bo.post('/sheets/core-world.portal/check', { csv: sheet })).body as Report;
    expect(held.rows[0]).toMatchObject({ status: 'leased', holder: 'ana@example.com' });
    expect((await bo.post('/sheets/core-world.portal/import', { csv: sheet })).status).toBe(422);
    const mine = await ana.post('/sheets/core-world.portal/import', { csv: sheet });
    expect(mine.body).toMatchObject({ saved: true, summary: { new: 2 } });
    expect(ts.server.content.snapshot().all(portals).size).toBe(0);

    // Moving a portal to another map needs the lock of the map it leaves too.
    await bo.put('/content/core-world.map/2', {
      row: maps.schema.parse({ id: 2, width: 16, height: 16 }),
      revision: 0,
    });
    await bo.post('/leases', { resource: 'map:2' });
    const move = csv([...header, '#revision'], [['1', '2', '10', '10', '1', '50', '50', '1']]);
    const moved = (await bo.post('/sheets/core-world.portal/check', { csv: move })).body as Report;
    expect(moved.rows[0]).toMatchObject({
      status: 'leased',
      resource: 'map:1',
      holder: 'ana@example.com',
    });
    expect((await bo.post('/sheets/core-world.portal/import', { csv: move })).status).toBe(422);
    await ana.del('/leases/map:1');
    await bo.post('/leases', { resource: 'map:1' });
    expect((await bo.post('/sheets/core-world.portal/import', { csv: move })).body).toMatchObject({
      saved: true,
      summary: { changed: 1 },
    });
  });

  it('answers 409 with a fresh report when a row changes between the check and the save', async () => {
    const ana = await staff('ana@example.com', 'designer');
    for (const id of [1, 2]) {
      await ana.put(`/content/bestiary.monster/${id}`, { row: monster(id), revision: 0 });
    }
    // Bo's save lands after Ana's rows were checked, just before they are written.
    const save = ts.server.content.saveDrafts.bind(ts.server.content);
    const spy = vi
      .spyOn(ts.server.content, 'saveDrafts')
      .mockImplementationOnce(async (...args) => {
        await ts.server.content.saveDraft(monsters, monsters.schema.parse(monster(2, { hp: 99 })), {
          author: 'bo@example.com',
        });
        return save(...args);
      });
    try {
      const sheet = csv(
        ['id', 'hp', '#revision'],
        [
          ['1', '30', '1'],
          ['2', '30', '1'],
        ],
      );
      const answer = await ana.post('/sheets/bestiary.monster/import', { csv: sheet });
      expect(answer.status).toBe(409);
      expect(answer.body).toMatchObject({ error: 'conflict', ok: false, saved: false });
      expect((answer.body as Report).rows.map((r) => [r.key, r.status])).toEqual([
        ['1', 'changed'],
        ['2', 'conflict'],
      ]);
      expect(answer.body.rows[1].theirs).toMatchObject({ revision: 2, author: 'bo@example.com' });
    } finally {
      spy.mockRestore();
    }
    expect((await ana.get('/content/bestiary.monster/1')).body).toMatchObject({
      revision: 1,
      row: { hp: 20 },
    });
  });

  it('reports new publish problems the sheet causes on rows it does not hold', async () => {
    const ana = await staff('ana@example.com', 'designer');
    await ana.put('/content/bestiary.monster/1', { row: monster(1, { hp: 200 }), revision: 0 });
    await ana.put('/content/bestiary.drop/gel', {
      row: { key: 'gel', monster: 1, item: 'gel', chance: 0.05 },
      revision: 0,
    });
    // A problem that is there already is not the sheet's doing.
    await ana.put('/content/bestiary.drop/old', {
      row: { key: 'old', monster: 99, item: 'bone', chance: 0.5 },
      revision: 0,
    });
    const sheet = { csv: csv(['id', 'boss', '#revision'], [['1', 'true', '1']]) };
    const checked = await ana.post('/sheets/bestiary.monster/check', sheet);
    expect(checked.body).toMatchObject({ ok: true, summary: { changed: 1 } });
    expect(checked.body.elsewhere).toEqual([
      {
        severity: 'error',
        contentType: 'bestiary.drop',
        key: 'gel',
        message: 'a boss drops 1 time in 10 or more',
      },
    ]);
    // Unchanged, the sheet causes nothing.
    const same = await ana.post('/sheets/bestiary.monster/check', {
      csv: csv(['id', 'boss', '#revision'], [['1', 'false', '1']]),
    });
    expect(same.body).toMatchObject({ summary: { same: 1 }, elsewhere: [] });
  });

  it('keeps who changed each row in the diff after an import of more than a thousand', async () => {
    const dee = await staff('dee@example.com', 'designer');
    const rows = Array.from({ length: 1100 }, (_, i) => [String(i + 1), 'slime', '1', '20']);
    const imported = await dee.post('/sheets/bestiary.monster/import', {
      csv: csv(['id', 'family', 'level', 'hp'], rows),
    });
    expect(imported.body).toMatchObject({ saved: true, summary: { new: 1100 } });
    const changes = (await dee.get('/diff')).body.changes as { key: string; author: string }[];
    expect(changes).toHaveLength(1100);
    // The first rows' entries are more than a thousand back.
    expect(changes.find((c) => c.key === '1')).toMatchObject({ author: 'dee@example.com' });
    expect(changes.filter((c) => c.author !== 'dee@example.com')).toEqual([]);
  });

  it('takes files up to 8 MB, however many quotes they hold, and refuses bigger ones', async () => {
    const ana = await staff('ana@example.com', 'designer');
    // JSON cells double every quote in the file, and the request doubles them again.
    const drops = JSON.stringify(Array.from({ length: 900 }, () => ({ item: 'gel', chance: 0.5 })));
    const rows = Array.from({ length: 240 }, (_, i) => [String(i + 1), 'slime', '1', '20', drops]);
    const file = csv(['id', 'family', 'level', 'hp', 'drops'], rows);
    const MB8 = 8 * 1024 * 1024;
    expect(Buffer.byteLength(file)).toBeLessThan(MB8);
    expect(Buffer.byteLength(JSON.stringify({ csv: file }))).toBeGreaterThan(MB8 * 1.15);
    const checked = await ana.post('/sheets/bestiary.monster/check', { csv: file });
    expect(checked.status).toBe(200);
    expect(checked.body).toMatchObject({ ok: true, summary: { new: 240 } });

    const huge = `id\n${'1'.repeat(MB8)}\n`;
    const refused = await ana.post('/sheets/bestiary.monster/check', { csv: huge });
    expect(refused.status).toBe(413);
    expect(refused.body).toMatchObject({ error: 'too_large', maxBytes: MB8 });
  });

  it('needs editor roles: reading to check and export, editing to import', async () => {
    const pat = await staff('pat@example.com');
    expect((await pat.get('/sheets/bestiary.monster')).status).toBe(403);
    expect((await pat.post('/sheets/bestiary.monster/check', { csv: 'id\n1\n' })).status).toBe(403);
    expect((await pat.post('/sheets/bestiary.monster/import', { csv: 'id\n1\n' })).status).toBe(
      403,
    );
    expect((await pat.post('/templates/run', {})).status).toBe(403);

    // A viewer reads, exports, checks and previews; saving anything needs editing.
    const vic = await staff('vic@example.com', 'viewer');
    const sheet = { csv: csv(['id', 'family', 'level', 'hp'], [['1', 'slime', '1', '20']]) };
    const definition = {
      levels: { from: 1, to: 2 },
      parts: [
        {
          type: 'bestiary.monster',
          fields: { id: 'level' },
          base: { family: 'x', level: 1, hp: 5 },
        },
      ],
    };
    expect((await vic.get('/sheets/bestiary.monster')).status).toBe(200);
    expect((await vic.get('/sheets/bestiary.monster/csv')).status).toBe(200);
    expect((await vic.post('/sheets/bestiary.monster/check', sheet)).body).toMatchObject({
      ok: true,
    });
    expect((await vic.post('/templates/preview', { definition })).body).toMatchObject({ ok: true });
    expect((await vic.get('/templates')).status).toBe(200);
    expect((await vic.get('/usage/bestiary.monster')).status).toBe(200);
    expect((await vic.get('/usage/bestiary.monster/1')).status).toBe(200);
    expect((await vic.post('/sheets/bestiary.monster/import', sheet)).status).toBe(403);
    expect((await vic.post('/templates/run', { definition })).status).toBe(403);
    expect((await vic.put('/templates/Mine', { definition })).status).toBe(403);
    expect((await vic.del('/templates/Mine')).status).toBe(403);
    expect((await vic.get('/content/bestiary.monster')).body.rows).toEqual([]);
  });

  it('lists the grid: columns from the schema and each row as cells with its status', async () => {
    const ana = await staff('ana@example.com', 'designer');
    await ana.put('/content/bestiary.monster/1', { row: monster(1), revision: 0 });
    const view = await ana.get('/sheets/bestiary.monster');
    expect(view.body).toMatchObject({ id: 'bestiary.monster', key: 'id', schemaVersion: 3 });
    expect(view.body.columns.map((c: { path: string }) => c.path)).toEqual([
      'id',
      'name',
      'family',
      'level',
      'hp',
      'attack',
      'speed',
      'boss',
      'element',
      'map',
      'drops',
      'damage',
      'stats.str',
      'stats.dex',
    ]);
    expect(view.body.columns[9]).toMatchObject({ spec: { ref: 'core-world.map' } });
    expect(view.body.rows).toEqual([
      {
        key: '1',
        revision: 1,
        status: 'added',
        cells: ['1', '', 'slime', '1', '20', '0', '1', 'false', 'none', '', '', '', '1', '1'],
      },
    ]);
  });
});

describe('templates (B4.2b)', () => {
  /** A slime family, levels 1 to 10, with a drop row per level. */
  const slimes = (hp = 'round(base(hp) * pow(1.15, level - 1))') => ({
    levels: { from: 1, to: 10 },
    parts: [
      {
        type: 'bestiary.monster',
        base: { family: 'slime', hp: 30, speed: 1.5 },
        fields: {
          id: '1000 + level',
          level: 'level',
          name: 'bestiary.slime_{level}.name',
          hp,
          attack: '5 + level * 3',
          boss: 'level == count',
          'stats.str': 'base(stats.str) + floor(level / 2)',
        },
        texts: { name: 'Slime (level {level})' },
      },
      {
        type: 'bestiary.drop',
        fields: {
          key: 'slime_{level}',
          monster: '1000 + level',
          item: 'gel',
          chance: 'min(1, 0.2 + level * 0.05)',
        },
      },
    ],
  });

  it('previews a family across levels, then saves it with its text and drops', async () => {
    const dee = await staff('dee@example.com', 'designer');
    const preview = await dee.post('/templates/preview', { definition: slimes() });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ ok: true, saved: false, summary: { new: 20 } });
    const rows = preview.body.rows as {
      type: string;
      line: number;
      row: Record<string, unknown>;
      checks: unknown[];
    }[];
    const m = rows.filter((r) => r.type === 'bestiary.monster');
    expect(m.map((r) => [r.line, r.row.id, r.row.hp, r.row.attack, r.row.boss])).toEqual([
      [1, 1001, 30, 8, false],
      [2, 1002, 35, 11, false],
      [3, 1003, 40, 14, false],
      [4, 1004, 46, 17, false],
      [5, 1005, 52, 20, false],
      [6, 1006, 60, 23, false],
      [7, 1007, 69, 26, false],
      [8, 1008, 80, 29, false],
      [9, 1009, 92, 32, false],
      [10, 1010, 106, 35, true],
    ]);
    expect(m[3]!.row).toMatchObject({
      name: 'bestiary.slime_4.name',
      family: 'slime',
      level: 4,
      speed: 1.5,
      stats: { str: 3, dex: 1 },
    });
    // The text the template writes is not reported missing.
    expect(m.every((r) => r.checks.length === 0)).toBe(true);
    expect(preview.body.texts[0]).toEqual({
      key: 'bestiary.slime_1.name',
      text: 'Slime (level 1)',
      status: 'new',
    });
    expect(rows.find((r) => r.type === 'bestiary.drop')!.row).toEqual({
      key: 'slime_1',
      monster: 1001,
      item: 'gel',
      chance: 0.25,
    });
    // The drops are checked with the monsters the same run makes: none is "no monster".
    const d = rows.filter((r) => r.type === 'bestiary.drop');
    expect(d).toHaveLength(10);
    expect(d.map((r) => r.checks)).toEqual(Array.from({ length: 10 }, () => []));
    expect(await auditCount()).toBe(0);

    const run = await dee.post('/templates/run', {
      definition: slimes(),
      expect: preview.body.revisions,
    });
    expect(run.body).toMatchObject({ saved: true, summary: { new: 20 } });
    expect((await dee.get('/content/bestiary.monster')).body.rows).toHaveLength(10);
    expect((await dee.get('/content/bestiary.drop')).body.rows).toHaveLength(10);
    expect(ts.server.strings.t('bestiary.slime_10.name')).toBe('Slime (level 10)');
    expect(await auditAuthors('bestiary.drop')).toEqual(['dee@example.com']);

    // A designer tunes one slime by hand; the template runs again with a new hp formula and
    // changes only its own fields.
    await dee.put('/content/bestiary.monster/1003', {
      row: { ...(await dee.get('/content/bestiary.monster/1003')).body.row, element: 'water' },
      revision: 1,
    });
    const tuned = slimes('base(hp) + level * 10');
    const second = await dee.post('/templates/preview', { definition: tuned });
    expect(second.body.summary).toMatchObject({ changed: 10, same: 10 });
    const after = await dee.post('/templates/run', {
      definition: tuned,
      expect: second.body.revisions,
    });
    expect(after.body).toMatchObject({ saved: true });
    expect((await dee.get('/content/bestiary.monster/1003')).body.row).toMatchObject({
      hp: 60,
      element: 'water',
    });
  });

  it('refuses a run when a row changed since its preview, and bad formulas', async () => {
    const dee = await staff('dee@example.com', 'designer');
    const bo = await staff('bo@example.com', 'designer');
    const preview = await dee.post('/templates/preview', { definition: slimes() });
    await bo.put('/content/bestiary.monster/1004', {
      row: { id: 1004, family: 'other', level: 4, hp: 1 },
      revision: 0,
    });
    const run = await dee.post('/templates/run', {
      definition: slimes(),
      expect: preview.body.revisions,
    });
    expect(run.status).toBe(422);
    expect(run.body.rows.find((r: { key: string }) => r.key === '1004')).toMatchObject({
      status: 'conflict',
      theirs: { author: 'bo@example.com' },
    });
    expect((await dee.get('/content/bestiary.drop')).body.rows).toEqual([]);

    const definition = slimes('base(hpp) * (level');
    const bad = await dee.post('/templates/preview', { definition });
    expect(bad.body).toMatchObject({ ok: false, rows: [] });
    expect(bad.body.errors[0]).toMatchObject({ column: 'part 1 (bestiary.monster) hp' });
    const noKey = await dee.post('/templates/preview', {
      definition: { levels: { from: 1, to: 3 }, parts: [{ type: 'bestiary.drop', fields: {} }] },
    });
    expect(noKey.body.errors[0].message).toContain('give the key field a formula');
    const huge = await dee.post('/templates/preview', {
      definition: { ...slimes(), levels: { from: 1, to: 4000 } },
    });
    expect(huge.body.errors[0].message).toContain('at most 5000 rows');
    // Levels are small whole numbers: near 2^53 adding one changes nothing, so they are refused.
    const far = await dee.post('/templates/preview', {
      definition: { ...slimes(), levels: { from: 2 ** 53, to: 2 ** 53 + 2 } },
    });
    expect(far.status).toBe(400);
  });

  it('grows each level from the one before, starts from a saved row, and can make rows again', async () => {
    const dee = await staff('dee@example.com', 'designer');
    await dee.put('/content/bestiary.monster/50', {
      row: { id: 50, family: 'wolf', level: 1, hp: 100, attack: 4, element: 'water', speed: 2 },
      revision: 0,
    });
    const wolves = (existing: 'fields' | 'replace' = 'fields') => ({
      // Levels 2, 6 and 10.
      levels: { from: 2, to: 10, step: 4 },
      parts: [
        {
          type: 'bestiary.monster',
          baseKey: '50',
          existing,
          fields: {
            id: '60 + index',
            level: 'level',
            hp: 'prev(hp) * 2',
            attack: 'base(attack) + index',
            // Speed goes in steps of 0.5.
            speed: 'level / 3',
            'stats.dex': 'count',
            boss: 'index == count - 1',
          },
        },
      ],
    });
    const preview = await dee.post('/templates/preview', { definition: wolves() });
    expect(preview.body).toMatchObject({ ok: true, summary: { new: 3 } });
    const made = (preview.body.rows as { row: Record<string, unknown> }[]).map((r) => r.row);
    expect(made.map((r) => [r.id, r.level, r.hp, r.attack, r.speed, r.boss])).toEqual([
      [60, 2, 200, 4, 0.5, false],
      [61, 6, 400, 5, 2, false],
      [62, 10, 800, 6, 3.5, true],
    ]);
    expect(made.every((r) => r.element === 'water' && r.family === 'wolf')).toBe(true);
    expect(made[0]!.stats).toEqual({ str: 1, dex: 3 });
    const run = await dee.post('/templates/run', {
      definition: wolves(),
      expect: preview.body.revisions,
    });
    expect(run.body).toMatchObject({ saved: true });

    // A row tuned by hand keeps its other fields; `replace` makes it from the base again.
    const tuned = (await dee.get('/content/bestiary.monster/61')).body;
    await dee.put('/content/bestiary.monster/61', {
      row: { ...tuned.row, element: 'fire' },
      revision: tuned.revision,
    });
    const kept = await dee.post('/templates/preview', { definition: wolves() });
    expect(kept.body.summary).toMatchObject({ same: 3 });
    const again = await dee.post('/templates/preview', { definition: wolves('replace') });
    expect(again.body.summary).toMatchObject({ changed: 1, same: 2 });
    await dee.post('/templates/run', {
      definition: wolves('replace'),
      expect: again.body.revisions,
    });
    expect((await dee.get('/content/bestiary.monster/61')).body.row.element).toBe('water');

    const missing = { ...wolves(), parts: [{ ...wolves().parts[0]!, baseKey: '999' }] };
    const none = await dee.post('/templates/preview', { definition: missing });
    expect(none.body).toMatchObject({ ok: false, rows: [] });
    expect(none.body.errors[0].message).toBe('there is no row 999 to start from');
  });

  it('keeps templates for use again', async () => {
    const dee = await staff('dee@example.com', 'designer');
    expect((await dee.put('/templates/Slimes', { definition: slimes() })).status).toBe(200);
    expect((await dee.put('/templates/Bad', { definition: { parts: [] } })).status).toBe(400);
    const list = (await dee.get('/templates')).body.templates;
    expect(list).toEqual([
      expect.objectContaining({
        name: 'Slimes',
        definition: expect.objectContaining({ levels: { from: 1, to: 10, step: 1 } }),
      }),
    ]);
    expect((await dee.del('/templates/Slimes')).body).toEqual({ removed: true });
    expect((await dee.get('/templates')).body.templates).toEqual([]);
  });
});

describe('where is this used (B4.2b)', () => {
  it('lists every row that names a row: map entities, portals, other types', async () => {
    const ana = await staff('ana@example.com', 'designer', 'publisher');
    await ana.post('/leases', { resource: 'map:1' });
    await ana.post('/leases', { resource: 'map:2' });
    for (const id of [1, 2]) {
      await ana.put(`/content/core-world.map/${id}`, {
        row: maps.schema.parse({ id, width: 16, height: 16, return_map: id === 2 ? 1 : null }),
        revision: 0,
      });
    }
    const portal = (id: number, map: number, target: number) =>
      portals.schema.parse({ id, map, x: 1, y: 1, target_map: target, target_x: 2, target_y: 2 });
    await ana.put('/content/core-world.portal/1', { row: portal(1, 1, 2), revision: 0 });
    await ana.put('/content/core-world.portal/2', { row: portal(2, 2, 1), revision: 0 });
    await ana.put('/content/core-world.region/7', { row: { id: 7, map: 1 }, revision: 0 });
    await ana.put('/content/core-world.loading-tip/1', {
      row: { id: 1, text: 't', map: 1 },
      revision: 0,
    });
    await ana.put('/content/bestiary.monster/3', {
      row: { id: 3, family: 'x', level: 1, hp: 5, map: 1 },
      revision: 0,
    });

    const used = await ana.get('/usage/core-world.map/1');
    const short = (list: { type: string; key: string; path: string }[]) =>
      list.map((u) => `${u.type}/${u.key} ${u.path}`).sort();
    expect(short(used.body.uses)).toEqual([
      'bestiary.monster/3 map',
      'core-world.loading-tip/1 map',
      'core-world.map/2 return_map',
      'core-world.portal/1 map',
      'core-world.portal/2 target_map',
      'core-world.region/7 map',
    ]);
    expect(used.body.live).toEqual([]);
    expect((await ana.get('/usage/core-world.map')).body.counts).toEqual({ '1': 6, '2': 2 });

    // Published, then the monster moves off the map in the drafts: the live row still names it.
    await ts.server.settings.set('editor', { missingStrings: 'off' });
    expect((await ana.post('/publish', {})).body.ok).toBe(true);
    await ana.put('/content/bestiary.monster/3', {
      row: { id: 3, family: 'x', level: 1, hp: 5, map: null },
      revision: 1,
    });
    const now = await ana.get('/usage/core-world.map/1');
    expect(short(now.body.uses)).not.toContain('bestiary.monster/3 map');
    expect(short(now.body.live)).toEqual(['bestiary.monster/3 map']);
    expect((await ana.get('/usage/nope.nope/1')).status).toBe(404);
  });

  it('finds formulas that name a row through a key function, and reads only types that can', async () => {
    const ana = await staff('ana@example.com', 'designer');
    await ana.put('/content/bestiary.drop/gel', {
      row: { key: 'gel', monster: 3, item: 'gel', chance: 0.5 },
      revision: 0,
    });
    await ana.put('/content/bestiary.monster/3', {
      row: { id: 3, family: 'x', level: 1, hp: 5, damage: 'drop(gel) * 2 + drop(gel)' },
      revision: 0,
    });
    await ana.put('/content/bestiary.monster/4', {
      row: { id: 4, family: 'x', level: 1, hp: 5, damage: 'drop(bone)' },
      revision: 0,
    });
    const used = await ana.get('/usage/bestiary.drop/gel');
    expect(used.body.uses).toEqual([
      { type: 'bestiary.monster', key: '3', path: 'damage: drop(gel)', label: '' },
    ]);
    expect((await ana.get('/usage/bestiary.drop')).body.counts).toEqual({ gel: 1, bone: 1 });

    // Only drops name monsters: the map layers and every other type are not read.
    const drafts = vi.spyOn(ts.server.content, 'drafts');
    try {
      expect((await ana.get('/usage/bestiary.monster')).body.counts).toEqual({ '3': 1 });
      expect((await ana.get('/usage/bestiary.monster/3')).body.uses).toHaveLength(1);
      expect(new Set(drafts.mock.calls.map(([def]) => def.id))).toEqual(new Set(['bestiary.drop']));
    } finally {
      drafts.mockRestore();
    }
  });
});
