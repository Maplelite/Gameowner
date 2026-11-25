import type { KeyObject } from 'node:crypto';
import { canonicalize } from './canonical.js';
import { signBytes, signedBytes } from './keys.js';
import { labels } from './labels.js';
import type {
  CertificateBody,
  CommandBody,
  FloorBody,
  LicenceBody,
  ReleaseBody,
  RevocationBody,
  Signed,
  SignedCertificate,
} from './schema.js';

/**
 * Making signed documents: for the root ceremony, the signer (H7s) and the tests. These do not
 * judge what they sign. The signer's rules (5.5: at most 14 days, features within the plan,
 * `hosted` only for our machines) are the signer's, and the checks in this package catch
 * anything that slips past them.
 */
function signWith<T>(
  label: string,
  body: T,
  key: KeyObject,
  certificate: SignedCertificate,
): Signed<T> {
  return { body, signature: signBytes(key, signedBytes(label, canonicalize(body))), certificate };
}

/** The root certifies an online key. */
export function signCertificate(root: KeyObject, body: CertificateBody): SignedCertificate {
  return { body, signature: signBytes(root, signedBytes(labels.certificate, canonicalize(body))) };
}

export function signLicence(
  key: KeyObject,
  certificate: SignedCertificate,
  body: LicenceBody,
): Signed<LicenceBody> {
  return signWith(labels.licence, body, key, certificate);
}

export function signCommand(
  key: KeyObject,
  certificate: SignedCertificate,
  body: CommandBody,
): Signed<CommandBody> {
  return signWith(labels.command, body, key, certificate);
}

export function signRelease(
  key: KeyObject,
  certificate: SignedCertificate,
  body: ReleaseBody,
): Signed<ReleaseBody> {
  return signWith(labels.release, body, key, certificate);
}

/** A revocation list: only the root signs one, so it has no certificate. */
export function signRevocations(root: KeyObject, body: RevocationBody): SignedRoot<RevocationBody> {
  return { body, signature: signBytes(root, signedBytes(labels.revocations, canonicalize(body))) };
}

/** A floor signed by the root itself. */
export function signFloorWithRoot(root: KeyObject, body: FloorBody): SignedRoot<FloorBody> {
  return { body, signature: signBytes(root, signedBytes(labels.floor, canonicalize(body))) };
}

/** A floor signed by the release key, with its certificate. */
export function signFloorWithReleaseKey(
  key: KeyObject,
  certificate: SignedCertificate,
  body: FloorBody,
): Signed<FloorBody> {
  return signWith(labels.floor, body, key, certificate);
}

/** A document the root signed directly: no certificate beside it. */
export interface SignedRoot<T> {
  body: T;
  signature: string;
}
