import { describe, expect, it } from 'vitest';
import {
  acceptFloor,
  acceptRevocations,
  acceptHeldFloor,
  checkFloor,
  newKeyPair,
  signCommand,
  signFloorWithReleaseKey,
  signFloorWithRoot,
  signLicence,
  signRelease,
  signRevocations,
  verifyRelease,
} from '../src/index.js';
import {
  NOW,
  certify,
  commandBody,
  floor,
  goodRelease,
  licenceBody,
  reasonOf,
  release,
  releaseKeyFloor,
  revocations,
  rootFloor,
  signedRevocations,
  world,
} from './helpers.js';

const w = world();

describe('revocation lists', () => {
  it('are taken when the root signed them, as a value or as text', () => {
    const list = signedRevocations(w, { keys: ['lic-2026-10'], licences: ['l_9'] });
    const result = acceptRevocations(list, w.trust);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.keys).toEqual(['lic-2026-10']);
    expect(acceptRevocations(JSON.stringify(list), w.trust).ok).toBe(true);
  });

  it('keep the highest number: a lower one is refused, a higher or the same one is taken', () => {
    const held = revocations({ number: 5, keys: ['k1'] });
    expect(reasonOf(acceptRevocations(signedRevocations(w, { number: 4 }), w.trust, held))).toBe(
      'lower-number',
    );
    expect(
      acceptRevocations(signedRevocations(w, { number: 6, keys: ['k1', 'k2'] }), w.trust, held).ok,
    ).toBe(true);
    expect(
      acceptRevocations(signedRevocations(w, { number: 5, keys: ['k1'] }), w.trust, held).ok,
    ).toBe(true);
    expect(
      reasonOf(acceptRevocations(signedRevocations(w, { number: 5, keys: [] }), w.trust, held)),
    ).toBe('conflicting-number');
  });

  it('are refused when changed, or signed by a root that is not ours', () => {
    const list = signedRevocations(w, { keys: ['k1'] });
    expect(
      reasonOf(acceptRevocations({ ...list, body: { ...list.body, keys: [] } }, w.trust)),
    ).toBe('bad-signature');
    const theirs = world();
    expect(reasonOf(acceptRevocations(signedRevocations(theirs), w.trust))).toBe('bad-signature');
  });

  it('are refused when an online key signed them, not the root', () => {
    const body = revocations();
    const byLicenceKey = signLicence(
      w.licenceKey.pair.privateKey,
      w.licenceKey.certificate,
      body as never,
    );
    expect(acceptRevocations(byLicenceKey, w.trust).ok).toBe(false);
    const stranger = newKeyPair();
    expect(reasonOf(acceptRevocations(signRevocations(stranger.privateKey, body), w.trust))).toBe(
      'bad-signature',
    );
    // The root's signature over a floor is not a revocation list.
    const asFloor = signFloorWithRoot(w.root.privateKey, floor() as never);
    expect(acceptRevocations({ body, signature: asFloor.signature }, w.trust).ok).toBe(false);
  });
});

