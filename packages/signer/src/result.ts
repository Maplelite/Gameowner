/**
 * Why the signer said no. Each one has its own test that fails when its check is removed.
 * The API gets the reason; the signer never signs "as far as it can".
 */
export type Refusal =
  // licences
  | 'licence-malformed'
  | 'licence-dates' // not issued now, or ends before it starts
  | 'licence-too-long' // over 14 days
  | 'licence-past-cover' // ends over 3 days after the plan's cover
  | 'licence-no-plan' // the signer holds no plan for this customer
  | 'licence-plan-mismatch' // the licence names another plan than the customer's
  | 'plan-not-covered' // the plan is suspended or ended
  | 'features-beyond-plan'
  | 'limits-beyond-plan'
  | 'hosted-machine-not-ours'
  | 'licence-key-dates' // not inside the licence key certificate's dates
  // commands
  | 'command-malformed'
  | 'command-unknown' // not on the closed list
  | 'command-too-long' // over 10 minutes
  | 'command-dates' // not issued now, or ends before it starts
  | 'command-install' // an install command without its install, or a machine command with one
  | 'command-actor'
  | 'fleet-cap' // the hourly cap for the whole fleet
  | 'customer-cap' // the hourly cap for one customer
  | 'customer-mismatch' // the install is bound to another customer
  | 'command-replayed' // a command id the signer already signed
  | 'request-too-large'
  // second approval
  | 'approval-needed'
  | 'approvals-off' // no approver is registered: these requests stay off
  | 'approval-bad'
  | 'approval-replayed'
  | 'approval-self' // the approver is the one who asked
  // ID tokens
  | 'client-unknown'
  | 'id-token-claims'
  | 'id-token-rate'
  // escrow
  | 'escrow-purpose'
  | 'escrow-no-command' // no matching command the signer signed for it
  | 'escrow-machine-not-ours'
  | 'escrow-bad-blob'
  | 'escrow-replayed'
  // inputs from the API that change what the signer believes
  | 'plan-event-bad'
  | 'plan-event-old'
  | 'machine-malformed'
  | 'machine-exists' // a machine already on the list (a key change is a rotation, not an add)
  | 'machine-not-approved' // added without a second approval: no hosted licence, no escrow
  | 'client-malformed'
  // the signer itself
  | 'key-unusable' // a key's certificate does not check, is not in its dates or is revoked
  | 'log-failed' // the entry could not be written, so nothing is signed
  | 'log-unshipped'; // entries have waited too long to go to object storage

export type Outcome<T> = { ok: true; value: T } | { ok: false; reason: Refusal; message: string };

export function done<T>(value: T): Outcome<T> {
  return { ok: true, value };
}

export function no<T = never>(reason: Refusal, message: string): Outcome<T> {
  return { ok: false, reason, message };
}
