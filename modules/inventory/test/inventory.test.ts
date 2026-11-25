import { afterEach, describe, expect, it, vi } from 'vitest';
import { standardEvents } from '@mmorpg/sdk';
import { startingKits } from '@mmorpg/module-characters';
import { ItemsService } from '@mmorpg/module-items';
import {
  ARROW,
  content,
  COSTUME_HAT,
  holdBag,
  KEEPSAKE,
  LETTER,
  lockWaiters,
  releaseBags,
  MODULES,
  newCharacter,
  POTION,
  probe,
  refusal,
  ROCK,
  rows,
  SHIELD,
  start,
  stored,
  SWORD,
  type Reach,
} from './support.js';
import type { TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let other: TestServer | undefined;
let r: Reach;

afterEach(async () => {
  releaseBags();
  await other?.server.stop();
  other = undefined;
  await ts.server.stop();
});

const boot = async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
};

/** The ledger lines of a transaction-free view: reason, from, to, quantity, instance. */
const ledger = async () =>
  (
    await ts.server.db.query<{
      reason: string;
      from_owner: string;
      to_owner: string;
      quantity: number;
      instance_id: string | null;
      item_id: number;
    }>('SELECT * FROM inventory_ledger ORDER BY id')
  ).map((l) => ({
    reason: l.reason,
    from: l.from_owner,
    to: l.to_owner,
    quantity: l.quantity,
    item: l.item_id,
    instance: l.instance_id === null ? null : Number(l.instance_id),
  }));