describe('the release floor', () => {
  it('is taken when the root or the release key signed it', () => {
    expect(acceptFloor(rootFloor(w), w.trust, NOW).ok).toBe(true);
    expect(acceptFloor(releaseKeyFloor(w), w.trust, NOW).ok).toBe(true);
    expect(acceptFloor(JSON.stringify(releaseKeyFloor(w)), w.trust, NOW).ok).toBe(true);
  });

  it('is refused when signed by a key certified for another purpose, or by a root not ours', () => {
    const byCommand = signFloorWithReleaseKey(
      w.commandKey.pair.privateKey,
      w.commandKey.certificate,
      floor(),
    );
    expect(reasonOf(acceptFloor(byCommand, w.trust, NOW))).toBe('wrong-purpose');
    const byLicence = signFloorWithReleaseKey(
      w.licenceKey.pair.privateKey,
      w.licenceKey.certificate,
      floor(),
    );
    expect(reasonOf(acceptFloor(byLicence, w.trust, NOW))).toBe('wrong-purpose');
    expect(reasonOf(acceptFloor(rootFloor(world()), w.trust, NOW))).toBe('bad-signature');
    expect(reasonOf(acceptFloor(releaseKeyFloor(world()), w.trust, NOW))).toBe('bad-certificate');
  });

  it('is refused when changed, or when the release key has ended', () => {
    const signed = rootFloor(w);
    expect(
      reasonOf(acceptFloor({ ...signed, body: { ...signed.body, minSequence: 1 } }, w.trust, NOW)),
    ).toBe('bad-signature');
    const ended = certify(w.root, 'release', 'rel-old', { notAfter: '2026-11-09T00:00:00Z' });
    const old = signFloorWithReleaseKey(ended.pair.privateKey, ended.certificate, floor());
    expect(reasonOf(acceptFloor(old, w.trust, NOW))).toBe('key-ended');
  });

  it('is numbered, never goes down, and keeps the withdrawn releases', () => {
    const held = floor({ number: 3, minSequence: 10, withdrawn: [12] });
    expect(reasonOf(acceptFloor(rootFloor(w, { number: 2 }), w.trust, NOW, held))).toBe(
      'lower-number',
    );
    expect(
      reasonOf(acceptFloor(rootFloor(w, { number: 3, minSequence: 11 }), w.trust, NOW, held)),
    ).toBe('conflicting-number');
    expect(
      reasonOf(acceptFloor(rootFloor(w, { number: 4, minSequence: 9 }), w.trust, NOW, held)),
    ).toBe('floor-lowered');
    expect(
      reasonOf(acceptFloor(rootFloor(w, { number: 4, withdrawn: [] }), w.trust, NOW, held)),
    ).toBe('floor-lowered');
    expect(acceptFloor(rootFloor(w, { number: 3 }), w.trust, NOW, held).ok).toBe(true);
    expect(
      acceptFloor(rootFloor(w, { number: 4, minSequence: 13, withdrawn: [] }), w.trust, NOW, held)
        .ok,
    ).toBe(true);
    expect(
      acceptFloor(
        rootFloor(w, { number: 4, minSequence: 10, withdrawn: [12, 14] }),
        w.trust,
        NOW,
        held,
      ).ok,
    ).toBe(true);
  });

  it('has numbers no larger than a safe integer', () => {
    const huge = { number: Number.MAX_VALUE, minSequence: Number.MAX_VALUE };
    expect(reasonOf(acceptFloor(releaseKeyFloor(w, huge), w.trust, NOW))).toBe('malformed');
    expect(reasonOf(acceptFloor(rootFloor(w, huge), w.trust, NOW))).toBe('malformed');
    expect(reasonOf(acceptFloor(rootFloor(w, { withdrawn: [2 ** 60] }), w.trust, NOW))).toBe(
      'malformed',
    );
    const big = Number.MAX_SAFE_INTEGER;
    expect(acceptFloor(rootFloor(w, { number: big, minSequence: big }), w.trust, NOW).ok).toBe(
      true,
    );
    expect(
      reasonOf(
        verifyRelease(goodRelease(w, { sequence: 2 ** 60 }), {
          trust: w.trust,
          now: NOW,
          floor: null,
        }),
      ),
    ).toBe('malformed');
  });

  it('signed by the root replaces one the release key signed, whatever its number', () => {
    const locked = { number: Number.MAX_SAFE_INTEGER, minSequence: Number.MAX_SAFE_INTEGER };
    const bad = acceptHeldFloor(releaseKeyFloor(w, locked), w.trust, NOW);
    expect(bad.ok && bad.value.signedBy).toBe('release');
    if (!bad.ok) return;
    // The release key cannot undo it, nor can an old release-key floor; the root can.
    expect(
      reasonOf(acceptHeldFloor(releaseKeyFloor(w, { number: 4 }), w.trust, NOW, bad.value)),
    ).toBe('lower-number');
    const fixed = acceptHeldFloor(rootFloor(w, { number: 4 }), w.trust, NOW, bad.value);
    expect(fixed.ok && fixed.value).toMatchObject({ signedBy: 'root', floor: { number: 4 } });
    if (!fixed.ok) return;
    // Now the root's floor binds the release key again.
    expect(
      reasonOf(acceptHeldFloor(releaseKeyFloor(w, { number: 3 }), w.trust, NOW, fixed.value)),
    ).toBe('lower-number');
    // The root's own floor is not replaced by a lower root floor.
    expect(reasonOf(acceptHeldFloor(rootFloor(w, { number: 3 }), w.trust, NOW, fixed.value))).toBe(
      'lower-number',
    );
    // The same floor again from the release key stays the root's.
    const again = acceptHeldFloor(releaseKeyFloor(w, { number: 4 }), w.trust, NOW, fixed.value);
    expect(again.ok && again.value.signedBy).toBe('root');
    // The bare form treats the held floor as the root's.
    expect(
      reasonOf(acceptFloor(rootFloor(w, { number: 3 }), w.trust, NOW, floor({ number: 4 }))),
    ).toBe('lower-number');
  });

  it('refuses a release below it and a withdrawn one', () => {
    const f = floor({ minSequence: 10, withdrawn: [12] });
    expect(checkFloor(f, 10).ok).toBe(true);
    expect(checkFloor(f, 13).ok).toBe(true);
    expect(reasonOf(checkFloor(f, 9))).toBe('below-floor');
    expect(reasonOf(checkFloor(f, 12))).toBe('withdrawn');
    expect(checkFloor(undefined, 1).ok).toBe(true);
  });
});

