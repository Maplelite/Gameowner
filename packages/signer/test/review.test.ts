import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicKeyText, signRevocations } from '@mmorpg/licence';
import { Signer, defaultLimits } from '../src/signer.js';
import { FileEntryStore } from '../src/store.js';
import { TestAuthenticator } from '../src/testing.js';
import { addMachine, build, commandRequest, iso, licenceRequest, withPlan } from './helpers.js';

const hour = 3_600_000;
const day = 24 * hour;

const purge = (w: Parameters<typeof commandRequest>[0], overrides = {}, customer = 'c_1') =>
  commandRequest(w, { cmd: 'install.delete', args: { purge: true }, ...overrides }, customer);

afterEach(() => {
  vi.useRealTimers();
});

describe('a batch cannot be approved by the one who asked for a part of it', () => {
  it('refuses the approver when any command in the call is theirs', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const batch = [
      commandRequest(w, { actor: 'person:p_1' }),
      purge(w, { actor: 'staff:s_2', install: 'i_2' }),
    ];
    const challenge = w.signer.batchChallenge(batch) as Buffer;
    const result = await w.signer.signCommands(batch, staff.assert(challenge));
    expect(result.ok ? 'signed' : result.reason).toBe('approval-self');
  });

  it('still signs when the approver asked for none of them', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const batch = [commandRequest(w), purge(w, { actor: 'person:p_3', install: 'i_2' })];
    const challenge = w.signer.batchChallenge(batch) as Buffer;
    expect(
      (await w.signer.signCommands(batch, staff.assert(challenge), w.cosign.assert(challenge))).ok,
    ).toBe(true);
  });
});

describe('a staff member who asks also signs', () => {
  it('needs the requester own assertion, from the staff member named', async () => {
    const asker = new TestAuthenticator('staff:s_1');
    const approver = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [asker, approver] });
    const request = purge(w, { actor: 'staff:s_1' });
    const challenge = w.signer.commandChallenge(request) as Buffer;
    const alone = await w.signer.signCommand(request, approver.assert(challenge));
    expect(alone.ok ? 'signed' : alone.reason).toBe('approval-needed');
    const both = await w.signer.signCommand(
      request,
      approver.assert(challenge),
      asker.assert(challenge),
    );
    expect(both.ok).toBe(true);
    const entry = w.signer.entries.at(-1);
    expect(entry?.body.data).toMatchObject({ requesterApproval: { staff: 'staff:s_1' } });
  });
});

describe('an automatic purge is for the machine the install was deleted on', () => {
  async function deleted(w: Awaited<ReturnType<typeof build>>, machine: string) {
    const gone = await w.signer.signCommand(
      commandRequest(w, { cmd: 'install.delete', args: {}, machine }),
    );
    expect(gone.ok).toBe(true);
    await w.signer.shipLog();
    w.clock.advance(8 * day);
  }

  it('does not purge the live copy on another machine without a second approval', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await deleted(w, 'm_old');
    const live = await w.signer.signCommand(
      purge(w, { actor: 'system:retention', machine: 'm_live' }),
    );
    expect(live.ok ? 'signed' : live.reason).toBe('approval-needed');
    const same = await w.signer.signCommand(
      purge(w, { actor: 'system:retention', machine: 'm_old' }),
    );
    expect(same.ok).toBe(true);
  });

  it('forgets the deletion once the install is made again on that machine', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await deleted(w, 'm_1');
    const again = await w.signer.signCommand(
      commandRequest(w, { cmd: 'install.create', args: {}, machine: 'm_1' }),
    );
    expect(again.ok).toBe(true);
    const result = await w.signer.signCommand(purge(w, { actor: 'system:retention' }));
    expect(result.ok ? 'signed' : result.reason).toBe('approval-needed');
  });
});

describe('the limits can only be tightened', () => {
  it.each([
    { keptMs: 0 },
    { licenceMs: 365 * day },
    { coverGraceMs: 365 * day },
    { unshippedMs: Infinity },
    { destructiveFleetPerHour: 3000 },
    { skewMs: day },
    { bulkOver: 100 },
    { escrowCommandMs: day },
    { commandMs: day },
    { logRetentionMs: 1 },
    { licenceMs: Number.NaN },
  ])('open() refuses %j', async (limits) => {
    const w = await build();
    await expect(Signer.open({ ...w.config, limits })).rejects.toThrow(/tightened/);
  });

  it('refuses a name that is not a limit, and accepts the design values and tighter ones', async () => {
    const w = await build();
    await expect(Signer.open({ ...w.config, limits: { nonsense: 1 } as never })).rejects.toThrow(
      /not a signer limit/,
    );
    const signer = await Signer.open({
      ...w.config,
      limits: { ...defaultLimits, destructiveFleetPerHour: 1 },
    });
    expect(signer.head).not.toBeNull();
  });
});

