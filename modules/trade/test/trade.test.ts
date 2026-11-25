import { GameClient } from '@mmorpg/client-core';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import trade, { type TradeApi } from '../src/index.js';
import type { MailApi } from '../../mail/src/index.js';
import type { CharactersApi } from '@mmorpg/module-characters';
import {
  acceptMessage,
  cancelMessage,
  confirmMessage,
  invitedMessage,
  lockMessage,
  noticeMessage,
  offerMessage,
  requestMessage,
  stateMessage,
  type TradeStateView,
} from '../src/messages.js';
import {
  BOUND,
  character,
  content,
  MODULES,
  ORE,
  POTION,
  reach,
  SWORD,
  ticksUntil,
} from '../../mail/test/support.js';
import { parseRow } from './rows.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * Trade (B7.6) and the gold tax (B7.6c): both lock and both confirm, then items and gold swap in
 * one transaction, less the tax; any change unlocks both; anything that fails changes nothing.
 */

let ts: TestServer;
let tradeApi: TradeApi;
let mailApi: MailApi;
let charsApi: CharactersApi;

/** Reaches trade's API (a test module declares what it calls). */
const tradeProbe = defineModule({
  manifest: {
    id: 'trade-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { trade: '^0.1.0', mail: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    tradeApi = c.modules.api<TradeApi>('trade')!;
    mailApi = c.modules.api<MailApi>('mail')!;
    charsApi = c.modules.api<CharactersApi>('characters')!;
  },
});
const clients: GameClient[] = [];
/** The first trader, used again where a new account is not needed (sign-up has a rate limit). */
let first: Trader;
/** The second trader of the first test, used again by the mail tax test. */
let second: Trader;

interface Trader {
  client: GameClient;
  id: number;
  name: string;
  state?: TradeStateView;
  invites: { id: number; from: string }[];
  notices: string[];
}

beforeAll(async () => {
  await resetDatabase();
  // Every test signs up two traders: room for them all under the sign-up limit.
  ts = testServer([...MODULES, trade, tradeProbe], {
    routeRateLimits: Object.fromEntries(
      ['register', 'login'].map((r) => [
        `POST /api/accounts/${r}`,
        { perSecond: 1000, burst: 1000 },
      ]),
    ),
  });
  await ts.server.start();
  for (const [def, row] of content()) {
    await ts.server.content.saveDraft(def, parseRow(def, row), { author: 'test' });
  }
  const r = await ts.server.content.publish({ author: 'test' });
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
}, 120_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await ts?.server.stop();
});

let n = 0;
beforeEach(async () => {
  await ts.server.settings.set('trade', { goldTax: 0 });
});

const api = () => tradeApi;

async function join(): Promise<Trader> {
  const made = await character(ts, `trader${++n}@example.com`);
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const t: Trader = { client, id: made.id, name: made.name, invites: [], notices: [] };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.register(enterWorld);
  client.on(stateMessage, (s) => (t.state = s));
  client.on(invitedMessage, (i) => t.invites.push(i));
  client.on(noticeMessage, (m) => t.notices.push(m.messageKey));
  for (const m of [
    requestMessage,
    acceptMessage,
    offerMessage,
    lockMessage,
    confirmMessage,
    cancelMessage,
  ]) {
    client.register(m as never);
  }
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  return t;
}

function send<T>(t: Trader, def: { name: string } & object, payload: T): void {
  t.client.send(def as never, payload as never);
  t.client.flush();
}

async function open(a: Trader, b: Trader): Promise<void> {
  send(a, requestMessage, { name: b.name });
  await ticksUntil(ts, () => b.invites.length > 0, 'invited');
  send(b, acceptMessage, { id: b.invites.at(-1)!.id });
  await ticksUntil(ts, () => (a.state?.id ?? 0) > 0 && (b.state?.id ?? 0) > 0, 'open');
}

const goldOf = async (id: number) =>
  Number(
    (
      await ts.server.db.query<{ gold: string }>('SELECT gold FROM characters WHERE id = $1', [id])
    )[0]!.gold,
  );
