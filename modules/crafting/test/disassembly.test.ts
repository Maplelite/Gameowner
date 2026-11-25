import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { TestServer } from '../../../tests/support/server.js';
import {
  BAR,
  content,
  GEM,
  JUNK,
  join,
  ORE,
  reach,
  refusal,
  RING,
  SMITH,
  start,
  SWORD,
  ticksUntil,
  type Player,
} from './support.js';
import { disassemblyTables } from '../src/index.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const gold = (p: Player) => reach.chars.gold.balance(p.characterId);
const rich = (p: Player, amount = 100) => reach.chars.gold.change(p.characterId, amount, 'test');
const give = (p: Player, item: number, quantity = 1) =>
  reach.inv.add(p.characterId, [{ item, quantity }], { reason: 'test' });
const have = (p: Player, item: number) => reach.inv.count(p.characterId, item);

/** A player at the crafter's window (opened from an event). */
async function smith(email = 'ana@example.com'): Promise<Player> {
  const p = await join(ts, email, clients);
  await reach.crafting.open(p.characterId, SMITH);
  await ticksUntil(ts, () => p.craft.current.open, 'the window');
  return p;
}

/** Where an item lies in the bag. */
async function slotOf(p: Player, item: number) {
  const found = (await reach.inv.contents(p.characterId)).find((i) => i.itemId === item);
  return { tab: found!.tab, slot: found!.slot };
}

const takeApart = async (p: Player, request: string, item: number) => {
  const at = await slotOf(p, item);
  return reach.crafting.disassemble(p.characterId, request, at.tab, at.slot);
};

/** Rolls that come from a list, then 0. */
const rolls = (...values: number[]) => {
  const list = [...values];
  return () => list.shift() ?? 0;
};

describe('disassembly (B6.10)', () => {
  it('gives back what the table says: the item’s own table beats the general one', async () => {
    ts = await start();
    const p = await smith();
    await give(p, SWORD);
    const done = await takeApart(p, 'a', SWORD);
    expect(done).toMatchObject({ kind: 'disassembled', results: [{ item: ORE, quantity: 5 }] });
    expect(await have(p, SWORD)).toBe(0);
    expect(await have(p, ORE)).toBe(5);
    const lines = await reach.inv.ledger.of(`character:${p.characterId}`, 50);
    expect(
      lines
        .filter((l) => l.reason === 'disassemble')
        .map((l) => l.item)
        .sort(),
    ).toEqual([ORE, SWORD]);
  });

  it('rolls every result on its own: a chance, then an amount, and takes the fee', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 20);
    await give(p, RING);
    // Bar: always, 1 to 2 (this roll says 2). Gem: 50%, and this roll says yes.
    reach.crafting.rollWith(rolls(0, 0.99, 0.1));
    const first = await takeApart(p, 'a', RING);
    expect(first.results).toEqual([
      { item: BAR, quantity: 2 },
      { item: GEM, quantity: 1 },
    ]);
    expect(await gold(p)).toBe(15);
    expect(await have(p, RING)).toBe(0);
    await give(p, RING);
    reach.crafting.rollWith(rolls(0, 0, 0.9));
    const second = await takeApart(p, 'b', RING);
    expect(second.results).toEqual([{ item: BAR, quantity: 1 }]);
    expect(await have(p, BAR)).toBe(3);
    expect(await have(p, GEM)).toBe(1);
    expect(await gold(p)).toBe(10);
  });

  it('refuses without the fee and keeps the gear', async () => {
    ts = await start();
    const p = await smith();
    await give(p, RING);
    expect(await refusal(takeApart(p, 'a', RING))).toBe('not_enough_gold');
    expect(await have(p, RING)).toBe(1);
    expect(await have(p, BAR)).toBe(0);
  });

  it('with no room for the pieces, keeps the gear, the gold and the request', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 20);
    await give(p, RING);
    // The pieces go to the etc tab: four junk fill it.
    for (let i = 0; i < 4; i++) await give(p, JUNK);
    // Only the bar comes (the gem's roll misses): one piece, one slot.
    reach.crafting.rollWith(rolls(0, 0, 0.9));
    expect(await refusal(takeApart(p, 'a', RING))).toMatch(/full|no_room|tab/);
    expect(await have(p, RING)).toBe(1);
    expect(await gold(p)).toBe(20);
    expect(await ts.server.db.query('SELECT * FROM crafting_requests')).toEqual([]);
    await reach.inv.remove(p.characterId, JUNK, 1, { reason: 'test' });
    reach.crafting.rollWith(rolls(0, 0, 0.9));
    expect((await takeApart(p, 'a', RING)).kind).toBe('disassembled');
    expect(await have(p, RING)).toBe(0);
  });

  it('refuses things that are not gear, empty slots, gear with no table and a closed window', async () => {
    const rows = content().filter(([d, r]) => !(d === disassemblyTables && r.id === 1));
    ts = await start(rows);
    const p = await smith();
    await give(p, ORE, 3);
    await give(p, RING);
    expect(await refusal(takeApart(p, 'a', ORE))).toBe('not_gear');
    expect(await refusal(takeApart(p, 'b', RING))).toBe('no_table');
    expect(await refusal(reach.crafting.disassemble(p.characterId, 'c', 'equipment', 20))).toBe(
      'empty_slot',
    );
    reach.crafting.close(p.characterId);
    expect(await refusal(takeApart(p, 'd', RING))).toBe('not_open');
    expect(await have(p, RING)).toBe(1);
    expect(await have(p, ORE)).toBe(3);
  });

  it('applies a request id once', async () => {
    ts = await start();
    const p = await smith();
    await rich(p, 20);
    await give(p, RING, 1);
    const at = await slotOf(p, RING);
    const first = await reach.crafting.disassemble(p.characterId, 'same', at.tab, at.slot);
    expect(first.repeated).toBe(false);
    await give(p, RING, 1);
    const again = await reach.crafting.disassemble(p.characterId, 'same', at.tab, at.slot);
    expect(again.repeated).toBe(true);
    expect(await have(p, RING)).toBe(1);
  });

  it('works through the client’s button', async () => {
    ts = await start();
    const p = await smith();
    await give(p, SWORD);
    const at = await slotOf(p, SWORD);
    expect(p.craft.current.disassemble).toBe(true);
    expect(p.craft.disassemble(at.tab, at.slot)).toBe(true);
    await ticksUntil(ts, () => p.craft.current.done !== null, 'done');
    expect(p.craft.current.done).toMatchObject({
      kind: 'disassembled',
      results: [{ item: ORE, quantity: 5 }],
    });
  });
});
