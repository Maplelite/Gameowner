import { describe, expect, it } from 'vitest';
import {
  newKeyPair,
  newNonce,
  signCertificate,
  signCommand,
  signLicence,
  verifyLicence,
  type CommandBody,
  type LicenceBody,
  type LicenceExpect,
  type Trust,
} from '../src/index.js';
import {
  EXPECT,
  NOW,
  certify,
  goodLicence,
  licenceBody,
  reasonOf,
  signedRevocations,
  world,
} from './helpers.js';

const w = world();

function check(
  input: unknown,
  extra: { now?: Date; expect?: Partial<LicenceExpect>; trust?: Trust } = {},
) {
  return verifyLicence(input, {
    trust: extra.trust ?? w.trust,
    now: extra.now ?? NOW,
    expect: { ...EXPECT, ...extra.expect },
  });
}

describe('a good licence', () => {
  it('checks, as a value and as JSON text', () => {
    const licence = goodLicence(w);
    const result = check(licence);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.licence.install).toBe('i_1');
      expect(result.value.certificate.keyId).toBe('lic-2026-11');
    }
    expect(check(JSON.stringify(licence)).ok).toBe(true);
  });

  it('checks without a machine when the game server asks, and lasts exactly 14 days', () => {
    expect(check(goodLicence(w), { expect: { machine: undefined } }).ok).toBe(true);
    expect(check(goodLicence(w, { expiresAt: '2026-11-23T00:00:00Z' })).ok).toBe(true);
  });

  it('checks the licence against the nonce on record (the last one issued)', () => {
    expect(check(goodLicence(w), { expect: { nonce: 'n_1', role: 'live' } }).ok).toBe(true);
    expect(newNonce()).not.toBe(newNonce());
  });
});

describe('a licence that was changed', () => {
  it('is refused for any one changed character of its text', () => {
    const text = JSON.stringify(goodLicence(w));
    expect(check(text).ok).toBe(true);
    for (let i = 0; i < text.length; i++) {
      const changed = text.slice(0, i) + (text[i] === 'x' ? 'y' : 'x') + text.slice(i + 1);
      expect(check(changed).ok, `character ${i}`).toBe(false);
    }
  });

  it('is refused with bad-signature when a field changes under the signature', () => {
    const licence = goodLicence(w);
    const changed = { ...licence, body: { ...licence.body, plan: 'free' } };
    expect(reasonOf(check(changed))).toBe('bad-signature');
    const other = { ...licence, body: { ...licence.body, expiresAt: '2030-01-01T00:00:00Z' } };
    expect(reasonOf(check(other))).toBe('bad-signature');
  });

  it('is refused when the signature is another valid signature or its text is not canonical', () => {
    const licence = goodLicence(w);
    const second = goodLicence(w, { licence: 'l_2' });
    expect(reasonOf(check({ ...licence, signature: second.signature }))).toBe('bad-signature');
    // The last base64url character of 64 bytes has two unused bits: same bytes, other text.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const alias = alphabet[alphabet.indexOf(licence.signature.slice(-1)) ^ 1];
    expect(reasonOf(check({ ...licence, signature: licence.signature.slice(0, -1) + alias }))).toBe(
      'bad-signature',
    );
  });

  it('is refused when it is not JSON or not shaped like a licence', () => {
    expect(reasonOf(check('{not json'))).toBe('malformed');
    expect(reasonOf(check({}))).toBe('malformed');
    expect(reasonOf(check(null))).toBe('malformed');
    const licence = goodLicence(w);
    const extra = { ...licence, body: { ...licence.body, admin: true } };
    expect(check(extra).ok).toBe(false);
  });
});

describe('text with a name used twice', () => {
  it('is refused in the body, the certificate and the envelope', () => {
    const licence = goodLicence(w);
    const text = JSON.stringify(licence);
    expect(check(text).ok).toBe(true);
    // A second "plan" first in the body: JSON.parse keeps the last, other readers the first.
    const inBody = text.replace('"body":{', '"body":{"plan":"free",');
    expect(inBody).not.toBe(text);
    expect(reasonOf(check(inBody))).toBe('malformed');
    const inCertificate = text.replace('"certificate":{"body":{', '"certificate":{"body":{"v":1,');
    expect(reasonOf(check(inCertificate))).toBe('malformed');
    const inEnvelope = text.replace('"signature":', '"signature":"x","signature":');
    expect(reasonOf(check(inEnvelope))).toBe('malformed');
    // A name written with an escape is the same name.
    const escaped = text.replace('"body":{', '"body":{"\\u0070lan":"free",');
    expect(reasonOf(check(escaped))).toBe('malformed');
    // The same name in two different objects is fine.
    expect(check(JSON.stringify(licence, null, 2)).ok).toBe(true);
  });
});

