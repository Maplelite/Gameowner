import { createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import {
  canonicalize,
  checkKeyDates,
  checkSignature,
  decode,
  ed25519PublicKey,
  encode,
  labels,
  newKeyPair,
  openCertificate,
  publicKeyText,
  signCertificate,
  time,
  type CertificateBody,
  type Purpose,
  type SignedCertificate,
  type Trust,
} from '@mmorpg/licence';
import { signEd25519, signedBytes } from './bytes.js';

/**
 * A key the signer signs with. In production this is a KMS or HSM key: the private part never
 * enters this process, so the signer can only ask it to sign. In tests it is an in-memory key.
 */
export interface KeySlot {
  certificate: SignedCertificate;
  /** Ed25519: the signature over the bytes, as base64url. ES256: a JWS signature (r and s). */
  sign(data: Buffer): Promise<string>;
}

/** The log key is pinned by whoever checks the log; it has no certificate from the root. */
export interface LogKeySlot {
  publicKey: string;
  sign(data: Buffer): Promise<string>;
}

export function memorySlot(
  privateKey: KeyObject,
  certificate: SignedCertificate,
  alg: 'Ed25519' | 'ES256' = 'Ed25519',
): KeySlot {
  return {
    certificate,
    async sign(data) {
      return alg === 'Ed25519'
        ? signEd25519(privateKey, data)
        : encode(sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }));
    },
  };
}

export function memoryLogKey(): LogKeySlot {
  const pair = newKeyPair();
  return { publicKey: pair.publicKey, sign: async (data) => signEd25519(pair.privateKey, data) };
}

/** A new ES256 pair: the OpenID Connect key (the accounts module takes RS256 or ES256 only). */
export function newEs256Pair(): { privateKey: KeyObject; publicKey: string } {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privateKey: pair.privateKey, publicKey: publicKeyText(pair.publicKey) };
}

export function es256PublicKey(text: string): KeyObject | null {
  const der = decode(text);
  if (!der) return null;
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
      ? key
      : null;
  } catch {
    return null;
  }
}

export function checkEs256(publicKey: KeyObject, data: Buffer, signature: string): boolean {
  const bytes = decode(signature);
  if (!bytes || bytes.length !== 64) return false;
  return verify('sha256', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, bytes);
}

/**
 * Checks a key certificate the way a build does. The licence package opens Ed25519 certificates
 * only, so the OpenID Connect certificate (ES256) is checked here: the root's signature over
 * `kc-cert-1`, the purpose, a usable P-256 key, and the revocation list.
 */
export function openOidcCertificate(
  certificate: SignedCertificate,
  trust: Trust,
): { ok: true; body: CertificateBody; key: KeyObject } | { ok: false; message: string } {
  const root = ed25519PublicKey(trust.root);
  if (!root) return { ok: false, message: 'the root key is not an Ed25519 key' };
  const { body, signature } = certificate;
  if (!checkSignature(root, signedBytes(labels.certificate, canonicalize(body)), signature)) {
    return { ok: false, message: 'the root did not sign this key certificate' };
  }
  if (body.purpose !== 'oidc' || body.alg !== 'ES256') {
    return { ok: false, message: 'not an OpenID Connect key certificate' };
  }
  if (trust.revocations?.keys.includes(body.keyId)) {
    return { ok: false, message: `key ${body.keyId} is revoked` };
  }
  const key = es256PublicKey(body.publicKey);
  if (!key) return { ok: false, message: 'the certified key is not a P-256 key' };
  return { ok: true, body, key };
}

/** Does this certificate check, for this purpose, today? Returns the reason when it does not. */
export function certificateProblem(
  certificate: SignedCertificate,
  purpose: Purpose,
  trust: Trust,
  now: Date,
  /** A licence key signing a hosted licence only needs to be good on the issue day. */
  at: number = now.getTime(),
): string | null {
  if (purpose === 'oidc') {
    const opened = openOidcCertificate(certificate, trust);
    if (!opened.ok) return opened.message;
    const dates = checkKeyDates(opened.body, at);
    return dates.ok ? null : dates.message;
  }
  const opened = openCertificate(certificate, purpose, trust);
  if (!opened.ok) return opened.message;
  const dates = checkKeyDates(opened.value.body, at);
  return dates.ok ? null : dates.message;
}

/** A slot's signature must check against the key its certificate names. Run when the signer starts. */
export async function selfTest(slot: KeySlot, purpose: Purpose): Promise<boolean> {
  const data = Buffer.from('kc-self-test');
  const signature = await slot.sign(data);
  if (purpose === 'oidc') {
    const key = es256PublicKey(slot.certificate.body.publicKey);
    return key !== null && checkEs256(key, data, signature);
  }
  const key = ed25519PublicKey(slot.certificate.body.publicKey);
  return key !== null && checkSignature(key, data, signature);
}

export { signCertificate, time };
