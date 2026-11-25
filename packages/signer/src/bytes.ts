import { sign, type KeyObject } from 'node:crypto';
import { encode } from '@mmorpg/licence';

/**
 * The bytes that are signed: the type label, a newline, then the canonical JSON. The same as in
 * packages/licence (not exported there); a test signs a licence and a command and checks them
 * with the licence package's own checks, so a difference would show.
 */
export function signedBytes(label: string, canonicalJson: string): Buffer {
  return Buffer.from(`${label}\n${canonicalJson}`, 'utf8');
}

export function signEd25519(privateKey: KeyObject, data: Buffer): string {
  return encode(sign(null, data, privateKey));
}