describe('release manifests', () => {
  it('check when the release key signed them and they are not below the floor', () => {
    const result = verifyRelease(goodRelease(w), { trust: w.trust, now: NOW, floor: floor() });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.sequence).toBe(14);
  });

  it('are refused below the floor or withdrawn', () => {
    const f = floor({ minSequence: 15 });
    expect(reasonOf(verifyRelease(goodRelease(w), { trust: w.trust, now: NOW, floor: f }))).toBe(
      'below-floor',
    );
    const withdrawn = floor({ minSequence: 1, withdrawn: [14] });
    expect(
      reasonOf(verifyRelease(goodRelease(w), { trust: w.trust, now: NOW, floor: withdrawn })),
    ).toBe('withdrawn');
  });

  it('are refused when their key has ended or has not started', () => {
    const sign = (keyId: string, dates: { notBefore?: string; notAfter?: string }) => {
      const key = certify(w.root, 'release', keyId, dates);
      return signRelease(key.pair.privateKey, key.certificate, release());
    };
    const options = { trust: w.trust, now: NOW, floor: null };
    expect(
      reasonOf(verifyRelease(sign('rel-old', { notAfter: '2026-11-09T00:00:00Z' }), options)),
    ).toBe('key-ended');
    expect(
      reasonOf(verifyRelease(sign('rel-new', { notBefore: '2026-11-11T00:00:00Z' }), options)),
    ).toBe('key-not-valid-yet');
  });

  it('are refused when changed, or signed by the command or licence key', () => {
    const signed = goodRelease(w);
    const changed = { ...signed, body: { ...signed.body, digest: 'sha256:evil' } };
    expect(reasonOf(verifyRelease(changed, { trust: w.trust, now: NOW, floor: null }))).toBe(
      'bad-signature',
    );
    const byCommand = signRelease(
      w.commandKey.pair.privateKey,
      w.commandKey.certificate,
      release(),
    );
    expect(reasonOf(verifyRelease(byCommand, { trust: w.trust, now: NOW, floor: null }))).toBe(
      'wrong-purpose',
    );
    const byLicence = signRelease(
      w.licenceKey.pair.privateKey,
      w.licenceKey.certificate,
      release(),
    );
    expect(reasonOf(verifyRelease(byLicence, { trust: w.trust, now: NOW, floor: null }))).toBe(
      'wrong-purpose',
    );
    // A command or a licence is not a release, whoever signed it.
    const command = signCommand(
      w.releaseKey.pair.privateKey,
      w.releaseKey.certificate,
      commandBody({ keyId: 'rel-2026-11' }),
    );
    expect(verifyRelease(command, { trust: w.trust, now: NOW, floor: null }).ok).toBe(false);
    const licence = signLicence(
      w.releaseKey.pair.privateKey,
      w.releaseKey.certificate,
      licenceBody({ keyId: 'rel-2026-11' }),
    );
    expect(verifyRelease(licence, { trust: w.trust, now: NOW, floor: null }).ok).toBe(false);
  });

  it('are refused from a root that is not ours', () => {
    const theirs = world();
    expect(
      reasonOf(verifyRelease(goodRelease(theirs), { trust: w.trust, now: NOW, floor: null })),
    ).toBe('bad-certificate');
  });
});

describe('certificates', () => {
  it('say the OpenID Connect key is ES256 and the others Ed25519', () => {
    const oidc = certify(
      w.root,
      'oidc',
      'oidc-2026-11',
      {},
      { privateKey: w.root.privateKey, publicKey: 'x' },
    );
    expect(oidc.certificate.body.alg).toBe('ES256');
    // A licence key certificate claiming ES256, or an OpenID Connect one claiming Ed25519, is not a certificate.
    const bad = certify(w.root, 'licence', 'lic-x', { alg: 'ES256' });
    const licence = signLicence(
      bad.pair.privateKey,
      bad.certificate,
      licenceBody({ keyId: 'lic-x' }),
    );
    expect(reasonOf(verifyRelease(licence, { trust: w.trust, now: NOW, floor: null }))).toBe(
      'malformed',
    );
  });
});
