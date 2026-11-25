import { afterEach, describe, expect, it } from 'vitest';
import type { ContentTypeDef } from '@mmorpg/sdk';
import { itemDefs, tokens, useDefs } from '@mmorpg/module-items';
import {
  content,
  KEEPSAKE,
  MODULES,
  newCharacter,
  probe,
  refusal,
  RING,
  rows,
  start,
  stored,
  type Reach,
} from './support.js';
import type { TestServer } from '../../../tests/support/server.js';

/** Polls an async condition until it holds. */
async function untilAsync(cond: () => Promise<boolean>, what: string): Promise<void> {
  const start = performance.now();
  while (!(await cond())) {
    if (performance.now() - start > 5000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * Item services (B6.3b): expiring items, one-of-a-kind items, account-bound items and
 * tokens with caps.
 */

const LANTERN = 30; // expires 1 hour after it is got; stacks of 10
const RENTAL_RING = 31; // worn gear that expires 1 second after it is got
const MASK = 32; // expires on a date far away
const OLD_TICKET = 33; // expired on a date long past
const CROWN = 34; // one of a kind
const PASSPORT = 35; // bound to the account when got
const TOTEM = 36; // bound to the character when got
const SPARK = 37; // expires 1 second after it is got
const HONOR_BOX = 38; // a use that gives 70 honor
const WARD_RING = 39; // worn gear that binds to the account when worn

let ts: TestServer;
let r: Reach;

afterEach(async () => {
  await ts.server.stop();
});

function services(): [ContentTypeDef, Record<string, unknown>][] {
  const item = (row: Record<string, unknown>): [ContentTypeDef, Record<string, unknown>] => [
    itemDefs,
    row,
  ];
  return [
    ...content(),
    item({ id: LANTERN, kind: 'misc', max_stack: 10, expires_after_s: 3600 }),
    item({
      id: RENTAL_RING,
      kind: 'equipment',
      equip_type: 'ring',
      stats: [{ stat: 'attack', base: 5 }],
      expires_after_s: 1,
    }),
    item({ id: MASK, kind: 'misc', expires_at: '2099-01-01T00:00:00Z' }),
    item({ id: OLD_TICKET, kind: 'misc', expires_at: '2000-01-01T00:00:00Z' }),
    item({ id: CROWN, kind: 'misc', one_of_a_kind: true }),
    item({
      id: PASSPORT,
      kind: 'misc',
      bound_on_pickup: true,
      bind_to: 'account',
      tradable: false,
      auctionable: false,
    }),
    item({
      id: TOTEM,
      kind: 'misc',
      bound_on_pickup: true,
      tradable: false,
      auctionable: false,
      storage: 'character',
    }),
    item({ id: SPARK, kind: 'misc', expires_after_s: 1 }),
    item({ id: HONOR_BOX, kind: 'consumable', use: 'honor_box' }),
    item({
      id: WARD_RING,
      kind: 'equipment',
      equip_type: 'ring',
      bound_on_equip: true,
      bind_to: 'account',
      tradable: false,
      auctionable: false,
    }),
    [
      useDefs,
      {
        key: 'honor_box',
        effects: [{ type: 'inventory.token', params: { token: 'honor', amount: 70 } }],
      },
    ],
    [tokens, { key: 'honor', name: 'Honor', cap: 100, source: 'Won in battle' }],
    [tokens, { key: 'tickets', name: 'Tickets' }],
  ];
}

const boot = async () => {
  ts = await start([...MODULES, probe((x) => (r = x))], services());
};

const sql = <T>(text: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(text, params);

/** Makes what a character holds of an item run out now, as if its time passed. */
const runOut = (item: number) =>
  sql("UPDATE inventory_items SET expires_at = now() - interval '1 second' WHERE item_id = $1", [
    item,
  ]);

const ledgerOf = (item: number) =>
  sql<{ reason: string; from_owner: string; to_owner: string; quantity: number }>(
    'SELECT reason, from_owner, to_owner, quantity FROM inventory_ledger WHERE item_id = $1 ORDER BY id',
    [item],
  );

describe('expiring items (B6.3b)', () => {
  it('stamps the time on the item when it is got, from its definition', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const before = Date.now();
    const lantern = (await r.inv.add(id, [{ item: LANTERN }], { reason: 'test' })).value![0]!;
    // After a time from getting it: one hour on.
    expect(lantern.expiresAt).toBeGreaterThanOrEqual(before + 3_600_000);
    expect(lantern.expiresAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
    // At a date: that date, for everyone.
    const mask = (await r.inv.add(id, [{ item: MASK }], { reason: 'test' })).value![0]!;
    expect(mask.expiresAt).toBe(Date.parse('2099-01-01T00:00:00Z'));
    // An item without a time never expires.
    const rock = (await r.inv.add(id, [{ item: KEEPSAKE }], { reason: 'test' })).value![0]!;
    expect(rock.expiresAt).toBeNull();
    const [row] = await sql<{ expires_at: Date }>(
      'SELECT expires_at FROM inventory_items WHERE instance_id = $1',
      [lantern.id],
    );
    expect(row!.expires_at.getTime()).toBe(lantern.expiresAt);
  });

  it('refuses to hand out an item whose date has passed', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    expect(await refusal(r.inv.add(id, [{ item: OLD_TICKET }], { reason: 'test' }))).toBe(
      'expired',
    );
    expect(await rows(ts, id)).toHaveLength(0);
  });

  it('carries its time into storage and out of it to another character', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    const got = (await r.inv.add(ana.id, [{ item: LANTERN }], { reason: 'test' })).value![0]!;
    await r.inv.storage.deposit(ana.id, got.tab, got.slot, 1);
    const stored1 = (await r.inv.storage.contents(ana.id)).items[0]!;
    expect(stored1.expiresAt).toBe(got.expiresAt);
    await r.inv.storage.withdraw(alt.id, 0, 1);
    expect((await r.inv.contents(alt.id))[0]!.expiresAt).toBe(got.expiresAt);
  });

  it('merges stacks only when they go at the same moment', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: LANTERN, quantity: 3 }], { reason: 'test' });
    await new Promise((res) => setTimeout(res, 5));
    // A little later it goes a little later: a stack of its own.
    await r.inv.add(id, [{ item: LANTERN, quantity: 2 }], { reason: 'test' });
    expect((await r.inv.contents(id)).map((i) => i.quantity).sort()).toEqual([2, 3]);
    // The same item stamped with the same time (mail brings the time along) merges.
    const first = (await r.inv.contents(id))[0]!;
    await r.inv.add(id, [{ item: LANTERN, quantity: 1, expiresAt: first.expiresAt }], {
      reason: 'test',
    });
    expect((await r.inv.contents(id)).map((i) => i.quantity).sort()).toEqual([2, 4]);
    // A split keeps the time on both halves.
    const stack = (await r.inv.contents(id)).find((i) => i.quantity === 4)!;
    await r.inv.split(id, stack.tab, stack.slot, 1, undefined);
    const times = (await r.inv.contents(id)).filter((i) => i.id === stack.id || i.quantity === 1);
    expect(new Set(times.map((i) => i.expiresAt)).size).toBe(1);
  });

  it('removes an expired item from a bag on the sweep, with the ledger and the stack’s count', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: LANTERN, quantity: 4 }], { reason: 'test' });
    await r.inv.add(id, [{ item: KEEPSAKE }], { reason: 'test' });
    expect(await r.inv.sweepExpired()).toBe(0);
    expect(await stored(ts, id, LANTERN)).toBe(4);
    await runOut(LANTERN);
    expect(await r.inv.sweepExpired()).toBe(1);
    expect(await stored(ts, id, LANTERN)).toBe(0);
    // Only what ran out went.
    expect(await stored(ts, id, KEEPSAKE)).toBe(1);
    expect(await ledgerOf(LANTERN)).toEqual([
      expect.objectContaining({ reason: 'test', from_owner: 'made' }),
      { reason: 'expired', from_owner: `character:${id}`, to_owner: 'gone', quantity: 4 },
    ]);
    expect(await r.inv.count(id, LANTERN)).toBe(0);
  });

  it('lets no operation see an expired item before the sweep comes', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const lantern = (await r.inv.add(id, [{ item: LANTERN, quantity: 2 }], { reason: 'test' }))
      .value![0]!;
    await runOut(LANTERN);
    // The move meets an empty slot, not the item; the row is cleared right after.
    expect(await refusal(r.inv.move(id, lantern.tab, lantern.slot, 5))).toBe('empty');
    await untilAsync(async () => (await rows(ts, id)).length === 0, 'row cleared');
    // Taking it out meets nothing either.
    await r.inv.add(id, [{ item: LANTERN }], { reason: 'test' });
    await runOut(LANTERN);
    expect(await refusal(r.inv.remove(id, LANTERN, 1, { reason: 'test' }))).toBe('not_enough');
    await untilAsync(async () => (await rows(ts, id)).length === 0, 'row cleared');
  });

  it('takes an expired item from the body: the stats go off and the slot is free', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const ring = (await r.inv.add(id, [{ item: RENTAL_RING }], { reason: 'test' })).value![0]!;
    await r.inv.equip(id, ring.tab, ring.slot, undefined);
    expect(r.chars.stats.value(id, 'attack')).toBe(5);
    expect(Object.keys(await r.inv.worn(id))).toHaveLength(1);
    // Its second runs out: the timer of the loaded bag takes it off the body on time.
    await untilAsync(async () => Object.keys(await r.inv.worn(id)).length === 0, 'ring gone');
    expect(r.chars.stats.value(id, 'attack')).toBe(0);
    expect(await rows(ts, id)).toHaveLength(0);
    const lines = await ledgerOf(RENTAL_RING);
    expect(lines.at(-1)).toMatchObject({ reason: 'expired', to_owner: 'gone' });
    // The slot is free for another ring.
    const other = (await r.inv.add(id, [{ item: RING }], { reason: 'test' })).value![0]!;
    await r.inv.equip(id, other.tab, other.slot, undefined);
    expect(Object.keys(await r.inv.worn(id))).toHaveLength(1);
  });

  it('takes an expired item out of storage, shared or not, so it cannot be withdrawn', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    const got = (await r.inv.add(ana.id, [{ item: LANTERN, quantity: 3 }], { reason: 'test' }))
      .value![0]!;
    await r.inv.storage.deposit(ana.id, got.tab, got.slot, 3);
    expect((await r.inv.storage.contents(alt.id)).items).toHaveLength(1);
    await runOut(LANTERN);
    // A look at the storage already leaves it out; the sweep clears the row.
    expect((await r.inv.storage.contents(alt.id)).items).toHaveLength(0);
    expect(await refusal(r.inv.storage.withdraw(alt.id, 0, 3))).toBe('empty');
    await r.inv.sweepExpired();
    expect(await sql('SELECT 1 FROM inventory_items WHERE item_id = $1', [LANTERN])).toHaveLength(
      0,
    );
    const lines = await ledgerOf(LANTERN);
    expect(lines.filter((l) => l.reason === 'expired')).toHaveLength(1);
    expect(lines.find((l) => l.reason === 'expired')).toMatchObject({
      from_owner: expect.stringMatching(/^storage:account:/),
      to_owner: 'gone',
      quantity: 3,
    });
  });

  it('clears the items of a character who is away on the sweep, without anyone asking', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: SPARK }], { reason: 'test' });
    await runOut(SPARK);
    await r.inv.sweepExpired();
    expect(await rows(ts, id)).toHaveLength(0);
  });
});

