import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from 'node:crypto';

/**
 * Keys travel as text: a public key is its SPKI DER in base64url, a signature is its bytes in
 * base64url. Decoding is strict (the text must be exactly what encoding the bytes gives), so a
 * changed character in unused bits is a changed document, not the same one.
 */
export function encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export function decode(text: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const bytes = Buffer.from(text, 'base64url');
  return bytes.toString('base64url') === text ? bytes : null;
}

export interface KeyPair {
  privateKey: KeyObject;
  /** SPKI DER, base64url: what certificates and the agent's built-in root carry. */
  publicKey: string;
}

/** A new Ed25519 pair. Real keys are made in the root ceremony and the signer's KMS, not here. */
export function newKeyPair(): KeyPair {
  const pair = generateKeyPairSync('ed25519');
  return { privateKey: pair.privateKey, publicKey: publicKeyText(pair.publicKey) };
}

export function publicKeyText(key: KeyObject): string {
  return encode(
    (key.type === 'private' ? createPublicKey(key) : key).export({ type: 'spki', format: 'der' }),
  );
}

export function privateKeyFromPem(pem: string): KeyObject {
  return createPrivateKey(pem);
}

/** The key behind a public key text, or null when it is not an Ed25519 key. */
export function ed25519PublicKey(text: string): KeyObject | null {
  const der = decode(text);
  if (!der) return null;
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}

/** The bytes that are signed: the type label, a newline, then the canonical JSON. */
export function signedBytes(label: string, canonicalJson: string): Buffer {
  return Buffer.from(`${label}\n${canonicalJson}`, 'utf8');
}

export function signBytes(privateKey: KeyObject, data: Buffer): string {
  return encode(sign(null, data, privateKey));
}

export function checkSignature(publicKey: KeyObject, data: Buffer, signature: string): boolean {
  const bytes = decode(signature);
  if (!bytes || bytes.length !== 64) return false;
  return verify(null, data, publicKey, bytes);
}

/** A fresh licence nonce (3.1). */
export function newNonce(): string {
  return `n_${encode(randomBytes(16))}`;
}

export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
