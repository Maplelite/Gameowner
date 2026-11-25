import { createHmac, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalize, encode, newKeyPair } from '@mmorpg/licence';
import { signedBytes } from '../src/bytes.js';
import { planLabel } from '../src/plans.js';
import { newX25519Pair, open, seal } from '../src/seal.js';
import { TestAuthenticator } from '../src/testing.js';
import { addMachine, build, iso, planEvent, withPlan } from './helpers.js';

describe('plans the signer is told about', () => {
  it('takes a plan event signed by a plan source', async () => {
    const w = await build();
    expect((await w.signer.acceptPlan(planEvent(w))).ok).toBe(true);
    expect(w.signer.entries.at(-1)?.body.kind).toBe('plan');
  });

  it('refuses an event signed by a key that is not a plan source', async () => {
    const w = await build();
    const event = planEvent(w);
    const stranger = newKeyPair();
    const forged = {
      ...event,
      signature: encode(
        sign(null, signedBytes(planLabel, canonicalize(event.body)), stranger.privateKey),
      ),
    };
    const result = await w.signer.acceptPlan(forged);
    expect(result.ok ? 'taken' : result.reason).toBe('plan-event-bad');
  });

  it('refuses an event that names a source the signer does not have, or whose body was changed', async () => {
    const w = await build();
    const event = planEvent(w);
    expect((await w.signer.acceptPlan({ ...event, source: 'api' })).ok).toBe(false);
    const changed = { ...event, body: { ...event.body, limits: { playersOnline: 5000 } } };
    const result = await w.signer.acceptPlan(changed);
    expect(result.ok ? 'taken' : result.reason).toBe('plan-event-bad');
    expect((await w.signer.acceptPlan({ nonsense: 1 })).ok).toBe(false);
  });

  it('refuses an old event, so a lower plan or an older cover cannot be put back', async () => {
    const w = await build();
    await withPlan(w, { number: 5 });
    const old = await w.signer.acceptPlan(
      planEvent(w, { number: 4, limits: { playersOnline: 9999 } }),
    );
    expect(old.ok ? 'taken' : old.reason).toBe('plan-event-old');
    const clash = await w.signer.acceptPlan(
      planEvent(w, { number: 5, limits: { playersOnline: 9999 } }),
    );
    expect(clash.ok ? 'taken' : clash.reason).toBe('plan-event-old');
    const before = w.signer.entries.length;
    expect((await w.signer.acceptPlan(planEvent(w, { number: 5 }))).ok).toBe(true); // the same again
    // The same event again writes nothing, so it cannot fill the log.
    for (let i = 0; i < 20; i += 1) await w.signer.acceptPlan(planEvent(w, { number: 5 }));
    expect(w.signer.entries.length).toBe(before);
  });

  it('refuses a cover end far after the event, and one long before it is harmless', async () => {
    const w = await build();
    const far = await w.signer.acceptPlan(planEvent(w, { coverEnd: '9999-12-31T00:00:00Z' }));
    expect(far.ok ? 'taken' : far.reason).toBe('plan-event-bad');
    const near = await w.signer.acceptPlan(planEvent(w, { coverEnd: '2026-12-10T00:00:00Z' }));
    expect(near.ok).toBe(true);
  });

  it('takes no plan, client or machine while entries are stuck outside object storage', async () => {
    const w = await build();
    w.remote.unreachable = true;
    await expect(w.signer.shipLog()).rejects.toThrow();
    w.clock.advance(3 * 60_000);
    const plan = await w.signer.acceptPlan(planEvent(w, { issuedAt: iso(w.clock.now) }));
    expect(plan.ok ? 'taken' : plan.reason).toBe('log-unshipped');
    const client = await w.signer.addClient('client_9');
    expect(client.ok ? 'taken' : client.reason).toBe('log-unshipped');
  });

  it('a plan change takes hold for licences at once', async () => {
    const w = await build();
    await withPlan(w, { number: 1, limits: { playersOnline: 500 } });
    await withPlan(w, { number: 2, limits: { playersOnline: 100 } });
    const result = await w.signer.signLicence({
      v: 1,
      licence: 'l_1',
      customer: 'c_1',
      customerName: 'x',
      plan: 'suite',
      install: 'i_1',
      database: '1',
      machine: 'm_1',
      role: 'live',
      hosted: false,
      features: [],
      limits: { playersOnline: 500 },
      nonce: 'n_1',
      issuedAt: iso(w.clock.now),
      renewAfter: iso(w.clock.now),
      expiresAt: iso(new Date(w.clock.now.getTime() + 86_400_000)),
    });
    expect(result.ok ? 'signed' : result.reason).toBe('limits-beyond-plan');
  });
});

