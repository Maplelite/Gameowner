import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Signer, escrowAad } from '../src/signer.js';
import {
  checkEntries,
  checkRemoteLog,
  entryHash,
  entrySignedBytes,
  remoteName,
  type LogEntry,
} from '../src/log.js';
import { FileEntryStore, MemoryEntryStore } from '../src/store.js';
import { seal } from '../src/seal.js';
import { TestAuthenticator } from '../src/testing.js';
import {
  addMachine,
  build,
  commandRequest,
  iso,
  licenceRequest,
  withPlan,
  type World,
} from './helpers.js';

const minute = 60_000;
const hour = 60 * minute;

/** One of everything the signer signs, so each has an entry. */
async function sign_all(w: World, staff: TestAuthenticator) {
  await withPlan(w);
  await addMachine(w, 'm_1', staff);
  await w.signer.addClient('client_1');
  const licence = await w.signer.signLicence(licenceRequest(w, { hosted: true }));
  const command = await w.signer.signCommand(
    commandRequest(w, { id: 'cmd_move', cmd: 'install.move-in', args: {} }),
  );
  const iat = Math.floor(w.clock.now.getTime() / 1000);
  const token = await w.signer.signIdToken({
    client: 'client_1',
    claims: { sub: 'p_1', aud: 'client_1', iat, exp: iat + 60 },
  });
  const request = {
    customer: 'c_1',
    install: 'i_1',
    machine: 'm_1',
    purpose: 'move' as const,
    kind: 'backup-key' as const,
    command: 'cmd_move',
    sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
    actor: 'person:p_1',
    requestedAt: iso(w.clock.now),
  };
  const escrow = await w.signer.openEscrow({
    ...request,
    approval: staff.assert(w.signer.escrowChallenge(request)),
    requesterApproval: w.cosign.assert(w.signer.escrowChallenge(request)),
  });
  return { licence, command, token, escrow };
}

async function started() {
  const staff = new TestAuthenticator('staff:s_2');
  const w = await build({ approvers: [staff] });
  const made = await sign_all(w, staff);
  return { w, staff, made };
}