const countOf = (id: number, item: number) => reach.inv.count(id, item);
const placeOf = async (id: number, item: number) => {
  const i = (await reach.inv.contents(id)).find((x) => x.itemId === item && x.place === 'bag')!;
  return { tab: i.tab, slot: i.slot };
};

describe('trade', () => {
  it('swaps items and gold when both lock and confirm, less the gold tax', async () => {
    await ts.server.settings.set('trade', { goldTax: 2.75 });
    const a = (first = await join());
    const b = (second = await join());
    await reach.inv.add(a.id, [{ item: SWORD }], { reason: 'test' });
    await reach.inv.add(b.id, [{ item: POTION, quantity: 5 }], { reason: 'test' });
    await reach.chars.gold.change(a.id, 1000, 'test');
    await open(a, b);
    send(a, offerMessage, {
      gold: 1000,
      items: [{ ...(await placeOf(a.id, SWORD)), quantity: 1 }],
    });
    send(b, offerMessage, { gold: 0, items: [{ ...(await placeOf(b.id, POTION)), quantity: 3 }] });
    await ticksUntil(
      ts,
      () => b.state?.theirs.gold === 1000 && a.state?.theirs.items.length === 1,
      'offers',
    );
    // The tax shows before anyone confirms: 2.75% of 1,000 is 27.
    expect(a.state!.myTax).toBe(27);
    expect(b.state!.theirTax).toBe(27);
    send(a, confirmMessage, {});
    await ticksUntil(ts, () => a.notices.includes('trade.error.not_locked'), 'not locked');
    send(a, lockMessage, {});
    send(b, lockMessage, {});
    await ticksUntil(
      ts,
      () => a.state?.mine.locked === true && a.state.theirs.locked === true,
      'locked',
    );
    send(a, confirmMessage, {});
    send(b, confirmMessage, {});
    await ticksUntil(ts, () => a.state?.id === 0 && b.state?.id === 0, 'done');
    expect(await countOf(a.id, SWORD)).toBe(0);
    expect(await countOf(b.id, SWORD)).toBe(1);
    expect(await countOf(a.id, POTION)).toBe(3);
    expect(await countOf(b.id, POTION)).toBe(2);
    expect(await goldOf(a.id)).toBe(0);
    expect(await goldOf(b.id)).toBe(973);
    expect(a.notices).toContain('trade.notice.done');
    expect(a.notices).toContain('trade.notice.taxed');
    expect(api().tax(10_000)).toBe(275);
  });

  it('holds an offered item where it is until the trade ends (security audit, 19 November)', async () => {
    const a = (first = await join());
    const b = (second = await join());
    await reach.inv.add(a.id, [{ item: SWORD }], { reason: 'test' });
    const sword = (await reach.inv.contents(a.id)).find((x) => x.itemId === SWORD)!;
    await open(a, b);
    expect(reach.inv.held(a.id, sword.id)).toBe(false);
    send(a, offerMessage, { gold: 0, items: [{ ...(await placeOf(a.id, SWORD)), quantity: 1 }] });
    await ticksUntil(ts, () => b.state?.theirs.items.length === 1, 'the offer');
    // Offered: held, so enhancement refuses to change it.
    expect(reach.inv.held(a.id, sword.id)).toBe(true);
    send(a, offerMessage, { gold: 0, items: [] });
    await ticksUntil(ts, () => b.state?.theirs.items.length === 0, 'taken back');
    expect(reach.inv.held(a.id, sword.id)).toBe(false);
  });

  it('takes the same gold tax from gold sent by mail (B7.6c)', async () => {
    await ts.server.settings.set('trade', { goldTax: 2.75 });
    await ts.server.settings.set('mail', { verifiedOnly: false, postage: 0 });
    const a = first;
    const b = second;
    await charsApi.gold.change(a.id, 1000, 'test');
    await mailApi.sendPlayer(a.id, 'tax-test', {
      to: b.name,
      subject: 'Gold',
      body: '',
      gold: 1000,
      attachments: [],
    });
    const [m] = await ts.server.db.query<{ gold: string }>(
      'SELECT gold FROM mail_messages WHERE character_id = $1 ORDER BY id DESC LIMIT 1',
      [b.id],
    );
    // 2.75% of 1,000 is 27 (rounded down, as trade does).
    expect(Number(m!.gold)).toBe(973);
    expect(charsApi.gold.tax(1000)).toBe(api().tax(1000));
  });

  it('unlocks both sides when an offer changes', async () => {
    const a = await join();
    const b = await join();
    await reach.chars.gold.change(a.id, 50, 'test');
    await open(a, b);
    send(a, lockMessage, {});
    send(b, lockMessage, {});
    await ticksUntil(
      ts,
      () => b.state?.mine.locked === true && b.state.theirs.locked === true,
      'locked',
    );
    send(a, offerMessage, { gold: 50, items: [] });
    await ticksUntil(ts, () => b.state?.theirs.gold === 50, 'changed');
    expect(b.state!.mine.locked).toBe(false);
    expect(b.state!.theirs.locked).toBe(false);
    send(a, cancelMessage, {});
    await ticksUntil(ts, () => b.state?.id === 0, 'cancelled');
    expect(await goldOf(a.id)).toBe(50);
  });

  it('refuses an item that cannot be traded', async () => {
    const a = await join();
    const b = await join();
    await reach.inv.add(a.id, [{ item: BOUND }], { reason: 'test' });
    await open(a, b);
    send(a, offerMessage, { gold: 0, items: [{ ...(await placeOf(a.id, BOUND)), quantity: 1 }] });
    await ticksUntil(ts, () => a.notices.includes('trade.error.bad_item'), 'refused');
    expect(b.state!.theirs.items).toEqual([]);
    send(a, cancelMessage, {});
  });

  it('changes nothing when the gold is gone by the time both confirm', async () => {
    const a = await join();
    const b = await join();
    await reach.inv.add(b.id, [{ item: ORE, quantity: 2 }], { reason: 'test' });
    await reach.chars.gold.change(a.id, 500, 'test');
    await open(a, b);
    send(a, offerMessage, { gold: 500, items: [] });
    send(b, offerMessage, { gold: 0, items: [{ ...(await placeOf(b.id, ORE)), quantity: 2 }] });
    await ticksUntil(
      ts,
      () => b.state?.theirs.gold === 500 && a.state?.theirs.items.length === 1,
      'offers',
    );
    send(a, lockMessage, {});
    send(b, lockMessage, {});
    await ticksUntil(
      ts,
      () => a.state?.mine.locked === true && a.state.theirs.locked === true,
      'locked',
    );
    // The gold leaves A's purse some other way before the confirm.
    await reach.chars.gold.change(a.id, -400, 'test');
    send(a, confirmMessage, {});
    send(b, confirmMessage, {});
    await ticksUntil(ts, () => a.notices.some((k) => k.startsWith('trade.error.')), 'refused');
    expect(a.notices.filter((k) => k.startsWith('trade.error.'))).toEqual([
      'trade.error.not_enough_gold',
    ]);
    // Not one item or coin moved, and the trade is open again, unlocked.
    expect(await goldOf(a.id)).toBe(100);
    expect(await goldOf(b.id)).toBe(0);
    expect(await countOf(b.id, ORE)).toBe(2);
    expect(await countOf(a.id, ORE)).toBe(0);
    expect(a.state!.id).toBeGreaterThan(0);
    expect(a.state!.mine.locked).toBe(false);
    send(a, cancelMessage, {});
  });

  it('ends the trade when one of them leaves', async () => {
    const a = await join();
    const b = await join();
    await open(a, b);
    a.client.close();
    await ticksUntil(ts, () => b.state?.id === 0, 'ended');
    expect(api().tradeOf(b.id)).toBeUndefined();
  });

  it('refuses a stranger who is not in the game, and oneself', async () => {
    const a = first;
    send(a, requestMessage, { name: a.name });
    send(a, requestMessage, { name: 'nobodyhere' });
    await ticksUntil(ts, () => a.notices.includes('trade.error.not_found'), 'refused');
    expect(a.notices).toContain('trade.error.self');
  });
});
