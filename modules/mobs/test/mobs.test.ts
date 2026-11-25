import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLLISION_CELL_PX,
  defineModule,
  MapGrid,
  standardEvents,
  z,
  type EntityId,
  type EntityKilled,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { CombatService, weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, {
  chunkRows,
  mapChunks,
  maps,
  regions,
  type WorldApi,
} from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import skills, { skillDefs } from '@mmorpg/module-skills';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import mobs, {
  mapRules,
  mobDefs,
  spawners,
  type MobDef,
  type MobsApi,
  type SpawnerRow,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: MobsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let mv: MovementApi;
let chars: CharactersApi;
let statuses: StatusEffectsApi;
const killed: EntityKilled[] = [];
const casts: { caster: EntityId; skillId: number }[] = [];
/** Monsters a behaviour registered by another module ran for, and the server time it ran. */
const sniffed: { entity: EntityId; at: number }[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      mobs: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      movement: '^0.1.0',
      'status-effects': '^0.1.0',
      skills: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
    c.events.on(standardEvents.skillCastStarted, (e) => void casts.push(e));
    // A third party's behaviour (design 2.24.2): it only notes the monster, then the
    // built-in one decides.
    const behaviours = c.modules.api<MobsApi>('mobs')!.behaviours;
    behaviours.register('probe.sniff', (t) => {
      sniffed.push({ entity: t.entity, at: t.now });
      return false;
    });
    // Sends the monster to a state nothing runs.
    behaviours.register('probe.stray', (t) => {
      t.ai.enter(t.mob, 'nowhere', t.now);
      return true;
    });
    c.conditions.register({
      name: 'probe.open',
      params: z.object({}),
      check: () => open,
    });
  },
  start(c) {
    ctx = c;
    api = c.modules.api<MobsApi>('mobs')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    mv = c.modules.api<MovementApi>('movement')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

/** The probe condition a spawner may wait on. */
let open = true;

const TS = 32;
/** Map 1: a wall at x 640 from the top down to y 480; below it a gap to walk round. */
const WALL_X = 640;
const WALL_END = 480;
/** Map 3: a plateau 64 high from x 320 to 448 and y 64 to 576 (a cliff all round, p2d). */
const PLATEAU = { x0: 320, x1: 448, y0: 64, y1: 576 };
/** Map 2: a closed box of collision cells, columns 28 to 35 and rows 4 to 11 (x 448-576, y 64-192). */
const BOX = { c0: 28, c1: 35 };

const a = { author: 'test' };

function mob(id: number, extra: Partial<MobDef> = {}): MobDef {
  return mobDefs.schema.parse({
    id,
    hp: 100,
    speed: 100,
    radius: 12,
    wander_radius: 0,
    touch_damage: 0,
    ...extra,
  });
}

function spawner(id: number, extra: Partial<SpawnerRow> & { map: number; mob: number }) {
  return spawners.schema.parse({ id, ...extra });
}

async function saveMap(id: number, grid: MapGrid) {
  const c = ts.server.content;
  await c.saveDraft(
    maps,
    maps.schema.parse({ id, width: grid.size.width, height: grid.size.height }),
    a,
  );
  for (const row of chunkRows(id, grid)) await c.saveDraft(mapChunks, row, a);
}

/**
 * Three maps: 1 a hunting field (the wall, region 1 in its top left), 2 an open danger map
 * whose rule makes every monster aggressive, 3 the plateau. Bare hands hit 10 every 500 ms
 * and reach 24.
 */
async function publishGame(
  extra: (c: TestServer['server']['content']) => Promise<void> = async () => {},
) {
  const c = ts.server.content;
  const one = new MapGrid({ width: 40, height: 20, tileSize: TS });
  for (let cy = 0; cy < WALL_END / COLLISION_CELL_PX; cy++) {
    one.setSolidCell(WALL_X / COLLISION_CELL_PX, cy, true);
  }
  for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) one.setRegion(x, y, 1);
  await saveMap(1, one);
  await c.saveDraft(regions, regions.schema.parse({ id: 1, map: 1, kind: 'spawn' }), a);
  const two = new MapGrid({ width: 20, height: 20, tileSize: TS });
  for (let c = BOX.c0; c <= BOX.c1; c++) {
    for (const [x, y] of [
      [c, BOX.c0 - 24],
      [c, BOX.c1 - 24],
      [BOX.c0, c - 24],
      [BOX.c1, c - 24],
    ] as const) {
      two.setSolidCell(x, y, true);
    }
  }
  await saveMap(2, two);
  const three = new MapGrid({ width: 25, height: 20, tileSize: TS });
  for (let y = PLATEAU.y0 / TS; y < PLATEAU.y1 / TS; y++) {
    for (let x = PLATEAU.x0 / TS; x < PLATEAU.x1 / TS; x++) three.setHeight(x, y, 64);
  }
  await saveMap(3, three);
  await c.saveDraft(mapRules, mapRules.schema.parse({ map: 2, aggro: 'aggressive' }), a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 1000],
    ['max_mp', 100],
    ['knockback_resist', 0],
    ['defense', 0],
    ['status_resist', 0],
    ['boss_damage', 100],
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  for (const key of ['hp', 'mp']) {
    await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key, max_stat: `max_${key}` }), a);
  }
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
      attack_ms: 500,
      range: 24,
    }),
    a,
  );
  await c.saveDraft(mobDefs, mob(1), a);
  await extra(c);
  return c.publish(a);
}

