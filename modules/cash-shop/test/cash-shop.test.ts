import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow, type ContentTypeDef } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { creationOptions } from '@mmorpg/module-characters';
import cashShop, { type CashApi } from '../src/index.js';
import { boxes, entries, stylers } from '../src/content.js';
import { boxOdds, oneIn, stylerOdds } from '../src/odds.js';
import { character, content, MODULES, ORE, POTION, SWORD } from '../../mail/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The cash shop (B7.11): the wallet and its ledger, buying into the locker (bonus first, paid for
 * gifts), limits and the request id, random-colour costumes rolled at purchase and boxes opened
 * from the bag by the shown odds, gifts across accounts, coupon codes, the locker both ways, and a
 * refund that locks the shop.
 */

let ts: TestServer;
let api: CashApi;
let chars: CharactersApi;
let inv: InventoryApi;

const probe = defineModule({
  manifest: {
    id: 'cash-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { 'cash-shop': '^0.1.0', characters: '^0.1.0', inventory: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<CashApi>('cash-shop')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
  },
});

const HAT_RED = 21;
const HAT_NAVY = 22;
const HAT_GOLD = 23;
const HAT = 20;
const BOX = 30;
const STYLER = 40;
const ROYAL = 41;
const DYE = 50;
const DYE_NAVY = 51;
const HAIRS = ['h1', 'h2', 'h3', 'h4', 'h5', 'r1', 'r2'];

type Row = [ContentTypeDef, Record<string, unknown>];
const rows: Row[] = [
  [itemDefs, { id: HAT, kind: 'misc' }],
  [itemDefs, { id: HAT_RED, kind: 'misc' }],
  [itemDefs, { id: HAT_NAVY, kind: 'misc' }],
  [itemDefs, { id: HAT_GOLD, kind: 'misc' }],
  [useDefs, { key: 'box', effects: [{ type: 'cash-shop.open-box', params: {} }] }],
  [itemDefs, { id: BOX, kind: 'consumable', use: 'box', max_stack: 10 }],
  // A hat with a random colour, gold rare; and a box of hats.
  [
    boxes,
    {
      item: HAT,
      open_on_buy: true,
      prizes: [
        { item: HAT_RED, colour: 'red' },
        { item: HAT_NAVY, colour: 'navy' },
        { item: HAT_GOLD, colour: 'gold', rare: true },
      ],
    },
  ],
  [boxes, { item: BOX, prizes: [{ item: SWORD }, { item: ORE, rare: true }] }],
  ...HAIRS.map((key): Row => [creationOptions, { key, category: 'hair' }]),
  [useDefs, { key: 'styler', effects: [{ type: 'cash-shop.styler', params: {} }] }],
  [useDefs, { key: 'royal', effects: [{ type: 'cash-shop.choose-look', params: {} }] }],
  [useDefs, { key: 'dye', effects: [{ type: 'cash-shop.dye', params: {} }] }],
  [useDefs, { key: 'dye_navy', effects: [{ type: 'cash-shop.dye', params: { colour: 'navy' } }] }],
  [itemDefs, { id: STYLER, kind: 'consumable', use: 'styler' }],
  [itemDefs, { id: ROYAL, kind: 'consumable', use: 'royal' }],
  [itemDefs, { id: DYE, kind: 'consumable', use: 'dye' }],
  [itemDefs, { id: DYE_NAVY, kind: 'consumable', use: 'dye_navy' }],
  [
    stylers,
    {
      item: STYLER,
      category: 'hair',
      looks: [
        { key: 'h1' },
        { key: 'h2' },
        { key: 'h3' },
        { key: 'h4' },
        { key: 'h5', rare: true },
      ],
    },
  ],
  [
    stylers,
    { item: ROYAL, kind: 'royal', category: 'hair', looks: [{ key: 'r1' }, { key: 'r2' }] },
  ],
  [entries, { id: 1, tab: 'use', item: POTION, quantity: 5, price: 300 }],
  [entries, { id: 2, tab: 'boxes', item: HAT, price: 2000 }],
  [entries, { id: 3, tab: 'boxes', item: BOX, price: 2000, limit_ever: 1 }],
  [
    entries,
    {
      id: 4,
      tab: 'package',
      name: 'cash-shop.ui.title',
      items: [
        { item: POTION, quantity: 2 },
        { item: ORE, quantity: 3 },
      ],
      price: 500,
      sale_price: 400,
      sale_from: '2020-01-01T00:00:00Z',
      sale_to: '2999-01-01T00:00:00Z',
    },
  ],
];

