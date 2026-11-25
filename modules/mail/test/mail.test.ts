import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { coreEvents, standardEvents } from '@mmorpg/sdk';
import { chatWords } from '@mmorpg/module-chat';
import { roleMessage, talkMessage } from '@mmorpg/module-npcs/client';
import type { TestServer } from '../../../tests/support/server.js';
import {
  character,
  GEM,
  join,
  LETTER,
  BOUND,
  POTION,
  reach,
  refusal,
  REWARD,
  start,
  SWORD,
  ticksUntil,
  unconfirmed,
  WELCOME,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const DAY = 86_400_000;
type Who = { id: number; name: string };
let counter = 0;

const gold = (p: Who) => reach.chars.gold.balance(p.id);
const rich = (p: Who, amount = 10_000) => reach.chars.gold.change(p.id, amount, 'test');
const give = (p: Who, item: number, quantity = 1) =>
  reach.inv.add(p.id, [{ item, quantity }], { reason: 'test' });
const have = (p: Who, item: number) => reach.inv.count(p.id, item);
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);

/** Where an item lies in the bag. */
async function slotOf(p: Who, item: number) {
  const found = (await reach.inv.contents(p.id)).find(
    (i) => i.itemId === item && i.place === 'bag',
  );
  if (!found) throw new Error(`no ${item} in the bag`);
  return { tab: found.tab, slot: found.slot, instance: found.id };
}

/** A player's mail with the default fields. */
const send = (
  from: Who,
  to: Who,
  over: Partial<{
    subject: string;
    body: string;
    gold: number;
    attachments: { tab: string; slot: number; quantity: number }[];
  }> = {},
  request = `r${++counter}`,
) =>
  reach.mail.sendPlayer(from.id, request, {
    to: to.name,
    subject: 'Hello',
    body: 'A gift for you.',
    gold: 0,
    attachments: [],
    ...over,
  });

const box = (p: Who) =>
  row<{
    id: string;
    kind: string;
    claimed_at: Date | null;
    queued: boolean;
    sender_id: string | null;
  }>('SELECT * FROM mail_messages WHERE character_id = $1 ORDER BY id', [p.id]);

/** Two characters with confirmed accounts, and the setting changes a test wants. */
async function pair(settings: Record<string, unknown> = {}) {
  ts = await start();
  if (Object.keys(settings).length > 0) await ts.server.settings.set('mail', settings);
  const ana = await character(ts, 'ana@example.com');
  const bo = await character(ts, 'bob@example.com');
  return { ana, bo };
}

