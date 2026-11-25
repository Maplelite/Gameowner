import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { canonicalize, decode, encode } from '@mmorpg/licence';
import { signedBytes } from './bytes.js';
import { done, no, type Outcome } from './result.js';

/**
 * The second staff approval (hub.md 5.5): a WebAuthn assertion over the hash of what is being
 * approved. The signer checks it itself, so a broken-into API cannot make one up. Real staff
 * keys come with H7g; until then production registers no approver, and everything that needs
 * an approval stays refused (`approvals-off`). The tests use a test authenticator.
 */
export interface Approver {
  /** The staff account's id. */
  staff: string;
  credentialId: string;
  /** The credential's P-256 public key (SPKI, base64url). */
  publicKey: string;
}

export interface ApprovalConfig {
  /** The staff console's relying party id (its domain). */
  rpId: string;
  /** The origins the console is served from. */
  origins: string[];
  approvers: Approver[];
}

/** What the staff console sends back from `navigator.credentials.get`, each part as base64url. */
export interface Approval {
  staff: string;
  credentialId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
}

/**
 * What an approval is over. One command: the same digest the command is signed over (its type
 * label and canonical JSON). The other kinds have their own labels, so an approval for one kind
 * is never good for another.
 */
export type ApprovalKind = 'command' | 'batch' | 'escrow' | 'machine' | 'machine-approve';

const approvalLabels: Record<Exclude<ApprovalKind, 'command'>, string> = {
  batch: 'kc-approval-batch-1',
  escrow: 'kc-approval-escrow-1',
  machine: 'kc-approval-machine-1',
  'machine-approve': 'kc-approval-machine-approve-1',
};

/** The 32 bytes the approver signs (the WebAuthn challenge). */
export function approvalChallenge(
  kind: ApprovalKind,
  label: string | null,
  value: unknown,
): Buffer {
  const text = canonicalize(value);
  const bytes =
    kind === 'command' ? signedBytes(label ?? '', text) : signedBytes(approvalLabels[kind], text);
  return createHash('sha256').update(bytes).digest();
}

/** Credentials' last signature counts, so an assertion is good once. */
export type SignCounts = Map<string, number>;

const flagUserPresent = 0x01;
const flagUserVerified = 0x04;

export interface ApprovalUsed {
  staff: string;
  credentialId: string;
  signCount: number;
  /** SHA-256 of the whole assertion: kept in the log, so one is good once even at count 0. */
  assertion: string;
}

const approvalShape = z
  .object({
    staff: z.string().max(200),
    credentialId: z.string().max(1024),
    authenticatorData: z.string().max(4096),
    clientDataJSON: z.string().max(8192),
    signature: z.string().max(1024),
  })
  .strict();

/**
 * The assertions already used. Synced passkeys always report a count of 0, so the count alone
 * cannot tell a replay: the hash of the assertion can.
 */
export type UsedAssertions = Set<string>;

export function checkApproval(
  config: ApprovalConfig | undefined,
  approval: Approval | undefined,
  challenge: Buffer,
  requester: string | readonly string[],
  counts: SignCounts,
  used: UsedAssertions = new Set(),
): Outcome<ApprovalUsed> {
  if (!config || config.approvers.length === 0) {
    return no('approvals-off', 'no second approval is possible yet, so this stays off');
  }
  if (!approval) return no('approval-needed', 'this needs a second staff approval');
  try {
    return check(config, approval, challenge, requester, counts, used);
  } catch {
    return no('approval-bad', 'the assertion is not well formed');
  }
}

