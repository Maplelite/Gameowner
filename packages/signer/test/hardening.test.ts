import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { canonicalize, signRevocations } from '@mmorpg/licence';
import { remoteName } from '../src/log.js';
import { newX25519Pair } from '../src/seal.js';
import { Signer, restoreTestActor, type EscrowRequest } from '../src/signer.js';
import { MemoryEntryStore, MemoryObjectStore } from '../src/store.js';
import { TestAuthenticator } from '../src/testing.js';
import { escrowAad, seal } from './helpers.js';
import {
  addMachine,
  build,
  commandRequest,
  iso,
  licenceRequest,
  planEvent,
  withPlan,
  type World,
} from './helpers.js';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const purge = (w: World, overrides: Record<string, unknown> = {}, customer = 'c_1') =>
  commandRequest(w, { cmd: 'install.delete', args: { purge: true }, ...overrides }, customer);

describe('billing config is checked when the signer starts', () => {
  const catalogue = { suite: { features: ['live'], limits: { playersOnline: 500 } } };
  const good = `whsec_${'a1b2c3d4'.repeat(5)}`;

  it.each([[['']], [['short']], [[good, '']], [[`${good} `]]])(
    'refuses secrets %j, so the empty key cannot sign a plan',
    async (secrets) => {
      const w = await build();
      await expect(Signer.open({ ...w.config, billing: { secrets, catalogue } })).rejects.toThrow(
        /secret/,
      );
    },
  );

  it('refuses a catalogue whose features are not ids or whose limits are not whole numbers', async () => {
    const w = await build();
    const cases: Record<string, { features: string[]; limits: Record<string, number> }>[] = [
      { suite: { features: [''], limits: {} } },
      { suite: { features: ['live'], limits: { playersOnline: -1 } } },
      { suite: { features: ['live'], limits: { playersOnline: 1.5 } } },
    ];
    for (const bad of cases) {
      await expect(
        Signer.open({ ...w.config, billing: { secrets: [good], catalogue: bad } }),
      ).rejects.toThrow(/catalogue/);
    }
    const ok = await Signer.open({ ...w.config, billing: { secrets: [good], catalogue } });
    ok.close();
  });
});

type Item = { price: { lookup_key: string | null }; current_period_end?: number };
type Stripe = { data: { object: { items: { data: Item[] } } } };

