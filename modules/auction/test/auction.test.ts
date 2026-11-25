import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import trade from '@mmorpg/module-trade';
import auction, { type AuctionApi } from '../src/index.js';
import { BOUND, character, content, MODULES, ORE, SWORD } from '../../mail/test/support.js';
import { parseRow } from '../../trade/test/rows.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The auction house (B7.10): listing takes the fee and moves the stack into escrow; buying under a
 * row lock pays the seller by mail less the gold tax and mails the item to the buyer; unsold and
 * taken-down stacks come back by mail; the listing places and their expansion; the price history.
 */

let ts: TestServer;
let api: AuctionApi;
let chars: CharactersApi;
let inv: InventoryApi;

const probe = defineModule({
  manifest: {
    id: 'auction-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { auction: '^0.1.0', characters: '^0.1.0', inventory: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<AuctionApi>('auction')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
  },
});

let seller: number;
let buyer: number;

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, trade, auction, probe]);
  await ts.server.start();
  for (const [def, row] of content()) {
    await ts.server.content.saveDraft(def, parseRow(def, row), { author: 'test' });
  }
  const r = await ts.server.content.publish({ author: 'test' });
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  // Two characters do for every test (sign-up has a rate limit).
  seller = (await character(ts, 'seller@example.com')).id;
  buyer = (await character(ts, 'buyer@example.com')).id;
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
});

beforeEach(async () => {
  await ts.server.settings.set('trade', { goldTax: 2.5 });
  await ts.server.settings.set('auction', { slots: 10, feePercent: 1, minFee: 10 });
  await ts.server.db.query('DELETE FROM auction_listings');
  await ts.server.db.query('DELETE FROM auction_slots');
  for (const id of [seller, buyer]) {
    await ts.server.db.query('UPDATE characters SET gold = 0 WHERE id = $1', [id]);
    await api.opened(id);
  }
});

const gold = async (id: number) =>
  Number(
    (
      await ts.server.db.query<{ gold: string }>('SELECT gold FROM characters WHERE id = $1', [id])
    )[0]!.gold,
  );
const placeOf = async (id: number, item: number) =>
  (await inv.contents(id)).find((i) => i.place === 'bag' && i.itemId === item)!;
const mails = (id: number) =>
  ts.server.db.query<{ subject: string; gold: number; items: number }>(
    `SELECT m.subject, m.gold::int AS gold, (SELECT count(*) FROM mail_attachments a WHERE a.message_id = m.id)::int AS items
       FROM mail_messages m WHERE m.character_id = $1 AND m.subject LIKE 'auction.%' ORDER BY m.id`,
    [id],
  );
const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return 'ok';
};