describe('the list of our machines', () => {
  it('adds a machine before approvers exist (H7g), capped per hour and logged', async () => {
    const w = await build({ limits: { machinesPerHour: 2 } });
    await addMachine(w, 'm_1');
    await addMachine(w, 'm_2');
    const pair = newX25519Pair();
    const third = await w.signer.addMachine({
      machine: 'm_3',
      x25519: pair.publicKey,
      actor: 'system:enrol',
      requestedAt: iso(w.clock.now),
    });
    expect(third.ok ? 'added' : third.reason).toBe('fleet-cap');
    expect(w.signer.isOurMachine('m_1')).toBe(true);
    expect(w.signer.isOurMachine('m_3')).toBe(false);
    expect(w.signer.entries.filter((e) => e.body.kind === 'machine-added')).toHaveLength(2);
  });

  it('needs a second staff approval once approvers are registered', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const pair = newX25519Pair();
    const request = {
      machine: 'm_1',
      x25519: pair.publicKey,
      actor: 'system:enrol',
      requestedAt: iso(w.clock.now),
    };
    const none = await w.signer.addMachine(request);
    expect(none.ok ? 'added' : none.reason).toBe('approval-needed');
    const other = await w.signer.addMachine({
      ...request,
      machine: 'm_2',
      approval: staff.assert(w.signer.machineChallenge(request) as Buffer),
    });
    expect(other.ok ? 'added' : other.reason).toBe('approval-bad');
    expect(w.signer.isOurMachine('m_1')).toBe(false);
    const challenge = w.signer.machineChallenge(request) as Buffer;
    // One signature is not enough: the second staff member signs too.
    const one = await w.signer.addMachine({ ...request, approval: staff.assert(challenge) });
    expect(one.ok ? 'added' : one.reason).toBe('approval-needed');
    const good = await w.signer.addMachine({
      ...request,
      approval: staff.assert(challenge),
      requesterApproval: w.cosign.assert(challenge),
    });
    expect(good.ok).toBe(true);
    expect(w.signer.isOurMachine('m_1')).toBe(true);
  });

  it('refuses a machine that is on the list already, so a key cannot be swapped by an add', async () => {
    const w = await build();
    await addMachine(w, 'm_1');
    const request = {
      machine: 'm_1',
      x25519: newX25519Pair().publicKey,
      actor: 'system:enrol',
      requestedAt: iso(w.clock.now),
    };
    const result = await w.signer.addMachine(request);
    expect(result.ok ? 'added' : result.reason).toBe('machine-exists');
  });

  it('refuses a request whose members are not strings', async () => {
    const w = await build();
    const request = {
      machine: { evil: 1 },
      x25519: newX25519Pair().publicKey,
      actor: 'system:enrol',
      requestedAt: iso(w.clock.now),
    };
    const result = await w.signer.addMachine(request as never);
    expect(result.ok ? 'added' : result.reason).toBe('machine-malformed');
  });

  it('refuses a malformed machine, a key that is not X25519, or a request not from now', async () => {
    const w = await build();
    const pair = newX25519Pair();
    const base = {
      machine: 'm_1',
      x25519: pair.publicKey,
      actor: 'system:enrol',
      requestedAt: iso(w.clock.now),
    };
    expect((await w.signer.addMachine({ ...base, machine: '' })).ok).toBe(false);
    expect((await w.signer.addMachine({ ...base, x25519: newKeyPair().publicKey })).ok).toBe(false);
    expect((await w.signer.addMachine({ ...base, x25519: 'zzz' })).ok).toBe(false);
    const old = iso(new Date(w.clock.now.getTime() - 3_600_000));
    expect((await w.signer.addMachine({ ...base, requestedAt: old })).ok).toBe(false);
  });
});

