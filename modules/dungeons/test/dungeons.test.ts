import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { standardEvents, type Caller } from '@mmorpg/sdk';
import { usePortal } from '@mmorpg/module-core-world/client';
import { itemDefs } from '@mmorpg/module-items';
import { spawners } from '@mmorpg/module-mobs';
import type { TestServer } from '../../../tests/support/server.js';
import { dungeonDefs } from '../src/index.js';
import {
  advance,
  BOSS,
  CAVE,
  cave,
  CELLAR,
  CELLAR_DOOR,
  D_CAVE,
  D_CELLAR,
  DOOR,
  EAST_ROOM,
  enter,
  character,
  GRUNT,
  HALL,
  START,
  join,
  partyUp,
  POTION,
  reach,
  start,
  ticksUntil,
  TOWN,
  WAY_OUT,
  type Player,
} from './support.js';

/**
 * Dungeons (B7.2): a copy per party or per player made on entry through the portal, party
 * members joining their party's copy, the copy closing when empty after the grace time,
 * entry limits, the timer, one reward chest per player and the way back out.
 */

let ts: TestServer;
const clients: GameClient[] = [];
let counter = 0;

beforeAll(async () => {
  ts = await start();
}, 120_000);

afterAll(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

/** A new player in town. */
const player = () => join(ts, `dp${++counter}@example.com`, clients);

/** Uses the cave's door as the player stands at it. */
const door = (p: Player, portal = DOOR) => {
  // Players walk back to the doors between steps of a test.
  if (spaceOf(p) === reach.world.field(TOWN).id) {
    reach.world.moveTo(p.entity, reach.world.field(TOWN).id, { x: START.x, y: START.y });
  }
  return reach.world.usePortalRouted(p.entity, portal);
};
const spaceOf = (p: Player) => reach.world.spaceOf(p.entity)?.id;
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);
const runOf = (p: Player) => reach.dungeons.runOf(spaceOf(p) ?? '');
const gold = (p: Player) => reach.chars.gold.balance(p.id);

/** Every run closes between tests, so one test's copy never decides another's. */
beforeEach(async () => {
  reach.dungeons.closeAll();
  await row('DELETE FROM dungeons_runs');
  await ts.server.content.saveDraft(...(cave() as [never, never]), { author: 'test' });
  await ts.server.content.publish({ author: 'test' });
});

/** Sends a player back to the town's start (they may be anywhere after a test). */
function toTown(p: Player) {
  const at = reach.world.spaceOf(p.entity);
  if (!at) return;
  const town = reach.world.field(TOWN).id;
  reach.world.moveTo(p.entity, town, { x: 110, y: 100 });
}

