import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { TestServer } from '../../../tests/support/server.js';
import { roleMessage, talkMessage } from '@mmorpg/module-npcs/client';
import {
  ARROW,
  BOUND,
  content,
  E,
  GEM,
  GENERAL,
  JUNK,
  join,
  KEEPER_SPOT,
  LETTER,
  NO_BACK,
  NO_BUYS,
  ORE,
  POTION,
  reach,
  refusal,
  SIDE,
  start,
  SWORD,
  ticksUntil,
  type Player,
} from './support.js';

let ts: TestServer;
/** Waits for a condition, running ticks so the server's messages go out. */
const until = (cond: () => boolean, _ms: number, what: string) => ticksUntil(ts, cond, what);
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than the repeat guard, so a second buy is a new one. */
const pastGuard = () => pause(450);

const gold = (p: Player) => reach.chars.gold.balance(p.characterId);
const give = (p: Player, item: number, quantity = 1) =>
  reach.inv.add(p.characterId, [{ item, quantity }], { reason: 'test' });
const have = (p: Player, item: number) => reach.inv.count(p.characterId, item);
const rich = (p: Player, amount = 10_000) => reach.chars.gold.change(p.characterId, amount, 'test');
const buy = (p: Player, request: string, entry: number, quantity = 1) =>
  reach.shops.buy(p.characterId, request, entry, quantity);

/** A player at the general shop (opened from an event, no shopkeeper). */
async function shopper(email = 'ana@example.com', shop = GENERAL): Promise<Player> {
  const p = await join(ts, email, clients);
  await reach.shops.open(p.characterId, shop);
  await until(() => p.shop.current.open, 3000, 'the window');
  return p;
}

const ledger = (p: Player) => reach.inv.ledger.of(`character:${p.characterId}`, 50);
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);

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

