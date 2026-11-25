import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ContentConflictError,
  contentTableSql,
  coreEvents,
  defineContentType,
  defineModule,
  z,
  type ModuleContext,
} from '@mmorpg/sdk';
import type pg from 'pg';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

const v1Schema = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  hp: z.number().int().positive(),
});
const v2Schema = v1Schema.extend({ level: z.number().int().min(1) });

const monstersV1 = defineContentType({
  id: 'bestiary.monster',
  table: 'bestiary_monsters',
  key: 'id',
  schema: v1Schema,
  schemaVersion: 1,
});
const monstersV2 = defineContentType({
  id: 'bestiary.monster',
  table: 'bestiary_monsters',
  key: 'id',
  schema: v2Schema,
  schemaVersion: 2,
  // Rows stored before level existed are upgraded in memory, never rewritten.
  migrations: {
    1: (row) => ({ ...row, level: row.level ?? Math.max(1, Math.floor((row.hp as number) / 10)) }),
  },
  validate: (rows, ctx) => {
    const names = new Set<string>();
    for (const r of rows) {
      if (names.has(r.name)) ctx.error(`duplicate name ${r.name}`, String(r.id));
      names.add(r.name);
    }
  },
});

const migrations = [
  {
    id: '0001_monsters',
    sql: contentTableSql(
      'bestiary_monsters',
      'id integer NOT NULL, name text NOT NULL, hp integer NOT NULL',
      'id',
    ),
  },
  { id: '0002_level', sql: 'ALTER TABLE bestiary_monsters ADD COLUMN level integer' },
];

let bestiaryCtx: ModuleContext;
const bestiary = (type: typeof monstersV1 | typeof monstersV2, version = '1.0.0') =>
  defineModule({
    manifest: { id: 'bestiary', version, layer: 'gameplay', tables: ['bestiary_monsters'] },
    register: (ctx) => {
      bestiaryCtx = ctx;
      ctx.db.registerMigrations(migrations);
      ctx.content.register(type);
    },
  });

let current: TestServer;

beforeEach(async () => {
  await resetDatabase();
});

afterEach(async () => {
  await current.server.stop();
});

async function boot(type: typeof monstersV1 | typeof monstersV2 = monstersV2) {
  current = testServer([bestiary(type)]);
  await current.server.start();
  return current.server;
}