describe('player mail (B6.4)', () => {
  it('moves gold and items from the sender into the mail, and into the other player on a claim', async () => {
    const { ana, bo } = await pair();
    await rich(ana, 1000);
    await give(ana, SWORD);
    await give(ana, POTION, 10);
    const sword = await slotOf(ana, SWORD);
    const potions = await slotOf(ana, POTION);
    const before = (await reach.inv.contents(ana.id)).find((i) => i.id === sword.instance)!;

    const sent = await send(ana, bo, {
      gold: 100,
      attachments: [
        { tab: sword.tab, slot: sword.slot, quantity: 1 },
        { tab: potions.tab, slot: potions.slot, quantity: 4 },
      ],
    });
    // Postage is 10 gold; the gold and the items left the sender at once.
    expect(sent).toMatchObject({ repeated: false, gold: 110 });
    expect(await gold(ana)).toBe(890);
    expect(await have(ana, SWORD)).toBe(0);
    expect(await have(ana, POTION)).toBe(6);
    const [mail] = await box(bo);
    expect(mail).toMatchObject({ kind: 'player', claimed_at: null, queued: false });
    expect(Number(mail!.sender_id)).toBe(ana.id);
    expect(
      await row('SELECT * FROM mail_attachments WHERE message_id = $1', [mail!.id]),
    ).toHaveLength(2);
    // Nothing is in bo's bag or purse until the claim.
    expect(await have(bo, SWORD)).toBe(0);
    expect(await gold(bo)).toBe(0);

    const done = await reach.mail.claim(bo.id, Number(mail!.id));
    expect(done).toMatchObject({ repeated: false, gold: 100 });
    expect(await have(bo, SWORD)).toBe(1);
    expect(await have(bo, POTION)).toBe(4);
    expect(await gold(bo)).toBe(100);
    // The same sword, with the stats it rolled, and its whole history in the ledger.
    const after = (await reach.inv.contents(bo.id)).find((i) => i.itemId === SWORD)!;
    expect(after.id).toBe(sword.instance);
    expect(after.stats).toEqual(before.stats);
    const history = await reach.inv.ledger.history(sword.instance);
    expect(history.map((l) => [l.from, l.to, l.reason])).toEqual([
      ['made', `character:${ana.id}`, 'test'],
      [`character:${ana.id}`, `mail:${mail!.id}`, 'mail'],
      [`mail:${mail!.id}`, `character:${bo.id}`, 'mail'],
    ]);
    expect(await row('SELECT * FROM mail_attachments WHERE message_id = $1', [mail!.id])).toEqual(
      [],
    );
    expect(
      (await row<{ event: string }>('SELECT event FROM mail_log ORDER BY id')).map((l) => l.event),
    ).toEqual(['sent', 'claimed']);
  });

  it('sends a mail once for one request id, and sends nothing when it is refused', async () => {
    const { ana, bo } = await pair();
    await rich(ana, 1000);
    await send(ana, bo, { gold: 50 }, 'same');
    expect(await send(ana, bo, { gold: 50 }, 'same')).toMatchObject({ repeated: true, gold: 0 });
    expect(await box(bo)).toHaveLength(1);
    expect(await gold(ana)).toBe(940);
    // Too little gold: nothing moved, and the same request id works once there is enough.
    await give(ana, SWORD);
    const sword = await slotOf(ana, SWORD);
    const attach = [{ tab: sword.tab, slot: sword.slot, quantity: 1 }];
    await reach.chars.gold.change(ana.id, -(await gold(ana)) + 5, 'test');
    expect(await refusal(send(ana, bo, { gold: 100, attachments: attach }, 'poor'))).toBe(
      'not_enough_gold',
    );
    expect(await have(ana, SWORD)).toBe(1);
    expect(await gold(ana)).toBe(5);
    expect(await box(bo)).toHaveLength(1);
    await rich(ana, 500);
    await send(ana, bo, { gold: 100, attachments: attach }, 'poor');
    expect(await have(ana, SWORD)).toBe(0);
    expect(await box(bo)).toHaveLength(2);
  });

  it('refuses unknown names, yourself, items that cannot be mailed and bad amounts', async () => {
    const { ana, bo } = await pair({ maxAttachments: 1 });
    await rich(ana, 1000);
    expect(await refusal(send(ana, { id: 0, name: 'nobody' }))).toBe('unknown_name');
    expect(await refusal(send(ana, ana))).toBe('to_self');
    // A name in any case finds the character.
    await send(ana, { id: bo.id, name: 'BOB' });
    await give(ana, BOUND);
    await give(ana, LETTER);
    await give(ana, GEM);
    await give(ana, POTION, 3);
    const attach = async (item: number, quantity = 1) => {
      const s = await slotOf(ana, item);
      return [{ tab: s.tab, slot: s.slot, quantity }];
    };
    for (const item of [BOUND, LETTER, GEM]) {
      expect(await refusal(send(ana, bo, { attachments: await attach(item) }))).toBe('bad_item');
      expect(await have(ana, item)).toBe(1);
    }
    expect(await refusal(send(ana, bo, { attachments: await attach(POTION, 0) }))).toBe(
      'bad_quantity',
    );
    expect(await refusal(send(ana, bo, { attachments: await attach(POTION, 4) }))).toBe(
      'bad_quantity',
    );
    expect(
      await refusal(send(ana, bo, { attachments: [{ tab: 'use', slot: 20, quantity: 1 }] })),
    ).toBe('empty');
    expect(
      await refusal(
        send(ana, bo, { attachments: [...(await attach(POTION)), ...(await attach(BOUND))] }),
      ),
    ).toBe('too_many_items');
    // The same slot twice is one slot too many.
    await ts.server.settings.set('mail', { maxAttachments: 5 });
    const [slot] = await attach(POTION);
    expect(await refusal(send(ana, bo, { attachments: [slot!, slot!] }))).toBe('bad_item');
    for (const g of [-1, 1.5, Number.NaN, 2_000_000_001]) {
      expect(await refusal(send(ana, bo, { gold: g }))).toBe('bad_gold');
    }
    expect(await refusal(send(ana, bo, { subject: '   ' }))).toBe('no_subject');
    expect(await refusal(send(ana, bo, { subject: 'x'.repeat(61) }))).toBe('subject_long');
    expect(await refusal(send(ana, bo, { body: 'x'.repeat(1001) }))).toBe('body_long');
    expect(await have(ana, POTION)).toBe(3);
    // Of everything above, only the mail to "BOB" was sent, and it cost 10 gold.
    expect(await box(bo)).toHaveLength(1);
    expect(await gold(ana)).toBe(990);
  });

  it('can be turned off, and needs a confirmed email (play first)', async () => {
    const { ana, bo } = await pair({ playerMail: false });
    await rich(ana);
    expect(await refusal(send(ana, bo))).toBe('disabled');
    await ts.server.settings.set('mail', { playerMail: true });
    // Confirmation is asked for only where mail is set up (B3.1f); this test asks for it.
    await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
    const guest = await unconfirmed(ts, 'guest@example.com');
    await rich(guest);
    expect(await refusal(send(guest, bo))).toBe('unverified');
    // An unconfirmed account can still receive, and the setting can allow it to send.
    expect(await send(ana, guest)).toMatchObject({ repeated: false });
    await ts.server.settings.set('mail', { verifiedOnly: false });
    expect(await send(guest, bo)).toMatchObject({ repeated: false });
    // Confirmed later, it sends under the rule.
    await ts.server.settings.set('mail', { verifiedOnly: true });
    await ts.server.executeCommand('accounts.verify', { email: 'guest@example.com' });
    expect(await send(guest, bo)).toMatchObject({ repeated: false });
  });

  it('lets an unconfirmed player send while confirmation is not asked for, and refuses once mail is set up', async () => {
    const { bo } = await pair({ playerMail: true });
    // Default settings, mail in log mode (B3.1f): the guest counts as confirmed.
    const guest = await unconfirmed(ts, 'guest@example.com');
    await rich(guest);
    expect(await send(guest, bo)).toMatchObject({ repeated: false });
    // Mail is set up: confirmation is asked for again, and the guest's next request sees it.
    const saved = await ts.server.configAdmin.save(
      'server',
      { mail: { mode: 'smtp', host: 'smtp.example.invalid', from: 'game@example.com' } },
      { by: 'account:1', revision: 0 },
    );
    expect(saved.ok).toBe(true);
    await fetch(ts.server.url('/api/accounts/me'), { headers: { cookie: guest.cookie } });
    expect(await refusal(send(guest, bo))).toBe('unverified');
  });

  it('asks the other modules: block guards, the side rule, the word filter', async () => {
    const { ana, bo } = await pair();
    await rich(ana);
    await rich(bo);
    const undo = [
      reach.chars.guards.register(
        'test.block',
        (from, to, kind) => !(kind === 'mail' && to === bo.id),
      ),
    ];
    expect(await refusal(send(ana, bo))).toBe('refused');
    expect(await send(bo, ana)).toMatchObject({ repeated: false });
    undo.pop()!();
    // The side rule B8.1 will add: another side's name is refused with its own words.
    const off = reach.mail.addSendCheck('test.side', () => 'test.error.other_side');
    expect(await refusal(send(ana, bo))).toBe('test.error.other_side');
    expect(() => reach.mail.addSendCheck('test.side', () => undefined)).toThrow('already');
    off();
    expect(await send(ana, bo)).toMatchObject({ repeated: false });
    // chat's filter is on: a blocked word refuses the mail, a masked one is starred out.
    for (const w of [
      { word: 'badword', action: 'block' },
      { word: 'darn', action: 'mask' },
    ]) {
      await ts.server.content.saveDraft(chatWords, chatWords.schema.parse(w), { author: 'test' });
    }
    await ts.server.content.publish({ author: 'test' });
    expect(await refusal(send(ana, bo, { body: 'you badword' }))).toBe('filtered');
    expect(await refusal(send(ana, bo, { subject: 'badword' }))).toBe('filtered');
    await send(ana, bo, { subject: 'Oh darn', body: 'darn it' });
    const last = (
      await row<{ subject: string; body: string }>(
        'SELECT subject, body FROM mail_messages ORDER BY id DESC LIMIT 1',
      )
    )[0]!;
    expect(last.subject).toBe('Oh ****');
    expect(last.body).toBe('**** it');
  });

  it('refuses a mail to a full mailbox without taking anything, and lets system mail wait', async () => {
    const { ana, bo } = await pair({ capacity: 2 });
    await rich(ana, 1000);
    await give(ana, POTION, 5);
    await send(ana, bo);
    await send(ana, bo);
    const potions = await slotOf(ana, POTION);
    expect(
      await refusal(
        send(ana, bo, {
          gold: 100,
          attachments: [{ tab: potions.tab, slot: potions.slot, quantity: 5 }],
        }),
      ),
    ).toBe('mailbox_full');
    expect(await gold(ana)).toBe(980);
    expect(await have(ana, POTION)).toBe(5);
    // System mail is accepted, but waits out of sight.
    const waiting = await reach.mail.sendSystem({ recipient: bo.id, subject: 'a', source: 'test' });
    expect(waiting.queued).toBe(true);
    const view = await reach.mail.view(bo.id);
    expect(view.mail).toHaveLength(2);
    expect(view.queued).toBe(1);
    // A deleted mail makes room: the waiting one moves in, with its time starting now.
    await reach.mail.delete(bo.id, view.mail[0]!.id);
    const [promoted] = await row<{ queued: boolean; expires_at: Date | null; notified: boolean }>(
      'SELECT * FROM mail_messages WHERE id = $1',
      [waiting.id],
    );
    expect(promoted).toMatchObject({ queued: false, notified: true });
    expect(promoted!.expires_at).toBeInstanceOf(Date);
    expect((await reach.mail.view(bo.id)).queued).toBe(0);
  });
});

