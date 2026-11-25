import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, MapGrid, type ContentRow } from '@mmorpg/sdk';
import world, {
  chunkRows,
  loadingTips,
  mapChunks,
  maps,
  portals,
  type WorldApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let api: WorldApi;
const a = { author: 'test' };

/** Reaches core-world's API, as the session layer does. */
const probe = defineModule({
  manifest: {
    id: 'screens-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0' },
  },
  start(ctx) {
    api = ctx.modules.api<WorldApi>('core-world')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([world, probe]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const map = (id: number, extra: Partial<ContentRow<typeof maps>> = {}) =>
  maps.schema.parse({ id, width: 8, height: 8, ...extra });

async function addMap(id: number, extra: Partial<ContentRow<typeof maps>> = {}) {
  await ts.server.content.saveDraft(maps, map(id, extra), a);
  for (const row of chunkRows(id, new MapGrid({ width: 8, height: 8, tileSize: 32 }))) {
    await ts.server.content.saveDraft(mapChunks, row, a);
  }
}

async function publish() {
  const result = await ts.server.content.publish(a);
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  return result;
}

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(ts.server.url(`/api/core-world${path}`), { headers });

describe('maps kept on the device (B3.10b)', () => {
  it('names each map payload by a hash that stays while the map does not change', async () => {
    await addMap(1, { name: 'map.town' });
    await addMap(2);
    await ts.server.content.saveDraft(
      portals,
      portals.schema.parse({
        id: 1,
        map: 1,
        x: 40,
        y: 40,
        target_map: 2,
        target_x: 40,
        target_y: 40,
      }),
      a,
    );
    const v1 = await publish();
    const first = await get('/maps/1');
    expect(first.headers.get('cache-control')).toBe('no-cache');
    const body = (await first.json()) as {
      version: number;
      hash: string;
      map: { name: string };
      portals: { target_map: number; target_name: string }[];
    };
    expect(body.version).toBe(v1.versionId);
    expect(body.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.headers.get('etag')).toBe(`"${body.hash}"`);
    // The loading screen can name where a portal leads before that map loads.
    expect(body.portals).toEqual([expect.objectContaining({ target_map: 2, target_name: '' })]);

    // Asked again with the hash: nothing is sent again.
    const again = await get('/maps/1', { 'if-none-match': `"${body.hash}"` });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');

    // A publish that changes map 2 only: map 1 keeps its hash, map 2 gets a new one.
    const before2 = ((await (await get('/maps/2')).json()) as { hash: string }).hash;
    await ts.server.content.saveDraft(maps, map(2, { tilt_shift: true }), a);
    const v2 = await publish();
    const after1 = (await (await get('/maps/1')).json()) as { version: number; hash: string };
    expect(after1).toMatchObject({ version: v2.versionId, hash: body.hash });
    const after2 = ((await (await get('/maps/2')).json()) as { hash: string }).hash;
    expect(after2).not.toBe(before2);
    expect((await get('/maps/2', { 'if-none-match': `"${before2}"` })).status).toBe(200);
  });

  it('gives the hash of the version a field map runs on (Review D18)', async () => {
    await addMap(1);
    await publish();
    const space = api.field(1);
    const hero = api.spawn(space.id, { x: 40, y: 40 });
    const old = api.mapHash(space.id);
    // A newer version changes the map, but the space has a player: it stays on its version.
    await ts.server.content.saveDraft(maps, map(1, { tilt_shift: true }), a);
    await publish();
    expect(api.mapHash(space.id)).toBe(old);
    expect(((await (await get('/maps/1')).json()) as { hash: string }).hash).toBe(old);
    // Once it empties it switches, and so does the hash.
    api.remove(hero);
    const fresh = api.field(1);
    expect(api.mapHash(fresh.id)).not.toBe(old);
    expect(((await (await get('/maps/1')).json()) as { hash: string }).hash).toBe(
      api.mapHash(fresh.id),
    );
  });

  it('serves the version of the space the player is in, asked by its hash', async () => {
    await addMap(1);
    await publish();
    // An instance keeps the version it opened on (a dungeon run), unlike the field.
    const instance = api.createInstance(1);
    api.spawn(instance.id, { x: 40, y: 40 });
    const kept = api.mapHash(instance.id);
    await ts.server.content.saveDraft(maps, map(1, { tilt_shift: true }), a);
    await publish();
    const field = api.field(1);
    expect(api.mapHash(field.id)).not.toBe(kept);
    const body = async (path: string) =>
      (await (await get(path)).json()) as { hash: string; map: { tilt_shift: boolean } };
    expect(await body('/maps/1')).toMatchObject({
      hash: api.mapHash(field.id),
      map: { tilt_shift: true },
    });
    expect(await body(`/maps/1?hash=${kept}`)).toMatchObject({
      hash: kept,
      map: { tilt_shift: false },
    });
    // A hash no space runs on: the field's version.
    expect((await body(`/maps/1?hash=${'0'.repeat(64)}`)).hash).toBe(api.mapHash(field.id));
  });
});

describe('title and loading screens (B3.10b)', () => {
  it('shows the first map behind the menus, or the one set, with the loading tips', async () => {
    await addMap(3, { name: 'map.harbour' });
    await addMap(5);
    await ts.server.content.saveDraft(loadingTips, { id: 2, text: 'tip.harbour', map: 3 }, a);
    await ts.server.content.saveDraft(loadingTips, { id: 1, text: 'tip.any', map: null }, a);
    await publish();
    const hash = async (id: number) =>
      ((await (await get(`/maps/${id}`)).json()) as { hash: string }).hash;
    const screens = async () => (await (await get('/screens')).json()) as Record<string, unknown>;
    expect(await screens()).toEqual({
      title: { map: 3, hash: await hash(3), name: 'map.harbour' },
      logo: null,
      tips: [
        { text: 'tip.any', map: null },
        { text: 'tip.harbour', map: 3 },
      ],
    });
    // The settings screen picks another map and an uploaded logo; a map that is gone falls back.
    const logo = 'b'.repeat(64);
    await ts.server.settings.set('core-world', { titleMap: 5, titleLogo: logo });
    expect(await screens()).toMatchObject({
      title: { map: 5, hash: await hash(5) },
      logo: `/assets/${logo}`,
    });
    await ts.server.settings.set('core-world', { titleMap: 99, titleLogo: '' });
    expect(await screens()).toMatchObject({ title: { map: 3 }, logo: null });
  });

  it('has no title map in a game with no maps, and checks tips at publish', async () => {
    expect(await (await get('/screens')).json()).toEqual({ title: null, logo: null, tips: [] });
    await addMap(1);
    await ts.server.content.saveDraft(loadingTips, { id: 1, text: '', map: null }, a);
    await ts.server.content.saveDraft(loadingTips, { id: 2, text: 'tip.lost', map: 42 }, a);
    const result = await ts.server.content.publish(a);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.message)).toEqual(
      expect.arrayContaining(['the tip has no text', 'unknown map 42']),
    );
  });

  it('seeds a new game with tips whose text the editor can change', async () => {
    await ts.server.seed();
    await publish();
    const { tips } = (await (await get('/screens')).json()) as { tips: { text: string }[] };
    expect(tips.map((t) => t.text)).toEqual([
      'core-world.tip.walk',
      'core-world.tip.portal',
      'core-world.tip.signal',
    ]);
    const strings = (await (await fetch(ts.server.url('/api/strings/en'))).json()) as {
      strings: Record<string, string>;
    };
    for (const t of tips) expect(strings.strings[t.text]).toBeTruthy();
  });
});
