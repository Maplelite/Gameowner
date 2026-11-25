import { canonicalize } from './canonical.js';
import { labels } from './labels.js';
import { openRootSigned } from './root-signed.js';
import { accept, refuse, type Checked } from './result.js';
import { revocationBody, type RevocationBody } from './schema.js';
import type { Trust } from './verify.js';

/**
 * Takes a numbered revocation list (3.2). It must be signed by the root. A holder keeps the
 * highest number it has seen: a lower one is refused (`lower-number`) so an old list cannot
 * bring back a key, and the same number with other contents is refused too. The same list again
 * is fine. Pass the list held now as `held`; keep the returned one as the new `held`.
 */
export function acceptRevocations(
  input: unknown,
  trust: Pick<Trust, 'root'>,
  held?: RevocationBody | null,
): Checked<RevocationBody> {
  const list = openRootSigned(labels.revocations, revocationBody, input, trust);
  if (!list.ok) return list;
  if (held) {
    if (list.value.number < held.number) {
      return refuse(
        'lower-number',
        `list ${list.value.number} is below the held list ${held.number}`,
      );
    }
    if (list.value.number === held.number && canonicalize(list.value) !== canonicalize(held)) {
      return refuse('conflicting-number', `list ${held.number} is held with other contents`);
    }
  }
  return accept(list.value);
}

export function keyIsRevoked(list: RevocationBody | null | undefined, keyId: string): boolean {
  return list?.keys.includes(keyId) ?? false;
}

export function licenceIsRevoked(
  list: RevocationBody | null | undefined,
  licence: string,
): boolean {
  return list?.licences.includes(licence) ?? false;
}