describe('one-of-a-kind items (B6.3b)', () => {
  it('lets a character hold one only: a second, or two at once, is refused', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.add(id, [{ item: CROWN }], { reason: 'test' });
    expect(await refusal(r.inv.add(id, [{ item: CROWN }], { reason: 'test' }))).toBe('unique_held');
    expect(await refusal(r.inv.add(id, [{ item: CROWN, quantity: 2 }], { reason: 'test' }))).toBe(
      'unique_held',
    );
    // Two in one call is a second as well, and nothing of that call is kept.
    const bo = await newCharacter(ts, 'bo@example.com', 'Bob');
    expect(
      await refusal(r.inv.add(bo.id, [{ item: CROWN }, { item: CROWN }], { reason: 'test' })),
    ).toBe('unique_held');
    expect(await rows(ts, bo.id)).toHaveLength(0);
    expect(await stored(ts, id, CROWN)).toBe(1);
  });

  it('lets only one of two racing gives through', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const done = await Promise.allSettled(
      Array.from({ length: 5 }, (_, n) =>
        r.inv.add(id, [{ item: CROWN }], { reason: 'test', request: `race-${n}` }),
      ),
    );
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
    expect(await stored(ts, id, CROWN)).toBe(1);
  });

  it('counts storage as held: one in the shared storage blocks every character of the account', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    const crown = (await r.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' })).value![0]!;
    await r.inv.storage.deposit(ana.id, crown.tab, crown.slot, 1);
    // Ana holds it only in storage, and so does Alt, who shares it.
    expect(await refusal(r.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' }))).toBe(
      'unique_held',
    );
    expect(await refusal(r.inv.add(alt.id, [{ item: CROWN }], { reason: 'test' }))).toBe(
      'unique_held',
    );
    // Taken out, it is Alt's alone; Ana's own bag and the (now empty) storage are clear.
    await r.inv.storage.withdraw(alt.id, 0, 1);
    expect(await refusal(r.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' }))).toBe(
      'no refusal',
    );
  });

  it('refuses a withdraw from the shared storage by a character that holds one already', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    await r.inv.add(alt.id, [{ item: CROWN }], { reason: 'test' });
    const crown = (await r.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' })).value![0]!;
    await r.inv.storage.deposit(ana.id, crown.tab, crown.slot, 1);
    expect(await refusal(r.inv.storage.withdraw(alt.id, 0, 1))).toBe('unique_held');
    expect(await stored(ts, alt.id, CROWN)).toBe(1);
    // The one who has none can take it out.
    await r.inv.storage.withdraw(ana.id, 0, 1);
    expect(await stored(ts, ana.id, CROWN)).toBe(1);
  });

  it('refuses a transfer to a character that holds one, and lets it go once the other has none', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const bo = await newCharacter(ts, 'bo@example.com', 'Bob');
    await r.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' });
    await r.inv.add(bo.id, [{ item: CROWN }], { reason: 'test' });
    expect(await refusal(r.inv.transfer(ana.id, bo.id, CROWN, 1, { reason: 'trade' }))).toBe(
      'unique_held',
    );
    // Nothing moved.
    expect(await stored(ts, ana.id, CROWN)).toBe(1);
    expect(await stored(ts, bo.id, CROWN)).toBe(1);
    await r.inv.remove(bo.id, CROWN, 1, { reason: 'test' });
    await r.inv.transfer(ana.id, bo.id, CROWN, 1, { reason: 'trade' });
    expect(await stored(ts, bo.id, CROWN)).toBe(1);
    expect(await stored(ts, ana.id, CROWN)).toBe(0);
  });
});