function check(
  config: ApprovalConfig,
  approval: Approval,
  challenge: Buffer,
  requester: string | readonly string[],
  counts: SignCounts,
  used: UsedAssertions,
): Outcome<ApprovalUsed> {
  if (!approvalShape.safeParse(approval).success) {
    return no('approval-bad', 'the assertion is not well formed');
  }
  const approver = config.approvers.find(
    (a) => a.staff === approval.staff && a.credentialId === approval.credentialId,
  );
  if (!approver) return no('approval-bad', 'the approver is not a registered staff credential');
  const requesters = typeof requester === 'string' ? [requester] : requester;
  if (requesters.some((r) => sameStaff(r, approver.staff))) {
    return no('approval-self', 'the one who asked cannot approve it');
  }
  const authData = decode(approval.authenticatorData);
  const clientData = decode(approval.clientDataJSON);
  const signature = decode(approval.signature);
  if (!authData || !clientData || !signature || authData.length < 37) {
    return no('approval-bad', 'the assertion is not well formed');
  }
  let client: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    client = JSON.parse(clientData.toString('utf8')) as typeof client;
  } catch {
    return no('approval-bad', 'the client data is not JSON');
  }
  if (client.type !== 'webauthn.get') return no('approval-bad', 'not a sign-in assertion');
  if (client.challenge !== encode(challenge)) {
    return no('approval-bad', 'the assertion is over something else');
  }
  if (typeof client.origin !== 'string' || !config.origins.includes(client.origin)) {
    return no('approval-bad', 'the assertion is from another origin');
  }
  if (client.crossOrigin === true) return no('approval-bad', 'a cross-origin assertion');
  const rpIdHash = createHash('sha256').update(config.rpId).digest();
  if (!authData.subarray(0, 32).equals(rpIdHash)) {
    return no('approval-bad', 'the assertion is for another relying party');
  }
  const flags = authData[32] ?? 0;
  if ((flags & flagUserPresent) === 0 || (flags & flagUserVerified) === 0) {
    return no('approval-bad', 'the key was not touched and unlocked');
  }
  const signCount = authData.readUInt32BE(33);
  let publicKey;
  try {
    publicKey = createPublicKey({
      key: decode(approver.publicKey) ?? Buffer.alloc(0),
      format: 'der',
      type: 'spki',
    });
  } catch {
    return no('approval-bad', 'the credential key is unusable');
  }
  const signed = Buffer.concat([authData, createHash('sha256').update(clientData).digest()]);
  if (!verify('sha256', signed, publicKey, signature)) {
    return no('approval-bad', 'the approver signature does not check');
  }
  const assertion = createHash('sha256')
    .update(Buffer.concat([authData, clientData, signature]))
    .digest('hex');
  const last = counts.get(approver.credentialId) ?? 0;
  // A counter that rises is the check. A credential that has never reported one (synced
  // passkeys stay at 0) is held to the hash of each assertion instead.
  if (used.has(assertion) || signCount < last || (signCount === last && signCount > 0)) {
    return no('approval-replayed', 'this assertion was already used');
  }
  return done({ staff: approver.staff, credentialId: approver.credentialId, signCount, assertion });
}

function sameStaff(requester: string, staff: string): boolean {
  const strip = (text: string) => text.replace(/^(staff|person):/, '');
  return strip(requester) === strip(staff);
}

/**
 * The approval of a request, and a second staff assertion over the same hash. The requester
 * named in a request is the API's word, so the label never decides how many signatures are
 * needed: two distinct registered staff assertions are always asked for. When the requester
 * names a staff member, the second must be that member's own (a staff member who asks also
 * signs); otherwise it is any other registered staff member than the first, and not the one
 * the label names.
 */
export function checkApprovals(
  config: ApprovalConfig | undefined,
  approval: Approval | undefined,
  requesterApproval: Approval | undefined,
  challenge: Buffer,
  requesters: readonly string[],
  counts: SignCounts,
  used: UsedAssertions,
): Outcome<{ approval: ApprovalUsed; requesterApproval: ApprovalUsed }> {
  const first = checkApproval(config, approval, challenge, requesters, counts, used);
  if (!first.ok) return first;
  const staff = [...new Set(requesters.filter((r) => r.startsWith('staff:')))];
  if (staff.length > 1) {
    return no('approval-bad', 'one staff member asks at a time for an approval');
  }
  if (!requesterApproval) {
    return no('approval-needed', 'a second staff member also signs the same request');
  }
  // A staff requester may sign for themselves; any other label may not name the second signer.
  const second = checkApproval(
    config,
    requesterApproval,
    challenge,
    staff.length === 0 ? requesters : [],
    counts,
    used,
  );
  if (!second.ok) return second;
  if (staff.length === 1 && !sameStaff(staff[0] as string, second.value.staff)) {
    return no('approval-bad', 'the requester signature is from another staff member');
  }
  if (second.value.staff === first.value.staff) {
    return no('approval-bad', 'the two signatures must come from two staff members');
  }
  return done({ approval: first.value, requesterApproval: second.value });
}