/** No crits, pushes, flinches or blinks unless a test turns them on. */
const QUIET = { critRate: 0, knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

/** Wall-clock time the tests move by hand: combat and mobs read Date.now. */
let now = 0;

beforeEach(async () => {
  await resetDatabase();
  killed.length = 0;
  casts.length = 0;
  sniffed.length = 0;
  open = true;
  ts = testServer([
    accounts,
    characters,
    world,
    p2d,
    movement,
    combat,
    statusEffects,
    skills,
    mobs,
    probe,
  ]);
  await ts.server.start();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

/** Publishes, sets combat quiet, and from here on time moves only with `tick`. */
async function setUp(
  extra?: Parameters<typeof publishGame>[0],
  combatSettings: Record<string, unknown> = QUIET,
) {
  expect((await publishGame(extra)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('combat', combatSettings);
  now = Date.now() + 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
}

/** Runs `n` ticks of 50 ms of game time each. */
function tick(n = 1) {
  for (let i = 0; i < n; i++) {
    now += 50;
    ts.server.runTick();
  }
}

/** Ticks until `cond` holds, at most `max` ticks; fails if it never does. */
function until(cond: () => boolean, max = 400, what = 'condition') {
  for (let i = 0; i < max; i++) {
    if (cond()) return i;
    tick();
  }
  throw new Error(`timed out waiting for ${what}`);
}

const field = (map: number) => worldApi.field(map).id;

/** Object walls on map 2: a corridor just wider than a monster (y 316 to 342), closed at x 400. */
function corridor() {
  const wall = (x: number, y: number, w: number, h: number) => ({
    x,
    y,
    shape: { kind: 'aabb' as const, x: 0, y: 0, w, h },
  });
  mv.setObstacles(field(2), [
    wall(100, 300, 300, 16),
    wall(100, 342, 300, 16),
    wall(400, 300, 16, 58),
  ]);
}

/** A character standing on a map, with no client. */
async function player(email: string, map: number, x: number, y: number) {
  const realNow = vi.isMockFunction(Date.now);
  if (realNow) vi.mocked(Date.now).mockRestore();
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await chars.stats.load(character.id);
  if (realNow) vi.spyOn(Date, 'now').mockImplementation(() => now);
  const entity = worldApi.spawn(field(map), { x, y }, character.id);
  return { id: character.id, entity };
}

const xy = (e: EntityId) => {
  const p = worldApi.position(e)!;
  return { x: p.x, y: p.y };
};
const dist = (e: EntityId, p: { x: number; y: number }) => Math.hypot(xy(e).x - p.x, xy(e).y - p.y);
const hp = (e: EntityId) => fight.health(e)!.hp;
const state = (e: EntityId) => api.mobOf(e)!.state;

/** 10 damage every 500 ms for a minute. */
const poison = () =>
  statusDefs.schema.parse({
    key: 'poison',
    category: 'damage_over_time',
    duration_ms: 60_000,
    tick_ms: 500,
    tick_damage: 10,
  });
/** Crowd control that stops walking and attacks (a stun), or only walking (a root). */
const stun = (key: string, ms: number, blocks: string[] = ['move', 'attack']) =>
  statusDefs.schema.parse({ key, category: 'crowd_control', duration_ms: ms, blocks });

describe('sleeping maps (the done-when)', () => {
  it('a map with no players uses no AI time; a player arriving wakes it and leaving sleeps it', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, { wander_radius: 64, behaviours: { idle: ['probe.sniff', 'idle'] } }),
        a,
      );
      await c.saveDraft(spawners, spawner(1, { map: 1, mob: 2, region: 1, count: 4 }), a);
      await c.saveDraft(
        spawners,
        spawner(2, { map: 2, mob: 2, x: 64, y: 64, width: 256, height: 256, count: 4 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    // Map 2 is open but nobody is on it; a GM puts a monster there too.
    const empty = field(2);
    const lone = api.spawn(empty, 2, { x: 400, y: 400 })!;
    const before = xy(lone);
    tick(200);
    const busy = field(1);
    expect(api.mobsIn(busy)).toHaveLength(4);
    expect(api.awake(busy)).toBe(true);
    expect(api.aiWork(busy)).toBeGreaterThan(0);
    // The empty map: no spawns, no decisions, no steps, nothing moved.
    expect(api.awake(empty)).toBe(false);
    expect(api.aiWork(empty)).toBe(0);
    expect(api.mobsIn(empty)).toEqual([lone]);
    expect(xy(lone)).toEqual(before);
    expect(sniffed.length).toBeGreaterThan(0);
    expect(sniffed.map((x) => x.entity)).not.toContain(lone);

    // Pat walks over: map 2 wakes and fills; map 1 sleeps and its work stops.
    worldApi.moveTo(pat.entity, empty, { x: 600, y: 600 });
    tick(4);
    const slept = api.aiWork(busy);
    expect(api.awake(busy)).toBe(false);
    expect(api.awake(empty)).toBe(true);
    expect(api.mobsIn(empty)).toHaveLength(5);
    tick(100);
    expect(api.aiWork(busy)).toBe(slept);
    expect(api.aiWork(empty)).toBeGreaterThan(0);
  });

  it('decisions run on one tick in four (5 Hz), staggered, and are shed under overload while walking goes on', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { behaviours: { idle: ['probe.sniff', 'idle'] } }), a);
    });
    await player('pat@example.com', 1, 900, 300);
    const ms = [0, 1, 2, 3].map((i) => api.spawn(field(1), 2, { x: 100 + i * 40, y: 400 })!);
    tick(40);
    // The tick of the cycle each monster decides on (50 ms ticks, a cycle of four).
    const slot = (at: number) => Math.round(at / 50) % 4;
    const slots = ms.map((e) => {
      const mine = sniffed.filter((x) => x.entity === e);
      // 40 ticks at 20 Hz: 10 decisions each, every one on the same tick of the cycle.
      expect(mine).toHaveLength(10);
      expect(new Set(mine.map((x) => slot(x.at))).size).toBe(1);
      return slot(mine[0]!.at);
    });
    // Each on its own tick: they never all decide together.
    expect(new Set(slots).size).toBe(4);

    // Sustained overload (design 2.26.3): every tick is slow, so after 30 s the scheduler
    // sheds fx, cosmetic and then ai. Decisions stop; a walk already chosen goes on.
    ts.server.scheduler.measure = () => 1000;
    until(() => ts.server.scheduler.shed.includes('ai'), 1000, 'shedding ai');
    const decided = sniffed.length;
    const walker = ms[0]!;
    const m = api.mobOf(walker)!;
    api.walk(m, { x: xy(walker).x, y: 600 });
    m.state = 'wander';
    const from = xy(walker);
    tick(20);
    expect(sniffed.length).toBe(decided);
    expect(dist(walker, from)).toBeGreaterThan(50);
  });

  it('a monster that was chasing when the map emptied is home whole when a player comes back', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, { aggro: 'aggressive', aggro_radius: 300, leash: 0, immunities: ['stun'] }),
        a,
      );
      await c.saveDraft(statusDefs, poison(), a);
      await c.saveDraft(statusDefs, stun('stun', 2000), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const wolf = api.spawn(field(1), 2, { x: 150, y: 300 })!;
    tick(2);
    fight.damage(wolf, 40, { source: pat.entity });
    statuses.apply(wolf, 'poison', { source: pat.entity });
    until(() => state(wolf) === 'chase', 20);
    tick(10);
    expect(dist(wolf, { x: 150, y: 300 })).toBeGreaterThan(20);
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    tick(2);
    expect(xy(wolf)).toEqual({ x: 150, y: 300 });
    expect(hp(wolf)).toBe(100);
    expect(state(wolf)).toBe('idle');
    expect(fight.threat(wolf)).toEqual([]);
    // The poison went with the fight: nothing hurts it while the map sleeps, and it is
    // still immune to what it was immune to.
    expect(statuses.list(wolf)).toEqual([]);
    tick(100);
    expect(hp(wolf)).toBe(100);
    expect(statuses.apply(wolf, 'stun')).toBe('immune');
  });
});

describe('spawners', () => {
  it('fill to their count in their region, respawn after the time and window, and catch up at once after sleeping', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        spawners,
        spawner(1, {
          map: 1,
          mob: 1,
          region: 1,
          count: 3,
          respawn_ms: 4000,
          respawn_window_ms: 1000,
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    tick(4);
    const list = api.mobsIn(field(1));
    expect(list).toHaveLength(3);
    for (const e of list) {
      const p = xy(e);
      expect(p.x).toBeGreaterThanOrEqual(2 * TS);
      expect(p.x).toBeLessThan(8 * TS);
      expect(p.y).toBeGreaterThanOrEqual(2 * TS);
      expect(p.y).toBeLessThan(8 * TS);
      expect(api.mobOf(e)!.spawner).toBe(1);
    }
    // One dies: its body goes after a second, another comes 4 to 5 seconds after the death.
    fight.damage(list[0]!, 1000, { source: pat.entity });
    expect(killed.map((k) => k.mobId)).toEqual([1]);
    tick(30);
    expect(api.mobsIn(field(1))).toHaveLength(2);
    tick(50); // 4 s after the death: not yet
    expect(api.mobsIn(field(1))).toHaveLength(2);
    tick(30); // past 5.5 s
    expect(api.mobsIn(field(1))).toHaveLength(3);

    // Two die and Pat leaves at once: the map sleeps, the timers wait. Back long after,
    // both come back on the first check, not one by one.
    for (const e of api.mobsIn(field(1)).slice(0, 2)) fight.damage(e, 1000, { source: pat.entity });
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    tick(2);
    expect(api.mobsIn(field(1))).toHaveLength(1);
    now += 60_000;
    worldApi.moveTo(pat.entity, field(1), { x: 900, y: 300 });
    tick(4);
    expect(api.mobsIn(field(1))).toHaveLength(3);
  });

  it('pause at the region cap, the map cap and while their condition fails', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        spawners,
        spawner(1, { map: 1, mob: 1, region: 1, count: 5, region_cap: 2 }),
        a,
      );
      await c.saveDraft(
        spawners,
        spawner(2, { map: 1, mob: 1, region: 1, count: 5, region_cap: 2 }),
        a,
      );
      await c.saveDraft(
        spawners,
        spawner(3, { map: 2, mob: 1, x: 32, y: 32, width: 200, height: 200, count: 9 }),
        a,
      );
      await c.saveDraft(
        mapRules,
        mapRules.schema.parse({ map: 2, aggro: 'aggressive', cap: 4 }),
        a,
      );
      await c.saveDraft(
        spawners,
        spawner(4, {
          map: 3,
          mob: 1,
          x: 32,
          y: 32,
          width: 100,
          height: 100,
          count: 2,
          spawn_if: { condition: 'probe.open' },
        }),
        a,
      );
    });
    open = false;
    await player('pat@example.com', 1, 900, 300);
    await player('sam@example.com', 2, 500, 500);
    await player('lee@example.com', 3, 700, 300);
    tick(8);
    expect(api.mobsIn(field(1))).toHaveLength(2);
    expect(api.mobsIn(field(2))).toHaveLength(4);
    expect(api.mobsIn(field(3))).toHaveLength(0);
    open = true;
    tick(4);
    expect(api.mobsIn(field(3))).toHaveLength(2);
  });

  it('a field nobody is on loses its monsters when a new version is published, so it switches', async () => {
    await setUp(async (c) => {
      await c.saveDraft(spawners, spawner(1, { map: 1, mob: 1, region: 1, count: 2 }), a);
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    tick(4);
    const old = field(1);
    expect(api.mobsIn(old)).toHaveLength(2);
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    tick(2);
    await ts.server.content.saveDraft(mobDefs, mob(1, { hp: 500 }), a);
    expect((await ts.server.content.publish(a)).ok).toBe(true);
    expect(worldApi.instance(old)).toBeUndefined();
    worldApi.moveTo(pat.entity, field(1), { x: 900, y: 300 });
    tick(4);
    const fresh = api.mobsIn(field(1));
    expect(fresh).toHaveLength(2);
    expect(fight.health(fresh[0]!)!.max).toBe(500);
  });

  it('a field published while a player is on it switches once the last player leaves', async () => {
    await setUp(async (c) => {
      await c.saveDraft(spawners, spawner(1, { map: 1, mob: 1, region: 1, count: 2 }), a);
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    tick(4);
    const old = field(1);
    const before = api.mobsIn(old);
    expect(before).toHaveLength(2);
    await ts.server.content.saveDraft(mobDefs, mob(1, { hp: 500 }), a);
    expect((await ts.server.content.publish(a)).ok).toBe(true);
    // Pat is still there: the old monsters stay, on the old version.
    tick(4);
    expect(api.mobsIn(old)).toEqual(before);
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    tick(2);
    // As the map falls asleep its monsters go, so core-world drops the stale field.
    expect(worldApi.instance(old)).toBeUndefined();
    worldApi.moveTo(pat.entity, field(1), { x: 900, y: 300 });
    tick(4);
    expect(field(1)).not.toBe(old);
    const fresh = api.mobsIn(field(1));
    expect(fresh).toHaveLength(2);
    expect(fresh.map((e) => fight.health(e)!.max)).toEqual([500, 500]);
  });

  it("aggression comes from the spawner, else the map rule, else the monster; the map rule's respawn percent applies", async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { aggro: 'aggressive' }), a);
      // Map 1 is a calm map with quick respawns; map 2 (aggressive) is set up by publishGame.
      await c.saveDraft(
        mapRules,
        mapRules.schema.parse({ map: 1, aggro: 'passive', respawn_percent: 50 }),
        a,
      );
      const area = { x: 64, y: 400, width: 128, height: 128 };
      await c.saveDraft(spawners, spawner(1, { map: 1, mob: 2, ...area, respawn_ms: 4000 }), a);
      await c.saveDraft(spawners, spawner(2, { map: 1, mob: 1, ...area, aggro: 'aggressive' }), a);
      await c.saveDraft(spawners, spawner(3, { map: 2, mob: 1, ...area, aggro: 'passive' }), a);
      await c.saveDraft(spawners, spawner(4, { map: 2, mob: 1, x: 400, y: 400 }), a);
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    await player('sam@example.com', 2, 600, 100);
    tick(4);
    const by = (map: number, id: number) =>
      api.mobsIn(field(map)).find((e) => api.mobOf(e)!.spawner === id)!;
    // An aggressive monster on a passive map; a passive one from an aggressive spawner.
    expect(api.mobOf(by(1, 1))!.aggressive).toBe(false);
    expect(api.mobOf(by(1, 2))!.aggressive).toBe(true);
    // On the aggressive map: a passive spawner wins, else the map rule.
    expect(api.mobOf(by(2, 3))!.aggressive).toBe(false);
    expect(api.mobOf(by(2, 4))!.aggressive).toBe(true);
    // Half of 4 s: back 2 s after the death, not 4.
    fight.damage(by(1, 1), 1000, { source: pat.entity });
    tick(36); // 1.8 s
    expect(api.mobsIn(field(1)).filter((e) => api.mobOf(e)!.spawner === 1)).toEqual([]);
    tick(8); // 2.2 s
    expect(by(1, 1)).toBeDefined();
  });
});