describe("the signer's own log", () => {
  it('holds every signature and every escrow opening, each signed and chained', async () => {
    const { w, made } = await started();
    expect(made.licence.ok && made.command.ok && made.token.ok && made.escrow.ok).toBe(true);
    const kinds = w.signer.entries.map((e) => e.body.kind);
    expect(kinds).toEqual([
      'started',
      'plan',
      'machine-added',
      'client-added',
      'licence',
      'command',
      'id-token',
      'escrow-open',
    ]);
    const checked = await w.signer.checkLog();
    expect(checked.local.ok).toBe(true);
    expect(w.entries.readAll()).toHaveLength(8);
    const [first, second] = w.signer.entries as [LogEntry, LogEntry];
    expect(first.body.prev).toBe('0'.repeat(64));
    expect(second.body.prev).toBe(entryHash(first));
  });

  it('records what was signed by its digest, so a signature can be matched to its entry', async () => {
    const { w, made } = await started();
    const { createHash } = await import('node:crypto');
    const { canonicalize } = await import('@mmorpg/licence');
    if (!made.licence.ok || !made.command.ok) throw new Error('not signed');
    const entry = (kind: string) => w.signer.entries.find((e) => e.body.kind === kind) as LogEntry;
    const digest = (label: string, body: unknown) =>
      createHash('sha256')
        .update(`${label}\n${canonicalize(body)}`)
        .digest('hex');
    expect(entry('licence').body.data.digest).toBe(digest('kc-licence-1', made.licence.value.body));
    expect(entry('command').body.data.digest).toBe(digest('kc-command-1', made.command.value.body));
  });

  it('writes no escrowed key, no token and no command arguments into the log', async () => {
    const { w } = await started();
    const text = JSON.stringify(w.signer.entries);
    expect(text).not.toContain('eyJ'); // no JWT
    expect(text).not.toContain('ciphertext');
  });

  it('finds an entry that was changed', async () => {
    const { w } = await started();
    const entries = w.entries.readAll();
    (entries[4] as LogEntry).body.data.customer = 'c_other';
    const check = checkEntries(entries, w.signer.logPublicKey);
    expect(check).toMatchObject({ ok: false, seq: 5, reason: 'bad-signature' });
  });

  it('finds an entry that was deleted from the middle', async () => {
    const { w } = await started();
    const entries = w.entries.readAll();
    entries.splice(3, 1);
    const check = checkEntries(entries, w.signer.logPublicKey);
    expect(check.ok).toBe(false);
    expect(!check.ok && ['gap', 'chain-broken']).toContain(!check.ok && check.reason);
  });

  it('finds the first entry deleted', async () => {
    const { w } = await started();
    const entries = w.entries.readAll().slice(1);
    expect(checkEntries(entries, w.signer.logPublicKey).ok).toBe(false);
  });

  it('finds entries deleted from the end, when the head is known', async () => {
    const { w } = await started();
    const entries = w.entries.readAll().slice(0, -2);
    // Alone, a shorter log is a valid log: the head that was known shows the loss.
    expect(checkEntries(entries, w.signer.logPublicKey).ok).toBe(true);
    const check = checkEntries(entries, w.signer.logPublicKey, w.signer.head);
    expect(check).toMatchObject({ ok: false, reason: 'truncated' });
  });

  it('finds entries swapped, and an entry from another chain', async () => {
    const { w } = await started();
    const entries = w.entries.readAll();
    [entries[2], entries[3]] = [entries[3] as LogEntry, entries[2] as LogEntry];
    expect(checkEntries(entries, w.signer.logPublicKey).ok).toBe(false);
    const other = await started();
    const mixed = w.entries.readAll();
    mixed[3] = other.w.entries.readAll()[3] as LogEntry;
    expect(checkEntries(mixed, w.signer.logPublicKey).ok).toBe(false);
  });

  it('finds an entry from another history, even one the log key signed', async () => {
    const { w } = await started();
    const entries = w.entries.readAll();
    const real = entries[3] as LogEntry;
    const body = { ...real.body, prev: entryHash(entries[0] as LogEntry) };
    entries[3] = { body, signature: await w.config.keys.log.sign(entrySignedBytes(body)) };
    expect(checkEntries(entries, w.signer.logPublicKey)).toMatchObject({
      ok: false,
      seq: 4,
      reason: 'chain-broken',
    });
  });

  it('does not accept a log signed by another key', async () => {
    const { w } = await started();
    const stranger = await started();
    expect(checkEntries(w.entries.readAll(), stranger.w.signer.logPublicKey).ok).toBe(false);
  });

  it('finds a change to the copy in object storage, and a deleted object', async () => {
    const { w } = await started();
    await w.signer.shipLog();
    expect((await w.signer.checkLog()).remote.ok).toBe(true);

    const name = remoteName(5);
    const text = (await w.remote.get(name)) as string;
    w.remote.tamperForTest(name, text.replace('c_1', 'c_9'));
    expect((await w.signer.checkLog()).remote).toMatchObject({ ok: false, seq: 5 });
    w.remote.tamperForTest(name, text);
    expect((await w.signer.checkLog()).remote.ok).toBe(true);

    w.remote.removeForTest(remoteName(3));
    expect((await w.signer.checkLog()).remote.ok).toBe(false);
  });

  it('finds the last objects deleted from storage, which a chain alone cannot show', async () => {
    const { w } = await started();
    await w.signer.shipLog();
    w.remote.removeForTest(remoteName(8));
    w.remote.removeForTest(remoteName(7));
    const checked = await w.signer.checkLog();
    expect(checked.remote).toMatchObject({ ok: false, reason: 'truncated' });
    // The daily job that has only yesterday's head finds it too.
    const yesterday = { seq: 8, hash: entryHash(w.signer.entries[7] as LogEntry) };
    expect(await checkRemoteLog(w.remote, w.signer.logPublicKey, yesterday)).toMatchObject({
      ok: false,
      reason: 'truncated',
    });
  });

  it('is sent to storage under a lock that holds objects against delete and replace', async () => {
    const { w } = await started();
    expect(await w.signer.shipLog()).toBe(8);
    expect(await w.signer.shipLog()).toBe(0);
    expect(() => w.remote.deleteAt(remoteName(1), w.clock.now)).toThrow(/locked/);
    expect(() =>
      w.remote.deleteAt(remoteName(1), new Date(w.clock.now.getTime() + 365 * 86_400_000)),
    ).toThrow(/locked/);
    await expect(w.remote.put(remoteName(1), '{}', { lockUntil: w.clock.now })).rejects.toThrow(
      /exists/,
    );
  });
});