describe('drafts', () => {
  it('saves with optimistic concurrency and audits every edit', async () => {
    await boot();
    const content = bestiaryCtx.content;
    const a = await content.saveDraft(
      monstersV2,
      { id: 1, name: 'Snail', hp: 15, level: 1 },
      { expectedRevision: 0 },
    );
    expect(a.revision).toBe(1);
    await content.saveDraft(
      monstersV2,
      { id: 1, name: 'Blue Snail', hp: 20, level: 2 },
      { expectedRevision: 1, author: 'designer@example.com' },
    );
    await expect(
      content.saveDraft(
        monstersV2,
        { id: 1, name: 'Red Snail', hp: 30, level: 3 },
        { expectedRevision: 1 },
      ),
    ).rejects.toBeInstanceOf(ContentConflictError);
    expect((await content.drafts(monstersV2)).map((d) => [d.row.name, d.revision])).toEqual([
      ['Blue Snail', 2],
    ]);
    await expect(
      content.saveDraft(monstersV2, { id: 2, name: '', hp: 1, level: 1 }),
    ).rejects.toThrow();
    const audit = await current.server.db.query(
      'SELECT action, row_key, revision, author FROM core_content_audit ORDER BY id',
    );
    expect(audit).toEqual([
      { action: 'save', row_key: '1', revision: 1, author: 'bestiary' },
      { action: 'save', row_key: '1', revision: 2, author: 'designer@example.com' },
    ]);
  });

  it('saves many rows in one transaction: all of them, or none on a conflict (B4.2b)', async () => {
    await boot();
    const content = bestiaryCtx.content;
    const row = (id: number, name: string) => ({ id, name, hp: 10, level: 1 });
    await content.saveDraft(monstersV2, row(1, 'Snail'));
    const saved = await content.saveDrafts(
      [
        { def: monstersV2, row: row(1, 'Blue Snail'), expectedRevision: 1 },
        { def: monstersV2, row: row(2, 'Slime'), expectedRevision: 0 },
      ],
      { author: 'dee@example.com' },
    );
    expect(saved).toEqual([
      { contentType: 'bestiary.monster', key: '1', revision: 2 },
      { contentType: 'bestiary.monster', key: '2', revision: 1 },
    ]);
    // One stale row stops all of them, the new row included.
    await expect(
      content.saveDrafts([
        { def: monstersV2, row: row(3, 'Bat'), expectedRevision: 0 },
        { def: monstersV2, row: row(1, 'Red Snail'), expectedRevision: 1 },
      ]),
    ).rejects.toMatchObject({ key: '1', currentRevision: 2 });
    await expect(
      content.saveDrafts([
        { def: monstersV2, row: row(4, 'Rat'), expectedRevision: 0 },
        { def: monstersV2, row: row(4, 'Rat'), expectedRevision: 0 },
      ]),
    ).rejects.toThrow('twice');
    expect(
      (await content.drafts(monstersV2)).map((d) => [d.row.id, d.row.name, d.revision]),
    ).toEqual([
      [1, 'Blue Snail', 2],
      [2, 'Slime', 1],
    ]);
    const audit = await current.server.db.query(
      'SELECT row_key, revision, author FROM core_content_audit ORDER BY id',
    );
    expect(audit.slice(1)).toEqual([
      { row_key: '1', revision: 2, author: 'dee@example.com' },
      { row_key: '2', revision: 1, author: 'dee@example.com' },
    ]);
  });

  it('refuses a new key someone else saved while the save waited for it (B4.2b)', async () => {
    await boot();
    const content = bestiaryCtx.content;
    const row = (id: number, name: string) => ({ id, name, hp: 10, level: 1 });
    // Another editor's save of a new key, not committed yet: there is no row to lock.
    const insertBy = async (c: pg.Client, id: number) => {
      await c.query('BEGIN');
      await c.query(
        `INSERT INTO bestiary_monsters (game_id, content_version_id, revision, schema_version, id, name, hp, level)
         VALUES (1, 0, 1, 2, $1, 'Bat', 10, 1)`,
        [id],
      );
    };
    /** Waits until a save is held up behind the open insert. */
    const blocked = async () => {
      for (let i = 0; i < 400; i++) {
        const waiting = await current.server.db.query<{ n: string }>(
          "SELECT count(*) AS n FROM pg_locks WHERE NOT granted AND locktype = 'transactionid'",
        );
        if (Number(waiting[0]!.n) > 0) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('the save never waited');
    };
    await withClient(async (other) => {
      await insertBy(other, 5);
      const many = content.saveDrafts([
        { def: monstersV2, row: row(5, 'Rat'), expectedRevision: 0 },
        { def: monstersV2, row: row(6, 'Mole'), expectedRevision: 0 },
      ]);
      await blocked();
      await other.query('COMMIT');
      await expect(many).rejects.toMatchObject({ key: '5', currentRevision: 1 });

      await insertBy(other, 7);
      const one = content.saveDraft(monstersV2, row(7, 'Rat'), { expectedRevision: 0 });
      await blocked();
      await other.query('COMMIT');
      await expect(one).rejects.toBeInstanceOf(ContentConflictError);

      // A save that names no revision replaces it, at the revision after its own.
      await insertBy(other, 8);
      const any = content.saveDraft(monstersV2, row(8, 'Rat'));
      await blocked();
      await other.query('COMMIT');
      expect((await any).revision).toBe(2);
    });
    expect(
      (await content.drafts(monstersV2)).map((d) => [d.row.id, d.row.name, d.revision]),
    ).toEqual([
      [5, 'Bat', 1],
      [7, 'Bat', 1],
      [8, 'Rat', 2],
    ]);
  });

  it('checks rows as if they were saved, without saving them (B4.2b)', async () => {
    await boot();
    const content = bestiaryCtx.content;
    await content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 10, level: 1 });
    await content.saveDraft(monstersV2, { id: 2, name: 'Slime', hp: 10, level: 1 });
    expect(await content.validate()).toEqual([]);
    const issues = await content.validate({
      with: [
        // Row 2 renamed to Snail: the names clash; row 3 is new and fails its schema.
        { def: monstersV2, row: { id: 2, name: 'Snail', hp: 10, level: 1 } },
        { def: monstersV2, row: { id: 3, name: 'Bat', hp: -1, level: 1 } },
      ],
    });
    expect(issues).toEqual([
      expect.objectContaining({
        severity: 'error',
        key: '3',
        message: expect.stringContaining('hp'),
      }),
      expect.objectContaining({ severity: 'error', key: '2', message: 'duplicate name Snail' }),
    ]);
    expect(await content.validate()).toEqual([]);
  });
});