let a: { id: number; account: number };
let b: { id: number; account: number; name: string };

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, cashShop, probe]);
  await ts.server.start();
  for (const [def, row] of [...content(), ...rows]) {
    await ts.server.content.saveDraft(def, def.schema.parse(row) as ContentRow<typeof def>, {
      author: 'test',
    });
  }
  const r = await ts.server.content.publish({ author: 'test' });
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('cash-shop', { verifiedOnly: false, buying: true });
  const ca = await character(ts, 'casha@example.com');
  const cb = await character(ts, 'cashb@example.com');
  a = { id: ca.id, account: await chars.service.accountOf(ca.id) };
  b = { id: cb.id, account: await chars.service.accountOf(cb.id), name: cb.name };
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
});

beforeEach(async () => {
  for (const t of [
    'cash_shop_wallets',
    'cash_shop_ledger',
    'cash_shop_locker',
    'cash_shop_rolls',
    'cash_shop_codes',
    'cash_shop_code_uses',
    'cash_shop_code_tries',
  ]) {
    await ts.server.db.query(`DELETE FROM ${t}`);
  }
});

const locker = (account: number) =>
  ts.server.db.query<{ id: string; stack: { item: number; quantity?: number } }>(
    'SELECT id, stack FROM cash_shop_locker WHERE account_id = $1 ORDER BY id',
    [account],
  );
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return 'ok';
};

describe('odds (B7.11f, B7.11g)', () => {
  it('gives a rare prize half the chance, adds up to 1, and a styler never the current look', () => {
    const o = boxOdds([
      { key: 'a', rare: false },
      { key: 'b', rare: false },
      { key: 'c', rare: true },
    ]);
    expect(o.map((x) => x.chance)).toEqual([0.4, 0.4, 0.2]);
    expect(oneIn(0.2)).toBe('5');
    const s = stylerOdds(
      ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, rare: key === 'e' })),
      'a',
    );
    expect(s.map((x) => x.key)).toEqual(['b', 'c', 'd', 'e']);
    expect(s.find((x) => x.key === 'e')!.chance).toBeCloseTo(0.1);
    expect(s.reduce((n, x) => n + x.chance, 0)).toBeCloseTo(1);
  });
});