describe('inventory (B6.2)', () => {
  it('leaves exactly one valid result when two requests move the same stack at once', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: POTION, quantity: 30 }], { reason: 'test' });
    // Two moves of the stack in slot 0, to two different slots, at once in one process.
    const results = await Promise.allSettled([
      r.inv.move(id, 'consumable', 0, 5),
      r.inv.move(id, 'consumable', 0, 7),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const failed = results.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: 'empty' });
    const after = await rows(ts, id);
    expect(after).toHaveLength(1);
    expect([5, 7]).toContain(after[0]!.slot);
    expect(after[0]!.quantity).toBe(30);

    // Two splits of the same stack that cannot both happen: one of them is refused.
    const splits = await Promise.allSettled([
      r.inv.split(id, 'consumable', after[0]!.slot, 20, 1),
      r.inv.split(id, 'consumable', after[0]!.slot, 20, 2),
    ]);
    expect(splits.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const split = await rows(ts, id);
    expect(split.map((x) => x.quantity).sort((a, b) => a - b)).toEqual([10, 20]);
  });

  it('locks in the database: two servers racing for the same stack leave one valid result', async () => {
    await boot();
    let b: Reach | undefined;
    other = await start([...MODULES, probe((x) => (b = x))], [], false);
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: POTION, quantity: 30 }], { reason: 'test' });
    const servers = { r, b: b! };
    /**
     * Each server has its own queue in memory: only the database keeps them apart. The bag
     * row is held while the first asks, then the second, so both wait in the database;
     * let go, the first that asked goes first and the second is refused for what it found.
     */
    const race = async (
      first: [keyof typeof servers, (x: Reach, slot: number) => Promise<unknown>],
      second: [keyof typeof servers, (x: Reach, slot: number) => Promise<unknown>],
    ) => {
      const [from] = await rows(ts, id);
      const gate = await holdBag(ts, id);
      const one = first[1](servers[first[0]], from!.slot);
      void one.catch(() => {});
      await lockWaiters(ts, 1);
      const two = second[1](servers[second[0]], from!.slot);
      void two.catch(() => {});
      await lockWaiters(ts, 2);
      await gate.release();
      const [a, z] = await Promise.allSettled([one, two]);
      expect(a.status).toBe('fulfilled');
      expect(z.status).toBe('rejected');
      const now = await rows(ts, id);
      expect(now.reduce((n, x) => n + x.quantity, 0)).toBe(30);
      return { code: (z as PromiseRejectedResult).reason?.code as string, now };
    };
    const move = (to: number) => (x: Reach, slot: number) =>
      x.inv.move(id, 'consumable', slot, (slot + to) % 20);
    const split = (x: Reach, slot: number) => x.inv.split(id, 'consumable', slot, 20, undefined);
    // Two moves: the second finds the slot empty. Each server wins when it asks first.
    expect((await race(['r', move(1)], ['b', move(2)])).code).toBe('empty');
    expect((await race(['b', move(3)], ['r', move(4)])).code).toBe('empty');
    // Two splits of 20 from 30: the second finds only 10.
    for (const [x, y] of [
      ['r', 'b'],
      ['b', 'r'],
    ] as const) {
      const { code, now } = await race([x, split], [y, split]);
      expect(code).toBe('bad_quantity');
      expect(now.map((n) => n.quantity).sort((p, q) => p - q)).toEqual([10, 20]);
      await r.inv.move(id, 'consumable', now[1]!.slot, now[0]!.slot);
    }
    // A move, then a split of the stack it moved away.
    expect((await race(['b', move(5)], ['r', split])).code).toBe('empty');
    expect(await rows(ts, id)).toHaveLength(1);
  });

  it('moves between two bags in opposite directions on two servers without a deadlock', async () => {
    await boot();
    let b: Reach | undefined;
    other = await start([...MODULES, probe((x) => (b = x))], [], false);
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const bo = await newCharacter(ts, 'bo@example.com', 'Bodo');
    await r.chars.stats.load(ana.id);
    await r.inv.add(
      ana.id,
      [
        { item: POTION, quantity: 50 },
        { item: ARROW, quantity: 50 },
      ],
      {
        reason: 'test',
      },
    );
    await r.inv.add(bo.id, [{ item: POTION, quantity: 50 }], { reason: 'test' });
    const c = { source: null, target: null, data: { characterId: ana.id } };
    for (let round = 0; round < 5; round++) {
      // Shots wait in memory on r while the other server moves items both ways.
      r.ctx.effects.commitCosts([{ type: 'ammo', params: { ammo: 'arrow', amount: 1 } }], c);
      await Promise.all([
        r.inv.transfer(ana.id, bo.id, POTION, 3, { reason: 'trade' }),
        b!.inv.transfer(bo.id, ana.id, POTION, 2, { reason: 'trade' }),
        b!.inv.transfer(ana.id, bo.id, POTION, 1, { reason: 'trade' }),
        r.inv.saveAmmo(ana.id),
      ]);
    }
    expect(ts.logs.filter((l) => l.msg === 'saving ammo failed')).toEqual([]);
    expect((await stored(ts, ana.id, POTION)) + (await stored(ts, bo.id, POTION))).toBe(100);
    expect(await stored(ts, ana.id, POTION)).toBe(40);
    expect(await stored(ts, ana.id, ARROW)).toBe(45);
  });

  it('applies a repeated request id once', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const once = { reason: 'shop', request: 'buy:1' };
    const first = await r.inv.add(id, [{ item: POTION, quantity: 5 }], once);
    const again = await r.inv.add(id, [{ item: POTION, quantity: 5 }], once);
    expect(first.repeated).toBe(false);
    expect(again.repeated).toBe(true);
    expect(await r.inv.count(id, POTION)).toBe(5);
    // At the same time: one applies.
    const both = await Promise.all([
      r.inv.add(id, [{ item: POTION, quantity: 1 }], { reason: 'shop', request: 'buy:2' }),
      r.inv.add(id, [{ item: POTION, quantity: 1 }], { reason: 'shop', request: 'buy:2' }),
    ]);
    expect(both.map((d) => d.repeated).sort()).toEqual([false, true]);
    expect(await r.inv.count(id, POTION)).toBe(6);
    // A refused request did not apply, so its id may try again.
    expect(await refusal(r.inv.remove(id, POTION, 99, { reason: 'x', request: 'take' }))).toBe(
      'not_enough',
    );
    expect((await r.inv.remove(id, POTION, 2, { reason: 'x', request: 'take' })).repeated).toBe(
      false,
    );
    expect(await r.inv.count(id, POTION)).toBe(4);
  });

  it('refuses a full bag with nothing lost', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    // The equipment tab has 4 slots: 3 swords fit, 5 more do not, and none of them goes in.
    await r.inv.add(id, [{ item: SWORD, quantity: 3 }], { reason: 'test' });
    const before = await ledger();
    expect(
      await refusal(
        r.inv.add(id, [{ item: SWORD, quantity: 2 }, { item: POTION }], { reason: 'pickup' }),
      ),
    ).toBe('bag_full');
    expect(await r.inv.count(id, SWORD)).toBe(3);
    expect(await r.inv.count(id, POTION)).toBe(0);
    expect(await ledger()).toEqual(before);
    // A transfer into a full bag: the giver keeps it.
    const bo = await newCharacter(ts, 'bo@example.com', 'Bodo');
    await r.inv.add(bo.id, [{ item: SWORD, quantity: 2 }], { reason: 'test' });
    await r.inv.add(id, [{ item: SWORD }], { reason: 'test' });
    expect(await refusal(r.inv.transfer(bo.id, id, SWORD, 1, { reason: 'trade' }))).toBe(
      'bag_full',
    );
    expect(await r.inv.count(bo.id, SWORD)).toBe(2);
    expect(await r.inv.count(id, SWORD)).toBe(4);
    // Expansion: the tab grows by its step up to its maximum.
    expect((await r.inv.expand(id, 'equipment', undefined)).value).toBe(6);
    expect(await refusal(r.inv.expand(id, 'equipment', undefined))).toBe('tab_maxed');
    await r.inv.transfer(bo.id, id, SWORD, 1, { reason: 'trade' });
    expect(await r.inv.count(id, SWORD)).toBe(5);
  });

  it('stacks up to the stack size, merges, splits, swaps and sorts', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: POTION, quantity: 250 }], { reason: 'test' });
    expect((await rows(ts, id)).map((x) => [x.slot, x.quantity])).toEqual([
      [0, 100],
      [1, 100],
      [2, 50],
    ]);
    // Onto a full stack of the same item: they swap.
    await r.inv.move(id, 'consumable', 2, 1);
    expect((await rows(ts, id)).map((x) => [x.slot, x.quantity])).toEqual([
      [0, 100],
      [1, 50],
      [2, 100],
    ]);
    await r.inv.split(id, 'consumable', 0, 30, undefined);
    expect((await rows(ts, id)).map((x) => [x.slot, x.quantity])).toEqual([
      [0, 70],
      [1, 50],
      [2, 100],
      [3, 30],
    ]);
    // Onto a stack with room: they merge up to 100, the rest stays.
    await r.inv.move(id, 'consumable', 3, 1);
    await r.inv.move(id, 'consumable', 1, 0);
    expect((await rows(ts, id)).map((x) => [x.slot, x.quantity])).toEqual([
      [0, 100],
      [1, 50],
      [2, 100],
    ]);
    // Onto another item: they swap.
    await r.inv.add(id, [{ item: ARROW, quantity: 10 }], { reason: 'test' });
    await r.inv.move(id, 'consumable', 3, 0);
    const swapped = await rows(ts, id);
    expect(swapped.map((x) => [x.slot, x.item_id])).toEqual([
      [0, ARROW],
      [1, POTION],
      [2, POTION],
      [3, POTION],
    ]);
    expect(swapped.map((x) => x.quantity)).toEqual([10, 50, 100, 100]);
    // Refusals: another tab's slot, a slot outside the tab, an empty slot, a bad split.
    expect(await refusal(r.inv.move(id, 'consumable', 0, 99))).toBe('unknown_slot');
    expect(await refusal(r.inv.move(id, 'nope', 0, 1))).toBe('unknown_tab');
    expect(await refusal(r.inv.move(id, 'consumable', 9, 1))).toBe('empty');
    expect(await refusal(r.inv.split(id, 'consumable', 1, 100, undefined))).toBe('bad_quantity');
    // Sort: stacks merge, then items go in order of id.
    await r.inv.sort(id, 'consumable');
    expect((await rows(ts, id)).map((x) => [x.slot, x.item_id, x.quantity])).toEqual([
      [0, POTION, 100],
      [1, POTION, 100],
      [2, POTION, 50],
      [3, ARROW, 10],
    ]);
    expect(await r.inv.count(id, POTION)).toBe(250);
  });

  it('follows a unique item through the ledger from start to end', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const bo = await newCharacter(ts, 'bo@example.com', 'Bodo');
    const made = await r.inv.add(ana.id, [{ item: SWORD }], { reason: 'craft', other: 'crafting' });
    const sword = made.value![0]!;
    // It rolled its attack once, and keeps it (design 12: 17 with variance 5 is 12 to 22).
    expect(sword.stats).toHaveLength(1);
    expect(sword.stats[0]!.value).toBeGreaterThanOrEqual(12);
    expect(sword.stats[0]!.value).toBeLessThanOrEqual(22);
    await r.inv.transfer(ana.id, bo.id, SWORD, 1, { reason: 'trade' });
    const [held] = await r.inv.contents(bo.id);
    await r.chars.gold.change(bo.id, 100, 'test');
    expect(held!.id).toBe(sword.id);
    expect(held!.stats).toEqual(sword.stats);
    await r.inv.storage.deposit(bo.id, 'equipment', held!.slot, 1);
    // The fee is paid on the way in only.
    expect(await r.chars.gold.balance(bo.id)).toBe(90);
    await r.inv.storage.withdraw(bo.id, 0, 1);
    expect(await r.chars.gold.balance(bo.id)).toBe(90);
    const gone = await r.inv.remove(bo.id, SWORD, 1, { reason: 'shop-sell', other: 'shop' });
    expect(gone.value).toEqual([expect.objectContaining({ instanceId: sword.id })]);
    const history = await r.inv.ledger.history(sword.id);
    const accountOfBo = await r.chars.service.accountOf(bo.id);
    expect(history.map((l) => [l.reason, l.from, l.to])).toEqual([
      ['craft', 'crafting', `character:${ana.id}`],
      ['trade', `character:${ana.id}`, `character:${bo.id}`],
      ['deposit', `character:${bo.id}`, `storage:account:${accountOfBo}`],
      ['withdraw', `storage:account:${accountOfBo}`, `character:${bo.id}`],
      ['shop-sell', `character:${bo.id}`, 'shop'],
    ]);
    // Each step was its own transaction.
    expect(new Set(history.map((l) => l.tx)).size).toBe(history.length);
    // Common stacks are summed up without instance ids (Review D19).
    await r.inv.add(ana.id, [{ item: POTION, quantity: 150 }], { reason: 'shop' });
    expect((await ledger()).filter((l) => l.item === POTION)).toEqual([
      {
        reason: 'shop',
        from: 'made',
        to: `character:${ana.id}`,
        quantity: 150,
        item: POTION,
        instance: null,
      },
    ]);
  });

  it('rolls each unique item on its own as it is made', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    // The API is the kernel's proxy of items' service: the spy goes on the service.
    const roll = vi.spyOn(ItemsService.prototype, 'roll');
    let n = 0;
    roll.mockImplementation((item) => ({
      item,
      grade: ++n === 2 ? 'rare' : 'common',
      stats: [{ stat: 'attack', value: 10 + n }],
    }));
    const made = await r.inv.add(id, [{ item: SWORD, quantity: 3 }], { reason: 'gm' });
    roll.mockRestore();
    expect(made.value!.map((i) => [i.grade, i.stats])).toEqual([
      ['common', [{ stat: 'attack', value: 11 }]],
      ['rare', [{ stat: 'attack', value: 12 }]],
      ['common', [{ stat: 'attack', value: 13 }]],
    ]);
    // Kept for good: read back from the database.
    await r.inv.forget(id);
    const kept = (await r.inv.contents(id)).filter((i) => i.itemId === SWORD);
    expect(kept.map((i) => i.stats[0]!.value)).toEqual([11, 12, 13]);
    // A stack is rolled once, for its grade only.
    const potions = vi.spyOn(ItemsService.prototype, 'roll');
    await r.inv.add(id, [{ item: POTION, quantity: 150 }], { reason: 'gm' });
    expect(potions).toHaveBeenCalledTimes(1);
    potions.mockRestore();
  });

  it('gives the starting kit once, sends item.obtained and keeps bound items', async () => {
    const rowsOf = content();
    rowsOf.push([
      startingKits,
      { key: 'default', map_id: 0, x: 0, y: 0, items: [{ item: String(POTION), quantity: 3 }] },
    ]);
    ts = await start([...MODULES, probe((x) => (r = x))], rowsOf);
    const obtained: { itemId: number; quantity: number; reason: string }[] = [];
    r.ctx.events.on(standardEvents.itemObtained, (e) => void obtained.push(e));
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await expect.poll(() => r.inv.count(id, POTION)).toBe(3);
    // The event again (it is sent without waiting): the kit is not given twice. The second
    // try runs in the character's queue, so `changed` comes after it.
    r.ctx.events.emit(standardEvents.characterCreated, {
      characterId: id,
      accountId: 1,
      startingItems: [{ item: String(POTION), quantity: 3 }],
    });
    await r.inv.changed(id);
    expect(await r.inv.count(id, POTION)).toBe(3);
    expect(
      await ts.server.db.query(
        `SELECT 1 FROM inventory_requests WHERE character_id = $1 AND request = 'starting-kit'`,
        [id],
      ),
    ).toHaveLength(1);
    expect(obtained).toEqual([
      { characterId: id, itemId: POTION, quantity: 3, reason: 'starting-kit' },
    ]);
    // A quest letter is bound on pickup: it cannot be dropped, traded or stored in shared storage.
    await r.inv.add(id, [{ item: LETTER }], { reason: 'quest' });
    const [letter] = (await r.inv.contents(id)).filter((i) => i.itemId === LETTER);
    expect(letter!.bound).toBe(true);
    const bo = await newCharacter(ts, 'bo@example.com', 'Bodo');
    expect(await refusal(r.inv.transfer(id, bo.id, LETTER, 1, { reason: 'trade' }))).toBe('bound');
    expect(await refusal(r.inv.storage.deposit(id, letter!.tab, letter!.slot, 1))).toBe(
      'not_storable',
    );
    expect(await r.inv.count(id, LETTER)).toBe(1);
  });

  it('wears the starting kit items marked equip, once, and bags the rest (B9.0)', async () => {
    const rowsOf = content();
    rowsOf.push([
      startingKits,
      {
        key: 'default',
        map_id: 0,
        x: 0,
        y: 0,
        items: [
          { item: String(SWORD), quantity: 1, equip: true },
          { item: String(SHIELD), quantity: 1 },
          { item: String(POTION), quantity: 2, equip: true },
        ],
      },
    ]);
    ts = await start([...MODULES, probe((x) => (r = x))], rowsOf);
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await expect.poll(async () => (await r.inv.worn(id)).weapon?.itemId).toBe(SWORD);
    // The shield was not marked, and a potion cannot be worn: both stay in the bag.
    await r.inv.changed(id);
    const bag = (await r.inv.contents(id)).filter((i) => i.place === 'bag');
    expect(bag.map((i) => i.itemId).sort()).toEqual([SHIELD, POTION].sort());
    expect(Object.keys(await r.inv.worn(id))).toEqual(['weapon']);
    // The event again: nothing more is given or worn.
    r.ctx.events.emit(standardEvents.characterCreated, {
      characterId: id,
      accountId: 1,
      startingItems: [{ item: String(SWORD), quantity: 1, equip: true }],
    });
    await r.inv.changed(id);
    expect((await r.inv.contents(id)).filter((i) => i.itemId === SWORD)).toHaveLength(1);
    expect((await r.inv.worn(id)).weapon?.itemId).toBe(SWORD);
  });

  it('drops through the drop handler only, never bound items', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: POTION, quantity: 10 }, { item: LETTER }], { reason: 'test' });
    // Without loot there is no ground to drop on (Review D5).
    expect(await refusal(r.inv.drop(id, 'consumable', 0, 4))).toBe('no_drop');
    const dropped: unknown[] = [];
    const off = r.inv.dropHandlers.register('test.ground', ({ stack }) => void dropped.push(stack));
    await r.inv.drop(id, 'consumable', 0, 4);
    expect(dropped).toEqual([expect.objectContaining({ item: POTION, quantity: 4 })]);
    expect(await r.inv.count(id, POTION)).toBe(6);
    const letter = (await r.inv.contents(id)).find((i) => i.itemId === LETTER)!;
    expect(await refusal(r.inv.drop(id, letter.tab, letter.slot, 1))).toBe('bound');
    // A handler that refuses keeps the item.
    off();
    r.inv.dropHandlers.register('test.refuses', () => {
      throw new Error('no room on the ground');
    });
    expect(await refusal(r.inv.drop(id, 'consumable', 0, 6))).toContain('no room');
    expect(await r.inv.count(id, POTION)).toBe(6);
    expect((await ledger()).filter((l) => l.to === 'ground')).toHaveLength(1);
  });

  it('stores in the account’s bank and each character’s own storage for a fee, gold and items', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    // Another character of the same account shares the storage (owner, storage-sharing).
    const alt = await newCharacter(ts, '', 'Anette', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    await r.inv.add(ana.id, [{ item: POTION, quantity: 40 }, { item: KEEPSAKE }], {
      reason: 'test',
    });
    await r.inv.storage.deposit(ana.id, 'consumable', 0, 15);
    expect(await r.chars.gold.balance(ana.id)).toBe(90);
    await r.inv.storage.deposit(ana.id, 'consumable', 0, 5);
    // The second deposit stacked onto the first.
    expect((await r.inv.storage.contents(alt.id)).items.map((i) => i.quantity)).toEqual([20]);
    expect(await r.inv.count(ana.id, POTION)).toBe(20);
    // A keepsake goes only in a character's own storage.
    const keepsake = (await r.inv.contents(ana.id)).find((i) => i.itemId === KEEPSAKE)!;
    expect(await refusal(r.inv.storage.deposit(ana.id, keepsake.tab, keepsake.slot, 1))).toBe(
      'not_storable',
    );
    // Gold in and out; not enough gold for the fee refuses with nothing moved.
    await r.inv.storage.gold(ana.id, 70);
    expect(await r.chars.gold.balance(ana.id)).toBe(10);
    expect(await refusal(r.inv.storage.gold(alt.id, -71))).toBe('not_enough_gold');
    await r.inv.storage.gold(alt.id, -70);
    expect(await r.chars.gold.balance(alt.id)).toBe(70);
    await r.chars.gold.change(ana.id, -10, 'test');
    expect(await refusal(r.inv.storage.deposit(ana.id, 'consumable', 0, 1))).toBe(
      'not_enough_gold',
    );
    expect(await r.inv.count(ana.id, POTION)).toBe(20);
    // The other character takes what the first stored.
    await r.inv.storage.withdraw(alt.id, 0, 12);
    expect(await r.inv.count(alt.id, POTION)).toBe(12);
    expect((await r.inv.storage.contents(ana.id)).items.map((i) => i.quantity)).toEqual([8]);
    // Each character's own storage (owner, 18 November): the keepsake goes in, and the
    // other character of the account sees neither it nor its gold.
    expect((await r.inv.storage.contents(ana.id, 'storage')).items).toEqual([]);
    await r.chars.gold.change(ana.id, 40, 'test');
    await r.inv.storage.deposit(ana.id, keepsake.tab, keepsake.slot, 1, { box: 'storage' });
    await r.inv.storage.gold(ana.id, 25, { box: 'storage' });
    const own = await r.inv.storage.contents(ana.id, 'storage');
    expect(own.items.map((i) => i.itemId)).toEqual([KEEPSAKE]);
    expect(own.gold).toBe(25);
    const theirs = await r.inv.storage.contents(alt.id, 'storage');
    expect(theirs.items).toEqual([]);
    expect(theirs.gold).toBe(0);
    expect(await refusal(r.inv.storage.withdraw(alt.id, 0, 1, { box: 'storage' }))).toBe('empty');
    // The bank kept its own: the 8 potions, apart from storage.
    expect((await r.inv.storage.contents(ana.id)).items.map((i) => i.quantity)).toEqual([8]);
    // Each box grows on its own, to its own maximum.
    await r.inv.storage.expand(ana.id, 4, { box: 'storage' });
    expect((await r.inv.storage.contents(ana.id, 'storage')).slots).toBe(28);
    expect((await r.inv.storage.contents(alt.id, 'storage')).slots).toBe(24);
    expect((await r.inv.storage.contents(ana.id)).slots).toBe(24);
  });

  it('lets one of two characters take a shared stack at once, and refuses full storage', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, '', 'Anette', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    await r.chars.gold.change(alt.id, 100, 'test');
    await r.inv.add(
      ana.id,
      [
        { item: POTION, quantity: 20 },
        { item: ARROW, quantity: 9 },
      ],
      {
        reason: 'test',
      },
    );
    await r.inv.add(alt.id, [{ item: SWORD }], { reason: 'test' });
    await r.inv.storage.deposit(ana.id, 'consumable', 0, 20);
    // Both take the whole stack at the same moment: one gets it, the other finds it gone.
    // The two characters' queues are apart: only the storage row lock keeps them apart.
    for (let round = 0; round < 3; round++) {
      const both = await Promise.allSettled([
        r.inv.storage.withdraw(ana.id, 0, 20),
        r.inv.storage.withdraw(alt.id, 0, 20),
      ]);
      expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const lost = both.find((x) => x.status === 'rejected') as PromiseRejectedResult;
      expect(lost.reason).toMatchObject({ code: 'empty' });
      const total = (await r.inv.count(ana.id, POTION)) + (await r.inv.count(alt.id, POTION));
      expect(total).toBe(20);
      const holder = (await r.inv.count(ana.id, POTION)) > 0 ? ana.id : alt.id;
      const stack = (await r.inv.contents(holder)).find((i) => i.itemId === POTION)!;
      await r.inv.storage.deposit(holder, stack.tab, stack.slot, 20);
    }
    // One slot of storage left: two deposits at once, one of them finds it full and keeps
    // its item and its gold.
    await ts.server.settings.set('inventory', { bank: { slots: 2, maxSlots: 2 } });
    const sword = (await r.inv.contents(alt.id)).find((i) => i.itemId === SWORD)!;
    const arrows = (await r.inv.contents(ana.id)).find((i) => i.itemId === ARROW)!;
    const both = await Promise.allSettled([
      r.inv.storage.deposit(ana.id, arrows.tab, arrows.slot, 9),
      r.inv.storage.deposit(alt.id, sword.tab, sword.slot, 1),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const full = both.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(full.reason).toMatchObject({ code: 'storage_full' });
    const stored = await r.inv.storage.contents(ana.id);
    expect(stored.items).toHaveLength(2);
    const fees =
      100 * 2 - (await r.chars.gold.balance(ana.id)) - (await r.chars.gold.balance(alt.id));
    expect(fees).toBe(10 * 4 + 10);
    // Storage at its most: it cannot grow.
    expect(await refusal(r.inv.storage.expand(ana.id, 4))).toBe('storage_maxed');
    // Taking into a full bag: refused, nothing moves (the equipment tab has 4 slots).
    await ts.server.settings.set('inventory', { bank: { slots: 24, maxSlots: 96 } });
    await r.inv.add(ana.id, [{ item: SWORD }], { reason: 'test' });
    const mine = (await r.inv.contents(ana.id)).find((i) => i.itemId === SWORD)!;
    await r.inv.storage.deposit(ana.id, mine.tab, mine.slot, 1);
    await r.inv.add(ana.id, [{ item: SWORD, quantity: 4 }], { reason: 'test' });
    const kept = (await r.inv.storage.contents(ana.id)).items;
    const inStorage = kept.find((i) => i.itemId === SWORD && i.id === mine.id)!;
    expect(await refusal(r.inv.storage.withdraw(ana.id, inStorage.slot, 1))).toBe('bag_full');
    expect(await r.inv.count(ana.id, SWORD)).toBe(4);
    expect((await r.inv.storage.contents(ana.id)).items).toEqual(kept);
  });

  it('shows an owner’s latest ledger lines', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    for (let n = 1; n <= 5; n++) {
      await r.inv.add(id, [{ item: POTION, quantity: n }], { reason: `gift-${n}` });
    }
    const latest = await r.inv.ledger.of(`character:${id}`, 2);
    expect(latest.map((l) => l.reason)).toEqual(['gift-4', 'gift-5']);
  });

  it('hands items in to the collection list, used up in the same transaction', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: ROCK, quantity: 3 }, { item: COSTUME_HAT }], { reason: 'test' });
    const rock = (await r.inv.contents(id)).find((i) => i.itemId === ROCK)!;
    await r.inv.handIn(id, rock.tab, rock.slot, 'rocks');
    expect(await r.inv.count(id, ROCK)).toBe(2);
    expect((await r.items.collection.progress(id)).find((c) => c.key === 'rocks')).toMatchObject({
      items: [ROCK],
    });
    // items' refusals keep the item: one already handed in, a category that does not exist.
    expect(await refusal(r.inv.handIn(id, rock.tab, rock.slot, 'rocks'))).toBe('already_collected');
    expect(await refusal(r.inv.handIn(id, rock.tab, rock.slot, 'gems'))).toBe('unknown_category');
    expect(await r.inv.count(id, ROCK)).toBe(2);
    // A costume with no category goes to the account's wardrobe.
    const hat = (await r.inv.contents(id)).find((i) => i.itemId === COSTUME_HAT)!;
    await r.inv.handIn(id, hat.tab, hat.slot, undefined);
    expect(await r.inv.count(id, COSTUME_HAT)).toBe(0);
    expect((await r.items.collection.wardrobe(id)).owned).toEqual([COSTUME_HAT]);
    expect((await ledger()).filter((l) => l.to === 'collection').map((l) => l.item)).toEqual([
      ROCK,
      COSTUME_HAT,
    ]);
  });

  it('removes a purged character’s items and keeps the ledger anonymous', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: SWORD }, { item: POTION, quantity: 3 }], { reason: 'test' });
    await r.ctx.events.emitAndWait(standardEvents.characterPurged, {
      characterId: id,
      accountId: 1,
    });
    expect(await rows(ts, id)).toEqual([]);
    const lines = await ledger();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.to === 'deleted')).toBe(true);
  });
});