describe('buying (B6.7)', () => {
  it('takes the gold and puts the item in the bag, rolled like a drop, with the ledger', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p, 1000);
    const done = await buy(p, 'r1', E.sword);
    expect(done).toMatchObject({ repeated: false, item: SWORD, quantity: 1, amount: 500 });
    expect(await gold(p)).toBe(500);
    const [sword] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === SWORD);
    // The sword rolled its attack between 12 and 22, as a dropped one does.
    expect(sword!.stats).toHaveLength(1);
    expect(sword!.stats[0]!.value).toBeGreaterThanOrEqual(12);
    expect(sword!.stats[0]!.value).toBeLessThanOrEqual(22);
    const lines = await ledger(p);
    expect(lines.find((l) => l.reason === 'shop-buy')).toMatchObject({
      item: SWORD,
      from: `shop:${GENERAL}`,
      to: `character:${p.characterId}`,
    });
    const log = await row<{ reason: string; delta: string }>(
      "SELECT reason, delta FROM character_gold_log WHERE reason = 'shop-buy'",
    );
    expect(log.map((l) => Number(l.delta))).toEqual([-500]);
    // The window the player sees follows with the new gold.
    await reach.shops.send(p.characterId);
    await until(() => p.shop.current.gold === 500, 3000, 'the new gold');
  });

  it('buys several, and a pack of items for one price', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p, 2000);
    await buy(p, 'r1', E.potion, 3);
    expect(await have(p, POTION)).toBe(3);
    expect(await gold(p)).toBe(1850);
    await pastGuard();
    // Two packs of 50 arrows for 100 each: 100 arrows for 200 gold.
    const done = await buy(p, 'r2', E.arrows, 2);
    expect(done).toMatchObject({ quantity: 100, amount: 200 });
    expect(await have(p, ARROW)).toBe(100);
    expect(await gold(p)).toBe(1650);
    // Two swords at once are two items with a roll each.
    await buy(p, 'r3', E.sword, 1);
    await pastGuard();
    await buy(p, 'r4', E.sword, 1);
    expect(await have(p, SWORD)).toBe(2);
  });

  it('refuses too little gold and a full bag, and changes nothing', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p, 40);
    expect(await refusal(buy(p, 'r1', E.potion))).toBe('not_enough_gold');
    expect(await gold(p)).toBe(40);
    expect(await have(p, POTION)).toBe(0);
    // The request id is not used up by a refusal: the player may try again with it.
    await rich(p, 20);
    await pastGuard();
    expect(await buy(p, 'r1', E.potion)).toMatchObject({ repeated: false });
    // A full bag: the equipment tab holds 4; stock for the player must not be spent.
    await rich(p, 5000);
    for (let i = 0; i < 4; i++) await give(p, SWORD);
    expect(await refusal(buy(p, 'r2', E.sword))).toBe('inventory.error.bag_full');
    const before = await gold(p);
    // Stock bought by the player and gold are rolled back with it.
    await give(p, POTION, 99);
    await row('DELETE FROM shops_player');
    await pastGuard();
    // Potions fill their stack of 100 and then need a free consumable slot: there are many,
    // so fill the equipment tab and sell swords through the limited-stock sword entry instead.
    expect(await refusal(buy(p, 'r3', E.swordShared))).toBe('inventory.error.bag_full');
    expect(await gold(p)).toBe(before);
    expect(await row('SELECT * FROM shops_stock')).toEqual([]);
    expect(await row('SELECT * FROM shops_requests WHERE request = $1', ['client:r3'])).toEqual([]);
  });

  it('applies a request id once: a resend, even at the same moment, buys once', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p, 1000);
    const first = await buy(p, 'same', E.potion);
    const again = await buy(p, 'same', E.potion);
    expect(first.repeated).toBe(false);
    expect(again.repeated).toBe(true);
    expect(await have(p, POTION)).toBe(1);
    expect(await gold(p)).toBe(950);
    // Two copies sent at once (a resend racing the first) also buy once.
    await pastGuard();
    const both = await Promise.all([buy(p, 'race', E.potion), buy(p, 'race', E.potion)]);
    expect(both.map((d) => d.repeated).sort()).toEqual([false, true]);
    expect(await have(p, POTION)).toBe(2);
    expect(await gold(p)).toBe(900);
  });

  it('cannot buy twice by a double click: the second buy, with an id of its own, is refused', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p, 1000);
    const results = await Promise.allSettled([
      buy(p, 'click-1', E.potion),
      buy(p, 'click-2', E.potion),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: 'too_fast' });
    expect(await have(p, POTION)).toBe(1);
    expect(await gold(p)).toBe(950);
    // A different entry is not a double click, and neither is the same one a moment later.
    expect(await buy(p, 'other', E.sword)).toMatchObject({ repeated: false });
    await pastGuard();
    expect(await buy(p, 'later', E.potion)).toMatchObject({ repeated: false });
    expect(await have(p, POTION)).toBe(2);
    // The guard is a setting: off, quick buys all go through.
    await ts.server.settings.set('shops', { repeatGuardMs: 0 });
    await until(() => true, 10, 'settings');
    await pause(50);
    await Promise.all([buy(p, 'f1', E.potion), buy(p, 'f2', E.potion)]);
    expect(await have(p, POTION)).toBe(4);
  });

  it('pays with an item as tokens, and refuses when there are too few', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, ORE, 5);
    const done = await buy(p, 'r1', E.potionForOre, 1);
    expect(done).toMatchObject({ amount: 3 });
    expect(await have(p, ORE)).toBe(2);
    expect(await have(p, POTION)).toBe(1);
    await pastGuard();
    expect(await refusal(buy(p, 'r2', E.potionForOre, 1))).toBe('not_enough_tokens');
    expect(await have(p, ORE)).toBe(2);
    expect(await have(p, POTION)).toBe(1);
    // Gold was never touched.
    expect(await gold(p)).toBe(0);
    const lines = await ledger(p);
    expect(lines.find((l) => l.item === ORE && l.reason === 'shop-buy')).toMatchObject({
      to: `shop:${GENERAL}`,
    });
  });

  it('refuses an amount that is not possible and an entry of another shop', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p);
    expect(await refusal(buy(p, 'r1', E.potion, 0))).toBe('bad_quantity');
    expect(await refusal(buy(p, 'r2', E.potion, 1000))).toBe('bad_quantity');
    expect(await refusal(buy(p, 'r3', E.potion, 1.5))).toBe('bad_quantity');
    expect(await refusal(buy(p, 'r4', E.side))).toBe('no_entry');
    expect(await refusal(buy(p, 'r5', 999))).toBe('no_entry');
    expect(await gold(p)).toBe(10_000);
  });

  it('refuses when no shop is open, and after the player closes it', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    await rich(p);
    expect(await refusal(buy(p, 'r1', E.potion))).toBe('not_open');
    await reach.shops.open(p.characterId, GENERAL);
    await until(() => p.shop.current.open, 3000, 'the window');
    await buy(p, 'r2', E.potion);
    p.shop.close();
    await until(() => reach.shops.openShop(p.characterId) === undefined, 3000, 'closed');
    await pastGuard();
    expect(await refusal(buy(p, 'r3', E.potion))).toBe('not_open');
    expect(await have(p, POTION)).toBe(1);
  });
});