describe('bound items (B6.3b)', () => {
  it('binds to the account on pickup and moves between the account’s characters only', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    const bo = await newCharacter(ts, 'bo@example.com', 'Bob');
    const pass = (await r.inv.add(ana.id, [{ item: PASSPORT }], { reason: 'test' })).value![0]!;
    expect(pass).toMatchObject({ bound: true, boundAccount: true });
    // Not to another account.
    expect(await refusal(r.inv.transfer(ana.id, bo.id, PASSPORT, 1, { reason: 'trade' }))).toBe(
      'bound',
    );
    expect(await stored(ts, ana.id, PASSPORT)).toBe(1);
    // To the account's other character, still bound to the account.
    await r.inv.transfer(ana.id, alt.id, PASSPORT, 1, { reason: 'gm' });
    const moved = (await r.inv.contents(alt.id))[0]!;
    expect(moved).toMatchObject({ itemId: PASSPORT, bound: true, boundAccount: true });
    expect(await stored(ts, ana.id, PASSPORT)).toBe(0);
  });

  it('refuses a character-bound item to anyone, even the account’s other characters', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    const totem = (await r.inv.add(ana.id, [{ item: TOTEM }], { reason: 'test' })).value![0]!;
    expect(totem).toMatchObject({ bound: true, boundAccount: false });
    expect(await refusal(r.inv.transfer(ana.id, alt.id, TOTEM, 1, { reason: 'gm' }))).toBe('bound');
  });

  it('never drops a bound item on the ground, to the account or to the character', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const dropped: unknown[] = [];
    r.inv.dropHandlers.register('test', (d) => void dropped.push(d.stack));
    const pass = (await r.inv.add(id, [{ item: PASSPORT }], { reason: 'test' })).value![0]!;
    const totem = (await r.inv.add(id, [{ item: TOTEM }], { reason: 'test' })).value![0]!;
    expect(await refusal(r.inv.drop(id, pass.tab, pass.slot, 1))).toBe('bound');
    expect(await refusal(r.inv.drop(id, totem.tab, totem.slot, 1))).toBe('bound');
    expect(dropped).toHaveLength(0);
    expect(await rows(ts, id)).toHaveLength(2);
  });

  it('lets the account-bound item into shared storage and back to another character, still bound', async () => {
    await boot();
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana');
    const alt = await newCharacter(ts, 'alt@example.com', 'Alt', ana.cookie);
    await r.chars.gold.change(ana.id, 100, 'test');
    const pass = (await r.inv.add(ana.id, [{ item: PASSPORT }], { reason: 'test' })).value![0]!;
    const totem = (await r.inv.add(ana.id, [{ item: TOTEM }], { reason: 'test' })).value![0]!;
    await r.inv.storage.deposit(ana.id, pass.tab, pass.slot, 1);
    // The character-bound one stays out of shared storage.
    expect(await refusal(r.inv.storage.deposit(ana.id, totem.tab, totem.slot, 1))).toBe(
      'not_storable',
    );
    await r.inv.storage.withdraw(alt.id, 0, 1);
    expect((await r.inv.contents(alt.id))[0]).toMatchObject({
      itemId: PASSPORT,
      bound: true,
      boundAccount: true,
    });
  });

  it('binds on equip to the account when the item says so, to the character otherwise', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const ward = (await r.inv.add(id, [{ item: WARD_RING }], { reason: 'test' })).value![0]!;
    expect(ward.bound).toBe(false);
    await r.inv.equip(id, ward.tab, ward.slot, undefined);
    expect(Object.values(await r.inv.worn(id))[0]).toMatchObject({
      itemId: WARD_RING,
      bound: true,
      boundAccount: true,
    });
    await r.inv.unequip(id, Object.keys(await r.inv.worn(id))[0]!, undefined);
    const ring = (await r.inv.add(id, [{ item: RING }], { reason: 'test' })).value![0]!;
    await r.inv.equip(id, ring.tab, ring.slot, undefined);
    expect(Object.values(await r.inv.worn(id))[0]).toMatchObject({
      itemId: RING,
      bound: true,
      boundAccount: false,
    });
  });
});

