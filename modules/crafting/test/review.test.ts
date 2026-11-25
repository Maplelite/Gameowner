import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { itemDefs, SAMPLE_GRADES } from '@mmorpg/module-items';
import { pointsFor } from '../src/content.js';
import {
  craftingProfessions,
  craftingRecipes,
  gatheringNodes,
  progressMessage,
} from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  BAR,
  content,
  GEM,
  join,
  JUNK,
  MINING,
  NODE,
  obtained,
  ORE,
  R,
  reach,
  refusal,
  RING,
  secondMap,
  SMITH,
  SPOT,
  start,
  SWORD,
  ticksUntil,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  obtained.length = 0;
  await ts?.server.stop();
});

const give = (p: Player, item: number, quantity = 1) =>
  reach.inv.add(p.characterId, [{ item, quantity }], { reason: 'test' });
const have = (p: Player, item: number) => reach.inv.count(p.characterId, item);
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);
const gather = (p: Player, request: string, placement: number) =>
  reach.crafting.gather(p.characterId, request, placement);

async function miner(email = 'ana@example.com'): Promise<Player> {
  const p = await join(ts, email, clients);
  await ticksUntil(ts, () => p.craft.current.nodes.length > 0, 'the nodes');
  return p;
}

async function smith(email = 'ana@example.com'): Promise<Player> {
  const p = await join(ts, email, clients);
  await reach.crafting.open(p.characterId, SMITH);
  await ticksUntil(ts, () => p.craft.current.open, 'the window');
  return p;
}