describe('stock and restock (B6.7)', () => {
  it('limits what each player may buy a day, apart for each player, and restocks at the reset', async () => {
    ts = await start();
    const ana = await shopper('ana@example.com');
    const bo = await shopper('bob@example.com');
    await rich(ana);
    await rich(bo);
    await buy(ana, 'a1', E.potionDaily, 2);
    await reach.shops.send(ana.characterId);
    await until(
      () => ana.shop.current.entries.find((e) => e.id === E.potionDaily)?.left === 1,
      3000,
      'left',
    );
    await pastGuard();
    expect(await refusal(buy(ana, 'a2', E.potionDaily, 2))).toBe('out_of_stock');
    await buy(ana, 'a3', E.potionDaily, 1);
    await pastGuard();
    expect(await refusal(buy(ana, 'a4', E.potionDaily, 1))).toBe('out_of_stock');
    expect(await have(ana, POTION)).toBe(3);
    // Bo has all three left.
    await buy(bo, 'b1', E.potionDaily, 3);
    expect(await have(bo, POTION)).toBe(3);
    // The daily reset passed: the day's count starts again.
    const [counted] = await row<{ reset_at: Date }>(
      'SELECT reset_at FROM shops_player WHERE character_id = $1',
      [ana.characterId],
    );
    expect(counted!.reset_at.getTime()).toBe(reach.shops['ctx'].resetClock.nextDaily().getTime());
    await row("UPDATE shops_player SET reset_at = now() - interval '1 second'");
    await pastGuard();
    expect(await buy(ana, 'a5', E.potionDaily, 3)).toMatchObject({ repeated: false });
    expect(await have(ana, POTION)).toBe(6);
  });

  it('shares stock between players, refills it on its timer, and lets only one take the last', async () => {
    ts = await start();
    const ana = await shopper('ana@example.com');
    const bo = await shopper('bob@example.com');
    await rich(ana);
    await rich(bo);
    await buy(ana, 'a1', E.swordShared, 1);
    const [stock] = await row<{ remaining: number; refill_at: Date }>('SELECT * FROM shops_stock');
    expect(stock!.remaining).toBe(1);
    // The timer is one minute from the first sale.
    const wait = stock!.refill_at.getTime() - Date.now();
    expect(wait).toBeGreaterThan(55_000);
    expect(wait).toBeLessThanOrEqual(60_000);
    // Bo and Ana both go for the last one: one gets it.
    const race = await Promise.allSettled([
      buy(ana, 'a2', E.swordShared, 1),
      buy(bo, 'b2', E.swordShared, 1),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await pastGuard();
    expect(await refusal(buy(bo, 'b3', E.swordShared, 1))).toBe('out_of_stock');
    expect(await refusal(buy(ana, 'a3', E.swordShared, 1))).toBe('out_of_stock');
    const [after] = await row<{ remaining: number }>('SELECT * FROM shops_stock');
    expect(after!.remaining).toBe(0);
    // Everyone sees none left; the timer comes due and the stock is full again.
    await reach.shops.send(bo.characterId);
    await until(
      () => bo.shop.current.entries.find((e) => e.id === E.swordShared)?.left === 0,
      3000,
      'none left',
    );
    await row("UPDATE shops_stock SET refill_at = now() - interval '1 second'");
    await reach.shops.send(bo.characterId);
    await until(
      () => bo.shop.current.entries.find((e) => e.id === E.swordShared)?.left === 2,
      3000,
      'full again',
    );
    expect(await buy(bo, 'b4', E.swordShared, 2)).toMatchObject({ repeated: false });
    const [again] = await row<{ remaining: number; refill_at: Date }>('SELECT * FROM shops_stock');
    expect(again!.remaining).toBe(0);
    // Taking from a stock that is counting down does not push its timer back.
    expect(again!.refill_at.getTime()).toBeGreaterThan(Date.now() + 55_000);
  });

  it('refills shared stock at the daily reset when the entry says so', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p);
    await buy(p, 'r1', E.potionSharedDaily, 1);
    const [stock] = await row<{ refill_at: Date }>('SELECT * FROM shops_stock');
    expect(stock!.refill_at.getTime()).toBe(reach.shops['ctx'].resetClock.nextDaily().getTime());
    await pastGuard();
    expect(await refusal(buy(p, 'r2', E.potionSharedDaily, 1))).toBe('out_of_stock');
    await row("UPDATE shops_stock SET refill_at = now() - interval '1 second'");
    await pastGuard();
    expect(await buy(p, 'r3', E.potionSharedDaily, 1)).toMatchObject({ repeated: false });
  });

  it('sets a restock timer a long way off for a timer entry of 10 minutes', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p);
    await buy(p, 'r1', E.swordTimer, 1);
    const [stock] = await row<{ refill_at: Date }>(
      'SELECT * FROM shops_stock WHERE entry_id = $1',
      [E.swordTimer],
    );
    const wait = stock!.refill_at.getTime() - Date.now();
    expect(wait).toBeGreaterThan(595_000);
    expect(wait).toBeLessThanOrEqual(600_000);
  });
});

