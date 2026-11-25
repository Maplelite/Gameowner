import { randomBytes, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TestAuthenticator } from '../src/testing.js';
import { open, seal } from '../src/seal.js';
import { escrowAad, resealedAad, restoreTestActor, type EscrowRequest } from '../src/signer.js';
import { addMachine, build, commandRequest, iso, type World } from './helpers.js';

const minute = 60_000;

interface Setup {
  w: World;
  machineKey: { privateKey: KeyObject; publicKey: string };
  secret: Buffer;
  staff: TestAuthenticator;
  request: (overrides?: Partial<EscrowRequest>) => EscrowRequest;
}

async function setup(command = 'install.move-in', limits = {}): Promise<Setup> {
  const staff = new TestAuthenticator('staff:s_2');
  const w = await build({ approvers: [staff], limits });
  const machineKey = await addMachine(w, 'm_2', staff, 'spare');
  const signed = await w.signer.signCommand(
    commandRequest(w, { id: 'cmd_move', cmd: command, machine: 'm_2', install: 'i_1', args: {} }),
  );
  if (!signed.ok) throw new Error(signed.message);
  const secret = randomBytes(32);
  const request = (overrides: Partial<EscrowRequest> = {}): EscrowRequest => ({
    customer: 'c_1',
    install: 'i_1',
    machine: 'm_2',
    purpose: 'move',
    kind: 'backup-key',
    command: 'cmd_move',
    sealed: seal(w.escrow.publicKey, secret, escrowAad('i_1', 'backup-key')),
    actor: 'person:p_1',
    requestedAt: iso(w.clock.now),
    ...overrides,
  });
  return { w, machineKey, secret, staff, request };
}

async function reason(s: Setup, request: EscrowRequest, approve = true) {
  const withApproval = approve
    ? {
        ...request,
        approval: s.staff.assert(s.w.signer.escrowChallenge(request)),
        requesterApproval: s.w.cosign.assert(s.w.signer.escrowChallenge(request)),
      }
    : request;
  const result = await s.w.signer.openEscrow(withApproval);
  return result.ok ? 'opened' : result.reason;
}

