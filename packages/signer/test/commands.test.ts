import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '@mmorpg/licence';
import { checkApproval } from '../src/approval.js';
import { TestAuthenticator } from '../src/testing.js';
import { build, commandRequest, iso, type World } from './helpers.js';

const minute = 60_000;
const hour = 60 * minute;

async function reason(
  w: World,
  request = commandRequest(w),
  approval?: Parameters<World['signer']['signCommand']>[1],
) {
  // A given approval comes with the second staff member's, as every approval needs.
  const second =
    approval && w.signer.commandChallenge(request)
      ? w.cosign.assert(w.signer.commandChallenge(request) as Buffer)
      : undefined;
  const result = await w.signer.signCommand(request, approval, second);
  return result.ok ? 'signed' : result.reason;
}

const purge = (w: World, overrides: Record<string, unknown> = {}, customer = 'c_1') =>
  commandRequest(w, { cmd: 'install.delete', args: { purge: true }, ...overrides }, customer);

describe('signing a command', () => {
  it('signs a good command that the licence package accepts', async () => {
    const w = await build();
    const result = await w.signer.signCommand(commandRequest(w));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const check = verifyCommand(result.value, {
      trust: w.trust,
      now: w.clock.now,
      machine: 'm_1',
      installs: ['i_1'],
    });
    expect(check.ok).toBe(true);
  });

  it('refuses a command that lasts over 10 minutes, and allows exactly 10', async () => {
    const w = await build();
    const over = iso(new Date(w.clock.now.getTime() + 10 * minute + 1000));
    expect(await reason(w, commandRequest(w, { expiresAt: over }))).toBe('command-too-long');
    const exact = iso(new Date(w.clock.now.getTime() + 10 * minute));
    expect(await reason(w, commandRequest(w, { expiresAt: exact }))).toBe('signed');
  });

  it('refuses a command that ends before it starts', async () => {
    const w = await build();
    expect(await reason(w, commandRequest(w, { expiresAt: iso(w.clock.now) }))).toBe(
      'command-dates',
    );
  });

  it('refuses a command not issued now, so none can be stored for later', async () => {
    const w = await build();
    const later = new Date(w.clock.now.getTime() + 30 * minute);
    const request = commandRequest(w, {
      issuedAt: iso(later),
      expiresAt: iso(new Date(later.getTime() + minute)),
    });
    expect(await reason(w, request)).toBe('command-dates');
    const earlier = new Date(w.clock.now.getTime() - 30 * minute);
    const old = commandRequest(w, {
      issuedAt: iso(earlier),
      expiresAt: iso(new Date(earlier.getTime() + 9 * minute)),
    });
    expect(await reason(w, old)).toBe('command-dates');
  });

  it('wants an install on an install command and none on a machine command', async () => {
    const w = await build();
    expect(await reason(w, commandRequest(w, { install: undefined }))).toBe('command-install');
    expect(await reason(w, commandRequest(w, { cmd: 'machine.info', args: {} }))).toBe(
      'command-install',
    );
    expect(
      await reason(w, commandRequest(w, { cmd: 'machine.info', args: {}, install: undefined })),
    ).toBe('signed');
  });

  it('refuses a command that is not on the closed list', async () => {
    const w = await build();
    expect(await reason(w, commandRequest(w, { cmd: 'shell.run' }))).toBe('command-unknown');
    expect(await reason(w, commandRequest(w, { cmd: 'install.run-image' }))).toBe(
      'command-unknown',
    );
  });

  it('refuses an actor that is not a person, staff or system', async () => {
    const w = await build();
    expect(await reason(w, commandRequest(w, { actor: 'root' }))).toBe('command-actor');
  });

  it('refuses a malformed command or one with extra members', async () => {
    const w = await build();
    expect(await reason(w, commandRequest(w, { extra: 1 }))).toBe('command-malformed');
    expect(await reason(w, commandRequest(w, { args: 'rm -rf' }))).toBe('command-malformed');
    expect(await reason(w, commandRequest(w, { keyId: 'other' }))).toBe('command-malformed');
  });
});