describe('conditions (B6.7)', () => {
  it('needs a level, a job or any registered condition, and says which entries are locked', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p);
    const locked = () =>
      p.shop.current.entries
        .filter((e) => !e.ok)
        .map((e) => e.id)
        .sort((a, b) => a - b);
    expect(locked()).toEqual([E.potionLevel, E.swordJob, E.potionFlag]);
    expect(p.shop.current.entries.find((e) => e.id === E.potionLevel)!.lockedText).toBe(
      'shops.locked.level',
    );
    // Level 10 opens the level entry.
    expect(await refusal(buy(p, 'r1', E.potionLevel))).toBe('shops.locked.level');
    await ts.server.executeCommand('characters.level', { id: p.characterId, level: 10 });
    await pastGuard();
    expect(await buy(p, 'r2', E.potionLevel)).toMatchObject({ amount: 5 });
    // The first job opens the class entry (jobs with descendants: a child of job 1 would too).
    await pastGuard();
    expect(await refusal(buy(p, 'r3', E.swordJob))).toBe('shops.locked.job');
    await reach.chars.progress.setJob(p.characterId, 1);
    await pastGuard();
    expect(await buy(p, 'r4', E.swordJob)).toMatchObject({ amount: 5 });
    // A condition another module registers (a faction rank, later).
    await pastGuard();
    expect(await refusal(buy(p, 'r5', E.potionFlag))).toBe('shops.locked.flag');
    reach.flagged.add(p.characterId);
    await pastGuard();
    expect(await buy(p, 'r6', E.potionFlag)).toMatchObject({ amount: 1 });
    await reach.shops.send(p.characterId);
    await until(() => locked().length === 0, 3000, 'nothing locked');
  });

  it('hides locked entries when the shop says so', async () => {
    const rows = content().map(([def, r]) =>
      r.id === GENERAL && 'buyback_size' in r ? [def, { ...r, hide_locked: true }] : [def, r],
    ) as ReturnType<typeof content>;
    ts = await start(rows);
    const p = await shopper();
    const ids = p.shop.current.entries.map((e) => e.id);
    expect(ids).not.toContain(E.potionLevel);
    expect(ids).toContain(E.potion);
  });

  it('turns away a player who fails the shop’s own conditions, and lets one in who meets them', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    expect(await refusal(reach.shops.open(p.characterId, SIDE))).toBe('shops.locked.side');
    expect(p.shop.current.open).toBe(false);
    reach.flagged.add(p.characterId);
    await reach.shops.open(p.characterId, SIDE);
    await until(() => p.shop.current.open, 3000, 'the window');
    expect(p.shop.current.shop).toBe(SIDE);
    // A player who stops meeting them is shut out at the next request.
    reach.flagged.delete(p.characterId);
    await rich(p);
    expect(await refusal(buy(p, 'r1', E.side))).toBe('shops.locked.side');
    expect(reach.shops.openShop(p.characterId)).toBeUndefined();
    expect(await refusal(reach.shops.open(p.characterId, 99))).toBe('no_shop');
  });
});

