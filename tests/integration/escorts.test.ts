import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { defineModule, standardEvents, type EntityKilled } from '@mmorpg/sdk';
import { statDefs } from '@mmorpg/module-characters';
import { weaponTypes } from '@mmorpg/module-combat';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import mobs from '@mmorpg/module-mobs';
import { npcDefs, placements, type EscortSpec } from '@mmorpg/module-npcs';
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
 * Escorts (B7.1b): an NPC with an Escort section that a player brings to a place. It appears
 * beside the player, only they see it, it follows them or walks its path and waits for them,
 * monsters attack it, and it arrives, dies or is left behind (one event each, once).
 */

let ts: TestServer;
const clients: GameClient[] = [];
const killed: EntityKilled[] = [];
const arrived: { characterId: number; key: string; npcId: number }[] = [];
const failed: { characterId: number; key: string; reason: string }[] = [];

const FOLLOWER = 20;
const WALKER = 21;
const FIGHTER = 22;
const PLAIN = 23;
const WOLF = 1;

const watch = defineModule({
  manifest: { id: 'watch', version: '1.0.0', layer: 'gameplay', requires: { combat: '^0.1.0' } },
  register(c) {
    c.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
    c.events.on(standardEvents.escortArrived, (e) => void arrived.push(e));
    c.events.on(standardEvents.escortFailed, (e) => void failed.push(e));
  },
});

const escort = {
  speed: 120,
  follow_distance: 60,
  leave_distance: 500,
  left_behind_ms: 5000,
  hp: 120,
  defense: 0,
};

function rows() {
  const base = content().filter(([def]) => def !== weaponTypes);
  return [
    ...base,
    [statDefs, { key: 'attack', kind: 'base', default_value: 0 }],
    [
      weaponTypes,
      { key: 'bare_hands', hands: 0, damage_max: 'a.stat(attack)', attack_ms: 500, range: 28 },
    ],
    // A wolf that stands where it is, attacks whatever is in reach and hits for 40.
    [
      mobDefs,
      {
        id: WOLF,
        hp: 60,
        speed: 0,
        radius: 12,
        aggro: 'aggressive',
        aggro_radius: 160,
        stats: [{ stat: 'attack', value: 40 }],
      },
    ],
    [npcDefs, { id: FOLLOWER, name: 'npcs.name.follower', sprite: 'sheet:slime', escort }],
    [
      npcDefs,
      {
        id: WALKER,
        name: 'npcs.name.walker',
        sprite: 'sheet:slime',
        escort: {
          ...escort,
          mode: 'path',
          path: [
            { x: 400, y: 200 },
            { x: 400, y: 400 },
          ],
          wait_distance: 150,
        },
      },
    ],
    [
      npcDefs,
      {
        id: FIGHTER,
        name: 'npcs.name.fighter',
        sprite: 'sheet:slime',
        escort,
        fight: { hp: 400, attack: 30, defense: 0, aggro_radius: 100, leash: 100 },
      },
    ],
    [npcDefs, { id: PLAIN, name: 'npcs.name.plain', sprite: 'sheet:slime' }],
    // An NPC that can be escorted, standing in town with nobody escorting it.
    [placements, { id: 30, npc: FOLLOWER, map: 1, x: 1100, y: 700 }],
  ] as NonNullable<Parameters<typeof start>[0]>;
}

async function setUp() {
  ts = await start(rows(), [...MODULES, mobs, watch]);
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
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
  arrived.length = 0;
  failed.length = 0;
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const space = () => reach.world.field(1).id;
const at = (e: number) => {
  const p = reach.world.position(e)!;
  return { x: p.x, y: p.y };
};
const gap = (a: number, b: number) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y);
const tick = (n = 1) => {
  for (let i = 0; i < n; i++) {
    clock.now += 50;
    ts.server.runTick();
  }
};
function until(cond: () => boolean, what: string, max = 800) {
  for (let i = 0; i < max; i++) {
    if (cond()) return;
    tick();
  }
  throw new Error(`timed out waiting for ${what}`);
}
const mobsApi = () => reach.mobs as unknown as MobsApi;