describe('review fixes (B6.10)', () => {
  it('a dead player cannot gather, craft or take apart, and the node stays full', async () => {
    ts = await start();
    const p = await smith();
    await give(p, ORE, 2);
    await give(p, RING);
    reach.combat.damage(p.entity, 9999, { source: null });
    await ticksUntil(ts, () => reach.combat.isDead(p.entity), 'dead');
    expect(await refusal(gather(p, 'a', SPOT.near))).toBe('dead');
    expect(await refusal(reach.crafting.craft(p.characterId, 'b', R.bar))).toBe('dead');
    expect(await refusal(reach.crafting.disassemble(p.characterId, 'c', 'equipment', 0))).toBe(
      'dead',
    );
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
    expect(await row('SELECT * FROM crafting_requests')).toEqual([]);
  });

  it('a player killed mid-gather gets nothing and the node stays full', async () => {
    ts = await start();
    await ts.server.settings.set('crafting', { interruptOnDamage: false });
    const p = await miner();
    const pending = refusal(gather(p, 'a', SPOT.near));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    reach.combat.damage(p.entity, 9999, { source: null });
    expect(await pending).toBe('dead');
    expect(await have(p, ORE)).toBe(0);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
  });

  it('damage breaks a gather; with the setting off it does not', async () => {
    ts = await start();
    const p = await miner();
    const pending = refusal(gather(p, 'a', SPOT.near));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    reach.combat.damage(p.entity, 3, { source: null });
    expect(await pending).toBe('interrupted');
    expect(await have(p, ORE)).toBe(0);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);

    await ts.server.settings.set('crafting', { interruptOnDamage: false });
    const again = gather(p, 'b', SPOT.near);
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started again');
    reach.combat.damage(p.entity, 3, { source: null });
    expect((await again).kind).toBe('gathered');
    expect(await have(p, ORE)).toBe(3);
  });

  it('a warp mid-gather and mid-craft gets nothing', async () => {
    ts = await start([...content(), ...secondMap()]);
    const p = await miner();
    const pending = refusal(gather(p, 'a', SPOT.near));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    expect(await pending).toBe('cancelled');
    // The client is told the bar ended, so it can gather again.
    await ticksUntil(ts, () => p.craft.current.work === null, 'the bar ends');
    expect(await have(p, ORE)).toBe(0);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
    expect(await row('SELECT * FROM crafting_requests')).toEqual([]);

    // Back on the first map: a craft with a timer, then a warp before its end.
    reach.world.moveTo(p.entity, reach.world.field(1).id, { x: 240, y: 200 });
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await reach.crafting.open(p.characterId, SMITH);
    await ticksUntil(ts, () => p.craft.current.open, 'the window');
    await give(p, BAR, 3);
    const crafting = refusal(reach.crafting.craft(p.characterId, 'b', R.sword));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'crafting');
    reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    expect(await crafting).toBe('cancelled');
    // The bar ends and the window closes on the client too, as on the server.
    await ticksUntil(
      ts,
      () => p.craft.current.work === null && !p.craft.current.open,
      'the bar and the window go',
    );
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
  });

  it('closing the window mid-craft ends the bar, so the player can gather again', async () => {
    ts = await start();
    const p = await miner();
    await reach.crafting.setLevel(p.characterId, SMITH, 2);
    await reach.crafting.open(p.characterId, SMITH);
    await ticksUntil(ts, () => p.craft.current.open, 'the window');
    await give(p, BAR, 3);
    const crafting = refusal(reach.crafting.craft(p.characterId, 'c', R.sword));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'crafting');
    p.craft.close();
    await ticksUntil(ts, () => !reach.crafting.isWorking(p.characterId), 'the craft stops');
    expect(await crafting).toBe('cancelled');
    await ticksUntil(ts, () => p.craft.current.work === null, 'the bar ends');
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, SWORD)).toBe(0);
    expect(p.craft.gather(SPOT.near)).toBe(true);
    await ticksUntil(ts, () => p.craft.current.done !== null, 'gathered');
    expect(p.craft.current.done?.kind).toBe('gathered');
  });

  it('a full bag is refused before the wait, so it never holds the node', async () => {
    ts = await start();
    const p = await miner();
    const bars: boolean[] = [];
    p.client.on(progressMessage, (m) => bars.push(m.active));
    for (let i = 0; i < 4; i++) await give(p, JUNK);
    expect(await refusal(gather(p, 'a', SPOT.near))).toMatch(/full|no_room|tab/);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
    expect(bars).not.toContain(true);
    expect(reach.crafting.isWorking(p.characterId)).toBe(false);
    // Nothing is left behind by the dry run.
    expect(await row('SELECT * FROM inventory_ledger WHERE reason = $1', ['gather'])).toEqual([]);
    expect(await have(p, ORE)).toBe(0);
  });

  it('tells item.obtained for a gather, a craft and a take-apart', async () => {
    ts = await start();
    const p = await smith();
    await ticksUntil(ts, () => p.craft.current.nodes.length > 0, 'the nodes');
    await gather(p, 'a', SPOT.near);
    expect(obtained).toContainEqual({
      characterId: p.characterId,
      itemId: ORE,
      quantity: 3,
      reason: 'gather',
    });
    await reach.chars.gold.change(p.characterId, 100, 'test');
    await reach.crafting.craft(p.characterId, 'b', R.bar);
    expect(obtained).toContainEqual({
      characterId: p.characterId,
      itemId: BAR,
      quantity: 1,
      reason: 'craft',
    });
    await give(p, RING);
    const at = (await reach.inv.contents(p.characterId)).find((i) => i.itemId === RING)!;
    await reach.crafting.disassemble(p.characterId, 'c', at.tab, at.slot);
    expect(obtained.filter((o) => o.reason === 'disassemble').length).toBeGreaterThan(0);
    // A refused or repeated request tells nothing.
    const before = obtained.length;
    expect((await gather(p, 'a', SPOT.near)).repeated).toBe(true);
    expect(obtained).toHaveLength(before);
  });

  it('an upgrade recipe eats the plainest copy of the old gear', async () => {
    const SWORD2 = 9;
    const rows = [
      ...content(),
      [
        itemDefs,
        { id: SWORD2, kind: 'equipment', equip_type: 'weapon', weapon_type: 'sword', value: 900 },
      ],
      [
        craftingRecipes,
        {
          id: 7,
          profession: SMITH,
          product: SWORD2,
          ingredients: [
            { item: SWORD, quantity: 1 },
            { item: BAR, quantity: 1 },
          ],
          gold: 50,
        },
      ],
    ] as ReturnType<typeof content>;
    ts = await start(rows);
    const p = await smith();
    await reach.chars.gold.change(p.characterId, 100, 'test');
    await give(p, BAR, 1);
    // The enhanced sword lies in the lower slot, the plain one after it.
    // Both copies have the same grade: the game rolls one at random, which made this test pass
    // or fail by chance (a plain copy of a higher grade is the dearer one).
    const grade = SAMPLE_GRADES[0]!.key;
    await reach.inv.add(p.characterId, [{ item: SWORD, grade, upgrades: 4 }], { reason: 'test' });
    await reach.inv.add(p.characterId, [{ item: SWORD, grade }], { reason: 'test' });
    const done = await reach.crafting.craft(p.characterId, 'up', 7);
    expect(done.kind).toBe('crafted');
    expect(await have(p, SWORD2)).toBe(1);
    const left = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === SWORD);
    expect(left).toHaveLength(1);
    expect(left[0]!.upgrades).toBe(4);
    expect(await reach.chars.gold.balance(p.characterId)).toBe(50);
  });

  it('a profession can carry its own points curve', async () => {
    const prof = { id: MINING, name: 'crafting.test.mining', kind: 'gathering', max_level: 5 };
    // Rows of the same id later in the list replace the test game's own.
    const rows = [
      ...content(),
      [craftingProfessions, { ...prof, xp_per_level: 2, xp_table: [3, 5] }],
      [
        gatheringNodes,
        {
          id: NODE.copper,
          name: 'crafting.test.copper',
          profession: MINING,
          item: ORE,
          gather_ms: 0,
          respawn_seconds: 1,
          xp: 4,
        },
      ],
    ] as ReturnType<typeof content>;
    ts = await start(rows);
    const p = await miner();
    expect((await gather(p, 'a', SPOT.near)).levelUp).toBe(2);
    // 1 point left; the next level costs 5 (the table), then 6 (linear: 3 x 2).
    await row(`UPDATE crafting_node_state SET respawn_at = now() - interval '1 second'`);
    expect((await gather(p, 'b', SPOT.near)).levelUp).toBe(3);
    const [progress] = await row<{ level: number; xp: number }>('SELECT * FROM crafting_progress');
    expect(progress).toMatchObject({ level: 3, xp: 0 });
    const profession = { xp_per_level: 2, xp_table: [3, 5] };
    expect([1, 2, 3, 4].map((l) => pointsFor(profession, l))).toEqual([3, 5, 6, 8]);
  });

  it('shows the fee and results of each piece of gear, and which pieces ask twice', async () => {
    ts = await start();
    const p = await smith();
    // The grade is pinned: a random one decides the fee and whether a piece asks twice.
    const grade = SAMPLE_GRADES[0]!.key;
    await reach.inv.add(p.characterId, [{ item: RING, grade }], { reason: 'test' });
    await reach.inv.add(p.characterId, [{ item: SWORD, grade, upgrades: 2 }], { reason: 'test' });
    await reach.crafting.send(p.characterId);
    await ticksUntil(ts, () => p.craft.current.gear.length === 2, 'the gear');
    const ring = p.craft.current.gear.find((g) => g.item === RING)!;
    expect(ring).toMatchObject({ hasTable: true, gold: 5, risky: false });
    expect(ring.results).toEqual([
      { item: BAR, min: 1, max: 2, chance: 100 },
      { item: GEM, min: 1, max: 1, chance: 50 },
    ]);
    const sword = p.craft.current.gear.find((g) => g.item === SWORD)!;
    expect(sword).toMatchObject({ gold: 0, risky: true, upgrades: 2 });
    expect(sword.results).toEqual([{ item: ORE, min: 5, max: 5, chance: 100 }]);
    // The results’ names come with the window.
    expect(p.craft.current.defs.has(GEM)).toBe(true);
  });

  it('tells a gatherer’s profession levels with no window open', async () => {
    ts = await start();
    const p = await miner();
    await ticksUntil(ts, () => p.craft.current.levels.length === 3, 'the levels');
    expect(p.craft.current.open).toBe(false);
    expect(p.craft.current.levels.find((l) => l.id === MINING)).toMatchObject({
      level: 1,
      kind: 'gathering',
    });
    await gather(p, 'a', SPOT.near);
    await gather(p, 'b', SPOT.second);
    await ticksUntil(
      ts,
      () => p.craft.current.levels.find((l) => l.id === MINING)?.level === 2,
      'the new level',
    );
  });

  it('the request sweep has an index on its time', async () => {
    ts = await start();
    const rows = await row<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'crafting_requests'`,
    );
    expect(rows.map((r) => r.indexname)).toContain('crafting_requests_at');
  });
});