describe('aggression, targets and the leash', () => {
  it('the same monster is passive on a hunting map and aggressive on a danger map (owner: set per map)', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 2, 300, 300);
    const calm = api.spawn(field(1), 1, { x: 200, y: 300 })!;
    const angry = api.spawn(field(2), 1, { x: 200, y: 300 })!;
    tick(10);
    expect(state(calm)).toBe('idle');
    expect(api.mobOf(angry)!.target).toBe(sam.entity);
    // Passive until hit: then it fights the one who hit it.
    fight.damage(calm, 10, { source: pat.entity });
    tick(5);
    expect(api.mobOf(calm)!.target).toBe(pat.entity);
    until(() => state(calm) === 'attack', 60, 'attack');
    until(() => hp(pat.entity) < 1000, 40, 'a hit on pat');
  });

  it('picks the most threat, and a taunt puts its giver first; stealth hides a player', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { aggro: 'aggressive', aggro_radius: 400, leash: 0 }), a);
      await c.saveDraft(
        statusDefs,
        statusDefs.schema.parse({
          key: 'hide',
          category: 'buff',
          duration_ms: 60_000,
          states: ['stealth'],
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 300, 360);
    const ogre = api.spawn(field(1), 2, { x: 200, y: 330 })!;
    tick(2);
    fight.damage(ogre, 5, { source: pat.entity });
    fight.damage(ogre, 20, { source: sam.entity });
    tick(5);
    expect(api.mobOf(ogre)!.target).toBe(sam.entity);
    fight.taunt(ogre, pat.entity, 1);
    tick(5);
    expect(api.mobOf(ogre)!.target).toBe(pat.entity);
    // Pat hides, Sam hides: nobody to fight, it walks home.
    statuses.apply(pat.entity, 'hide');
    tick(5);
    expect(api.mobOf(ogre)!.target).toBe(sam.entity);
    statuses.apply(sam.entity, 'hide');
    tick(5);
    expect(api.mobOf(ogre)!.target).toBeNull();
    expect(['return', 'heal', 'idle']).toContain(state(ogre));
  });

  it('its swing hits the target it chose, not a nearer player in the way', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 0, wander_radius: 0 }), a);
    });
    // Sam stands between the ogre and Pat, both in reach of its bare hands (24 + 8 px).
    const sam = await player('sam@example.com', 1, 212, 300);
    const pat = await player('pat@example.com', 1, 228, 300);
    const ogre = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    tick(2);
    fight.damage(ogre, 20, { source: sam.entity });
    fight.damage(ogre, 5, { source: pat.entity });
    fight.taunt(ogre, pat.entity, 1);
    until(() => hp(pat.entity) < 1000, 40, 'a hit on pat');
    tick(40);
    expect(hp(pat.entity)).toBeLessThan(990);
    expect(hp(sam.entity)).toBe(1000);
  });

  it('a fixed aggro area counts from home: it attacks what enters, follows inside, and walks home when the target leaves', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, {
          aggro: 'aggressive',
          aggro_radius: 150,
          aggro_area: 'around_home',
          speed: 120,
          leash: 0,
        }),
        a,
      );
    });
    // Pat stands 100 px from home (inside); a monster standing elsewhere would not see him.
    const pat = await player('pat@example.com', 1, 300, 300);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    until(() => api.mobOf(imp)!.target === pat.entity, 60, 'the monster to go for pat');
    // Pat steps out of the area (250 px from home): it lets go and walks back.
    mv.teleport(pat.entity, 450, 300);
    until(() => api.mobOf(imp)!.target === null, 60, 'the monster to let go');
    until(() => dist(imp, { x: 200, y: 300 }) < 8 && state(imp) === 'idle', 400, 'home');
    // Outside the area it does not see him however near it stands: it stays home.
    tick(60);
    expect(api.mobOf(imp)!.target).toBeNull();
    expect(dist(imp, { x: 200, y: 300 })).toBeLessThan(8);
  });

  it('a fixed area does not move with the monster: one standing off home does not see what is outside the area round home', async () => {
    const run = async (area: 'around_self' | 'around_home') => {
      const imp = api.spawn(field(1), area === 'around_home' ? 2 : 3, { x: 200, y: 300 })!;
      // It stands 100 px from home; the player is 120 px beyond it: inside a radius round the
      // monster (150), outside one round home (220 from home).
      mv.teleport(imp, 300, 300);
      const pat = await player(
        `${area === 'around_home' ? 'fixed' : 'moving'}@example.com`,
        1,
        420,
        300,
      );
      tick(12);
      return { imp, pat, target: api.mobOf(imp)!.target };
    };
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, { aggro: 'aggressive', aggro_radius: 150, aggro_area: 'around_home', leash: 0 }),
        a,
      );
      await c.saveDraft(
        mobDefs,
        mob(3, { aggro: 'aggressive', aggro_radius: 150, aggro_area: 'around_self', leash: 0 }),
        a,
      );
    });
    const fixed = await run('around_home');
    expect(fixed.target).toBeNull();
    mv.teleport(fixed.pat.entity, 600, 460);
    mv.teleport(fixed.imp, 200, 460);
    const moving = await run('around_self');
    expect(moving.target).toBe(moving.pat.entity);
  });

  it('a region is the aggro area: it attacks what enters, follows inside it, lets go when it leaves, and walks home', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, {
          aggro: 'aggressive',
          aggro_radius: 20,
          aggro_area: 'region',
          aggro_region: 1,
          speed: 120,
          leash: 0,
        }),
        a,
      );
    });
    // Region 1 is x 64 to 256, y 64 to 256. Pat stands next to it, outside: not seen.
    const pat = await player('pat@example.com', 1, 300, 160);
    const imp = api.spawn(field(1), 2, { x: 160, y: 160 })!;
    tick(20);
    expect(api.mobOf(imp)!.target).toBeNull();
    // He steps into the region, far past the 20 px radius: it goes for him.
    mv.teleport(pat.entity, 230, 230);
    until(() => api.mobOf(imp)!.target === pat.entity, 60, 'the monster to go for pat');
    // He steps out again: it lets go and walks back.
    mv.teleport(pat.entity, 300, 160);
    until(() => api.mobOf(imp)!.target === null, 60, 'the monster to let go');
    until(() => dist(imp, { x: 160, y: 160 }) < 8 && state(imp) === 'idle', 400, 'home');
  });

  it('with return home off, a fight ends where it stopped: it heals there, idles there and counts its wandering from there', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, {
          aggro: 'aggressive',
          aggro_radius: 150,
          aggro_area: 'around_home',
          return_home: false,
          speed: 120,
          leash: 0,
        }),
        a,
      );
      await c.saveDraft(
        mobDefs,
        mob(3, {
          aggro: 'aggressive',
          aggro_radius: 150,
          aggro_area: 'around_home',
          return_home: true,
          speed: 120,
          leash: 0,
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const stays = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    const walks = api.spawn(field(1), 3, { x: 200, y: 500 })!;
    until(() => api.mobOf(stays)!.target === pat.entity, 60, 'the monster to go for pat');
    fight.damage(stays, 40, { source: pat.entity });
    until(() => dist(stays, xy(pat.entity)) < 40, 60, 'it to reach pat');
    mv.teleport(pat.entity, 700, 300);
    until(() => api.mobOf(stays)!.target === null, 60, 'the monster to let go');
    tick(40);
    // It did not go home: it stands near where the fight ended, healed, idle.
    expect(dist(stays, { x: 200, y: 300 })).toBeGreaterThan(30);
    expect(state(stays)).toBe('idle');
    expect(hp(stays)).toBe(100);
    expect(api.mobOf(stays)!.post).toEqual({ x: xy(stays).x, y: xy(stays).y });
    expect(api.mobOf(stays)!.home).toEqual({ x: 200, y: 300 });
    // The same monster with the option on (the default) walks home.
    mv.teleport(pat.entity, 300, 500);
    until(() => api.mobOf(walks)!.target === pat.entity, 60, 'the second monster to go for pat');
    mv.teleport(pat.entity, 700, 500);
    until(() => dist(walks, { x: 200, y: 500 }) < 8 && state(walks) === 'idle', 400, 'home');
  });

  it('a fixed area keeps reset_ms: a monster that cannot get at anyone gives up and walks home', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, {
          aggro: 'aggressive',
          aggro_radius: 150,
          aggro_area: 'around_home',
          speed: 1,
          leash: 0,
          reset_ms: 1000,
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    until(() => api.mobOf(imp)!.target === pat.entity, 60, 'the monster to go for pat');
    // It crawls and never reaches him, so nobody fights it: it gives up after a second.
    until(() => api.mobOf(imp)!.target === null, 60, 'it to give up');
  });

  it('with a fixed area, when the player with the most threat steps out, it fights on against one still inside', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, { aggro_radius: 150, aggro_area: 'around_home', speed: 100, leash: 0 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 330, 300);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    tick(2);
    fight.damage(imp, 30, { source: pat.entity });
    fight.damage(imp, 10, { source: sam.entity });
    tick(4);
    // Pat (most threat) steps out of the area, Sam stays inside: it turns on Sam.
    mv.teleport(pat.entity, 500, 300);
    tick(6);
    expect(api.mobOf(imp)!.target).toBe(sam.entity);
    expect(state(imp)).not.toBe('return');
  });

  it('a spawner, then the map rule, then the monster decides the aggro area and whether it walks home', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2), a);
      await c.saveDraft(
        mapRules,
        mapRules.schema.parse({
          map: 1,
          aggro_area: 'region',
          aggro_region: 1,
          return_home: 'no',
        }),
        a,
      );
    });
    // The monster has its own (round itself, walks home); the map rule changes both.
    const byRule = api.spawn(field(1), 2, { x: 160, y: 160 })!;
    expect(api.mobOf(byRule)).toMatchObject({
      area: 'region',
      areaRegion: 1,
      returnHome: false,
    });
    // A spawner's own choice wins over the map rule.
    const byRow = api.spawn(
      field(1),
      2,
      { x: 160, y: 160 },
      {
        spawner: spawner(7, {
          map: 1,
          mob: 2,
          aggro_area: 'around_home',
          return_home: 'yes',
        }),
      },
    )!;
    expect(api.mobOf(byRow)).toMatchObject({ area: 'around_home', returnHome: true });
    // A spawner that says "map" leaves it to the rule.
    const follows = api.spawn(
      field(1),
      2,
      { x: 160, y: 160 },
      { spawner: spawner(8, { map: 1, mob: 2 }) },
    )!;
    expect(api.mobOf(follows)).toMatchObject({ area: 'region', returnHome: false });
  });

  it('past its leash it gives up, walks home and heals; threat and damage shares are forgotten', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 150, speed: 100 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 900, 500);
    const imp = api.spawn(field(1), 2, { x: 250, y: 300 })!;
    tick(2);
    fight.damage(imp, 30, { source: pat.entity });
    until(() => state(imp) === 'attack', 40, 'attack');
    // Pat runs east, far past the leash.
    mv.teleport(pat.entity, 600, 300);
    until(() => state(imp) === 'return', 200, 'return');
    expect(fight.threat(imp)).toEqual([]);
    until(() => state(imp) === 'idle', 200, 'home');
    expect(dist(imp, { x: 250, y: 300 })).toBeLessThanOrEqual(4);
    expect(hp(imp)).toBe(100);
    // Sam kills it now: Pat's damage from before the reset earns no share.
    fight.damage(imp, 1000, { source: sam.entity });
    expect(killed.at(-1)!.contributors).toEqual([{ entity: sam.entity, damage: 100 }]);
  });

  it('a player who leaves through a portal is dropped: the monster walks home and stays', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 0 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    await player('sam@example.com', 1, 900, 500);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    tick(2);
    fight.damage(imp, 30, { source: pat.entity });
    until(() => state(imp) === 'attack', 40, 'attack');
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    until(() => state(imp) === 'idle', 200, 'home');
    expect(dist(imp, { x: 200, y: 300 })).toBeLessThanOrEqual(4);
    expect(fight.health(imp)).toMatchObject({ hp: 100, dead: false });
    expect(worldApi.spaceOf(imp)?.id).toBe(field(1));
  });

  it("a field mini-boss nobody fights for five seconds resets: home, full HP (TWOM's reset)", async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(3, { mini_boss: true, hp: 2000, reset_ms: 5000, leash: 0 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const boss = api.spawn(field(1), 3, { x: 200, y: 300 })!;
    tick(2);
    fight.damage(boss, 500, { source: pat.entity });
    until(() => state(boss) === 'attack', 40, 'attack');
    // Pat steps far away and blinks, so the boss can neither reach nor hurt Pat: nothing
    // is fought, and 5 seconds later it resets.
    mv.teleport(pat.entity, 1200, 600);
    fight.blink(pat.entity, 60_000);
    tick(60); // 3 s: still after Pat
    expect(state(boss)).not.toBe('idle');
    until(() => state(boss) === 'idle', 200, 'reset');
    expect(hp(boss)).toBe(2000);
    expect(dist(boss, { x: 200, y: 300 })).toBeLessThanOrEqual(4);
  });

  it('a mini-boss players keep hitting fights on well past its reset time', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(3, { mini_boss: true, hp: 2000, reset_ms: 5000, leash: 0, speed: 20 }),
        a,
      );
    });
    // Pat blinks the whole time, so only Pat's hits keep the fight going.
    const pat = await player('pat@example.com', 1, 1100, 300);
    fight.blink(pat.entity, 60_000);
    const boss = api.spawn(field(1), 3, { x: 200, y: 300 })!;
    tick(2);
    // 12 s of a hit every second: never 5 s without one.
    for (let i = 0; i < 12; i++) {
      fight.damage(boss, 10, { source: pat.entity });
      tick(20);
      expect(['chase', 'attack']).toContain(state(boss));
    }
    expect(hp(boss)).toBe(1880);
    // The hits stop: 5 s later it gives up, walks home and heals.
    until(() => state(boss) === 'idle', 400, 'reset');
    expect(hp(boss)).toBe(2000);
  });

  it('pack members within the assist radius join a fight; others stay', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { assist_radius: 120, pack: 'wolves' }), a);
      await c.saveDraft(mobDefs, mob(4, { pack: 'wolves' }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const hit = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    const near = api.spawn(field(1), 4, { x: 200, y: 380 })!;
    const far = api.spawn(field(1), 4, { x: 200, y: 560 })!;
    const other = api.spawn(field(1), 1, { x: 150, y: 300 })!;
    tick(2);
    fight.damage(hit, 10, { source: pat.entity });
    expect(api.mobOf(near)!.target).toBe(pat.entity);
    expect(api.mobOf(far)!.target).toBeNull();
    expect(api.mobOf(other)!.target).toBeNull();
  });

  it('waits while flinching (B5.1c)', async () => {
    await setUp(undefined, { ...QUIET, flinchMs: 2000 });
    const pat = await player('pat@example.com', 1, 400, 300);
    const imp = api.spawn(field(1), 1, { x: 200, y: 300 })!;
    tick(2);
    // A hit from Pat: it flinches 2 s and does not walk, then chases.
    fight.attack(pat.entity, {
      source: 'test',
      shape: { kind: 'circle', radius: 4 },
      origin: xy(imp),
      knockback: 0,
    });
    expect(fight.flinching(imp)).toBe(true);
    tick(30);
    // It has not even decided to fight back yet.
    expect(state(imp)).toBe('idle');
    expect(dist(imp, { x: 200, y: 300 })).toBeLessThan(1);
    tick(20);
    expect(state(imp)).toBe('chase');
    expect(dist(imp, { x: 200, y: 300 })).toBeGreaterThan(20);
  });

  it('a chasing monster that flinches stops where it is, then chases on', async () => {
    await setUp(undefined, { ...QUIET, flinchMs: 2000 });
    const pat = await player('pat@example.com', 1, 800, 300);
    const imp = api.spawn(field(1), 1, { x: 200, y: 300 })!;
    tick(2);
    fight.damage(imp, 10, { source: pat.entity });
    until(() => dist(imp, { x: 200, y: 300 }) > 30, 40, 'the chase');
    expect(api.mobOf(imp)!.goal).not.toBeNull();
    fight.attack(pat.entity, {
      source: 'test',
      shape: { kind: 'circle', radius: 4 },
      origin: xy(imp),
      knockback: 0,
    });
    const held = xy(imp);
    tick(36);
    expect(dist(imp, held)).toBeLessThan(1);
    expect(state(imp)).toBe('chase');
    tick(20);
    expect(dist(imp, held)).toBeGreaterThan(20);
  });

  it('a stun holds it still and stops its attacks; a root stops only its walking', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 0 }), a);
      await c.saveDraft(statusDefs, stun('stun', 3500), a);
      await c.saveDraft(statusDefs, stun('root', 4000, ['move']), a);
    });
    // No diminishing returns, so every stun lasts its full time.
    await ts.server.settings.set('status-effects', { drSteps: [100, 100, 100, 100, 100] });
    const pat = await player('pat@example.com', 1, 800, 300);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    tick(2);
    fight.damage(imp, 10, { source: pat.entity });
    until(() => dist(imp, { x: 200, y: 300 }) > 30, 40, 'the chase');
    // Stunned twice for longer than `stuckMs` while Pat creeps away: it stands still, and
    // the time held does not make it stuck, so it does not give up the chase.
    let held = xy(imp);
    for (let n = 0; n < 2; n++) {
      statuses.apply(imp, 'stun');
      held = xy(imp);
      for (let i = 0; i < 68; i++) {
        mv.teleport(pat.entity, xy(pat.entity).x + 1, 300);
        tick();
      }
      expect(dist(imp, held)).toBeLessThan(1);
      tick(10);
      expect(state(imp)).toBe('chase');
    }
    expect(dist(imp, held)).toBeGreaterThan(20);
    until(() => state(imp) === 'attack', 200, 'reaching pat');
    until(() => hp(pat.entity) < 1000, 40, 'a hit');
    statuses.apply(imp, 'stun');
    const hurt = hp(pat.entity);
    tick(36);
    expect(hp(pat.entity)).toBe(hurt);
    tick(10);
    until(() => hp(pat.entity) < hurt, 40, 'a hit after the stun');
    // Rooted: it swings at Pat in reach, but does not follow when Pat steps back.
    statuses.apply(imp, 'root');
    held = xy(imp);
    const before = hp(pat.entity);
    until(() => hp(pat.entity) < before, 40, 'a hit while rooted');
    mv.teleport(pat.entity, xy(pat.entity).x + 100, 300);
    tick(30);
    expect(dist(imp, held)).toBeLessThan(1);
    // The root's 4 s end: it follows.
    tick(60);
    expect(dist(imp, held)).toBeGreaterThan(20);
  });

  it('runs once below its flee HP, then fights again', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { flee_hp_percent: 50, leash: 0 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const imp = api.spawn(field(1), 2, { x: 280, y: 300 })!;
    tick(2);
    fight.damage(imp, 10, { source: pat.entity });
    until(() => state(imp) === 'attack', 40, 'attack');
    fight.damage(imp, 50, { source: pat.entity });
    until(() => state(imp) === 'flee', 8, 'flee');
    const far = until(() => dist(imp, xy(pat.entity)) > 80, 40, 'running');
    expect(far).toBeLessThan(40);
    // After `fleeMs` (3 s) it comes back to fight.
    until(() => state(imp) === 'chase' || state(imp) === 'attack', 80, 'back');
    until(() => state(imp) === 'attack', 100, 'back in reach');
    // Once per fight: lower still, it does not run again.
    fight.damage(imp, 10, { source: pat.entity });
    for (let i = 0; i < 40; i++) {
      tick();
      expect(state(imp)).not.toBe('flee');
    }
  });
});

