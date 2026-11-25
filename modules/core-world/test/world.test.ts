import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decodeChunks,
  defineModule,
  encodeChunks,
  MapGrid,
  standardEvents,
  z,
  type ContentRow,
} from '@mmorpg/sdk';
import p2d from '@mmorpg/module-p2d';
import world, {
  chunkRows,
  maps,
  mapChunks,
  portals,
  regions,
  type WorldApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let api: WorldApi;
const events: { name: string; payload: unknown }[] = [];
const allowed = new Set<number>();

/** Listens to map events and offers a condition, as quests would for a portal. */
const listener = defineModule({
  manifest: {
    id: 'listener',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0' },
  },
  register(ctx) {
    const record = (name: string) => (payload: unknown) => void events.push({ name, payload });
    ctx.events.on(standardEvents.mapChanged, record('map.changed'));
    ctx.events.on(standardEvents.regionEntered, record('region.entered'));
    ctx.events.on(standardEvents.regionExited, record('region.exited'));
    ctx.conditions.register({
      name: 'test.allowed',
      params: z.object({}),
      check: (_e, _p, c) => allowed.has(c.data?.characterId as number),
    });
  },
  start(ctx) {
    api = ctx.modules.api<WorldApi>('core-world')!;
  },
});

/** A town (map 1, 20x10 tiles) with a market region and a ramp up to a ledge. */
function town(): MapGrid {
  const g = new MapGrid({ width: 20, height: 10, tileSize: 32 });
  for (let y = 0; y < 10; y++) for (let x = 0; x < 20; x++) g.setHeight(x, y, x >= 12 ? 48 : 16);
  for (let y = 0; y < 10; y++) {
    g.setRamp(11, y, true);
    g.setHeight(11, y, 32);
  }
  for (let y = 2; y < 5; y++) for (let x = 2; x < 6; x++) g.setRegion(x, y, 7);
  g.setSolidCell(0, 0, true);
  return g;
}

/** A field (map 2, 40x40 tiles), walled at its top-left cell. */
function field(): MapGrid {
  const g = new MapGrid({ width: 40, height: 40, tileSize: 32 });
  g.setSolidCell(0, 0, true);
  return g;
}

const map = (id: number, w: number, h: number, extra: Partial<ContentRow<typeof maps>> = {}) =>
  maps.schema.parse({ id, width: w, height: h, ...extra });
const portal = (row: Partial<ContentRow<typeof portals>> & { id: number }) =>
  portals.schema.parse({
    map: 1,
    x: 600,
    y: 160,
    target_map: 2,
    target_x: 100,
    target_y: 100,
    ...row,
  });

async function publish(rows: {
  maps?: ContentRow<typeof maps>[];
  chunks?: ContentRow<typeof mapChunks>[];
  regions?: ContentRow<typeof regions>[];
  portals?: ContentRow<typeof portals>[];
}) {
  const c = ts.server.content;
  const a = { author: 'test' };
  for (const r of rows.maps ?? []) await c.saveDraft(maps, r, a);
  for (const r of rows.chunks ?? []) await c.saveDraft(mapChunks, r, a);
  for (const r of rows.regions ?? []) await c.saveDraft(regions, r, a);
  for (const r of rows.portals ?? []) await c.saveDraft(portals, r, a);
  return c.publish(a);
}

const WORLD = () => ({
  maps: [map(1, 20, 10, { name: 'map.town' }), map(2, 40, 40)],
  chunks: [...chunkRows(1, town()), ...chunkRows(2, field())],
  regions: [regions.schema.parse({ id: 7, map: 1, kind: 'safe', data: { music: 'market' } })],
  portals: [
    portal({ id: 1 }),
    portal({ id: 2, x: 100, requirement: { condition: 'test.allowed' } }),
  ],
});

beforeEach(async () => {
  await resetDatabase();
  events.length = 0;
  allowed.clear();
  ts = testServer([p2d, world, listener]);
  await ts.server.start();
  expect((await publish(WORLD())).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

describe('maps', () => {
  it('opens a published map as a space with its layers, ground heights and regions', () => {
    const space = api.field(1);
    expect(space.kind).toBe('map');
    expect(api.field(1)).toBe(space); // one shared field space
    const inst = api.instance(space.id)!;
    expect(inst.map.name).toBe('map.town');
    expect(inst.grid.heightAt(15, 3)).toBe(48);
    expect(inst.grid.solidAt(5, 5)).toBe(true);
    // p2d is enabled: the ramp is a slope, not a step.
    const midRamp = api.groundZ(space.id, 11.5 * 32, 3 * 32 + 16);
    expect(midRamp).toBeGreaterThan(16);
    expect(midRamp).toBeLessThan(48);
    expect(api.regionAt(space.id, 3 * 32, 3 * 32)).toMatchObject({ id: 7, kind: 'safe' });
    expect(api.regionAt(space.id, 15 * 32, 3 * 32)).toBeUndefined();
  });

  it('moves an entity through a portal into the target map, keeping its id', () => {
    const town = api.field(1);
    const hero = api.spawn(town.id, { x: 100, y: 300 }, 42);
    expect(api.usePortal(hero, 1)).toEqual({ ok: false, reason: 'too_far' });
    api.moveTo(hero, town.id, { x: 590, y: 165 });
    const result = api.usePortal(hero, 1);
    expect(result).toEqual({ ok: true, spaceId: api.field(2).id, mapId: 2 });
    expect(api.spaceOf(hero)?.id).toBe(api.field(2).id);
    expect(api.position(hero)).toEqual({ x: 100, y: 100, z: 0 });
    expect(town.world.exists(hero)).toBe(false);
    expect(api.usePortal(hero, 1)).toEqual({ ok: false, reason: 'not_here' });
    expect(events.filter((e) => e.name === 'map.changed').map((e) => e.payload)).toEqual([
      { characterId: 42, entity: hero, fromSpaceId: null, toSpaceId: town.id, mapId: 1 },
      { characterId: 42, entity: hero, fromSpaceId: town.id, toSpaceId: api.field(2).id, mapId: 2 },
    ]);
  });

  it('checks a portal requirement for the character using it', () => {
    const hero = api.spawn(api.field(1).id, { x: 100, y: 160 }, 5);
    expect(api.usePortal(hero, 2)).toEqual({ ok: false, reason: 'requirement_unmet' });
    allowed.add(5);
    expect(api.usePortal(hero, 2)).toMatchObject({ ok: true, mapId: 2 });
  });

  it('tells when a character enters and leaves a region', () => {
    const town = api.field(1);
    const hero = api.spawn(town.id, { x: 20 * 2, y: 300 }, 9);
    ts.server.runTick();
    api.moveTo(hero, town.id, { x: 3 * 32, y: 3 * 32 });
    ts.server.runTick();
    ts.server.runTick();
    api.moveTo(hero, town.id, { x: 15 * 32, y: 3 * 32 });
    ts.server.runTick();
    expect(
      events.filter((e) => e.name.startsWith('region')).map((e) => [e.name, e.payload]),
    ).toEqual([
      ['region.entered', { characterId: 9, spaceId: town.id, regionId: '7' }],
      ['region.exited', { characterId: 9, spaceId: town.id, regionId: '7' }],
    ]);
  });

  it('finds the nearest town of a space (B5.9): its return map’s spawn point, in the same copy of the world', async () => {
    const maps2 = [
      map(1, 20, 10, { name: 'map.town', spawn_x: 64, spawn_y: 96 }),
      map(2, 40, 40, { return_map: 1, spawn_x: 200, spawn_y: 210 }),
    ];
    expect((await publish({ maps: maps2 })).issues).toEqual([]);
    const field = api.field(2);
    const town = api.field(1);
    expect(api.returnPoint(field.id)).toEqual({ spaceId: town.id, mapId: 1, x: 64, y: 96 });
    expect(api.spawnPoint(field.id)).toEqual({ spaceId: field.id, mapId: 2, x: 200, y: 210 });
    // A town has no return map: its own spawn point.
    expect(api.returnPoint(town.id)).toEqual({ spaceId: town.id, mapId: 1, x: 64, y: 96 });
    // A test play's copy wakes its players in the copy's own town, never a live space.
    const copy = api.openCopy(ts.server.content.snapshot());
    const copied = api.returnPoint(api.copyField(copy.id, 2).id);
    expect(copied).toMatchObject({ mapId: 1, x: 64, y: 96 });
    expect(copied.spaceId).toBe(api.copyField(copy.id, 1).id);
    expect(copied.spaceId).not.toBe(town.id);
    api.closeCopy(copy.id);
  });

  it('lets other modules refuse a portal and name another town for an entity (B8.1)', async () => {
    const maps2 = [
      map(1, 20, 10, { name: 'map.town', spawn_x: 64, spawn_y: 96 }),
      map(2, 40, 40, { return_map: 1, spawn_x: 200, spawn_y: 210 }),
      map(3, 20, 10, { spawn_x: 32, spawn_y: 32 }),
    ];
    expect((await publish({ maps: maps2 })).issues).toEqual([]);
    const field = api.field(2);
    // Rules see the entity, the portal, where it leads and the character.
    const seen: unknown[] = [];
    const undo = api.addEntryRule('test', (entity, portal, target, characterId) => {
      seen.push([entity, portal.id, target, characterId]);
      return characterId === 66 ? 'test.barred' : undefined;
    });
    expect(() => api.addEntryRule('test', () => undefined)).toThrow('already registered');
    const barred = api.spawn(api.field(1).id, { x: 590, y: 165 }, 66);
    const allowed = api.spawn(api.field(1).id, { x: 590, y: 165 }, 67);
    expect(api.usePortal(barred, 1)).toEqual({ ok: false, reason: 'test.barred' });
    expect(api.spaceOf(barred)?.id).toBe(api.field(1).id);
    expect(api.usePortal(allowed, 1)).toMatchObject({ ok: true });
    expect(seen).toEqual([
      [barred, 1, 2, 66],
      [allowed, 1, 2, 67],
    ]);
    undo();
    expect(api.usePortal(barred, 1)).toMatchObject({ ok: true });
    // A return rule names a map for one entity; others, and a map that is gone, pass.
    const stand = api.spawn(field.id, { x: 100, y: 100 }, 66);
    const other = api.spawn(field.id, { x: 100, y: 100 }, 67);
    const drop = api.addReturnRule('test', (entity, _space, characterId) =>
      characterId === 66 ? 3 : entity === other ? 99 : undefined,
    );
    expect(api.returnPoint(field.id, stand)).toMatchObject({ mapId: 3, x: 32, y: 32 });
    expect(api.returnPoint(field.id, other)).toMatchObject({ mapId: 1, x: 64, y: 96 });
    // Without an entity the rules are not asked.
    expect(api.returnPoint(field.id)).toMatchObject({ mapId: 1 });
    drop();
    expect(api.returnPoint(field.id, stand)).toMatchObject({ mapId: 1 });
    expect(api.characterOf(stand)).toBe(66);
  });

  it('gives each instance run its own space, and closes only empty ones', () => {
    const a = api.createInstance(2);
    const b = api.createInstance(2);
    expect(a.id).not.toBe(b.id);
    const hero = api.spawn(a.id, { x: 64, y: 64 });
    expect(() => api.closeInstance(a.id)).toThrow(/still has 1 entities/);
    api.remove(hero);
    api.closeInstance(a.id);
    expect(api.instance(a.id)).toBeUndefined();
    expect(ts.server.spaces.get(a.id)).toBeUndefined();
  });

  it('serves a map to clients as the same grid the server walks on', async () => {
    const res = await fetch(ts.server.url('/api/core-world/maps/1'));
    const body = (await res.json()) as {
      map: { width: number; height: number; tile_size: number; name: string };
      chunks: { layer: string; cx: number; cy: number; data: string }[];
    };
    expect(body.map).toMatchObject({ width: 20, height: 10, tile_size: 32, name: 'map.town' });
    const grid = decodeChunks(
      { width: 20, height: 10, tileSize: 32 },
      body.chunks.map((c) => ({
        layer: c.layer as never,
        cx: c.cx,
        cy: c.cy,
        data: new Uint8Array(Buffer.from(c.data, 'base64')),
      })),
    );
    const server = api.instance(api.field(1).id)!.grid;
    expect(encodeChunks(grid)).toEqual(encodeChunks(server));
    expect((await fetch(ts.server.url('/api/core-world/maps/99'))).status).toBe(404);
  });
});

describe('content versions (Review D18)', () => {
  it('switches an empty field map at once, and one with players when it empties', async () => {
    const town = api.field(1);
    const field2 = api.field(2);
    const hero = api.spawn(town.id, { x: 64, y: 64 });
    const v1 = town.contentVersion;
    expect(
      (
        await publish({
          maps: [map(1, 20, 10, { name: 'map.town2' }), map(2, 40, 40, { bgm: 'wind' })],
        })
      ).issues,
    ).toEqual([]);
    // The empty field closed; reopened, it runs on the new version.
    expect(api.instance(field2.id)).toBeUndefined();
    expect(api.field(2).contentVersion).toBeGreaterThan(v1);
    expect(api.instance(api.field(2).id)!.map.bgm).toBe('wind');
    // The town keeps its version while someone is there, and newcomers join it.
    expect(api.field(1).id).toBe(town.id);
    expect(api.instance(town.id)).toMatchObject({ stale: true, map: { name: 'map.town' } });
    api.remove(hero);
    expect(api.instance(town.id)).toBeUndefined();
    expect(api.instance(api.field(1).id)!.map.name).toBe('map.town2');
  });

  it('moves everyone into a fresh space on the new version with a GM command', async () => {
    const town = api.field(1);
    const hero = api.spawn(town.id, { x: 64, y: 96 }, 3);
    expect((await publish({ maps: [map(1, 20, 10, { name: 'map.new' })] })).issues).toEqual([]);
    const gm = { kind: 'console' as const, id: 'gm', roles: [] };
    const result = await ts.server.commands.execute('world.refresh', { map: 1 }, gm);
    expect(result).toMatchObject({ ok: true });
    const fresh = api.spaceOf(hero)!;
    expect(fresh.id).not.toBe(town.id);
    expect(api.position(hero)).toMatchObject({ x: 64, y: 96 });
    expect(api.instance(fresh.id)!.map.name).toBe('map.new');
    expect(api.instance(town.id)).toBeUndefined();
  });
});

describe('portal and entry routes (B7.2)', () => {
  const near = () => {
    const town = api.field(1);
    const hero = api.spawn(town.id, { x: 590, y: 165 }, 42);
    return { town, hero };
  };

  it('sends the user where a route says, waits for a slow one, and passes what it does not own', async () => {
    const { town, hero } = near();
    const copy = api.createInstance(2);
    const seen: number[] = [];
    const off = api.addPortalRoute('test', async ({ portal, characterId }) => {
      seen.push(portal.id);
      await new Promise((r) => setTimeout(r, 10));
      return portal.id === 1 && characterId === 42
        ? { ok: true, spaceId: copy.id, x: 77 }
        : undefined;
    });
    // The routed use arrives at the route's space, at its x and the portal's target y.
    expect(await api.usePortalRouted(hero, 1)).toEqual({ ok: true, spaceId: copy.id, mapId: 2 });
    expect(api.spaceOf(hero)?.id).toBe(copy.id);
    expect(api.position(hero)).toMatchObject({ x: 77, y: 100 });
    // A portal the route passes on uses the default arrival, after the route was asked.
    api.moveTo(hero, town.id, { x: 100, y: 160 });
    allowed.add(42);
    expect(await api.usePortalRouted(hero, 2)).toMatchObject({
      ok: true,
      spaceId: api.field(2).id,
    });
    expect(seen).toEqual([1, 2]);
    // The plain use never asks a route.
    api.moveTo(hero, town.id, { x: 590, y: 165 });
    expect(api.usePortal(hero, 1)).toMatchObject({ ok: true, spaceId: api.field(2).id });
    off();
    api.moveTo(hero, town.id, { x: 590, y: 165 });
    expect(await api.usePortalRouted(hero, 1)).toMatchObject({
      ok: true,
      spaceId: api.field(2).id,
    });
  });

  it('passes a route’s refusal on with its own string key, and refuses a user who left meanwhile', async () => {
    const { town, hero } = near();
    api.addPortalRoute('no', () => ({ ok: false, reason: 'busy', messageKey: 'test.busy' }));
    expect(await api.usePortalRouted(hero, 1)).toEqual({
      ok: false,
      reason: 'busy',
      messageKey: 'test.busy',
    });
    expect(api.spaceOf(hero)?.id).toBe(town.id);
  });

  it('does not use a route that answers after the user is gone', async () => {
    const { hero } = near();
    const elsewhere = api.field(2);
    api.addPortalRoute('slow', async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, spaceId: elsewhere.id };
    });
    const pending = api.usePortalRouted(hero, 1);
    api.moveTo(hero, elsewhere.id, { x: 10, y: 10 });
    expect(await pending).toEqual({ ok: false, reason: 'not_here' });
    expect(api.position(hero)).toMatchObject({ x: 10, y: 10 });
  });

  it('asks entry routes in turn and gives the first answer; names are unique', async () => {
    const copy = api.createInstance(2);
    const first = api.addEntryRoute('a', () => undefined);
    const second = api.addEntryRoute('b', (id, mapId, at) =>
      id === 7 && mapId === 2 ? { ok: true, spaceId: copy.id, x: at.x } : undefined,
    );
    expect(await api.routeEntry(7, 2, { x: 5, y: 6 })).toEqual({
      ok: true,
      spaceId: copy.id,
      x: 5,
    });
    expect(await api.routeEntry(8, 2, { x: 5, y: 6 })).toBeUndefined();
    expect(() => api.addEntryRoute('b', () => undefined)).toThrow(/already registered/);
    expect(() => api.addPortalRoute('x', () => undefined)).not.toThrow();
    expect(() => api.addPortalRoute('x', () => undefined)).toThrow(/already registered/);
    first();
    second();
    expect(await api.routeEntry(7, 2, { x: 5, y: 6 })).toBeUndefined();
  });
});

describe('publish checks', () => {
  it('refuses maps whose data does not decode, unknown regions and misplaced portals', async () => {
    const g = town();
    g.setRegion(1, 1, 99);
    const bad = chunkRows(1, g);
    const result = await publish({
      chunks: [...bad, { ...bad[0]!, key: '1.height.9.9', cx: 9, cy: 9 }],
      portals: [
        portal({ id: 3, x: 9999 }),
        portal({ id: 4, target_map: 77 }),
        portal({ id: 5, target_x: 5, target_y: 5 }),
        portal({ id: 6, requirement: { condition: 'no.such' } }),
      ],
      maps: [map(3, 4, 4, { return_map: 50 })],
    });
    const messages = result.issues.map((i) => `${i.key}: ${i.message}`);
    expect(messages).toEqual(
      expect.arrayContaining([
        '1: map data: chunk 9,9 is outside the map',
        '3: the portal is outside its map',
        '4: unknown target map 77',
        '5: the target point is inside a wall',
        '3: unknown return map 50',
      ]),
    );
    expect(messages.some((m) => /^6: requirement: .*no\.such/.test(m))).toBe(true);
  });

  it('warns about ramps that lead nowhere, through p2d', async () => {
    const g = field();
    g.setRamp(5, 5, true);
    const result = await publish({ chunks: chunkRows(2, g) });
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          message: 'tile 5,5: a ramp joins ground of one height only; it slopes nowhere',
        }),
      ]),
    );
  });
});
