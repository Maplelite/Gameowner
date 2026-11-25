import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contentTableSql,
  coreEvents,
  defineContentType,
  defineModule,
  secret,
  serverLocal,
  serverLocalPathsOf,
  z,
  type GameData,
  type ModuleContext,
} from '@mmorpg/sdk';
import { configFromEnv } from '../src/config.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

const monsters = defineContentType({
  id: 'bestiary.monster',
  table: 'bestiary_monsters',
  key: 'id',
  schemaVersion: 2,
  schema: z.object({
    id: z.number().int(),
    name: z.string().min(1),
    hp: z.number().int().positive(),
    level: z.number().int().min(1),
  }),
  migrations: { 1: (row) => ({ ...row, level: Math.max(1, Math.floor((row.hp as number) / 10)) }) },
});

const settingsSchema = z.object({
  spawnRate: z.number().default(1).describe('How fast monsters come back.'),
  feed: z
    .object({
      url: serverLocal(z.string().default('').describe('Where this server sends its feed.')),
      user: z.string().default('').describe('The feed account.'),
      key: secret('The feed key').optional(),
    })
    .prefault({}),
});

let ctxOf: ModuleContext;
const bestiary = defineModule({
  manifest: { id: 'bestiary', version: '1.0.0', layer: 'gameplay', tables: ['bestiary_monsters'] },
  register(ctx) {
    ctxOf = ctx;
    ctx.db.registerMigrations([
      {
        id: '0001_monsters',
        sql: contentTableSql(
          'bestiary_monsters',
          'id integer NOT NULL, name text NOT NULL, hp integer NOT NULL, level integer NOT NULL',
          'id',
        ),
      },
    ]);
    ctx.content.register(monsters);
    ctx.settings.register(settingsSchema, { boundSecrets: { 'feed.key': ['feed.user'] } });
    ctx.http.route({
      method: 'POST',
      path: '/bytes',
      access: 'public',
      rateLimit: { perSecond: 10, burst: 10 },
      handler: (req) => ({
        status: 200,
        body: { buffer: Buffer.isBuffer(req.body), size: (req.body as Buffer).length },
      }),
    });
  },
});

let ts: TestServer;
const a = { author: 'test' };

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([bestiary], {
    serverRole: 'live',
    secretsKey: randomBytes(32).toString('base64'),
  });
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const activations = () => {
  const seen: number[] = [];
  ts.server.events.on('test', coreEvents.contentActivated.name, (p) => {
    seen.push((p as { versionId: number }).versionId);
  });
  return seen;
};

describe('a test or a live server (B4.8b)', () => {
  it('says which in /healthz and to modules', async () => {
    const health = (await (await fetch(ts.server.url('/healthz'))).json()) as { role: string };
    expect(health.role).toBe('live');
    expect(ctxOf.serverRole).toBe('live');
  });

  it('takes the role from SERVER_ROLE: test when unset, and nothing else', () => {
    expect(configFromEnv({ SERVER_ROLE: 'live' }).serverRole).toBe('live');
    expect(configFromEnv({ SERVER_ROLE: 'test' }).serverRole).toBe('test');
    expect(configFromEnv({}).serverRole).toBe('test');
    // A typo stops the server at start instead of running a live one as a test one.
    for (const typo of ['Live', 'production', 'prod']) {
      expect(() => configFromEnv({ SERVER_ROLE: typo })).toThrow(/serverRole|SERVER_ROLE/);
    }
  });

  it('gives a route raw bytes as a Buffer', async () => {
    const res = await fetch(ts.server.url('/api/bestiary/bytes'), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array([1, 2, 3, 0, 255]),
    });
    expect(await res.json()).toEqual({ buffer: true, size: 5 });
  });
});

describe('draft snapshots (B4.8b)', () => {
  it('reads the drafts with a version id below zero, new each time, and activates nothing', async () => {
    await ts.server.content.saveDraft(monsters, { id: 1, name: 'Slime', hp: 20, level: 2 }, a);
    expect((await ts.server.content.publish(a)).ok).toBe(true);
    const active = ts.server.content.activeVersion;
    await ts.server.content.saveDraft(monsters, { id: 2, name: 'Bat', hp: 10, level: 1 }, a);
    // A row a downgrade would leave: it does not fit the schema now.
    await withClient((db) =>
      db.query(
        "INSERT INTO bestiary_monsters (game_id, content_version_id, schema_version, id, name, hp, level) VALUES (1, 0, 2, 3, '', 5, 1)",
      ),
    );
    const seen = activations();
    const one = await ts.server.content.draftSnapshot();
    const two = await ts.server.content.draftSnapshot();
    expect(one.snapshot.versionId).toBeLessThan(0);
    expect(two.snapshot.versionId).toBeLessThan(one.snapshot.versionId);
    expect([...one.snapshot.all(monsters).keys()]).toEqual(['1', '2']);
    expect(one.skipped).toEqual([
      expect.objectContaining({ contentType: 'bestiary.monster', key: '3', severity: 'error' }),
    ]);
    expect(ts.server.content.activeVersion).toBe(active);
    expect(ts.server.content.snapshot().get(monsters, 2)).toBeUndefined();
    expect(seen).toEqual([]);
    // A space can run on it: it says so.
    const space = ts.server.spaces.create('map', { contentVersion: one.snapshot.versionId });
    expect(space.contentVersion).toBe(one.snapshot.versionId);
    expect(ts.server.spaces.create('map').contentVersion).toBe(active);
  });
});

