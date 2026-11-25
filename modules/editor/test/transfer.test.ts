import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile, type Server } from '@mmorpg/core';
import { MapGrid, type ModuleContext, type ModuleDefinition } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import world, {
  chunkRows,
  mapChunks,
  maps,
  portals,
  tilesets,
  usePortal,
  type WorldApi,
} from '@mmorpg/module-core-world';
import { enteredWorld, enterWorld, mapEntered } from '@mmorpg/module-sessions';
import editor, { GameFiles, type GameFile } from '../src/index.js';
import {
  ensureDatabase,
  LIVE_DATABASE_URL,
  resetDatabase,
  TEST_DATABASE_URL,
  withClient,
} from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp, signUpWithTwoStep } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

const root = resolve(import.meta.dirname, '../../..');
const ASSETS = resolve(root, 'packages/client-web/public/assets');
/** Each server has its own secrets key, and secrets of its own that never move. */
const TEST_KEY = randomBytes(32).toString('base64');
const LIVE_KEY = randomBytes(32).toString('base64');
const TEST_SECRET = 'test-server-google-secret-0193';
const LIVE_SECRET = 'live-server-google-secret-7741';
const OWNER = 'owner@example.com';
const PLAYER = 'tess.player@example.com';
const PLAYER_CHARACTER = 'Zorblaxa';
const a = { author: 'test' };

// A JSON answer; the assertions check its shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

let modules: ModuleDefinition[];
let test: TestServer;
let exported: Buffer;

/** Reads a game file as the editor does (the reader needs no server). */
const reader = new GameFiles({} as ModuleContext, () => 1 << 30);
const read = (bytes: Buffer): Promise<GameFile> => reader.read(bytes);

/** A game file's lines rewritten, with a checksum that fits them (a made-up file). */
function rewrite(file: Buffer, change: (lines: Json[]) => Json[]): Buffer {
  const lines = gunzipSync(file)
    .toString('utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Json);
  const body = change(lines.slice(0, -1))
    .map((l) => `${JSON.stringify(l)}\n`)
    .join('');
  const end = { kind: 'end', lines: body.split('\n').length - 1, sha256: sha(body) };
  return gzipSync(`${body}${JSON.stringify(end)}\n`);
}
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');

/** A staff member with two-step sign-in, and requests from the editor's own page. */
async function staff(ts: TestServer, email: string, role: string) {
  const { cookie } = await signUpWithTwoStep(ts, email);
  expect((await ts.server.executeCommand('accounts.role', { email, role })).ok).toBe(true);
  return requester(ts, cookie);
}

function requester(ts: TestServer, cookie: string | null) {
  return async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: Json; bytes: Buffer; headers: Headers }> => {
    const raw = body instanceof Uint8Array;
    const res = await fetch(ts.server.url(path), {
      method,
      headers: {
        'sec-fetch-site': 'same-origin',
        ...(cookie && { cookie }),
        ...(body !== undefined && {
          'content-type': raw ? 'application/octet-stream' : 'application/json',
        }),
        ...headers,
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    let json: Json = {};
    try {
      json = JSON.parse(bytes.toString('utf8')) as Json;
    } catch {
      // A file.
    }
    return { status: res.status, body: json, bytes, headers: res.headers };
  };
}

type Request = ReturnType<typeof requester>;

/** Uploads a game file in parts and checks it; returns the upload and the report. */
async function upload(request: Request, file: Buffer, partBytes = Math.ceil(file.length / 3)) {
  const { body } = await request('POST', '/api/editor/transfer/uploads', {});
  const id = body.id as string;
  for (let i = 0, part = 0; i < file.length; i += partBytes, part++) {
    const r = await request(
      'PUT',
      `/api/editor/transfer/uploads/${id}/parts/${part}`,
      file.subarray(i, i + partBytes),
    );
    expect(r.status).toBe(200);
  }
  const check = await request('POST', `/api/editor/transfer/uploads/${id}/check`, {});
  return { id, check };
}

const worldOf = (s: Server) =>
  (s as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get('core-world')!
    .api as WorldApi;
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Json).sort(([p], [q]) => (p < q ? -1 : 1)))
      : x,
  );
/** What a game file holds, in a form two files can be compared by. */
const contents = (f: GameFile) => ({
  content: f.game.content
    .map((c) => ({ ...c, rows: c.rows.map(canonical).sort() }))
    .sort((x, y) => (x.type < y.type ? -1 : 1)),
  assets: f.game.assets.map((x) => `${x.hash}:${x.mime}:${sha(x.data!)}`).sort(),
  strings: canonical(f.game.strings),
  settings: canonical(f.game.settings),
  library: canonical(f.library),
});

/** A character with the first look of each kind, as the creation screen offers them. */
async function newCharacter(ts: TestServer, cookie: string, name: string): Promise<Json> {
  const { options } = (await (await fetch(ts.server.url('/api/characters/creation'))).json()) as {
    options: { category: string; key: string; body_types: string[] }[];
  };
  const appearance: Record<string, string> = {};
  const body = options.find((o) => o.category === 'body')?.key;
  for (const o of options) {
    const fits = !body || o.body_types.length === 0 || o.body_types.includes(body);
    if (!(o.category in appearance) && fits) appearance[o.category] = o.key;
  }
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name, appearance }),
  });
  const { character } = (await res.json()) as Json;
  expect(character).toBeDefined();
  return character as Json;
}