describe('a copy per party or per player', () => {
  it('puts two players of a party in one copy and a third in a copy of its own', async () => {
    const [ann, bob, cy] = [await player(), await player(), await player()];
    await partyUp(ts, ann, bob);
    expect(await door(ann)).toMatchObject({ ok: true, mapId: CAVE });
    const first = spaceOf(ann)!;
    expect(first).not.toBe(reach.world.field(CAVE).id);
    // Bob comes a moment later and joins Ann's copy.
    expect(await door(bob)).toMatchObject({ ok: true, spaceId: first });
    expect(spaceOf(bob)).toBe(first);
    // Cy is nobody's party: a copy of his own, another space of the same map.
    expect(await door(cy)).toMatchObject({ ok: true, mapId: CAVE });
    const second = spaceOf(cy)!;
    expect(second).not.toBe(first);
    expect(reach.world.instance(second)!.mapId).toBe(CAVE);
    expect(reach.world.instance(first)!.kind).toBe('instance');
    // Two runs, three entries.
    expect(reach.dungeons.list().filter((r) => r.def.id === D_CAVE)).toHaveLength(2);
    const entries = await row<{ run_id: string; character_id: string }>(
      'SELECT run_id, character_id FROM dungeons_entries ORDER BY character_id',
    );
    expect(entries).toHaveLength(3);
    const runOfCy = reach.dungeons.runOf(second)!;
    expect(
      entries.filter((e) => Number(e.run_id) === runOfCy.id).map((e) => Number(e.character_id)),
    ).toEqual([cy.id]);
    // Players in one copy see each other; players in another copy do not.
    expect(reach.world.spaceOf(cy.entity)!.id).not.toBe(reach.world.spaceOf(ann.entity)!.id);
    for (const p of [ann, bob, cy]) toTown(p);
  });

  it('makes one copy when two party members use the door at the same moment', async () => {
    const [ann, bob] = [await player(), await player()];
    await partyUp(ts, ann, bob);
    const [a, b] = await Promise.all([door(ann), door(bob)]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true });
    expect(spaceOf(ann)).toBe(spaceOf(bob));
    expect(reach.dungeons.list()).toHaveLength(1);
    expect(await row('SELECT 1 FROM dungeons_runs')).toHaveLength(1);
  });

  it('works through the use-portal message and tells the player the way in', async () => {
    const ann = await player();
    ann.client.register(usePortal);
    ann.client.send(usePortal, { portal: DOOR });
    ann.client.flush();
    await ticksUntil(ts, () => reach.dungeons.list().length === 1, 'the run');
    await ticksUntil(ts, () => ann.maps.at(-1) === CAVE, 'the map message');
    await ticksUntil(ts, () => ann.statuses.length > 0, 'the status');
    expect(ann.statuses.at(-1)).toMatchObject({ name: 'dungeons.test.cave', state: 0, members: 1 });
    // The clock runs: 60 seconds from the start.
    expect(ann.statuses.at(-1)!.remainingMs).toBeGreaterThan(0);
  });

  it('lets a later party member join, and a member who left the copy come back', async () => {
    const [ann, bob] = [await player(), await player()];
    await partyUp(ts, ann, bob);
    await door(ann);
    const first = spaceOf(ann)!;
    // Ann takes the way out; the copy is empty but within its grace time.
    expect(reach.world.usePortal(ann.entity, WAY_OUT)).toMatchObject({ ok: true });
    expect(spaceOf(ann)).toBe(reach.world.field(TOWN).id);
    advance(ts, 2000);
    expect(reach.world.instance(first)).toBeDefined();
    expect(await door(bob)).toMatchObject({ ok: true, spaceId: first });
    expect(await door(ann)).toMatchObject({ ok: true, spaceId: first });
    // Coming back cost no second entry.
    expect(
      await row('SELECT 1 FROM dungeons_entries WHERE character_id = $1', [ann.id]),
    ).toHaveLength(1);
    for (const p of [ann, bob]) toTown(p);
  });

  it('refuses a party member who left the copy for longer than the grace time', async () => {
    const [ann, bob] = [await player(), await player()];
    await partyUp(ts, ann, bob);
    await door(ann);
    await door(bob);
    // Bob leaves; Ann stays, so the copy lives on.
    reach.world.usePortal(bob.entity, WAY_OUT);
    advance(ts, 1500);
    advance(ts, 6000);
    const run = runOf(ann)!;
    expect(run.members.get(bob.id)!.status).toBe('removed');
    const result = await door(bob);
    expect(result).toMatchObject({
      ok: false,
      reason: 'removed',
      messageKey: 'dungeons.refused.removed',
    });
    expect(spaceOf(bob)).toBe(reach.world.field(TOWN).id);
    for (const p of [ann, bob]) toTown(p);
  });
});