describe('a real Stripe subscription event', () => {
  const secret = `whsec_${'a1b2c3d4'.repeat(5)}`;
  const catalogue = {
    suite: { features: ['live', 'editor'], limits: { playersOnline: 500 } },
    basic: { features: ['live'], limits: { playersOnline: 50 } },
  };

  /** Shaped like the payload Stripe sends for customer.subscription.updated (API 2025-03-31). */
  function stripe(created: number, id: string, status: string, lookupKey: string, top = false) {
    const periodEnd = created + 20 * 86_400;
    return JSON.stringify({
      id,
      object: 'event',
      api_version: top ? '2024-06-20' : '2025-03-31.basil',
      created,
      livemode: true,
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_1RxYz',
          object: 'subscription',
          customer: 'cus_9s6XKzkNRiz8i3',
          status,
          ...(top ? { current_period_end: periodEnd } : {}),
          items: {
            object: 'list',
            data: [
              {
                id: 'si_Q1',
                object: 'subscription_item',
                ...(top ? {} : { current_period_end: periodEnd }),
                price: { id: 'price_1', object: 'price', lookup_key: lookupKey, unit_amount: 1900 },
              },
            ],
          },
        },
        previous_attributes: {},
      },
    });
  }

  const signHeader = (body: string, t: number) =>
    `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

  async function billed() {
    const w = await build();
    const signer = await Signer.open({ ...w.config, billing: { secrets: [secret], catalogue } });
    return { w, signer };
  }

  it('is taken: plan from the item price, period end from the item or the old top level', async () => {
    const { w, signer } = await billed();
    const t = Math.floor(w.clock.now.getTime() / 1000);
    const a = stripe(t, 'evt_a', 'active', 'suite');
    const first = await signer.acceptBillingEvent(a, signHeader(a, t));
    expect(first.ok ? first.value : first.message).toMatchObject({
      customer: 'cus_9s6XKzkNRiz8i3',
      plan: 'suite',
      state: 'active',
      coverEnd: new Date((t + 20 * 86_400) * 1000).toISOString().slice(0, 19) + 'Z',
    });
    const b = stripe(t + 1, 'evt_b', 'active', 'suite', true);
    const second = await signer.acceptBillingEvent(b, signHeader(b, t + 1));
    expect(second.ok ? second.value.coverEnd : second.message).toBe(
      new Date((t + 1 + 20 * 86_400) * 1000).toISOString().slice(0, 19) + 'Z',
    );
  });

  it.each([
    ['incomplete', 'suspended'],
    ['paused', 'suspended'],
    ['past_due', 'past-due'],
  ])('maps the Stripe status %s to %s', async (status, state) => {
    const { w, signer } = await billed();
    const t = Math.floor(w.clock.now.getTime() / 1000);
    const body = stripe(t, 'evt_s', status, 'suite');
    const result = await signer.acceptBillingEvent(body, signHeader(body, t));
    expect(result.ok ? result.value.state : result.message).toBe(state);
  });

  it('covers a past_due subscription only to the retry period, not the unpaid next period', async () => {
    const { w, signer } = await billed();
    const t = Math.floor(w.clock.now.getTime() / 1000);
    const body = stripe(t, 'evt_pd', 'past_due', 'suite');
    const result = await signer.acceptBillingEvent(body, signHeader(body, t));
    // The period end is 20 days out; the retry period (14 days from the event) is shorter.
    expect(result.ok ? result.value.coverEnd : result.message).toBe(
      new Date((t + 14 * 86_400) * 1000).toISOString().slice(0, 19) + 'Z',
    );
    w.clock.advance(5 * 86_400_000);
    await signer.shipLog();
    const late = await signer.signLicence(
      licenceRequest(w, { customer: 'cus_9s6XKzkNRiz8i3', plan: 'suite' }),
    );
    expect(late.ok ? 'signed' : late.reason).toBe('licence-past-cover');
  });

  it('refuses a subscription with no item, no lookup key or no period end', async () => {
    const { w, signer } = await billed();
    const t = Math.floor(w.clock.now.getTime() / 1000);
    const base = JSON.parse(stripe(t, 'evt_x', 'active', 'suite'));
    const variants = [
      (o: Stripe) => (o.data.object.items.data = []),
      (o: Stripe) => ((o.data.object.items.data[0] as Item).price.lookup_key = null),
      (o: Stripe) => delete (o.data.object.items.data[0] as Item).current_period_end,
    ];
    for (const [i, change] of variants.entries()) {
      const o = structuredClone(base);
      o.id = `evt_x${i}`;
      change(o);
      const body = JSON.stringify(o);
      const result = await signer.acceptBillingEvent(body, signHeader(body, t));
      expect(result.ok ? 'taken' : result.reason).toBe('plan-event-bad');
    }
  });

  it('takes two genuine events in the same second: the later one taken wins, also after a restart', async () => {
    const { w, signer } = await billed();
    const t = Math.floor(w.clock.now.getTime() / 1000);
    const a = stripe(t, 'evt_1', 'active', 'suite');
    const b = stripe(t, 'evt_2', 'unpaid', 'basic');
    expect((await signer.acceptBillingEvent(a, signHeader(a, t))).ok).toBe(true);
    const second = await signer.acceptBillingEvent(b, signHeader(b, t));
    expect(second.ok ? second.value : second.message).toMatchObject({
      plan: 'basic',
      state: 'suspended',
    });
    // Stripe's retry of the first is the same id: refused, so it cannot undo the second.
    const retry = await signer.acceptBillingEvent(a, signHeader(a, t));
    expect(retry.ok ? 'taken' : retry.reason).toBe('plan-event-old');
    await signer.shipLog();
    const again = await Signer.open({ ...w.config, billing: { secrets: [secret], catalogue } });
    const licence = await again.signLicence(
      licenceRequest(w, {
        customer: 'cus_9s6XKzkNRiz8i3',
        plan: 'basic',
        features: ['live'],
        limits: { playersOnline: 50 },
      }),
    );
    expect(licence.ok ? 'signed' : licence.reason).toBe('plan-not-covered');
  });
});

describe('the label of the requester does not decide how many signatures are needed', () => {
  it('a purge relabelled as system or person still needs two staff members', async () => {
    const s1 = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1] });
    for (const actor of ['system:panel', 'person:x']) {
      const request = purge(w, { actor });
      const challenge = w.signer.commandChallenge(request) as Buffer;
      const alone = await w.signer.signCommand(request, s1.assert(challenge));
      expect(alone.ok ? 'signed' : alone.reason).toBe('approval-needed');
    }
    // A label that names the first signer is refused outright.
    const self = purge(w, { actor: 'person:s_1' });
    const selfAsk = await w.signer.signCommand(
      self,
      s1.assert(w.signer.commandChallenge(self) as Buffer),
    );
    expect(selfAsk.ok ? 'signed' : selfAsk.reason).toBe('approval-self');
    const request = purge(w, { actor: 'system:panel' });
    const challenge = w.signer.commandChallenge(request) as Buffer;
    const both = await w.signer.signCommand(
      request,
      s1.assert(challenge),
      w.cosign.assert(challenge),
    );
    expect(both.ok).toBe(true);
  });

  it('the one key cannot sign twice, nor a second credential of the same staff member', async () => {
    const s1 = new TestAuthenticator('staff:s_1');
    const s1b = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1, s1b] });
    const request = purge(w, { actor: 'system:panel' });
    const challenge = w.signer.commandChallenge(request) as Buffer;
    const twice = await w.signer.signCommand(request, s1.assert(challenge), s1.assert(challenge));
    expect(twice.ok ? 'signed' : twice.reason).toBe('approval-bad');
    const sameMember = await w.signer.signCommand(
      request,
      s1.assert(challenge),
      s1b.assert(challenge),
    );
    expect(sameMember.ok ? 'signed' : sameMember.reason).toBe('approval-bad');
  });

  it('a label that names the second signer is refused', async () => {
    const s1 = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1] });
    const request = purge(w, { actor: 'person:s_cosign' });
    const challenge = w.signer.commandChallenge(request) as Buffer;
    const result = await w.signer.signCommand(
      request,
      s1.assert(challenge),
      w.cosign.assert(challenge),
    );
    expect(result.ok ? 'signed' : result.reason).toBe('approval-self');
  });

  it('a bulk action and an escrow opening relabelled need two as well', async () => {
    const s1 = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1] });
    const batch = Array.from({ length: 6 }, () => commandRequest(w, { actor: 'system:panel' }));
    const bc = w.signer.batchChallenge(batch) as Buffer;
    const bulk = await w.signer.signCommands(batch, s1.assert(bc));
    expect(bulk.ok ? 'signed' : bulk.reason).toBe('approval-needed');

    const machineKey = await addMachine(w, 'm_2', s1);
    expect(machineKey.publicKey).toBeTruthy();
    await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_move', cmd: 'install.move-in', machine: 'm_2', args: {} }),
    );
    const request: EscrowRequest = {
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_2',
      purpose: 'move',
      kind: 'backup-key',
      command: 'cmd_move',
      sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
      actor: 'system:panel',
      requestedAt: iso(w.clock.now),
    };
    const ec = w.signer.escrowChallenge(request);
    const one = await w.signer.openEscrow({ ...request, approval: s1.assert(ec) });
    expect(one.ok ? 'opened' : one.reason).toBe('approval-needed');
  });
});

describe('a live install cannot be purged without approval after a delete that never arrived', () => {
  async function deletedThenUsed(use: (w: World) => Promise<void>) {
    const s1 = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1] });
    await withPlan(w);
    const gone = await w.signer.signCommand(commandRequest(w, { cmd: 'install.delete', args: {} }));
    expect(gone.ok).toBe(true);
    await w.signer.shipLog();
    w.clock.advance(day);
    await use(w);
    await w.signer.shipLog();
    w.clock.advance(7 * day);
    return w;
  }

  it('a command for it in between clears the deletion', async () => {
    const w = await deletedThenUsed(async (w) => {
      expect((await w.signer.signCommand(commandRequest(w))).ok).toBe(true);
    });
    const result = await w.signer.signCommand(purge(w, { actor: 'system:retention' }));
    expect(result.ok ? 'signed' : result.reason).toBe('approval-needed');
  });

  it('a licence for it in between clears the deletion, also after a restart', async () => {
    const w = await deletedThenUsed(async (w) => {
      const licence = await w.signer.signLicence(licenceRequest(w));
      expect(licence.ok).toBe(true);
    });
    const again = await Signer.open(w.config);
    const result = await again.signCommand(purge(w, { actor: 'system:retention' }));
    expect(result.ok ? 'signed' : result.reason).toBe('approval-needed');
  });

  it('a delete alone still ends in an automatic purge, and a licence for another install does not clear it', async () => {
    const w = await deletedThenUsed(async (w) => {
      const other = await w.signer.signLicence(
        licenceRequest(w, { install: 'i_2', licence: 'l_2' }),
      );
      expect(other.ok).toBe(true);
    });
    const result = await w.signer.signCommand(purge(w, { actor: 'system:retention' }));
    expect(result.ok).toBe(true);
  });
});

describe('revocation lists', () => {
  const list = (w: World, number = 1, keys: string[] = ['oidc-2026-11']) =>
    signRevocations(w.root.privateKey, {
      v: 1,
      number,
      issuedAt: iso(w.clock.now),
      keys,
      licences: [],
    });

  it('the same list again writes nothing', async () => {
    const w = await build();
    const l = list(w);
    expect((await w.signer.acceptRevocations(l)).ok).toBe(true);
    const before = w.signer.entries.length;
    for (let i = 0; i < 50; i += 1) expect((await w.signer.acceptRevocations(l)).ok).toBe(true);
    expect(w.signer.entries.length).toBe(before);
    expect((await w.signer.acceptRevocations(list(w, 2))).ok).toBe(true);
    expect(w.signer.entries.length).toBe(before + 1);
  });

  it('is taken and kept while entries wait for object storage, and applied after a restart', async () => {
    const w = await build();
    await w.signer.addClient('client_1');
    await w.signer.shipLog();
    w.remote.unreachable = true;
    await w.signer.addClient('client_2');
    w.clock.advance(3 * minute);
    // Nothing else is signed now, but a list only tightens, so it is not refused.
    const cmd = await w.signer.signCommand(commandRequest(w));
    expect(cmd.ok ? 'signed' : cmd.reason).toBe('log-unshipped');
    expect((await w.signer.acceptRevocations(list(w))).ok).toBe(true);
    expect(w.signer.entries.at(-1)?.body.kind).toBe('revocations');
    w.remote.unreachable = false;
    await w.signer.shipLog();
    const again = await Signer.open(w.config);
    const iat = Math.floor(w.clock.now.getTime() / 1000);
    const token = await again.signIdToken({
      client: 'client_1',
      claims: { sub: 'p', aud: 'client_1', iat, exp: iat + 60 },
    });
    expect(token.ok ? 'signed' : token.reason).toBe('key-unusable');
  });
});

describe('a command id is signed once, for good', () => {
  it('is refused again after the escrow window, and after a restart', async () => {
    const w = await build();
    const first = await w.signer.signCommand(commandRequest(w, { id: 'cmd_same' }));
    expect(first.ok).toBe(true);
    await w.signer.shipLog();
    w.clock.advance(31 * minute);
    // A later command prunes the short-lived list the escrow check uses.
    expect((await w.signer.signCommand(commandRequest(w))).ok).toBe(true);
    const again = await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_same', cmd: 'install.stop', args: {} }),
    );
    expect(again.ok ? 'signed' : again.reason).toBe('command-replayed');
    await w.signer.shipLog();
    const restarted = await Signer.open(w.config);
    const third = await restarted.signCommand(
      commandRequest(w, { id: 'cmd_same', cmd: 'install.stop', args: {} }),
    );
    expect(third.ok ? 'signed' : third.reason).toBe('command-replayed');
  });
});

describe('text with no canonical form is refused, not thrown', () => {
  it('a command argument, a licence name and an escrow box with a lone surrogate', async () => {
    const s1 = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1] });
    await withPlan(w);
    const cmd = await w.signer.signCommand(commandRequest(w, { args: { note: '\ud800' } }));
    expect(cmd.ok ? 'signed' : cmd.reason).toBe('command-malformed');
    expect(w.signer.commandChallenge(commandRequest(w, { args: { note: '\ud800' } }))).toBeNull();
    const licence = await w.signer.signLicence(licenceRequest(w, { customerName: 'x\udc00' }));
    expect(licence.ok ? 'signed' : licence.reason).toBe('licence-malformed');

    await addMachine(w, 'm_2', s1, 'spare');
    await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_move', cmd: 'install.move-in', machine: 'm_2', args: {} }),
    );
    const escrow = await w.signer.openEscrow({
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_2',
      purpose: 'move',
      kind: 'backup-key',
      command: 'cmd_move',
      sealed: { x: '\ud800' } as never,
      actor: 'person:p_1',
      requestedAt: iso(w.clock.now),
    });
    expect(escrow.ok ? 'opened' : escrow.reason).toBe('escrow-purpose');
    expect(w.refusals.map((r) => r.reason)).toEqual(
      expect.arrayContaining(['command-malformed', 'licence-malformed', 'escrow-purpose']),
    );
  });

  it('a plan event with a lone surrogate', async () => {
    const w = await build();
    const event = planEvent(w);
    const result = await w.signer.acceptPlan({
      ...event,
      body: { ...event.body, plan: 'su\ud800ite' },
    });
    expect(result.ok ? 'taken' : result.reason).toBe('plan-event-bad');
  });
});

describe('the automatic restore test', () => {
  async function setup(role: 'host' | 'spare') {
    const s1 = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [s1] });
    await addMachine(w, 'm_2', s1, role);
    const open = async (id: string, install = 'i_1') => {
      const signed = await w.signer.signCommand(
        commandRequest(w, { id, cmd: 'backup.verify', machine: 'm_2', install, args: {} }),
      );
      expect(signed.ok).toBe(true);
      const result = await w.signer.openEscrow({
        customer: 'c_1',
        install,
        machine: 'm_2',
        purpose: 'restore-test',
        kind: 'backup-key',
        command: id,
        sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad(install, 'backup-key')),
        actor: restoreTestActor,
        requestedAt: iso(w.clock.now),
      });
      return result.ok ? 'opened' : result.reason;
    };
    return { w, open };
  }

  it('goes to a hosting machine only with approvals, never on its own', async () => {
    const { open } = await setup('host');
    expect(await open('cmd_1')).toBe('approval-needed');
  });

  it('goes to the spare machine once a week per install', async () => {
    const { w, open } = await setup('spare');
    expect(await open('cmd_1')).toBe('opened');
    w.clock.advance(day);
    await w.signer.shipLog();
    expect(await open('cmd_2')).toBe('approval-needed');
    expect(await open('cmd_3', 'i_2')).toBe('opened');
    w.clock.advance(7 * day);
    await w.signer.shipLog();
    expect(await open('cmd_4')).toBe('opened');
  });

  it('keeps the weekly record across a restart', async () => {
    const { w, open } = await setup('spare');
    expect(await open('cmd_1')).toBe('opened');
    await w.signer.shipLog();
    const again = await Signer.open(w.config);
    const signed = await again.signCommand(
      commandRequest(w, { id: 'cmd_2', cmd: 'backup.verify', machine: 'm_2', args: {} }),
    );
    expect(signed.ok).toBe(true);
    const result = await again.openEscrow({
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_2',
      purpose: 'restore-test',
      kind: 'backup-key',
      command: 'cmd_2',
      sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
      actor: restoreTestActor,
      requestedAt: iso(w.clock.now),
    });
    expect(result.ok ? 'opened' : result.reason).toBe('approval-needed');
  });
});

describe('a machine enrolled before approvers existed', () => {
  it('can be approved by two staff members, and stays approved after a restart', async () => {
    const w = await build();
    const pair = await addMachine(w, 'm_1');
    expect(w.signer.isApprovedMachine('m_1')).toBe(false);
    await w.signer.shipLog();

    const s1 = new TestAuthenticator('staff:s_1');
    const approvals = { rpId: 'staff.hub.test', origins: ['https://staff.hub.test'] };
    const signer = await Signer.open({
      ...w.config,
      approvals: { ...approvals, approvers: [s1.approver, w.cosign.approver] },
    });
    const request = {
      machine: 'm_1',
      x25519: pair.publicKey,
      role: 'spare' as const,
      actor: 'system:enrol',
      requestedAt: iso(w.clock.now),
    };
    const challenge = signer.machineChallenge(request, true) as Buffer;
    // An approval for adding it is not one for approving it, and one signature is not enough.
    const wrongKind = await signer.approveMachine({
      ...request,
      approval: s1.assert(signer.machineChallenge(request) as Buffer),
      requesterApproval: w.cosign.assert(signer.machineChallenge(request) as Buffer),
    });
    expect(wrongKind.ok ? 'approved' : wrongKind.reason).toBe('approval-bad');
    const one = await signer.approveMachine({ ...request, approval: s1.assert(challenge) });
    expect(one.ok ? 'approved' : one.reason).toBe('approval-needed');
    const other = await signer.approveMachine({
      ...request,
      x25519: newX25519Pair().publicKey,
      approval: s1.assert(challenge),
      requesterApproval: w.cosign.assert(challenge),
    });
    expect(other.ok ? 'approved' : other.reason).toBe('machine-malformed');
    const good = await signer.approveMachine({
      ...request,
      approval: s1.assert(challenge),
      requesterApproval: w.cosign.assert(challenge),
    });
    expect(good.ok).toBe(true);
    expect(signer.isApprovedMachine('m_1')).toBe(true);
    const twice = await signer.approveMachine({
      ...request,
      approval: s1.assert(challenge),
      requesterApproval: w.cosign.assert(challenge),
    });
    expect(twice.ok ? 'approved' : twice.reason).toBe('machine-exists');

    await signer.shipLog();
    const restarted = await Signer.open({
      ...w.config,
      approvals: { ...approvals, approvers: [s1.approver, w.cosign.approver] },
    });
    expect(restarted.isApprovedMachine('m_1')).toBe(true);
    await withPlan({ ...w, signer: restarted } as World);
    const hosted = await restarted.signLicence(licenceRequest(w, { hosted: true }));
    expect(hosted.ok ? 'signed' : hosted.reason).toBe('signed');
  });
});

describe('shipping the log', () => {
  class CountingStore extends MemoryObjectStore {
    gets = 0;
    override async get(name: string) {
      this.gets += 1;
      return super.get(name);
    }
  }

  it('writes first and reads nothing back in the usual case', async () => {
    const remote = new CountingStore();
    const w = await build({ remote });
    for (let i = 0; i < 5; i += 1) await w.signer.addClient(`client_${i}`);
    const readsBefore = remote.gets;
    const sent = await w.signer.shipLog();
    expect(sent).toBeGreaterThan(5);
    expect(remote.gets).toBe(readsBefore);
    expect((await w.signer.checkLog()).remote.ok).toBe(true);
  });

  it('takes an object already there to the letter, and stops when storage is down', async () => {
    const remote = new MemoryObjectStore();
    const w = await build({ remote });
    const first = w.signer.entries[0];
    if (!first) throw new Error('no entry');
    await remote.put(remoteName(first.body.seq), canonicalize(first), { lockUntil: new Date(0) });
    await w.signer.addClient('client_1');
    expect(await w.signer.shipLog()).toBe(w.signer.entries.length - 1);
    await w.signer.addClient('client_2');
    remote.unreachable = true;
    await expect(w.signer.shipLog()).rejects.toThrow(/reached/);
    remote.unreachable = false;
    await w.signer.shipLog();
    expect((await w.signer.checkLog()).remote.ok).toBe(true);
  });

  it('reports a fork from the timer through onShipError instead of swallowing it', async () => {
    const errors: unknown[] = [];
    const remote = new MemoryObjectStore();
    const w = await build({ remote: new MemoryObjectStore() });
    const timed = await Signer.open({
      ...w.config,
      entries: new MemoryEntryStore(),
      remote,
      shipEveryMs: 40,
      onShipError: (error) => errors.push(error),
    });
    try {
      // Someone with the storage account writes another entry under the name of the next one.
      await remote.put(remoteName(2), '{"forged":true}', {
        lockUntil: new Date(Date.now() + day),
      });
      expect((await timed.addClient('client_1')).ok).toBe(true);
      await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 2000 });
      expect(String((errors[0] as Error).message)).toMatch(/forked/);
    } finally {
      timed.close();
    }
  });

  it('falls back to onRefusal when no ship hook is given', async () => {
    const remote = new MemoryObjectStore();
    const w = await build({ remote: new MemoryObjectStore() });
    const seen: string[] = [];
    const timed = await Signer.open({
      ...w.config,
      entries: new MemoryEntryStore(),
      remote,
      shipEveryMs: 40,
      onRefusal: (event) => seen.push(`${event.what}: ${event.message}`),
    });
    try {
      await remote.put(remoteName(2), '{"forged":true}', {
        lockUntil: new Date(Date.now() + day),
      });
      await timed.addClient('client_1');
      await vi.waitFor(() => expect(seen.some((m) => m.includes('forked'))).toBe(true), {
        timeout: 2000,
      });
    } finally {
      timed.close();
    }
  });
});