describe('steering (monsters only)', () => {
  it('walks round the end of a wall to reach a player behind it', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 0, aggro: 'aggressive', aggro_radius: 600 }), a);
    });
    const pat = await player('pat@example.com', 1, WALL_X + 100, 200);
    const imp = api.spawn(field(1), 2, { x: WALL_X - 100, y: 200 })!;
    until(() => state(imp) === 'attack', 600, 'reaching pat');
    expect(xy(imp).x).toBeGreaterThan(WALL_X);
    until(() => hp(pat.entity) < 1000, 40, 'a hit on pat');
  });

  it('walks round an object shape (movement obstacles) as round a wall', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 0, aggro: 'aggressive', aggro_radius: 300 }), a);
    });
    // Map 2: a fence object from the top down to y 400 at x 200 to 216.
    const fence = { x: 200, y: 0, shape: { kind: 'aabb' as const, x: 0, y: 0, w: 16, h: 400 } };
    mv.setObstacles(field(2), [fence]);
    const pat = await player('pat@example.com', 2, 300, 150);
    const imp = api.spawn(field(2), 2, { x: 120, y: 150 })!;
    until(() => state(imp) === 'attack', 400, 'reaching pat');
    expect(xy(imp).x).toBeGreaterThan(216);
    until(() => hp(pat.entity) < 1000, 40, 'a hit on pat');
  });

  it('walks round a cliff (p2d) instead of up it, and back home round it', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(2, { leash: 0, aggro: 'aggressive', aggro_radius: 300, speed: 160 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 3, PLATEAU.x1 + 80, 320);
    // Sam keeps the map awake, out of its sight.
    await player('sam@example.com', 3, 780, 620);
    const imp = api.spawn(field(3), 2, { x: PLATEAU.x0 - 80, y: 320 })!;
    let onTop = false;
    until(
      () => {
        const p = xy(imp);
        if (p.x > PLATEAU.x0 && p.x < PLATEAU.x1 && p.y > PLATEAU.y0 && p.y < PLATEAU.y1)
          onTop = true;
        return state(imp) === 'attack';
      },
      800,
      'reaching pat',
    );
    expect(onTop).toBe(false);
    // Pat goes: it walks home round the plateau.
    worldApi.moveTo(pat.entity, field(1), { x: 100, y: 100 });
    until(() => state(imp) === 'return', 20, 'giving up');
    // It walks all the way, a step at a time (8 px a tick at 160 px/s): never put home by
    // the stuck fallback or `returnMs`, never over the plateau.
    let last = xy(imp);
    let longest = 0;
    until(
      () => {
        const p = xy(imp);
        if (p.x > PLATEAU.x0 && p.x < PLATEAU.x1 && p.y > PLATEAU.y0 && p.y < PLATEAU.y1)
          onTop = true;
        longest = Math.max(longest, Math.hypot(p.x - last.x, p.y - last.y));
        last = p;
        return state(imp) === 'idle';
      },
      800,
      'home',
    );
    expect(dist(imp, { x: PLATEAU.x0 - 80, y: 320 })).toBeLessThanOrEqual(4);
    expect(longest).toBeLessThanOrEqual(8.5);
    expect(onTop).toBe(false);
  });

  it('a monster that cannot reach its target gives up instead of circling it forever', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { leash: 0, aggro_radius: 600 }), a);
    });
    // Pat stands inside a closed box: no way in.
    const pat = await player('pat@example.com', 2, 512, 128);
    const imp = api.spawn(field(2), 2, { x: 300, y: 128 })!;
    until(() => api.mobOf(imp)!.target === pat.entity, 20, 'the chase');
    until(() => state(imp) === 'return', 1200, 'giving up');
    const p = xy(imp);
    expect(p.x > 464 && p.x < 560 && p.y > 80 && p.y < 176).toBe(false);
    // Home, it leaves Pat be while Pat stays in the box, though it is aggressive here.
    until(() => state(imp) === 'idle', 400, 'home');
    for (let i = 0; i < 300; i++) {
      tick();
      expect(state(imp)).toBe('idle');
    }
    // Pat walks out of the box: it is after Pat again.
    mv.teleport(pat.entity, 400, 300);
    until(() => api.mobOf(imp)!.target === pat.entity, 20, 'a new chase');
  });

  it('pinned at the end of a dead end it tries the other way after stuckMs, then gives up', async () => {
    await setUp();
    corridor();
    // Sam keeps map 2 awake, far out of sight.
    await player('sam@example.com', 2, 100, 600);
    const imp = api.spawn(field(2), 1, { x: 370, y: 329 })!;
    tick(2);
    // Its way home is through the corridor's end.
    const m = api.mobOf(imp)!;
    m.home = { x: 500, y: 329 };
    api.goHome(imp, m, now);
    // Stuck twice (about 2 x 3 s, pushing at its nearest point): put home well before
    // `returnMs` (10 s) would.
    expect(until(() => state(imp) !== 'return', 400, 'put home')).toBeLessThan(170);
    expect(dist(imp, m.home)).toBeLessThanOrEqual(4);
  });

  it('a ranged monster keeps its distance and shoots; cornered, it fights on and never resets', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        weaponTypes,
        weaponTypes.schema.parse({
          key: 'bow',
          hands: 2,
          damage_max: '10',
          mastery_percent: 100,
          attack_ms: 500,
          range: 200,
        }),
        a,
      );
      await c.saveDraft(mobDefs, mob(2, { type: 'ranged', weapon: 'bow', leash: 0 }), a);
    });
    // In the open (map 1): half its reach of 200 + 8.
    const pat = await player('pat@example.com', 1, 300, 300);
    const archer = api.spawn(field(1), 2, { x: 260, y: 300 })!;
    tick(2);
    fight.damage(archer, 10, { source: pat.entity });
    until(() => dist(archer, xy(pat.entity)) >= 100, 60, 'stepping back');
    until(() => hp(pat.entity) < 1000, 40, 'a shot');
    expect(dist(archer, xy(pat.entity))).toBeLessThanOrEqual(208);
    worldApi.moveTo(pat.entity, field(3), { x: 700, y: 300 });

    // At the closed end of a corridor there is no room to step back: for 40 s it stays on
    // Sam, who hit it once.
    corridor();
    const sam = await player('sam@example.com', 2, 340, 329);
    const boxed = api.spawn(field(2), 2, { x: 380, y: 329 })!;
    tick(2);
    fight.damage(boxed, 10, { source: sam.entity });
    for (let i = 0; i < 800; i++) {
      tick();
      expect(['chase', 'attack']).toContain(state(boxed));
    }
    expect(hp(boxed)).toBe(90);
    expect(hp(sam.entity)).toBeLessThan(1000);
  });
});

