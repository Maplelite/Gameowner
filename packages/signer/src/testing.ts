import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { encode, publicKeyText } from '@mmorpg/licence';
import type { Approval, Approver } from './approval.js';

export { MemoryEntryStore, MemoryObjectStore } from './store.js';
export { memoryLogKey, memorySlot, newEs256Pair } from './keys.js';
export { memoryEscrowKey, newX25519Pair } from './seal.js';

/**
 * A software WebAuthn authenticator for tests: a P-256 credential that signs assertions the way
 * a security key does (user present and verified, a rising counter). It can also make the faulty
 * ones the signer must refuse. Real staff keys come with H7g.
 */
export class TestAuthenticator {
  readonly credentialId = encode(randomBytes(16));
  private readonly pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  private count = 0;

  constructor(
    readonly staff: string,
    private readonly rpId = 'staff.hub.test',
    private readonly origin = 'https://staff.hub.test',
  ) {}

  get approver(): Approver {
    return {
      staff: this.staff,
      credentialId: this.credentialId,
      publicKey: publicKeyText(this.pair.publicKey),
    };
  }

  assert(
    challenge: Buffer,
    faults: {
      flags?: number;
      rpId?: string;
      origin?: string;
      type?: string;
      challenge?: string;
      count?: number;
      crossOrigin?: boolean;
      /** Sign with a key that is not the credential's. */
      wrongKey?: boolean;
    } = {},
  ): Approval {
    this.count += 1;
    const authData = Buffer.alloc(37);
    createHash('sha256')
      .update(faults.rpId ?? this.rpId)
      .digest()
      .copy(authData, 0);
    authData[32] = faults.flags ?? 0x05;
    authData.writeUInt32BE(faults.count ?? this.count, 33);
    const clientData = Buffer.from(
      JSON.stringify({
        type: faults.type ?? 'webauthn.get',
        challenge: faults.challenge ?? encode(challenge),
        origin: faults.origin ?? this.origin,
        crossOrigin: faults.crossOrigin ?? false,
      }),
    );
    const key = faults.wrongKey
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
      : this.pair.privateKey;
    const signature = sign(
      'sha256',
      Buffer.concat([authData, createHash('sha256').update(clientData).digest()]),
      key,
    );
    return {
      staff: this.staff,
      credentialId: this.credentialId,
      authenticatorData: encode(authData),
      clientDataJSON: encode(clientData),
      signature: encode(signature),
    };
  }
}