describe('concurrent requests cannot pass a cap together', () => {
  it('signs exactly the cap of destructive commands at the design numbers', async () => {
    const w = await build();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        w.signer.signCommand(commandRequest(w, { cmd: 'install.export', args: {} })),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(defaultLimits.destructiveCustomerPerHour);
    expect(results.filter((r) => !r.ok && r.reason === 'customer-cap')).toHaveLength(3);
  });

  it('signs exactly the cap of ID tokens for a client', async () => {
    const w = await build({ limits: { idTokensPerClientPerMinute: 4 } });
    await w.signer.addClient('client_1');
    const iat = Math.floor(w.clock.now.getTime() / 1000);
    const results = await Promise.all(
      Array.from({ length: 9 }, () =>
        w.signer.signIdToken({
          client: 'client_1',
          claims: { sub: 'p_1', aud: 'client_1', iat, exp: iat + 60 },
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(4);
  });

  it('counts the hostile API naming a different customer for the same install', async () => {
    const w = await build();
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        w.signer.signCommand(commandRequest(w, { cmd: 'backup.restore', args: {} }, `c_fake_${i}`)),
      ),
    );
    // The install belongs to the first customer that named it; the rest are refused.
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === 'customer-mismatch')).toHaveLength(11);
  });
});

describe('a command id is signed once, and requests are bounded', () => {
  it('refuses the same id twice, in a call and across calls', async () => {
    const w = await build();
    const first = commandRequest(w, { id: 'cmd_same' });
    expect((await w.signer.signCommand(first)).ok).toBe(true);
    const again = await w.signer.signCommand(commandRequest(w, { id: 'cmd_same' }));
    expect(again.ok ? 'signed' : again.reason).toBe('command-replayed');
    const twice = await w.signer.signCommands([
      commandRequest(w, { id: 'cmd_x' }),
      commandRequest(w, { id: 'cmd_x' }),
    ]);
    expect(twice.ok ? 'signed' : twice.reason).toBe('command-replayed');
  });

  it('refuses a command with very large arguments', async () => {
    const w = await build();
    const big = commandRequest(w, { args: { text: 'x'.repeat(5_000_000) } });
    const result = await w.signer.signCommand(big);
    expect(result.ok ? 'signed' : result.reason).toBe('request-too-large');
  });

  it('refuses a licence request with very many limits', async () => {
    const w = await build();
    await withPlan(w);
    const limits = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`l${i}`, 1]));
    const result = await w.signer.signLicence(licenceRequest(w, { limits }));
    expect(result.ok ? 'signed' : result.reason).toBe('licence-malformed');
  });
});

describe('approvals that are malformed are refused, not thrown', () => {
  it.each([{ authenticatorData: 7 }, { clientDataJSON: null }, { signature: {} }, { extra: 'x' }])(
    '%j',
    async (broken) => {
      const staff = new TestAuthenticator('staff:s_2');
      const w = await build({ approvers: [staff] });
      const request = purge(w);
      const good = staff.assert(w.signer.commandChallenge(request) as Buffer);
      const result = await w.signer.signCommand(request, { ...good, ...broken } as never);
      expect(result.ok ? 'signed' : result.reason).toBe('approval-bad');
      expect(w.refusals.at(-1)?.reason).toBe('approval-bad');
    },
  );

  it('refuses to start with an approver whose key is not P-256', async () => {
    const w = await build();
    const other = generateKeyPairSync('ed25519');
    const config = {
      ...w.config,
      approvals: {
        rpId: 'staff.hub.test',
        origins: ['https://staff.hub.test'],
        approvers: [
          { staff: 'staff:s_2', credentialId: 'c', publicKey: publicKeyText(other.publicKey) },
        ],
      },
    };
    await expect(Signer.open(config)).rejects.toThrow(/P-256/);
  });
});

