import { describe, expect, it } from 'vitest';
import { signRevocations, verifyLicence } from '@mmorpg/licence';
import { Signer } from '../src/signer.js';
import { TestAuthenticator } from '../src/testing.js';
import {
  build,
  iso,
  licenceRequest,
  withPlan,
  addMachine,
  certificate,
  type World,
} from './helpers.js';
import { newKeyPair } from '@mmorpg/licence';

const day = 86_400_000;

async function sign(w: World, overrides: Record<string, unknown> = {}) {
  return w.signer.signLicence(licenceRequest(w, overrides));
}

async function reason(w: World, overrides: Record<string, unknown> = {}) {
  const result = await sign(w, overrides);
  return result.ok ? 'signed' : result.reason;
}

describe('signing a licence', () => {
  it('signs a good licence that the licence package accepts', async () => {
    const w = await build();
    await withPlan(w);
    const result = await sign(w);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const check = verifyLicence(result.value, {
      trust: w.trust,
      now: w.clock.now,
      expect: { install: 'i_1', database: '7301234567890123456', machine: 'm_1', role: 'live' },
    });
    expect(check.ok).toBe(true);
  });

  it('refuses a licence over 14 days, and allows exactly 14', async () => {
    const w = await build();
    await withPlan(w, { coverEnd: '2027-06-01T00:00:00Z' });
    const over = iso(new Date(w.clock.now.getTime() + 14 * day + 1000));
    expect(await reason(w, { expiresAt: over })).toBe('licence-too-long');
    const exact = iso(new Date(w.clock.now.getTime() + 14 * day));
    expect(await reason(w, { expiresAt: exact })).toBe('signed');
  });

  it('refuses a licence that ends over 3 days after the plan cover, and allows exactly 3', async () => {
    const w = await build();
    // Cover ends in 2 days; 3 days of grace makes 5 days.
    const cover = new Date(w.clock.now.getTime() + 2 * day);
    await withPlan(w, { coverEnd: iso(cover) });
    const late = iso(new Date(cover.getTime() + 3 * day + 1000));
    expect(await reason(w, { expiresAt: late })).toBe('licence-past-cover');
    const exact = iso(new Date(cover.getTime() + 3 * day));
    expect(await reason(w, { expiresAt: exact })).toBe('signed');
  });

  it('refuses features beyond the plan', async () => {
    const w = await build();
    await withPlan(w);
    expect(await reason(w, { features: ['live', 'launcher'] })).toBe('features-beyond-plan');
    expect(await reason(w, { features: ['live', 'editor', 'hubSignIn'] })).toBe('signed');
  });

  it('refuses limits beyond the plan, and limits the plan does not have', async () => {
    const w = await build();
    await withPlan(w);
    expect(await reason(w, { limits: { playersOnline: 501 } })).toBe('limits-beyond-plan');
    expect(await reason(w, { limits: { playersOnline: 100, storageMb: 1 } })).toBe(
      'limits-beyond-plan',
    );
    expect(await reason(w, { limits: { playersOnline: 500 } })).toBe('signed');
  });

  it('refuses a licence that leaves out a limit the plan has', async () => {
    const w = await build();
    await withPlan(w);
    expect(await reason(w, { limits: {} })).toBe('limits-beyond-plan');
  });

  it('does not take names from Object.prototype as limits', async () => {
    const w = await build();
    await withPlan(w);
    for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
      const limits = JSON.parse(`{"playersOnline": 500, ${JSON.stringify(name)}: 1}`);
      expect(await reason(w, { limits })).toBe('limits-beyond-plan');
    }
  });

  it('binds an install to its customer: another customer cannot ask for it', async () => {
    const w = await build();
    await withPlan(w);
    await withPlan(w, { customer: 'c_2', number: 1 });
    expect(await reason(w, {})).toBe('signed');
    expect(await reason(w, { customer: 'c_2', licence: 'l_2' })).toBe('customer-mismatch');
  });

  it('refuses a request that is far too large', async () => {
    const w = await build();
    await withPlan(w);
    expect(await reason(w, { customerName: 'x'.repeat(70_000) })).toBe('request-too-large');
  });

  it('refuses hosted for a machine that is not ours, or added without a second approval', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await withPlan(w);
    expect(await reason(w, { hosted: true })).toBe('hosted-machine-not-ours');
    await addMachine(w, 'm_1', staff);
    expect(await reason(w, { hosted: true })).toBe('signed');
  });

  it('refuses a hosted licence for a machine added with no approver registered', async () => {
    const w = await build();
    await withPlan(w);
    await addMachine(w, 'm_1');
    expect(await reason(w, { hosted: true })).toBe('machine-not-approved');
    // A licence that is not hosted is not about our machines.
    expect(await reason(w, { hosted: false })).toBe('signed');
  });

  it('a hosted licence it signs passes the build check that takes hosted licences', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await withPlan(w);
    await addMachine(w, 'm_1', staff);
    const result = await sign(w, { hosted: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const check = verifyLicence(result.value, {
      trust: w.trust,
      now: w.clock.now,
      expect: { install: 'i_1', database: '7301234567890123456', acceptHosted: true },
    });
    expect(check.ok).toBe(true);
  });

  it('applies the 14-day and cover rules to hosted licences too', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await withPlan(w);
    await addMachine(w, 'm_1', staff);
    const far = iso(new Date(w.clock.now.getTime() + 15 * day));
    expect(await reason(w, { hosted: true, expiresAt: far })).toBe('licence-too-long');
  });

  it('refuses a customer with no plan, another plan, or a plan that is suspended or ended', async () => {
    const w = await build();
    expect(await reason(w)).toBe('licence-no-plan');
    await withPlan(w);
    expect(await reason(w, { plan: 'trial' })).toBe('licence-plan-mismatch');
    await withPlan(w, { number: 2, state: 'past-due' });
    expect(await reason(w)).toBe('signed');
    await withPlan(w, { number: 3, state: 'suspended' });
    expect(await reason(w)).toBe('plan-not-covered');
    await withPlan(w, { number: 4, state: 'ended' });
    expect(await reason(w)).toBe('plan-not-covered');
  });

  it('refuses a licence that is not issued now, or whose dates are out of order', async () => {
    const w = await build();
    await withPlan(w);
    const back = iso(new Date(w.clock.now.getTime() - 3_600_000));
    expect(await reason(w, { issuedAt: back })).toBe('licence-dates');
    const ahead = iso(new Date(w.clock.now.getTime() + 3_600_000));
    expect(await reason(w, { issuedAt: ahead })).toBe('licence-dates');
    expect(await reason(w, { renewAfter: iso(new Date(w.clock.now.getTime() - 1000)) })).toBe(
      'licence-dates',
    );
    expect(await reason(w, { expiresAt: iso(w.clock.now) })).toBe('licence-dates');
  });

  it('refuses a licence that is not inside its key certificate', async () => {
    const w = await build({ licenceNotAfter: '2026-11-20T00:00:00Z' });
    await withPlan(w);
    expect(await reason(w)).toBe('licence-key-dates'); // 14 days from 10 Nov ends 24 Nov
    const ok = iso(new Date(w.clock.now.getTime() + 10 * day));
    expect(await reason(w, { expiresAt: ok })).toBe('signed');
  });

  it('refuses a malformed licence or one that names another key', async () => {
    const w = await build();
    await withPlan(w);
    expect(await reason(w, { database: 'abc' })).toBe('licence-malformed');
    expect(await reason(w, { extra: 1 })).toBe('licence-malformed');
    expect(await reason(w, { keyId: 'other' })).toBe('licence-malformed');
  });

  it('signs nothing once its key is revoked', async () => {
    const w = await build();
    await withPlan(w);
    const list = signRevocations(w.root.privateKey, {
      v: 1,
      number: 1,
      issuedAt: iso(w.clock.now),
      keys: ['lic-2026-11'],
      licences: [],
    });
    expect((await w.signer.acceptRevocations(list)).ok).toBe(true);
    const result = await sign(w);
    expect(result.ok ? 'signed' : result.reason).toBe('key-unusable');
  });

  it('refuses a revocation list the root did not sign', async () => {
    const w = await build();
    const stranger = newKeyPair();
    const list = signRevocations(stranger.privateKey, {
      v: 1,
      number: 1,
      issuedAt: iso(w.clock.now),
      keys: ['lic-2026-11'],
      licences: [],
    });
    expect((await w.signer.acceptRevocations(list)).ok).toBe(false);
  });

  it('signs nothing after its key certificate has ended', async () => {
    const w = await build();
    await withPlan(w, { coverEnd: '2027-06-01T00:00:00Z' });
    await w.signer.shipLog();
    w.clock.advance(100 * day); // past 30 January 2027
    expect(await reason(w, { expiresAt: iso(new Date(w.clock.now.getTime() + day)) })).toBe(
      'key-unusable',
    );
  });
});