describe('the cash shop (B7.11)', () => {
  it('buys with bonus first into the locker, once per request, and moves it to the bag', async () => {
    await api.grant(a.account, 1000, 'bonus', 'test');
    await api.grant(a.account, 1000, 'paid', 'test');
    await api.buy(a.id, 'r1', 1);
    await api.buy(a.id, 'r1', 1); // the same press again: nothing more
    expect(await api.wallet(a.account)).toMatchObject({ paid: 1000, bonus: 700 });
    const [row] = await locker(a.account);
    expect(row!.stack).toMatchObject({ item: POTION, quantity: 5 });
    await api.take(a.id, 't1', Number(row!.id));
    expect(await inv.count(a.id, POTION)).toBe(5);
    expect(await locker(a.account)).toEqual([]);
    // A package on sale: 400, and both its items.
    await api.buy(a.id, 'r2', 4);
    expect((await api.wallet(a.account)).bonus).toBe(300);
    expect((await locker(a.account)).map((r) => r.stack.item)).toEqual([POTION, ORE]);
  });

  it('rolls a random-colour costume at the purchase and logs the roll', async () => {
    await api.grant(a.account, 10_000, 'paid', 'test');
    for (let n = 0; n < 4; n++) await api.buy(a.id, `hat${n}`, 2);
    const got = (await locker(a.account)).map((r) => r.stack.item);
    expect(got).toHaveLength(4);
    for (const g of got) expect([HAT_RED, HAT_NAVY, HAT_GOLD]).toContain(g);
    const rolls = await ts.server.db.query('SELECT 1 FROM cash_shop_rolls WHERE source = $1', [
      HAT,
    ]);
    expect(rolls).toHaveLength(4);
  });

  it('holds to limits and balances, and opens a box from the bag', async () => {
    expect(await code(api.buy(a.id, 'x', 3))).toBe('not_enough');
    await api.grant(a.account, 5000, 'paid', 'test');
    await api.buy(a.id, 'x', 3);
    expect(await code(api.buy(a.id, 'y', 3))).toBe('limit');
    const [row] = await locker(a.account);
    await api.take(a.id, 'tb', Number(row!.id));
    const swords = await inv.count(a.id, SWORD);
    const ore = await inv.count(a.id, ORE);
    // The box's effect, as a use from the bag runs it (in the use's transaction).
    await ts.server.db.transaction((tx) => api.openBox(a.id, BOX, tx));
    await inv.remove(a.id, BOX, 1, { reason: 'test' });
    expect((await inv.count(a.id, SWORD)) - swords + ((await inv.count(a.id, ORE)) - ore)).toBe(1);
    expect(
      (await ts.server.db.query('SELECT 1 FROM cash_shop_rolls WHERE source = $1', [BOX])).length,
    ).toBe(1);
    expect(await inv.count(a.id, BOX)).toBe(0);
  });

  it('sends a gift with paid currency to another account, never to its own', async () => {
    await api.grant(a.account, 1000, 'bonus', 'test');
    expect(await code(api.buy(a.id, 'g1', 1, { to: b.name, note: 'hi' }))).toBe('not_enough');
    await api.grant(a.account, 1000, 'paid', 'test');
    await api.buy(a.id, 'g2', 1, { to: b.name, note: 'hi' });
    expect(await api.wallet(a.account)).toMatchObject({ paid: 700, bonus: 1000 });
    expect((await locker(b.account)).map((r) => r.stack.item)).toEqual([POTION]);
    const me = (await chars.service.get(a.id))!.name;
    expect(await code(api.buy(a.id, 'g3', 1, { to: me, note: '' }))).toBe('gift_self');
  });

  it('redeems a code once per account, and counts wrong tries', async () => {
    const [c] = await api.makeCodes({
      batch: 'launch',
      count: 1,
      uses: 2,
      bonus: 500,
      items: [{ item: ORE, quantity: 2 }],
    });
    await api.redeem(a.id, c!.toLowerCase());
    expect((await api.wallet(a.account)).bonus).toBe(500);
    expect((await locker(a.account)).map((r) => r.stack)).toEqual([{ item: ORE, quantity: 2 }]);
    expect(await code(api.redeem(a.id, c!))).toBe('code_used');
    await ts.server.settings.set('cash-shop', { verifiedOnly: false, buying: true, codeTries: 2 });
    expect(await code(api.redeem(a.id, 'NOPE'))).toBe('code');
    expect(await code(api.redeem(a.id, 'NOPE2'))).toBe('code');
    expect(await code(api.redeem(a.id, c!))).toBe('code_tries');
    await ts.server.settings.set('cash-shop', { verifiedOnly: false, buying: true, codeTries: 5 });
  });

  it('puts a shop item back, and a refund below zero locks the shop', async () => {
    await inv.add(a.id, [{ item: POTION, quantity: 3 }], { reason: 'test' });
    const p = (await inv.contents(a.id)).find((i) => i.place === 'bag' && i.itemId === POTION)!;
    await api.put(a.id, p.tab, p.slot);
    expect((await locker(a.account)).length).toBe(1);
    await ts.server.db.transaction((tx) =>
      api.record(tx, { accountId: a.account, kind: 'refund', paid: -100 }),
    );
    expect(await api.wallet(a.account)).toMatchObject({ paid: -100, locked: true });
    await api.grant(a.account, 5000, 'bonus', 'test');
    expect(await code(api.buy(a.id, 'z', 1))).toBe('locked');
  });

  it('styles at random (never the current look), lets a Royal styler choose, and dyes at the dyer', async () => {
    await chars.service
      .changeAppearance(a.id, { hair: 'h1' }, { actor: 'test', categories: ['hair'] })
      .catch(() => {}); // already h1
    for (let n = 0; n < 5; n++) {
      const before = (await chars.service.appearance(a.id)).hair;
      await api.style(a.id, STYLER, {});
      const after = (await chars.service.appearance(a.id)).hair;
      expect(after).not.toBe(before);
      expect(['h1', 'h2', 'h3', 'h4', 'h5']).toContain(after);
    }
    expect(api.choicesFor(ROYAL)).toEqual({ category: 'hair', keys: ['r1', 'r2'] });
    expect(await code(api.chooseLook(a.id, ROYAL, 'h2'))).toBe('choice');
    await api.chooseLook(a.id, ROYAL, 'r2');
    expect((await chars.service.appearance(a.id)).hair).toBe('r2');

    // The dyer: a red hat becomes navy with the navy ticket; the ticket is used up.
    await inv.add(a.id, [{ item: HAT_RED }, { item: DYE_NAVY }, { item: DYE }], { reason: 'test' });
    const at = async (item: number) => {
      const i = (await inv.contents(a.id)).find((x) => x.place === 'bag' && x.itemId === item)!;
      return { tab: i.tab, slot: i.slot };
    };
    expect(await code(api.dye(a.id, 'd0', await at(HAT_RED), await at(DYE_NAVY)))).toBe('closed');
    api.openDye(a.id);
    await api.dye(a.id, 'd1', await at(HAT_RED), await at(DYE_NAVY));
    expect(await inv.count(a.id, HAT_NAVY)).toBe(1);
    expect(await inv.count(a.id, DYE_NAVY)).toBe(0);
    // The random ticket: any other colour.
    await api.dye(a.id, 'd2', await at(HAT_NAVY), await at(DYE));
    expect((await inv.count(a.id, HAT_RED)) + (await inv.count(a.id, HAT_GOLD))).toBe(1);
    api.closeDye(a.id);
  });
});
