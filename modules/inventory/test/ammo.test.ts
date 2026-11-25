import { afterEach, describe, expect, it } from 'vitest';
import { defineModule, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '../src/index.js';
import {
  ARROW,
  HEAVY_ARROW,
  holdBag,
  lockWaiters,
  releaseBags,
  MODULES,
  newCharacter,
  POTION,
  refusal,
  rows,
  start,
  stored,
  SWORD,
  worldContent,
} from './support.js';
import type { TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let inv: InventoryApi;
let chars: CharactersApi;
let worldApi: WorldApi;
let effects: ModuleContext['effects'];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0', characters: '^0.1.0', 'core-world': '^0.1.0' },
  },
  start(c) {
    inv = c.modules.api<InventoryApi>('inventory')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    effects = c.effects;
  },
});

afterEach(async () => {
  releaseBags();
  await ts.server.stop();
});

/** A character in the world (its stats and bag loaded) with arrows, and its bow's costs. */
async function archer(arrows: number) {
  ts = await start([...MODULES, probe], worldContent());
  const { id } = await newCharacter(ts, 'ana@example.com', 'Ana', undefined, { body: 'male' });
  await chars.stats.load(id);
  if (arrows > 0) await inv.add(id, [{ item: ARROW, quantity: arrows }], { reason: 'shop' });
  const c = { source: null, target: null, data: { characterId: id } };
  const costs = (amount: number) => [{ type: 'ammo', params: { ammo: 'arrow', amount } }];
  return {
    id,
    check: (amount = 1) => effects.checkCosts(costs(amount), c),
    shoot: (amount = 1) => effects.commitCosts(costs(amount), c),
    refund: (amount = 1) => effects.refundCosts(costs(amount), c),
  };
}

/** The ammo lines of the ledger, summed. */
const shotsSaved = async () => {
  const [row] = await ts.server.db.query<{ n: string | null }>(
    `SELECT sum(quantity) AS n FROM inventory_ledger WHERE reason = 'ammo'`,
  );
  return Number(row?.n ?? 0);
};