describe('dates', () => {
  it('refuses an expired licence', () => {
    expect(reasonOf(check(goodLicence(w), { now: new Date('2026-11-23T00:00:00Z') }))).toBe(
      'expired',
    );
    expect(reasonOf(check(goodLicence(w), { now: new Date('2026-12-30T00:00:00Z') }))).toBe(
      'expired',
    );
    expect(check(goodLicence(w), { now: new Date('2026-11-22T23:59:59Z') }).ok).toBe(true);
  });

  it('refuses one that has not started', () => {
    const licence = goodLicence(w, {
      issuedAt: '2026-11-12T00:00:00Z',
      expiresAt: '2026-11-20T00:00:00Z',
    });
    expect(reasonOf(check(licence))).toBe('not-yet-valid');
  });

  it('refuses one lasting over 14 days, though its key could cover it', () => {
    const licence = goodLicence(w, { expiresAt: '2026-11-23T00:00:01Z' });
    expect(reasonOf(check(licence))).toBe('too-long');
    const long = goodLicence(w, { expiresAt: '2027-01-01T00:00:00Z' });
    expect(reasonOf(check(long))).toBe('too-long');
  });

  it('refuses one outside its key certificate dates', () => {
    const short = certify(w.root, 'licence', 'lic-short', { notAfter: '2026-11-15T00:00:00Z' });
    const ends = signLicence(
      short.pair.privateKey,
      short.certificate,
      licenceBody({ keyId: 'lic-short' }),
    );
    expect(reasonOf(check(ends))).toBe('outside-key-dates'); // ends 23 November, key ends 15 November

    const late = certify(w.root, 'licence', 'lic-late', { notBefore: '2026-11-09T12:00:00Z' });
    const starts = signLicence(
      late.pair.privateKey,
      late.certificate,
      licenceBody({ keyId: 'lic-late' }),
    );
    expect(reasonOf(check(starts))).toBe('outside-key-dates'); // issued before the key starts
  });

  it('refuses a licence whose end is before its start', () => {
    const backwards = goodLicence(w, {
      issuedAt: '2026-11-09T00:00:00Z',
      expiresAt: '2026-11-08T00:00:00Z',
    });
    expect(reasonOf(check(backwards))).toBe('malformed');
    const hosted = goodLicence(w, {
      hosted: true,
      issuedAt: '2026-11-09T00:00:00Z',
      expiresAt: '2026-11-08T00:00:00Z',
    });
    expect(reasonOf(check(hosted, { expect: { acceptHosted: true } }))).toBe('malformed');
  });

  it('allows a start 5 minutes ahead of the clock, and no more', () => {
    const ahead = (issuedAt: string) =>
      goodLicence(w, { issuedAt, renewAfter: issuedAt, expiresAt: '2026-11-20T00:00:00Z' });
    expect(check(ahead('2026-11-10T00:04:00Z')).ok).toBe(true);
    expect(reasonOf(check(ahead('2026-11-10T00:06:00Z')))).toBe('not-yet-valid');
  });

  it("gives the key's start the same skew as the licence's own", () => {
    const fresh = certify(w.root, 'licence', 'lic-fresh', { notBefore: '2026-11-10T00:01:00Z' });
    const made = signLicence(
      fresh.pair.privateKey,
      fresh.certificate,
      licenceBody({
        keyId: 'lic-fresh',
        issuedAt: '2026-11-10T00:01:00Z',
        renewAfter: '2026-11-11T00:00:00Z',
      }),
    );
    expect(check(made).ok).toBe(true); // the clock is 1 minute behind the key's first second
    const later = new Date('2026-11-09T23:50:00Z'); // 11 minutes behind: beyond the skew
    expect(reasonOf(check(made, { now: later }))).toBe('not-yet-valid');
  });
});

describe('another install, database, machine, role or chain', () => {
  it("refuses another install's licence", () => {
    expect(reasonOf(check(goodLicence(w, { install: 'i_2' })))).toBe('wrong-install');
  });

  it("refuses another database's licence (a fresh database under the same install id)", () => {
    expect(reasonOf(check(goodLicence(w, { database: '7301234567890123457' })))).toBe(
      'wrong-database',
    );
  });

  it("refuses another machine's licence when the machine is asked", () => {
    expect(reasonOf(check(goodLicence(w, { machine: 'm_2' })))).toBe('wrong-machine');
  });

  it('refuses the wrong role and a renewal off the nonce chain', () => {
    expect(reasonOf(check(goodLicence(w, { role: 'test' }), { expect: { role: 'live' } }))).toBe(
      'wrong-role',
    );
    expect(reasonOf(check(goodLicence(w), { expect: { nonce: 'n_other' } }))).toBe('wrong-nonce');
  });
});