describe('attacks and touch damage', () => {
  it('touching a monster hurts as a hit: the player blinks, and a touch inside the blink does nothing', async () => {
    await setUp(
      async (c) => {
        await c.saveDraft(mobDefs, mob(2, { touch_damage: 100, touch_ms: 100 }), a);
      },
      { ...QUIET, blinkMs: 1500 },
    );
    const pat = await player('pat@example.com', 1, 300, 300);
    api.spawn(field(1), 2, { x: 310, y: 300 });
    tick(4);
    expect(hp(pat.entity)).toBe(990);
    expect(fight.blinking(pat.entity)).toBe(true);
    tick(20); // 1 s: blinking, touches do nothing
    expect(hp(pat.entity)).toBe(990);
    tick(12); // past 1.5 s: the next touch lands
    expect(hp(pat.entity)).toBe(980);
  });

  it('touches at most one every touch_ms, even with no blink', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { touch_damage: 100, touch_ms: 500 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    api.spawn(field(1), 2, { x: 310, y: 300 });
    tick(4);
    expect(hp(pat.entity)).toBe(990);
    // 2 s more: three or four touches (one each 500 ms on the 200 ms AI cadence), not ten.
    tick(40);
    expect(hp(pat.entity)).toBeGreaterThanOrEqual(950);
    expect(hp(pat.entity)).toBeLessThanOrEqual(970);
  });

  it('a touch pushes the player and makes them flinch', async () => {
    await setUp(
      async (c) => {
        await c.saveDraft(mobDefs, mob(2, { touch_damage: 100 }), a);
      },
      { ...QUIET, knockback: 30, flinchMs: 500 },
    );
    const pat = await player('pat@example.com', 1, 300, 300);
    const imp = api.spawn(field(1), 2, { x: 310, y: 300 })!;
    until(() => hp(pat.entity) < 1000, 8, 'a touch');
    expect(fight.flinching(pat.entity)).toBe(true);
    expect(dist(pat.entity, xy(imp))).toBeGreaterThan(30);
  });

  it('a monster with no touch damage hurts only by attacking', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const attack = vi.spyOn(CombatService.prototype, 'attack');
    api.spawn(field(1), 1, { x: 310, y: 300 });
    tick(20);
    expect(hp(pat.entity)).toBe(1000);
    // Not even a touch that does nothing: no attack is made at all.
    expect(attack.mock.calls.filter(([, spec]) => spec.source === 'touch')).toEqual([]);
  });

  it('uses its skill pool through castAs, with the pool keeping its own cooldown', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 50,
          max_level: 1,
          damage: { percent: 300 },
          targeting: { range: 200, shape: 'circle' },
          casting: { windup_ms: 0, recovery_ms: 0 },
        }),
        a,
      );
      await c.saveDraft(
        mobDefs,
        mob(5, {
          type: 'caster',
          basic_weight: 0,
          skills: [
            {
              skill: 50,
              level: 1,
              weight: 1,
              cooldown_ms: 2000,
              min_range: 0,
              max_range: 0,
              hp_below: 100,
              phase: 0,
            },
          ],
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const mage = api.spawn(field(1), 5, { x: 280, y: 300 })!;
    tick(2);
    fight.damage(mage, 10, { source: pat.entity });
    until(() => hp(pat.entity) < 1000, 40, 'the skill');
    expect(hp(pat.entity)).toBe(970);
    expect(casts).toMatchObject([{ caster: mage, skillId: 50 }]);
    tick(20); // 1 s: the pool waits its 2 s
    expect(hp(pat.entity)).toBe(970);
    tick(30);
    expect(hp(pat.entity)).toBe(940);
  });

  it('picks from its pool by range, HP, phase and weight; a caster prefers its skills', async () => {
    const entry = (skill: number, extra: Record<string, number> = {}) => ({
      skill,
      level: 1,
      weight: 1,
      cooldown_ms: 0,
      min_range: 0,
      max_range: 0,
      hp_below: 100,
      phase: 0,
      ...extra,
    });
    await setUp(async (c) => {
      for (const id of [50, 51, 52]) {
        await c.saveDraft(
          skillDefs,
          skillDefs.schema.parse({
            id,
            max_level: 1,
            damage: { percent: 100 },
            targeting: { range: 200, shape: 'circle' },
          }),
          a,
        );
      }
      await c.saveDraft(
        mobDefs,
        mob(5, {
          basic_weight: 1,
          skills: [
            // 0: only at 40% HP or less; 1: only 100 px away or more (its own range, 200);
            // 2: only in phase 2.
            entry(50, { hp_below: 40, weight: 3 }),
            entry(51, { min_range: 100, weight: 3 }),
            entry(52, { phase: 2, weight: 3 }),
          ],
        }),
        a,
      );
      await c.saveDraft(
        mobDefs,
        mob(6, { type: 'caster', basic_weight: 1, skills: [entry(51)] }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const imp = api.spawn(field(1), 5, { x: 280, y: 300 })!;
    tick(2);
    const m = api.mobOf(imp)!;
    const choose = (roll: number) => {
      vi.spyOn(Math, 'random').mockReturnValueOnce(roll);
      return api.chooseAttack(imp, m, pat.entity, now);
    };
    // Near and unhurt: only the basic attack fits.
    expect(choose(0.99)).toEqual({ kind: 'basic' });
    // Hurt to 30%: entry 0 too, weighted 3 against the basic attack's 1.
    fight.damage(imp, 70, { source: pat.entity });
    expect(choose(0.1)).toEqual({ kind: 'basic' });
    expect(choose(0.5)).toEqual({ kind: 'skill', entry: 0 });
    // 150 px away: entry 1 fits as well; 400 px is past every skill's range.
    mv.teleport(imp, 150, 300);
    expect(choose(0.99)).toEqual({ kind: 'skill', entry: 1 });
    mv.teleport(imp, 100, 300);
    mv.teleport(pat.entity, 500, 300);
    expect(choose(0.99)).toEqual({ kind: 'basic' });
    // Phase 2 opens entry 2.
    mv.teleport(imp, 280, 300);
    mv.teleport(pat.entity, 300, 300);
    m.phase = 2;
    expect(choose(0.99)).toEqual({ kind: 'skill', entry: 2 });
    // A caster with a skill that fits never picks its basic attack.
    const mage = api.spawn(field(1), 6, { x: 150, y: 300 })!;
    tick(1);
    vi.spyOn(Math, 'random').mockReturnValueOnce(0);
    expect(api.chooseAttack(mage, api.mobOf(mage)!, pat.entity, now)).toEqual({
      kind: 'skill',
      entry: 0,
    });
  });

  it("stands still through a skill's windup, and casts past the skill's own cooldown", async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 50,
          max_level: 1,
          damage: { percent: 300 },
          targeting: { range: 200, shape: 'circle' },
          casting: { windup_ms: 1000, recovery_ms: 0 },
          // The skill's own cooldown is long; the pool's is 1.5 s.
          timing: { cooldown_ms: 60_000 },
        }),
        a,
      );
      await c.saveDraft(
        mobDefs,
        mob(5, {
          type: 'caster',
          basic_weight: 0,
          leash: 0,
          skills: [
            {
              skill: 50,
              level: 1,
              weight: 1,
              cooldown_ms: 1500,
              min_range: 0,
              max_range: 0,
              hp_below: 100,
              phase: 0,
            },
          ],
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const mage = api.spawn(field(1), 5, { x: 280, y: 300 })!;
    tick(2);
    fight.damage(mage, 10, { source: pat.entity });
    until(() => casts.length === 1, 40, 'the cast');
    // Pat steps away during the windup: it stays put until the cast is done.
    const held = xy(mage);
    mv.teleport(pat.entity, 400, 300);
    tick(15);
    expect(dist(mage, held)).toBeLessThan(1);
    until(() => dist(mage, held) > 10, 60, 'walking after the cast');
    until(() => casts.length === 2, 200, 'the second cast');
  });
});

describe('content and the registry', () => {
  it('refuses a publish that names what does not exist', async () => {
    await publishGame();
    const c = ts.server.content;
    await c.saveDraft(
      mobDefs,
      mob(7, {
        stats: [{ stat: 'nope', value: 1 }],
        weapon: 'nothing',
        behaviours: { idle: ['ghost'] },
      }),
      a,
    );
    await c.saveDraft(
      mobDefs,
      mob(8, {
        resistances: [{ key: 'ice', value: 50 }],
        skills: [
          {
            skill: 999,
            level: 1,
            weight: 1,
            cooldown_ms: 0,
            min_range: 0,
            max_range: 0,
            hp_below: 100,
            phase: 0,
          },
        ],
      }),
      a,
    );
    await c.saveDraft(
      mobDefs,
      mob(12, { immunities: ['crowd_contol'], behaviours: { chace: ['chase'] } }),
      a,
    );
    await c.saveDraft(spawners, spawner(9, { map: 1, mob: 77, region: 4 }), a);
    await c.saveDraft(spawners, spawner(10, { map: 99, mob: 1, x: 10, y: 10 }), a);
    await c.saveDraft(
      spawners,
      spawner(11, { map: 1, mob: 1, x: 2000, y: 10, spawn_if: { condition: 'no.such' } }),
      a,
    );
    const result = await c.publish(a);
    expect(result.ok).toBe(false);
    const messages = result.issues
      .filter((i) => i.severity === 'error')
      .map((i) => `${i.key}: ${i.message}`);
    expect(messages).toEqual(
      expect.arrayContaining([
        '7: stats: nope is not a stat',
        '7: weapon nothing is not a weapon type',
        '7: behaviours: ghost (state idle) is not a behaviour',
        '8: resistances: ice is not an element, physical or magic',
        '8: skills: 999 is not a skill',
        '9: mob 77 is not a monster',
        '9: region 4 is not a region of map 1',
        '10: map 99 does not exist',
        '11: the area is outside the map',
        '12: immunities: crowd_contol is not a status or a status category',
      ]),
    );
    expect(messages.some((m) => m.startsWith('11: spawn_if:'))).toBe(true);
    expect(result.issues.filter((i) => i.severity === 'warning').map((i) => i.message)).toContain(
      'behaviours: chace is not a built-in state; only a behaviour that enters it uses this list',
    );
  });

  it('a state nothing runs sends the monster back to standing, with one warning', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { behaviours: { idle: ['probe.stray'] } }), a);
    });
    await player('pat@example.com', 1, 900, 300);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      tick();
      seen.add(state(imp));
    }
    expect([...seen].sort()).toEqual(['idle', 'nowhere']);
    expect(ts.logs.filter((l) => l.msg.startsWith('no behaviour runs'))).toHaveLength(1);
  });

  it('warns that loot is off: at publish, and once in the log however many die', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { loot_table: 'slime' }), a);
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    for (let i = 0; i < 3; i++) {
      const e = api.spawn(field(1), 2, { x: 200 + i * 40, y: 300 })!;
      fight.damage(e, 1000, { source: pat.entity });
    }
    expect(killed).toHaveLength(3);
    expect(ts.logs.filter((l) => l.msg.startsWith('loot is not enabled'))).toHaveLength(1);
    await ts.server.content.saveDraft(mobDefs, mob(2, { loot_table: 'slime', hp: 50 }), a);
    const result = await ts.server.content.publish(a);
    expect(result.issues.map((i) => `${i.key}: ${i.message}`)).toContain(
      '2: loot is not enabled: the monster drops nothing',
    );
  });

  it('gives combat the stats, resistances, boss flag and size; despawning removes it everywhere', async () => {
    const stats = [
      { stat: 'knockback_resist', value: 100 },
      { stat: 'defense', value: 7 },
      // A derived stat written on the monster keeps its value; one that reads it sees it.
      { stat: 'attack', value: 120 },
    ];
    await setUp(
      async (c) => {
        for (const [key, formula] of [
          ['str', ''],
          ['attack', 'stat(str) * 2'],
          ['power', 'stat(attack) + 1'],
        ] as const) {
          await c.saveDraft(
            statDefs,
            statDefs.schema.parse({ key, kind: formula ? 'derived' : 'base', formula }),
            a,
          );
        }
        await c.saveDraft(statusDefs, stun('stun', 2000), a);
        const boss = {
          boss: true,
          level: 30,
          hp: 5000,
          radius: 20,
          stats,
          resistances: [{ key: 'physical', value: 50 }],
          immunities: ['crowd_control'],
        };
        await c.saveDraft(mobDefs, mob(6, boss), a);
        // Its twin: no boss flag, no knockback resistance, no immunity.
        await c.saveDraft(
          mobDefs,
          mob(9, { ...boss, boss: false, stats: stats.slice(1), immunities: [] }),
          a,
        );
      },
      // Every hit lands at full damage, whatever the level gap, so the numbers compare.
      { ...QUIET, knockback: 30, hitChance: '1', mitigation: 'damage' },
    );
    const pat = await player('pat@example.com', 1, 300, 300);
    const boss = api.spawn(field(1), 6, { x: 200, y: 300 })!;
    const twin = api.spawn(field(1), 9, { x: 400, y: 300 })!;
    expect(fight.health(boss)).toMatchObject({ hp: 5000, max: 5000 });
    expect(fight.levelOf(boss)).toBe(30);
    expect(fight.radiusOf(boss)).toBe(20);
    expect(fight.actorOf(boss)).toEqual({ kind: 'monster', id: boss });
    expect(fight.statOf(boss, 'attack')).toBe(120);
    expect(fight.statOf(boss, 'power')).toBe(121);
    expect(fight.statOf(twin, 'knockback_resist')).toBe(0);
    // Immune to crowd control; the twin is stunned.
    expect(statuses.apply(boss, 'stun')).toBe('immune');
    expect(statuses.apply(twin, 'stun')).toBe('applied');
    // Physical resistance 50: half of 100.
    expect(fight.damage(boss, 100, { source: pat.entity, kind: 'physical' })).toBe(50);
    tick(1);
    // Pat's hit: Pat's boss damage (100%) counts on the boss only, and only the twin is
    // pushed (the boss resists every push).
    const hit = (e: EntityId) => {
      const before = { hp: hp(e), at: xy(e) };
      fight.attack(pat.entity, {
        source: 'test',
        shape: { kind: 'circle', radius: 4 },
        origin: xy(e),
      });
      return { lost: before.hp - hp(e), moved: dist(e, before.at) };
    };
    const onBoss = hit(boss);
    const onTwin = hit(twin);
    // 10 doubled by boss damage, then halved by the physical resistance; the twin's 10 halved.
    expect(onBoss.lost).toBe(10);
    expect(onTwin.lost).toBe(5);
    expect(onBoss.moved).toBe(0);
    expect(onTwin.moved).toBeGreaterThan(20);
    tick(1);
    api.despawn(boss);
    expect(fight.health(boss)).toBeUndefined();
    expect(worldApi.spaceOf(boss)).toBeUndefined();
    expect(api.mobOf(boss)).toBeUndefined();
  });

  it("a monster's status resistance shortens crowd control, and diminishing returns apply", async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { stats: [{ stat: 'status_resist', value: 50 }] }), a);
      await c.saveDraft(statusDefs, stun('stun', 2000), a);
    });
    await player('pat@example.com', 1, 900, 300);
    const imp = api.spawn(field(1), 2, { x: 200, y: 300 })!;
    const plain = api.spawn(field(1), 1, { x: 300, y: 300 })!;
    // Statuses run on tick time.
    tick(1);
    statuses.apply(imp, 'stun');
    statuses.apply(plain, 'stun');
    expect(statuses.list(imp)[0]!.remainingMs).toBe(1000);
    expect(statuses.list(plain)[0]!.remainingMs).toBe(2000);
    tick(50);
    // The second within the window lasts half, and half again for the resistance.
    statuses.apply(imp, 'stun');
    expect(statuses.list(imp)[0]!.remainingMs).toBe(500);
  });

  it('finds monsters by name for the world map, with the maps they spawn on', async () => {
    await setUp(async (c) => {
      const locale = ctx.strings.defaultLocale;
      await ctx.strings.setTranslation('mobs.test.slime', locale, 'Green Slime');
      await ctx.strings.setTranslation('mobs.test.snail', locale, 'Red Snail');
      await c.saveDraft(mobDefs, mob(2, { name: 'mobs.test.slime' }), a);
      await c.saveDraft(mobDefs, mob(3, { name: 'mobs.test.snail' }), a);
      await c.saveDraft(spawners, spawner(1, { map: 2, mob: 2, x: 64, y: 64 }), a);
      await c.saveDraft(spawners, spawner(2, { map: 1, mob: 2, region: 1 }), a);
    });
    expect(api.search('SLIME').map((r) => [r.mob.id, r.maps])).toEqual([[2, [1, 2]]]);
    expect(api.search('snail').map((r) => [r.mob.id, r.maps])).toEqual([[3, []]]);
    expect(api.search('dragon')).toEqual([]);
  });

  it('a hot reload keeps the monsters, their respawn timers and behaviours others registered', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { behaviours: { idle: ['probe.sniff', 'idle'] } }), a);
      await c.saveDraft(
        spawners,
        spawner(1, { map: 1, mob: 2, region: 1, count: 2, respawn_ms: 4000 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 900, 300);
    tick(4);
    const [dead, alive] = api.mobsIn(field(1));
    fight.damage(dead!, 1000, { source: pat.entity });
    vi.mocked(Date.now).mockRestore();
    await ts.server.reloadModule('mobs', mobs);
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    api = ctx.modules.api<MobsApi>('mobs')!;
    expect(api.mobOf(alive!)).toBeDefined();
    // The body still goes, and the spawner makes another on the old timer (4 s).
    sniffed.length = 0;
    tick(30);
    expect(api.mobsIn(field(1))).toEqual([alive]);
    tick(60);
    expect(api.mobsIn(field(1))).toHaveLength(2);
    // The behaviour the probe registered before the reload still runs.
    expect(sniffed.map((x) => x.entity)).toContain(alive);
    // And the GM command really removes the monsters made before the reload.
    const cleared = await ctx.commands.execute(
      'mobs.clear',
      { map: 1 },
      { kind: 'console', roles: [] },
    );
    expect(cleared).toEqual({ ok: true, output: 'removed 2' });
    expect(api.mobsIn(field(1))).toEqual([]);
    expect(fight.health(alive!)).toBeUndefined();
  });

  it('spawns from the GM command and the spawn effect', async () => {
    await setUp();
    await player('pat@example.com', 1, 300, 300);
    const out = await ctx.commands.execute(
      'mobs.spawn',
      { mob: 1, map: 1, x: 500, y: 500, count: 3 },
      { kind: 'console', roles: [] },
    );
    expect(out).toEqual({ ok: true, output: 'spawned 3' });
    expect(api.mobsIn(field(1))).toHaveLength(3);
    const bad = await ctx.commands.execute(
      'mobs.spawn',
      { mob: 99, map: 1 },
      { kind: 'console', roles: [] },
    );
    expect(bad).toEqual({ ok: true, output: 'monster 99 does not exist' });
    const target = api.mobsIn(field(1))[0]!;
    await ctx.effects.run([{ type: 'mobs.spawn', params: { mob: 1, count: 2 } }], {
      source: null,
      target,
    });
    expect(api.mobsIn(field(1))).toHaveLength(5);
    const cleared = await ctx.commands.execute(
      'mobs.clear',
      { map: 1 },
      { kind: 'console', roles: [] },
    );
    expect(cleared).toEqual({ ok: true, output: 'removed 5' });
    expect(api.mobsIn(field(1))).toHaveLength(0);
  });

  it('marks mini-boss spawners for the world map', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(3, { mini_boss: true }), a);
      await c.saveDraft(
        spawners,
        spawner(1, { map: 1, mob: 3, x: 400, y: 400, count: 1, marker: true }),
        a,
      );
      await c.saveDraft(spawners, spawner(2, { map: 1, mob: 1, region: 1, count: 2 }), a);
      await c.saveDraft(
        spawners,
        spawner(3, { map: 1, mob: 3, region: 1, count: 1, marker: true }),
        a,
      );
    });
    // Before anyone comes, nothing has spawned: each marker is where its spawner puts it,
    // a region's middle for a region spawner (region 1 is tiles 2 to 7: 64 to 256 px).
    const waiting = api.markers(field(1));
    expect(waiting.map((m) => m.entity)).toEqual([null, null]);
    expect(waiting[0]).toMatchObject({ spawner: 1, at: { x: 400, y: 400 } });
    for (const v of Object.values(waiting[1]!.at)) {
      expect(v).toBeGreaterThan(128);
      expect(v).toBeLessThan(192);
    }
    await player('pat@example.com', 1, 900, 300);
    tick(4);
    const [marker, inRegion, ...rest] = api.markers(field(1));
    expect(rest).toEqual([]);
    expect(marker).toMatchObject({ spawner: 1, mob: 3, at: { x: 400, y: 400 } });
    expect(marker!.entity).not.toBeNull();
    // A live monster is marked where it stands.
    expect(inRegion!.at).toEqual(xy(inRegion!.entity!));
    expect(
      api
        .mobsOnMap(1)
        .map((m) => m.id)
        .sort(),
    ).toEqual([1, 3]);
  });
});