describe('selling and buying back (B6.7)', () => {
  it('pays a share of the value from the bag, and keeps what was sold to buy back', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, POTION, 10);
    const [stack] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === POTION);
    // A potion is worth 20; the shop pays 25 percent: 5 each.
    const done = await reach.shops.sell(p.characterId, 's1', stack!.tab, stack!.slot, 4);
    expect(done).toMatchObject({ item: POTION, quantity: 4, amount: 20 });
    expect(await gold(p)).toBe(20);
    expect(await have(p, POTION)).toBe(6);
    const lines = await ledger(p);
    expect(lines.find((l) => l.reason === 'shop-sell')).toMatchObject({
      quantity: 4,
      to: `shop:${GENERAL}`,
    });
    await reach.shops.send(p.characterId);
    await until(() => p.shop.current.buyback.length === 1, 3000, 'the buy-back list');
    expect(p.shop.current.buyback[0]).toMatchObject({ item: POTION, quantity: 4, price: 20 });
    // The bag shows what each item sells for.
    expect(p.shop.current.sells.get(POTION)).toBe(5);
    // Buying back costs what was paid, and the potions return.
    const back = await reach.shops.buyBack(p.characterId, 'b1', p.shop.current.buyback[0]!.id);
    expect(back).toMatchObject({ item: POTION, quantity: 4, amount: 20 });
    expect(await gold(p)).toBe(0);
    expect(await have(p, POTION)).toBe(10);
    expect(await row('SELECT * FROM shops_buyback')).toEqual([]);
  });

  it('brings a sold sword back whole, with the stats it rolled', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, SWORD);
    const [sword] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === SWORD);
    const rolled = sword!.stats[0]!.value;
    const done = await reach.shops.sell(p.characterId, 's1', sword!.tab, sword!.slot, 1);
    expect(done.amount).toBe(100);
    expect(await have(p, SWORD)).toBe(0);
    const [kept] = await row<{ id: string }>('SELECT id FROM shops_buyback');
    await reach.shops.buyBack(p.characterId, 'b1', Number(kept!.id));
    const [again] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === SWORD);
    expect(again!.stats[0]!.value).toBe(rolled);
    expect(again!.grade).toBe(sword!.grade);
    // Its history goes on: the same instance, sold and bought back.
    expect(again!.id).toBe(sword!.id);
    const history = await reach.inv.ledger.history(sword!.id);
    expect(history.map((l) => l.reason)).toEqual(
      expect.arrayContaining(['shop-sell', 'shop-buyback']),
    );
  });

  it('buys back only once, however fast the player clicks, and refuses without the gold', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, POTION, 2);
    const [stack] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === POTION);
    await reach.shops.sell(p.characterId, 's1', stack!.tab, stack!.slot, 2);
    const [kept] = await row<{ id: string }>('SELECT id FROM shops_buyback');
    const id = Number(kept!.id);
    // Gold 10 buys it back.
    const results = await Promise.allSettled([
      reach.shops.buyBack(p.characterId, 'x1', id),
      reach.shops.buyBack(p.characterId, 'x2', id),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(await have(p, POTION)).toBe(2);
    expect(await gold(p)).toBe(0);
    // Sell again; the gold was spent elsewhere: it cannot be bought back.
    await reach.shops.sell(p.characterId, 's2', stack!.tab, stack!.slot, 2);
    await reach.chars.gold.change(p.characterId, -10, 'test');
    const [again] = await row<{ id: string }>('SELECT id FROM shops_buyback');
    expect(await refusal(reach.shops.buyBack(p.characterId, 'x3', Number(again!.id)))).toBe(
      'not_enough_gold',
    );
    expect(await row('SELECT * FROM shops_buyback')).toHaveLength(1);
    expect(await have(p, POTION)).toBe(0);
  });

  it('refuses quest items and items that cannot be traded, unless the item allows it, and worthless ones', async () => {
    ts = await start();
    const p = await shopper();
    for (const item of [LETTER, BOUND, JUNK, GEM]) await give(p, item);
    const slotOf = async (item: number) =>
      (await reach.inv.contents(p.characterId)).find((i) => i.itemId === item)!;
    const sell = async (item: number) => {
      const s = await slotOf(item);
      return reach.shops.sell(p.characterId, `s${item}`, s.tab, s.slot, 1);
    };
    expect(await refusal(sell(LETTER))).toBe('not_sellable');
    expect(await refusal(sell(BOUND))).toBe('not_sellable');
    expect(await refusal(sell(JUNK))).toBe('not_sellable'.replace('not_sellable', 'no_value'));
    // The gem cannot be traded, but says the shop may take it: 25 percent of 100.
    expect(await sell(GEM)).toMatchObject({ amount: 25 });
    expect(await have(p, LETTER)).toBe(1);
    expect(await have(p, BOUND)).toBe(1);
    expect(await gold(p)).toBe(25);
  });

  it('refuses an empty slot, too many, a shop that does not buy, and sells at the shop’s own share', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, POTION, 2);
    const [stack] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === POTION);
    expect(await refusal(reach.shops.sell(p.characterId, 's1', 'consumable', 30, 1))).toBe('empty');
    expect(await refusal(reach.shops.sell(p.characterId, 's2', stack!.tab, stack!.slot, 3))).toBe(
      'bad_quantity',
    );
    expect(await refusal(reach.shops.sell(p.characterId, 's3', stack!.tab, stack!.slot, 0))).toBe(
      'bad_quantity',
    );
    expect(await have(p, POTION)).toBe(2);
    await reach.shops.open(p.characterId, NO_BUYS);
    expect(await refusal(reach.shops.sell(p.characterId, 's4', stack!.tab, stack!.slot, 1))).toBe(
      'no_sales',
    );
    // This shop pays 50 percent and keeps nothing to buy back.
    await reach.shops.open(p.characterId, NO_BACK);
    expect(await reach.shops.sell(p.characterId, 's5', stack!.tab, stack!.slot, 1)).toMatchObject({
      amount: 10,
    });
    expect(await row('SELECT * FROM shops_buyback')).toEqual([]);
    // The setting is the default share for shops that name none.
    await ts.server.settings.set('shops', { sellPercent: 50 });
    await pause(100);
    await reach.shops.open(p.characterId, GENERAL);
    expect(await reach.shops.sell(p.characterId, 's6', stack!.tab, stack!.slot, 1)).toMatchObject({
      amount: 10,
    });
  });

  it('sells a request id once', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, POTION, 5);
    const [stack] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === POTION);
    const both = await Promise.all([
      reach.shops.sell(p.characterId, 'same', stack!.tab, stack!.slot, 2),
      reach.shops.sell(p.characterId, 'same', stack!.tab, stack!.slot, 2),
    ]);
    expect(both.map((d) => d.repeated).sort()).toEqual([false, true]);
    expect(await have(p, POTION)).toBe(3);
    expect(await gold(p)).toBe(10);
    expect(await row('SELECT * FROM shops_buyback')).toHaveLength(1);
  });

  it('keeps the latest few sold items for a shop’s buy-back size, and loses them with time and logout', async () => {
    ts = await start();
    await noGrace();
    const p = await shopper();
    for (const item of [POTION, ORE, ARROW, GEM]) await give(p, item);
    for (const item of [POTION, ORE, ARROW, GEM]) {
      const s = (await reach.inv.contents(p.characterId)).find((i) => i.itemId === item)!;
      await reach.shops.sell(p.characterId, `s${item}`, s.tab, s.slot, 1);
    }
    // The shop keeps 3: the first sale is gone for good.
    const kept = await row<{ item_id: number }>('SELECT item_id FROM shops_buyback ORDER BY id');
    expect(kept.map((k) => k.item_id)).toEqual([ORE, ARROW, GEM]);
    // Past its time it cannot be bought back.
    await row(
      "UPDATE shops_buyback SET expires_at = now() - interval '1 second' WHERE item_id = $1",
      [ORE],
    );
    const [old] = await row<{ id: string }>('SELECT id FROM shops_buyback WHERE item_id = $1', [
      ORE,
    ]);
    expect(await refusal(reach.shops.buyBack(p.characterId, 'old', Number(old!.id)))).toBe('gone');
    await reach.shops.sweep();
    expect((await row('SELECT * FROM shops_buyback')).length).toBe(2);
    // At logout the rest is gone.
    p.client.close();
    await eventually(async () => (await row('SELECT * FROM shops_buyback')).length === 0);
    expect(reach.shops.openShop(p.characterId)).toBeUndefined();
  });
});