describe('a revocation list that was accepted survives a restart', () => {
  it('signs nothing with a revoked key after starting again', async () => {
    const w = await build();
    await w.signer.addClient('client_1');
    const list = signRevocations(w.root.privateKey, {
      v: 1,
      number: 1,
      issuedAt: iso(w.clock.now),
      keys: ['oidc-2026-11'],
      licences: [],
    });
    expect((await w.signer.acceptRevocations(list)).ok).toBe(true);
    expect(w.signer.entries.at(-1)?.body.kind).toBe('revocations');
    await w.signer.shipLog();
    const again = await Signer.open(w.config);
    const iat = Math.floor(w.clock.now.getTime() / 1000);
    const token = await again.signIdToken({
      client: 'client_1',
      claims: { sub: 'p_1', aud: 'client_1', iat, exp: iat + 60 },
    });
    expect(token.ok ? 'signed' : token.reason).toBe('key-unusable');
  });
});

describe('checkLog reads the disk', () => {
  function fileWorld() {
    const dir = mkdtempSync(join(tmpdir(), 'signer-check-'));
    const path = join(dir, 'signer.log');
    return { dir, path, store: new FileEntryStore(path) };
  }

  it('finds a word changed in a line, and a line cut off, while the signer runs', async () => {
    const { dir, path, store } = fileWorld();
    try {
      const w = await build({ entries: store as unknown as never });
      await withPlan(w);
      await w.signer.signLicence(licenceRequest(w));
      await w.signer.shipLog();
      expect((await w.signer.checkLog()).local.ok).toBe(true);
      const original = readFileSync(path, 'utf8');
      const lines = original.split('\n');
      lines[1] = (lines[1] as string).replace('suite', 'free!');
      writeFileSync(path, lines.join('\n'));
      expect((await w.signer.checkLog()).local.ok).toBe(false);
      writeFileSync(path, lines.slice(0, 2).join('\n') + '\n');
      expect((await w.signer.checkLog()).local.ok).toBe(false);
      writeFileSync(path, original);
      expect((await w.signer.checkLog()).local.ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the signer ships its own log', () => {
  it('sends entries on its timer and stops when closed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const w = await build({});
    const signer = await Signer.open({ ...w.config, shipEveryMs: 1000 });
    await withPlanOn(signer, w);
    await vi.advanceTimersByTimeAsync(1500);
    const names = await w.remote.list('signer-log/');
    expect(names.length).toBe(signer.entries.length);
    signer.close();
  });
});

async function withPlanOn(signer: Signer, w: Awaited<ReturnType<typeof build>>) {
  const { planEvent } = await import('./helpers.js');
  const result = await signer.acceptPlan(planEvent(w));
  if (!result.ok) throw new Error(result.message);
}

describe('storage down', () => {
  it('fails closed for every kind of signature', async () => {
    const w = await build();
    await withPlan(w);
    await addMachine(w, 'm_1');
    w.remote.unreachable = true;
    await expect(w.signer.shipLog()).rejects.toThrow();
    w.clock.advance(3 * 60_000);
    const fresh = {
      issuedAt: iso(w.clock.now),
      renewAfter: iso(new Date(w.clock.now.getTime() + hour)),
      expiresAt: iso(new Date(w.clock.now.getTime() + day)),
    };
    expect((await w.signer.signLicence(licenceRequest(w, fresh))).ok).toBe(false);
    expect((await w.signer.signCommand(commandRequest(w))).ok).toBe(false);
  });
});

describe('an install that may still run on a signed licence is not purged automatically', () => {
  it('counts the kept time from the end of the last licence, not from the withheld delete', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await withPlan(w);
    expect((await w.signer.signLicence(licenceRequest(w))).ok).toBe(true);
    w.clock.advance(60_000);
    const gone = await w.signer.signCommand(commandRequest(w, { cmd: 'install.delete', args: {} }));
    expect(gone.ok).toBe(true);
    await w.signer.shipLog();
    w.clock.advance(8 * day);
    const early = await w.signer.signCommand(purge(w, { actor: 'system:retention' }));
    expect(early.ok ? 'signed' : early.reason).toBe('approval-needed');
    w.clock.advance(14 * day);
    const late = await w.signer.signCommand(purge(w, { actor: 'system:retention' }));
    expect(late.ok ? 'signed' : late.reason).toBe('signed');
  });
});