describe('publish', () => {
  it('validates, promotes drafts to an immutable version and hot-swaps', async () => {
    const server = await boot();
    const content = bestiaryCtx.content;
    const activated: number[] = [];
    bestiaryCtx.events.on(coreEvents.contentActivated, (e) => void activated.push(e.versionId));
    await content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 15, level: 1 });
    await content.saveDraft(monstersV2, { id: 2, name: 'Snail', hp: 50, level: 5 });
    const failed = await content.publish({ author: 'tester' });
    expect(failed.ok).toBe(false);
    expect(failed.issues).toEqual([
      {
        severity: 'error',
        contentType: 'bestiary.monster',
        key: '2',
        message: 'duplicate name Snail',
      },
    ]);
    expect(content.activeVersion).toBe(0);

    await content.saveDraft(monstersV2, { id: 2, name: 'Mushroom', hp: 50, level: 5 });
    const ok = await content.publish({ author: 'tester', note: 'first' });
    expect(ok.ok).toBe(true);
    expect(content.activeVersion).toBe(ok.versionId);
    expect(activated).toEqual([ok.versionId]);
    expect(content.snapshot().get(monstersV2, 2)).toEqual({
      id: 2,
      name: 'Mushroom',
      hp: 50,
      level: 5,
    });

    // A space keeps the version it started with while new spaces get the new one.
    const oldMap = server.spaces.create('map');
    await content.saveDraft(monstersV2, { id: 3, name: 'Slime', hp: 30, level: 3 });
    const second = await content.publish({ author: 'tester' });
    expect(oldMap.contentVersion).toBe(ok.versionId);
    expect(server.spaces.create('map').contentVersion).toBe(second.versionId);
    expect(content.snapshot().all(monstersV2).size).toBe(3);

    // Editing a draft does not touch the published version.
    await content.saveDraft(monstersV2, { id: 3, name: 'King Slime', hp: 900, level: 30 });
    expect(content.snapshot().get(monstersV2, 3)?.name).toBe('Slime');

    await content.rollback(ok.versionId!, { author: 'tester' });
    expect(content.snapshot().all(monstersV2).size).toBe(2);
    expect(activated).toEqual([ok.versionId, second.versionId, ok.versionId]);
  });

  it('survives a restart with the same active version', async () => {
    await boot();
    await bestiaryCtx.content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 15, level: 1 });
    const { versionId } = await bestiaryCtx.content.publish({ author: 't' });
    await current.server.stop();
    await boot();
    expect(bestiaryCtx.content.activeVersion).toBe(versionId);
    expect(bestiaryCtx.content.snapshot().get(monstersV2, 1)?.name).toBe('Snail');
  });

  it('keeps only the last 20 versions', async () => {
    await boot();
    for (let i = 1; i <= 22; i++) {
      await bestiaryCtx.content.saveDraft(monstersV2, {
        id: 1,
        name: `Snail ${i}`,
        hp: 10,
        level: 1,
      });
      await bestiaryCtx.content.publish({ author: 't' });
    }
    const versions = await bestiaryCtx.content.versions();
    expect(versions).toHaveLength(20);
    expect(versions[0]!.id).toBe(22);
    await expect(bestiaryCtx.content.rollback(1, { author: 't' })).rejects.toThrow(
      /does not exist/,
    );
    const rows = await current.server.db.query(
      'SELECT DISTINCT content_version_id FROM bestiary_monsters',
    );
    expect(rows).toHaveLength(21); // 20 versions plus the drafts
  });
});

