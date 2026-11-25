import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { roleMessage, talkMessage } from '@mmorpg/module-npcs/client';
import type { TestServer } from '../../../tests/support/server.js';
import {
  ALCHEMY,
  BAR,
  HERB,
  JUNK,
  join,
  ORE,
  POTION,
  R,
  reach,
  refusal,
  RING,
  SMITH,
  start,
  SWORD,
  ticksUntil,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const gold = (p: Player) => reach.chars.gold.balance(p.characterId);
const rich = (p: Player, amount = 10_000) => reach.chars.gold.change(p.characterId, amount, 'test');
const give = (p: Player, item: number, quantity = 1) =>
  reach.inv.add(p.characterId, [{ item, quantity }], { reason: 'test' });
const have = (p: Player, item: number) => reach.inv.count(p.characterId, item);
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);
const requests = async () => (await row('SELECT * FROM crafting_requests')).length;
const craft = (p: Player, request: string, recipe: number) =>
  reach.crafting.craft(p.characterId, request, recipe);

/** Polls an async condition (a leave is saved in the background). */
async function eventually(cond: () => Promise<boolean>, ms = 8000): Promise<void> {
  const end = performance.now() + ms;
  while (!(await cond())) {
    if (performance.now() > end) throw new Error('timed out');
    ts.server.runTick();
    await pause(20);
  }
}

/** A player who leaves the world as soon as the connection drops. */
const noGrace = () => ts.server.settings.set('sessions', { reconnectGraceSeconds: 0 });

/** A player at the smith's recipes (opened from an event, no crafter NPC). */
async function smith(email = 'ana@example.com', profession = SMITH): Promise<Player> {
  const p = await join(ts, email, clients);
  await reach.crafting.open(p.characterId, profession);
  await ticksUntil(ts, () => p.craft.current.open, 'the window');
  return p;
}