/** Rows of a table of a database, for checks below what a server keeps in memory. */
const rowsOf = async (url: string, sql: string) =>
  (await withClient((db) => db.query(sql), url)).rows as Json[];

/**
 * Room for the many uploads these tests send in a row, at any speed: the upload routes'
 * own limits are for people, and a quick run went past them (a refusal of 429, not the
 * check under test).
 */
const UPLOADS_UNLIMITED = Object.fromEntries(
  [
    'POST /api/editor/transfer/uploads',
    'PUT /api/editor/transfer/uploads/:id/parts/:index',
    'POST /api/editor/transfer/uploads/:id/check',
    'POST /api/editor/transfer/uploads/:id/import',
  ].map((route) => [route, { perSecond: 1000, burst: 1000 }]),
);

/** A live server on its own database, seeded as a new game and published. */
async function liveServer(mods = modules): Promise<TestServer> {
  await resetDatabase(LIVE_DATABASE_URL);
  const ts = testServer(mods, {
    databaseUrl: LIVE_DATABASE_URL,
    serverRole: 'live',
    secretsKey: LIVE_KEY,
    routeRateLimits: UPLOADS_UNLIMITED,
  });
  await ts.server.start();
  await ts.server.seed();
  await ts.server.content.publish(a);
  return ts;
}

beforeAll(async () => {
  await ensureDatabase(LIVE_DATABASE_URL);
  await resetDatabase(TEST_DATABASE_URL);
  const sources = await discoverModules([resolve(root, 'modules')]);
  modules = await loadEnabledModules(sources, await readModulesFile(resolve(root, 'modules.json')));
  test = testServer(modules, {
    serverRole: 'test',
    secretsKey: TEST_KEY,
    routeRateLimits: UPLOADS_UNLIMITED,
  });
  await test.server.start();
  await test.server.seed();
  const owner = await staff(test, OWNER, 'admin');
  // The game built on the test server: a tileset from an LPC sheet, a new map painted with
  // it, a portal to it from the starter field, French text, and settings.
  const png = readFileSync(resolve(ASSETS, 'lpc-tiles/demo.png'));
  const up = await owner('POST', '/api/editor/assets', {
    name: 'Meadow tiles',
    tags: ['outdoor'],
    data: png.toString('base64'),
  });
  expect(up.status).toBe(200);
  const c = test.server.content;
  await c.saveDraft(
    tilesets,
    tilesets.schema.parse({
      key: 'meadow',
      name: 'Meadow',
      image: up.body.asset.hash,
      columns: 8,
      rows: 8,
      cell_px: 32,
      tiles: [{ id: 3, solid: true }],
    }),
    a,
  );
  await c.saveDraft(
    maps,
    maps.schema.parse({
      id: 7,
      name: 'game.map.meadow',
      width: 20,
      height: 16,
      tilesets: ['meadow'],
      spawn_x: 300,
      spawn_y: 260,
      atmosphere: { fog: { color: '#aabbcc', density: 0.2 } },
    }),
    a,
  );
  const grid = new MapGrid({ width: 20, height: 16, tileSize: 32 });
  for (let x = 0; x < 20; x++) grid.tiles.ground0[8 * 20 + x] = 2;
  grid.height[5 * 20 + 5] = 16;
  for (const row of chunkRows(7, grid)) await c.saveDraft(mapChunks, row, a);
  const spawn = (await c.draft(maps, 1))!.row;
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: 50,
      map: 1,
      x: spawn.spawn_x,
      y: spawn.spawn_y,
      target_map: 7,
      target_x: 300,
      target_y: 260,
      label: 'game.portal.meadow',
    }),
    a,
  );
  // Players of the test server, with characters: none of it may go in the file.
  const playerCookie = await signUp(test, PLAYER);
  await newCharacter(test, playerCookie, PLAYER_CHARACTER);
  await test.server.strings.setTranslation('game.map.meadow', 'en', 'Meadow');
  await test.server.strings.setTranslation('game.map.meadow', 'fr', 'Prairie');
  await test.server.settings.set('sessions', { idleTimeoutMinutes: 45 });
  await test.server.settings.set('accounts', {
    minPasswordLength: 12,
    publicUrl: 'https://test.example.com',
  });
  await test.server.configAdmin.setSecret(
    'accounts',
    'signIn.google.clientSecret',
    TEST_SECRET,
    'test',
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  // A draft after the publish: an export holds what players have, not unpublished work.
  await c.saveDraft(maps, maps.schema.parse({ id: 9, width: 10, height: 10 }), a);
  const res = await owner('POST', '/api/editor/transfer/export', {});
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/gzip');
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('content-disposition')).toMatch(/game-test-\d{4}-\d\d-\d\d\.game\.gz/);
  exported = res.bytes;
}, 120_000);