const spec = (npc: number, extra: Partial<EscortSpec> = {}): EscortSpec => ({
  source: 'test',
  key: `test:${npc}`,
  npc,
  goal: { map: 1, x: 900, y: 600, radius: 40 },
  ...extra,
});

const escortsOf = (p: Player) => reach.npcs.escorts.of(p.characterId);
const first = (p: Player) => {
  const found = escortsOf(p)[0];
  if (!found) throw new Error('the player has no escort');
  return found;
};

async function player(email = 'ana@example.com', x = 240, y = 200): Promise<Player> {
  const p = await join(ts, email, clients);
  await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length > 0, 'the NPCs');
  reach.movement.teleport(p.entity, x, y);
  tick(2);
  return p;
}

describe('an escort', () => {
  it('appears beside the player, only they see it, and follows them', async () => {
    await setUp();
    const p = await player();
    const other = await player('bob@example.com', 900, 800);
    expect(reach.npcs.escorts.start(p.characterId, spec(FOLLOWER))).toBe('started');
    const { entity } = first(p);
    expect(gap(entity, p.entity)).toBeLessThan(60);
    expect(reach.combat.health(entity)).toMatchObject({ hp: 120, max: 120, dead: false });
    // Only its player is told it is there; the other player gets it as hidden.
    await ticksUntil(ts, () => p.heard.info.some((i) => i.entity === entity), 'the info');
    expect(p.heard.info.find((i) => i.entity === entity)).toMatchObject({
      shown: true,
      hp: 120,
      maxHp: 120,
    });
    reach.movement.teleport(other.entity, at(p.entity).x + 100, at(p.entity).y + 100);
    await ticksUntil(ts, () => other.heard.info.some((i) => i.entity === entity), 'bob infos');
    expect(other.heard.info.find((i) => i.entity === entity)!.shown).toBe(false);
    // The player walks off: it comes after, and stops beside them.
    reach.movement.teleport(p.entity, 700, 300);
    until(() => gap(entity, p.entity) <= 70, 'the escort to catch up');
    expect(gap(entity, p.entity)).toBeGreaterThan(30);
    tick(40);
    expect(gap(entity, p.entity)).toBeLessThanOrEqual(70);
    expect(arrived).toEqual([]);
    expect(failed).toEqual([]);
  });

  it('refuses what cannot be escorted, and is never started twice', async () => {
    await setUp();
    const p = await player();
    expect(reach.npcs.escorts.start(p.characterId, spec(PLAIN))).toBe('not_escort');
    expect(reach.npcs.escorts.start(p.characterId, spec(999))).toBe('not_escort');
    expect(reach.npcs.escorts.start(424242, spec(FOLLOWER))).toBe('not_here');
    expect(reach.npcs.escorts.start(p.characterId, spec(FOLLOWER))).toBe('started');
    expect(reach.npcs.escorts.start(p.characterId, spec(FOLLOWER))).toBe('exists');
    expect(escortsOf(p)).toHaveLength(1);
  });

  it('arrives at its goal alive: one event, then it stays a while and goes', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(
      p.characterId,
      spec(FOLLOWER, { goal: { map: 1, x: 500, y: 200, radius: 40 } }),
    );
    const { entity } = first(p);
    // The player walks to the goal; the escort follows and gets there.
    reach.movement.teleport(p.entity, 520, 200);
    until(() => arrived.length === 1, 'the arrival');
    expect(arrived[0]).toMatchObject({
      characterId: p.characterId,
      key: `test:${FOLLOWER}`,
      npcId: FOLLOWER,
    });
    expect(gap(entity, p.entity)).toBeLessThan(120);
    until(() => escortsOf(p).length === 0, 'the escort to go', 200);
    // Only ever once.
    tick(100);
    expect(arrived).toHaveLength(1);
    expect(failed).toEqual([]);
  });

  it('does not arrive at a goal on another map', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(
      p.characterId,
      spec(FOLLOWER, { goal: { map: 2, x: 250, y: 200, radius: 40 } }),
    );
    reach.movement.teleport(p.entity, 260, 200);
    tick(200);
    expect(arrived).toEqual([]);
  });

  it('walks its path and waits when the player lags behind', async () => {
    await setUp();
    const p = await player('ana@example.com', 300, 200);
    reach.npcs.escorts.start(
      p.characterId,
      spec(WALKER, { goal: { map: 1, x: 400, y: 400, radius: 30 } }),
    );
    const { entity, run } = first(p);
    // The player stands 400 px off: it waits where it is.
    reach.movement.teleport(p.entity, 300, 600);
    const here = at(entity);
    tick(120);
    expect(at(entity)).toEqual(here);
    expect(run.outcome).toBeNull();
    // The player comes near: it walks the path to the last point and arrives.
    reach.movement.teleport(p.entity, 360, 300);
    until(() => run.pathIndex === 1, 'the second point');
    reach.movement.teleport(p.entity, 400, 330);
    until(() => arrived.length === 1, 'the arrival');
    expect(gap(entity, p.entity)).toBeLessThan(150);
  });

  it('is attacked by monsters and fails its step when it dies: one event, the body goes', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    const { entity } = first(p);
    // A wolf beside it, with the player 100 px away: it goes for the escort (and the player).
    const wolf = mobsApi().spawn(
      space(),
      WOLF,
      { x: at(entity).x + 30, y: at(entity).y },
      {
        aggressive: true,
      },
    )!;
    tick(2);
    reach.combat.damage(entity, 1, { source: wolf, kind: 'true' });
    until(() => reach.combat.health(entity)!.dead || failed.length > 0, 'the escort to fall', 2000);
    expect(failed).toEqual([
      {
        characterId: p.characterId,
        entity: p.entity,
        key: `test:${FOLLOWER}`,
        npcId: FOLLOWER,
        reason: 'died',
      },
    ]);
    expect(killed.some((k) => k.target === entity)).toBe(true);
    // The body lies a while, then goes; nothing is sent twice.
    until(() => escortsOf(p).length === 0, 'the body to go', 200);
    tick(100);
    expect(failed).toHaveLength(1);
    expect(arrived).toEqual([]);
  });

  it('is hit by an aggressive monster that sees it, not only by one that sees the player', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    const { entity } = first(p);
    // The player is far from the wolf; the escort stands 110 px from it, inside its aggro.
    reach.movement.teleport(p.entity, 240, 600);
    until(() => gap(entity, p.entity) < 90, 'the escort beside the player');
    const wolf = mobsApi().spawn(
      space(),
      WOLF,
      { x: at(entity).x + 120, y: at(entity).y },
      {
        aggressive: true,
      },
    )!;
    tick(2);
    // The wolf stands still (speed 0) but its reach is 24: it cannot hit; it chases nothing.
    expect(reach.combat.health(wolf)!.dead).toBe(false);
    reach.movement.teleport(wolf, at(entity).x + 30, at(entity).y);
    until(() => reach.combat.health(entity)!.hp < 120, 'the escort to be hit');
  });

  it('fights back when it has a Fights section: it kills a wolf in reach', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FIGHTER));
    const { entity } = first(p);
    const wolf = mobsApi().spawn(
      space(),
      WOLF,
      { x: at(entity).x + 24, y: at(entity).y },
      {
        aggressive: true,
      },
    )!;
    tick(2);
    until(() => reach.combat.health(wolf)!.dead, 'the wolf to die');
    expect(killed.some((k) => k.target === wolf && k.killer === entity)).toBe(true);
    expect(reach.combat.health(entity)!.dead).toBe(false);
    expect(failed).toEqual([]);
  });

  it('is left behind when the player is too far for too long: failed once, and it goes', async () => {
    await setUp();
    const p = await player();
    // A path walker waits for a player who is not near, so it cannot close the gap itself.
    reach.npcs.escorts.start(p.characterId, spec(WALKER));
    const { entity } = first(p);
    // Far beyond the leave distance (500).
    reach.movement.teleport(p.entity, at(entity).x + 1000, at(entity).y);
    tick(60); // 3 s: not yet
    expect(failed).toEqual([]);
    until(() => failed.length === 1, 'the escort to be left behind');
    expect(failed[0]).toMatchObject({ key: `test:${WALKER}`, reason: 'left_behind' });
    expect(escortsOf(p)).toHaveLength(0);
    expect(reach.npcs.npcOf(entity)).toBeUndefined();
    tick(100);
    expect(failed).toHaveLength(1);
  });

  it('is not left behind by a player who comes back in time', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    const { entity, run } = first(p);
    const home = at(p.entity);
    reach.movement.teleport(p.entity, 1200, 800);
    tick(60);
    expect(run.farSince).not.toBeNull();
    reach.movement.teleport(p.entity, home.x, home.y);
    tick(10);
    expect(run.farSince).toBeNull();
    tick(200);
    expect(failed).toEqual([]);
    expect(reach.npcs.npcOf(entity)).toBeDefined();
  });

  it('is left behind when the player goes to another map and stays there', async () => {
    await setUp();
    const p = await player();
    await player('bob@example.com', 900, 800);
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    until(() => failed.length === 1, 'the escort to be left behind', 400);
    expect(failed[0]).toMatchObject({ reason: 'left_behind' });
  });

  it('goes quietly when the player leaves the world', async () => {
    await setUp();
    const p = await player();
    await player('bob@example.com', 900, 800);
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    expect(escortsOf(p)).toHaveLength(1);
    p.client.close();
    await ticksUntil(ts, () => escortsOf(p).length === 0, 'the escort to go');
    tick(200);
    expect(failed).toEqual([]);
    expect(arrived).toEqual([]);
    // Whoever asked starts it again when the player is back (quests do, on `arrived`).
  });

  it('an NPC that can be escorted but stands in town unescorted is no combatant, so monsters cannot kill it', async () => {
    await setUp();
    const p = await player();
    const placed = reach.npcs
      .npcsIn(space())
      .find((e) => reach.npcs.npcOf(e)?.placement.id === 30)!;
    expect(reach.combat.health(placed)).toBeUndefined();
    expect(
      reach.combat
        .findTargets(mobsApi().spawn(space(), WOLF, { x: 1100, y: 740 })!, {
          kind: 'circle',
          radius: 200,
        })
        .map((f) => f.entity),
    ).not.toContain(placed);
    // The one a player escorts is a combatant.
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    expect(reach.combat.health(first(p).entity)).toMatchObject({ hp: 120, max: 120 });
  });

  it('leaving and coming back soon finds the escort as it was: as hurt, where it stood, as far along its path', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(WALKER));
    const before = first(p);
    reach.combat.damage(before.entity, 90, { source: null, kind: 'true' });
    reach.movement.teleport(p.entity, 390, 220);
    until(() => first(p).run.pathIndex === 1, 'the walker to pass its first point');
    reach.movement.teleport(p.entity, at(first(p).entity).x + 30, at(first(p).entity).y);
    tick(2);
    const stood = at(first(p).entity);
    const index = first(p).run.pathIndex;
    reach.npcs.escorts.drop(p.characterId);
    expect(escortsOf(p)).toHaveLength(0);
    tick(10);
    expect(reach.npcs.escorts.start(p.characterId, spec(WALKER))).toBe('restored');
    const now = first(p);
    expect(reach.combat.health(now.entity)!.hp).toBe(30);
    expect(gap(now.entity, p.entity)).toBeLessThan(80);
    expect(Math.hypot(at(now.entity).x - stood.x, at(now.entity).y - stood.y)).toBeLessThan(4);
    expect(now.run.pathIndex).toBe(index);
    expect(failed).toEqual([]);
  });

  it('coming back at the goal after leaving does not finish the step: the escort was left behind', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    // The player runs to the goal alone and leaves the world there, far from the escort.
    reach.movement.teleport(p.entity, 900, 600);
    reach.npcs.escorts.drop(p.characterId);
    expect(reach.npcs.escorts.start(p.characterId, spec(FOLLOWER))).toBe('failed');
    expect(escortsOf(p)).toHaveLength(0);
    tick(100);
    expect(failed).toEqual([expect.objectContaining({ reason: 'left_behind', key: 'test:20' })]);
    expect(arrived).toEqual([]);
  });

  it('coming back after its left-behind time finds it left behind, even beside where it stood', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    reach.npcs.escorts.drop(p.characterId);
    // The left-behind time is 5 seconds.
    tick(110);
    expect(reach.npcs.escorts.start(p.characterId, spec(FOLLOWER))).toBe('failed');
    expect(failed).toHaveLength(1);
    expect(arrived).toEqual([]);
  });

  it('an escort left on a map that is replaced under it fails as left behind, not silently', async () => {
    await setUp();
    const p = await player();
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER));
    // The player goes to another map; the escort stays behind on the first.
    reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    tick(4);
    expect(failed).toEqual([]);
    await ts.server.content.saveDraft(
      statDefs,
      statDefs.schema.parse({ key: 'attack', kind: 'base', default_value: 1 }),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    tick(60);
    expect(failed).toEqual([expect.objectContaining({ reason: 'left_behind' })]);
  });

  it('sync starts what is wanted and sends away what is not, leaving an ended one to finish', async () => {
    await setUp();
    const p = await player();
    const want = (npc: number) => spec(npc, { source: 'quests', key: `quests:${npc}` });
    reach.npcs.escorts.sync(p.characterId, 'quests', [want(FOLLOWER), want(WALKER)]);
    expect(
      escortsOf(p)
        .map((e) => e.run.key)
        .sort(),
    ).toEqual([`quests:${FOLLOWER}`, `quests:${WALKER}`]);
    // One is no longer wanted: it goes at once, silently; the other stays and is not doubled.
    reach.npcs.escorts.sync(p.characterId, 'quests', [want(WALKER)]);
    expect(escortsOf(p).map((e) => e.run.key)).toEqual([`quests:${WALKER}`]);
    // Another asker's escorts are left alone.
    reach.npcs.escorts.start(p.characterId, spec(FOLLOWER, { source: 'other', key: 'other:1' }));
    reach.npcs.escorts.sync(p.characterId, 'quests', []);
    expect(escortsOf(p).map((e) => e.run.key)).toEqual(['other:1']);
    expect(failed).toEqual([]);
  });

  it('two players escort their own: neither sees nor is followed by the other', async () => {
    await setUp();
    const a = await player('ana@example.com', 240, 200);
    const b = await player('bob@example.com', 900, 700);
    reach.npcs.escorts.start(a.characterId, spec(FOLLOWER, { key: 'a' }));
    reach.npcs.escorts.start(b.characterId, spec(FOLLOWER, { key: 'b' }));
    const [ea] = escortsOf(a);
    const [eb] = escortsOf(b);
    expect(ea!.entity).not.toBe(eb!.entity);
    reach.movement.teleport(a.entity, 300, 200);
    tick(100);
    expect(gap(ea!.entity, a.entity)).toBeLessThan(80);
    expect(gap(eb!.entity, b.entity)).toBeLessThan(80);
    expect(gap(eb!.entity, a.entity)).toBeGreaterThan(300);
  });
});