describe('a craft is one transaction (B6.10)', () => {
  it('takes the ingredients and gold, gives the product, writes the ledger and gives a point', async () => {
    ts = await start();
    const p = await smith();
    await give(p, ORE, 5);
    await rich(p, 100);
    const done = await craft(p, 'a', R.bar);
    expect(done).toMatchObject({
      kind: 'crafted',
      results: [{ item: BAR, quantity: 1 }],
      gold: 10,
    });
    expect(await have(p, ORE)).toBe(3);
    expect(await have(p, BAR)).toBe(1);
    expect(await gold(p)).toBe(90);
    const lines = await reach.inv.ledger.of(`character:${p.characterId}`, 50);
    expect(
      lines
        .filter((l) => l.reason === 'craft')
        .map((l) => l.item)
        .sort(),
    ).toEqual([ORE, BAR]);
    const [progress] = await row<{ level: number; xp: number }>('SELECT * FROM crafting_progress');
    expect(progress).toMatchObject({ profession_id: SMITH, level: 1, xp: 1 });
  });

  it('refuses without ingredients, gold or a level, and changes nothing', async () => {
    ts = await start();
    const p = await smith();
    await give(p, ORE, 1);
    await rich(p, 100);
    expect(await refusal(craft(p, 'a', R.bar))).toBe('missing');
    await give(p, ORE, 4);
    expect(await refusal(craft(p, 'b', R.rich))).toBe('not_enough_gold');
    await give(p, BAR, 3);
    expect(await refusal(craft(p, 'c', R.sword))).toBe('level_too_low');
    expect(await refusal(craft(p, 'd', R.locked))).toBe('crafting.test.locked');
    expect(await refusal(craft(p, 'e', 999))).toBe('no_recipe');
    expect(await have(p, ORE)).toBe(5);
    expect(await have(p, BAR)).toBe(3);
    expect(await gold(p)).toBe(100);
    expect(await requests()).toBe(0);
  });

  it('refuses a recipe of another profession than the crafter’s', async () => {
    ts = await start();
    const p = await smith();
    await give(p, HERB, 8);
    expect(await refusal(craft(p, 'a', R.potion))).toBe('no_recipe');
    expect(await have(p, HERB)).toBe(8);
  });

  it('refuses when no window is open', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    await give(p, ORE, 2);
    await rich(p, 100);
    expect(await refusal(craft(p, 'a', R.bar))).toBe('not_open');
    expect(await have(p, ORE)).toBe(2);
  });

  it('with a full bag, refuses and keeps the ingredients and gold', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 100);
    // The etc tab has four slots: three junk and one stack of ore, more than the craft takes.
    await give(p, JUNK, 3);
    await give(p, ORE, 4);
    expect(await refusal(craft(p, 'a', R.bar))).toMatch(/full|no_room|tab/);
    expect(await have(p, ORE)).toBe(4);
    expect(await have(p, BAR)).toBe(0);
    expect(await gold(p)).toBe(100);
    expect(await requests()).toBe(0);
    // The request may try again once there is room.
    await reach.inv.remove(p.characterId, JUNK, 1, { reason: 'test' });
    expect((await craft(p, 'a', R.bar)).kind).toBe('crafted');
    expect(await have(p, BAR)).toBe(1);
  });

  it('uses the slot its own ingredients free, so a full bag can still craft', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 100);
    await give(p, JUNK, 3);
    await give(p, ORE, 2);
    expect((await craft(p, 'a', R.bar)).kind).toBe('crafted');
    expect(await have(p, ORE)).toBe(0);
    expect(await have(p, BAR)).toBe(1);
  });

  it('applies a request id once', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 100);
    await give(p, ORE, 8);
    const first = await craft(p, 'same', R.bar);
    const again = await craft(p, 'same', R.bar);
    expect(first.repeated).toBe(false);
    expect(again.repeated).toBe(true);
    expect(await have(p, BAR)).toBe(1);
    expect(await have(p, ORE)).toBe(6);
    expect(await gold(p)).toBe(90);
  });

  it('two crafts at once do one, and the bag stays true', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 100);
    await give(p, ORE, 2);
    const results = await Promise.allSettled([craft(p, 'a', R.bar), craft(p, 'b', R.bar)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await have(p, BAR)).toBe(1);
    expect(await have(p, ORE)).toBe(0);
  });

  it('a failed roll takes the lost share of the ingredients and the gold, and gives nothing', async () => {
    ts = await start();
    const p = await smith('ana@example.com', ALCHEMY);
    await give(p, HERB, 8);
    reach.crafting.rollWith(() => 0.99);
    const done = await craft(p, 'a', R.potion);
    expect(done).toMatchObject({ kind: 'failed', results: [] });
    // Half of four herbs, rounded up, and nothing came out. No point for the profession.
    expect(await have(p, HERB)).toBe(6);
    expect(await have(p, POTION)).toBe(0);
    expect(await row('SELECT * FROM crafting_progress')).toHaveLength(0);
    reach.crafting.rollWith(() => 0);
    expect((await craft(p, 'b', R.potion)).kind).toBe('crafted');
    expect(await have(p, HERB)).toBe(2);
    expect(await have(p, POTION)).toBe(2);
  });

  it('raises the profession level from use, which opens a recipe and shows in the window', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 1000);
    await give(p, ORE, 10);
    await give(p, BAR, 3);
    expect(await refusal(craft(p, 'x', R.sword))).toBe('level_too_low');
    // Level 1 to 2 takes 1 x 2 points: two bar crafts, one point each.
    expect((await craft(p, 'a', R.bar)).levelUp).toBe(0);
    expect((await craft(p, 'b', R.bar)).levelUp).toBe(2);
    await reach.crafting.send(p.characterId);
    await ticksUntil(
      ts,
      () => p.craft.current.professions.find((q) => q.id === SMITH)?.level === 2,
      'level',
    );
    const view = p.craft.current.professions.find((q) => q.id === SMITH)!;
    expect(view).toMatchObject({ level: 2, xp: 0, next: 4, maxLevel: 5 });
    expect((await craft(p, 'c', R.sword)).kind).toBe('crafted');
    expect(await have(p, SWORD)).toBe(1);
  });

  it('stops giving points at the top level', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 99);
    await give(p, ORE, 2);
    await rich(p, 100);
    expect((await craft(p, 'a', R.bar)).levelUp).toBe(0);
    expect(await row('SELECT level, xp FROM crafting_progress')).toEqual([{ level: 5, xp: 0 }]);
  });

  it('puts the rolled gear in the right tab and refuses when that tab is full', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 6);
    for (let i = 0; i < 4; i++) await give(p, RING, 1);
    expect(await refusal(craft(p, 'a', R.sword))).toMatch(/full|no_room|tab/);
    expect(await have(p, BAR)).toBe(6);
    expect(await have(p, SWORD)).toBe(0);
  });
});