afterAll(async () => {
  await test?.server.stop();
});

describe('a game moved from the test server to the live one (B4.8b)', () => {
  it('holds the published game and no player data, secrets or server addresses', async () => {
    const text = gunzipSync(exported).toString('utf8');
    // The test server has players and characters; none of them is in the file.
    expect(await rowsOf(TEST_DATABASE_URL, 'SELECT name FROM characters')).toEqual([
      { name: PLAYER_CHARACTER },
    ]);
    for (const word of [
      OWNER,
      PLAYER,
      PLAYER_CHARACTER,
      TEST_SECRET,
      TEST_KEY,
      'test.example.com',
      'password',
      'ticket',
    ]) {
      expect(text).not.toContain(word);
    }
    const file = await read(exported);
    expect(file.header).toMatchObject({ format: 1, from: { role: 'test' } });
    const types = new Map(file.game.content.map((c) => [c.type, c]));
    expect(types.get('core-world.map')!.rows.map((r) => r.id)).toEqual([1, 7]);
    expect(file.game.assets.map((x) => x.hash)).toContain(
      sha(readFileSync(resolve(ASSETS, 'lpc-tiles/demo.png'))),
    );
    expect(file.library).toEqual([
      expect.objectContaining({ name: 'Meadow tiles', tags: ['outdoor'] }),
    ]);
    expect(file.game.strings).toMatchObject({ fr: { 'game.map.meadow': 'Prairie' } });
    expect(file.game.settings.sessions).toEqual({ idleTimeoutMinutes: 45 });
    // A server's own settings stay: the address, sign-in providers, security switches.
    expect(file.game.settings.accounts).toEqual({ minPasswordLength: 12 });
    // The export is in the audit log, by account, not by email.
    const audit = await withClient((db) =>
      db.query("SELECT actor, data FROM core_audit_log WHERE action = 'editor.game.exported'"),
    );
    expect(audit.rows).toEqual([
      {
        actor: expect.stringMatching(/^account:\d+$/),
        data: expect.objectContaining({ rows: expect.any(Number) }),
      },
    ]);
  });

  it('imports on a live server unchanged, and a player walks into the moved map', async () => {
    const live = await liveServer();
    try {
      await live.server.settings.set('accounts', { publicUrl: 'https://play.example.com' });
      await live.server.configAdmin.setSecret(
        'accounts',
        'signIn.google.clientSecret',
        LIVE_SECRET,
        'test',
      );
      const owner = await staff(live, OWNER, 'admin');
      // The live server has content of its own the game replaces: a file in its library, a
      // map the test server does not have, and its own change to the starter field.
      const own = readFileSync(resolve(ASSETS, 'lpc-objects/demo-objects.png'));
      const ownAsset = await owner('POST', '/api/editor/assets', {
        name: 'Live only',
        data: own.toString('base64'),
      });
      expect(ownAsset.status).toBe(200);
      const lc = live.server.content;
      await lc.saveDraft(maps, maps.schema.parse({ id: 30, width: 10, height: 10 }), a);
      for (const row of chunkRows(30, new MapGrid({ width: 10, height: 10, tileSize: 32 }))) {
        await lc.saveDraft(mapChunks, row, a);
      }
      const field = (await lc.draft(maps, 1))!.row;
      await lc.saveDraft(maps, { ...field, spawn_x: field.spawn_x + 32 }, a);
      expect((await lc.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
      const before = live.server.content.activeVersion;
      const { id, check } = await upload(owner, exported);
      expect(check.status).toBe(200);
      expect(check.body).toMatchObject({
        ok: true,
        applied: false,
        from: { role: 'test' },
        to: { role: 'live' },
        assets: { added: 1, present: 0 },
        library: { added: 1, changed: 0, removed: 1 },
        strings: { added: 2, changed: 0, removed: 0 },
      });
      expect(check.body.issues.filter((i: Json) => i.severity === 'error')).toEqual([]);
      expect(check.body.content).toContainEqual({
        type: 'core-world.map',
        added: 1,
        changed: 1,
        removed: 1,
        same: 0,
      });
      const accountsSettings = check.body.settings.find((s: Json) => s.module === 'accounts');
      expect(accountsSettings.changed).toEqual(['minPasswordLength']);
      expect(accountsSettings.kept).toEqual(expect.arrayContaining(['publicUrl', 'signIn']));
      // A check changes nothing.
      expect(live.server.content.activeVersion).toBe(before);

      const done = await owner('POST', `/api/editor/transfer/uploads/${id}/import`, {
        note: 'from test',
      });
      expect(done.status).toBe(200);
      expect(done.body).toMatchObject({ ok: true, applied: true });
      expect(live.server.content.activeVersion).toBe(done.body.versionId);

      // Everything read back from live is what test exported: rows, files, text, settings,
      // and nothing of what live had before (its own file stays stored, out of the game).
      const again = await owner('POST', '/api/editor/transfer/export', {});
      expect((await live.server.assets.list()).map((x) => x.hash)).toContain(sha(own));
      expect(await rowsOf(LIVE_DATABASE_URL, 'SELECT name FROM editor_assets')).toEqual([
        { name: 'Meadow tiles' },
      ]);
      expect(contents(await read(again.bytes))).toEqual(contents(await read(exported)));
      // So clients keep the maps they downloaded by hash (B3.10b).
      for (const mapId of [1, 7]) {
        const hashOn = (s: Server) => worldOf(s).payloads.get(s.content.snapshot(), mapId)!.hash;
        expect(hashOn(live.server)).toBe(hashOn(test.server));
      }
      // The live server's own settings and secrets are as they were.
      const group = (await live.server.configAdmin.group('accounts'))!;
      expect(group.value).toMatchObject({
        publicUrl: 'https://play.example.com',
        minPasswordLength: 12,
      });
      expect(group.secrets.find((s) => s.path === 'signIn.google.clientSecret')).toMatchObject({
        set: true,
      });
      expect(await live.server.secrets.get('accounts', 'signIn.google.clientSecret')).toBe(
        LIVE_SECRET,
      );
      // The drafts are the imported game too, so the next publish on live does not undo it.
      expect((await live.server.content.draft(maps, 7))?.row.name).toBe('game.map.meadow');
      expect(live.server.strings.t('game.map.meadow', {}, 'fr')).toBe('Prairie');
      // In the audit log, with what it changed.
      const audit = await withClient(
        (db) => db.query("SELECT actor, target FROM core_audit_log WHERE action = 'game.imported'"),
        LIVE_DATABASE_URL,
      );
      expect(audit.rows).toEqual([
        {
          actor: expect.stringMatching(/^account:\d+$/),
          target: `content-version:${done.body.versionId}`,
        },
      ]);

      // A player on the live server walks through the portal into the moved map.
      const cookie = await signUp(live, 'mira@example.com');
      const character = await newCharacter(live, cookie, 'Mira');
      const { ticket } = (await (
        await fetch(live.server.url('/api/accounts/ticket'), {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: '{}',
        })
      ).json()) as Json;
      const client = new GameClient();
      let entered: { mapId: number } | undefined;
      let arrived: { mapId: number; mapHash: string } | undefined;
      client.on(enteredWorld, (m) => (entered = m));
      client.on(mapEntered, (m) => (arrived = m));
      client.register(enterWorld, usePortal);
      await client.connect({ url: live.server.wsUrl(), clientBuild: 1, token: ticket as string });
      client.send(enterWorld, { characterId: character.id });
      client.flush();
      const tick = (cond: () => boolean, what: string) =>
        until(() => (live.server.runTick(), cond()), 3000, what);
      await tick(() => entered !== undefined, 'entered');
      client.send(usePortal, { portal: 50 });
      client.flush();
      await tick(() => arrived !== undefined, 'in the meadow');
      expect(arrived!.mapId).toBe(7);
      const map = await fetch(live.server.url(`/api/core-world/maps/7?hash=${arrived!.mapHash}`));
      expect(map.status).toBe(200);
      client.close();

      // The version before the import is kept: a bad import's content is rolled back like a
      // publish's (its translations, settings and library stay as imported).
      await live.server.content.rollback(before, a);
      expect(live.server.content.activeVersion).toBe(before);
      expect(live.server.content.snapshot().get(maps, 30)).toBeDefined();
    } finally {
      await live.server.stop();
    }
  }, 60_000);

  it('refuses a file it cannot trust, and leaves the live server as it was', async () => {
    const live = await liveServer();
    try {
      const owner = await staff(live, OWNER, 'admin');
      const before = live.server.content.activeVersion;
      const stringsBefore = await rowsOf(LIVE_DATABASE_URL, 'SELECT key FROM i18n_strings');
      const settingsBefore = await rowsOf(
        LIVE_DATABASE_URL,
        'SELECT module_id, settings FROM core_module_settings ORDER BY module_id',
      );
      const errorsOf = async (file: Buffer) => {
        const { id, check } = await upload(owner, file);
        if (check.status !== 200) return { status: check.status, error: check.body.error };
        const done = await owner('POST', `/api/editor/transfer/uploads/${id}/import`, {});
        expect(done.body.applied).toBe(false);
        return {
          status: done.status,
          errors: (done.body.issues as Json[])
            .filter((i) => i.severity === 'error')
            .map((i) => i.message as string),
        };
      };
      // Not a game file; one cut short or changed on the way.
      expect(await errorsOf(Buffer.from('hello'))).toMatchObject({ error: 'not_a_game_file' });
      expect(await errorsOf(gzipSync(gunzipSync(exported).subarray(0, 5000)))).toMatchObject({
        error: 'damaged',
      });
      const raw = gunzipSync(exported);
      const flipped = Buffer.from(raw);
      flipped[raw.indexOf('Meadow tiles')] = 'X'.charCodeAt(0);
      expect(await errorsOf(gzipSync(flipped))).toMatchObject({ error: 'damaged' });
      // A newer format, or content of a schema newer than this server runs.
      expect(
        await errorsOf(rewrite(exported, (l) => [{ ...l[0], format: 2 }, ...l.slice(1)])),
      ).toMatchObject({ error: 'unknown_format' });
      const newer = await errorsOf(
        rewrite(exported, (l) =>
          l.map((x) =>
            x.kind === 'type' && x.type === 'core-world.map' ? { ...x, schemaVersion: 99 } : x,
          ),
        ),
      );
      expect(newer.errors!.join('\n')).toMatch(/schema version 99, newer than module core-world/);
      // A module this server does not run; a row that breaks its schema; a broken reference.
      const unknown = await errorsOf(
        rewrite(exported, (l) => [
          ...l,
          { kind: 'type', type: 'pets.pet', module: 'pets', schemaVersion: 1, rows: 0 },
        ]),
      );
      expect(unknown.errors!.join('\n')).toMatch(/enable pets in modules.json/);
      const badRow = await errorsOf(
        rewrite(exported, (l) =>
          l.map((x) =>
            x.kind === 'row' && x.type === 'core-world.map' && x.row.id === 7
              ? { ...x, row: { ...x.row, width: -3 } }
              : x,
          ),
        ),
      );
      expect(badRow.errors!.length).toBeGreaterThan(0);
      const brokenLink = await errorsOf(
        rewrite(exported, (l) =>
          l.map((x) =>
            x.kind === 'row' && x.type === 'core-world.portal'
              ? { ...x, row: { ...x.row, target_map: 404 } }
              : x,
          ),
        ),
      );
      expect(brokenLink.errors).toContain('unknown target map 404');
      // A file whose bytes do not match their hash.
      const forged = await errorsOf(
        rewrite(exported, (l) =>
          l.map((x) =>
            x.kind === 'asset' ? { ...x, data: Buffer.from('forged').toString('base64') } : x,
          ),
        ),
      );
      expect(forged.errors!.join('\n')).toMatch(/damaged: its bytes do not match its hash/);
      // A file content names that is neither in the game file nor here: players would get
      // nothing for the tileset.
      const tileset = sha(readFileSync(resolve(ASSETS, 'lpc-tiles/demo.png')));
      const lost = await errorsOf(rewrite(exported, (l) => l.filter((x) => x.kind !== 'asset')));
      expect(lost.errors).toContain(
        `content names the file ${tileset}, which is neither in the game file nor on this server`,
      );
      // Nothing changed: the version, the drafts, the files, the text, the settings and the
      // library, in the database itself.
      expect(live.server.content.activeVersion).toBe(before);
      expect(await live.server.content.draft(maps, 7)).toBeUndefined();
      expect(await live.server.assets.list()).toEqual([]);
      expect(
        await rowsOf(LIVE_DATABASE_URL, 'SELECT active_version_id FROM core_content_state'),
      ).toEqual([{ active_version_id: before }]);
      expect(await rowsOf(LIVE_DATABASE_URL, 'SELECT key FROM i18n_strings')).toEqual(
        stringsBefore,
      );
      expect(
        await rowsOf(
          LIVE_DATABASE_URL,
          'SELECT module_id, settings FROM core_module_settings ORDER BY module_id',
        ),
      ).toEqual(settingsBefore);
      expect(await rowsOf(LIVE_DATABASE_URL, 'SELECT hash FROM editor_assets')).toEqual([]);
    } finally {
      await live.server.stop();
    }
  }, 60_000);

  it('lets only an admin with two-step sign-in move a game, from the editor itself', async () => {
    const live = await liveServer();
    try {
      // Publishers and moderators, two-step or not, cannot move a game.
      const publisher = await staff(live, 'pub@example.com', 'publisher');
      const moderator = await staff(live, 'mod@example.com', 'gm');
      for (const who of [publisher, moderator]) {
        expect((await who('GET', '/api/editor/transfer')).status).toBe(403);
        expect((await who('POST', '/api/editor/transfer/export', {})).status).toBe(403);
        expect((await who('POST', '/api/editor/transfer/uploads', {})).status).toBe(403);
        expect((await who('PUT', '/api/editor/transfer/uploads/x/parts/0', exported)).status).toBe(
          403,
        );
        expect((await who('POST', '/api/editor/transfer/uploads/x/check', {})).status).toBe(403);
        expect((await who('POST', '/api/editor/transfer/uploads/x/import', {})).status).toBe(403);
        expect((await who('DELETE', '/api/editor/transfer/uploads/x')).status).toBe(403);
      }
      const plain = requester(live, await signUp(live, 'admin2@example.com'));
      await live.server.executeCommand('accounts.role', {
        email: 'admin2@example.com',
        role: 'admin',
      });
      expect((await plain('GET', '/api/editor/transfer')).body).toMatchObject({
        error: 'mfa_required',
      });
      const owner = await staff(live, OWNER, 'admin');
      expect(
        (await owner('POST', '/api/editor/transfer/export', {}, { 'sec-fetch-site': 'cross-site' }))
          .body,
      ).toMatchObject({ error: 'bad_origin' });
      // Parts go in order; an upload is its owner's only.
      const { body } = await owner('POST', '/api/editor/transfer/uploads', {});
      expect(
        (await owner('PUT', `/api/editor/transfer/uploads/${body.id}/parts/1`, exported)).body,
      ).toMatchObject({ error: 'part_out_of_order', next: 0 });
      const other = await staff(live, 'boss@example.com', 'admin');
      expect(
        (await other('PUT', `/api/editor/transfer/uploads/${body.id}/parts/0`, exported)).status,
      ).toBe(404);
      const summary = await owner('GET', '/api/editor/transfer');
      expect(summary.body).toMatchObject({ role: 'live', types: expect.any(Number) });
      const access = await owner('GET', '/api/editor/access');
      expect(access.body).toMatchObject({ transfer: true, play: true, role: 'live' });
      expect((await publisher('GET', '/api/editor/access')).body).toMatchObject({
        transfer: false,
        play: true,
      });
    } finally {
      await live.server.stop();
    }
  }, 60_000);

  it("never carries a server's own security switches, either way", async () => {
    // A test server that loosened them for its staff, and named itself.
    const saved = (await test.server.configAdmin.group('accounts'))!.value;
    const loose = {
      minPasswordLength: 12,
      publicUrl: 'https://test.example.com',
      totpRequired: false,
      totpRoles: ['admin'],
      secureCookies: false,
      secondPassword: 'off',
      freeFailures: 500,
      maxLockSeconds: 1,
      legal: { gameName: 'Moved Realm', siteUrl: 'https://test.example.com' },
    };
    await test.server.settings.set('accounts', loose);
    try {
      // Read out, only what belongs to the game is there.
      const game = await test.server.transfer.read();
      expect(game.settings.accounts).toEqual({
        minPasswordLength: 12,
        legal: { gameName: 'Moved Realm' },
      });
    } finally {
      await test.server.settings.set('accounts', {
        minPasswordLength: saved.minPasswordLength,
        publicUrl: saved.publicUrl,
      });
    }
    // A file that carries them anyway (made by hand, or by an older engine) changes none
    // of them on a live server that has its own.
    const live = await liveServer();
    try {
      const strict = {
        totpRequired: true,
        totpRoles: ['admin', 'gm', 'designer', 'publisher', 'support'],
        secureCookies: false,
        secondPassword: 'required',
        freeFailures: 3,
        maxLockSeconds: 1800,
        legal: { siteUrl: 'https://play.example.com' },
      };
      await live.server.settings.set('accounts', strict);
      const owner = await staff(live, OWNER, 'admin');
      const file = rewrite(exported, (l) =>
        l.map((x) =>
          x.kind === 'settings' && x.module === 'accounts'
            ? { ...x, values: { ...x.values, ...loose, secureCookies: true } }
            : x,
        ),
      );
      const { id, check } = await upload(owner, file);
      expect(check.body.ok).toBe(true);
      const report = check.body.settings.find((x: Json) => x.module === 'accounts');
      expect(report.kept).toEqual(
        expect.arrayContaining([
          'totpRequired',
          'totpRoles',
          'secureCookies',
          'secondPassword',
          'freeFailures',
          'maxLockSeconds',
          'publicUrl',
          'signIn',
          'legal.siteUrl',
        ]),
      );
      expect(report.changed).toEqual(
        expect.arrayContaining(['minPasswordLength', 'legal.gameName']),
      );
      const done = await owner('POST', `/api/editor/transfer/uploads/${id}/import`, {});
      expect(done.body).toMatchObject({ ok: true, applied: true });
      const value = (await live.server.configAdmin.group('accounts'))!.value;
      expect(value).toMatchObject({
        ...strict,
        legal: { siteUrl: 'https://play.example.com', gameName: 'Moved Realm' },
        minPasswordLength: 12,
      });
    } finally {
      await live.server.stop();
    }
  }, 60_000);

  it("checks the file's text with the file's translations", async () => {
    const live = await liveServer();
    try {
      // Missing text refuses a publish here; the file brings the text its content names.
      await live.server.settings.set('editor', { missingStrings: 'block' });
      const owner = await staff(live, OWNER, 'admin');
      const withText = rewrite(exported, (l) =>
        l.map((x) =>
          x.kind === 'strings' && x.locale === 'en'
            ? { ...x, strings: { ...x.strings, 'game.portal.meadow': 'To the meadow' } }
            : x,
        ),
      );
      const ok = (await upload(owner, withText)).check.body;
      expect(ok.issues.filter((i: Json) => /game\.(map|portal)\.meadow/.test(i.message))).toEqual(
        [],
      );
      expect(ok.ok).toBe(true);
      // A file that lacks the text of a key its content names is refused, by that key.
      const without = rewrite(withText, (l) =>
        l.map((x) => {
          if (x.kind !== 'strings' || x.locale !== 'en') return x;
          const { 'game.map.meadow': _gone, ...rest } = x.strings as Record<string, string>;
          return { ...x, strings: rest };
        }),
      );
      const refused = (await upload(owner, without)).check.body;
      expect(refused.ok).toBe(false);
      expect(
        refused.issues.filter(
          (i: Json) => i.severity === 'error' && i.message.includes('game.map.meadow'),
        ),
      ).toHaveLength(1);
    } finally {
      await live.server.stop();
    }
  }, 60_000);

  it('leaves the content types a file does not carry as players have them, drafts unpublished', async () => {
    const live = await liveServer();
    try {
      const kits = 'characters.starting-kit';
      const { def } = live.server.content.typeOf(kits)!;
      const [published] = [...live.server.content.activeRows(kits).values()];
      expect(published).toBeDefined();
      // A designer's change on live, saved but not published.
      await live.server.content.saveDraft(def, { ...published!, gold: 777 }, a);
      const owner = await staff(live, OWNER, 'admin');
      // A game from a server that does not run characters.
      const file = rewrite(exported, (l) =>
        l.filter((x) => !(x.kind === 'type' || x.kind === 'row') || x.type !== kits),
      );
      const { id, check } = await upload(owner, file);
      expect(check.body).toMatchObject({ ok: true, kept: [kits] });
      expect(check.body.issues).toContainEqual(
        expect.objectContaining({
          severity: 'warning',
          contentType: kits,
          message: expect.stringMatching(/its drafts stay unpublished/),
        }),
      );
      const done = await owner('POST', `/api/editor/transfer/uploads/${id}/import`, {});
      expect(done.body).toMatchObject({ ok: true, applied: true });
      // Players still have the published kit; the draft is still only a draft.
      const key = String(published!.key);
      expect(live.server.content.activeRows(kits).get(key)).toEqual(published);
      const drafts = await live.server.content.draftRows(kits);
      expect(drafts.find((d) => d.row.key === key)?.row.gold).toBe(777);
      // The file's own types are in the new version.
      expect(live.server.content.snapshot().get(maps, 7)).toBeDefined();
    } finally {
      await live.server.stop();
    }
  }, 60_000);

  it('reads a large game file in steps, so the server plays on meanwhile', async () => {
    // About 24 MB of text in 2,400 lines.
    const text = 'x'.repeat(10_000);
    const big = rewrite(exported, (l) => [
      ...l,
      ...Array.from({ length: 2_400 }, (_, i) => ({
        kind: 'strings',
        locale: `x${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (Math.floor(i / 26) % 26))}`,
        strings: { [`k${i}`]: text },
      })),
    ]);
    // Turns of the event loop while it is read (ticks, players and requests run in them).
    let turns = 0;
    let on = true;
    const spin = () => {
      if (!on) return;
      turns++;
      setImmediate(spin);
    };
    spin();
    const file = await read(big);
    on = false;
    expect(file.rawBytes).toBeGreaterThan(24_000_000);
    expect(turns).toBeGreaterThan(5);
  });

  it('refuses an export before anything is published', async () => {
    await resetDatabase(LIVE_DATABASE_URL);
    const empty = testServer(modules, { databaseUrl: LIVE_DATABASE_URL, secretsKey: LIVE_KEY });
    await empty.server.start();
    try {
      const owner = await staff(empty, OWNER, 'admin');
      expect((await owner('POST', '/api/editor/transfer/export', {})).body).toMatchObject({
        error: 'nothing_published',
      });
    } finally {
      await empty.server.stop();
    }
  });

  it('moves a game with only the modules it runs, the rest disabled', async () => {
    const few = [accounts, world, editor];
    const live = await liveServer(few);
    try {
      // From the test server: its other modules' content is refused by name.
      const owner = await staff(live, OWNER, 'admin');
      const { check } = await upload(owner, exported);
      expect(check.body.ok).toBe(false);
      expect(
        check.body.issues.some((i: Json) => /enable characters in modules\.json/.test(i.message)),
      ).toBe(true);
      // A file of this module set moves whole.
      const file = await owner('POST', '/api/editor/transfer/export', {});
      const { id, check: same } = await upload(owner, file.bytes);
      expect(same.body).toMatchObject({ ok: true });
      const done = await owner('POST', `/api/editor/transfer/uploads/${id}/import`, {});
      expect(done.body).toMatchObject({ ok: true, applied: true });
      const after = await owner('POST', '/api/editor/transfer/export', {});
      expect(contents(await read(after.bytes)).content).toEqual(
        contents(await read(file.bytes)).content,
      );
    } finally {
      await live.server.stop();
    }
  }, 60_000);
});

describe('the kernel import (B4.8b)', () => {
  it('writes all of a game or nothing', async () => {
    const live = await liveServer();
    try {
      const file = await read(exported);
      const db = async () => ({
        state: await rowsOf(LIVE_DATABASE_URL, 'SELECT active_version_id FROM core_content_state'),
        versions: await rowsOf(
          LIVE_DATABASE_URL,
          'SELECT id FROM core_content_versions ORDER BY id',
        ),
        strings: await rowsOf(
          LIVE_DATABASE_URL,
          'SELECT key, locale, text FROM i18n_strings ORDER BY key, locale',
        ),
        settings: await rowsOf(
          LIVE_DATABASE_URL,
          'SELECT module_id, settings, revision FROM core_module_settings ORDER BY module_id',
        ),
        library: await rowsOf(LIVE_DATABASE_URL, 'SELECT hash FROM editor_assets'),
        maps: await rowsOf(
          LIVE_DATABASE_URL,
          'SELECT id FROM core_world_maps WHERE content_version_id = 0 ORDER BY id',
        ),
      });
      const before = {
        db: await db(),
        version: live.server.content.activeVersion,
        assets: await live.server.assets.list(),
        strings: live.server.strings.allTranslations(),
        sessions: await live.server.configAdmin.group('sessions'),
      };
      // A failure in the last write of the transaction undoes every one before it.
      // The editor's library rows are written in the same transaction, so they go too.
      await expect(
        live.server.transfer.apply(file.game, {
          by: 'test',
          within: async (tx) => {
            await tx.query(
              `INSERT INTO editor_assets (game_id, hash, name, kind, mime, size, tags, uploaded_by)
               VALUES (1, $1, 'half', 'image', 'image/png', 1, '[]', 'test')`,
              [file.game.assets[0]!.hash],
            );
            throw new Error('the disk is full');
          },
        }),
      ).rejects.toThrow('the disk is full');
      expect(live.server.content.activeVersion).toBe(before.version);
      expect(await live.server.assets.list()).toEqual(before.assets);
      expect(live.server.strings.allTranslations()).toEqual(before.strings);
      expect((await live.server.configAdmin.group('sessions'))!.revision).toBe(
        before.sessions!.revision,
      );
      expect(await live.server.content.draft(maps, 7)).toBeUndefined();
      // In the database too, not only in memory: no version, text, setting or library row.
      expect(await db()).toEqual(before.db);
      // And then it goes in whole.
      const done = await live.server.transfer.apply(file.game, { by: 'test' });
      expect(done).toMatchObject({ ok: true, applied: true });
      expect((await live.server.configAdmin.group('sessions'))!.value.idleTimeoutMinutes).toBe(45);
    } finally {
      await live.server.stop();
    }
  }, 60_000);
});
