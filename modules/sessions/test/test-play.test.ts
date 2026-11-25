import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { MapGrid, standardEvents } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits, type CharactersApi } from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps, portals, usePortal } from '@mmorpg/module-core-world';
import type { WorldApi } from '@mmorpg/module-core-world';
import movement, { moveSnapshot } from '@mmorpg/module-movement';
import sessions, {
  enteredWorld,
  enterRefused,
  enterWorld,
  mapEntered,
  type SessionsApi,
} from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
const a = { author: 'test' };

/** A blank map in the drafts, with a wall across its top row. */
async function draftMap(id: number, size = 20) {
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id, width: size, height: size }), a);
  const grid = new MapGrid({ width: size, height: size, tileSize: 32 });
  for (let cx = 0; cx < size * 2; cx++) grid.setSolidCell(cx, 0, true);
  for (const row of chunkRows(id, grid)) await c.saveDraft(mapChunks, row, a);
}

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, sessions]);
  await ts.server.start();
  const c = ts.server.content;
  await draftMap(1);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
  // Unpublished: maps 7 and 8, a portal from 7 to 8 and one from 8 back to map 1.
  await draftMap(7);
  await draftMap(8);
  const portal = (o: Record<string, unknown>) => portals.schema.parse(o);
  await c.saveDraft(
    portals,
    portal({ id: 10, map: 7, x: 200, y: 200, target_map: 8, target_x: 300, target_y: 300 }),
    a,
  );
  await c.saveDraft(
    portals,
    portal({ id: 11, map: 8, x: 300, y: 300, target_map: 1, target_x: 120, target_y: 120 }),
    a,
  );
});

afterEach(async () => {
  await ts.server.stop();
});

const tick = (cond: () => boolean, what: string, ms = 3000) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    ms,
    what,
  );