describe('starting the signer', () => {
  it('refuses to start with a key that does not match its certificate', async () => {
    const w = await build();
    const wrong = newKeyPair();
    const bad = {
      ...w.config,
      keys: {
        ...w.config.keys,
        licence: {
          ...w.config.keys.licence,
          certificate: certificate(w.root, 'licence', 'lic-2026-11', wrong.publicKey),
        },
      },
    };
    await expect(Signer.open(bad)).rejects.toThrow(/does not match/);
  });

  it('refuses to start with a certificate from another root', async () => {
    const w = await build();
    const bad = { ...w.config, trust: { root: newKeyPair().publicKey, revocations: null } };
    await expect(Signer.open(bad)).rejects.toThrow(/cannot be used/);
  });

  it('refuses to start with a key certified for another purpose', async () => {
    const w = await build();
    const bad = {
      ...w.config,
      keys: { ...w.config.keys, licence: w.config.keys.command },
    };
    await expect(Signer.open(bad)).rejects.toThrow(/cannot be used|four different keys/);
  });

  it('refuses to start when the log key is also a certified key', async () => {
    const w = await build();
    const bad = {
      ...w.config,
      keys: {
        ...w.config.keys,
        log: { ...w.config.keys.log, publicKey: w.config.keys.licence.certificate.body.publicKey },
      },
    };
    await expect(Signer.open(bad)).rejects.toThrow(/four different keys/);
  });
});