describe('the shopkeeper (B6.7)', () => {
  /** The NPC entity on map 1 once the player is there. */
  async function keeperFor(p: Player): Promise<number> {
    await ticksUntil(
      ts,
      () => reach.npcs.npcsIn(reach.world.field(1).id).length === 1,
      'the shopkeeper',
    );
    const entity = reach.npcs.npcsIn(reach.world.field(1).id)[0]!;
    void p;
    return entity;
  }

  it('opens the shop window when the player chooses the Shop button, and lists the entries', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    const keeper = await keeperFor(p);
    p.client.send(talkMessage, { entity: keeper });
    p.client.flush();
    await ticksUntil(ts, () => reach.npcs.talkingTo(p.characterId) !== undefined, 'talking');
    p.client.send(roleMessage, { entity: keeper, role: 'shop' });
    p.client.flush();
    await ticksUntil(ts, () => p.shop.current.open, 'the shop window');
    const s = p.shop.current;
    expect(s).toMatchObject({ shop: GENERAL, name: 'shops.name.general', buys: true });
    expect(s.entries.map((e) => e.id)).toEqual(Object.values(E).filter((id) => id <= E.swordTimer));
    const potion = s.entries.find((e) => e.id === E.potion)!;
    expect(potion).toMatchObject({
      item: POTION,
      price: 50,
      currency: 0,
      stock: 'unlimited',
      left: -1,
    });
    expect(s.entries.find((e) => e.id === E.potionForOre)).toMatchObject({ currency: ORE });
    expect(s.entries.find((e) => e.id === E.swordShared)).toMatchObject({
      stock: 'shared',
      left: 2,
    });
    expect(s.defs.get(POTION)!.name).toBe('');
    expect(reach.shops.openShop(p.characterId)).toBe(GENERAL);
  });

  it('buys through the client messages, and a fast double click buys once', async () => {
    ts = await start();
    const p = await shopper();
    await rich(p, 500);
    // The client holds the second click back itself, with the request pending.
    expect(p.shop.buy(E.potion, 1)).toBe(true);
    expect(p.shop.buy(E.potion, 1)).toBe(false);
    await until(() => p.shop.current.done?.kind === 'bought', 3000, 'the answer');
    expect(await have(p, POTION)).toBe(1);
    expect(p.shop.current.gold).toBe(450);
    // Even a client that sends twice (a changed one) cannot: the server's guard refuses.
    await pastGuard();
    p.client.send((await import('../src/messages.js')).buyMessage, {
      request: 'raw-1',
      entry: E.potion,
      quantity: 1,
    });
    p.client.send((await import('../src/messages.js')).buyMessage, {
      request: 'raw-2',
      entry: E.potion,
      quantity: 1,
    });
    p.client.flush();
    await until(() => p.shop.current.refused !== null, 3000, 'the refusal');
    expect(p.shop.current.refused!.messageKey).toBe('shops.error.too_fast');
    expect(await have(p, POTION)).toBe(2);
    // A refusal comes back as a string key with its parameters.
    await pastGuard();
    await reach.chars.gold.change(p.characterId, -(await gold(p)), 'test');
    expect(p.shop.buy(E.potion, 1)).toBe(true);
    await until(
      () => p.shop.current.refused?.messageKey === 'shops.error.not_enough_gold',
      3000,
      'gold',
    );
    expect(p.shop.current.refused!.params).toEqual({ amount: '50' });
    expect(p.shop.current.busy).toBe(false);
  });

  it('sells and buys back through the client', async () => {
    ts = await start();
    const p = await shopper();
    await give(p, POTION, 3);
    const [stack] = (await reach.inv.contents(p.characterId)).filter((i) => i.itemId === POTION);
    expect(p.shop.sell(stack!.tab, stack!.slot, 3)).toBe(true);
    await until(() => p.shop.current.done?.kind === 'sold', 3000, 'sold');
    expect(p.shop.current.gold).toBe(15);
    expect(p.shop.current.buyback).toHaveLength(1);
    expect(p.shop.buyBack(p.shop.current.buyback[0]!.id)).toBe(true);
    await until(() => p.shop.current.done?.kind === 'bought-back', 3000, 'bought back');
    expect(await have(p, POTION)).toBe(3);
    expect(p.shop.current.gold).toBe(0);
  });

  it('closes the window when the player walks away, and refuses a buy from far away', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    const keeper = await keeperFor(p);
    await rich(p);
    await reach.shops.open(p.characterId, GENERAL, keeper);
    await until(() => p.shop.current.open, 3000, 'the window');
    expect(await buy(p, 'r1', E.potion)).toMatchObject({ repeated: false });
    await pastGuard();
    // A step too far: past the talk range and the leave slack. The buy goes in at once, so the
    // buy's own check answers, before the reach job (every REACH_CHECK_MS) closes the window.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 400, KEEPER_SPOT.y);
    expect(await refusal(buy(p, 'r2', E.potion))).toBe('too_far');
    expect(await have(p, POTION)).toBe(1);
    await until(() => !p.shop.current.open, 3000, 'the window closed');
    // Back near, the player opens it again at the shopkeeper.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 30, KEEPER_SPOT.y);
    await reach.shops.open(p.characterId, GENERAL, keeper);
    expect(await buy(p, 'r3', E.potion)).toMatchObject({ repeated: false });
    // The reach check also closes it on its own, without a request.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 400, KEEPER_SPOT.y);
    reach.shops.checkReach();
    expect(reach.shops.openShop(p.characterId)).toBeUndefined();
    await until(() => !p.shop.current.open, 3000, 'closed again');
  });

  it('opens a shop for an event with the open shop command', async () => {
    ts = await start();
    const p = await join(ts, 'ana@example.com', clients);
    const out = await ts.server.executeCommand(
      'shops.open',
      { shop: GENERAL },
      {
        kind: 'script',
        roles: [],
        script: { characterId: p.characterId, source: 'event:7' } as never,
      },
    );
    expect(out).toMatchObject({ ok: true });
    await until(() => p.shop.current.open, 3000, 'the window');
    expect(
      await ts.server.executeCommand('shops.open', { shop: 99, character: p.characterId }),
    ).toEqual({
      ok: false,
      error: 'That shop does not exist.',
    });
  });

  it('keeps a purchase whole when the player leaves in the middle of it', async () => {
    ts = await start();
    await noGrace();
    const p = await shopper();
    await rich(p, 1000);
    const id = p.characterId;
    const buying = buy(p, 'r1', E.sword, 1).catch((e: unknown) => e);
    p.client.close();
    const result = await buying;
    void result;
    await pause(300);
    // Either the whole purchase happened or none of it: gold and sword agree.
    const swords = await reach.inv.count(id, SWORD);
    const spent = 1000 - (await reach.chars.gold.balance(id));
    expect(spent).toBe(swords * 500);
    expect(await row("SELECT * FROM shops_requests WHERE request = 'r1'")).toHaveLength(swords);
    expect(ts.logs.filter((l) => l.level === 'error')).toEqual([]);
  });
});