describe('an "expires at" date given after players hold the item (B6.3b)', () => {
  it('reaches the held items on the sweep, and follows the date when it moves', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.sweepExpired();
    const rock = (await r.inv.add(id, [{ item: KEEPSAKE }], { reason: 'test' })).value![0]!;
    expect(rock.expiresAt).toBeNull();
    const republish = async (at: string) => {
      const row = itemDefs.schema.parse({ id: KEEPSAKE, kind: 'misc', expires_at: at });
      await ts.server.content.saveDraft(itemDefs, row, { author: 'test' });
      const done = await ts.server.content.publish({ author: 'test' });
      expect(done.issues.filter((i) => i.severity === 'error')).toEqual([]);
      await r.inv.sweepExpired();
    };
    await republish('2098-01-01T00:00:00Z');
    expect((await r.inv.contents(id))[0]!.expiresAt).toBe(Date.parse('2098-01-01T00:00:00Z'));
    await republish('2099-06-01T00:00:00Z');
    expect((await r.inv.contents(id))[0]!.expiresAt).toBe(Date.parse('2099-06-01T00:00:00Z'));
  });
});

describe('tokens (B6.3b)', () => {
  it('adds up to the cap and stops there, telling what was lost', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const first = await r.inv.tokens.add(id, 'honor', 80, { reason: 'battle' });
    expect(first.value).toEqual({ balance: 80, changed: 80, lost: 0 });
    const second = await r.inv.tokens.add(id, 'honor', 50, { reason: 'battle' });
    expect(second.value).toEqual({ balance: 100, changed: 20, lost: 30 });
    // At the cap nothing more comes.
    const third = await r.inv.tokens.add(id, 'honor', 5, { reason: 'battle' });
    expect(third.value).toEqual({ balance: 100, changed: 0, lost: 5 });
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(100);
    // A token with no cap has no limit.
    await r.inv.tokens.add(id, 'tickets', 5_000_000, { reason: 'event' });
    expect(await r.inv.tokens.balance(id, 'tickets')).toBe(5_000_000);
  });

  it('keeps a source under its own ceiling, takes down to nothing on clamp, refuses a negative add', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const bought = await r.inv.tokens.add(id, 'honor', 50, { reason: 'coins', upTo: 30 });
    expect(bought.value).toEqual({ balance: 30, changed: 30, lost: 20 });
    expect((await r.inv.tokens.add(id, 'honor', 5, { reason: 'coins', upTo: 30 })).value).toEqual({
      balance: 30,
      changed: 0,
      lost: 5,
    });
    // Other sources go on to the token's own cap.
    expect((await r.inv.tokens.add(id, 'honor', 10, { reason: 'battle' })).value!.balance).toBe(40);
    // A death takes 50 of 40: all there is, and no refusal.
    const lost = await r.inv.tokens.spend(id, 'honor', 50, { reason: 'death', clamp: true });
    expect(lost.value).toEqual({ balance: 0, changed: -40, lost: 0 });
    expect(await refusal(r.inv.tokens.spend(id, 'honor', 1, { reason: 'x' }))).toBe(
      'not_enough_tokens',
    );
    // A negative add would spend: refused.
    await r.inv.tokens.add(id, 'honor', 10, { reason: 'battle' });
    expect(await refusal(r.inv.tokens.add(id, 'honor', -5, { reason: 'bug' }))).toBe(
      'bad_quantity',
    );
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(10);
  });

  it('does not tell a cap loss of a change that rolled back', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.tokens.add(id, 'honor', 100, { reason: 'battle' });
    await expect(
      ts.server.db.transaction(async (tx) => {
        const done = await r.inv.tokens.add(id, 'honor', 25, { reason: 'battle', tx });
        expect(done.value!.lost).toBe(25);
        throw new Error('caller failed');
      }),
    ).rejects.toThrow('caller failed');
    await r.inv.changed(id);
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(100);
    const pending = (r.inv as unknown as { tokenLost: Map<number, unknown> }).tokenLost;
    expect(pending.has(id)).toBe(false);
    // One that commits is kept to tell.
    await ts.server.db.transaction(async (tx) => {
      await r.inv.tokens.add(id, 'honor', 25, { reason: 'battle', tx });
    });
    await r.inv.changed(id);
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(100);
  });

  it('never goes over the cap when many arrive at once', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    const done = await Promise.all(
      Array.from({ length: 12 }, (_, n) =>
        r.inv.tokens.add(id, 'honor', 30, { reason: 'battle', request: `b-${n}` }),
      ),
    );
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(100);
    expect(done.reduce((n, d) => n + d.value!.changed, 0)).toBe(100);
    expect(done.reduce((n, d) => n + d.value!.lost, 0)).toBe(12 * 30 - 100);
  });

  it('applies a request once, spends only what is there, and refuses what does not exist', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.tokens.add(id, 'honor', 40, { reason: 'battle', request: 'same' });
    const again = await r.inv.tokens.add(id, 'honor', 40, { reason: 'battle', request: 'same' });
    expect(again.repeated).toBe(true);
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(40);
    expect(await refusal(r.inv.tokens.spend(id, 'honor', 41, { reason: 'shop' }))).toBe(
      'not_enough_tokens',
    );
    expect((await r.inv.tokens.spend(id, 'honor', 15, { reason: 'shop' })).value!.balance).toBe(25);
    expect(await refusal(r.inv.tokens.add(id, 'gems', 1, { reason: 'x' }))).toBe('unknown_token');
    expect(await refusal(r.inv.tokens.add(id, 'honor', 0, { reason: 'x' }))).toBe('bad_quantity');
    expect(await refusal(r.inv.tokens.add(id, 'honor', 1.5, { reason: 'x' }))).toBe('bad_quantity');
    // Each change is in the token ledger with what the cap refused.
    const lines = await sql<{ change: string; balance: string; lost: string; reason: string }>(
      'SELECT change, balance, lost, reason FROM inventory_token_ledger WHERE character_id = $1 ORDER BY id',
      [id],
    );
    expect(lines.map((l) => [Number(l.change), Number(l.balance), l.reason])).toEqual([
      [40, 40, 'battle'],
      [-15, 25, 'shop'],
    ]);
  });

  it('lists every token with its balance and cap, and gives them by an item effect', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    expect(await r.inv.tokens.all(id)).toEqual([
      { token: 'honor', amount: 0, cap: 100 },
      { token: 'tickets', amount: 0, cap: 0 },
    ]);
    // An item that gives 70 honor: twice stops at the cap.
    for (let n = 0; n < 2; n++) {
      await r.ctx.effects.run(
        [{ type: 'inventory.token', params: { token: 'honor', amount: 70 } }],
        { source: null, target: null, data: { characterId: id, source: `item:${HONOR_BOX}` } },
      );
    }
    expect(await r.inv.tokens.balance(id, 'honor')).toBe(100);
  });

  it('keeps a token with the character: gone when the character is purged', async () => {
    await boot();
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana');
    await r.inv.tokens.add(id, 'honor', 10, { reason: 'battle' });
    await r.inv.purgeCharacter(id);
    expect(await sql('SELECT 1 FROM inventory_tokens WHERE character_id = $1', [id])).toHaveLength(
      0,
    );
    expect(
      await sql('SELECT 1 FROM inventory_token_ledger WHERE character_id = $1', [id]),
    ).toHaveLength(0);
  });
});
