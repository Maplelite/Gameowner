/** Why a check said no. Each one has its own test. */
export type RefusalReason =
  | 'malformed' // not the shape it must have, or text that is not JSON
  | 'bad-certificate' // the root's signature on the key's certificate does not check (or the root is not ours)
  | 'bad-signature' // the key's signature over the label and the canonical JSON does not check
  | 'wrong-purpose' // the certificate is for another purpose (a command key signing a licence, and so on)
  | 'key-mismatch' // the document names another key than the certificate beside it
  | 'key-not-valid-yet' // now is before the certificate's first day
  | 'key-ended' // now is after the certificate's last day
  | 'key-revoked' // the revocation list names the key
  | 'licence-revoked' // the revocation list names the licence
  | 'not-yet-valid' // the document's start lies in the future
  | 'expired' // the document's end has passed
  | 'too-long' // a licence lasting over 14 days, or a command over 10 minutes
  | 'outside-key-dates' // a licence that is not inside its key certificate's dates
  | 'hosted-refused' // a hosted licence shown to a build that does not take them
  | 'wrong-install'
  | 'wrong-database'
  | 'wrong-machine'
  | 'wrong-role'
  | 'wrong-nonce'
  | 'lower-number' // a revocation list or floor numbered below the one held
  | 'conflicting-number' // the same number with other contents
  | 'floor-lowered' // a floor that would allow releases the held one forbids
  | 'below-floor' // a release under the floor
  | 'withdrawn'; // a release the floor names as withdrawn

export type Checked<T> =
  { ok: true; value: T } | { ok: false; reason: RefusalReason; message: string };

export function accept<T>(value: T): Checked<T> {
  return { ok: true, value };
}

export function refuse<T = never>(reason: RefusalReason, message: string): Checked<T> {
  return { ok: false, reason, message };
}