describe('a craft that takes time (B6.10)', () => {
  it('takes nothing until the end, shows the bar, then crafts once', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 3);
    const pending = craft(p, 'a', R.sword);
    await ticksUntil(ts, () => p.craft.current.work?.kind === 'craft', 'the bar');
    expect(p.craft.current.work).toMatchObject({ subject: R.sword, durationMs: 250 });
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
    expect((await pending).kind).toBe('crafted');
    expect(await have(p, BAR)).toBe(0);
    expect(await have(p, SWORD)).toBe(1);
    await ticksUntil(ts, () => p.craft.current.work === null, 'the bar ends');
  });

  it('refuses another craft while one is under way', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await rich(p, 100);
    await give(p, BAR, 3);
    await give(p, ORE, 2);
    const pending = craft(p, 'a', R.sword);
    expect(await refusal(craft(p, 'b', R.bar))).toBe('busy');
    await pending;
    expect(await have(p, ORE)).toBe(2);
  });

  it('a player who leaves mid-craft loses nothing and the craft is not made', async () => {
    ts = await start();
    await noGrace();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 3);
    const pending = craft(p, 'a', R.sword);
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    p.client.close();
    expect(await refusal(pending)).toBe('cancelled');
    await eventually(async () => !reach.crafting.isOpen(p.characterId));
    await pause(300);
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
    expect(await requests()).toBe(0);
    const ledger = await reach.inv.ledger.of(`character:${p.characterId}`, 50);
    expect(ledger.filter((l) => l.reason === 'craft')).toEqual([]);
  });

  it('closing the window, or Stop, ends it with nothing taken', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 3);
    const a = refusal(craft(p, 'a', R.sword));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    p.craft.cancel();
    await ticksUntil(ts, () => !reach.crafting.isWorking(p.characterId), 'stopped');
    expect(await a).toBe('cancelled');
    expect(await have(p, BAR)).toBe(3);
    const b = refusal(craft(p, 'b', R.sword));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started again');
    reach.crafting.close(p.characterId);
    expect(await b).toBe('cancelled');
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
  });

  it('ingredients spent during the wait turn the craft into nothing', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 3);
    const pending = craft(p, 'a', R.sword);
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    await reach.inv.remove(p.characterId, BAR, 1, { reason: 'test' });
    expect(await refusal(pending)).toBe('missing');
    expect(await have(p, BAR)).toBe(2);
    expect(await have(p, SWORD)).toBe(0);
  });

  it('a bag filled during the wait refuses at the end and keeps the ingredients', async () => {
    ts = await start();
    const p = await smith();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 3);
    const pending = craft(p, 'a', R.sword);
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    for (let i = 0; i < 4; i++) await give(p, RING, 1);
    expect(await refusal(pending)).toMatch(/full|no_room|tab/);
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
    expect(await requests()).toBe(0);
  });
});

