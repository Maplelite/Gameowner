import { describe, expect, it } from 'vitest';
import {
  newKeyPair,
  signCommand,
  signLicence,
  verifyCommand,
  type CommandBody,
} from '../src/index.js';
import {
  NOW,
  certify,
  commandBody,
  goodCommand,
  licenceBody,
  reasonOf,
  signedRevocations,
  world,
} from './helpers.js';

const w = world();

function check(
  input: unknown,
  extra: { now?: Date; installs?: string[]; trust?: typeof w.trust } = {},
) {
  return verifyCommand(input, {
    trust: extra.trust ?? w.trust,
    now: extra.now ?? NOW,
    machine: 'm_1',
    installs: extra.installs ?? ['i_1', 'i_2'],
  });
}

describe('a command', () => {
  it('checks when the command key signed it for this machine and install, in time', () => {
    const result = check(goodCommand(w));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.cmd).toBe('install.restart');
    expect(check(JSON.stringify(goodCommand(w))).ok).toBe(true);
    // machine.* commands name no install.
    const { install: _install, ...machineWide } = commandBody({ cmd: 'machine.info' });
    const bare = signCommand(w.commandKey.pair.privateKey, w.commandKey.certificate, machineWide);
    expect(check(bare).ok).toBe(true);
  });

  it('is refused for any one changed character of its text', () => {
    const text = JSON.stringify(goodCommand(w));
    for (let i = 0; i < text.length; i++) {
      const changed = text.slice(0, i) + (text[i] === 'x' ? 'y' : 'x') + text.slice(i + 1);
      expect(check(changed).ok, `character ${i}`).toBe(false);
    }
  });

  it('is refused when signed by the licence key, with its own genuine certificate', () => {
    const body = commandBody({ keyId: 'lic-2026-11' });
    const bad = signCommand(w.licenceKey.pair.privateKey, w.licenceKey.certificate, body);
    expect(reasonOf(check(bad))).toBe('wrong-purpose');
  });

  it('is refused when a licence signature is passed off as a command', () => {
    const licence = signLicence(
      w.commandKey.pair.privateKey,
      w.commandKey.certificate,
      licenceBody(),
    );
    expect(check(licence).ok).toBe(false);
    const wrongLabel = signLicence(
      w.commandKey.pair.privateKey,
      w.commandKey.certificate,
      commandBody() as unknown as ReturnType<typeof licenceBody>,
    );
    expect(reasonOf(check(wrongLabel))).toBe('bad-signature'); // signed under kc-licence-1
  });

  it('is refused from a root that is not ours, an uncertified key or a revoked one', () => {
    const theirs = world();
    expect(reasonOf(check(goodCommand(theirs)))).toBe('bad-certificate');
    const mine = newKeyPair();
    const unsigned = signCommand(mine.privateKey, { ...w.commandKey.certificate }, commandBody());
    expect(reasonOf(check(unsigned))).toBe('bad-signature');
    const revoked = signedRevocations(w, { keys: ['cmd-2026-11'] }).body;
    expect(reasonOf(check(goodCommand(w), { trust: { ...w.trust, revocations: revoked } }))).toBe(
      'key-revoked',
    );
  });

  it('is refused for another machine (a replay) and for an install not on this machine', () => {
    expect(reasonOf(check(goodCommand(w, { machine: 'm_2' })))).toBe('wrong-machine');
    expect(reasonOf(check(goodCommand(w, { install: 'i_9' })))).toBe('wrong-install');
    expect(reasonOf(check(goodCommand(w), { installs: [] }))).toBe('wrong-install');
  });

  it('is refused outside its time, give or take 30 seconds', () => {
    const body: Partial<CommandBody> = {
      issuedAt: '2026-11-10T00:00:00Z',
      expiresAt: '2026-11-10T00:02:00Z',
    };
    expect(check(goodCommand(w, body), { now: new Date('2026-11-09T23:59:31Z') }).ok).toBe(true);
    expect(reasonOf(check(goodCommand(w, body), { now: new Date('2026-11-09T23:59:29Z') }))).toBe(
      'not-yet-valid',
    );
    expect(check(goodCommand(w, body), { now: new Date('2026-11-10T00:02:29Z') }).ok).toBe(true);
    expect(reasonOf(check(goodCommand(w, body), { now: new Date('2026-11-10T00:02:31Z') }))).toBe(
      'expired',
    );
  });

  it('lasts at most 10 minutes and never ends before it starts', () => {
    const at = (expiresAt: string) =>
      goodCommand(w, { issuedAt: '2026-11-10T00:00:00Z', expiresAt });
    expect(check(at('2026-11-10T00:10:00Z')).ok).toBe(true);
    expect(reasonOf(check(at('2026-11-10T00:10:01Z')))).toBe('too-long');
    expect(
      reasonOf(check(at('2027-01-30T00:00:00Z'), { now: new Date('2027-01-20T00:00:00Z') })),
    ).toBe('too-long');
    expect(reasonOf(check(at('2026-11-10T00:00:00Z')))).toBe('malformed');
    expect(reasonOf(check(at('2026-11-09T23:59:30Z')))).toBe('malformed');
  });

  it('names its install unless it is a machine command', () => {
    const { install: _install, ...bare } = commandBody({ cmd: 'install.delete' });
    const noInstall = signCommand(w.commandKey.pair.privateKey, w.commandKey.certificate, bare);
    expect(reasonOf(check(noInstall))).toBe('malformed');
    const machineWithInstall = goodCommand(w, { cmd: 'machine.info', install: 'i_1' });
    expect(reasonOf(check(machineWithInstall))).toBe('malformed');
  });

  it("gives the key's start the command's 30 seconds of skew", () => {
    const fresh = certify(w.root, 'command', 'cmd-fresh', { notBefore: '2026-11-10T00:00:20Z' });
    const made = signCommand(
      fresh.pair.privateKey,
      fresh.certificate,
      commandBody({ keyId: 'cmd-fresh' }),
    );
    expect(check(made).ok).toBe(true); // now is 20 seconds before the key starts
    const early = certify(w.root, 'command', 'cmd-early', { notBefore: '2026-11-10T00:00:40Z' });
    const tooEarly = signCommand(
      early.pair.privateKey,
      early.certificate,
      commandBody({ keyId: 'cmd-early' }),
    );
    expect(reasonOf(check(tooEarly))).toBe('key-not-valid-yet');
  });

  it('is refused when its key is not yet valid or has ended', () => {
    const ended = certify(w.root, 'command', 'cmd-old', { notAfter: '2026-11-09T00:00:00Z' });
    const old = signCommand(
      ended.pair.privateKey,
      ended.certificate,
      commandBody({ keyId: 'cmd-old' }),
    );
    expect(reasonOf(check(old))).toBe('key-ended');
    const future = certify(w.root, 'command', 'cmd-new', { notBefore: '2026-11-11T00:00:00Z' });
    const early = signCommand(
      future.pair.privateKey,
      future.certificate,
      commandBody({ keyId: 'cmd-new' }),
    );
    expect(reasonOf(check(early))).toBe('key-not-valid-yet');
  });
});