const worldApi = () =>
  (ts.server as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get('core-world')!
    .api as WorldApi;
const sessionsApi = () =>
  (ts.server as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get('sessions')!
    .api as SessionsApi;

/** A signed-in account and its requests. */
async function person(email: string, role?: string) {
  const device = `device-${email}`;
  const cookie = await signUp(ts, email, { device });
  if (role) await ts.server.executeCommand('accounts.role', { email, role });
  const send = async (method: string, path: string, body?: unknown, headers = {}) => {
    const res = await fetch(ts.server.url(path), {
      method,
      headers: {
        cookie: `${cookie}; mmorpg_device=${device}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as Record<string, any> };
  };
  return { email, cookie, send };
}

type Person = Awaited<ReturnType<typeof person>>;

/** Enters the world with a character over a new connection. */
async function play(p: Person, characterId: number) {
  const { body } = await p.send('POST', '/api/accounts/ticket', {});
  const client = new GameClient();
  const seen = {
    entered: undefined as { mapId: number; x: number; y: number; mapHash: string } | undefined,
    maps: [] as { mapId: number; mapHash: string }[],
    refused: [] as string[],
    /** Every other entity a snapshot showed. */
    saw: new Set<number>(),
    /** Snapshots received, to wait for some after a change. */
    snapshots: 0,
    closed: undefined as string | undefined,
  };
  client.on(enteredWorld, (m) => (seen.entered = m));
  client.on(mapEntered, (m) => void seen.maps.push(m));
  client.on(enterRefused, (m) => void seen.refused.push(m.reason));
  client.on(moveSnapshot, (s) => {
    seen.snapshots++;
    for (const e of s.entities) if (e.id !== s.you) seen.saw.add(e.id);
  });
  client.onClose((reason) => (seen.closed = reason));
  client.register(enterWorld, usePortal);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: body.ticket as string });
  client.send(enterWorld, { characterId });
  client.flush();
  return { client, seen };
}

const characterRows = (ids: number[]) =>
  withClient(async (db) => {
    const r = await db.query('SELECT * FROM characters WHERE id = ANY($1) ORDER BY id', [ids]);
    return r.rows;
  });

describe('test play from the editor (B4.8b)', () => {
  it('plays unpublished maps in a private copy without touching the live world', async () => {
    const maya = await person('maya@example.com', 'designer');
    const mira = await person('mira@example.com');
    // Mira plays on the live map 1; Maya has a live character of her own too.
    const own = (await maya.send('POST', '/api/characters', { name: 'Maya' })).body.character;
    const pat = (await mira.send('POST', '/api/characters', { name: 'Mira' })).body.character;
    const live = await play(mira, pat.id);
    await tick(() => live.seen.entered !== undefined, 'mira in');
    const mayaLive = await play(maya, own.id);
    await tick(() => mayaLive.seen.entered !== undefined, 'maya in');
    const before = await characterRows([own.id, pat.id]);
    const version = ts.server.content.activeVersion;

    // Maya starts a test play at a spot of unpublished map 7.
    const started = await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 });
    expect(started.status).toBe(200);
    const tp = started.body.testPlay;
    expect(tp).toMatchObject({ owner: true, start: { mapId: 7, x: 160, y: 160 }, players: 1 });
    expect(ts.server.content.activeVersion).toBe(version);
    // Not a character of hers: the list still has only her own.
    const list = (await maya.send('GET', '/api/characters')).body.characters;
    expect(list.map((c: { id: number }) => c.id)).toEqual([own.id]);

    const tester = await play(maya, tp.characterId);
    await tick(() => tester.seen.entered !== undefined, 'tester in');
    expect(tester.seen.entered).toMatchObject({ mapId: 7, x: 160, y: 160 });
    // Her live character plays on: a test play is not play in the live world.
    expect(mayaLive.seen.closed).toBeUndefined();
    const w = worldApi();
    const copySpaces = w.list().filter((i) => i.copy === tp.id);
    expect(copySpaces.map((i) => i.mapId)).toEqual([7]);
    expect(copySpaces[0]!.space.contentVersion).toBeLessThan(0);
    // No live space opened for an unpublished map.
    expect(
      w
        .list()
        .filter((i) => i.copy === null)
        .map((i) => i.mapId),
    ).toEqual([1]);

    // Its map is served to her, and to nobody else.
    const hash = tester.seen.entered!.mapHash;
    const mapAs = async (who?: Person) =>
      (
        await fetch(ts.server.url(`/api/core-world/maps/7?hash=${hash}`), {
          headers: who ? { cookie: who.cookie } : {},
        })
      ).status;
    expect(await mapAs(maya)).toBe(200);
    expect(await mapAs(mira)).toBe(404);
    expect(await mapAs()).toBe(404);

    // The live players see nobody new; the tester sees nobody from the live world. Both
    // get snapshots meanwhile, so a leak would show.
    const testerEntity = sessionsApi().presence(tp.characterId)!.entity;
    const fresh = (n = 3) => {
      const from = [live.seen.snapshots, tester.seen.snapshots];
      return tick(
        () => live.seen.snapshots >= from[0]! + n && tester.seen.snapshots >= from[1]! + n,
        'snapshots after the change',
      );
    };
    await fresh();
    await tick(() => live.seen.saw.size > 0, 'mira sees maya');
    expect(live.seen.saw.has(testerEntity)).toBe(false);
    expect(tester.seen.saw.size).toBe(0);

    // A portal leads to the copy's own map 8, and on to the copy's map 1, never a live one.
    const walkTo = (x: number, y: number) => {
      const e = sessionsApi().presence(tp.characterId)!.entity;
      w.moveTo(e, w.spaceOf(e)!.id, { x, y });
    };
    walkTo(200, 200);
    tester.client.send(usePortal, { portal: 10 });
    tester.client.flush();
    await tick(() => tester.seen.maps.length === 1, 'on map 8');
    expect(tester.seen.maps[0]!.mapId).toBe(8);
    walkTo(300, 300);
    tester.client.send(usePortal, { portal: 11 });
    tester.client.flush();
    await tick(() => tester.seen.maps.length === 2, 'on map 1 of the copy');
    const e = sessionsApi().presence(tp.characterId)!.entity;
    expect(w.instance(w.spaceOf(e)!.id)).toMatchObject({ mapId: 1, copy: tp.id });
    // On map 1 of the copy, where Mira plays on the live map 1: still nobody in common.
    await fresh();
    expect(live.seen.saw.has(testerEntity) || live.seen.saw.has(e)).toBe(false);
    expect(tester.seen.saw.size).toBe(0);

    // A publish meanwhile switches the live field, not the copy.
    expect((await ts.server.content.publish(a)).ok).toBe(true);
    expect(
      w
        .list()
        .filter((i) => i.copy === tp.id)
        .every((i) => !i.stale),
    ).toBe(true);

    // Stopped: the tester's connection closes, the copy goes, and so does the test character.
    expect((await maya.send('DELETE', `/api/sessions/test-plays/${tp.id}`)).status).toBe(200);
    await tick(() => tester.seen.closed !== undefined, 'tester closed');
    expect(tester.seen.closed).toBe('test_play_ended');
    expect(w.list().some((i) => i.copy === tp.id)).toBe(false);
    const left = await withClient((db) =>
      db.query('SELECT count(*)::int AS n FROM characters WHERE test_play'),
    );
    expect(left.rows[0].n).toBe(0);
    // The live characters are as they were.
    expect(await characterRows([own.id, pat.id])).toEqual(before);
    expect(mayaLive.seen.closed).toBeUndefined();
    live.client.close();
    mayaLive.client.close();
    const audit = await withClient((db) =>
      db.query(
        "SELECT action FROM core_audit_log WHERE action LIKE 'sessions.test-play.%' ORDER BY id",
      ),
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'sessions.test-play.started',
      'sessions.test-play.ended',
    ]);
  });

  it('never saves a test into a live character', async () => {
    const maya = await person('maya@example.com', 'designer');
    const own = (await maya.send('POST', '/api/characters', { name: 'Maya' })).body.character;
    const rows = () =>
      withClient(
        async (db) => (await db.query('SELECT * FROM characters WHERE id = $1', [own.id])).rows,
      );
    const before = await rows();
    const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 }))
      .body.testPlay;
    const tester = await play(maya, tp.characterId);
    await tick(() => tester.seen.entered !== undefined, 'tester in');
    // The character has left once character.left-world comes, after its save.
    let left = false;
    ts.server.events.on('test', standardEvents.characterLeftWorld.name, (p) => {
      if ((p as { characterId: number }).characterId === tp.characterId) left = true;
    });
    tester.client.close();
    await until(() => left, 3000, 'tester left');
    const saved = await withClient((db) =>
      db.query('SELECT map_id FROM characters WHERE id = $1', [tp.characterId]),
    );
    // Its own row holds where it was; the player's own character is as it was.
    expect(saved.rows[0].map_id).toBe(7);
    expect(await rows()).toEqual(before);
    // Nobody in it: it ends after testPlayIdleSeconds, and its character goes.
    await sessionsApi().testPlays.sweep(0);
    expect(sessionsApi().testPlays.get(tp.id)).toBeUndefined();
    const ended = await withClient((db) =>
      db.query("SELECT data FROM core_audit_log WHERE action = 'sessions.test-play.ended'"),
    );
    expect(ended.rows).toEqual([{ data: { reason: 'idle', players: 1 } }]);
    const gone = await withClient((db) =>
      db.query('SELECT 1 FROM characters WHERE id = $1', [tp.characterId]),
    );
    expect(gone.rows).toEqual([]);
  });

  it('lets invited staff in with the code, and no one else', async () => {
    const maya = await person('maya@example.com', 'designer');
    const ana = await person('ana@example.com', 'publisher');
    const gm = await person('gus@example.com', 'gm');
    const mira = await person('mira@example.com');
    const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 }))
      .body.testPlay;
    const join = (p: Person, code: string) =>
      p.send('POST', `/api/sessions/test-plays/${tp.id}/join`, { code });
    // A player and a moderator have no editor.play: they cannot start, list, stop or join
    // one. A wrong code finds nothing.
    for (const p of [gm, mira]) {
      expect((await join(p, tp.code)).status).toBe(403);
      expect(
        (await p.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 })).status,
      ).toBe(403);
      expect((await p.send('GET', '/api/sessions/test-plays')).status).toBe(403);
      expect((await p.send('DELETE', `/api/sessions/test-plays/${tp.id}`)).status).toBe(403);
    }
    expect((await join(ana, 'not-the-code')).body).toMatchObject({ error: 'not_found' });
    const joined = await join(ana, tp.code);
    expect(joined.status).toBe(200);
    expect(joined.body.testPlay).toMatchObject({ owner: false, players: 2 });
    expect(joined.body.testPlay.characterId).not.toBe(tp.characterId);
    // Both play in the same copy and see each other.
    const one = await play(maya, tp.characterId);
    const two = await play(ana, joined.body.testPlay.characterId);
    await tick(() => one.seen.entered !== undefined && two.seen.entered !== undefined, 'both in');
    await tick(() => one.seen.saw.size === 1 && two.seen.saw.size === 1, 'see each other');
    // A character of another account is not hers to play.
    const theft = await play(mira, joined.body.testPlay.characterId);
    await tick(() => theft.seen.refused.length > 0, 'refused');
    expect(theft.seen.refused).toEqual(['not_found']);
    // Only the owner stops it.
    expect((await ana.send('DELETE', `/api/sessions/test-plays/${tp.id}`)).body).toMatchObject({
      error: 'not_owner',
    });
    // A new test play of hers ends this one, for everyone in it.
    expect(
      (await maya.send('POST', '/api/sessions/test-plays', { map: 8, x: 100, y: 100 })).status,
    ).toBe(200);
    await tick(() => one.seen.closed !== undefined && two.seen.closed !== undefined, 'ended');
    expect(two.seen.closed).toBe('test_play_ended');
    // Its characters are gone, and one that comes back finds nothing.
    const again = await play(ana, joined.body.testPlay.characterId);
    await tick(() => again.seen.refused.length > 0, 'refused again');
    expect(again.seen.refused).toEqual(['not_found']);
    again.client.close();
    theft.client.close();
    // Every step is in the audit log, with who did it.
    const ids = await withClient((db) =>
      db.query(
        "SELECT id, email FROM accounts_accounts WHERE email IN ('maya@example.com', 'ana@example.com')",
      ),
    );
    const idOf = (email: string) => ids.rows.find((r) => r.email === email)!.id;
    const audit = await withClient((db) =>
      db.query(
        `SELECT actor, action, target, data FROM core_audit_log
         WHERE action LIKE 'sessions.test-play.%' ORDER BY id`,
      ),
    );
    expect(audit.rows.map((r) => [r.action, r.actor, r.target])).toEqual([
      ['sessions.test-play.started', `account:${idOf('maya@example.com')}`, `test-play:${tp.id}`],
      ['sessions.test-play.joined', `account:${idOf('ana@example.com')}`, `test-play:${tp.id}`],
      ['sessions.test-play.ended', `account:${idOf('maya@example.com')}`, `test-play:${tp.id}`],
      ['sessions.test-play.started', `account:${idOf('maya@example.com')}`, expect.any(String)],
    ]);
    expect(audit.rows[2].data).toEqual({ reason: 'replaced', players: 2 });
  });

  it('keeps the running test play when a new start is refused', async () => {
    const maya = await person('maya@example.com', 'designer');
    const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 }))
      .body.testPlay;
    const tester = await play(maya, tp.characterId);
    await tick(() => tester.seen.entered !== undefined, 'tester in');
    // A start on a wall, outside the map or on no map: refused, and the last one plays on.
    for (const [body, error] of [
      [{ map: 8, x: 40, y: 8 }, 'spot_blocked'],
      [{ map: 8, x: 9000, y: 8 }, 'bad_spot'],
      [{ map: 99, x: 40, y: 40 }, 'no_map'],
    ] as const) {
      expect((await maya.send('POST', '/api/sessions/test-plays', body)).body).toMatchObject({
        error,
      });
    }
    for (let i = 0; i < 3; i++) ts.server.runTick();
    expect(tester.seen.closed).toBeUndefined();
    expect(sessionsApi().testPlays.get(tp.id)).toBeDefined();
    expect(sessionsApi().presence(tp.characterId)).toBeDefined();
    const listed = (await maya.send('GET', '/api/sessions/test-plays')).body.testPlays;
    expect(listed.map((p: { id: string }) => p.id)).toEqual([tp.id]);
    tester.client.close();
  });

  it('takes the pixel a start spot is in, inside the map and off the walls', async () => {
    const maya = await person('maya@example.com', 'designer');
    const start = (x: number, y: number) =>
      maya.send('POST', '/api/sessions/test-plays', { map: 7, x, y });
    // Map 7 is 20 tiles of 32 px: x 639.6 is in its last pixel, so it is 639, not 640.
    const edge = await start(639.6, 160.4);
    expect(edge.status).toBe(200);
    expect(edge.body.testPlay.start).toEqual({ mapId: 7, x: 639, y: 160 });
    const rows = await characterRows([edge.body.testPlay.characterId]);
    expect(rows[0]).toMatchObject({ map_id: 7, x: 639, y: 160 });
    // y 15.6 is in the wall across the top: refused, not moved down to 16.
    expect((await start(100, 15.6)).body).toMatchObject({ error: 'spot_blocked' });
    expect((await start(640, 160)).body).toMatchObject({ error: 'bad_spot' });
    expect((await start(-0.5, 160)).body).toMatchObject({ error: 'bad_spot' });
  });

  it('refuses a missing map, a spot outside it or in a wall, and another site', async () => {
    const maya = await person('maya@example.com', 'designer');
    const mira = await person('mira@example.com');
    const start = (body: unknown, headers = {}) =>
      maya.send('POST', '/api/sessions/test-plays', body, headers);
    expect((await start({ map: 99, x: 10, y: 10 })).body).toMatchObject({
      error: 'no_map',
      messageKey: 'sessions.test_play.no_map',
    });
    expect((await start({ map: 7, x: 700, y: 10 })).body).toMatchObject({ error: 'bad_spot' });
    expect((await start({ map: 7, x: 40, y: 8 })).body).toMatchObject({ error: 'spot_blocked' });
    expect((await start({ map: 7 })).body).toMatchObject({ error: 'bad_request' });
    expect(
      (await start({ map: 7, x: 160, y: 160 }, { 'sec-fetch-site': 'cross-site' })).body,
    ).toMatchObject({ error: 'bad_origin' });
    expect(
      (await mira.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 })).status,
    ).toBe(403);
    // Refused starts leave no copy and no character behind.
    expect(
      worldApi()
        .list()
        .some((i) => i.copy !== null),
    ).toBe(false);
    const n = await withClient((db) =>
      db.query('SELECT count(*)::int AS n FROM characters WHERE test_play'),
    );
    expect(n.rows[0].n).toBe(0);
  });

  it('runs on the drafts as saved when it started, and leaves out a draft that does not fit', async () => {
    const maya = await person('maya@example.com', 'designer');
    // A draft row a module downgrade would leave: it does not fit the schema now.
    await withClient((db) =>
      db.query(
        'UPDATE core_world_portals SET radius = -5 WHERE content_version_id = 0 AND id = 11',
      ),
    );
    const started = await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 });
    expect(started.status).toBe(200);
    // Left out of the test and refused by publish alike, it is listed once.
    const about11 = started.body.issues.filter(
      (i: { contentType?: string; key?: string }) =>
        i.contentType === 'core-world.portal' && i.key === '11',
    );
    expect(about11).toEqual([
      {
        severity: 'error',
        contentType: 'core-world.portal',
        key: '11',
        message: expect.any(String),
      },
    ]);
    const copy = worldApi().copy(started.body.testPlay.id)!;
    expect(copy.snapshot.get(portals, 11)).toBeUndefined();
    expect(copy.snapshot.get(portals, 10)).toBeDefined();
    // A draft saved after the start is not in it: it runs on the drafts as they were.
    const c = ts.server.content;
    await c.saveDraft(
      portals,
      portals.schema.parse({
        id: 12,
        map: 7,
        x: 400,
        y: 400,
        target_map: 8,
        target_x: 1,
        target_y: 1,
      }),
      a,
    );
    await c.saveDraft(maps, maps.schema.parse({ id: 7, width: 30, height: 30 }), a);
    expect(copy.snapshot.get(portals, 12)).toBeUndefined();
    expect(copy.snapshot.get(maps, 7)!.width).toBe(20);
    const space = worldApi().copyField(copy.id, 7);
    expect(worldApi().instance(space.id)!.map.width).toBe(20);
  });

  it('plays the drafts of a published map while live players keep the published one', async () => {
    const maya = await person('maya@example.com', 'designer');
    const mira = await person('mira@example.com');
    const pat = (await mira.send('POST', '/api/characters', { name: 'Mira' })).body.character;
    const live = await play(mira, pat.id);
    await tick(() => live.seen.entered !== undefined, 'mira in');
    // Map 1 is live; its draft now has a wall where the published one has open ground.
    const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    for (let cx = 0; cx < 40; cx++) grid.setSolidCell(cx, 0, true);
    for (let cy = 0; cy < 40; cy++) grid.setSolidCell(20, cy, true);
    for (const row of chunkRows(1, grid)) await ts.server.content.saveDraft(mapChunks, row, a);
    const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 1, x: 100, y: 100 }))
      .body.testPlay;
    const tester = await play(maya, tp.characterId);
    await tick(() => tester.seen.entered !== undefined, 'tester in');
    const w = worldApi();
    const at = { x: 20 * 16 + 4, y: 200 };
    // The tester's map 1 has the draft's wall, the live one has none.
    const testerSpace = w.spaceOf(sessionsApi().presence(tp.characterId)!.entity)!;
    const liveSpace = w.spaceOf(sessionsApi().presence(pat.id)!.entity)!;
    expect(testerSpace.id).not.toBe(liveSpace.id);
    expect(w.instance(testerSpace.id)!.grid.solidAt(at.x, at.y)).toBe(true);
    expect(w.instance(liveSpace.id)!.grid.solidAt(at.x, at.y)).toBe(false);
    // Each downloads the map it plays: the tester's hash is the draft's.
    const testerHash = tester.seen.entered!.mapHash;
    const liveHash = live.seen.entered!.mapHash;
    expect(testerHash).not.toBe(liveHash);
    const mapAs = async (who: Person, hash: string) => {
      const res = await fetch(ts.server.url(`/api/core-world/maps/1?hash=${hash}`), {
        headers: { cookie: who.cookie },
      });
      return ((await res.json()) as { hash: string }).hash;
    };
    expect(await mapAs(maya, testerHash)).toBe(testerHash);
    expect(await mapAs(maya, liveHash)).toBe(liveHash);
    // Someone else asking with the draft's hash gets the live map, never the draft.
    expect(await mapAs(mira, testerHash)).toBe(liveHash);
    live.client.close();
    tester.client.close();
  });

  it('refuses a join or an entry that an ending test play overtakes', async () => {
    const maya = await person('maya@example.com', 'designer');
    await person('ana@example.com', 'publisher');
    const plays = sessionsApi().testPlays;
    const testRows = async () =>
      (
        await withClient((db) => db.query('SELECT id FROM characters WHERE test_play ORDER BY id'))
      ).rows.map((r) => Number(r.id));
    const claims = async () =>
      (await withClient((db) => db.query('SELECT character_id FROM character_sessions'))).rows;

    // A join whose character is still being made when the test play ends.
    let tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 })).body
      .testPlay;
    const anaId = (
      await withClient((db) =>
        db.query("SELECT id FROM accounts_accounts WHERE email = 'ana@example.com'"),
      )
    ).rows[0].id as number;
    const joining = plays.join(tp.id, tp.code, Number(anaId));
    const ended = plays.end(tp.id, 'stopped');
    await expect(joining).rejects.toMatchObject({ code: 'not_found' });
    expect(await ended).toBe(true);
    expect(await testRows()).toEqual([]);
    expect(plays.of(tp.characterId)).toBeUndefined();

    // An entry that has claimed the character when the test play ends: refused, and it
    // leaves no claim, no presence and no loaded character behind.
    const chars = (ts.server as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get(
      'characters',
    )!.api as CharactersApi;
    // The end comes once the entry has the character's place, then once it has its stats.
    const overtake = (id: () => number, end: () => void) => {
      const location = chars.service.location.bind(chars.service);
      const load = chars.stats.load.bind(chars.stats);
      return {
        location: () =>
          vi.spyOn(chars.service, 'location').mockImplementation(async (characterId) => {
            const out = await location(characterId);
            if (characterId === id()) end();
            return out;
          }),
        load: () =>
          vi.spyOn(chars.stats, 'load').mockImplementation(async (characterId) => {
            const out = await load(characterId);
            if (characterId === id()) end();
            return out;
          }),
      };
    };
    for (const step of ['location', 'load'] as const) {
      tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 })).body
        .testPlay;
      let ending: Promise<boolean> | undefined;
      const stub = overtake(
        () => tp.characterId,
        () => (ending ??= plays.end(tp.id, 'stopped')),
      )[step]();
      const tester = await play(maya, tp.characterId);
      await tick(() => tester.seen.refused.length > 0, `refused after ${step}`);
      stub.mockRestore();
      expect(tester.seen.refused).toEqual(['not_found']);
      expect(await ending).toBe(true);
      expect(sessionsApi().presence(tp.characterId)).toBeUndefined();
      expect(await claims()).toEqual([]);
      expect(chars.stats.ifLoaded(tp.characterId)).toBeUndefined();
      expect(await testRows()).toEqual([]);
      expect(
        worldApi()
          .list()
          .some((i) => i.copy !== null),
      ).toBe(false);
      tester.client.close();
    }
  });

  it('closes the copy even when a player cannot be taken out cleanly', async () => {
    const maya = await person('maya@example.com', 'designer');
    const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 }))
      .body.testPlay;
    const tester = await play(maya, tp.characterId);
    await tick(() => tester.seen.entered !== undefined, 'tester in');
    const registry = (ts.server as unknown as { sessions: { release(id: number): Promise<void> } })
      .sessions;
    const release = vi
      .spyOn(registry, 'release')
      .mockRejectedValueOnce(new Error('the database went away'));
    expect(await sessionsApi().testPlays.end(tp.id, 'stopped')).toBe(true);
    release.mockRestore();
    await tick(() => tester.seen.closed !== undefined, 'tester closed');
    expect(sessionsApi().testPlays.get(tp.id)).toBeUndefined();
    expect(
      worldApi()
        .list()
        .some((i) => i.copy !== null),
    ).toBe(false);
    const left = await withClient((db) => db.query('SELECT 1 FROM characters WHERE test_play'));
    expect(left.rows).toEqual([]);
  });

  describe('test characters left behind', () => {
    const charsApi = () =>
      (ts.server as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get('characters')!
        .api as CharactersApi;
    const age = (id: number) =>
      withClient((db) =>
        db.query(
          `UPDATE characters SET created_at = now() - interval '1 hour',
             test_seen_at = now() - interval '1 hour' WHERE id = $1`,
          [id],
        ),
      );
    const exists = async (id: number) =>
      (await withClient((db) => db.query('SELECT 1 FROM characters WHERE id = $1', [id]))).rows
        .length > 0;

    it('removes those of a stopped server when it starts again', async () => {
      await person('maya@example.com', 'designer');
      const accountId = Number(
        (
          await withClient((db) =>
            db.query("SELECT id FROM accounts_accounts WHERE email = 'maya@example.com'"),
          )
        ).rows[0].id,
      );
      // As after a crash: the rows stay, their test plays are gone.
      const one = await charsApi().service.createTest(accountId, 'Test 1', {
        mapId: 7,
        x: 1,
        y: 1,
      });
      const two = await charsApi().service.createTest(accountId, 'Test 2', {
        mapId: 7,
        x: 1,
        y: 1,
      });
      await age(one.id);
      // A server starting again removes the old one; the new one waits its ten minutes.
      await ts.server.stop();
      ts = testServer([accounts, characters, world, movement, sessions]);
      await ts.server.start();
      expect(await exists(one.id)).toBe(false);
      expect(await exists(two.id)).toBe(true);
    });

    it('keeps those of a test play still on, whoever is in the world', async () => {
      const maya = await person('maya@example.com', 'designer');
      const ana = await person('ana@example.com', 'publisher');
      const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 }))
        .body.testPlay;
      const joined = (
        await ana.send('POST', `/api/sessions/test-plays/${tp.id}/join`, { code: tp.code })
      ).body.testPlay;
      // Maya plays; Ana stepped out and comes back later. Both characters are an hour old.
      const tester = await play(maya, tp.characterId);
      await tick(() => tester.seen.entered !== undefined, 'tester in');
      await age(tp.characterId);
      await age(joined.characterId);
      const keep = (id: number) => sessionsApi().testPlays.holds(id);
      expect(await charsApi().service.purgeTests({ keep })).toBe(0);
      expect(await exists(joined.characterId)).toBe(true);
      // Ana comes back to the same character.
      const back = await play(ana, joined.characterId);
      await tick(() => back.seen.entered !== undefined, 'ana back in');
      expect(back.seen.refused).toEqual([]);
      back.client.close();
      tester.client.close();
    });

    it('keeps those another process says are on', async () => {
      const maya = await person('maya@example.com', 'designer');
      const tp = (await maya.send('POST', '/api/sessions/test-plays', { map: 7, x: 160, y: 160 }))
        .body.testPlay;
      await age(tp.characterId);
      // The sweep every half minute says the test play is on; another process's purge,
      // which does not know it, then leaves the character be.
      await sessionsApi().testPlays.sweep(300);
      expect(await charsApi().service.purgeTests()).toBe(0);
      expect(await exists(tp.characterId)).toBe(true);
      // Not said for ten minutes (that process stopped): it goes.
      await age(tp.characterId);
      expect(await charsApi().service.purgeTests()).toBe(1);
    });
  });
});