describe('a signature is released only after its entry is written', () => {
  it('signs nothing when the disk fails', async () => {
    const w = await build();
    await withPlan(w);
    const before = w.signer.head?.seq;
    w.entries.failing = true;
    const result = await w.signer.signLicence(licenceRequest(w));
    expect(result.ok ? 'signed' : result.reason).toBe('log-failed');
    const command = await w.signer.signCommand(commandRequest(w));
    expect(command.ok ? 'signed' : command.reason).toBe('log-failed');
    w.entries.failing = false;
    expect(w.signer.head?.seq).toBe(before);
    expect((await w.signer.signLicence(licenceRequest(w))).ok).toBe(true);
  });

  it('opens no key when the disk fails', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff] });
    await addMachine(w, 'm_1', staff);
    await w.signer.signCommand(
      commandRequest(w, { id: 'cmd_move', cmd: 'install.move-in', args: {} }),
    );
    const request = {
      customer: 'c_1',
      install: 'i_1',
      machine: 'm_1',
      purpose: 'move' as const,
      kind: 'backup-key' as const,
      command: 'cmd_move',
      sealed: seal(w.escrow.publicKey, randomBytes(32), escrowAad('i_1', 'backup-key')),
      actor: 'person:p_1',
      requestedAt: iso(w.clock.now),
    };
    w.entries.failing = true;
    const result = await w.signer.openEscrow({
      ...request,
      approval: staff.assert(w.signer.escrowChallenge(request)),
      requesterApproval: w.cosign.assert(w.signer.escrowChallenge(request)),
    });
    expect(result.ok ? 'opened' : result.reason).toBe('log-failed');
  });

  it('stops signing when entries stay out of object storage too long, and goes on once they are sent', async () => {
    const w = await build();
    await withPlan(w);
    expect((await w.signer.signLicence(licenceRequest(w))).ok).toBe(true);
    w.remote.unreachable = true;
    await expect(w.signer.shipLog()).rejects.toThrow();
    w.clock.advance(minute);
    expect(
      (
        await w.signer.signLicence(
          licenceRequest(w, {
            issuedAt: iso(w.clock.now),
            renewAfter: iso(new Date(w.clock.now.getTime() + hour)),
            expiresAt: iso(new Date(w.clock.now.getTime() + 86_400_000)),
          }),
        )
      ).ok,
    ).toBe(true);
    w.clock.advance(2 * minute);
    const fresh = {
      issuedAt: iso(w.clock.now),
      renewAfter: iso(new Date(w.clock.now.getTime() + hour)),
      expiresAt: iso(new Date(w.clock.now.getTime() + 86_400_000)),
    };
    const stuck = await w.signer.signLicence(licenceRequest(w, fresh));
    expect(stuck.ok ? 'signed' : stuck.reason).toBe('log-unshipped');
    const token = await w.signer.signIdToken({ client: 'x', claims: {} });
    expect(token.ok ? 'signed' : token.reason).toBe('log-unshipped');
    const cmd = await w.signer.signCommand(commandRequest(w));
    expect(cmd.ok ? 'signed' : cmd.reason).toBe('log-unshipped');
    w.remote.unreachable = false;
    await w.signer.shipLog();
    expect((await w.signer.signLicence(licenceRequest(w, fresh))).ok).toBe(true);
  });
});