describe('the hourly caps on destructive commands', () => {
  const kinds: [string, Record<string, unknown>][] = [
    ['machine.forget', { cmd: 'machine.forget', args: {}, install: undefined }],
    ['backup.restore', { cmd: 'backup.restore', args: { at: 'x' } }],
    ['install.move-out', { cmd: 'install.move-out', args: {} }],
    ['install.export', { cmd: 'install.export', args: {} }],
    ['licence.revoke', { cmd: 'licence.revoke', args: {} }],
  ];

  it.each(kinds)('%s counts toward the cap for one customer', async (_name, overrides) => {
    const w = await build({ limits: { destructiveCustomerPerHour: 2 } });
    expect(await reason(w, commandRequest(w, overrides))).toBe('signed');
    expect(await reason(w, commandRequest(w, overrides))).toBe('signed');
    expect(await reason(w, commandRequest(w, overrides))).toBe('customer-cap');
    // Another customer (with an install of its own) is not held up by it.
    expect(
      await reason(
        w,
        commandRequest(
          w,
          { ...overrides, install: 'install' in overrides ? undefined : 'i_2' },
          'c_2',
        ),
      ),
    ).toBe('signed');
  });

  it('caps the whole fleet', async () => {
    const w = await build({ limits: { destructiveFleetPerHour: 3 } });
    for (const customer of ['c_1', 'c_2', 'c_3']) {
      expect(
        await reason(
          w,
          commandRequest(
            w,
            { cmd: 'install.export', args: {}, install: `i_${customer}` },
            customer,
          ),
        ),
      ).toBe('signed');
    }
    expect(
      await reason(
        w,
        commandRequest(w, { cmd: 'install.export', args: {}, install: 'i_c_4' }, 'c_4'),
      ),
    ).toBe('fleet-cap');
  });

  it('counts all kinds together, and lets the hour roll', async () => {
    const w = await build({ limits: { destructiveCustomerPerHour: 2 } });
    expect(await reason(w, commandRequest(w, { cmd: 'install.export', args: {} }))).toBe('signed');
    expect(await reason(w, commandRequest(w, { cmd: 'backup.restore', args: {} }))).toBe('signed');
    expect(await reason(w, commandRequest(w, { cmd: 'licence.revoke', args: {} }))).toBe(
      'customer-cap',
    );
    await w.signer.shipLog();
    w.clock.advance(hour + minute);
    expect(await reason(w, commandRequest(w, { cmd: 'licence.revoke', args: {} }))).toBe('signed');
  });

  it('does not count commands that are not destructive, nor a delete that keeps the data', async () => {
    const w = await build({
      limits: { destructiveCustomerPerHour: 1, destructiveFleetPerHour: 1 },
    });
    for (let i = 0; i < 5; i += 1) {
      expect(await reason(w, commandRequest(w))).toBe('signed');
      expect(await reason(w, commandRequest(w, { cmd: 'install.delete', args: {} }))).toBe(
        'signed',
      );
      expect(
        await reason(w, commandRequest(w, { cmd: 'install.delete', args: { purge: false } })),
      ).toBe('signed');
    }
  });

  it('a refused command does not use up the cap', async () => {
    const w = await build({ limits: { destructiveCustomerPerHour: 1 } });
    const bad = commandRequest(w, {
      cmd: 'install.export',
      args: {},
      expiresAt: iso(new Date(w.clock.now.getTime() + hour)),
    });
    expect(await reason(w, bad)).toBe('command-too-long');
    expect(await reason(w, commandRequest(w, { cmd: 'install.export', args: {} }))).toBe('signed');
  });
});