describe('keys', () => {
  it('refuses a key the root did not certify (a certificate that was changed)', () => {
    const real = w.licenceKey.certificate;
    const stretched = { ...real, body: { ...real.body, notAfter: '2040-01-01T00:00:00Z' } };
    const licence = signLicence(w.licenceKey.pair.privateKey, stretched, licenceBody());
    expect(reasonOf(check(licence))).toBe('bad-certificate');
    // A key that gave itself a certificate: signed with its own key, not the root's.
    const mine = newKeyPair();
    const self = signCertificate(mine.privateKey, real.body);
    const forged = signLicence(mine.privateKey, self, licenceBody());
    expect(reasonOf(check(forged))).toBe('bad-certificate');
  });

  it('refuses a licence signed by another key than its certificate names', () => {
    const stranger = newKeyPair();
    const licence = signLicence(stranger.privateKey, w.licenceKey.certificate, licenceBody());
    expect(reasonOf(check(licence))).toBe('bad-signature');
  });

  it('refuses a document that names another key than its certificate', () => {
    const licence = signLicence(
      w.licenceKey.pair.privateKey,
      w.licenceKey.certificate,
      licenceBody({ keyId: 'lic-other' }),
    );
    expect(reasonOf(check(licence))).toBe('key-mismatch');
  });

  it('refuses a revoked key, and a revoked licence', () => {
    const keyList = signedRevocations(w, { keys: ['lic-2026-11'] }).body;
    expect(reasonOf(check(goodLicence(w), { trust: { ...w.trust, revocations: keyList } }))).toBe(
      'key-revoked',
    );
    const licenceList = signedRevocations(w, { licences: ['l_1'] }).body;
    expect(
      reasonOf(check(goodLicence(w), { trust: { ...w.trust, revocations: licenceList } })),
    ).toBe('licence-revoked');
    const other = signedRevocations(w, { keys: ['lic-2026-10'], licences: ['l_9'] }).body;
    expect(check(goodLicence(w), { trust: { ...w.trust, revocations: other } }).ok).toBe(true);
  });

  it('refuses a licence made by the command key, even with its own genuine certificate', () => {
    const bySigner = signLicence(
      w.commandKey.pair.privateKey,
      w.commandKey.certificate,
      licenceBody({ keyId: 'cmd-2026-11' }),
    );
    expect(reasonOf(check(bySigner))).toBe('wrong-purpose');
  });

  it('refuses a signature made under another type label by a key certified for licences', () => {
    // The key is certified for licences, but this signature is over `kc-command-1`.
    const wrongLabel = signCommand(
      w.licenceKey.pair.privateKey,
      w.licenceKey.certificate,
      licenceBody() as unknown as CommandBody,
    );
    expect(reasonOf(check(wrongLabel))).toBe('bad-signature');
  });

  it('refuses a licence whose whole chain is under a root that is not ours', () => {
    const theirs = world();
    const licence = goodLicence(theirs);
    expect(check(licence, { trust: theirs.trust }).ok).toBe(true); // good under its own root
    expect(reasonOf(check(licence))).toBe('bad-certificate'); // not under ours
  });
});

describe('hosted licences', () => {
  const hosted = (overrides: Partial<LicenceBody> = {}) =>
    goodLicence(w, { hosted: true, ...overrides });

  it('are refused by a licensed build and taken where asked', () => {
    expect(reasonOf(check(hosted()))).toBe('hosted-refused');
    expect(check(hosted(), { expect: { acceptHosted: true } }).ok).toBe(true);
  });

  it('do not lapse by date: past their end, past 14 days and past their key', () => {
    const long = hosted({ issuedAt: '2026-11-09T00:00:00Z', expiresAt: '2027-11-09T00:00:00Z' });
    const accept = { acceptHosted: true };
    expect(check(long, { expect: accept, now: new Date('2028-06-01T00:00:00Z') }).ok).toBe(true);
    // The same licence not hosted is refused for length.
    expect(reasonOf(check(goodLicence(w, { expiresAt: '2027-11-09T00:00:00Z' })))).toBe('too-long');
  });

  it('are still refused for a revoked licence or key, another install, or a key not certified when issued', () => {
    const accept = { acceptHosted: true };
    const byLicence = signedRevocations(w, { licences: ['l_1'] }).body;
    expect(
      reasonOf(check(hosted(), { expect: accept, trust: { ...w.trust, revocations: byLicence } })),
    ).toBe('licence-revoked');
    const byKey = signedRevocations(w, { keys: ['lic-2026-11'] }).body;
    expect(
      reasonOf(check(hosted(), { expect: accept, trust: { ...w.trust, revocations: byKey } })),
    ).toBe('key-revoked');
    expect(reasonOf(check(hosted({ install: 'i_2' }), { expect: accept }))).toBe('wrong-install');
    expect(reasonOf(check(hosted({ issuedAt: '2026-10-01T00:00:00Z' }), { expect: accept }))).toBe(
      'outside-key-dates',
    );
  });
});
