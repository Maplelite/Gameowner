import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, standardEvents, type EntityKilled } from '@mmorpg/sdk';
import { weaponTypes } from '@mmorpg/module-combat';
import { chunkRows, mapChunks, regions } from '@mmorpg/module-core-world';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import mobs from '@mmorpg/module-mobs';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import {
  clock,
  content,
  join,
  MODULES,
  reach,
  start,
  ticksUntil,
  type Player,
} from '../../modules/npcs/test/support.js';
import type { TestServer } from '../support/server.js';

/**
 * Town guards (B7.1b): an NPC with a Fights section attacks the monsters that come near and
 * the players the rules call outlaws or enemies of its side, walks back to its post and heals
 * there, lies down when it dies and stands up after its time, and never touches a peaceful
 * player.
 */

let ts: TestServer;
const clients: GameClient[] = [];
const killed: EntityKilled[] = [];

const GUARD = 10;
const GUARD_SPOT = { x: 600, y: 400 };
const OTHER_SPOT = { x: 600, y: 440 };
const SLIME = 1;

/** Hits of the guard (attack 20) and of a monster (attack 4) come from the weapon rows. */
const MODULES_WITH_MOBS = [...MODULES, mobs];

const watch = defineModule({
  manifest: {
    id: 'watch',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { combat: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
  },
});

/** Stands in for loot: it only notes what mobs reports of a kill. */
const lootCalls: { noDrops?: boolean; killer: number | null }[] = [];
const loot = defineModule({
  manifest: { id: 'loot', version: '0.1.0', layer: 'gameplay' },
  register() {},
  api: () => ({
    killed: async (k: { noDrops?: boolean; killer: number | null }) => {
      lootCalls.push(k);
      return {};
    },
  }),
});

function rows(extra: Record<string, unknown> = {}) {
  const base = content().filter(([def]) => def !== weaponTypes);
  return [
    ...base,
    [
      weaponTypes,
      { key: 'bare_hands', hands: 0, damage_max: 'a.stat(attack)', attack_ms: 500, range: 28 },
    ],
    [mobDefs, { id: SLIME, hp: 100, speed: 0, radius: 12, aggro: 'passive', aggro_radius: 200 }],
    [
      npcDefs,
      {
        id: GUARD,
        name: 'npcs.name.guard',
        sprite: 'sheet:slime',
        greeting: 'npcs.greeting.guard',
        fight: {
          hp: 300,
          attack: 20,
          defense: 0,
          aggro_radius: 220,
          leash: 160,
          speed: 160,
          respawn_ms: 8000,
          attacks: { monsters: true, outlaws: true, factions: [] },
          ...extra,
        },
      },
    ],
    [placements, { id: 10, npc: GUARD, map: 1, ...GUARD_SPOT }],
  ] as NonNullable<Parameters<typeof start>[0]>;
}

async function setUp(
  extra: Record<string, unknown> = {},
  more: NonNullable<Parameters<typeof start>[0]> = [],
) {
  ts = await start([...rows(extra), ...more], [...MODULES_WITH_MOBS, watch, loot]);
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  // No crits, pushes, flinches or blinks: the numbers are exact.
  await ts.server.settings.set('combat', {
    critRate: 0,
    knockback: 0,
    flinchMs: 0,
    blinkMs: 0,
    reviveBlinkMs: 0,
  });
  clock.freeze();
}

afterEach(async () => {
  vi.restoreAllMocks();
  killed.length = 0;
  lootCalls.length = 0;
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const space = () => reach.world.field(1).id;
const at = (e: number) => {
  const p = reach.world.position(e)!;
  return { x: p.x, y: p.y };
};
const dist = (a: number, b: { x: number; y: number }) => Math.hypot(at(a).x - b.x, at(a).y - b.y);
const hp = (e: number) => reach.combat.health(e)!.hp;
const tick = (n = 1) => {
  for (let i = 0; i < n; i++) {
    clock.now += 50;
    ts.server.runTick();
  }
};
const guardOf = (placement = 10) => {
  const found = reach.npcs
    .npcsIn(space())
    .find((e) => reach.npcs.npcOf(e)?.placement.id === placement);
  if (found === undefined) throw new Error('the guard is not there');
  return found;
};
const state = (e: number) => reach.npcs.dataOf(e)!.fighter!.state;
const mobsApi = () => reach.mobs as unknown as MobsApi;

function until(cond: () => boolean, what: string, max = 600) {
  for (let i = 0; i < max; i++) {
    if (cond()) return;
    tick();
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A player standing on map 1 away from the guard, with the guard there. */
async function player(email = 'ana@example.com', x = 240, y = 200): Promise<Player> {
  const p = await join(ts, email, clients);
  await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length > 0, 'the NPCs');
  reach.movement.teleport(p.entity, x, y);
  tick(2);
  return p;
}

/** A monster that stands where it is, fights back once hit. */
function slime(x: number, y: number, aggressive = false) {
  const e = mobsApi().spawn(space(), SLIME, { x, y }, aggressive ? { aggressive: true } : {});
  if (e === undefined) throw new Error('no monster');
  tick(2);
  return e;
}

describe('a town guard', () => {
  it('is a combatant with its own HP, and an NPC with no Fights section is not', async () => {
    await setUp();
    await player();
    const guard = guardOf();
    expect(reach.combat.health(guard)).toMatchObject({ hp: 300, max: 300, dead: false });
    expect(state(guard)).toBe('post');
    const keeper = reach.npcs.npcsIn(space()).find((e) => reach.npcs.npcOf(e)?.def.id === 1)!;
    expect(reach.combat.health(keeper)).toBeUndefined();
  });

  it('attacks a monster that comes into its sight and kills it', async () => {
    await setUp();
    await player();
    const guard = guardOf();
    const monster = slime(GUARD_SPOT.x + 120, GUARD_SPOT.y);
    until(() => reach.combat.health(monster)!.dead, 'the monster to die');
    expect(killed.some((k) => k.target === monster && k.killer === guard)).toBe(true);
    // It fought on the spot: the monster was in reach after a short run.
    expect(hp(monster)).toBe(0);
    // The monster fought back, so the guard is hurt, then it walks to its post and heals.
    until(() => state(guard) === 'post' && hp(guard) === 300, 'the guard to be whole');
    expect(dist(guard, GUARD_SPOT)).toBeLessThan(8);
  });

  it('does not attack a monster beyond its aggro radius, nor one beyond its leash', async () => {
    await setUp();
    await player();
    const guard = guardOf();
    // Far (300 px) from the guard: outside its aggro radius of 220.
    const far = slime(GUARD_SPOT.x + 300, GUARD_SPOT.y);
    // Near (200 px) but beyond the leash of 160: it would chase past it, so it leaves it be.
    const beyond = slime(GUARD_SPOT.x, GUARD_SPOT.y + 200);
    tick(200);
    expect(hp(far)).toBe(100);
    expect(hp(beyond)).toBe(100);
    expect(state(guard)).toBe('post');
  });

  it('gives up past its leash, walks back to its post and heals there', async () => {
    await setUp();
    await player();
    const guard = guardOf();
    const monster = slime(GUARD_SPOT.x + 120, GUARD_SPOT.y);
    until(() => hp(guard) < 300, 'the guard to be hurt');
    // The monster leaves the post's reach: far past the leash.
    reach.movement.teleport(monster, GUARD_SPOT.x + 150, GUARD_SPOT.y + 60);
    let wentOut = 0;
    until(() => {
      wentOut = Math.max(wentOut, dist(guard, GUARD_SPOT));
      return state(guard) === 'return';
    }, 'the guard to give up');
    until(() => state(guard) === 'post', 'the guard to be back');
    expect(wentOut).toBeGreaterThan(20);
    expect(dist(guard, GUARD_SPOT)).toBeLessThan(8);
    // Healed there, and the fight forgotten.
    expect(hp(guard)).toBe(300);
    expect(reach.combat.threat(guard)).toEqual([]);
  });

  it('can die, lies still until its respawn time, then stands up whole at its post', async () => {
    await setUp();
    const p = await player('ana@example.com', GUARD_SPOT.x + 20, GUARD_SPOT.y);
    const guard = guardOf();
    reach.combat.damage(guard, 9999, { source: null, kind: 'true' });
    expect(reach.combat.health(guard)!.dead).toBe(true);
    expect(killed.some((k) => k.target === guard)).toBe(true);
    // 7 seconds later it is still down; at 8 it gets up at its post.
    tick(140);
    expect(reach.combat.health(guard)!.dead).toBe(true);
    // It cannot be spoken to while it lies there.
    expect(reach.npcs.talk(p.characterId, guard)).toMatchObject({ ok: false, error: 'fallen' });
    until(() => !reach.combat.health(guard)!.dead, 'the guard to stand up', 40);
    expect(hp(guard)).toBe(300);
    expect(dist(guard, GUARD_SPOT)).toBeLessThan(2);
    expect(state(guard)).toBe('post');
    expect(reach.npcs.talk(p.characterId, guard)).toMatchObject({ ok: true });
  });

  it('never attacks a peaceful player, even one fighting monsters in its sight', async () => {
    await setUp();
    const p = await player('ana@example.com', GUARD_SPOT.x + 60, GUARD_SPOT.y);
    const guard = guardOf();
    const before = hp(p.entity);
    tick(300);
    expect(hp(p.entity)).toBe(before);
    expect(state(guard)).toBe('post');
    // A monster the player is fighting is the guard's business, not the player's.
    const monster = slime(GUARD_SPOT.x + 80, GUARD_SPOT.y + 40);
    reach.combat.damage(monster, 1, { source: p.entity, kind: 'true' });
    until(() => reach.combat.health(monster)!.dead, 'the monster to die');
    expect(hp(p.entity)).toBe(before);
    // And a player cannot find the guard as a target.
    const found = reach.combat.findTargets(p.entity, { kind: 'circle', radius: 200 });
    expect(found.map((f) => f.entity)).not.toContain(guard);
  });

  it('attacks an outlaw on sight and stops when they are no outlaw any more', async () => {
    await setUp();
    const p = await player('ana@example.com', GUARD_SPOT.x + 150, GUARD_SPOT.y);
    const guard = guardOf();
    tick(60);
    const full = hp(p.entity);
    expect(state(guard)).toBe('post');
    reach.outlaws.add(p.characterId);
    until(() => hp(p.entity) < full, 'the guard to hit the outlaw');
    expect(state(guard)).toBe('chase');
    // The rules change their mind: it lets go and walks home.
    reach.outlaws.delete(p.characterId);
    until(() => state(guard) === 'post' && hp(guard) === 300, 'the guard to go home');
    const after = hp(p.entity);
    tick(200);
    expect(hp(p.entity)).toBe(after);
  });

  it('with a fixed aggro area it counts from its post: attacks inside, follows, and walks home when the target leaves it', async () => {
    await setUp({ aggro_area: 'around_post', aggro_radius: 150, leash: 10 });
    const p = await player('ana@example.com', GUARD_SPOT.x + 120, GUARD_SPOT.y);
    // Someone stays on the map so it stays awake.
    await player('bob@example.com');
    const guard = guardOf();
    reach.outlaws.add(p.characterId);
    const full = hp(p.entity);
    until(() => hp(p.entity) < full, 'the guard to hit the outlaw');
    // The leash is not used: it follows inside the area. The outlaw steps out of it.
    reach.movement.teleport(p.entity, GUARD_SPOT.x + 260, GUARD_SPOT.y);
    until(() => state(guard) === 'return', 'the guard to give up');
    until(() => state(guard) === 'post', 'the guard to be back');
    expect(dist(guard, GUARD_SPOT)).toBeLessThan(8);
    // Standing outside the area draws nothing.
    const after = hp(p.entity);
    tick(200);
    expect(hp(p.entity)).toBe(after);
    // Back inside, it goes for them again.
    reach.movement.teleport(p.entity, GUARD_SPOT.x + 100, GUARD_SPOT.y);
    until(() => hp(p.entity) < after, 'the guard to hit again');
  });

  it('a fixed area is round the post, not round the guard: an enemy near the guard but outside the area is not picked', async () => {
    await setUp({ aggro_area: 'around_post', aggro_radius: 150, leash: 480 });
    const p = await player('ana@example.com', GUARD_SPOT.x + 400, GUARD_SPOT.y + 300);
    await player('bob@example.com');
    const guard = guardOf();
    // The guard stands 100 px from its post; the outlaw is 120 px beyond it: inside a radius
    // round the guard (150), outside the one round the post (220 from it).
    reach.movement.teleport(guard, GUARD_SPOT.x + 100, GUARD_SPOT.y);
    reach.movement.teleport(p.entity, GUARD_SPOT.x + 220, GUARD_SPOT.y);
    reach.outlaws.add(p.characterId);
    const full = hp(p.entity);
    tick(100);
    expect(hp(p.entity)).toBe(full);
    expect(state(guard)).toBe('post');
  });

  it('the old way, a radius round the guard, does see that enemy', async () => {
    await setUp({ aggro_area: 'around_self', aggro_radius: 150, leash: 480 });
    const p = await player('ana@example.com', GUARD_SPOT.x + 400, GUARD_SPOT.y + 300);
    await player('bob@example.com');
    const guard = guardOf();
    reach.movement.teleport(guard, GUARD_SPOT.x + 100, GUARD_SPOT.y);
    reach.movement.teleport(p.entity, GUARD_SPOT.x + 220, GUARD_SPOT.y);
    reach.outlaws.add(p.characterId);
    const full = hp(p.entity);
    until(() => hp(p.entity) < full, 'the guard to hit the outlaw');
  });

  it('after a chase to the edge of a fixed area, another enemy beside where the guard now stands, outside the area, is left alone', async () => {
    await setUp({
      aggro_area: 'around_post',
      aggro_radius: 150,
      return_to_post: false,
      speed: 200,
    });
    const a = await player('ana@example.com', GUARD_SPOT.x + 120, GUARD_SPOT.y);
    const b = await player('bob@example.com', GUARD_SPOT.x + 400, GUARD_SPOT.y + 300);
    const guard = guardOf();
    reach.outlaws.add(a.characterId);
    const aFull = hp(a.entity);
    until(() => hp(a.entity) < aFull, 'the guard to hit the first outlaw');
    // The first outlaw goes; the guard stays where the fight ended, near the area's edge.
    reach.movement.teleport(a.entity, GUARD_SPOT.x + 600, GUARD_SPOT.y + 300);
    until(() => state(guard) === 'post', 'the guard to stand down');
    // The second stands 100 px from the guard but outside the area round the post.
    const here = at(guard);
    reach.outlaws.add(b.characterId);
    reach.movement.teleport(b.entity, here.x + 100, here.y);
    expect(dist(b.entity, GUARD_SPOT)).toBeGreaterThan(150);
    const bFull = hp(b.entity);
    tick(100);
    expect(hp(b.entity)).toBe(bFull);
    expect(state(guard)).toBe('post');
  });

  it('a map region is the aggro area: it attacks an outlaw inside it, not one outside it, and lets go when they leave', async () => {
    const grid = new MapGrid({ width: 40, height: 30, tileSize: 32 });
    // Region 1: x 640 to 896, y 384 to 640. The guard's post (600, 400) is outside it.
    for (let y = 12; y < 20; y++) for (let x = 20; x < 28; x++) grid.setRegion(x, y, 1);
    await setUp({ aggro_area: 'region', aggro_region: 1 }, [
      [regions, { id: 1, map: 1, kind: 'town' }],
      ...chunkRows(1, grid).map((row) => [mapChunks, row]),
    ] as Parameters<typeof start>[0]);
    const inside = await player('ana@example.com', 700, 450);
    const outside = await player('bob@example.com', 600, 460);
    const guard = guardOf();
    reach.outlaws.add(inside.characterId);
    reach.outlaws.add(outside.characterId);
    const outFull = hp(outside.entity);
    const inFull = hp(inside.entity);
    until(() => hp(inside.entity) < inFull, 'the guard to hit the outlaw in the region');
    expect(hp(outside.entity)).toBe(outFull);
    // They step out of the region, next to the other outlaw: it lets go of both.
    reach.movement.teleport(inside.entity, 590, 520);
    until(() => state(guard) === 'return', 'the guard to let go');
    until(() => state(guard) === 'post', 'the guard to be back');
    const after = hp(inside.entity);
    tick(200);
    expect(hp(inside.entity)).toBe(after);
    expect(hp(outside.entity)).toBe(outFull);
  });

  it('with return to post off, a fight ends where it stopped: healed and idle there, not walked back', async () => {
    await setUp({ aggro_area: 'around_post', aggro_radius: 150, return_to_post: false });
    const p = await player('ana@example.com', GUARD_SPOT.x + 120, GUARD_SPOT.y);
    await player('bob@example.com');
    const guard = guardOf();
    reach.outlaws.add(p.characterId);
    const full = hp(p.entity);
    until(() => hp(p.entity) < full, 'the guard to hit the outlaw');
    reach.combat.damage(guard, 100, { source: p.entity, kind: 'true' });
    const hurt = hp(guard);
    expect(hurt).toBeLessThan(300);
    reach.movement.teleport(p.entity, GUARD_SPOT.x + 400, GUARD_SPOT.y);
    until(() => state(guard) === 'post', 'the guard to stand down');
    tick(100);
    // It did not walk back: it stands a good way from the post; whole again.
    expect(dist(guard, GUARD_SPOT)).toBeGreaterThan(20);
    expect(state(guard)).toBe('post');
    expect(hp(guard)).toBe(300);
    expect(reach.combat.threat(guard)).toEqual([]);
    // Back inside the area, it goes for them again from where it stands.
    reach.movement.teleport(p.entity, GUARD_SPOT.x + 80, GUARD_SPOT.y);
    const again = hp(p.entity);
    until(() => hp(p.entity) < again, 'the guard to attack again');
  });

  it('with the old radius, return to post defaults to on', async () => {
    await setUp();
    await player();
    const fight = reach.npcs.dataOf(guardOf())!.def.fight!;
    expect(fight).toMatchObject({ aggro_area: 'around_self', return_to_post: true });
  });

  it('a guard with a leash of 0 has no leash, as a monster does', async () => {
    await setUp({ leash: 0 });
    await player();
    const guard = guardOf();
    const monster = slime(GUARD_SPOT.x + 150, GUARD_SPOT.y + 80);
    until(() => reach.combat.health(monster)!.dead, 'the monster to die');
    expect(killed.some((k) => k.target === monster && k.killer === guard)).toBe(true);
  });

  it('does not attack an outlaw when it is set not to', async () => {
    await setUp({ attacks: { monsters: true, outlaws: false, factions: [] } });
    const p = await player('ana@example.com', GUARD_SPOT.x + 100, GUARD_SPOT.y);
    reach.outlaws.add(p.characterId);
    const full = hp(p.entity);
    tick(300);
    expect(hp(p.entity)).toBe(full);
  });

  it("attacks the members of the sides it is set against, and not its own side's", async () => {
    await setUp({ attacks: { monsters: false, outlaws: false, factions: [2] } });
    const enemy = await player('ana@example.com', GUARD_SPOT.x + 100, GUARD_SPOT.y);
    const friend = await player('bob@example.com', GUARD_SPOT.x - 50, GUARD_SPOT.y);
    reach.sides.set(enemy.characterId, 2);
    reach.sides.set(friend.characterId, 1);
    const guard = guardOf();
    const enemyFull = hp(enemy.entity);
    const friendFull = hp(friend.entity);
    until(() => hp(enemy.entity) < enemyFull, 'the guard to hit the enemy side');
    expect(hp(friend.entity)).toBe(friendFull);
    // The enemy goes; the friend, who stood nearer all along, is left in peace.
    reach.world.moveTo(enemy.entity, reach.world.field(2).id, { x: 100, y: 100 });
    until(() => state(guard) === 'post' && hp(guard) === 300, 'the guard to go home');
    tick(300);
    expect(hp(friend.entity)).toBe(friendFull);
    expect(state(guard)).toBe('post');
    // Monsters are no business of a guard that is not set to fight them.
    const monster = slime(GUARD_SPOT.x, GUARD_SPOT.y - 100);
    tick(100);
    expect(hp(monster)).toBe(100);
    expect(guard).toBeDefined();
  });

  it('drops a target that leaves the map and goes home', async () => {
    await setUp();
    const p = await player('ana@example.com', GUARD_SPOT.x + 100, GUARD_SPOT.y);
    // Someone stays on the map: a map nobody is on sleeps (nothing moves on it).
    await player('bob@example.com');
    const guard = guardOf();
    reach.outlaws.add(p.characterId);
    until(() => state(guard) === 'chase', 'the chase');
    // They go through a portal to map 2.
    reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    until(() => state(guard) !== 'chase', 'the guard to let go');
    until(() => state(guard) === 'post' && hp(guard) === 300, 'the guard to be home');
    expect(reach.npcs.dataOf(guard)!.fighter!.target).toBeNull();
  });

  it('a monster a player only tagged and the guards killed drops nothing; one the player kills drops as ever', async () => {
    await setUp();
    const p = await player('ana@example.com', GUARD_SPOT.x - 300, GUARD_SPOT.y);
    const guard = guardOf();
    const tagged = slime(GUARD_SPOT.x + 120, GUARD_SPOT.y);
    // One point of damage from the player, then the guard finishes it.
    reach.combat.damage(tagged, 1, { source: p.entity, kind: 'true' });
    until(() => reach.combat.health(tagged)!.dead, 'the guard to kill the monster');
    expect(killed.some((k) => k.target === tagged && k.killer === guard)).toBe(true);
    expect(lootCalls).toHaveLength(1);
    expect(lootCalls[0]!.noDrops).toBe(true);
    // The player's own kill rolls its drops.
    until(() => state(guard) === 'post' && hp(guard) === 300, 'the guard to be home');
    const own = slime(GUARD_SPOT.x - 400, GUARD_SPOT.y + 300);
    reach.combat.damage(own, 9999, { source: p.entity, kind: 'true' });
    expect(lootCalls).toHaveLength(2);
    expect(lootCalls[1]!.noDrops).toBe(false);
  });

  it('shares a target with another guard: both hit it, it dies once', async () => {
    await setUp({}, [[placements, { id: 11, npc: GUARD, map: 1, ...OTHER_SPOT }]] as Parameters<
      typeof start
    >[0]);
    await player();
    await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length === 5, 'both guards');
    const a = guardOf(10);
    const b = guardOf(11);
    expect(a).not.toBe(b);
    const monster = slime(GUARD_SPOT.x + 100, GUARD_SPOT.y + 20);
    until(() => reach.combat.health(monster)!.dead, 'the monster to die');
    const kills = killed.filter((k) => k.target === monster);
    expect(kills).toHaveLength(1);
    // Both of them dealt damage to it.
    const dealers = new Set(kills[0]!.contributors.map((c) => c.entity));
    expect(dealers.has(a)).toBe(true);
    expect(dealers.has(b)).toBe(true);
    until(() => state(a) === 'post' && state(b) === 'post', 'both guards at their posts');
  });

  it('is attacked by an aggressive monster that comes near, when a player is on the map', async () => {
    await setUp();
    await player();
    const guard = guardOf();
    // An aggressive monster 150 px from the guard, with the player far away: it picks the guard.
    const monster = slime(GUARD_SPOT.x - 150, GUARD_SPOT.y, true);
    until(() => reach.combat.health(monster)!.dead || hp(guard) < 300, 'the fight');
    until(() => reach.combat.health(monster)!.dead, 'the monster to die');
    expect(killed.some((k) => k.target === monster && k.killer === guard)).toBe(true);
  });

  it('stays peaceful when it has no Fights section, whatever monsters do near it', async () => {
    await setUp();
    await player();
    const keeper = reach.npcs.npcsIn(space()).find((e) => reach.npcs.npcOf(e)?.def.id === 1)!;
    const monster = slime(at(keeper).x + 60, at(keeper).y, true);
    tick(200);
    expect(reach.combat.health(keeper)).toBeUndefined();
    expect(hp(monster)).toBe(100);
  });
});