describe('a purge needs a second staff approval', () => {
  it('stays off when no approver is registered (before H7g)', async () => {
    const w = await build();
    expect(await reason(w, purge(w))).toBe('approvals-off');
  });

  it('is refused without an approval when approvers exist', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    expect(await reason(w, purge(w))).toBe('approval-needed');
  });

  it('treats any purge value that is not plainly false as a purge', async () => {
    const w = await build();
    expect(await reason(w, purge(w, { args: { purge: 'true' } }))).toBe('approvals-off');
    expect(await reason(w, purge(w, { args: { purge: 1 } }))).toBe('approvals-off');
    expect(await reason(w, purge(w, { args: { purge: {} } }))).toBe('approvals-off');
  });

  it('signs with a good assertion over the command hash', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const request = purge(w);
    const challenge = w.signer.commandChallenge(request);
    expect(challenge).not.toBeNull();
    expect(await reason(w, request, staff.assert(challenge as Buffer))).toBe('signed');
  });

  it('refuses an assertion over another command', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const other = purge(w, { install: 'i_2' });
    const assertion = staff.assert(w.signer.commandChallenge(other) as Buffer);
    expect(await reason(w, purge(w), assertion)).toBe('approval-bad');
  });

  it('refuses an assertion used twice', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const request = purge(w);
    const assertion = staff.assert(w.signer.commandChallenge(request) as Buffer);
    expect(await reason(w, request, assertion)).toBe('signed');
    // The same command id is never signed twice, so the same approval has nothing to approve.
    expect(await reason(w, request, assertion)).toBe('command-replayed');
  });

  it('refuses the person who asked approving their own purge', async () => {
    const staff = new TestAuthenticator('staff:s_1');
    const w = await build({ approvers: [staff] });
    const request = purge(w, { actor: 'staff:s_1' });
    const assertion = staff.assert(w.signer.commandChallenge(request) as Buffer);
    expect(await reason(w, request, assertion)).toBe('approval-self');
  });

  it.each([
    ['not touched and unlocked', { flags: 0x01 }],
    ['not present', { flags: 0x04 }],
    ['another relying party', { rpId: 'evil.test' }],
    ['another origin', { origin: 'https://evil.test' }],
    ['not a sign-in', { type: 'webauthn.create' }],
    ['cross origin', { crossOrigin: true }],
    ['signed by another key', { wrongKey: true }],
    ['another challenge', { challenge: 'AAAA' }],
  ])('refuses an assertion that is %s', async (_name, faults) => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const request = purge(w);
    const assertion = staff.assert(w.signer.commandChallenge(request) as Buffer, faults);
    const result = await reason(w, request, assertion);
    expect(['approval-bad', 'approval-replayed']).toContain(result);
  });

  it('refuses a counter that did not rise', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const first = purge(w);
    expect(await reason(w, first, staff.assert(w.signer.commandChallenge(first) as Buffer))).toBe(
      'signed',
    );
    const second = purge(w, { install: 'i_2' });
    const old = staff.assert(w.signer.commandChallenge(second) as Buffer, { count: 1 });
    expect(await reason(w, second, old)).toBe('approval-replayed');
  });

  it('accepts authenticators that always report a counter of 0 (synced passkeys), once each', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    for (const install of ['i_1', 'i_2']) {
      const request = purge(w, { install });
      const assertion = staff.assert(w.signer.commandChallenge(request) as Buffer, { count: 0 });
      expect(await reason(w, request, assertion)).toBe('signed');
    }
  });

  it('keeps each used assertion by its hash, so one at count 0 is good once', () => {
    const staff = new TestAuthenticator('staff:s_2');
    const config = {
      rpId: 'staff.hub.test',
      origins: ['https://staff.hub.test'],
      approvers: [staff.approver],
    };
    const challenge = createHash('sha256').update('x').digest();
    const assertion = staff.assert(challenge, { count: 0 });
    const used = new Set<string>();
    const counts = new Map<string, number>();
    const first = checkApproval(config, assertion, challenge, 'person:p_1', counts, used);
    expect(first.ok).toBe(true);
    if (first.ok) used.add(first.value.assertion);
    const again = checkApproval(config, assertion, challenge, 'person:p_1', counts, used);
    expect(again.ok ? 'ok' : again.reason).toBe('approval-replayed');
  });

  it('refuses a credential that is not registered', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const stranger = new TestAuthenticator('staff:s_9');
    const w = await build({ approvers: [staff] });
    const request = purge(w);
    const assertion = stranger.assert(w.signer.commandChallenge(request) as Buffer);
    expect(await reason(w, request, assertion)).toBe('approval-bad');
  });

  it('refuses a registered staff name with another key', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const request = purge(w);
    const assertion = staff.assert(w.signer.commandChallenge(request) as Buffer);
    expect(await reason(w, request, { ...assertion, credentialId: 'x' })).toBe('approval-bad');
  });
});

