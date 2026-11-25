import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLISION_CELL_PX, defineModule, MapGrid, type EntityId } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import combat, { weaponTypes, type AttackSpec, type CombatApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let api: CombatApi;
let worldApi: WorldApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { combat: '^0.1.0', 'core-world': '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
  },
});

/** A wall of collision cells from top to bottom at x 400 to 416. */
const WALL_X = 400;

// Hit reactions (B5.1c) are off here; modules/combat/test/reactions.test.ts tests them.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, combat, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  const grid = new MapGrid({ width: 30, height: 20, tileSize: 32 });
  for (let cy = 0; cy < grid.cellHeight; cy++)
    grid.setSolidCell(WALL_X / COLLISION_CELL_PX, cy, true);
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 30, height: 20 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  // Every hit deals 10 at 100 percent.
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
    }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
  await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
});

afterEach(async () => {
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

function dummy(x: number, y: number, maxHp = 100): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  api.add(entity, { kind: 'monster', maxHp, radius: 12 });
  return entity;
}

const hp = (...entities: EntityId[]) => entities.map((e) => api.health(e)!.hp);

/** Runs ticks (50 ms each) until nothing is in flight, or `ms` of game time passed. */
function run(ms = 5000): void {
  for (let t = 0; t < ms; t += 50) {
    ts.server.runTick();
    const f = api.missiles.inFlight(space());
    if (f.projectiles.length === 0 && f.zones.length === 0) return;
  }
}

/** An attacker that hits anything (monsters are friendly to monsters by default). */
function shoot(from: EntityId, spec: Partial<AttackSpec>): number[] {
  ts.server.runTick(); // the interest index learns the dummies
  const r = api.attack(from, {
    source: 'test',
    shape: { kind: 'circle', radius: 0 },
    spawn: 'projectile',
    targets: 'any',
    facing: 0,
    ...spec,
  });
  if (!r.ok) throw new Error(r.reason);
  return r.spawned ?? [];
}

describe('projectiles and ground zones (B5.2)', () => {
  it('a projectile hits what it touches and stops, unless it pierces', async () => {
    const archer = dummy(100, 100);
    const row = [150, 200, 250, 300].map((x) => dummy(x, 100));
    shoot(archer, { projectile: { speed: 400, range: 400 } });
    run();
    expect(hp(...row)).toEqual([90, 100, 100, 100]);
    shoot(archer, { projectile: { speed: 400, range: 400, pierce: 2 } });
    run();
    expect(hp(...row)).toEqual([80, 90, 90, 100]);
    // Each target is hit once per projectile, even one it passes slowly.
    shoot(archer, { projectile: { speed: 20, range: 100, radius: 30, pierce: 9 } });
    run(10_000);
    expect(hp(...row)).toEqual([70, 80, 90, 100]);
  });

  it('at a wall a projectile stops, bounces back or passes through', async () => {
    const archer = dummy(300, 100);
    const behind = dummy(200, 100);
    const beyond = dummy(500, 100);
    shoot(archer, { projectile: { speed: 500, range: 600 } });
    run();
    expect(hp(behind, beyond)).toEqual([100, 100]);
    shoot(archer, { projectile: { speed: 500, range: 600, wall: 'bounce', bounces: 1 } });
    run();
    expect(hp(behind, beyond)).toEqual([90, 100]);
    shoot(archer, { projectile: { speed: 500, range: 600, wall: 'pass' } });
    run();
    expect(hp(behind, beyond)).toEqual([90, 90]);
  });

  it('a homing projectile turns towards a target off its line', async () => {
    const archer = dummy(100, 100);
    const off = dummy(300, 200);
    shoot(archer, { projectile: { speed: 300, range: 500 } });
    run();
    expect(hp(off)).toEqual([100]);
    shoot(archer, { projectile: { speed: 300, range: 500, homing: 180, homingRange: 300 } });
    run();
    expect(hp(off)).toEqual([90]);
  });

  it('spreads fan out, and an explosion at the end hits everything near it', async () => {
    const archer = dummy(100, 300);
    const ids = shoot(archer, { projectile: { speed: 100, range: 200, count: 3, spread: 90 } });
    expect(ids).toHaveLength(3);
    const angles = api.missiles
      .inFlight(space())
      .projectiles.map((p) => Math.round((p.angle * 180) / Math.PI));
    expect(angles).toEqual([-45, 0, 45]);
    run();
    // Three blast victims around where a 200 px shot ends; it hits none of them on the way.
    const cluster = [dummy(300, 340), dummy(340, 300), dummy(300, 260)];
    shoot(archer, {
      projectile: { speed: 400, range: 200, explosion: { radius: 50, damagePercent: 200 } },
    });
    run();
    expect(hp(...cluster)).toEqual([80, 80, 80]);
  });

  it('a ground zone is telegraphed, waits its delay, then hits on a timer up to its limit', async () => {
    const caster = dummy(100, 500);
    const inside = dummy(600, 500);
    const outside = dummy(700, 500);
    ts.server.runTick();
    const r = api.attack(caster, {
      source: 'test',
      shape: { kind: 'circle', radius: 40 },
      origin: { x: 600, y: 500 },
      spawn: 'zone',
      zone: { delayMs: 500, durationMs: 1000, tickMs: 500 },
      damagePercent: 50,
      targets: 'any',
    });
    expect(r).toMatchObject({ ok: true, hits: [] });
    const tick = (n: number) => {
      for (let i = 0; i < n; i++) ts.server.runTick();
    };
    tick(9); // 450 ms: still the telegraph
    expect(hp(inside)).toEqual([100]);
    tick(1); // 500 ms: the first hit
    expect(hp(inside)).toEqual([95]);
    tick(10); // 1000 ms
    expect(hp(inside)).toEqual([90]);
    tick(10); // 1500 ms: the last
    expect(hp(inside, outside)).toEqual([85, 100]);
    tick(20);
    expect(hp(inside)).toEqual([85]);
    expect(api.missiles.inFlight(space()).zones).toEqual([]);

    // With a hit limit of 2, the same zone hits twice.
    api.attack(caster, {
      source: 'test',
      shape: { kind: 'circle', radius: 40 },
      origin: { x: 600, y: 500 },
      spawn: 'zone',
      zone: { delayMs: 0, durationMs: 1000, tickMs: 250 },
      damagePercent: 50,
      targets: 'any',
      hitLimit: 2,
    });
    run();
    expect(hp(inside)).toEqual([75]);
  });
});