describe('refusals cost nothing', () => {
  it('refuses a level outside the range, a missing party, and a party too small or too big', async () => {
    await ts.server.content.saveDraft(
      ...(cave({ min_level: 5, party_required: true, min_party: 2, max_party: 2 }) as [
        never,
        never,
      ]),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    const [ann, bob, cy] = [await player(), await player(), await player()];
    expect(await door(ann)).toMatchObject({ ok: false, reason: 'level' });
    await ts.server.content.saveDraft(
      ...(cave({ party_required: true, min_party: 2, max_party: 2 }) as [never, never]),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    expect(await door(ann)).toMatchObject({ ok: false, reason: 'party_required' });
    await partyUp(ts, ann, bob, cy);
    // Three in the party, two allowed.
    expect(await door(ann)).toMatchObject({ ok: false, reason: 'too_big' });
    await reach.parties.kick(ann.id, cy.id);
    expect(await door(ann)).toMatchObject({ ok: true });
    // No refusal made a run or an entry.
    expect(reach.dungeons.list()).toHaveLength(1);
    expect(await row('SELECT 1 FROM dungeons_entries')).toHaveLength(1);
    for (const p of [ann, bob, cy]) toTown(p);
  });

  it('refuses a party too small, a condition that fails and a full copy, with the string key', async () => {
    await ts.server.content.saveDraft(...(cave({ min_party: 2, max_party: 2 }) as [never, never]), {
      author: 'test',
    });
    await ts.server.content.publish({ author: 'test' });
    const [ann, bob, cy] = [await player(), await player(), await player()];
    expect(await door(ann)).toMatchObject({
      ok: false,
      reason: 'too_small',
      messageKey: 'dungeons.refused.too_small',
    });
    // The refusal reaches the client through the portal message.
    ann.client.register(usePortal);
    ann.client.send(usePortal, { portal: DOOR });
    ann.client.flush();
    await ticksUntil(ts, () => ann.refusals.length > 0, 'the refusal');
    expect(ann.refusals[0]).toMatchObject({ messageKey: 'dungeons.refused.too_small' });
    // A full copy: max 2, a party of 2 inside, and a third who joined the party since.
    await partyUp(ts, ann, bob);
    await door(ann);
    await door(bob);
    await partyUp(ts, ann, cy);
    // Three in the party now: too big for the dungeon itself.
    expect(await door(cy)).toMatchObject({ ok: false, reason: 'too_big' });
    await ts.server.content.saveDraft(
      ...(cave({
        min_party: 2,
        max_party: 2,
        entry_if: { condition: 'dungeons.counter', params: { key: 'nope', min: 1 } },
      }) as [never, never]),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    const dan = await player();
    expect(await door(dan)).toMatchObject({ ok: false, reason: 'condition' });
    for (const p of [ann, bob, cy, dan]) toTown(p);
  });

  it('opens nothing when the player is gone before the checks end', async () => {
    const ann = await player();
    const pending = door(ann);
    // The portal call has queued; the player steps away at once.
    reach.world.moveTo(ann.entity, reach.world.field(CELLAR).id, { x: 64, y: 64 });
    const result = await pending;
    expect(result).toMatchObject({ ok: false });
    expect(reach.dungeons.list()).toHaveLength(0);
    expect(await row('SELECT 1 FROM dungeons_entries')).toHaveLength(0);
    toTown(ann);
  });
});

describe('entry limits', () => {
  const limited = async (limit: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    await ts.server.content.saveDraft(
      ...(cave({ entry_limit: limit, ...extra }) as [never, never]),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
  };

  it('stops entries at the daily limit, counts a rejoin once, and frees them at the reset', async () => {
    await limited({ period: 'day', count: 1, counts: 'entries' });
    const ann = await player();
    expect(await door(ann)).toMatchObject({ ok: true });
    // Out and back in the same run: no second entry.
    reach.world.usePortal(ann.entity, WAY_OUT);
    expect(await door(ann)).toMatchObject({ ok: true });
    reach.world.usePortal(ann.entity, WAY_OUT);
    // The copy closes, and a new run is a new entry: refused.
    reach.dungeons.closeAll();
    expect(await door(ann)).toMatchObject({
      ok: false,
      reason: 'limit',
      messageKey: 'dungeons.refused.limit',
    });
    expect(reach.dungeons.list()).toHaveLength(0);
    // The daily reset passes: the entry was before the last reset.
    await row(`UPDATE dungeons_entries SET entered_at = $1 WHERE character_id = $2`, [
      new Date(reach.ctx.resetClock.lastDaily().getTime() - 1000),
      ann.id,
    ]);
    expect(await door(ann)).toMatchObject({ ok: true });
    toTown(ann);
  });

  it('with a weekly limit that counts clears, a failed run costs nothing and a cleared one does', async () => {
    await limited({ period: 'week', count: 1, counts: 'clears' }, { time_limit_s: 20 });
    const ann = await player();
    expect(await door(ann)).toMatchObject({ ok: true });
    // The time runs out: failed, not cleared.
    advance(ts, 21_000);
    expect(reach.dungeons.list()).toHaveLength(0);
    expect(spaceOf(ann)).toBe(reach.world.field(TOWN).id);
    expect(await door(ann)).toMatchObject({ ok: true });
    // This one is cleared.
    const run = runOf(ann)!;
    await reach.dungeons.clear(run);
    reach.dungeons.closeAll();
    expect(await door(ann)).toMatchObject({ ok: false, reason: 'limit' });
    toTown(ann);
  });

  it('counts a limit per dungeon and per character', async () => {
    await limited({ period: 'day', count: 1, counts: 'entries' });
    await ts.server.content.saveDraft(
      dungeonDefs,
      dungeonDefs.schema.parse({
        id: D_CELLAR,
        map: CELLAR,
        exit_map: TOWN,
        entry_limit: { period: 'day', count: 1 },
      }),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    const [ann, bob] = [await player(), await player()];
    await door(ann);
    reach.world.usePortal(ann.entity, WAY_OUT);
    reach.dungeons.closeAll();
    // Ann's cave entry is used up, her cellar entry is not, and Bob has both.
    expect(await door(ann)).toMatchObject({ ok: false, reason: 'limit' });
    expect(await door(ann, CELLAR_DOOR)).toMatchObject({ ok: true, mapId: CELLAR });
    expect(await door(bob)).toMatchObject({ ok: true, mapId: CAVE });
    for (const p of [ann, bob]) toTown(p);
  });
});

describe('the clock and the grace times', () => {
  it('ends a run when its time is up: players go out, the copy closes, the player is told', async () => {
    await ts.server.content.saveDraft(...(cave({ time_limit_s: 30 }) as [never, never]), {
      author: 'test',
    });
    await ts.server.content.publish({ author: 'test' });
    const ann = await player();
    await door(ann);
    const copy = spaceOf(ann)!;
    await ticksUntil(ts, () => ann.statuses.length > 0, 'the clock');
    expect(ann.statuses.at(-1)!.remainingMs).toBeLessThanOrEqual(30_000);
    advance(ts, 31_000);
    expect(reach.world.instance(copy)).toBeUndefined();
    expect(spaceOf(ann)).toBe(reach.world.field(TOWN).id);
    expect(reach.world.position(ann.entity)).toMatchObject({ x: 300, y: 300 });
    await reach.dungeons.idle();
    const [run] = await row<{ outcome: string }>('SELECT outcome FROM dungeons_runs');
    expect(run!.outcome).toBe('timed_out');
    await ticksUntil(ts, () => ann.statuses.at(-1)?.name === '', 'the HUD to clear');
  });

  it('closes the copy when it has been empty for the grace time, not before', async () => {
    const ann = await player();
    await door(ann);
    const copy = spaceOf(ann)!;
    reach.world.usePortal(ann.entity, WAY_OUT);
    advance(ts, 1500);
    advance(ts, 3000);
    expect(reach.world.instance(copy)).toBeDefined();
    advance(ts, 3000);
    expect(reach.world.instance(copy)).toBeUndefined();
    expect(reach.dungeons.list()).toHaveLength(0);
    await reach.dungeons.idle();
    const [run] = await row<{ outcome: string }>('SELECT outcome FROM dungeons_runs');
    expect(run!.outcome).toBe('abandoned');
    // The next entry is a new copy.
    expect(await door(ann)).toMatchObject({ ok: true });
    expect(spaceOf(ann)).not.toBe(copy);
    toTown(ann);
  });

  it('lets a player who lost the signal come back to the copy, and sends one who was away too long out', async () => {
    const [ann, bob] = [await player(), await player()];
    await partyUp(ts, ann, bob);
    await door(ann);
    await door(bob);
    const copy = spaceOf(ann)!;
    // Bob's phone drops; the server lets him go after the combat-logout time.
    const left = new Promise<void>((resolve) => {
      const off = reach.ctx.events.on(standardEvents.characterLeftWorld, (e) => {
        if (e.characterId === bob.id) {
          off();
          resolve();
        }
      });
    });
    bob.client.close();
    await ticksUntil(ts, () => reach.world.spaceOf(bob.entity) === undefined, 'bob to leave');
    await left;
    // Back within the grace time: he lands in the copy, where he stood.
    advance(ts, 2000);
    const again = await enter(
      ts,
      { id: bob.id, cookie: bob.cookie, name: bob.name, email: bob.email },
      clients,
    );
    expect(reach.world.spaceOf(again.entity)!.id).toBe(copy);
    expect(runOf(ann)!.members.get(bob.id)!.status).toBe('in');
    // Away again, this time for longer than the grace time.
    const left2 = new Promise<void>((resolve) => {
      const off = reach.ctx.events.on(standardEvents.characterLeftWorld, (e) => {
        if (e.characterId === bob.id) {
          off();
          resolve();
        }
      });
    });
    again.client.close();
    await left2;
    advance(ts, 1500);
    advance(ts, 6000);
    expect(runOf(ann)!.members.get(bob.id)!.status).toBe('removed');
    const third = await enter(
      ts,
      { id: bob.id, cookie: bob.cookie, name: bob.name, email: bob.email },
      clients,
    );
    // The copy is still open for Ann, but Bob lost his place: he wakes at the exit.
    expect(reach.world.instance(copy)).toBeDefined();
    expect(reach.world.spaceOf(third.entity)!.id).toBe(reach.world.field(TOWN).id);
    for (const p of [ann, third]) toTown(p);
  });

  it('sends a character saved in a copy that is gone to the exit', async () => {
    const ann = await player();
    await door(ann);
    const copy = spaceOf(ann)!;
    reach.dungeons.closeAll();
    expect(reach.world.instance(copy)).toBeUndefined();
    // The world forgot the copy while her saved place was still the cave.
    await row('UPDATE characters SET map_id = $2, x = 200, y = 200 WHERE id = $1', [ann.id, CAVE]);
    const left = new Promise<void>((resolve) => {
      const off = reach.ctx.events.on(standardEvents.characterLeftWorld, (e) => {
        if (e.characterId === ann.id) {
          off();
          resolve();
        }
      });
    });
    ann.client.close();
    await left;
    await row('UPDATE characters SET map_id = $2, x = 200, y = 200 WHERE id = $1', [ann.id, CAVE]);
    const again = await enter(
      ts,
      { id: ann.id, cookie: ann.cookie, name: ann.name, email: ann.email },
      clients,
    );
    expect(reach.world.spaceOf(again.entity)!.id).toBe(reach.world.field(TOWN).id);
    expect(reach.world.position(again.entity)).toMatchObject({ x: 300, y: 300 });
    toTown(again);
  });

  it('wakes the dead at the entry hall of their copy', async () => {
    const ann = await player();
    await door(ann);
    const copy = spaceOf(ann)!;
    reach.world.instance(copy)!;
    // Somewhere in the cave, then killed.
    reach.world.moveTo(ann.entity, copy, { x: 800, y: 600 });
    reach.combat.damage(ann.entity, 10_000_000, {});
    expect(reach.combat.health(ann.entity)!.dead).toBe(true);
    expect(await reach.chars.deaths.respawn(ann.id)).toBe(true);
    expect(spaceOf(ann)).toBe(copy);
    expect(reach.world.position(ann.entity)).toMatchObject({ x: HALL.x, y: HALL.y });
    expect(reach.combat.health(ann.entity)!.dead).toBe(false);
    toTown(ann);
  });
});

describe('the clear and the chest', () => {
  /** Kills the boss of a player's copy. */
  const killBoss = async (p: Player) => {
    const space = spaceOf(p)!;
    const boss = reach.mobs.spawn(space, BOSS, { x: 700, y: 500 })!;
    reach.combat.damage(boss, 100_000, { source: p.entity });
    await ticksUntil(ts, () => runOf(p)?.state !== 'running', 'the clear');
    await ticksUntil(ts, () => p.chests.length > 0, 'the chest');
  };

  it('pays one chest per player when the boss dies: the party members in it, not a stranger', async () => {
    const [ann, bob, cy] = [await player(), await player(), await player()];
    await partyUp(ts, ann, bob);
    await door(ann);
    await door(bob);
    await door(cy);
    const before = [await gold(ann), await gold(bob), await gold(cy)];
    await killBoss(ann);
    await ticksUntil(ts, () => bob.chests.length > 0, "bob's chest");
    expect(await gold(ann)).toBe(before[0]! + 50);
    expect(await gold(bob)).toBe(before[1]! + 50);
    // Cy is in another copy whose boss lives.
    expect(await gold(cy)).toBe(before[2]);
    expect(cy.chests).toHaveLength(0);
    expect(await reach.inv.count(ann.id, POTION)).toBe(2);
    expect(await reach.inv.count(bob.id, POTION)).toBe(2);
    expect(ann.chests[0]).toMatchObject({ gold: 50, items: [{ item: POTION, quantity: 2 }] });
    const rewards = await row<{ character_id: string }>(
      'SELECT character_id FROM dungeons_rewards',
    );
    expect(rewards.map((r) => Number(r.character_id)).sort()).toEqual([ann.id, bob.id].sort());
    // The run is cleared in the table's entries too.
    const entries = await row<{ cleared: boolean }>(
      'SELECT cleared FROM dungeons_entries WHERE character_id = ANY($1)',
      [[ann.id, bob.id]],
    );
    expect(entries.every((e) => e.cleared)).toBe(true);
    for (const p of [ann, bob, cy]) toTown(p);
  });

  it('pays once even when the clear is seen again: a second boss kill, an event, two calls at once', async () => {
    const ann = await player();
    await door(ann);
    const run = runOf(ann)!;
    const start = await gold(ann);
    await Promise.all([reach.dungeons.clear(run), reach.dungeons.clear(run)]);
    await ticksUntil(ts, () => ann.chests.length > 0, 'the chest');
    // The boss dying afterwards, and the script command, change nothing.
    const boss = reach.mobs.spawn(spaceOf(ann)!, BOSS, { x: 700, y: 500 })!;
    reach.combat.damage(boss, 100_000, { source: ann.entity });
    ts.server.runTick();
    await reach.ctx.commands.execute('dungeons.clear', {}, scriptCaller(ann));
    // Even a chest asked for directly pays nothing the second time.
    expect(await reach.dungeons.chest(run, ann.id, true)).toBeUndefined();
    expect(await gold(ann)).toBe(start + 50);
    expect(await row('SELECT 1 FROM dungeons_rewards')).toHaveLength(1);
    expect(await reach.inv.count(ann.id, POTION)).toBe(2);
    expect(ann.chests).toHaveLength(1);
    toTown(ann);
  });

  it('mails a one-of-a-kind reward the player already holds, and still pays the gold (B6.3b)', async () => {
    await ts.server.content.saveDraft(
      itemDefs,
      itemDefs.schema.parse({ id: 77, kind: 'misc', one_of_a_kind: true }),
      { author: 'test' },
    );
    await ts.server.content.saveDraft(
      ...(cave({ rewards: { gold: 9, items: [{ item: 77, quantity: 1 }] } }) as [never, never]),
      { author: 'test' },
    );
    const published = await ts.server.content.publish({ author: 'test' });
    expect(published.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const ann = await player();
    await reach.inv.add(ann.id, [{ item: 77 }], { reason: 'test' });
    await door(ann);
    const start = await gold(ann);
    await reach.dungeons.clear(runOf(ann)!);
    await ticksUntil(ts, () => ann.chests.length > 0, 'the chest');
    expect(await gold(ann)).toBe(start + 9);
    expect(await reach.inv.count(ann.id, 77)).toBe(1);
    expect(await row('SELECT 1 FROM mail_messages WHERE character_id = $1', [ann.id])).toHaveLength(
      1,
    );
    toTown(ann);
  });

  it('mails the items that do not fit in the bag, and still pays the gold', async () => {
    await ts.server.content.saveDraft(
      ...(cave({ rewards: { gold: 7, items: [{ item: 2, quantity: 1 }] } }) as [never, never]),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    const ann = await player();
    // The equipment tab holds four; fill it.
    for (let i = 0; i < 4; i++) await reach.inv.add(ann.id, [{ item: 2 }], { reason: 'test' });
    await door(ann);
    const start = await gold(ann);
    await reach.dungeons.clear(runOf(ann)!);
    await ticksUntil(ts, () => ann.chests.length > 0, 'the chest');
    expect(await gold(ann)).toBe(start + 7);
    expect(await reach.inv.count(ann.id, 2)).toBe(4);
    const mail = await row('SELECT id FROM mail_messages WHERE character_id = $1', [ann.id]);
    expect(mail).toHaveLength(1);
    toTown(ann);
  });

  it('gives a member who lost the signal his chest by mail, and nothing to one who lost his place', async () => {
    const [ann, bob, cy] = [await player(), await player(), await player()];
    await partyUp(ts, ann, bob, cy);
    await door(ann);
    await door(bob);
    await door(cy);
    // Cy leaves for good (lost his place); Bob is out for a moment.
    reach.world.usePortal(cy.entity, WAY_OUT);
    advance(ts, 1500);
    advance(ts, 6000);
    reach.world.usePortal(bob.entity, WAY_OUT);
    advance(ts, 1500);
    const run = runOf(ann)!;
    expect(run.members.get(cy.id)!.status).toBe('removed');
    expect(run.members.get(bob.id)!.status).toBe('out');
    await reach.dungeons.clear(run);
    await ticksUntil(ts, () => ann.chests.length > 0, 'the chest');
    const paid = await row<{ character_id: string }>('SELECT character_id FROM dungeons_rewards');
    expect(paid.map((r) => Number(r.character_id)).sort()).toEqual([ann.id, bob.id].sort());
    // Bob was not in the copy: his potions are in the mailbox, not the bag.
    expect(await reach.inv.count(bob.id, POTION)).toBe(0);
    expect(
      await row('SELECT id FROM mail_messages WHERE character_id = $1', [bob.id]),
    ).toHaveLength(1);
    expect(await row('SELECT id FROM mail_messages WHERE character_id = $1', [cy.id])).toHaveLength(
      0,
    );
    for (const p of [ann, bob, cy]) toTown(p);
  });

  it('keeps the copy open for the linger time after the clear, then sends everyone out', async () => {
    const ann = await player();
    await door(ann);
    const copy = spaceOf(ann)!;
    await reach.dungeons.clear(runOf(ann)!);
    expect(runOf(ann)!.state).toBe('cleared');
    advance(ts, 2000);
    expect(spaceOf(ann)).toBe(copy);
    // A late party member cannot start a new run in a cleared copy, and cannot join it.
    await ticksUntil(ts, () => ann.statuses.at(-1)?.state === 1, 'the cleared status');
    advance(ts, 4000);
    expect(reach.world.instance(copy)).toBeUndefined();
    expect(spaceOf(ann)).toBe(reach.world.field(TOWN).id);
    await reach.dungeons.idle();
    const [run] = await row<{ outcome: string }>('SELECT outcome FROM dungeons_runs');
    expect(run!.outcome).toBe('cleared');
  });

  it('closes a cleared copy at once when everyone takes the way out', async () => {
    const ann = await player();
    await door(ann);
    const copy = spaceOf(ann)!;
    await reach.dungeons.clear(runOf(ann)!);
    expect(reach.world.usePortal(ann.entity, WAY_OUT)).toMatchObject({ ok: true });
    advance(ts, 1500);
    expect(reach.world.instance(copy)).toBeUndefined();
    toTown(ann);
  });
});

/** The caller an event command list runs as, standing in the player's map space. */
function scriptCaller(p: Player): Caller {
  return {
    kind: 'script',
    roles: [],
    script: {
      runId: 'test',
      source: 'test',
      characterId: p.id,
      entity: p.entity,
      spaceId: spaceOf(p) ?? null,
    },
  };
}

describe('event commands: instance counters and counting monsters', () => {
  it('are kernel commands an event can run', () => {
    const names = reach.ctx.commands.list('script').map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'dungeons.counter-set',
        'dungeons.counter-add',
        'dungeons.count-mobs',
        'dungeons.clear',
        'dungeons.fail',
        'dungeons.set-fog',
      ]),
    );
  });

  it('keep a counter for each copy, and a condition reads it', async () => {
    const [ann, bob] = [await player(), await player()];
    await door(ann);
    await door(bob);
    const exec = (name: string, params: unknown, p: Player) =>
      reach.ctx.commands.execute(name, params, scriptCaller(p));
    expect(await exec('dungeons.counter-add', { key: 'levers' }, ann)).toMatchObject({ ok: true });
    expect(await exec('dungeons.counter-add', { key: 'levers', amount: 2 }, ann)).toMatchObject({
      ok: true,
      output: 'levers = 3',
    });
    expect(await exec('dungeons.counter-set', { key: 'gate', value: 9 }, bob)).toMatchObject({
      ok: true,
    });
    const at = (p: Player, key: string, min: number, max: number | null = null) =>
      reach.ctx.conditions.evaluate(
        { condition: 'dungeons.counter', params: { key, min, max } },
        p.entity,
      );
    expect(at(ann, 'levers', 3)).toBe(true);
    expect(at(ann, 'levers', 4)).toBe(false);
    expect(at(ann, 'levers', 1, 2)).toBe(false);
    // The other copy has its own counters.
    expect(at(bob, 'levers', 1)).toBe(false);
    expect(at(bob, 'gate', 9)).toBe(true);
    expect(at(ann, 'gate', 1)).toBe(false);
    // A map that is not a dungeon run refuses the command, and the condition is false.
    toTown(ann);
    const refused = await exec('dungeons.counter-add', { key: 'levers' }, ann);
    expect(refused).toMatchObject({ ok: false });
    expect(at(ann, 'levers', 0)).toBe(false);
    toTown(bob);
  });

  it('count the living monsters in a region, of one kind or any', async () => {
    const ann = await player();
    await door(ann);
    const space = spaceOf(ann)!;
    const east = { x: 20 * 32 + 40, y: 5 * 32 + 40 };
    const grunts = [0, 1, 2].map((i) =>
      reach.mobs.spawn(space, GRUNT, { x: east.x + i * 40, y: east.y })!,
    );
    reach.mobs.spawn(space, BOSS, { x: east.x, y: east.y + 40 });
    reach.mobs.spawn(space, GRUNT, { x: 100, y: 500 });
    const count = async (params: Record<string, unknown>) =>
      reach.ctx.commands.execute(
        'dungeons.count-mobs',
        { key: 'left', ...params },
        scriptCaller(ann),
      );
    expect(await count({ region: EAST_ROOM, mob: GRUNT })).toMatchObject({ output: 'left = 3' });
    expect(await count({ region: EAST_ROOM })).toMatchObject({ output: 'left = 4' });
    expect(await count({ mob: GRUNT })).toMatchObject({ output: 'left = 4' });
    expect(await count({})).toMatchObject({ output: 'left = 5' });
    // A dead one no longer counts; the counter keeps the number for the condition.
    reach.combat.damage(grunts[0]!, 1000, { source: ann.entity });
    expect(await count({ region: EAST_ROOM, mob: GRUNT })).toMatchObject({ output: 'left = 2' });
    expect(
      reach.ctx.conditions.evaluate(
        { condition: 'dungeons.counter', params: { key: 'left', min: 2, max: 2 } },
        ann.entity,
      ),
    ).toBe(true);
    toTown(ann);
  });

  it('clear a run from a puzzle, fail it, and change the fog in the middle of a fight', async () => {
    const [ann, bob] = [await player(), await player()];
    await partyUp(ts, ann, bob);
    await door(ann);
    const exec = (name: string, params: unknown, p: Player) =>
      reach.ctx.commands.execute(name, params, scriptCaller(p));
    expect(
      await exec(
        'dungeons.set-fog',
        { color: '#101010', density: 2, ground: 0.5, fade_ms: 500 },
        ann,
      ),
    ).toMatchObject({ ok: true });
    await ticksUntil(ts, () => ann.fogs.length > 0, 'the fog');
    expect(ann.fogs[0]).toMatchObject({ color: '#101010', fadeMs: 500 });
    // A member who comes in later gets the fog as he arrives.
    await door(bob);
    await ticksUntil(ts, () => bob.fogs.length > 0, 'the fog for the latecomer');
    expect(bob.fogs[0]).toMatchObject({ color: '#101010', density: 2 });
    // An empty colour puts the map's own fog back for everyone.
    await exec('dungeons.set-fog', { color: '' }, ann);
    await ticksUntil(ts, () => ann.fogs.at(-1)?.color === '', 'the fog back');
    // The puzzle clears the run.
    expect(await exec('dungeons.clear', {}, ann)).toMatchObject({ ok: true });
    expect(runOf(ann)!.state).toBe('cleared');
    await ticksUntil(ts, () => ann.chests.length > 0 && bob.chests.length > 0, 'both chests');
    for (const p of [ann, bob]) toTown(p);
    // Another run, failed by an event: everyone is sent out.
    const cy = await player();
    await door(cy);
    const copy = spaceOf(cy)!;
    expect(await exec('dungeons.fail', {}, cy)).toMatchObject({ ok: true });
    expect(reach.world.instance(copy)).toBeUndefined();
    expect(spaceOf(cy)).toBe(reach.world.field(TOWN).id);
  });
});

describe('monsters in a copy', () => {
  it('fill each copy from the map spawners, apart from every other copy', async () => {
    await ts.server.content.saveDraft(
      spawners,
      spawners.schema.parse({
        id: 1,
        map: CAVE,
        mob: GRUNT,
        region: EAST_ROOM,
        count: 3,
        respawn_ms: 600_000,
      }),
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    const [ann, bob] = [await player(), await player()];
    await door(ann);
    await door(bob);
    await ticksUntil(
      ts,
      () =>
        reach.mobs.mobsIn(spaceOf(ann)!).length === 3 &&
        reach.mobs.mobsIn(spaceOf(bob)!).length === 3,
      'both copies to fill',
    );
    // Killing one in Ann's copy leaves Bob's alone.
    const mine = reach.mobs.mobsIn(spaceOf(ann)!)[0]!;
    reach.combat.damage(mine, 1000, { source: ann.entity });
    ts.server.runTick();
    const living = (p: Player) =>
      reach.mobs.mobsIn(spaceOf(p)!).filter((e) => reach.mobs.mobOf(e)!.deadAt === null);
    expect(living(ann)).toHaveLength(2);
    expect(living(bob)).toHaveLength(3);
    for (const p of [ann, bob]) toTown(p);
  });
});

describe('publish checks', () => {
  it('refuses a template that is a field map, a dungeon with no exit, and names that do not exist', async () => {
    const c = ts.server.content;
    const a = { author: 'test' };
    await c.saveDraft(
      dungeonDefs,
      dungeonDefs.schema.parse({ id: 7, map: TOWN, exit_map: TOWN }),
      a,
    );
    await c.saveDraft(
      dungeonDefs,
      dungeonDefs.schema.parse({
        id: 8,
        map: CELLAR,
        boss: 99,
        rewards: { items: [{ item: 99, quantity: 1 }], effects: [{ type: 'nope.nothing' }] },
        entry_if: { condition: 'nope.never' },
      }),
      a,
    );
    await c.saveDraft(dungeonDefs, dungeonDefs.schema.parse({ id: 9, map: CAVE, exit_map: 99 }), a);
    const messages = (await c.publish(a)).issues.map((i) => `${i.key}: ${i.message}`);
    expect(messages).toEqual(
      expect.arrayContaining([
        '7: map 1 must be an instance map (kind: instance)',
        '9: map 5 is already dungeon 1',
        '9: exit map 99 does not exist',
        '8: boss 99 is not a monster',
        '8: reward item 99 does not exist',
      ]),
    );
    expect(messages.some((m) => /^8: rewards: .*nope\.nothing/.test(m))).toBe(true);
    expect(messages.some((m) => /^8: entry_if: .*nope\.never/.test(m))).toBe(true);
    // Cleaned up for the next test.
    for (const id of [7, 8, 9]) await c.deleteDraft(dungeonDefs, id, 'test').catch(() => undefined);
  });

  it('refuses a dungeon with no way out when the template has no return map', async () => {
    const c = ts.server.content;
    const a = { author: 'test' };
    await c.saveDraft(
      (await import('@mmorpg/module-core-world')).maps,
      (await import('@mmorpg/module-core-world')).maps.schema.parse({
        id: 20,
        width: 10,
        height: 10,
        kind: 'instance',
      }),
      a,
    );
    await c.saveDraft(dungeonDefs, dungeonDefs.schema.parse({ id: 20, map: 20 }), a);
    const messages = (await c.publish(a)).issues.map((i) => `${i.key}: ${i.message}`);
    expect(messages).toContain('20: no exit: set exit_map, or a return map on the template map');
    expect(messages.some((m) => m.startsWith('20: no portal leads into map 20'))).toBe(true);
    await c.deleteDraft(dungeonDefs, 20, 'test').catch(() => undefined);
  });
});

describe('runs lost at a restart', () => {
  it('are closed as lost at the next start', async () => {
    await row(`INSERT INTO dungeons_runs (dungeon_id, group_key) VALUES (1, 'x')`);
    await reach.dungeons.markLost();
    const rows = await row<{ outcome: string }>(
      `SELECT outcome FROM dungeons_runs WHERE group_key = 'x'`,
    );
    expect(rows[0]!.outcome).toBe('lost');
  });
});

describe('a purged character', () => {
  it('leaves no entries or chests behind', async () => {
    const made = await character(ts, 'purged@example.com');
    const p = await enter(ts, { ...made, email: 'purged@example.com' }, clients);
    await door(p);
    await reach.dungeons.clear(runOf(p)!);
    await ticksUntil(ts, () => p.chests.length > 0, 'the chest');
    // As the characters module does: the purge waits for every module's delete.
    await reach.ctx.events.emitAndWait(standardEvents.characterPurged, {
      characterId: p.id,
      accountId: 1,
    });
    expect(
      await row('SELECT 1 FROM dungeons_entries WHERE character_id = $1', [p.id]),
    ).toHaveLength(0);
    expect(
      await row('SELECT 1 FROM dungeons_rewards WHERE character_id = $1', [p.id]),
    ).toHaveLength(0);
    toTown(p);
  });
});