describe('claiming (B6.4)', () => {
  it('never gives a mail twice, however many claims come at once', async () => {
    const { ana, bo } = await pair();
    await rich(ana, 1000);
    await give(ana, SWORD);
    const sword = await slotOf(ana, SWORD);
    await send(ana, bo, {
      gold: 100,
      attachments: [{ tab: sword.tab, slot: sword.slot, quantity: 1 }],
    });
    const [mail] = await box(bo);
    const id = Number(mail!.id);
    // Eight claims at once with different request ids (two tabs, two devices, a bot).
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => reach.mail.claim(bo.id, id, `tab${i}`)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected')
        expect((r.reason as { code: string }).code).toBe('already_claimed');
    }
    expect(await have(bo, SWORD)).toBe(1);
    expect(await gold(bo)).toBe(100);
    // The same request id again, or a new one later, changes nothing.
    const winner = results.findIndex((r) => r.status === 'fulfilled');
    expect(await reach.mail.claim(bo.id, id, `tab${winner}`)).toMatchObject({ repeated: true });
    expect(await refusal(reach.mail.claim(bo.id, id, 'late'))).toBe('already_claimed');
    expect(await have(bo, SWORD)).toBe(1);
    expect(await gold(bo)).toBe(100);
    expect((await row('SELECT * FROM mail_log WHERE event = $1', ['claimed'])).length).toBe(1);
  });

  it('gives one request id once, even when it arrives many times at once', async () => {
    const { bo } = await pair();
    const sent = await reach.mail.sendSystem({ recipient: bo.id, subject: 'x', gold: 70 });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => reach.mail.claim(bo.id, sent.id, 'one')),
    );
    expect(await gold(bo)).toBe(70);
    expect(results.filter((r) => r.status === 'fulfilled' && !r.value.repeated)).toHaveLength(1);
  });

  it('claims only your own mail', async () => {
    const { ana, bo } = await pair();
    const sent = await reach.mail.sendSystem({ recipient: bo.id, subject: 'x', gold: 70 });
    expect(await refusal(reach.mail.claim(ana.id, sent.id))).toBe('no_mail');
    expect(await refusal(reach.mail.claim(bo.id, sent.id + 99))).toBe('no_mail');
    const plain = await reach.mail.sendSystem({ recipient: bo.id, subject: 'plain' });
    expect(await refusal(reach.mail.claim(bo.id, plain.id))).toBe('nothing_to_claim');
    expect(await gold(ana)).toBe(0);
  });

  it('keeps the mail when the bag is full, and takes it once there is room', async () => {
    const { bo } = await pair();
    // The equipment tab holds 4: four swords fill it.
    await reach.inv.add(bo.id, [{ item: SWORD, quantity: 4 }], { reason: 'test' });
    const sent = await reach.mail.sendSystem({
      recipient: bo.id,
      subject: 'x',
      gold: 70,
      items: [{ item: SWORD }, { item: POTION, quantity: 3 }],
    });
    expect(await refusal(reach.mail.claim(bo.id, sent.id))).toBe('bag_full');
    // Nothing moved: not the potions that did fit, not the gold.
    expect(await have(bo, POTION)).toBe(0);
    expect(await gold(bo)).toBe(0);
    const [kept] = await row<{ claimed_at: Date | null }>(
      'SELECT claimed_at FROM mail_messages WHERE id = $1',
      [sent.id],
    );
    expect(kept!.claimed_at).toBeNull();
    expect(
      await row('SELECT * FROM mail_attachments WHERE message_id = $1', [sent.id]),
    ).toHaveLength(2);
    await reach.inv.remove(bo.id, SWORD, 1, { reason: 'test' });
    await reach.mail.claim(bo.id, sent.id);
    expect(await have(bo, SWORD)).toBe(4);
    expect(await have(bo, POTION)).toBe(3);
    expect(await gold(bo)).toBe(70);
  });

  it('takes everything it can in order and says why it stopped', async () => {
    const { bo } = await pair();
    await reach.inv.add(bo.id, [{ item: SWORD, quantity: 3 }], { reason: 'test' });
    const a = await reach.mail.sendSystem({ recipient: bo.id, subject: 'a', gold: 10 });
    await reach.mail.sendSystem({ recipient: bo.id, subject: 'b', items: [{ item: SWORD }] });
    await reach.mail.sendSystem({ recipient: bo.id, subject: 'c', items: [{ item: SWORD }] });
    const done = await reach.mail.claimAll(bo.id, 'all');
    expect(done).toMatchObject({ count: 2, gold: 10 });
    expect(done.stopped?.key).toBe('inventory.error.bag_full');
    expect(await have(bo, SWORD)).toBe(4);
    const left = await row(
      'SELECT * FROM mail_messages WHERE character_id = $1 AND claimed_at IS NULL',
      [bo.id],
    );
    expect(left).toHaveLength(1);
    // Nothing to take at all is a refusal; a full bag with nothing taken says why.
    expect(await refusal(reach.mail.claimAll(bo.id, 'all2'))).toBe('inventory.error.bag_full');
    await reach.mail.delete(bo.id, a.id);
    await reach.inv.remove(bo.id, SWORD, 1, { reason: 'test' });
    expect(await reach.mail.claimAll(bo.id, 'all3')).toMatchObject({ count: 1 });
    expect(await refusal(reach.mail.claimAll(bo.id, 'all4'))).toBe('nothing_to_claim');
  });

  it('deletes only mail whose gold and items are taken', async () => {
    const { bo } = await pair();
    const gift = await reach.mail.sendSystem({ recipient: bo.id, subject: 'x', gold: 5 });
    expect(await refusal(reach.mail.delete(bo.id, gift.id))).toBe('unclaimed');
    await reach.mail.claim(bo.id, gift.id);
    await reach.mail.delete(bo.id, gift.id);
    expect(await box(bo)).toEqual([]);
    expect(await refusal(reach.mail.delete(bo.id, gift.id))).toBe('no_mail');
  });
});