describe('publishRows', () => {
  it('publishes only the named drafts and leaves the others as drafts', async () => {
    await boot();
    const content = bestiaryCtx.content;
    await content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 15, level: 1 });
    const first = await content.publish({ author: 'tester', note: 'first' });
    // The owner edits row 1 and has an unfinished row 3; the update brings rows 2 and 4.
    await content.saveDraft(monstersV2, { id: 1, name: 'Blue Snail', hp: 20, level: 2 });
    await content.saveDraft(monstersV2, { id: 3, name: 'Unfinished', hp: 5, level: 1 });
    await content.saveDraft(monstersV2, { id: 2, name: 'Mushroom', hp: 50, level: 5 });
    await content.saveDraft(monstersV2, { id: 4, name: 'Slime', hp: 30, level: 3 });
    const before = await content.drafts(monstersV2);
    const activated: number[] = [];
    bestiaryCtx.events.on(coreEvents.contentActivated, (e) => void activated.push(e.versionId));

    const result = await content.publishRows({
      author: 'seed',
      note: 'update',
      rows: [
        { def: monstersV2, key: 2 },
        { def: monstersV2, key: 4 },
      ],
    });
    expect(result.ok).toBe(true);
    expect(activated).toEqual([result.versionId]);
    const live = content.snapshot();
    expect([...live.all(monstersV2).keys()].sort()).toEqual(['1', '2', '4']);
    // Row 1 stays as it was published; row 3 is not live.
    expect(live.get(monstersV2, 1)?.name).toBe('Snail');
    expect(live.get(monstersV2, 2)?.name).toBe('Mushroom');
    // Every draft is untouched, with its revision.
    expect(await content.drafts(monstersV2)).toEqual(before);
    const versions = await content.versions();
    expect(versions.map((v) => [v.id, v.author, v.note])).toEqual([
      [result.versionId, 'seed', 'update'],
      [first.versionId, 'tester', 'first'],
    ]);
    // Survives a restart as the live version.
    const id = result.versionId!;
    await content.rollback(first.versionId!, { author: 'tester' });
    expect(content.snapshot().all(monstersV2).size).toBe(1);
    await content.rollback(id, { author: 'tester' });
    expect(content.snapshot().all(monstersV2).size).toBe(3);
  });

  it("does not check the owner's other drafts", async () => {
    await boot();
    const content = bestiaryCtx.content;
    // Two drafts share a name, which a full publish refuses.
    await content.saveDraft(monstersV2, { id: 1, name: 'Twin', hp: 1, level: 1 });
    await content.saveDraft(monstersV2, { id: 2, name: 'Twin', hp: 1, level: 1 });
    await content.saveDraft(monstersV2, { id: 3, name: 'Fresh', hp: 9, level: 1 });
    expect((await content.publish({ author: 'tester' })).ok).toBe(false);
    const result = await content.publishRows({
      author: 'seed',
      rows: [{ def: monstersV2, key: 3 }],
    });
    expect(result.ok).toBe(true);
    expect([...content.snapshot().all(monstersV2).keys()]).toEqual(['3']);
    expect(await content.drafts(monstersV2)).toHaveLength(3);
  });

  it('refuses everything when a named row fails a check, or has no draft', async () => {
    await boot();
    const content = bestiaryCtx.content;
    await content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 15, level: 1 });
    await content.publish({ author: 'tester' });
    const version = content.activeVersion;
    await content.saveDraft(monstersV2, { id: 2, name: 'Snail', hp: 15, level: 1 });
    await content.saveDraft(monstersV2, { id: 3, name: 'Fine', hp: 15, level: 1 });
    const drafts = await content.drafts(monstersV2);
    const versions = await content.versions();

    const dup = await content.publishRows({
      author: 'seed',
      rows: [
        { def: monstersV2, key: 3 },
        { def: monstersV2, key: 2 },
      ],
    });
    expect(dup.ok).toBe(false);
    expect(dup.issues.map((i) => [i.key, i.message])).toEqual([['2', 'duplicate name Snail']]);
    const missing = await content.publishRows({
      author: 'seed',
      rows: [
        { def: monstersV2, key: 3 },
        { def: monstersV2, key: 99 },
      ],
    });
    expect(missing.ok).toBe(false);
    expect(missing.issues[0]).toMatchObject({ key: '99', message: 'has no draft to publish' });

    expect(content.activeVersion).toBe(version);
    expect([...content.snapshot().all(monstersV2).keys()]).toEqual(['1']);
    expect(await content.drafts(monstersV2)).toEqual(drafts);
    expect(await content.versions()).toEqual(versions);
  });
});