describe('purges at the end of a kept time', () => {
  const retention = { actor: 'system:retention' };

  it('are automatic for an install deleted and kept long enough, and capped on their own', async () => {
    const w = await build({
      limits: { automaticPurgeCustomerPerHour: 2, automaticPurgeFleetPerHour: 3 },
    });
    for (const [id, customer] of [
      ['i_1', 'c_1'],
      ['i_2', 'c_1'],
      ['i_3', 'c_1'],
      ['i_4', 'c_2'],
    ] as const) {
      expect(
        await reason(
          w,
          commandRequest(w, { cmd: 'install.delete', args: {}, install: id }, customer),
        ),
      ).toBe('signed');
    }
    await w.signer.shipLog();
    w.clock.advance(8 * 24 * hour);
    expect(await reason(w, purge(w, { ...retention, install: 'i_1' }))).toBe('signed');
    expect(await reason(w, purge(w, { ...retention, install: 'i_2' }))).toBe('signed');
    expect(await reason(w, purge(w, { ...retention, install: 'i_3' }))).toBe('customer-cap');
    expect(await reason(w, purge(w, { ...retention, install: 'i_4' }, 'c_2'))).toBe('signed');
    expect(await reason(w, purge(w, { ...retention, install: 'i_5' }, 'c_3'))).not.toBe('signed');
  });

  it('are not automatic for an install that was not deleted, or not kept long enough', async () => {
    const w = await build();
    // Never deleted: this is a purge someone asked for, so it needs an approval.
    expect(await reason(w, purge(w, retention))).toBe('approvals-off');
    expect(await reason(w, commandRequest(w, { cmd: 'install.delete', args: {} }))).toBe('signed');
    await w.signer.shipLog();
    w.clock.advance(6 * 24 * hour);
    expect(await reason(w, purge(w, retention))).toBe('approvals-off');
  });

  it('cannot be claimed by another actor or with a purge value other than true', async () => {
    const w = await build();
    expect(await reason(w, commandRequest(w, { cmd: 'install.delete', args: {} }))).toBe('signed');
    await w.signer.shipLog();
    w.clock.advance(8 * 24 * hour);
    expect(await reason(w, purge(w, { actor: 'person:p_1' }))).toBe('approvals-off');
    expect(await reason(w, purge(w, { ...retention, args: { purge: 'yes' } }))).toBe(
      'approvals-off',
    );
    expect(await reason(w, purge(w, retention))).toBe('signed');
  });
});

describe('bulk actions', () => {
  it('need a second approval over the whole batch', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const batch = Array.from({ length: 6 }, () => commandRequest(w));
    expect((await w.signer.signCommands(batch)).ok).toBe(false);
    const assertion = staff.assert(w.signer.batchChallenge(batch) as Buffer);
    const result = await w.signer.signCommands(
      batch,
      assertion,
      w.cosign.assert(w.signer.batchChallenge(batch) as Buffer),
    );
    expect(result.ok && result.value.length).toBe(6);
  });

  it('stay off when no approver is registered', async () => {
    const w = await build();
    const batch = Array.from({ length: 6 }, () => commandRequest(w));
    const result = await w.signer.signCommands(batch);
    expect(result.ok ? 'signed' : result.reason).toBe('approvals-off');
  });

  it('count two destructive commands in one call as a bulk action', async () => {
    const w = await build();
    const batch = [
      commandRequest(w, { cmd: 'install.export', args: {} }),
      commandRequest(w, { cmd: 'install.export', args: {}, install: 'i_2' }),
    ];
    const result = await w.signer.signCommands(batch);
    expect(result.ok ? 'signed' : result.reason).toBe('approvals-off');
  });

  it('allow up to 5 plain commands without one', async () => {
    const w = await build();
    const result = await w.signer.signCommands(Array.from({ length: 5 }, () => commandRequest(w)));
    expect(result.ok).toBe(true);
  });

  it('are refused whole: a refusal in a batch signs and logs none of it', async () => {
    const w = await build();
    const before = w.signer.head?.seq;
    const result = await w.signer.signCommands([
      commandRequest(w),
      commandRequest(w, { cmd: 'shell.run' }),
    ]);
    expect(result.ok).toBe(false);
    expect(w.signer.head?.seq).toBe(before);
  });

  it('refuse an approval made for a different batch', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const batch = Array.from({ length: 6 }, () => commandRequest(w));
    const other = Array.from({ length: 6 }, () => commandRequest(w));
    const assertion = staff.assert(w.signer.batchChallenge(other) as Buffer);
    const result = await w.signer.signCommands(batch, assertion);
    expect(result.ok ? 'signed' : result.reason).toBe('approval-bad');
  });

  it('are not rescued by a single-command approval', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    const batch = Array.from({ length: 6 }, () => commandRequest(w));
    const assertion = staff.assert(w.signer.commandChallenge(batch[0] as never) as Buffer);
    const result = await w.signer.signCommands(batch, assertion);
    expect(result.ok ? 'signed' : result.reason).toBe('approval-bad');
  });
});