describe('system mail (B6.4)', () => {
  it('makes its items when they are taken, and sends a request id once', async () => {
    const { bo } = await pair();
    const sent = await reach.mail.sendSystem({
      recipient: bo.id,
      template: REWARD,
      request: 'quest-7',
      source: 'quests',
    });
    expect(
      await reach.mail.sendSystem({ recipient: bo.id, template: REWARD, request: 'quest-7' }),
    ).toEqual({ id: sent.id, queued: false, repeated: true });
    expect(await box(bo)).toHaveLength(1);
    // No item exists yet: only the definition waits in the mail.
    const [att] = await row<{ stack: unknown }>('SELECT stack FROM mail_attachments');
    expect(att!.stack).toEqual({ item: SWORD, quantity: 1 });
    expect(await have(bo, SWORD)).toBe(0);
    await reach.mail.claim(bo.id, sent.id);
    const made = (await reach.inv.contents(bo.id)).find((i) => i.itemId === SWORD)!;
    expect(made.stats.length).toBe(1);
    expect((await reach.inv.ledger.history(made.id)).map((l) => [l.from, l.to])).toEqual([
      [`mail:${sent.id}`, `character:${bo.id}`],
    ]);
    // Its words and expiry come from the template.
    const [m] = await row<{
      subject: string;
      localized: boolean;
      lifetime_days: number;
      source: string;
    }>('SELECT * FROM mail_messages WHERE id = $1', [sent.id]);
    expect(m).toMatchObject({
      subject: 'mail.test.reward.subject',
      localized: true,
      lifetime_days: 3,
      source: 'quests',
    });
  });

  it('is sent by an event or a GM command from a template, with gold and items', async () => {
    const { bo } = await pair();
    expect(
      await ts.server.executeCommand('mail.send', { template: WELCOME, character: bo.id }),
    ).toMatchObject({ ok: true });
    const [mail] = await box(bo);
    await reach.mail.claim(bo.id, Number(mail!.id));
    expect(await gold(bo)).toBe(50);
    expect(await have(bo, POTION)).toBe(5);
    expect(
      await ts.server.executeCommand('mail.send', { template: 'nope', character: bo.id }),
    ).toMatchObject({ ok: false });
    expect(await ts.server.executeCommand('mail.send', { template: WELCOME })).toMatchObject({
      ok: false,
    });
  });

  it('can be sent inside another transaction, and is told of when that commits', async () => {
    const { bo } = await pair();
    const heard: { characterId: number; sender: string; attachments: boolean }[] = [];
    reach.ctx.events.on(standardEvents.mailReceived, (e) => void heard.push(e));
    const sent = await ts.server.db.transaction((tx) =>
      reach.mail.sendSystem({ recipient: bo.id, subject: 'x', gold: 3 }, { tx }),
    );
    expect(heard).toEqual([]);
    expect(await reach.mail.notify()).toBe(1);
    expect(await reach.mail.notify()).toBe(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(heard).toEqual([
      expect.objectContaining({
        characterId: bo.id,
        mailId: sent.id,
        sender: 'system',
        attachments: true,
      }),
    ]);
    // A mail rolled back with its transaction is not there at all.
    await ts.server.db
      .transaction(async (tx) => {
        await reach.mail.sendSystem({ recipient: bo.id, subject: 'y' }, { tx });
        throw new Error('undo');
      })
      .catch(() => {});
    expect(await box(bo)).toHaveLength(1);
  });

  it('refuses a mail for nobody', async () => {
    await pair();
    expect(await refusal(reach.mail.sendSystem({ recipient: 99_999, subject: 'x' }))).toBe(
      'no_character',
    );
  });

  it('takes a level gift the bag has no room for, once, in the same transaction', async () => {
    ts = await start();
    await ts.server.settings.set('inventory', {
      levelGifts: [{ level: 2, items: [{ item: SWORD }] }],
    });
    const clientsHere = clients;
    const p = await join(ts, 'ana@example.com', clientsHere);
    await reach.inv.add(p.characterId, [{ item: SWORD, quantity: 4 }], { reason: 'test' });
    await reach.chars.progress.give(
      p.characterId,
      (await reach.chars.progress.progress(p.characterId)).expToNext,
    );
    expect((await reach.chars.progress.progress(p.characterId)).level).toBe(2);
    const [mail] = await row<{ id: string; source: string; subject: string }>(
      'SELECT * FROM mail_messages WHERE character_id = $1',
      [p.characterId],
    );
    expect(mail).toMatchObject({ source: 'level-gift', subject: 'mail.gift.subject' });
    expect(await reach.inv.count(p.characterId, SWORD)).toBe(4);
    const gifts = await row<{ given: boolean }>(
      'SELECT given FROM inventory_level_gifts WHERE character_id = $1',
      [p.characterId],
    );
    expect(gifts).toEqual([{ given: true }]);
    // Waiting mail is told of; with room made, the sword is taken from the mail.
    await reach.mail.notify();
    await reach.inv.remove(p.characterId, SWORD, 1, { reason: 'test' });
    await reach.mail.claim(p.characterId, Number(mail!.id));
    expect(await reach.inv.count(p.characterId, SWORD)).toBe(4);
    // Entering the world again gives nothing twice.
    expect(
      await row('SELECT * FROM mail_messages WHERE character_id = $1', [p.characterId]),
    ).toHaveLength(1);
  });
});

describe('expiry (B6.4)', () => {
  /** A mail with a sword and gold from ana to bo; the sword's instance id. */
  async function parcel() {
    const { ana, bo } = await pair();
    await rich(ana, 1000);
    await give(ana, SWORD);
    const sword = await slotOf(ana, SWORD);
    await send(ana, bo, {
      gold: 100,
      attachments: [{ tab: sword.tab, slot: sword.slot, quantity: 1 }],
    });
    const [mail] = await box(bo);
    return { ana, bo, sword: sword.instance, id: Number(mail!.id) };
  }

  it('goes at the daily reset after its days, and not a moment before', async () => {
    const { bo, id } = await parcel();
    const [m] = await row<{ created_at: Date; expires_at: Date }>(
      'SELECT created_at, expires_at FROM mail_messages WHERE id = $1',
      [id],
    );
    // 30 days on, then the next daily reset: a boundary of the reset clock.
    expect(m!.expires_at).toEqual(
      reach.ctx.resetClock.nextDaily(new Date(m!.created_at.getTime() + 30 * DAY)),
    );
    expect(m!.expires_at.getTime()).toBeGreaterThan(m!.created_at.getTime() + 30 * DAY);
    expect(await reach.mail.expire(new Date(m!.expires_at.getTime() - 1))).toEqual({
      returned: 0,
      deleted: 0,
    });
    expect(await box(bo)).toHaveLength(1);
    expect(await reach.mail.expire(m!.expires_at)).toEqual({ returned: 1, deleted: 0 });
    expect(await box(bo)).toEqual([]);
  });

  it('sends unclaimed player mail back to its sender once, with its gold and items', async () => {
    const { ana, bo, sword, id } = await parcel();
    await reach.mail.expire(new Date(Date.now() + 40 * DAY));
    const back = await box(ana);
    expect(back).toHaveLength(1);
    const [returned] = await row<{
      returned: boolean;
      kind: string;
      gold: number;
      subject: string;
      params: Record<string, string>;
      return_to: string | null;
    }>('SELECT * FROM mail_messages WHERE character_id = $1', [ana.id]);
    expect(returned).toMatchObject({
      returned: true,
      kind: 'system',
      gold: 100,
      subject: 'mail.returned.subject',
      params: { subject: 'Hello' },
      return_to: null,
    });
    expect(await row('SELECT * FROM mail_messages WHERE id = $1', [id])).toEqual([]);
    expect(await have(bo, SWORD)).toBe(0);
    // The sender takes the same sword back.
    const goldBefore = await gold(ana);
    await reach.mail.claim(ana.id, Number(back[0]!.id));
    expect((await reach.inv.contents(ana.id)).find((i) => i.itemId === SWORD)!.id).toBe(sword);
    expect(await gold(ana)).toBe(goldBefore + 100);
  });

  it('deletes a returned mail that nobody takes, with its items written to the ledger', async () => {
    const { ana, sword } = await parcel();
    await reach.mail.expire(new Date(Date.now() + 40 * DAY));
    const [back] = await box(ana);
    expect(await reach.mail.expire(new Date(Date.now() + 80 * DAY))).toEqual({
      returned: 0,
      deleted: 1,
    });
    expect(await box(ana)).toEqual([]);
    expect(await row('SELECT * FROM mail_attachments')).toEqual([]);
    const history = await reach.inv.ledger.history(sword);
    expect(history.at(-1)).toMatchObject({
      from: `mail:${back!.id}`,
      to: 'gone',
      reason: 'mail-expired',
    });
  });

  it('deletes system mail with its attachments by its rule, or returns it when it says so', async () => {
    const { ana, bo } = await pair();
    await reach.mail.sendSystem({ recipient: bo.id, template: REWARD });
    await reach.mail.sendSystem({
      recipient: bo.id,
      subject: 'refund',
      items: [{ item: POTION, quantity: 3 }],
      onExpire: 'return',
      returnTo: ana.id,
    });
    expect(await reach.mail.expire(new Date(Date.now() + 40 * DAY))).toEqual({
      returned: 1,
      deleted: 1,
    });
    expect(await box(bo)).toEqual([]);
    const [back] = await box(ana);
    await reach.mail.claim(ana.id, Number(back!.id));
    expect(await have(ana, POTION)).toBe(3);
    // Items made at claim time were never in a bag: the ledger has no line for them.
    expect(await row('SELECT * FROM inventory_ledger WHERE to_owner = $1', ['gone'])).toEqual([]);
  });

  it('only deletes mail that was taken or had nothing, and a sender who is gone gets nothing back', async () => {
    const { ana, bo, sword } = await parcel();
    const taken = await reach.mail.sendSystem({
      recipient: bo.id,
      subject: 'x',
      gold: 5,
      onExpire: 'return',
      returnTo: ana.id,
    });
    await reach.mail.claim(bo.id, taken.id);
    await reach.mail.sendSystem({ recipient: bo.id, subject: 'just words' });
    await reach.mail.purgeCharacter(ana.id);
    expect(await reach.mail.expire(new Date(Date.now() + 40 * DAY))).toEqual({
      returned: 0,
      deleted: 3,
    });
    expect(await box(ana)).toEqual([]);
    expect(await box(bo)).toEqual([]);
    expect((await reach.inv.ledger.history(sword)).at(-1)).toMatchObject({
      to: 'gone',
      reason: 'mail-expired',
    });
  });

  it('runs at the daily reset event, and makes room for mail that waited', async () => {
    const { bo } = await pair({ capacity: 1 });
    const first = await reach.mail.sendSystem({ recipient: bo.id, subject: 'a', expireDays: 1 });
    const second = await reach.mail.sendSystem({ recipient: bo.id, subject: 'b' });
    expect(second.queued).toBe(true);
    const [m] = await row<{ expires_at: Date }>(
      'SELECT expires_at FROM mail_messages WHERE id = $1',
      [first.id],
    );
    reach.ctx.events.emit(coreEvents.resetDaily, { boundary: m!.expires_at });
    for (let i = 0; i < 100; i++) {
      const rows = await row('SELECT * FROM mail_messages WHERE id = $1 AND NOT queued', [
        second.id,
      ]);
      if (rows.length > 0) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    expect((await box(bo)).map((b) => Number(b.id))).toEqual([second.id]);
  });
});

describe('privacy (B6.4)', () => {
  it('removes a purged character’s mailbox, name and log, and keeps the mail it sent', async () => {
    const { ana, bo } = await pair();
    await rich(ana, 1000);
    await rich(bo, 1000);
    await give(ana, SWORD);
    const sword = await slotOf(ana, SWORD);
    await send(ana, bo, {
      gold: 5,
      attachments: [{ tab: sword.tab, slot: sword.slot, quantity: 1 }],
    });
    await send(bo, ana, { subject: 'Hi Ana' });
    await reach.mail.sendSystem({ recipient: ana.id, subject: 'x', items: [{ item: POTION }] });
    await reach.mail.purgeCharacter(ana.id);
    expect(await box(ana)).toEqual([]);
    for (const table of ['mail_log', 'mail_requests']) {
      expect(await row(`SELECT * FROM ${table} WHERE character_id = $1`, [ana.id])).toEqual([]);
    }
    // What she sent stays in bo's box without her: nothing names her any more.
    const [kept] = await box(bo);
    expect(kept!.sender_id).toBeNull();
    expect((await reach.mail.view(bo.id)).mail[0]!.sender).toBe('');
    expect(await row('SELECT * FROM mail_log WHERE sender_id = $1', [ana.id])).toEqual([]);
    expect(await row('SELECT * FROM mail_messages WHERE return_to = $1', [ana.id])).toEqual([]);
  });
});

describe('the mailbox window (B6.4)', () => {
  const pairOnline = async (settings: Record<string, unknown> = {}) => {
    ts = await start();
    if (Object.keys(settings).length > 0) await ts.server.settings.set('mail', settings);
    const ana = await join(ts, 'ana@example.com', clients);
    const bo = await join(ts, 'bob@example.com', clients);
    return { ana, bo };
  };
  const opened = async (p: Player) => {
    p.mail.open();
    await ticksUntil(ts, () => p.mail.current.open, 'the mailbox');
  };

  it('lets one player mail an item and gold to another, who reads, takes and deletes it', async () => {
    const { ana, bo } = await pairOnline();
    const heard: number[] = [];
    reach.ctx.events.on(standardEvents.mailReceived, (e) => void heard.push(e.mailId));
    await rich(ana, 500);
    await give(ana, SWORD);
    await opened(ana);
    expect(ana.mail.current).toMatchObject({
      gold: 500,
      capacity: 100,
      canSend: true,
      postage: 10,
      maxItems: 5,
    });
    const sword = await slotOf(ana, SWORD);
    expect(
      ana.mail.send({
        to: bo.name,
        subject: 'For you',
        body: 'Take care.',
        gold: 60,
        attachments: [{ tab: sword.tab, slot: sword.slot, quantity: 1 }],
      }),
    ).toBe(true);
    await ticksUntil(ts, () => ana.mail.current.done?.kind === 'sent', 'the answer');
    expect(ana.mail.current.done).toMatchObject({ gold: 70 });
    await ticksUntil(ts, () => ana.mail.current.gold === 430, 'the new gold');
    // The new-mail notice reached bo with the window shut.
    await ticksUntil(ts, () => bo.mail.current.unread === 1, 'the badge');
    expect(bo.mail.current.fresh).toBe(true);
    expect(heard).toHaveLength(1);
    await opened(bo);
    const [m] = bo.mail.current.mail;
    expect(m).toMatchObject({
      from: 0,
      sender: ana.name,
      subject: 'For you',
      gold: 60,
      read: false,
      claimed: false,
      items: [{ item: SWORD, quantity: 1 }],
    });
    expect(bo.mail.current.defs.has(SWORD)).toBe(true);
    bo.mail.read(m!.id);
    await ticksUntil(ts, () => bo.mail.current.letters.has(m!.id), 'the letter');
    expect(bo.mail.current.letters.get(m!.id)!.body).toBe('Take care.');
    await ticksUntil(ts, () => bo.mail.current.mail[0]!.read, 'read');
    expect(bo.mail.current.unread).toBe(0);
    // A double click on Take: the second is held back by the client.
    expect(bo.mail.claim(m!.id)).toBe(true);
    expect(bo.mail.claim(m!.id)).toBe(false);
    await ticksUntil(ts, () => bo.mail.current.done?.kind === 'claimed', 'taken');
    await ticksUntil(ts, () => bo.mail.current.mail[0]?.claimed === true, 'the window follows');
    expect(await have(bo, SWORD)).toBe(1);
    expect(await gold(bo)).toBe(60);
    bo.mail.delete(m!.id);
    await ticksUntil(ts, () => bo.mail.current.mail.length === 0, 'deleted');
  });

  it('tells a player why a mail was refused, in the player’s own words', async () => {
    const { ana, bo } = await pairOnline();
    await opened(ana);
    ana.mail.send({ to: 'nobody', subject: 's', body: '', gold: 0, attachments: [] });
    await ticksUntil(ts, () => ana.mail.current.refused !== null, 'the refusal');
    expect(ana.mail.current.refused!.messageKey).toBe('mail.error.unknown_name');
    ana.mail.send({ to: bo.name, subject: 's', body: '', gold: 1, attachments: [] });
    await ticksUntil(
      ts,
      () => ana.mail.current.refused?.messageKey === 'mail.error.not_enough_gold',
      'gold',
    );
    expect(ana.mail.current.refused!.params).toEqual({ amount: '11' });
  });

  it('needs the window open, closes with the map, and opens at a mailbox NPC or by an event', async () => {
    const { ana, bo } = await pairOnline({ requireMailbox: true });
    // A request without the window open is refused, and the menu will not open it.
    ana.client.send((await import('../src/messages.js')).claimAllMessage, { request: 'x' });
    ana.client.flush();
    await ticksUntil(ts, () => ana.mail.current.refused !== null, 'refused');
    expect(ana.mail.current.refused!.messageKey).toBe('mail.error.not_open');
    ana.mail.open();
    await ticksUntil(
      ts,
      () => ana.mail.current.refused?.messageKey === 'mail.error.not_open',
      'menu',
    );
    expect(ana.mail.current.open).toBe(false);
    // The postmaster NPC's button opens it.
    await ticksUntil(ts, () => reach.npcs.npcsIn(reach.world.field(1).id).length === 1, 'the NPC');
    const entity = reach.npcs.npcsIn(reach.world.field(1).id)[0]!;
    ana.client.send(talkMessage, { entity });
    ana.client.flush();
    await ticksUntil(ts, () => reach.npcs.talkingTo(ana.characterId) !== undefined, 'talking');
    ana.client.send(roleMessage, { entity, role: 'mail' });
    ana.client.flush();
    await ticksUntil(ts, () => ana.mail.current.open, 'the mailbox');
    ana.mail.close();
    expect(ana.mail.current.open).toBe(false);
    // An event (or a GM) opens it for a player too.
    expect(
      await ts.server.executeCommand('mail.open', { character: bo.characterId }),
    ).toMatchObject({ ok: true });
    await ticksUntil(ts, () => bo.mail.current.open, 'by the command');
  });

  it('counts unread mail when a player enters the world, and moves waiting mail in', async () => {
    ts = await start();
    await ts.server.settings.set('mail', { capacity: 1 });
    const made = await character(ts, 'ana@example.com');
    await reach.mail.sendSystem({ recipient: made.id, subject: 'one' });
    const waiting = await reach.mail.sendSystem({ recipient: made.id, subject: 'two' });
    expect(waiting.queued).toBe(true);
    const p = await join(ts, 'bob@example.com', clients);
    void p;
    await ts.server.settings.set('mail', { capacity: 2 });
    // Ana comes in: the waiting mail has room now, and the badge says two.
    const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: made.cookie },
      body: '{}',
    });
    expect(ticket.status).toBe(200);
    await reach.mail.entered(made.id);
    expect((await box(made)).filter((b) => !b.queued)).toHaveLength(2);
    expect(await reach.mail.unread(made.id)).toBe(2);
  });
});
