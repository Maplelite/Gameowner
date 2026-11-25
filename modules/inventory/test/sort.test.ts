import { afterEach, describe, expect, it } from 'vitest';
import {
  ARROW,
  BOW,
  GREATSWORD,
  KEEPSAKE,
  LETTER,
  MODULES,
  newCharacter,
  POTION,
  probe,
  refusal,
  rows,
  ROCK,
  SHIELD,
  start,
  SWORD,
  type Reach,
} from './support.js';
import type { TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let r: Reach;

afterEach(async () => {
  await ts.server.stop();
});

const boot = async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
};

/** The bag tab as [slot, item, quantity] in slot order. */
const tabOf = async (id: number, tab: string) =>
  (await rows(ts, id))
    .filter((x) => x.place === 'bag' && x.tab === tab)
    .map((x) => [x.slot, x.item_id, x.quantity]);

describe('sorting a bag tab', () => {
  it('merges stacks, packs from slot 0 and orders by item, bigger stack first', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    // Two part stacks of one potion far apart, arrows between them, with gaps.
    await r.inv.add(id, [{ item: POTION, quantity: 30 }], { reason: 'test' });
    await r.inv.split(id, 'consumable', 0, 10, 17);
    await r.inv.add(id, [{ item: ARROW, quantity: 5 }], { reason: 'test' });
    const first = (await tabOf(id, 'consumable')).find((x) => x[1] === ARROW)!;
    await r.inv.move(id, 'consumable', first[0]!, 9);
    expect(await tabOf(id, 'consumable')).toEqual([
      [0, POTION, 20],
      [9, ARROW, 5],
      [17, POTION, 10],
    ]);
    await r.inv.sort(id, 'consumable');
    // Potions (item 4) come before arrows (item 5), merged, with no gaps.
    expect(await tabOf(id, 'consumable')).toEqual([
      [0, POTION, 30],
      [1, ARROW, 5],
    ]);
  });

  it('keeps a full stack at max_stack and puts the bigger stack first', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'bo@example.com', 'Bobby');
    await r.inv.add(id, [{ item: POTION, quantity: 100 }], { reason: 'test' });
    await r.inv.add(id, [{ item: POTION, quantity: 40 }], { reason: 'test' });
    await r.inv.split(id, 'consumable', 1, 30, 12);
    expect(await tabOf(id, 'consumable')).toEqual([
      [0, POTION, 100],
      [1, POTION, 10],
      [12, POTION, 30],
    ]);
    await r.inv.sort(id, 'consumable');
    expect(await tabOf(id, 'consumable')).toEqual([
      [0, POTION, 100],
      [1, POTION, 40],
    ]);
    // Nothing to do: sorting again changes nothing.
    await r.inv.sort(id, 'consumable');
    expect(await tabOf(id, 'consumable')).toEqual([
      [0, POTION, 100],
      [1, POTION, 40],
    ]);
  });

  it('orders by kind first, then gear by its equipment slot, then item id', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'dee@example.com', 'Deedee');
    // Misc tab: ids 9, 12, 13 are a quest letter, a material and a misc item.
    for (const item of [KEEPSAKE, LETTER, ROCK]) {
      await r.inv.add(id, [{ item }], { reason: 'test' });
    }
    await r.inv.sort(id, 'misc');
    expect(await tabOf(id, 'misc')).toEqual([
      [0, ROCK, 1],
      [1, LETTER, 1],
      [2, KEEPSAKE, 1],
    ]);
    // Equipment tab: the weapon slot takes the sword, two-hander and bow before the shield.
    for (const item of [SHIELD, BOW, GREATSWORD, SWORD]) {
      await r.inv.add(id, [{ item }], { reason: 'test' });
    }
    await r.inv.sort(id, 'equipment');
    expect((await tabOf(id, 'equipment')).map((x) => x[1])).toEqual([
      SWORD,
      GREATSWORD,
      BOW,
      SHIELD,
    ]);
  });

  it('keeps stacks of different grades apart and puts the better grade first', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'eli@example.com', 'Elinor');
    await r.inv.add(id, [{ item: POTION, quantity: 5, grade: 'normal' }], { reason: 'test' });
    await r.inv.add(id, [{ item: POTION, quantity: 9, grade: 'rare' }], { reason: 'test' });
    await r.inv.add(id, [{ item: POTION, quantity: 2, grade: 'normal' }], { reason: 'test' });
    await r.inv.sort(id, 'consumable');
    const held = (await rows(ts, id)).filter((x) => x.tab === 'consumable');
    const grades = await ts.server.db.query<{ instance_id: string; grade: string }>(
      'SELECT instance_id, grade FROM inventory_items WHERE character_id = $1 ORDER BY slot',
      [id],
    );
    expect(grades.map((g) => g.grade)).toEqual(['rare', 'normal']);
    expect(held.map((x) => [x.slot, x.quantity])).toEqual([
      [0, 9],
      [1, 7],
    ]);
  });

  it('refuses an unknown tab', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'cy@example.com', 'Cyrus');
    expect(await refusal(r.inv.sort(id, 'nope'))).toBe('unknown_tab');
  });
});