describe('sealed boxes', () => {
  it('open only for the key and the extra data they were sealed with', () => {
    const pair = newX25519Pair();
    const box = seal(pair.publicKey, Buffer.from('secret'), 'aad-1');
    expect(open(box, pair.privateKey, 'aad-1')?.toString()).toBe('secret');
    expect(open(box, pair.privateKey, 'aad-2')).toBeNull();
    expect(open(box, newX25519Pair().privateKey, 'aad-1')).toBeNull();
    expect(open({ ...box, tag: box.ciphertext }, pair.privateKey, 'aad-1')).toBeNull();
    expect(open({ ...box, ciphertext: 'AAAA' }, pair.privateKey, 'aad-1')).toBeNull();
  });

  it('are different every time', () => {
    const pair = newX25519Pair();
    const a = seal(pair.publicKey, Buffer.from('x'), 'a');
    const b = seal(pair.publicKey, Buffer.from('x'), 'a');
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });
});

describe("the billing provider's webhook, checked by the signer itself", () => {
  const secret = `whsec_${'a1b2c3d4'.repeat(5)}`;
  const catalogue = { suite: { features: ['live', 'editor'], limits: { playersOnline: 500 } } };

  async function billed(options: Parameters<typeof build>[0] = {}) {
    const w = await build(options);
    const config = { ...w.config, billing: { secrets: [secret], catalogue } };
    const signer = await (await import('../src/signer.js')).Signer.open(config);
    return { w, signer };
  }

  /**
   * A subscription event the way Stripe sends it (API version 2025-03-31 and later): the plan's
   * lookup key is on the item's price, the period end on the item, and the object carries much
   * more than the signer reads.
   */
  function stripeEvent(
    created: number,
    id: string,
    sub: Record<string, unknown> = {},
    item: Record<string, unknown> = {},
    price: Record<string, unknown> = {},
  ) {
    return JSON.stringify({
      id,
      object: 'event',
      api_version: '2025-03-31.basil',
      created,
      livemode: false,
      pending_webhooks: 1,
      request: { id: 'req_abc123', idempotency_key: null },
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_1Rabc',
          object: 'subscription',
          customer: 'c_1',
          status: 'active',
          cancel_at_period_end: false,
          collection_method: 'charge_automatically',
          currency: 'eur',
          default_payment_method: 'pm_1Rabc',
          latest_invoice: 'in_1Rabc',
          metadata: {},
          start_date: created - 86_400,
          items: {
            object: 'list',
            has_more: false,
            data: [
              {
                id: 'si_1Rabc',
                object: 'subscription_item',
                current_period_start: created - 10 * 86_400,
                current_period_end: created + 20 * 86_400,
                quantity: 1,
                price: {
                  id: 'price_1Rabc',
                  object: 'price',
                  active: true,
                  currency: 'eur',
                  lookup_key: 'suite',
                  product: 'prod_Rabc',
                  recurring: { interval: 'month', interval_count: 1 },
                  unit_amount: 1900,
                  ...price,
                },
                ...item,
              },
            ],
          },
          ...sub,
        },
        previous_attributes: { status: 'past_due' },
      },
    });
  }

  /** `overrides` may name `status`, `lookup_key` and `type`; they land where Stripe puts them. */
  function event(nowMs: number, overrides: Record<string, unknown> = {}, id = 'evt_1') {
    const created = Math.floor(nowMs / 1000);
    const { lookup_key, type, ...sub } = overrides;
    const body = stripeEvent(created, id, sub, {}, lookup_key ? { lookup_key } : {});
    const text = type ? body.replace('customer.subscription.updated', String(type)) : body;
    return { body: text, header: header(text, created) };
  }

  function header(body: string, t: number, key = secret) {
    const v1 = createHmac('sha256', key).update(`${t}.${body}`).digest('hex');
    return `t=${t},v1=${v1}`;
  }

  it('takes a signed event; features and limits come from its own catalogue', async () => {
    const { w, signer } = await billed();
    const e = event(w.clock.now.getTime());
    const result = await signer.acceptBillingEvent(e.body, e.header);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      customer: 'c_1',
      plan: 'suite',
      state: 'active',
      features: ['live', 'editor'],
      limits: { playersOnline: 500 },
    });
    expect(signer.entries.at(-1)?.body.data).toMatchObject({ eventId: 'evt_1' });
  });

  it('refuses a wrong secret, a changed body, a missing header and a stale time', async () => {
    const { w, signer } = await billed();
    const now = w.clock.now.getTime();
    const e = event(now);
    const t = Math.floor(now / 1000);
    const wrong = await signer.acceptBillingEvent(e.body, header(e.body, t, 'other'));
    expect(wrong.ok ? 'taken' : wrong.reason).toBe('plan-event-bad');
    const changed = await signer.acceptBillingEvent(e.body.replace('suite', 'other'), e.header);
    expect(changed.ok ? 'taken' : changed.reason).toBe('plan-event-bad');
    expect((await signer.acceptBillingEvent(e.body, 'v1=00')).ok).toBe(false);
    expect((await signer.acceptBillingEvent(e.body, 7 as never)).ok).toBe(false);
    const old = event(now - 10 * 60_000);
    const stale = await signer.acceptBillingEvent(old.body, old.header);
    expect(stale.ok ? 'taken' : stale.reason).toBe('plan-event-bad');
    expect(signer.entries.filter((x) => x.body.kind === 'plan')).toHaveLength(0);
  });

  it('refuses an event id seen before, also after a restart, and an older event', async () => {
    const { w, signer } = await billed();
    const now = w.clock.now.getTime();
    const e = event(now);
    expect((await signer.acceptBillingEvent(e.body, e.header)).ok).toBe(true);
    const replay = await signer.acceptBillingEvent(e.body, e.header);
    expect(replay.ok ? 'taken' : replay.reason).toBe('plan-event-old');
    await signer.shipLog();
    const again = await (
      await import('../src/signer.js')
    ).Signer.open({
      ...w.config,
      billing: { secrets: [secret], catalogue },
    });
    const replayed = await again.acceptBillingEvent(e.body, e.header);
    expect(replayed.ok ? 'taken' : replayed.reason).toBe('plan-event-old');
    // An older subscription state, with a new event id, cannot put an old plan back.
    const older = event(now - 60_000, { status: 'canceled' }, 'evt_0');
    const stale = await again.acceptBillingEvent(older.body, older.header);
    expect(stale.ok ? 'taken' : stale.reason).toBe('plan-event-old');
  });

  it('refuses a plan that is not in the catalogue and an unrelated event type', async () => {
    const { w, signer } = await billed();
    const now = w.clock.now.getTime();
    const e = event(now, { lookup_key: 'platinum' });
    const unknown = await signer.acceptBillingEvent(e.body, e.header);
    expect(unknown.ok ? 'taken' : unknown.reason).toBe('plan-event-bad');
    const proto = event(now, { lookup_key: 'constructor' });
    expect((await signer.acceptBillingEvent(proto.body, proto.header)).ok).toBe(false);
    const other = JSON.stringify({ id: 'evt_9', type: 'charge.refunded', created: 1, data: {} });
    const t = Math.floor(now / 1000);
    expect((await signer.acceptBillingEvent(other, header(other, t))).ok).toBe(false);
  });

  it('a signer with no billing source takes no billing event', async () => {
    const w = await build();
    const e = event(w.clock.now.getTime());
    const result = await w.signer.acceptBillingEvent(e.body, e.header);
    expect(result.ok ? 'taken' : result.reason).toBe('plan-event-bad');
  });

  it('a past-due or cancelled subscription holds the licence rules to its state', async () => {
    const { w, signer } = await billed();
    const e = event(w.clock.now.getTime(), { status: 'canceled' });
    const result = await signer.acceptBillingEvent(e.body, e.header);
    expect(result.ok && result.value.state).toBe('ended');
  });
});
