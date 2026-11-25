import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  COLLISION_CELL_PX,
  defineModule,
  MapGrid,
  standardEvents,
  type Connection,
  type EntityDamaged,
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
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MoveCommand, type MovementApi } from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import combat, {
  hitMessage,
  reactionMessage,
  weaponTypes,
  type AttackSpec,
  type CombatApi,
  type CombatantOptions,
  type ProjectileSpec,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: CombatApi;
let worldApi: WorldApi;
let mv: MovementApi;
let chars: CharactersApi;
const damaged: EntityDamaged[] = [];
const killed: EntityKilled[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      movement: '^0.1.0',
      sessions: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.entityDamaged, (e) => void damaged.push(e));
    c.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    mv = c.modules.api<MovementApi>('movement')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

/** A wall of collision cells from top to bottom at x 400 to 416. */
const WALL_X = 400;
/** A plateau 64 high from x 640 east: its edge is a cliff (p2d). */
const CLIFF_X = 640;

/**
 * Map 1, 30x20 tiles of 32 px, with the wall and the plateau. Bare hands hit exactly 100,
 * every 100 ms.
 */
async function publishGame() {
  const a = { author: 'test' };
  const c = ts.server.content;
  const grid = new MapGrid({ width: 30, height: 20, tileSize: 32 });
  for (let cy = 0; cy < grid.cellHeight; cy++) {
    grid.setSolidCell(WALL_X / COLLISION_CELL_PX, cy, true);
  }
  for (let y = 0; y < 20; y++) for (let x = CLIFF_X / 32; x < 30; x++) grid.setHeight(x, y, 64);
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 30, height: 20 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 1000],
    ['max_mp', 100],
    ['knockback_resist', 0],
    ['reflect', 0],
    ['mana_shield', 0],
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
      damage_max: '100',
      mastery_percent: 100,
      attack_ms: 100,
    }),
    a,
  );
  return c.publish(a);
}

/** Settings replace the stored row: every test's own keys go on top of no crits. */
const settings = (extra: Record<string, unknown> = {}) =>
  ts.server.settings.set('combat', { critRate: 0, ...extra });

beforeEach(async () => {
  await resetDatabase();
  damaged.length = 0;
  killed.length = 0;
  ts = testServer([accounts, characters, world, p2d, movement, sessions, combat, probe]);
  await ts.server.start();
  expect((await publishGame()).issues).toEqual([]);
  await settings();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

/** A monster on map 1 with 1000 HP and radius 12 unless said otherwise. */
function dummy(x: number, y: number, options: Partial<CombatantOptions> = {}): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  api.add(entity, { kind: 'monster', maxHp: 1000, radius: 12, ...options });
  return entity;
}

/** A character standing on map 1, with no client. */
async function player(email: string, x: number, y: number) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await chars.stats.load(character.id);
  const entity = worldApi.spawn(space(), { x, y }, character.id);
  return { id: character.id, entity };
}

/** Raises a player's stat, as a stance, a buff or gear would (a stat modifier). */
const raise = (characterId: number, stat: string, value: number, source = 'test') =>
  chars.stats.addModifier(characterId, { source, stat, stage: 'flat', value });

/** One attack on whatever stands where `target` is: a small circle there. */
function hitOn(attacker: EntityId, target: EntityId, spec: Partial<AttackSpec> = {}) {
  const p = worldApi.position(target)!;
  return api.attack(attacker, {
    source: 'test',
    shape: { kind: 'circle', radius: 4 },
    origin: { x: p.x, y: p.y },
    ...spec,
  });
}

/**
 * combat reads the time from Date.now: each call runs at T0 + ms on a fake clock, so no
 * real wait (or a slow moment of the machine) changes what is checked.
 */
let T0 = 0;
function at<T>(ms: number, run: () => T): T {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(T0 + ms);
  try {
    return run();
  } finally {
    clock.mockRestore();
  }
}
beforeEach(() => {
  T0 = Date.now() + 60_000;
});

const hp = (e: EntityId) => api.health(e)!.hp;
const xy = (e: EntityId) => {
  const p = worldApi.position(e)!;
  return { x: p.x, y: p.y };
};
/** Where an entity stands, to a millionth of a pixel (pushes go in short float steps). */
const near = (e: EntityId, x: number, y: number) => {
  expect(xy(e).x).toBeCloseTo(x, 6);
  expect(xy(e).y).toBeCloseTo(y, 6);
};
const RIGHT = 0;

/** A connection-shaped object for driving a mover's input without a socket. */
function fakeConnection(): Connection {
  return {
    id: `fake-${Math.random()}`,
    session: { id: 's', accountId: null, characterId: null, roles: [], worldId: 1, channelId: 1 },
    remoteAddress: 'test',
    send: () => {},
    close: () => {},
    flag: () => {},
    reportViolation: () => {},
    view: null,
    data: new Map(),
  };
}