describe('publish checks (B6.7)', () => {
  it('points out a bad shop, item, payment, grade, condition and shop role', async () => {
    const rows = content();
    const bad = (r: Record<string, unknown>) =>
      rows.push([rows.find(([d]) => d.id === 'shops.entry')![0], r]);
    bad({ id: 50, shop: 9, item: 999, currency: 'item', currency_item: 0 });
    bad({
      id: 51,
      shop: GENERAL,
      item: POTION,
      grade: 'nope',
      conditions: { condition: 'no.such' },
    });
    bad({
      id: 52,
      shop: GENERAL,
      item: POTION,
      stock_kind: 'player',
      stock_limit: 2,
      restock: 'timer',
      restock_minutes: 5,
    });
    rows.push([
      rows.find(([d]) => d.id === 'npcs.npc')![0],
      { id: 2, name: 'x', roles: [{ role: 'shop', params: { shop: '77' } }] },
    ]);
    const { resetDatabase } = await import('../../../tests/support/db.js');
    await resetDatabase();
    const { testServer } = await import('../../../tests/support/server.js');
    const { MODULES } = await import('./support.js');
    ts = testServer(MODULES);
    await ts.server.start();
    for (const [def, r] of rows) {
      await ts.server.content.saveDraft(def, def.schema.parse(r) as never, { author: 'test' });
    }
    const result = await ts.server.content.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error').map((i) => i.message);
    expect(errors).toEqual(
      expect.arrayContaining([
        'shop 9 does not exist',
        'item 999 does not exist',
        'currency_item names no item, but the currency is an item',
        'grade nope does not exist',
        expect.stringContaining('no.such'),
        'stock for each player comes back at the daily reset, not on a timer',
        'roles: shop 77 does not exist',
      ]),
    );
  });
});