describe('the window and the client (B6.10)', () => {
  it('lists the recipes of the profession with what is held and what is missing', async () => {
    ts = await start();
    const p = await smith();
    await give(p, ORE, 1);
    await rich(p, 7);
    reach.crafting.close(p.characterId, false);
    await reach.crafting.open(p.characterId, SMITH);
    await ticksUntil(ts, () => p.craft.current.gold === 7, 'recipes');
    const s = p.craft.current;
    expect(s.recipes.map((r) => r.id)).toEqual([R.bar, R.sword, R.locked, R.rich, R.ring]);
    const bar = s.recipes.find((r) => r.id === R.bar)!;
    expect(bar).toMatchObject({
      product: BAR,
      gold: 10,
      block: 'none',
      affordable: false,
      ingredients: [{ item: ORE, need: 2, have: 1 }],
    });
    expect(s.recipes.find((r) => r.id === R.sword)).toMatchObject({ block: 'level', level: 2 });
    expect(s.recipes.find((r) => r.id === R.locked)).toMatchObject({
      block: 'locked',
      lockedText: 'crafting.test.locked',
    });
    expect(s.gold).toBe(7);
    expect(s.defs.has(BAR)).toBe(true);
    // Alchemy is not this crafter's; mining shows as a gathering profession with its level.
    expect(s.professions.map((q) => q.id).sort()).toEqual([SMITH, 3]);
    expect(s.professions.find((q) => q.id === 3)).toMatchObject({ kind: 'gathering', level: 1 });
  });

  it('crafts through the client’s button and answers with the result', async () => {
    ts = await start();
    const p = await smith();
    await give(p, ORE, 2);
    await rich(p, 50);
    await ticksUntil(
      ts,
      () => p.craft.current.recipes.find((r) => r.id === R.bar)?.affordable === false,
      'counts',
    );
    expect(p.craft.craft(R.bar)).toBe(true);
    // A second click before the answer is held back.
    expect(p.craft.craft(R.bar)).toBe(false);
    await ticksUntil(ts, () => p.craft.current.done !== null, 'done');
    expect(p.craft.current.done).toMatchObject({
      kind: 'crafted',
      subject: R.bar,
      results: [{ item: BAR, quantity: 1 }],
    });
    expect(p.craft.current.recipes.find((r) => r.id === R.bar)!.ingredients[0]!.have).toBe(0);
    expect(p.craft.current.gold).toBe(40);
    expect(p.craft.current.busy).toBe(false);
  });

  it('answers a refusal with its string key', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 50);
    p.craft.craft(R.bar);
    await ticksUntil(ts, () => p.craft.current.refused !== null, 'refused');
    expect(p.craft.current.refused!.messageKey).toBe('crafting.error.missing');
  });

  it('opens when the player chooses the crafter’s button, with only its profession', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    await ticksUntil(
      ts,
      () => reach.npcs.npcsIn(reach.world.field(1).id).length === 1,
      'the crafter',
    );
    const npc = reach.npcs.npcsIn(reach.world.field(1).id)[0]!;
    p.client.send(talkMessage, { entity: npc });
    p.client.flush();
    await ticksUntil(ts, () => reach.npcs.talkingTo(p.characterId) !== undefined, 'talking');
    p.client.send(roleMessage, { entity: npc, role: 'crafting' });
    p.client.flush();
    await ticksUntil(ts, () => p.craft.current.open, 'the window');
    expect(p.craft.current.profession).toBe(SMITH);
    expect(p.craft.current.recipes.every((r) => r.profession === SMITH)).toBe(true);
  });

  it('closes when the player walks away from the crafter, and stops the craft', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    await ticksUntil(
      ts,
      () => reach.npcs.npcsIn(reach.world.field(1).id).length === 1,
      'the crafter',
    );
    const npc = reach.npcs.npcsIn(reach.world.field(1).id)[0]!;
    await reach.crafting.open(p.characterId, SMITH, npc);
    await ticksUntil(ts, () => p.craft.current.open, 'the window');
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await give(p, BAR, 3);
    const pending = craft(p, 'a', R.sword);
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    reach.world.moveTo(p.entity, reach.world.field(1).id, { x: 900, y: 700 });
    expect(await refusal(pending)).toBe('too_far');
    await ticksUntil(ts, () => !p.craft.current.open, 'closed');
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
  });
});