describe('game files (B4.8b)', () => {
  it('refuses modules that are not configAdmin', async () => {
    await expect(ctxOf.transfer.read()).rejects.toThrow(/configAdmin/);
  });

  it('reads the game: the active version, its files, translations, the settings that travel', async () => {
    await ts.server.content.saveDraft(monsters, { id: 1, name: 'Slime', hp: 20, level: 2 }, a);
    await ts.server.content.publish(a);
    await ts.server.content.saveDraft(monsters, { id: 2, name: 'Draft', hp: 10, level: 1 }, a);
    const kept = await ts.server.assets.put(new Uint8Array([9, 9, 9]), 'image/png');
    // A file nothing names any more (an import replaced its content) is not the game's.
    await ts.server.assets.put(new Uint8Array([7, 7]), 'image/png');
    await ts.server.strings.setTranslation('bestiary.slime', 'fr', 'Gelée');
    await ts.server.settings.set('bestiary', {
      spawnRate: 2,
      feed: { url: 'https://feed.example', user: 'me' },
    });
    await ts.server.configAdmin.setSecret('bestiary', 'feed.key', 'k-123', 'test');
    // The files: those the content names, and those asked for (the editor's library).
    const game = await ts.server.transfer.read({ files: [kept.hash] });
    expect(game.content).toEqual([
      {
        type: 'bestiary.monster',
        module: 'bestiary',
        schemaVersion: 2,
        rows: [{ id: 1, name: 'Slime', hp: 20, level: 2 }],
      },
    ]);
    expect(game.assets).toEqual([
      expect.objectContaining({ hash: kept.hash, mime: 'image/png', size: 3 }),
    ]);
    expect((await ts.server.transfer.read()).assets).toEqual([]);
    expect(game.strings).toEqual({ fr: { 'bestiary.slime': 'Gelée' } });
    // The server-local address and the field the secret is bound to stay; so does the secret.
    expect(game.settings).toEqual({ bestiary: { spawnRate: 2 } });
    expect(JSON.stringify(game)).not.toContain('k-123');
    expect(serverLocalPathsOf(settingsSchema)).toEqual(['feed.url']);
  });

  it('upgrades an older file, refuses a newer one, and applies all of it at once', async () => {
    await ts.server.settings.set('bestiary', {
      feed: { url: 'https://live.example', user: 'live' },
    });
    await ts.server.configAdmin.setSecret('bestiary', 'feed.key', 'live-key', 'test');
    await ts.server.strings.setTranslation('bestiary.old', 'en', 'Old');
    const game: GameData = {
      content: [
        {
          type: 'bestiary.monster',
          module: 'bestiary',
          schemaVersion: 1,
          rows: [{ id: 5, name: 'Wolf', hp: 40 }],
        },
      ],
      strings: { en: { 'bestiary.wolf': 'Wolf' } },
      settings: { bestiary: { spawnRate: 3, feed: { url: 'https://test.example', user: 'x' } } },
      assets: [],
    };
    const newer = await ts.server.transfer.check({
      ...game,
      content: [{ ...game.content[0]!, schemaVersion: 3 }],
    });
    expect(newer.ok).toBe(false);
    expect(newer.issues[0]!.message).toMatch(/newer than module bestiary supports here \(2\)/);
    const report = await ts.server.transfer.check(game);
    expect(report).toMatchObject({
      ok: true,
      content: [{ type: 'bestiary.monster', added: 1, changed: 0, removed: 0, same: 0 }],
      strings: { added: 1, changed: 0, removed: 1 },
      settings: [{ module: 'bestiary', changed: ['spawnRate'], kept: ['feed.url', 'feed.user'] }],
    });
    const seen = activations();
    const done = await ts.server.transfer.apply(game, { by: 'account:1', note: 'moved' });
    expect(done).toMatchObject({ ok: true, applied: true });
    expect(seen).toEqual([done.versionId]);
    // Upgraded by the module's own migration, as stored rows are.
    expect(ts.server.content.snapshot().get(monsters, 5)).toEqual({
      id: 5,
      name: 'Wolf',
      hp: 40,
      level: 4,
    });
    expect((await ts.server.content.versions())[0]).toMatchObject({
      author: 'account:1',
      note: 'moved',
    });
    expect(ts.server.strings.allTranslations()).toEqual({ en: { 'bestiary.wolf': 'Wolf' } });
    const group = (await ts.server.configAdmin.group('bestiary'))!;
    expect(group.value).toEqual({
      spawnRate: 3,
      feed: { url: 'https://live.example', user: 'live' },
    });
    expect(await ts.server.secrets.get('bestiary', 'feed.key')).toBe('live-key');
    const audit = await withClient((db) =>
      db.query("SELECT actor, target FROM core_audit_log WHERE action = 'game.imported'"),
    );
    expect(audit.rows).toEqual([
      { actor: 'account:1', target: `content-version:${done.versionId}` },
    ]);
  });
});