describe('auction (B7.10)', () => {
  it('lists into escrow for a fee, sells to a buyer, pays the seller by mail less the tax', async () => {
    await inv.add(seller, [{ item: SWORD }], { reason: 'test' });
    await chars.gold.change(seller, 100, 'test');
    const at = await placeOf(seller, SWORD);
    const id = await api.list(seller, at.tab, at.slot, 1, 2000);
    // The fee: 1% of 2,000 is 20; the sword left the bag.
    expect(await gold(seller)).toBe(80);
    expect(await inv.count(seller, SWORD)).toBe(0);

    await chars.gold.change(buyer, 5000, 'test');
    expect(await fail(api.buy(seller, id))).toBe('own');
    await api.buy(buyer, id);
    expect(await gold(buyer)).toBe(3000);
    expect(await mails(buyer)).toEqual([
      { subject: 'auction.mail.won.subject', gold: 0, items: 1 },
    ]);
    // 2.5% of 2,000 is 50: the seller gets 1,950 by mail.
    expect(await mails(seller)).toEqual([
      { subject: 'auction.mail.sold.subject', gold: 1950, items: 0 },
    ]);
    // A second buyer finds it gone.
    expect(await fail(api.buy(buyer, id))).toBe('gone');
  });

  it('refuses bound and untradable items, bad prices, and a buyer without the gold', async () => {
    await inv.add(seller, [{ item: BOUND }, { item: ORE, quantity: 5 }], { reason: 'test' });
    const bound = await placeOf(seller, BOUND);
    expect(await fail(api.list(seller, bound.tab, bound.slot, 1, 100))).toBe('bad_item');
    const ore = await placeOf(seller, ORE);
    expect(await fail(api.list(seller, ore.tab, ore.slot, 1, 0))).toBe('bad_price');
    expect(await fail(api.list(seller, ore.tab, ore.slot, 9, 100))).toBe('bad_quantity');
    // Not enough for the fee: nothing moves.
    expect(await fail(api.list(seller, ore.tab, ore.slot, 2, 100))).toBe('not_enough_gold');
    expect(await inv.count(seller, ORE)).toBe(5);
  });

  it('holds to the listing places, and an expansion adds more', async () => {
    await ts.server.settings.set('auction', { slots: 1, minFee: 0, feePercent: 0 });
    await inv.add(seller, [{ item: SWORD }, { item: SWORD }], { reason: 'test' });
    const bag = (await inv.contents(seller)).filter((i) => i.place === 'bag' && i.itemId === SWORD);
    await api.list(seller, bag[0]!.tab, bag[0]!.slot, 1, 10);
    expect(await fail(api.list(seller, bag[1]!.tab, bag[1]!.slot, 1, 10))).toBe('full');
    await api.expand(seller, 1);
    expect(await api.slotsOf(seller)).toBe(2);
    expect(await api.list(seller, bag[1]!.tab, bag[1]!.slot, 1, 10)).toBeGreaterThan(0);
  });

  it('mails a taken-down or expired stack back, fee kept, and keeps the price history', async () => {
    await ts.server.settings.set('auction', { minFee: 0, feePercent: 0 });
    await inv.add(seller, [{ item: ORE, quantity: 10 }], { reason: 'test' });
    const ore = await placeOf(seller, ORE);
    const a = await api.list(seller, ore.tab, ore.slot, 3, 30);
    const b = await api.list(seller, ore.tab, ore.slot, 3, 60);
    expect(await fail(api.cancel(buyer, a))).toBe('not_yours');
    await api.cancel(seller, a);
    await ts.server.db.query(
      "UPDATE auction_listings SET ends_at = now() - interval '1 second' WHERE id = $1",
      [b],
    );
    await api.sweep();
    expect(
      (await mails(seller)).filter((m) => m.items > 0).map((m) => [m.subject, m.items]),
    ).toEqual([
      ['auction.mail.cancelled.subject', 1],
      ['auction.mail.expired.subject', 1],
    ]);
    const c = await api.list(seller, ore.tab, ore.slot, 4, 40);
    await chars.gold.change(buyer, 40, 'test');
    await api.buy(buyer, c);
    const [h] = await ts.server.db.query<{ unit_price: string }>(
      'SELECT unit_price FROM auction_sales WHERE item_id = $1',
      [ORE],
    );
    expect(Number(h!.unit_price)).toBe(10);
  });

  it('keeps rolled stats, grade, scroll upgrades and the instance through escrow to the buyer', async () => {
    await ts.server.settings.set('auction', { minFee: 0, feePercent: 0 });
    const stats = [{ stat: 'attack', value: 21 }];
    await inv.add(
      seller,
      [{ item: SWORD, grade: 'rare', stats, upgradeSlots: 5, upgrades: 2 }] as never,
      { reason: 'test' },
    );
    const at = await placeOf(seller, SWORD);
    const id = await api.list(seller, at.tab, at.slot, 1, 10);
    await chars.gold.change(buyer, 10, 'test');
    await api.buy(buyer, id);
    const [a] = await ts.server.db.query<{ stack: Record<string, unknown> }>(
      `SELECT a.stack FROM mail_attachments a JOIN mail_messages m ON m.id = a.message_id
        WHERE m.character_id = $1 AND m.subject = 'auction.mail.won.subject' ORDER BY m.id DESC LIMIT 1`,
      [buyer],
    );
    expect(a!.stack).toMatchObject({
      item: SWORD,
      grade: 'rare',
      stats,
      upgradeSlots: 5,
      upgrades: 2,
      instanceId: at.id,
    });
  });

  it('needs the auctioneer for listing and buying, not for taking down', async () => {
    await ts.server.settings.set('auction', { minFee: 0, feePercent: 0 });
    await inv.add(seller, [{ item: SWORD }], { reason: 'test' });
    const at = await placeOf(seller, SWORD);
    const id = await api.list(seller, at.tab, at.slot, 1, 10);
    api.closed(seller);
    api.closed(buyer);
    expect(await fail(api.buy(buyer, id))).toBe('closed');
    await api.cancel(seller, id);
  });
});