describe('starting again', () => {
  it('keeps the caps, plans, machines, clients and used approvals', async () => {
    const staff = new TestAuthenticator('staff:s_2');
    const w = await build({ approvers: [staff], limits: { destructiveCustomerPerHour: 2 } });
    await withPlan(w);
    await addMachine(w, 'm_1', staff);
    await w.signer.addClient('client_1');
    for (let i = 0; i < 2; i += 1) {
      expect(
        (await w.signer.signCommand(commandRequest(w, { cmd: 'install.export', args: {} }))).ok,
      ).toBe(true);
    }
    const purge = commandRequest(
      w,
      { cmd: 'install.delete', args: { purge: true }, install: 'i_9' },
      'c_2',
    );
    const assertion = staff.assert(w.signer.commandChallenge(purge) as Buffer);
    expect(
      (
        await w.signer.signCommand(
          purge,
          assertion,
          w.cosign.assert(w.signer.commandChallenge(purge) as Buffer),
        )
      ).ok,
    ).toBe(true);
    await w.signer.shipLog();

    const again = await Signer.open(w.config);
    // The cap still counts what was signed before the restart.
    const capped = await again.signCommand(commandRequest(w, { cmd: 'install.export', args: {} }));
    expect(capped.ok ? 'signed' : capped.reason).toBe('customer-cap');
    // The used assertion is still used.
    const second = commandRequest(
      w,
      { cmd: 'install.delete', args: { purge: true }, install: 'i_9' },
      'c_2',
    );
    const old = staff.assert(again.commandChallenge(second) as Buffer, { count: 1 });
    const replay = await again.signCommand(second, old);
    expect(replay.ok ? 'signed' : replay.reason).toBe('approval-replayed');
    // And the same command id is never signed twice.
    const twice = await again.signCommand(purge, assertion);
    expect(twice.ok ? 'signed' : twice.reason).toBe('command-replayed');
    // The plan, the machine and the client are still known.
    expect((await again.signLicence(licenceRequest(w, { hosted: true }))).ok).toBe(true);
    const iat = Math.floor(w.clock.now.getTime() / 1000);
    const token = await again.signIdToken({
      client: 'client_1',
      claims: { sub: 'p', aud: 'client_1', iat, exp: iat + 60 },
    });
    expect(token.ok).toBe(true);
    expect(checkEntries(again.entries as LogEntry[], again.logPublicKey).ok).toBe(true);
    expect(again.entries.at(-1)?.body.seq).toBeGreaterThan(w.signer.head?.seq ?? 0);
  });

  it('takes back the entries from storage when the disk lost them', async () => {
    const w = await build();
    await withPlan(w);
    await w.signer.signLicence(licenceRequest(w));
    await w.signer.shipLog();
    const lost = new MemoryEntryStore();
    const again = await Signer.open({ ...w.config, entries: lost });
    expect(again.entries.length).toBeGreaterThanOrEqual(w.signer.entries.length);
    expect(lost.readAll().length).toBe(again.entries.length);
    expect(checkEntries(again.entries as LogEntry[], again.logPublicKey).ok).toBe(true);
  });

  it('refuses to start when the disk and storage have forked', async () => {
    const w = await build();
    await withPlan(w);
    await w.signer.shipLog();
    // An entry 3 that the log key signed too, but that storage does not hold.
    const real = w.entries.readAll();
    const body = {
      v: 1 as const,
      seq: 2,
      at: real[1]?.body.at as string,
      kind: 'client-added' as const,
      prev: entryHash(real[0] as LogEntry),
      data: { client: 'elsewhere' },
    };
    const other: LogEntry = {
      body,
      signature: await w.config.keys.log.sign(entrySignedBytes(body)),
    };
    const disk = new MemoryEntryStore();
    disk.append(real[0] as LogEntry);
    disk.append(other);
    await expect(Signer.open({ ...w.config, entries: disk })).rejects.toThrow(/forked/);
  });

  it('refuses to start when the log in storage does not check', async () => {
    const w = await build();
    await withPlan(w);
    await w.signer.shipLog();
    const name = remoteName(2);
    w.remote.tamperForTest(name, ((await w.remote.get(name)) as string).replace('c_1', 'c_2'));
    await expect(Signer.open(w.config)).rejects.toThrow(/does not check/);
  });

  it('refuses to start when its own log on disk does not check', async () => {
    const w = await build();
    await withPlan(w);
    w.entries.entries[1] = { ...(w.entries.entries[1] as LogEntry), signature: 'AAAA' };
    await expect(Signer.open(w.config)).rejects.toThrow(/does not check/);
  });

  it('refuses to start when storage cannot be read, rather than begin a second log', async () => {
    const w = await build();
    w.remote.unreachable = true;
    await expect(Signer.open(w.config)).rejects.toThrow();
  });

  it('keeps its log in a file, one entry per line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'signer-log-'));
    try {
      const store = new FileEntryStore(join(dir, 'nested', 'signer.log'));
      const w = await build({ entries: store as unknown as MemoryEntryStore });
      await withPlan(w);
      const read = new FileEntryStore(join(dir, 'nested', 'signer.log')).readAll();
      expect(read).toHaveLength(2);
      expect(checkEntries(read, w.signer.logPublicKey).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
