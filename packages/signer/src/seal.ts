import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { decode, encode } from '@mmorpg/licence';

/**
 * Sealed boxes for the escrowed keys (hub.md 4.4): X25519 with a fresh sender key, HKDF-SHA-256
 * and AES-256-GCM. `aad` is bound in, so a box sealed for one install and purpose does not open
 * for another. The agent seals backup keys to the escrow key; the signer opens one and reseals
 * it to one machine's key; plaintext never leaves this module except into the next seal.
 */
export interface SealedBox {
  /** The sender's one-time X25519 public key (SPKI, base64url). */
  ephemeral: string;
  iv: string;
  ciphertext: string;
  tag: string;
}

const info = Buffer.from('kc-seal-1');

export function newX25519Pair(): { privateKey: KeyObject; publicKey: string } {
  const pair = generateKeyPairSync('x25519');
  return {
    privateKey: pair.privateKey,
    publicKey: encode(pair.publicKey.export({ type: 'spki', format: 'der' })),
  };
}

export function x25519PublicKey(text: string): KeyObject | null {
  const der = decode(text);
  if (!der) return null;
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'x25519' ? key : null;
  } catch {
    return null;
  }
}

export function x25519PrivateKey(pem: string): KeyObject {
  return createPrivateKey(pem);
}

function boxKey(secret: Buffer, ephemeral: Buffer, recipient: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.concat([ephemeral, recipient]), info, 32));
}

export function seal(recipientPublicKey: string, plaintext: Buffer, aad: string): SealedBox {
  const recipient = x25519PublicKey(recipientPublicKey);
  if (!recipient) throw new Error('not an X25519 public key');
  const ephemeral = generateKeyPairSync('x25519');
  const secret = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const ephemeralDer = ephemeral.publicKey.export({ type: 'spki', format: 'der' });
  const key = boxKey(secret, ephemeralDer, recipient.export({ type: 'spki', format: 'der' }));
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ephemeral: encode(ephemeralDer),
    iv: encode(iv),
    ciphertext: encode(ciphertext),
    tag: encode(cipher.getAuthTag()),
  };
}

/** Opens a box, or returns null when it was not sealed to this key with this `aad`. */
export function open(box: SealedBox, privateKey: KeyObject, aad: string): Buffer | null {
  try {
    const ephemeral = decode(box.ephemeral);
    const iv = decode(box.iv);
    const ciphertext = decode(box.ciphertext);
    const tag = decode(box.tag);
    if (!ephemeral || !iv || !ciphertext || !tag || iv.length !== 12 || tag.length !== 16) {
      return null;
    }
    const sender = createPublicKey({ key: ephemeral, format: 'der', type: 'spki' });
    if (sender.asymmetricKeyType !== 'x25519') return null;
    const own = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    const secret = diffieHellman({ privateKey, publicKey: sender });
    const key = boxKey(secret, ephemeral, own);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }
}

/** The escrow key, in the KMS in production: the signer asks it to open a box, never to hand over the key. */
export interface EscrowKey {
  /** X25519 public key (SPKI, base64url): what agents seal the backup keys to. */
  publicKey: string;
  open(box: SealedBox, aad: string): Promise<Buffer | null>;
}

export function memoryEscrowKey(): EscrowKey {
  const pair = newX25519Pair();
  return {
    publicKey: pair.publicKey,
    open: async (box, aad) => open(box, pair.privateKey, aad),
  };
}