describe('publishRows with given rows and a changed base', () => {
  it("publishes a given row instead of the draft's and leaves the draft as it is", async () => {
    await boot();
    const content = bestiaryCtx.content;
    await content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 15, level: 1 });
    await content.publish({ author: 'tester' });
    // The owner renamed row 1 and has not published; the update adds hp to the live row.
    await content.saveDraft(monstersV2, { id: 1, name: 'Blue Snail', hp: 15, level: 1 });
    const draft = await content.drafts(monstersV2);
    const result = await content.publishRows({
      author: 'seed',
      rows: [{ def: monstersV2, key: 1, row: { id: 1, name: 'Snail', hp: 40, level: 1 } }],
    });
    expect(result.ok).toBe(true);
    expect(content.snapshot().get(monstersV2, 1)).toMatchObject({ name: 'Snail', hp: 40 });
    expect(await content.drafts(monstersV2)).toEqual(draft);
    // The given row is checked: a duplicate name refuses it, and a row of another key too.
    await content.saveDraft(monstersV2, { id: 2, name: 'Slime', hp: 5, level: 1 });
    const version = content.activeVersion;
    const dup = await content.publishRows({
      author: 'seed',
      rows: [{ def: monstersV2, key: 2, row: { id: 2, name: 'Snail', hp: 5, level: 1 } }],
    });
    expect(dup.ok).toBe(false);
    const other = await content.publishRows({
      author: 'seed',
      rows: [{ def: monstersV2, key: 2, row: { id: 3, name: 'Slime', hp: 5, level: 1 } }],
    });
    expect(other.ok).toBe(false);
    expect(content.activeVersion).toBe(version);
  });

  it('builds on the version the database holds, not the one this process loaded', async () => {
    await boot();
    const content = bestiaryCtx.content;
    await content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 15, level: 1 });
    const v1 = await content.publish({ author: 'tester' });
    await content.saveDraft(monstersV2, { id: 2, name: 'Mushroom', hp: 50, level: 5 });
    await content.publish({ author: 'tester' });
    // Another process published meanwhile: the database holds a different version than this
    // process has in memory.
    await withClient(async (c) => {
      await c.query('UPDATE core_content_state SET active_version_id = $1', [v1.versionId]);
    });
    await content.saveDraft(monstersV2, { id: 3, name: 'Slime', hp: 30, level: 3 });
    const result = await content.publishRows({
      author: 'seed',
      rows: [{ def: monstersV2, key: 3 }],
    });
    expect(result.ok).toBe(true);
    expect([...content.snapshot().all(monstersV2).keys()].sort()).toEqual(['1', '3']);
  });
});

describe('schema versions', () => {
  it('upgrades older content in memory and refuses rollback to a newer schema', async () => {
    await boot(monstersV1);
    await bestiaryCtx.content.saveDraft(monstersV1, { id: 1, name: 'Snail', hp: 45 });
    const v1 = await bestiaryCtx.content.publish({ author: 't' });

    // The module upgrades to schema 2; old rows load through the migration.
    await current.server.reloadModule('bestiary', bestiary(monstersV2, '1.1.0'));
    expect(bestiaryCtx.content.snapshot().get(monstersV2, 1)).toEqual({
      id: 1,
      name: 'Snail',
      hp: 45,
      level: 4,
    });
    const stored = await current.server.db.query(
      'SELECT level, schema_version FROM bestiary_monsters WHERE content_version_id = $1',
      [v1.versionId],
    );
    expect(stored).toEqual([{ level: null, schema_version: 1 }]);

    await bestiaryCtx.content.saveDraft(monstersV2, { id: 1, name: 'Snail', hp: 45, level: 9 });
    const v2 = await bestiaryCtx.content.publish({ author: 't' });

    // A module version that cannot read the active content is refused and the old one kept.
    await expect(
      current.server.reloadModule('bestiary', bestiary(monstersV1, '1.0.0')),
    ).rejects.toThrow(/previous version restored: .*newer than module bestiary supports/);
    expect(bestiaryCtx.content.snapshot().get(monstersV2, 1)?.level).toBe(9);

    // Back on version 1 content, the downgrade loads; rolling forward to schema-2 content is refused.
    await bestiaryCtx.content.rollback(v1.versionId!, { author: 't' });
    await current.server.reloadModule('bestiary', bestiary(monstersV1, '1.0.0'));
    await expect(bestiaryCtx.content.rollback(v2.versionId!, { author: 't' })).rejects.toThrow(
      /schema version 2, but module bestiary supports 1/,
    );
    expect(bestiaryCtx.content.activeVersion).toBe(v1.versionId);
  });
});