describe('opening an escrowed key', () => {
  it('reseals the key to the machine key, which opens it', async () => {
    const s = await setup();
    const request = s.request();
    const result = await s.w.signer.openEscrow({
      ...request,
      approval: s.staff.assert(s.w.signer.escrowChallenge(request)),
      requesterApproval: s.w.cosign.assert(s.w.signer.escrowChallenge(request)),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const key = open(
      result.value.resealed,
      s.machineKey.privateKey,
      resealedAad('m_2', 'i_1', 'backup-key'),
    );
    expect(key?.equals(s.secret)).toBe(true);
    // It does not open for another install or machine.
    expect(
      open(result.value.resealed, s.machineKey.privateKey, resealedAad('m_2', 'i_2', 'backup-key')),
    ).toBeNull();
    expect(
      open(result.value.resealed, s.machineKey.privateKey, resealedAad('m_3', 'i_1', 'backup-key')),
    ).toBeNull();
  });

  it('writes the opening to the log with who approved it, and never the key', async () => {
    const s = await setup();
    expect(await reason(s, s.request())).toBe('opened');
    const entry = s.w.signer.entries.at(-1);
    expect(entry?.body.kind).toBe('escrow-open');
    expect(entry?.body.data).toMatchObject({
      install: 'i_1',
      machine: 'm_2',
      purpose: 'move',
      command: 'cmd_move',
    });
    expect((entry?.body.data.approval as { staff: string }).staff).toBe('staff:s_2');
    expect(JSON.stringify(entry)).not.toContain(s.secret.toString('base64url'));
  });

  it('refuses without a second approval', async () => {
    const s = await setup();
    expect(await reason(s, s.request(), false)).toBe('approval-needed');
  });

  it('stays off when no approver is registered: the machine cannot have been approved either', async () => {
    const w = await build();
    await addMachine(w, 'm_2');
    await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_move', cmd: 'install.move-in', machine: 'm_2', args: {} }),
    );
    const result = await w.signer.openEscrow({
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_2',
      purpose: 'move',
      kind: 'backup-key',
      command: 'cmd_move',
      sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
      actor: 'person:p_1',
      requestedAt: iso(w.clock.now),
    });
    expect(result.ok ? 'opened' : result.reason).toBe('machine-not-approved');
  });

  it('a hostile API with no approvers cannot add its own machine and get a restore test key', async () => {
    const w = await build();
    const evil = await addMachine(w, 'm_evil');
    const verify = await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_verify', cmd: 'backup.verify', machine: 'm_evil', args: {} }),
    );
    expect(verify.ok).toBe(true);
    const result = await w.signer.openEscrow({
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_evil',
      purpose: 'restore-test',
      kind: 'backup-key',
      command: 'cmd_verify',
      sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
      actor: restoreTestActor,
      requestedAt: iso(w.clock.now),
    });
    expect(result.ok ? 'opened' : result.reason).toBe('machine-not-approved');
    expect(evil.publicKey).toBeTruthy();
  });

  it('needs the requester own assertion too when a staff member asks', async () => {
    const asker = new TestAuthenticator('staff:s_1');
    const approver = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [asker, approver] });
    await addMachine(w, 'm_2', approver);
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
      actor: 'staff:s_1',
      requestedAt: iso(w.clock.now),
    };
    const challenge = w.signer.escrowChallenge(request);
    // One staff key claiming to be the other staff member's request is not enough.
    const alone = await w.signer.openEscrow({ ...request, approval: approver.assert(challenge) });
    expect(alone.ok ? 'opened' : alone.reason).toBe('approval-needed');
    const wrong = await w.signer.openEscrow({
      ...request,
      approval: approver.assert(challenge),
      requesterApproval: approver.assert(challenge),
    });
    expect(wrong.ok ? 'opened' : wrong.reason).toBe('approval-bad');
    const both = await w.signer.openEscrow({
      ...request,
      approval: approver.assert(challenge),
      requesterApproval: asker.assert(challenge),
    });
    expect(both.ok).toBe(true);
  });

  it('refuses an approval made for another request (another machine)', async () => {
    const s = await setup();
    const other = s.request({ machine: 'm_3' });
    const assertion = s.staff.assert(s.w.signer.escrowChallenge(other));
    const result = await s.w.signer.openEscrow({ ...s.request(), approval: assertion });
    expect(result.ok ? 'opened' : result.reason).toBe('approval-bad');
  });

  it('refuses the requester approving their own opening', async () => {
    const s = await setup();
    const request = s.request({ actor: 'staff:s_2' });
    expect(await reason(s, request)).toBe('approval-self');
  });

  it('refuses an approval for a command, which is another kind of hash', async () => {
    const s = await setup();
    const request = s.request();
    const wrong = s.staff.assert(
      s.w.signer.commandChallenge(
        commandRequest(s.w, { cmd: 'install.export', args: {} }),
      ) as Buffer,
    );
    const result = await s.w.signer.openEscrow({ ...request, approval: wrong });
    expect(result.ok ? 'opened' : result.reason).toBe('approval-bad');
  });

  it('refuses when the signer signed no matching command', async () => {
    const s = await setup();
    expect(await reason(s, s.request({ command: 'cmd_unknown' }))).toBe('escrow-no-command');
    expect(await reason(s, s.request({ install: 'i_2' }))).toBe('escrow-no-command');
    expect(await reason(s, s.request({ purpose: 'rebuild' }))).toBe('escrow-no-command');
    expect(await reason(s, s.request({ purpose: 'restore-test' }))).toBe('escrow-no-command');
  });

  it('refuses a command signed for another machine', async () => {
    const s = await setup();
    await addMachine(s.w, 'm_3', s.staff);
    expect(await reason(s, s.request({ machine: 'm_3' }))).toBe('escrow-no-command');
  });

  it('refuses a command that is too old', async () => {
    const s = await setup();
    await s.w.signer.shipLog();
    s.w.clock.advance(31 * minute);
    expect(await reason(s, s.request({ requestedAt: iso(s.w.clock.now) }))).toBe(
      'escrow-no-command',
    );
  });

  it('refuses to reseal to a machine that is not ours', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    // The command exists, but nobody added m_9 to the list of our machines.
    await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_move', cmd: 'install.move-in', machine: 'm_9', args: {} }),
    );
    const request: EscrowRequest = {
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_9',
      purpose: 'move',
      kind: 'backup-key',
      command: 'cmd_move',
      sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
      actor: 'person:p_1',
      requestedAt: iso(w.clock.now),
    };
    const result = await w.signer.openEscrow({
      ...request,
      approval: staff.assert(w.signer.escrowChallenge(request)),
      requesterApproval: w.cosign.assert(w.signer.escrowChallenge(request)),
    });
    expect(result.ok ? 'opened' : result.reason).toBe('escrow-machine-not-ours');
  });

  it('opens one key once for each command, and each kind separately', async () => {
    const s = await setup();
    expect(await reason(s, s.request())).toBe('opened');
    expect(await reason(s, s.request())).toBe('escrow-replayed');
    const secrets = s.request({
      kind: 'secrets-key',
      sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'secrets-key')),
    });
    expect(await reason(s, secrets)).toBe('opened');
  });

  it('refuses a box sealed for another install or kind', async () => {
    const s = await setup();
    const other = s.request({
      sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_2', 'backup-key')),
    });
    expect(await reason(s, other)).toBe('escrow-bad-blob');
    const kind = s.request({
      sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'secrets-key')),
    });
    expect(await reason(s, kind)).toBe('escrow-bad-blob');
  });

  it('refuses a box sealed to a key that is not the escrow key', async () => {
    const s = await setup();
    const stranger = (await import('../src/seal.js')).newX25519Pair();
    const request = s.request({
      sealed: seal(stranger.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
    });
    expect(await reason(s, request)).toBe('escrow-bad-blob');
  });

  it('refuses a purpose or kind that is not on the list, and a request not from now', async () => {
    const s = await setup();
    expect(await reason(s, s.request({ purpose: 'peek' as never }))).toBe('escrow-purpose');
    expect(await reason(s, s.request({ kind: 'all' as never }))).toBe('escrow-purpose');
    expect(
      await reason(
        s,
        s.request({ requestedAt: iso(new Date(s.w.clock.now.getTime() - 10 * minute)) }),
      ),
    ).toBe('escrow-purpose');
  });

  it('caps openings per hour for the fleet and per customer', async () => {
    const s = await setup('install.move-in', { escrowCustomerPerHour: 1, escrowFleetPerHour: 2 });
    expect(await reason(s, s.request())).toBe('opened');
    const second = s.request({
      kind: 'secrets-key',
      sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'secrets-key')),
    });
    expect(await reason(s, second)).toBe('customer-cap');
    // A second customer is held only by the fleet cap.
    await s.w.signer.signCommand(
      commandRequest(
        s.w,
        { id: 'cmd_2', cmd: 'install.move-in', machine: 'm_2', install: 'i_5', args: {} },
        'c_2',
      ),
    );
    const other = s.request({
      customer: 'c_2',
      install: 'i_5',
      command: 'cmd_2',
      sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_5', 'backup-key')),
    });
    expect(await reason(s, other)).toBe('opened');
    await s.w.signer.signCommand(
      commandRequest(
        s.w,
        { id: 'cmd_3', cmd: 'install.move-in', machine: 'm_2', install: 'i_6', args: {} },
        'c_3',
      ),
    );
    const third = s.request({
      customer: 'c_3',
      install: 'i_6',
      command: 'cmd_3',
      sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_6', 'backup-key')),
    });
    expect(await reason(s, third)).toBe('fleet-cap');
  });

  it('opens for the automatic weekly restore test without a second approval, and for no other purpose', async () => {
    const s = await setup('backup.verify');
    const test = s.request({ purpose: 'restore-test', actor: restoreTestActor });
    expect(await reason(s, test, false)).toBe('opened');
    const s2 = await setup('backup.verify');
    // The same purpose asked by a person needs approval.
    expect(await reason(s2, s2.request({ purpose: 'restore-test' }), false)).toBe(
      'approval-needed',
    );
    // The restore-test actor cannot skip approval for a move.
    const s3 = await setup('install.move-in');
    expect(await reason(s3, s3.request({ actor: restoreTestActor }), false)).toBe(
      'approval-needed',
    );
  });

  it('opens a rebuild only against an install.create command', async () => {
    const s = await setup('install.create');
    expect(await reason(s, s.request({ purpose: 'rebuild' }))).toBe('opened');
    expect(
      await reason(
        s,
        s.request({
          purpose: 'move',
          kind: 'secrets-key',
          sealed: seal(s.w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'secrets-key')),
        }),
      ),
    ).toBe('escrow-no-command');
  });
});
