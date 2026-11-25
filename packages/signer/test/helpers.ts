import { sign } from 'node:crypto';
import {
  canonicalize,
  encode,
  newKeyPair,
  signCertificate,
  type CertificateBody,
  type KeyPair,
  type Purpose,
  type Trust,
} from '@mmorpg/licence';
import { signedBytes } from '../src/bytes.js';
import { memoryLogKey, memorySlot, newEs256Pair } from '../src/keys.js';
import { planLabel, type PlanBody } from '../src/plans.js';
import { memoryEscrowKey, newX25519Pair, seal } from '../src/seal.js';
import { Signer, escrowAad, type CommandRequest, type SignerConfig } from '../src/signer.js';
import { MemoryEntryStore, MemoryObjectStore } from '../src/store.js';
import { TestAuthenticator } from '../src/testing.js';

/** Test keys only, made fresh here. */
export const START = new Date('2026-11-10T00:00:00Z');

export class Clock {
  constructor(public now = new Date(START)) {}
  readonly read = () => new Date(this.now);
  advance(ms: number) {
    this.now = new Date(this.now.getTime() + ms);
  }
}

export function iso(date: Date): string {
  return date.toISOString().slice(0, 19) + 'Z';
}

export function certificate(
  root: KeyPair,
  purpose: Purpose,
  keyId: string,
  publicKey: string,
  overrides: Partial<CertificateBody> = {},
) {
  return signCertificate(root.privateKey, {
    v: 1,
    keyId,
    purpose,
    alg: purpose === 'oidc' ? 'ES256' : 'Ed25519',
    publicKey,
    notBefore: '2026-11-01T00:00:00Z',
    notAfter: '2027-01-30T00:00:00Z',
    ...overrides,
  });
}

export async function build(
  options: {
    approvers?: TestAuthenticator[];
    limits?: SignerConfig['limits'];
    clock?: Clock;
    entries?: MemoryEntryStore;
    remote?: MemoryObjectStore;
    root?: KeyPair;
    licenceNotAfter?: string;
  } = {},
) {
  const root = options.root ?? newKeyPair();
  const clock = options.clock ?? new Clock();
  const licence = newKeyPair();
  const command = newKeyPair();
  const oidc = newEs256Pair();
  const log = memoryLogKey();
  const planSource = newKeyPair();
  // With approvers, a second registered staff member always co-signs (the label of the requester never decides).
  const cosign = new TestAuthenticator('staff:s_cosign');
  const entries = options.entries ?? new MemoryEntryStore();
  const remote = options.remote ?? new MemoryObjectStore();
  const escrow = memoryEscrowKey();
  const refusals: { what: string; reason: string }[] = [];
  const trust: Trust = { root: root.publicKey, revocations: null };
  const config: SignerConfig = {
    trust,
    keys: {
      licence: memorySlot(
        licence.privateKey,
        certificate(
          root,
          'licence',
          'lic-2026-11',
          licence.publicKey,
          options.licenceNotAfter ? { notAfter: options.licenceNotAfter } : {},
        ),
      ),
      command: memorySlot(
        command.privateKey,
        certificate(root, 'command', 'cmd-2026-11', command.publicKey),
      ),
      oidc: memorySlot(
        oidc.privateKey,
        certificate(root, 'oidc', 'oidc-2026-11', oidc.publicKey),
        'ES256',
      ),
      log,
    },
    escrow,
    entries,
    remote,
    planSources: [{ id: 'billing', publicKey: planSource.publicKey }],
    ...(options.approvers
      ? {
          approvals: {
            rpId: 'staff.hub.test',
            origins: ['https://staff.hub.test'],
            approvers: [...options.approvers, cosign].map((a) => a.approver),
          },
        }
      : {}),
    oidc: { issuer: 'https://hub.test' },
    clock: clock.read,
    shipEveryMs: 0,
    ...(options.limits ? { limits: options.limits } : {}),
    onRefusal: (event) => refusals.push({ what: event.what, reason: event.reason }),
  };
  const signer = await Signer.open(config);
  return {
    signer,
    config,
    clock,
    root,
    trust,
    planSource,
    entries,
    remote,
    escrow,
    refusals,
    oidc,
    licence,
    command,
    log,
    cosign,
  };
}

export type World = Awaited<ReturnType<typeof build>>;

export function planEvent(w: World, overrides: Partial<PlanBody> = {}) {
  const body: PlanBody = {
    v: 1,
    customer: 'c_1',
    plan: 'suite',
    state: 'active',
    coverEnd: '2026-12-10T00:00:00Z',
    features: ['live', 'editor', 'updates', 'hubSignIn'],
    limits: { playersOnline: 500 },
    number: 1,
    issuedAt: '2026-11-09T00:00:00Z',
    ...overrides,
  };
  return {
    body,
    signature: encode(
      sign(null, signedBytes(planLabel, canonicalize(body)), w.planSource.privateKey),
    ),
    source: 'billing',
  };
}

export async function withPlan(w: World, overrides: Partial<PlanBody> = {}) {
  const result = await w.signer.acceptPlan(planEvent(w, overrides));
  if (!result.ok) throw new Error(result.message);
}

export function licenceRequest(w: World, overrides: Record<string, unknown> = {}) {
  const now = w.clock.now;
  return {
    v: 1 as const,
    licence: 'l_1',
    customer: 'c_1',
    customerName: 'Example Games',
    plan: 'suite',
    install: 'i_1',
    database: '7301234567890123456',
    machine: 'm_1',
    role: 'live' as const,
    hosted: false,
    features: ['live', 'editor'],
    limits: { playersOnline: 500 },
    nonce: 'n_1',
    issuedAt: iso(now),
    renewAfter: iso(new Date(now.getTime() + 86_400_000)),
    expiresAt: iso(new Date(now.getTime() + 14 * 86_400_000)),
    ...overrides,
  };
}

export function commandRequest(
  w: World,
  overrides: Record<string, unknown> = {},
  customer = 'c_1',
): CommandRequest {
  const now = w.clock.now;
  return {
    customer,
    body: {
      v: 1,
      id: `cmd_${Math.random().toString(36).slice(2)}`,
      machine: 'm_1',
      install: 'i_1',
      cmd: 'install.restart',
      args: { countdownSeconds: 60 },
      actor: 'person:p_1',
      audit: 'a_1',
      issuedAt: iso(now),
      expiresAt: iso(new Date(now.getTime() + 2 * 60_000)),
      ...overrides,
    } as CommandRequest['body'],
  };
}

export async function addMachine(
  w: World,
  id = 'm_1',
  staff?: TestAuthenticator,
  role?: 'host' | 'spare',
) {
  const pair = newX25519Pair();
  const request = {
    machine: id,
    x25519: pair.publicKey,
    actor: 'system:enrol',
    requestedAt: iso(w.clock.now),
    ...(role ? { role } : {}),
  };
  const challenge = w.signer.machineChallenge(request) as Buffer;
  const result = await w.signer.addMachine(
    staff
      ? {
          ...request,
          approval: staff.assert(challenge),
          requesterApproval: w.cosign.assert(challenge),
        }
      : request,
  );
  if (!result.ok) throw new Error(result.message);
  return pair;
}

export { seal, escrowAad };