describe('ammo and bag changes (B6.2)', () => {
  it('saves the shots inside every bag change, so none counts arrows already shot', async () => {
    const { id, shoot } = await archer(10);
    const arrows = (await inv.contents(id)).find((i) => i.itemId === ARROW)!;
    shoot(3);
    expect(await inv.count(id, ARROW)).toBe(7);
    expect(await stored(ts, id, ARROW)).toBe(10);
    // Only 7 are left: splitting 8 off or selling 8 is refused, and nothing is saved.
    expect(await refusal(inv.split(id, arrows.tab, arrows.slot, 8, undefined))).toBe(
      'bad_quantity',
    );
    expect(await refusal(inv.remove(id, ARROW, 8, { reason: 'shop-sell' }))).toBe('not_enough');
    expect(await stored(ts, id, ARROW)).toBe(10);
    // A split of 6 leaves 1: the 3 shots were saved in the same transaction.
    await inv.split(id, arrows.tab, arrows.slot, 6, undefined);
    expect(
      (await rows(ts, id))
        .filter((x) => x.item_id === ARROW)
        .map((x) => x.quantity)
        .sort((a, b) => a - b),
    ).toEqual([1, 6]);
    expect(await inv.count(id, ARROW)).toBe(7);
    expect(await shotsSaved()).toBe(3);
    // The last arrow of the first stack is shot; the other stack moves to its slot (the
    // move saves the shot first, so the slot is free), then leaving saves nothing twice.
    shoot(1);
    const [other] = (await inv.contents(id)).filter((i) => i.itemId === ARROW);
    expect(other!.quantity).toBe(6);
    await inv.move(id, arrows.tab, other!.slot, arrows.slot);
    expect((await rows(ts, id)).filter((x) => x.item_id === ARROW)).toEqual([
      expect.objectContaining({ slot: arrows.slot, quantity: 6 }),
    ]);
    await inv.forget(id);
    expect(await stored(ts, id, ARROW)).toBe(6);
    expect(await shotsSaved()).toBe(4);
  });

  it('refuses shots while a change that can take stacks out is saved, not while one adds', async () => {
    const { id, check } = await archer(10);
    await inv.add(id, [{ item: POTION, quantity: 4 }], { reason: 'shop' });
    const potion = (await inv.contents(id)).find((i) => i.itemId === POTION)!;
    let gate = await holdBag(ts, id);
    const split = inv.split(id, potion.tab, potion.slot, 2, undefined);
    await lockWaiters(ts, 1);
    expect(check()).toMatchObject({ ok: false, reason: 'inventory.error.busy' });
    await gate.release();
    await split;
    expect(check().ok).toBe(true);
    // Adding takes nothing out: shots go on meanwhile.
    gate = await holdBag(ts, id);
    const add = inv.add(id, [{ item: POTION }], { reason: 'shop' });
    await lockWaiters(ts, 1);
    expect(check().ok).toBe(true);
    await gate.release();
    await add;
  });

  it('saves the shots in a caller’s transaction, and spends them again when it rolls back', async () => {
    const { id, check, shoot } = await archer(100);
    shoot(60);
    expect(await inv.count(id, ARROW)).toBe(40);
    // A shop selling all 100 in its own transaction: only 40 are left, so it is refused.
    await expect(
      ts.server.db.transaction((tx) => inv.remove(id, ARROW, 100, { reason: 'shop-sell', tx })),
    ).rejects.toMatchObject({ code: 'not_enough' });
    await inv.changed(id);
    expect(await inv.count(id, ARROW)).toBe(40);
    expect(await stored(ts, id, ARROW)).toBe(100);
    // The 40 sold, then the shop's transaction rolls back: while it is open no shot goes,
    // and after it the 60 shots are unsaved again.
    await expect(
      ts.server.db.transaction(async (tx) => {
        await inv.remove(id, ARROW, 40, { reason: 'shop-sell', tx });
        expect(check()).toMatchObject({ ok: false, reason: 'inventory.error.busy' });
        throw new Error('the shop changed its mind');
      }),
    ).rejects.toThrow('changed its mind');
    await inv.changed(id);
    expect(await inv.count(id, ARROW)).toBe(40);
    expect(check().ok).toBe(true);
    expect(await stored(ts, id, ARROW)).toBe(100);
    expect(await shotsSaved()).toBe(0);
    // Committed: the shots and the sale are saved together, and leaving saves nothing more.
    await ts.server.db.transaction((tx) => inv.remove(id, ARROW, 40, { reason: 'shop-sell', tx }));
    await inv.changed(id);
    expect(await inv.count(id, ARROW)).toBe(0);
    expect(await stored(ts, id, ARROW)).toBe(0);
    await inv.forget(id);
    expect(await shotsSaved()).toBe(60);
    const [sold] = await ts.server.db.query<{ n: string }>(
      `SELECT sum(quantity) AS n FROM inventory_ledger WHERE reason = 'shop-sell'`,
    );
    expect(Number(sold!.n)).toBe(40);
  });

  it('refuses a shop buy into a full bag in the shop’s transaction with nothing lost', async () => {
    const { id } = await archer(0);
    await chars.gold.change(id, 100, 'test');
    // The equipment tab has 4 slots: 3 swords leave room for one.
    await inv.add(id, [{ item: SWORD, quantity: 3 }], { reason: 'test' });
    await expect(
      ts.server.db.transaction(async (tx) => {
        await chars.gold.change(id, -50, 'shop', tx);
        await inv.add(id, [{ item: SWORD, quantity: 2 }], { reason: 'shop', other: 'shop', tx });
      }),
    ).rejects.toMatchObject({ code: 'bag_full' });
    await inv.changed(id);
    expect(await chars.gold.balance(id)).toBe(100);
    expect(await stored(ts, id, SWORD)).toBe(3);
    // A caller that goes on after the refusal commits its own part only: inventory's part
    // was undone to its savepoint, not left half done.
    await ts.server.db.transaction(async (tx) => {
      await chars.gold.change(id, -10, 'mail', tx);
      expect(
        await refusal(inv.add(id, [{ item: SWORD, quantity: 2 }], { reason: 'mail', tx })),
      ).toBe('bag_full');
    });
    await inv.changed(id);
    expect(await chars.gold.balance(id)).toBe(90);
    expect(await stored(ts, id, SWORD)).toBe(3);
    expect(await inv.count(id, SWORD)).toBe(3);
  });

  it('keeps the new bag of a character that comes straight back while its ammo saves', async () => {
    const { id, check, shoot } = await archer(10);
    shoot(2);
    const gate = await holdBag(ts, id);
    const leaving = inv.forget(id);
    await lockWaiters(ts, 1);
    // Back in the world before the save finished: its stats load its bag again.
    await inv.load(id);
    await gate.release();
    await leaving;
    expect(inv.countLoaded(id, ARROW)).toBe(8);
    expect(check().ok).toBe(true);
    expect(await stored(ts, id, ARROW)).toBe(8);
  });

  it('shoots the chosen stack first, skips ammo it cannot use, saves on a map change', async () => {
    const { id, check, shoot, refund } = await archer(0);
    // Level 50 arrows: this character cannot use them yet, so it has no ammo.
    await inv.add(id, [{ item: HEAVY_ARROW, quantity: 5 }], { reason: 'shop' });
    expect(check()).toMatchObject({ ok: false, reason: 'inventory.error.no_ammo' });
    // Two stacks of arrows: the player picks the small one.
    await inv.add(id, [{ item: ARROW, quantity: 2005 }], { reason: 'shop' });
    const small = (await inv.contents(id)).find((i) => i.itemId === ARROW && i.quantity === 5)!;
    inv.chooseAmmo(id, small.tab, small.slot);
    shoot(5);
    const left = () => inv.contents(id).then((all) => all.filter((i) => i.itemId === ARROW));
    expect((await left()).map((i) => i.quantity)).toEqual([2000]);
    // The cast is cancelled: the small stack comes back.
    refund(2);
    expect((await left()).map((i) => i.quantity).sort((a, b) => a - b)).toEqual([2, 2000]);
    shoot(3);
    expect((await left()).map((i) => i.quantity).sort((a, b) => a - b)).toEqual([1999]);
    // A map change saves the shots and leaves the storage keeper behind.
    await inv.storage.open(id);
    expect(inv.storage.isOpen(id)).toBe(true);
    worldApi.spawn(worldApi.field(1).id, { x: 100, y: 100 }, id);
    expect(inv.storage.isOpen(id)).toBe(false);
    await expect.poll(() => stored(ts, id, ARROW)).toBe(1999);
    expect(await stored(ts, id, HEAVY_ARROW)).toBe(5);
  });
});