let seq = 0;
const walk = (n: number, moveX: number): MoveCommand[] =>
  Array.from({ length: n }, () => ({
    seq: ++seq,
    moveX,
    moveY: 0,
    dtMs: 50,
    facing: 3,
    jump: 0,
    up: 0,
    down: 0,
    actions: 0,
  }));

describe('hit reactions (B5.1c)', () => {
  it('a second hit inside the blink does nothing: no damage, effects, threat, kill or blink of its own; after it, hits land again', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(140, 100);
    const ogre = dummy(160, 160);
    ts.server.runTick();
    // Pushes are not what this checks: they stay off, so everyone stays in place.
    const still = (extra: Record<string, unknown> = {}) => settings({ knockback: 0, ...extra });
    await still();

    expect(at(0, () => hitOn(imp, pat.entity))).toMatchObject({
      ok: true,
      hits: [{ target: pat.entity, amount: 100 }],
    });
    expect(hp(pat.entity)).toBe(900);
    expect(at(0, () => api.blinking(pat.entity))).toBe(true);
    expect(at(0, () => ctx.conditions.evaluate({ condition: 'combat.blinking' }, pat.entity))).toBe(
      true,
    );
    const events = damaged.length;
    const where = xy(pat.entity);
    const threat = api.threat(pat.entity);

    // A hit to kill, with damage and push effects, from someone else: nothing at all.
    const second = at(1000, () =>
      hitOn(ogre, pat.entity, {
        damagePercent: 10_000,
        effects: [
          { type: 'combat.damage', params: { amount: 50 } },
          { type: 'combat.knockback', params: { distance: 100 } },
        ],
      }),
    );
    expect(second).toEqual({
      ok: true,
      hits: [
        {
          target: pat.entity,
          amount: 0,
          critical: false,
          missed: false,
          blocked: false,
          killed: false,
          invincible: true,
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(hp(pat.entity)).toBe(900);
    expect(xy(pat.entity)).toEqual(where);
    expect(damaged).toHaveLength(events);
    expect(killed).toEqual([]);
    // It angers nobody and keeps nobody in combat: the ogre is not on the threat table.
    expect(api.threat(pat.entity)).toEqual(threat);
    expect(at(10_500, () => api.inCombat(pat.entity))).toBe(false);

    // The blink is not made longer by the hit inside it: it ends 1500 ms after the first.
    expect(at(1499, () => hitOn(ogre, pat.entity))).toMatchObject({
      hits: [{ amount: 0, invincible: true }],
    });
    expect(at(1500, () => hitOn(ogre, pat.entity))).toMatchObject({
      hits: [{ amount: 100 }],
    });
    expect(hp(pat.entity)).toBe(800);
    expect(at(1500, () => api.blinking(pat.entity))).toBe(true);

    // A miss and a block start no blink: the next hit lands.
    await still({ hitChance: '0' });
    expect(at(5000, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ missed: true }] });
    await still({ blockRate: 100 });
    expect(at(5001, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ blocked: true }] });
    await still();
    expect(at(5002, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(hp(pat.entity)).toBe(700);

    // Damage that is not a hit (damage over time, effects) still takes HP in the blink, and
    // starts none: a hit right after it lands.
    expect(at(5100, () => api.damage(pat.entity, 50))).toBe(50);
    expect(at(8000, () => api.damage(pat.entity, 50))).toBe(50);
    expect(at(8001, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(hp(pat.entity)).toBe(500);

    // Monsters never blink: two hits at once both land.
    const wolf = dummy(300, 100);
    ts.server.runTick();
    expect(at(9000, () => hitOn(pat.entity, wolf))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(at(9000, () => hitOn(pat.entity, wolf))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(at(9000, () => api.blinking(wolf))).toBe(false);

    // The length is a setting; 0 turns the blink off.
    await still({ blinkMs: 0 });
    expect(at(12_000, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(at(12_000, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });
  });

  it('the hits of the attack that starts a blink all land (with a projectile fan and its blasts); heals still reach a blinking player; projectiles pass through and zones wait', async () => {
    const pat = await player('pat@example.com', 200, 300);
    const sam = await player('sam@example.com', 200, 360);
    const kim = await player('kim@example.com', 560, 100);
    const lee = await player('lee@example.com', 560, 200);
    const imp = dummy(160, 240);
    const behind = dummy(300, 300);
    const wolf = dummy(100, 300);
    const archer = dummy(460, 100);
    const thrower = dummy(460, 200);
    ts.server.runTick();

    // Three hits in one attack: all three, and the blink holds after them.
    const three = at(0, () => hitOn(imp, pat.entity, { hits: 3, knockback: 0 }));
    expect(three.ok && three.hits.map((h) => h.amount)).toEqual([100, 100, 100]);
    expect(hp(pat.entity)).toBe(700);
    expect(at(10, () => hitOn(imp, pat.entity, { hits: 3 }))).toMatchObject({
      hits: [{ invincible: true }],
    });

    // A friend's heal (a friendly strike of 0 percent) is not a hit: it still heals.
    at(20, () =>
      hitOn(sam.entity, pat.entity, {
        damagePercent: 0,
        targets: 'friendly',
        effects: [{ type: 'combat.heal', params: { amount: 150 } }],
      }),
    );
    await expect.poll(() => hp(pat.entity)).toBe(850);

    // Projectiles and zones run on ticks: each tick runs on the fake clock too.
    const ticks = (time: number, n: number) => {
      for (let i = 0; i < n; i++) at(time, () => ts.server.runTick());
    };
    const shoot = (from: EntityId, projectile: Partial<ProjectileSpec> = {}) =>
      at(30, () =>
        api.attack(from, {
          source: 'test',
          shape: { kind: 'circle', radius: 4 },
          spawn: 'projectile',
          projectile: { speed: 400, range: 300, ...projectile },
          facing: RIGHT,
          targets: 'any',
          knockback: 0,
        }),
      );

    // A projectile passes through the blinking player and hits the monster behind it.
    at(30, () => api.blink(pat.entity, 10_000));
    expect(shoot(wolf)).toMatchObject({ ok: true });
    ticks(40, 40);
    expect(hp(pat.entity)).toBe(850);
    expect(hp(behind)).toBe(900);

    // A projectile's touch starts the blink, and its blast still lands: 100 and 50.
    expect(shoot(archer, { explosion: { radius: 30, damagePercent: 50 } })).toMatchObject({
      ok: true,
    });
    ticks(40, 20);
    expect(hp(kim.entity)).toBe(850);
    expect(at(40, () => api.blinking(kim.entity))).toBe(true);
    // A fan of three from one attack: every projectile and every blast lands.
    expect(
      shoot(thrower, { count: 3, spread: 6, explosion: { radius: 30, damagePercent: 50 } }),
    ).toMatchObject({
      ok: true,
      spawned: [expect.any(Number), expect.any(Number), expect.any(Number)],
    });
    ticks(40, 20);
    expect(hp(lee.entity)).toBe(550);
    // The next attack is another: it passes through.
    shoot(thrower, { explosion: { radius: 30, damagePercent: 50 } });
    ticks(50, 20);
    expect(hp(lee.entity)).toBe(550);

    // A zone that hits every tick: the blinking player is tried again each tick and takes
    // nothing; a monster in it takes every tick.
    const zoned = dummy(200, 460);
    const target = await player('tom@example.com', 230, 460);
    ticks(1000, 1);
    const zone = (spec: Partial<AttackSpec>) =>
      api.attack(wolf, {
        source: 'test',
        shape: { kind: 'circle', radius: 60 },
        spawn: 'zone',
        zone: { delayMs: 0, durationMs: 500, tickMs: 100 },
        targets: 'any',
        knockback: 0,
        ...spec,
      });
    expect(at(1000, () => zone({ origin: { x: 215, y: 460 }, maxTargets: 10 }))).toMatchObject({
      ok: true,
    });
    ticks(1000, 20);
    // Six ticks (0 to 500 ms): the monster takes all six, the player only the first.
    expect(hp(zoned)).toBe(400);
    expect(hp(target.entity)).toBe(900);

    // A hit the blink stops is not one of the zone's: with one target a tick and one hit on
    // each, the monster is hit while the player blinks, and the player once that is over.
    const lou = await player('lou@example.com', 600, 400);
    const bystander = dummy(630, 400);
    ticks(2000, 1);
    at(2000, () => api.blink(lou.entity, 250));
    at(2000, () => zone({ origin: { x: 600, y: 400 }, maxTargets: 1, hitLimit: 1 }));
    // Each tick is 50 ms of the zone's time: the first hit is at 0, then one every 100 ms.
    let time = 2000;
    const step = () => ticks((time += 50), 1);
    step();
    expect([hp(lou.entity), hp(bystander)]).toEqual([1000, 900]);
    for (let i = 0; i < 4; i++) step();
    expect(hp(lou.entity)).toBe(1000);
    // The hit at 300 ms comes after the blink.
    step();
    expect(hp(lou.entity)).toBe(900);
    for (let i = 0; i < 6; i++) step();
    expect([hp(lou.entity), hp(bystander)]).toEqual([900, 900]);
  });

  it('knockback respects resistance: a stance or a boss is not pushed and does not flinch, but is still hurt', async () => {
    const pat = await player('pat@example.com', 100, 300);
    const plain = dummy(140, 200);
    const boss = dummy(140, 400, { boss: true, stats: { knockback_resist: 100 } });
    const imp = dummy(140, 300);
    ts.server.runTick();

    // Pushed the `knockback` setting (24) straight away from the attacker, and flinching.
    expect(at(0, () => hitOn(pat.entity, plain))).toMatchObject({ hits: [{ amount: 100 }] });
    const pushed = xy(plain);
    const dir = Math.atan2(200 - 300, 140 - 100);
    expect(pushed.x).toBeCloseTo(140 + Math.cos(dir) * 24, 5);
    expect(pushed.y).toBeCloseTo(200 + Math.sin(dir) * 24, 5);
    expect(at(299, () => api.flinching(plain))).toBe(true);
    expect(at(299, () => ctx.conditions.evaluate({ condition: 'combat.flinching' }, plain))).toBe(
      true,
    );
    expect(at(300, () => api.flinching(plain))).toBe(false);

    // Full resistance (a boss): hurt, but not moved and no flinch.
    expect(at(0, () => hitOn(pat.entity, boss))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(xy(boss)).toEqual({ x: 140, y: 400 });
    expect(at(1, () => api.flinching(boss))).toBe(false);

    // A player is pushed away from the monster that hit it, and flinches.
    at(0, () => hitOn(imp, pat.entity));
    near(pat.entity, 76, 300);
    expect(at(1, () => api.flinching(pat.entity))).toBe(true);
    // A stance (a stat modifier, as status-effects or a skill gives it) holds it still,
    // with no flinch; it still blinks.
    raise(pat.id, 'knockback_resist', 100, 'status:stance:1');
    at(2000, () => hitOn(imp, pat.entity));
    expect(hp(pat.entity)).toBe(800);
    near(pat.entity, 76, 300);
    expect(at(2001, () => api.flinching(pat.entity))).toBe(false);
    expect(at(2001, () => api.blinking(pat.entity))).toBe(true);
    chars.stats.removeBySource(pat.id, 'status:stance:1');

    // Half resistance is a half chance: about half of many pushes are resisted.
    const half = dummy(200, 500, { stats: { knockback_resist: 50 } });
    let resisted = 0;
    for (let i = 0; i < 400; i++) if (api.knockback(half, 0, 0)!.resisted) resisted++;
    expect(resisted).toBeGreaterThan(140);
    expect(resisted).toBeLessThan(260);
  });

  it('how far a hit pushes: the setting, the attack, a knockback effect instead; a killing hit, a miss, a block and an immune target do not push', async () => {
    const pat = await player('pat@example.com', 100, 100);
    ts.server.runTick();
    const target = (x: number, y: number, options: Partial<CombatantOptions> = {}) => {
      const e = dummy(x, y, options);
      ts.server.runTick();
      return e;
    };

    // The attack's own distance; 0 does not push, but the target still flinches.
    const far = target(140, 100);
    at(0, () => hitOn(pat.entity, far, { knockback: 64 }));
    near(far, 204, 100);
    const still = target(100, 160);
    at(0, () => hitOn(pat.entity, still, { knockback: 0 }));
    expect(xy(still)).toEqual({ x: 100, y: 160 });
    expect(at(1, () => api.flinching(still))).toBe(true);

    // A strike with a knockback effect pushes by the effect's distance, not by both.
    const slammed = target(60, 100);
    at(0, () =>
      hitOn(pat.entity, slammed, {
        effects: [{ type: 'combat.knockback', params: { distance: 30 } }],
      }),
    );
    near(slammed, 30, 100);
    await new Promise((r) => setTimeout(r, 20));
    near(slammed, 30, 100);
    expect(api.knockbacks(slammed)).toEqual({ pushes: 1, large: 0 });

    // A target on top of its attacker goes the way the attacker faces (down, for one that
    // is not a mover).
    const under = target(100, 100);
    at(0, () => hitOn(pat.entity, under));
    near(under, 100, 124);

    // A killing hit does not push or flinch: the dead stay where they fell.
    const weak = target(140, 200, { maxHp: 50 });
    at(0, () => hitOn(pat.entity, weak));
    expect(api.health(weak)!.dead).toBe(true);
    expect(xy(weak)).toEqual({ x: 140, y: 200 });
    expect(at(1, () => api.flinching(weak))).toBe(false);
    // Nor does a push effect on the dead.
    await ctx.effects.run([{ type: 'combat.knockback', params: { distance: 30 } }], {
      source: pat.entity,
      target: weak,
    });
    expect(xy(weak)).toEqual({ x: 140, y: 200 });

    // A miss, a block and an immune target: nothing lands, nothing moves.
    const wary = target(140, 260, { resistances: { physical: 100 } });
    at(0, () => hitOn(pat.entity, wary));
    await settings({ hitChance: '0' });
    at(0, () => hitOn(pat.entity, wary, { kind: 'magic' }));
    await settings({ blockRate: 100 });
    at(0, () => hitOn(pat.entity, wary, { kind: 'magic' }));
    expect(xy(wary)).toEqual({ x: 140, y: 260 });
    expect(hp(wary)).toBe(1000);
    expect(at(1, () => api.flinching(wary))).toBe(false);

    // The setting: 0 pushes nothing by default.
    await settings({ knockback: 0 });
    const calm = target(200, 100);
    at(0, () => hitOn(pat.entity, calm));
    expect(hp(calm)).toBe(900);
    expect(xy(calm)).toEqual({ x: 200, y: 100 });
  });

  it('a knockback effect on a hit that does damage is the push of that hit: a player blinking from it is pushed, many hits push once, one roll decides push and flinch', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(140, 100);
    ts.server.runTick();
    const slam = (distance: number) => [{ type: 'combat.knockback', params: { distance } }];
    const moved = (e: EntityId, from: { x: number; y: number }) =>
      Math.hypot(xy(e).x - from.x, xy(e).y - from.y);

    // The hit starts the blink (1500 by default) and still pushes by the effect: 30 west.
    expect(at(0, () => hitOn(imp, pat.entity, { effects: slam(30) }))).toMatchObject({
      hits: [{ amount: 100 }],
    });
    near(pat.entity, 70, 100);
    expect(at(1, () => [api.blinking(pat.entity), api.flinching(pat.entity)])).toEqual([
      true,
      true,
    ]);
    // The effect list has run: nothing pushes it again.
    await new Promise((r) => setTimeout(r, 20));
    near(pat.entity, 70, 100);
    expect(api.knockbacks(pat.entity)).toEqual({ pushes: 1, large: 0 });

    // Three hits in one attack push once: by the setting (24), or by the effect.
    const ogre = dummy(300, 300);
    const troll = dummy(300, 400);
    ts.server.runTick();
    const three = at(0, () => hitOn(pat.entity, ogre, { hits: 3 }));
    expect(three.ok && three.hits.map((h) => h.amount)).toEqual([100, 100, 100]);
    expect(moved(ogre, { x: 300, y: 300 })).toBeCloseTo(24, 5);
    at(0, () => hitOn(pat.entity, troll, { hits: 3, effects: slam(30) }));
    await new Promise((r) => setTimeout(r, 20));
    expect(hp(troll)).toBe(700);
    expect(moved(troll, { x: 300, y: 400 })).toBeCloseTo(30, 5);
    expect([api.knockbacks(ogre), api.knockbacks(troll)]).toEqual([
      { pushes: 1, large: 0 },
      { pushes: 1, large: 0 },
    ]);

    // Half resistance with a knockback effect: one roll for the hit, so the target is pushed
    // exactly when it flinches, about half the time.
    const half = dummy(130, 300, { maxHp: 1e6, stats: { knockback_resist: 50 } });
    ts.server.runTick();
    let pushes = 0;
    for (let i = 0; i < 60; i++) {
      const before = xy(half);
      at(i * 1000, () => hitOn(pat.entity, half, { effects: slam(4) }));
      const pushed = moved(half, before) > 1;
      expect(at(i * 1000 + 1, () => api.flinching(half))).toBe(pushed);
      if (pushed) pushes++;
      at(i * 1000 + 1, () => ts.server.runTick());
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(hp(half)).toBe(1e6 - 6000);
    expect(pushes).toBeGreaterThan(10);
    expect(pushes).toBeLessThan(50);
    expect(api.knockbacks(half).pushes).toBe(pushes);

    // A push of at least `largeKnockback` (64) is large: skills cancels a cast on it.
    const brute = dummy(300, 500);
    ts.server.runTick();
    at(0, () => hitOn(pat.entity, brute, { knockback: 63 }));
    ts.server.runTick();
    at(1000, () => hitOn(pat.entity, brute, { effects: slam(64) }));
    ts.server.runTick();
    expect(api.knockbacks(brute)).toEqual({ pushes: 2, large: 1 });
    await settings({ largeKnockback: 0 });
    at(2000, () => hitOn(pat.entity, brute, { knockback: 500 }));
    expect(api.knockbacks(brute)).toEqual({ pushes: 3, large: 1 });
  });

  it('knockback respects walls, the map edge and cliffs: the target stops at them, never inside or past', async () => {
    const pat = await player('pat@example.com', 330, 200);
    const nearWall = dummy(370, 200);
    const atWall = dummy(WALL_X - 12, 260);
    const slant = dummy(370, 320);
    ts.server.runTick();

    // Pushed 100 east into the wall: it stops with its edge (radius 12) at the wall.
    at(0, () => hitOn(pat.entity, nearWall, { knockback: 100 }));
    expect(xy(nearWall).x).toBeLessThanOrEqual(WALL_X - 12);
    expect(xy(nearWall).x).toBeGreaterThan(380);
    expect(xy(nearWall).y).toBe(200);
    // Already touching it: it does not move, and nothing breaks.
    expect(api.knockback(atWall, RIGHT, 100)).toEqual({ x: WALL_X - 12, y: 260, resisted: false });
    // Pushed at a slant: it slides along the wall but never into it.
    api.knockback(slant, Math.PI / 4, 100);
    expect(xy(slant).x).toBeLessThanOrEqual(WALL_X - 12);
    expect(xy(slant).y).toBeGreaterThan(320 + 50);

    // A mover (a player, radius 8) is pushed at its own size.
    mv.makeMover(pat.entity);
    api.knockback(pat.entity, RIGHT, 200);
    expect(xy(pat.entity).x).toBeLessThanOrEqual(WALL_X - 8);
    expect(xy(pat.entity).x).toBeGreaterThan(WALL_X - 16);

    // The map's edge.
    const edge = dummy(30, 500);
    expect(api.knockback(edge, Math.PI, 100)!.x).toBeGreaterThanOrEqual(12);
    expect(xy(edge).x).toBeLessThan(30);

    // A cliff (p2d): a step of more than 8 pixel units stops the push at its foot.
    const foot = dummy(600, 500);
    api.knockback(foot, RIGHT, 100);
    expect(xy(foot).x).toBeGreaterThan(600);
    expect(xy(foot).x).toBeLessThan(CLIFF_X);
    expect(worldApi.position(foot)!.z).toBe(0);
    // And from the top: nothing falls off the plateau either.
    const top = dummy(680, 500);
    api.knockback(top, Math.PI, 100);
    expect(xy(top).x).toBeGreaterThanOrEqual(CLIFF_X);
    expect(xy(top).x).toBeLessThan(680);

    // However far a push asks, it goes at most 512 pixels: each pixel costs collision steps.
    const thrown = dummy(200, 620);
    const flung = dummy(260, 620);
    const thrower = dummy(260, 632);
    ts.server.runTick();
    expect(api.knockback(thrown, -Math.PI / 2, Number.POSITIVE_INFINITY)).toMatchObject({
      resisted: false,
    });
    near(thrown, 200, 108);
    at(0, () => hitOn(thrower, flung, { knockback: Number.POSITIVE_INFINITY, targets: 'any' }));
    near(flung, 260, 108);
    // A knockback effect asking more is refused when it is checked (at publish).
    expect(
      ctx.effects.validateEffects([{ type: 'combat.knockback', params: { distance: 513 } }]),
    ).toHaveLength(1);
    expect(
      ctx.effects.validateEffects([{ type: 'combat.knockback', params: { distance: 512 } }]),
    ).toEqual([]);
  });

  it('pushes go the way the hit came: along a projectile, away from a zone or a blast; the push effect away from its source', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const arrowed = dummy(200, 300);
    const zoned = dummy(230, 450);
    const blasted = dummy(330, 160);
    const pushed = dummy(100, 200);
    const nudged = dummy(200, 560);
    ts.server.runTick();
    const fire = (spec: Partial<AttackSpec>) =>
      expect(
        api.attack(pat.entity, {
          source: 'test',
          shape: { kind: 'circle', radius: 4 },
          ...spec,
        }),
      ).toMatchObject({ ok: true });

    // A projectile from (100, 300) east: pushed east, not away from the attacker up north.
    fire({
      spawn: 'projectile',
      origin: { x: 100, y: 300 },
      facing: RIGHT,
      projectile: { speed: 400, range: 200 },
    });
    for (let i = 0; i < 10; i++) ts.server.runTick();
    expect(hp(arrowed)).toBe(900);
    expect(xy(arrowed).y).toBeCloseTo(300, 5);
    expect(xy(arrowed).x).toBeCloseTo(224, 5);

    // A zone centred at (200, 450): pushed east, away from its middle.
    fire({
      spawn: 'zone',
      shape: { kind: 'circle', radius: 60 },
      origin: { x: 200, y: 450 },
      zone: { delayMs: 0, durationMs: 0 },
    });
    for (let i = 0; i < 3; i++) ts.server.runTick();
    expect(hp(zoned)).toBe(900);
    expect(xy(zoned).y).toBeCloseTo(450, 5);
    expect(xy(zoned).x).toBeCloseTo(254, 5);

    // A projectile that explodes at the end of its range, at (300, 160): the blast pushes
    // east, away from it.
    fire({
      spawn: 'projectile',
      origin: { x: 100, y: 160 },
      facing: RIGHT,
      projectile: { speed: 400, range: 200, explosion: { radius: 60, damagePercent: 50 } },
    });
    for (let i = 0; i < 20; i++) ts.server.runTick();
    expect(hp(blasted)).toBe(950);
    expect(xy(blasted).x).toBeGreaterThan(350);
    expect(xy(blasted).y).toBeCloseTo(160, 0);

    // A hit that does no damage runs its knockback effect, which goes the way the hit came
    // too: east along the projectile, not south-east away from the attacker.
    fire({
      spawn: 'projectile',
      origin: { x: 100, y: 560 },
      facing: RIGHT,
      damagePercent: 0,
      effects: [{ type: 'combat.knockback', params: { distance: 30 } }],
      projectile: { speed: 400, range: 200 },
    });
    for (let i = 0; i < 10; i++) ts.server.runTick();
    expect(hp(nudged)).toBe(1000);
    near(nudged, 230, 560);

    // The effect on its own pushes away from the source; with no source and no hit, nowhere.
    await ctx.effects.run([{ type: 'combat.knockback', params: { distance: 40 } }], {
      source: pat.entity,
      target: pushed,
    });
    near(pushed, 100, 240);
    const there = xy(pushed);
    await ctx.effects.run([{ type: 'combat.knockback', params: { distance: 40 } }], {
      source: null,
      target: pushed,
    });
    expect(xy(pushed)).toEqual(there);
    expect(api.knockback(pushed, Number.NaN, 40)).toEqual({ ...there, resisted: false });
  });

  it("a flinch holds a player's walking input, acked so its client snaps to where the push left it", async () => {
    const pat = await player('pat@example.com', 100, 300);
    const imp = dummy(140, 300);
    ts.server.runTick();
    mv.makeMover(pat.entity, { speed: 100 });
    const conn = fakeConnection();
    mv.attach(conn, pat.entity);

    at(0, () => hitOn(imp, pat.entity));
    near(pat.entity, 76, 300);
    mv.receive(conn, walk(2, 1));
    at(100, () => ts.server.runTick());
    near(pat.entity, 76, 300);
    expect(mv.mover(pat.entity)!.seq).toBe(seq);
    // The flinch (300 ms) is over: it walks again, 100 px/s for 100 ms.
    mv.receive(conn, walk(2, 1));
    at(300, () => ts.server.runTick());
    expect(xy(pat.entity).x).toBeCloseTo(86, 5);
    // flinchMs 0: no flinch, no hold. (After the blink of the first hit: this one lands.)
    await settings({ flinchMs: 0 });
    expect(at(2000, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });
    expect(xy(pat.entity).x).toBeCloseTo(62, 5);
    expect(at(2000, () => api.flinching(pat.entity))).toBe(false);
    mv.receive(conn, walk(2, 1));
    at(2000, () => ts.server.runTick());
    expect(xy(pat.entity).x).toBeCloseTo(72, 5);
  });

  it('a revive blinks; a death ends a blink and a flinch; coming back into the world is no blink; blink() for others to use', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(140, 100);
    ts.server.runTick();
    // Pushes are not what this checks: they stay off, so everyone stays in place.
    await settings({ knockback: 0 });

    at(0, () => hitOn(imp, pat.entity));
    expect(at(1, () => api.blinking(pat.entity))).toBe(true);
    // A blink a skill or respawn asks for: never shorter than the one running.
    at(1, () => api.blink(pat.entity, 100));
    expect(at(1400, () => api.blinking(pat.entity))).toBe(true);
    at(1400, () => api.blink(pat.entity, 1000));
    expect(at(2399, () => api.blinking(pat.entity))).toBe(true);
    expect(at(2400, () => api.blinking(pat.entity))).toBe(false);

    // Killed inside a blink and a flinch: both end with the death. A revive with no blink of
    // its own is then hittable at once, and does not flinch.
    await settings({ knockback: 0, reviveBlinkMs: 0 });
    at(3000, () => hitOn(imp, pat.entity));
    expect(at(3001, () => [api.blinking(pat.entity), api.flinching(pat.entity)])).toEqual([
      true,
      true,
    ]);
    at(3100, () => api.damage(pat.entity, 10_000));
    expect(api.health(pat.entity)!.dead).toBe(true);
    expect(at(3101, () => api.blinking(pat.entity))).toBe(false);
    // The dead get no blink.
    at(3101, () => api.blink(pat.entity, 1000));
    expect(at(3102, () => api.blinking(pat.entity))).toBe(false);
    expect(at(3150, () => api.revive(pat.entity, 50))).toBe(true);
    expect(at(3200, () => [api.blinking(pat.entity), api.flinching(pat.entity)])).toEqual([
      false,
      false,
    ]);
    expect(at(3200, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });

    // Revived (respawn, B5.9, calls this): `reviveBlinkMs` (3000) without being hit.
    await settings({ knockback: 0 });
    at(5000, () => hitOn(imp, pat.entity, { damagePercent: 10_000 }));
    expect(api.health(pat.entity)!.dead).toBe(true);
    expect(at(5000, () => api.revive(pat.entity, 50))).toBe(true);
    expect(at(7999, () => hitOn(imp, pat.entity))).toMatchObject({
      hits: [{ invincible: true }],
    });
    expect(hp(pat.entity)).toBe(500);
    expect(at(8000, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });
    // 0 turns it off (once the blink of the hit at 8000 is over).
    await settings({ knockback: 0, reviveBlinkMs: 0, blinkMs: 0 });
    at(10_000, () => hitOn(imp, pat.entity, { damagePercent: 10_000 }));
    expect(at(10_000, () => api.revive(pat.entity))).toBe(true);
    expect(at(10_000, () => hitOn(imp, pat.entity))).toMatchObject({ hits: [{ amount: 100 }] });

    // Leaving the world and coming back is not a free blink.
    await settings({ knockback: 0 });
    at(11_000, () => hitOn(imp, pat.entity));
    expect(at(11_000, () => api.blinking(pat.entity))).toBe(true);
    api.removePlayer(pat.id);
    api.addPlayer(pat.entity, pat.id);
    expect(at(11_001, () => api.blinking(pat.entity))).toBe(false);
    // Monsters revived do not blink.
    const ghost = dummy(300, 100, { maxHp: 10 });
    ts.server.runTick();
    at(11_002, () => hitOn(pat.entity, ghost));
    expect(at(11_003, () => api.revive(ghost))).toBe(true);
    expect(at(11_004, () => api.blinking(ghost))).toBe(false);
  });

  it('the order with the damage rules: a shield or MP that takes the hit still blinks; reflected damage pushes and blinks no one', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const sam = await player('sam@example.com', 100, 300);
    const imp = dummy(140, 100);
    ts.server.runTick();

    // All of it on a shield: HP untouched, but the hit did something.
    api.shield(pat.entity, 500);
    at(0, () => hitOn(imp, pat.entity));
    expect(api.health(pat.entity)).toMatchObject({ hp: 1000, shield: 400 });
    expect(at(1, () => api.blinking(pat.entity))).toBe(true);
    near(pat.entity, 76, 100);

    // All of it paid from MP (a mana shield): the hit did something too.
    raise(sam.id, 'mana_shield', 100);
    at(0, () => hitOn(imp, sam.entity));
    expect(hp(sam.entity)).toBe(1000);
    expect(chars.stats.resource(sam.id, 'mp').value).toBe(0);
    expect(at(1, () => api.blinking(sam.entity))).toBe(true);

    // A thorns buff sends half back to sam, the attacker: that is damage, not a hit. (Its
    // MP is gone, so HP takes it.)
    raise(pat.id, 'reflect', 50);
    const ready = { x: xy(sam.entity).x, y: xy(sam.entity).y };
    expect(at(2000, () => hitOn(sam.entity, pat.entity, { targets: 'any' }))).toMatchObject({
      hits: [{ target: pat.entity, amount: 0 }],
    });
    expect(at(2001, () => api.blinking(pat.entity))).toBe(true);
    expect(hp(sam.entity)).toBe(950);
    expect(xy(sam.entity)).toEqual(ready);
    expect(at(2001, () => api.flinching(sam.entity))).toBe(false);
    expect(at(2001, () => api.blinking(sam.entity))).toBe(false);
  });

  it('clients on the map are told: where the target stands, its flinch and its blink', async () => {
    const pat = await enter('pat@example.com');
    const imp = dummy(140, 100);
    for (let i = 0; i < 3; i++) ts.server.runTick();

    hitOn(imp, pat.entity);
    // A hit inside the blink sends nothing: no combat.hit and no reaction.
    expect(hitOn(imp, pat.entity)).toMatchObject({ hits: [{ invincible: true }] });
    await tick(() => pat.reactions.length > 0, 'the reaction to the hit');
    const [hit] = pat.reactions;
    expect(hit).toMatchObject({ target: pat.entity, x: 76, y: 100 });
    expect(hit!.flinchMs).toBeGreaterThan(250);
    expect(hit!.flinchMs).toBeLessThanOrEqual(300);
    expect(hit!.blinkMs).toBeGreaterThan(1400);
    expect(hit!.blinkMs).toBeLessThanOrEqual(1500);

    // A monster flinches with no blink.
    hitOn(pat.entity, imp);
    await tick(() => pat.reactions.length > 1, 'the monster reaction');
    expect(pat.reactions[1]).toMatchObject({ target: imp, x: 164, y: 100, blinkMs: 0 });
    expect(pat.reactions[1]!.flinchMs).toBeGreaterThan(250);
    expect(pat.hits.map((h) => [h.target, h.amount])).toEqual([
      [pat.entity, 100],
      [imp, 100],
    ]);

    // A revive: a blink and no flinch.
    api.damage(pat.entity, 10_000);
    api.revive(pat.entity);
    await tick(() => pat.reactions.length > 2, 'the revive');
    expect(pat.reactions[2]).toMatchObject({ target: pat.entity, flinchMs: 0 });
    expect(pat.reactions[2]!.blinkMs).toBeGreaterThan(2900);

    // A resisted push on a monster says nothing.
    const boss = dummy(140, 200, { stats: { knockback_resist: 100 } });
    for (let i = 0; i < 3; i++) ts.server.runTick();
    hitOn(pat.entity, boss);
    for (let i = 0; i < 5; i++) ts.server.runTick();
    await new Promise((r) => setTimeout(r, 50));
    expect(pat.reactions).toHaveLength(3);
    pat.client.close();
  });
});

/**
 * A character in the world through a real client, which sees every `combat.reaction` and
 * `combat.hit` on map 1.
 */
async function enter(email: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const issued = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await issued.json()) as { ticket: string };
  const client = new GameClient();
  let entered: { entity: number } | undefined;
  const reactions: { target: number; x: number; y: number; flinchMs: number; blinkMs: number }[] =
    [];
  const hits: { target: number; amount: number }[] = [];
  client.on(enteredWorld, (m) => (entered = m));
  client.on(reactionMessage, (m) => void reactions.push(m));
  client.on(hitMessage, (m) => void hits.push(m));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await tick(() => entered !== undefined, 'entered');
  return { client, reactions, hits, id: character.id, entity: entered!.entity as EntityId };
}

/** Waits for a condition, running ticks: messages go out as a tick ends. */
const tick = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );
