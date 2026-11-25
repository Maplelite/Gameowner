import {
  newKeyPair,
  signCertificate,
  signCommand,
  signFloorWithReleaseKey,
  signFloorWithRoot,
  signLicence,
  signRelease,
  signRevocations,
  type CertificateBody,
  type CommandBody,
  type FloorBody,
  type KeyPair,
  type LicenceBody,
  type Purpose,
  type ReleaseBody,
  type RevocationBody,
  type SignedCertificate,
  type Trust,
} from '../src/index.js';

/** Test keys only, made fresh here. No real key is anywhere in the repository. */
export const NOW = new Date('2026-11-10T00:00:00Z');

export interface Online {
  pair: KeyPair;
  certificate: SignedCertificate;
}

export function certify(
  root: KeyPair,
  purpose: Purpose,
  keyId: string,
  overrides: Partial<CertificateBody> = {},
  pair: KeyPair = newKeyPair(),
): Online {
  const body: CertificateBody = {
    v: 1,
    keyId,
    purpose,
    alg: purpose === 'oidc' ? 'ES256' : 'Ed25519',
    publicKey: pair.publicKey,
    notBefore: '2026-11-01T00:00:00Z',
    notAfter: '2027-01-30T00:00:00Z',
    ...overrides,
  };
  return { pair, certificate: signCertificate(root.privateKey, body) };
}

export function world() {
  const root = newKeyPair();
  const trust: Trust = { root: root.publicKey, revocations: null };
  return {
    root,
    trust,
    licenceKey: certify(root, 'licence', 'lic-2026-11'),
    commandKey: certify(root, 'command', 'cmd-2026-11'),
    releaseKey: certify(root, 'release', 'rel-2026-11'),
  };
}

export type World = ReturnType<typeof world>;

export const EXPECT = { install: 'i_1', database: '7301234567890123456', machine: 'm_1' };

export function licenceBody(overrides: Partial<LicenceBody> = {}): LicenceBody {
  return {
    v: 1,
    licence: 'l_1',
    customer: 'c_1',
    customerName: 'Example Games',
    plan: 'suite',
    install: EXPECT.install,
    database: EXPECT.database,
    machine: EXPECT.machine,
    role: 'live',
    hosted: false,
    features: ['live', 'editor', 'updates'],
    limits: { playersOnline: 500 },
    nonce: 'n_1',
    issuedAt: '2026-11-09T00:00:00Z',
    renewAfter: '2026-11-10T00:00:00Z',
    expiresAt: '2026-11-23T00:00:00Z',
    keyId: 'lic-2026-11',
    ...overrides,
  };
}

export function goodLicence(w: World, overrides: Partial<LicenceBody> = {}) {
  return signLicence(
    w.licenceKey.pair.privateKey,
    w.licenceKey.certificate,
    licenceBody(overrides),
  );
}

export function commandBody(overrides: Partial<CommandBody> = {}): CommandBody {
  return {
    v: 1,
    id: 'cmd_1',
    machine: 'm_1',
    install: 'i_1',
    cmd: 'install.restart',
    args: { countdownSeconds: 60, reason: 'settings' },
    actor: 'person:p_1',
    audit: 'a_1',
    issuedAt: '2026-11-09T23:59:00Z',
    expiresAt: '2026-11-10T00:01:00Z',
    keyId: 'cmd-2026-11',
    ...overrides,
  };
}

export function goodCommand(w: World, overrides: Partial<CommandBody> = {}) {
  return signCommand(
    w.commandKey.pair.privateKey,
    w.commandKey.certificate,
    commandBody(overrides),
  );
}

export function revocations(overrides: Partial<RevocationBody> = {}): RevocationBody {
  return {
    v: 1,
    number: 5,
    issuedAt: '2026-11-09T00:00:00Z',
    keys: [],
    licences: [],
    ...overrides,
  };
}

export function signedRevocations(w: World, overrides: Partial<RevocationBody> = {}) {
  return signRevocations(w.root.privateKey, revocations(overrides));
}

export function floor(overrides: Partial<FloorBody> = {}): FloorBody {
  return {
    v: 1,
    number: 3,
    issuedAt: '2026-11-09T00:00:00Z',
    minSequence: 10,
    withdrawn: [12],
    ...overrides,
  };
}

export function rootFloor(w: World, overrides: Partial<FloorBody> = {}) {
  return signFloorWithRoot(w.root.privateKey, floor(overrides));
}

export function releaseKeyFloor(w: World, overrides: Partial<FloorBody> = {}) {
  return signFloorWithReleaseKey(
    w.releaseKey.pair.privateKey,
    w.releaseKey.certificate,
    floor(overrides),
  );
}

export function release(overrides: Partial<ReleaseBody> = {}): ReleaseBody {
  return { v: 1, version: '1.4.0', sequence: 14, digest: 'sha256:abc', ...overrides };
}

export function goodRelease(w: World, overrides: Partial<ReleaseBody> = {}) {
  return signRelease(w.releaseKey.pair.privateKey, w.releaseKey.certificate, release(overrides));
}

/** The text of a result's refusal, or a failure when the check said yes. */
export function reasonOf(result: { ok: boolean; reason?: string }): string | undefined {
  return result.ok ? undefined : result.reason;
}
