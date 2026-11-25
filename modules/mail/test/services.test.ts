import { afterEach, describe, expect, it } from 'vitest';
import { itemDefs } from '@mmorpg/module-items';
import { mailTemplates } from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import { character, content, POTION, reach, refusal, start } from './support.js';

/**
 * Item services in the mail (B6.3b): an expiring item runs out in a mail too, and an
 * account-bound item goes to the account's own characters only.
 */

const LANTERN = 30; // expires 1 hour after it is got
const OLD_TICKET = 33; // expired on a date long past
const CROWN = 34; // one of a kind
const PASSPORT = 35; // bound to the account when got
const TOTEM = 36; // bound to the character when got
const OLD_GIFT = 'old_gift';

let ts: TestServer;

afterEach(async () => {
  await ts?.server.stop();
});

const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);

async function boot() {
  const rows = content();
  const item = (r: Record<string, unknown>): (typeof rows)[number] => [itemDefs, r];
  rows.push(
    item({ id: LANTERN, kind: 'misc', max_stack: 10, expires_after_s: 3600 }),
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
    item({ id: TOTEM, kind: 'misc', bound_on_pickup: true, tradable: false, auctionable: false }),
    [
      mailTemplates,
      {
        key: OLD_GIFT,
        subject: 'mail.test.reward.subject',
        gold: 30,
        items: [
          { item: OLD_TICKET, quantity: 1 },
          { item: POTION, quantity: 2 },
        ],
      },
    ],
  );
  ts = await start(rows);
  // Ana and Alt are one account; Bob is another.
  const ana = await character(ts, 'ana@example.com');
  const alt = await character(ts, 'alt@example.com', ana.cookie);
  const bob = await character(ts, 'bob@example.com');
  await reach.chars.gold.change(ana.id, 1000, 'test');
  return { ana, alt, bob };
}

type Who = { id: number; name: string };

/** Mails one item of the sender's bag; the refusal code, or the mail's id. */
async function mailItem(from: Who, to: Who, item: number, quantity = 1) {
  const held = (await reach.inv.contents(from.id)).find((i) => i.itemId === item)!;
  return reach.mail.sendPlayer(from.id, `r-${from.id}-${item}-${Math.random()}`, {
    to: to.name,
    subject: 'Hi',
    body: '',
    gold: 0,
    attachments: [{ tab: held.tab, slot: held.slot, quantity }],
  });
}

const mailOf = async (who: Who) =>
  Number(
    (
      await row<{ id: string }>('SELECT id FROM mail_messages WHERE character_id = $1', [who.id])
    )[0]!.id,
  );

describe('account-bound items in the mail (B6.3b)', () => {
  it('go to the account’s other characters and stay bound, and to nobody else', async () => {
    const { ana, alt, bob } = await boot();
    await reach.inv.add(ana.id, [{ item: PASSPORT }], { reason: 'test' });
    expect(await refusal(mailItem(ana, bob, PASSPORT))).toBe('bad_item');
    // Refused: it is still in the bag and nothing waits in Bob's mailbox.
    expect(await reach.inv.count(ana.id, PASSPORT)).toBe(1);
    expect(await row('SELECT 1 FROM mail_messages WHERE character_id = $1', [bob.id])).toEqual([]);
    await mailItem(ana, alt, PASSPORT);
    expect(await reach.inv.count(ana.id, PASSPORT)).toBe(0);
    await reach.mail.claim(alt.id, await mailOf(alt));
    const got = (await reach.inv.contents(alt.id)).find((i) => i.itemId === PASSPORT)!;
    expect(got).toMatchObject({ bound: true, boundAccount: true });
  });

  it('are never sent when they are bound to the character, not even to the account’s other character', async () => {
    const { ana, alt } = await boot();
    await reach.inv.add(ana.id, [{ item: TOTEM }], { reason: 'test' });
    expect(await refusal(mailItem(ana, alt, TOTEM))).toBe('bad_item');
    expect(await reach.inv.count(ana.id, TOTEM)).toBe(1);
  });
});

describe('one-of-a-kind items in the mail (B6.3b)', () => {
  it('claim-all passes over a mail whose item the player already holds and takes the later ones', async () => {
    const { ana, bob } = await boot();
    await reach.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' });
    await mailItem(ana, bob, CROWN);
    await reach.mail.sendSystem({ recipient: bob.id, template: 'reward' });
    // Bob gets a crown of his own while the first mail waits.
    await reach.inv.add(bob.id, [{ item: CROWN }], { reason: 'test' });
    const done = await reach.mail.claimAll(bob.id, 'all');
    expect(done.count).toBe(1);
    expect(await reach.inv.count(bob.id, CROWN)).toBe(1);
    // The crown mail still waits, with the reason told.
    expect(done.stopped?.key).toBe('inventory.error.unique_held');
    expect(
      await row('SELECT 1 FROM mail_messages WHERE character_id = $1 AND claimed_at IS NULL', [
        bob.id,
      ]),
    ).toHaveLength(1);
  });
});

describe('expiring items in the mail (B6.3b)', () => {
  it('keep their time on the way: the other player gets the item with the sender’s time left', async () => {
    const { ana, bob } = await boot();
    const lantern = (await reach.inv.add(ana.id, [{ item: LANTERN }], { reason: 'test' }))
      .value![0]!;
    await mailItem(ana, bob, LANTERN);
    const [att] = await row<{ stack: { expiresAt: number } }>('SELECT stack FROM mail_attachments');
    expect(att!.stack.expiresAt).toBe(lantern.expiresAt);
    await reach.mail.claim(bob.id, await mailOf(bob));
    const got = (await reach.inv.contents(bob.id)).find((i) => i.itemId === LANTERN)!;
    expect(got.expiresAt).toBe(lantern.expiresAt);
  });

  it('run out in the mail: the window leaves them out and a claim gives the rest', async () => {
    const { ana, bob } = await boot();
    await reach.inv.add(ana.id, [{ item: LANTERN }], { reason: 'test' });
    await mailItem(ana, bob, LANTERN);
    await reach.mail.sendSystem({ recipient: bob.id, template: 'reward' });
    const id = await mailOf(bob);
    // The lantern's hour is up.
    await row(
      `UPDATE mail_attachments SET stack = jsonb_set(stack, '{expiresAt}', to_jsonb($1::bigint))
       WHERE stack->>'item' = $2`,
      [Date.now() - 1000, String(LANTERN)],
    );
    const view = await reach.mail.view(bob.id);
    const mail = view.mail.find((m) => m.id === id)!;
    expect(mail.items).toEqual([]);
    expect(mail.claimed).toBe(true);
    // The claim finds nothing to give but takes the mail as done; the lantern is not made.
    expect(await reach.mail.claim(bob.id, id)).toMatchObject({ repeated: false, gold: 0 });
    expect(await reach.inv.count(bob.id, LANTERN)).toBe(0);
    const history = await reach.inv.ledger.of(`mail:${id}`);
    expect(history.at(-1)).toMatchObject({ reason: 'item-expired', to: 'gone', item: LANTERN });
  });

  it('are cleared by the sweep with a ledger line, and an unclaimed mail can then be deleted', async () => {
    const { ana, bob } = await boot();
    await reach.inv.add(ana.id, [{ item: LANTERN }], { reason: 'test' });
    await mailItem(ana, bob, LANTERN);
    expect(await reach.mail.sweepItems()).toBe(0);
    expect(await row('SELECT 1 FROM mail_attachments')).toHaveLength(1);
    expect(await reach.mail.sweepItems(Date.now() + 2 * 3_600_000)).toBe(1);
    expect(await row('SELECT 1 FROM mail_attachments')).toEqual([]);
    const id = await mailOf(bob);
    expect((await reach.inv.ledger.of(`mail:${id}`)).at(-1)).toMatchObject({
      reason: 'item-expired',
      to: 'gone',
    });
    await reach.mail.delete(bob.id, id);
    expect(await row('SELECT 1 FROM mail_messages WHERE id = $1', [id])).toEqual([]);
  });

  it('do not stop a claim: a system mail whose item date has passed still gives the rest', async () => {
    const { bob } = await boot();
    await reach.mail.sendSystem({ recipient: bob.id, template: OLD_GIFT });
    const id = await mailOf(bob);
    // The old ticket is not in the window, though no time was ever stamped on it.
    expect((await reach.mail.view(bob.id)).mail[0]!.items.map((i) => i.item)).toEqual([POTION]);
    await reach.mail.claim(bob.id, id);
    expect(await reach.inv.count(bob.id, POTION)).toBe(2);
    expect(await reach.inv.count(bob.id, OLD_TICKET)).toBe(0);
    expect(await reach.chars.gold.balance(bob.id)).toBe(30);
  });
});
