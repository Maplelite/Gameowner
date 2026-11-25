import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  acceptRevocations,
  canonicalize,
  encode,
  isoDate,
  labels,
  licenceBody,
  commandBody,
  time,
  verifyCommand,
  verifyLicence,
  maxLicenceMs,
  maxCommandMs,
  type CommandBody,
  type LicenceBody,
  type RevocationBody,
  type Signed,
  type Trust,
} from '@mmorpg/licence';
import {
  approvalChallenge,
  checkApprovals,
  type Approval,
  type ApprovalConfig,
  type ApprovalUsed,
  type SignCounts,
  type UsedAssertions,
} from './approval.js';
import { signedBytes } from './bytes.js';
import { commandList, isAutomaticPurge, isDestructive, isPurge } from './commands.js';
import {
  certificateProblem,
  es256PublicKey,
  selfTest,
  type KeySlot,
  type LogKeySlot,
} from './keys.js';
import {
  checkEntries,
  checkRemoteLog,
  entryHash,
  entrySignedBytes,
  remoteName,
  remotePrefix,
  SignerLog,
  type Head,
  type LogCheck,
  type LogEntry,
  type LogKind,
} from './log.js';
import { PlanBook, type BillingConfig, type PlanBody, type PlanSource } from './plans.js';
import { done, no, type Outcome, type Refusal } from './result.js';
import { seal, type EscrowKey, type SealedBox } from './seal.js';
import type { EntryStore, ObjectStore } from './store.js';
import { x25519PublicKey } from './seal.js';

const hour = 3_600_000;
const day = 24 * hour;

/**
 * The numbers the signer holds the API to. The defaults are the design's (hub.md 5.5); a
 * configured value may only tighten them, and `open` refuses one that loosens a rule.
 */
export interface Limits {
  /** Licence: at most this long (hub.md 5.5). */
  licenceMs: number;
  /** Licence: at most this long past the plan's cover. */
  coverGraceMs: number;
  /** Commands live at most this long. */
  commandMs: number;
  /** Destructive commands per hour: the whole fleet, and one customer. */
  destructiveFleetPerHour: number;
  destructiveCustomerPerHour: number;
  /** Purges the retention job runs at the end of a kept time, per hour. */
  automaticPurgeFleetPerHour: number;
  automaticPurgeCustomerPerHour: number;
  /** An automatic purge only for an install deleted at least this long ago. */
  keptMs: number;
  /** More commands than this in one call, or more than one destructive, is a bulk action. */
  bulkOver: number;
  /** Escrow openings per hour. */
  escrowFleetPerHour: number;
  escrowCustomerPerHour: number;
  /** How old the command an escrow opening points to may be. */
  escrowCommandMs: number;
  /** ID tokens per minute: for one client, and the fleet. */
  idTokensPerClientPerMinute: number;
  idTokensFleetPerMinute: number;
  /** An ID token lives at most this long. */
  idTokenMs: number;
  /** Machines and clients added per hour (the API tells the signer about them). */
  machinesPerHour: number;
  clientsPerHour: number;
  /** How far a request's own clock may be from the signer's. */
  skewMs: number;
  /** Log entries not yet in object storage for longer than this stop all signing. */
  unshippedMs: number;
  /** How long the log objects are locked. */
  logRetentionMs: number;
}

export const defaultLimits: Limits = {
  licenceMs: maxLicenceMs,
  coverGraceMs: 3 * day,
  commandMs: maxCommandMs,
  destructiveFleetPerHour: 30,
  destructiveCustomerPerHour: 5,
  automaticPurgeFleetPerHour: 10,
  automaticPurgeCustomerPerHour: 2,
  keptMs: 7 * day,
  bulkOver: 5,
  escrowFleetPerHour: 10,
  escrowCustomerPerHour: 2,
  escrowCommandMs: 30 * 60_000,
  idTokensPerClientPerMinute: 60,
  idTokensFleetPerMinute: 600,
  idTokenMs: 10 * 60_000,
  machinesPerHour: 5,
  clientsPerHour: 60,
  skewMs: 60_000,
  unshippedMs: 2 * 60_000,
  logRetentionMs: 2 * 365 * day,
};

/** Limits where a configured value must be at least the default; for all others, at most. */
const atLeast = new Set<keyof Limits>(['keptMs', 'logRetentionMs']);

function tightened(given: Partial<Limits> | undefined): Limits {
  const out: Limits = { ...defaultLimits };
  for (const [name, value] of Object.entries(given ?? {})) {
    if (!Object.hasOwn(defaultLimits, name)) throw new Error(`${name} is not a signer limit`);
    const key = name as keyof Limits;
    if (value === undefined) continue;
    const fixed = defaultLimits[key];
    const ok =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      (atLeast.has(key) ? value >= fixed : value <= fixed);
    if (!ok)
      throw new Error(`limit ${name} may only be tightened (the design's value is ${fixed})`);
    out[key] = value;
  }
  return out;
}

export interface SignerConfig {
  /** The root's public key (a constant of the build) and the highest revocation list. */
  trust: Trust;
  keys: { licence: KeySlot; command: KeySlot; oidc: KeySlot; log: LogKeySlot };
  escrow: EscrowKey;
  /** The signer's own disk. */
  entries: EntryStore;
  /** Object storage under lock, at another company. */
  remote: ObjectStore;
  planSources: PlanSource[];
  /** The billing provider's webhook, checked by the signer itself (plans from `acceptBillingEvent`). */
  billing?: BillingConfig;
  /** Without approvers, everything that needs a second approval stays refused. */
  approvals?: ApprovalConfig;
  oidc: { issuer: string };
  clock?: () => Date;
  /** Limits may only be tightened (see `Limits`); a looser value stops `open`. */
  limits?: Partial<Limits>;
  /** How often the signer sends its log to object storage by itself (default 30 s; 0 turns it off). */
  shipEveryMs?: number;
  /** Called for every refusal: the hub alerts on a run of them. */
  onRefusal?: (event: { what: string; reason: Refusal; message: string }) => void;
  /** Called when the timer's log shipping fails (a fork above all): the hub alerts on it. */
  onShipError?: (error: unknown) => void;
}

// ---------------------------------------------------------------- requests

const licenceRequest = licenceBody.omit({ keyId: true }).extend({ keyId: z.string().optional() });
export type LicenceRequest = Omit<LicenceBody, 'keyId'> & { keyId?: string };

const commandRequestBody = commandBody
  .omit({ keyId: true })
  .extend({ keyId: z.string().optional() });
export type CommandRequestBody = Omit<CommandBody, 'keyId'> & { keyId?: string };

export interface CommandRequest {
  /** The customer the command is for: the caps count per customer. */
  customer: string;
  body: CommandRequestBody;
}

export interface IdTokenRequest {
  client: string;
  claims: Record<string, unknown>;
}

export type EscrowPurpose = 'move' | 'rebuild' | 'restore-test';
export type EscrowKind = 'backup-key' | 'secrets-key';

export interface EscrowRequest {
  customer: string;
  install: string;
  /** The machine to reseal to. It must be one of ours, and the command's machine. */
  machine: string;
  purpose: EscrowPurpose;
  kind: EscrowKind;
  /** The id of the command the signer signed for this move, rebuild or restore test. */
  command: string;
  /** The key as the agent sealed it to the escrow key. */
  sealed: SealedBox;
  actor: string;
  requestedAt: string;
  approval?: Approval;
  /** When the requester is a staff member, that member's own assertion over the same hash. */
  requesterApproval?: Approval;
}

export interface MachineRequest {
  machine: string;
  /** The machine's X25519 key, which escrowed keys are resealed to. */
  x25519: string;
  actor: string;
  requestedAt: string;
  /** `spare` is the region's spare machine, the only one the automatic restore test may go to (default `host`). */
  role?: MachineRole;
  approval?: Approval;
  requesterApproval?: Approval;
}

export type MachineRole = 'host' | 'spare';

const machineRequestShape = z
  .object({
    machine: z.string().min(1).max(200),
    x25519: z.string().min(1).max(200),
    actor: z.string().min(1).max(200),
    requestedAt: isoDate,
    role: z.enum(['host', 'spare']).optional(),
    approval: z.unknown().optional(),
    requesterApproval: z.unknown().optional(),
  })
  .strict();

const escrowRequestShape = z
  .object({
    customer: z.string().min(1).max(200),
    install: z.string().min(1).max(200),
    machine: z.string().min(1).max(200),
    purpose: z.enum(['move', 'rebuild', 'restore-test']),
    kind: z.enum(['backup-key', 'secrets-key']),
    command: z.string().min(1).max(200),
    sealed: z.unknown(),
    actor: z.string().min(1).max(200),
    requestedAt: isoDate,
    approval: z.unknown().optional(),
    requesterApproval: z.unknown().optional(),
  })
  .strict();

/** Each purpose is tied to the command that starts it. */
const escrowCommands: Record<EscrowPurpose, string> = {
  move: 'install.move-in',
  rebuild: 'install.create',
  'restore-test': 'backup.verify',
};

export const restoreTestActor = 'system:restore-test';

export function escrowAad(install: string, kind: EscrowKind): string {
  return `kc-escrow-1|${install}|${kind}`;
}

export function resealedAad(machine: string, install: string, kind: EscrowKind): string {
  return `kc-resealed-1|${machine}|${install}|${kind}`;
}

type Category = 'destructive' | 'auto-purge' | 'escrow' | 'machine' | 'client';

interface Recent {
  at: number;
  category: Category;
  customer: string;
}

interface Issued {
  cmd: string;
  install: string | undefined;
  machine: string;
  at: number;
  purge: boolean;
}

/** Requests are small; a very large one is refused before anything is parsed or signed. */
function tooLarge(value: unknown): boolean {
  try {
    return JSON.stringify(value).length > 65_536;
  } catch {
    return true;
  }
}

function digestOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function b64(json: unknown): string {
  return encode(Buffer.from(JSON.stringify(json)));
}

export class Signer {
  private readonly limits: Limits;
  private readonly clock: () => Date;
  private readonly plans: PlanBook;
  private readonly machines = new Map<
    string,
    { x25519: string; approved: boolean; role: MachineRole }
  >();
  /** The customer each install belongs to, bound by the first licence or command the signer signs for it. */
  private readonly bindings = new Map<string, string>();
  private readonly usedAssertions: UsedAssertions = new Set();
  private readonly clients = new Set<string>();
  private readonly counts: SignCounts = new Map();
  private recent: Recent[] = [];
  private readonly issued = new Map<string, Issued>();
  /** Every command id ever signed: never pruned, so an id is signed once. */
  private readonly signedIds = new Set<string>();
  /** When each install last had an automatic restore test key opened. */
  private readonly lastAutoRestore = new Map<string, number>();
  private readonly escrowUsed = new Set<string>();
  private readonly deletedAt = new Map<string, number>();
  /** The latest expiry of a licence signed for an install and machine: it may still be running until then. */
  private readonly licenceEnd = new Map<string, number>();
  private readonly tokenTimes: { at: number; client: string }[] = [];
  private trust: Trust;
  private queue: Promise<unknown> = Promise.resolve();
  private shipping = false;
  private timer: ReturnType<typeof setInterval> | undefined;

  private constructor(
    private readonly config: SignerConfig,
    private readonly log: SignerLog,
  ) {
    this.limits = tightened(config.limits);
    this.clock = config.clock ?? (() => new Date());
    this.plans = new PlanBook(config.planSources, config.billing);
    this.trust = config.trust;
  }

  /**
   * Starts the signer. It refuses to start (throws) when a key's certificate does not check or
   * a key does not match its certificate, when its own log does not check, when its disk and
   * object storage disagree, or when object storage cannot be read: it will not guess where
   * the log ends and begin a second one.
   */
  static async open(config: SignerConfig): Promise<Signer> {
    const now = (config.clock ?? (() => new Date()))();
    tightened(config.limits);
    const certified = (['licence', 'command', 'oidc'] as const).map(
      (purpose) => config.keys[purpose].certificate.body.publicKey,
    );
    if (new Set([...certified, config.keys.log.publicKey]).size !== certified.length + 1) {
      throw new Error('the licence, command, ID token and log keys must be four different keys');
    }
    for (const approver of config.approvals?.approvers ?? []) {
      if (!es256PublicKey(approver.publicKey)) {
        throw new Error(`the key of approver ${approver.staff} is not a P-256 key`);
      }
    }
    for (const purpose of ['licence', 'command', 'oidc'] as const) {
      const slot = config.keys[purpose];
      const problem = certificateProblem(slot.certificate, purpose, config.trust, now);
      if (problem) throw new Error(`the ${purpose} key cannot be used: ${problem}`);
      if (!(await selfTest(slot, purpose))) {
        throw new Error(`the ${purpose} key does not match its certificate`);
      }
    }
    if (!x25519PublicKey(config.escrow.publicKey)) throw new Error('the escrow key is unusable');

    const logKey = config.keys.log.publicKey;
    let local = config.entries.readAll();
    const localCheck = checkEntries(local, logKey);
    if (!localCheck.ok)
      throw new Error(`the signer's own log does not check: ${localCheck.message}`);
    const remote = await Signer.readRemote(config.remote, logKey);
    if (remote.length > local.length) {
      // The disk lost its tail (or was replaced): take the entries storage holds.
      for (let i = 0; i < local.length; i += 1) {
        if (entryHash(local[i] as LogEntry) !== entryHash(remote[i] as LogEntry)) {
          throw new Error('the signer log on disk and in storage have forked');
        }
      }
      for (const entry of remote.slice(local.length)) config.entries.append(entry);
      local = config.entries.readAll();
    } else {
      for (let i = 0; i < remote.length; i += 1) {
        if (entryHash(local[i] as LogEntry) !== entryHash(remote[i] as LogEntry)) {
          throw new Error('the signer log on disk and in storage have forked');
        }
      }
    }
    const log = new SignerLog(local, config.entries);
    log.shipped = remote.length;
    const signer = new Signer(config, log);
    for (const entry of local) signer.replay(entry);
    await signer.run(async () => {
      await signer.record('started', {
        keys: {
          licence: config.keys.licence.certificate.body.keyId,
          command: config.keys.command.certificate.body.keyId,
          oidc: config.keys.oidc.certificate.body.keyId,
        },
        escrow: encode(createHash('sha256').update(config.escrow.publicKey).digest()),
      });
    });
    const every = config.shipEveryMs ?? 30_000;
    if (every > 0) {
      signer.timer = setInterval(() => {
        signer.shipLog().catch((error: unknown) => {
          if (config.onShipError) config.onShipError(error);
          else {
            config.onRefusal?.({
              what: 'log shipping',
              reason: 'log-unshipped',
              message: error instanceof Error ? error.message : String(error),
            });
          }
        });
      }, every);
      signer.timer.unref();
    }
    return signer;
  }

  /** Stops the signer's own log shipping. */
  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private static async readRemote(store: ObjectStore, logKey: string): Promise<LogEntry[]> {
    const names = await store.list(remotePrefix);
    const entries: LogEntry[] = [];
    for (const name of names) {
      const text = await store.get(name);
      if (text === null) throw new Error(`${name} vanished from storage`);
      entries.push(JSON.parse(text) as LogEntry);
    }
    const checked = checkEntries(entries, logKey);
    if (!checked.ok) throw new Error(`the log in storage does not check: ${checked.message}`);
    return entries;
  }

  /** The head of the signer's log: seq and hash of the last entry. */
  get head(): Head | null {
    return this.log.head;
  }

  /** The log key's public key: what the daily check and the auditors pin. */
  get logPublicKey(): string {
    return this.config.keys.log.publicKey;
  }

  get entries(): readonly LogEntry[] {
    return this.log.entries;
  }

  // ------------------------------------------------------------ plumbing

  /** Everything that signs or changes state runs one at a time, so the log chain has one writer. */
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private refuse<T>(what: string, reason: Refusal, message: string): Outcome<T> {
    this.config.onRefusal?.({ what, reason, message });
    return no(reason, message);
  }

  /** Signs the entry with the log key and writes it to disk. Throws when the disk fails. */
  private async record(kind: LogKind, data: Record<string, unknown>): Promise<LogEntry> {
    // Entries are plain JSON: a member that is undefined is left out (canonical JSON refuses it).
    const body = this.log.nextBody(kind, this.clock(), JSON.parse(JSON.stringify(data)));
    const signature = await this.config.keys.log.sign(entrySignedBytes(body));
    const entry: LogEntry = { body, signature };
    this.log.commit(entry);
    this.replay(entry);
    return entry;
  }

  /** What the signer remembers from an entry: it rebuilds the same from the log at start. */
  private replay(entry: LogEntry): void {
    const { kind, data, at } = entry.body;
    const when = Date.parse(at);
    switch (kind) {
      case 'plan':
        this.plans.restore(data.plan as PlanBody);
        if (typeof data.eventId === 'string') this.plans.noteEvent(data.eventId);
        break;
      case 'revocations': {
        const taken = acceptRevocations(data.list, this.trust, this.trust.revocations);
        if (taken.ok) this.trust = { ...this.trust, revocations: taken.value };
        break;
      }
      case 'machine-added':
        if (!this.machines.has(data.machine as string)) {
          this.machines.set(data.machine as string, {
            x25519: data.x25519 as string,
            approved: data.approval !== undefined,
            role: data.role === 'spare' ? 'spare' : 'host',
          });
        }
        this.recent.push({ at: when, category: 'machine', customer: '' });
        break;
      case 'machine-approved': {
        const machine = this.machines.get(data.machine as string);
        if (machine) {
          machine.approved = true;
          machine.role = data.role === 'spare' ? 'spare' : 'host';
        }
        this.recent.push({ at: when, category: 'machine', customer: '' });
        break;
      }
      case 'client-added':
        this.clients.add(data.client as string);
        this.recent.push({ at: when, category: 'client', customer: '' });
        break;
      case 'command': {
        if (data.install && data.customer && !this.bindings.has(data.install as string)) {
          this.bindings.set(data.install as string, data.customer as string);
        }
        this.signedIds.add(data.id as string);
        this.issued.set(data.id as string, {
          cmd: data.cmd as string,
          install: data.install as string | undefined,
          machine: data.machine as string,
          at: when,
          purge: data.purge === true,
        });
        if (data.category) {
          this.recent.push({
            at: when,
            category: data.category as Category,
            customer: data.customer as string,
          });
        }
        if (data.install) {
          // Deleted (and kept) is per install and machine; a command that makes it live again clears it.
          // Any other command for it shows the install is in use: only a delete leaves it deleted.
          const key = `${data.install as string}|${data.machine as string}`;
          if (data.cmd === 'install.delete') {
            if (data.purge !== true) this.deletedAt.set(key, when);
          } else this.deletedAt.delete(key);
        }
        this.noteApproval(data.approval);
        this.noteApproval(data.requesterApproval);
        break;
      }
      case 'licence':
        if (data.install && data.customer && !this.bindings.has(data.install as string)) {
          this.bindings.set(data.install as string, data.customer as string);
        }
        // A licence for it shows the install is live, not deleted.
        if (data.install && data.machine) {
          const key = `${data.install as string}|${data.machine as string}`;
          this.deletedAt.delete(key);
          const end = Date.parse(data.expiresAt as string);
          if (Number.isFinite(end))
            this.licenceEnd.set(key, Math.max(this.licenceEnd.get(key) ?? 0, end));
        }
        break;
      case 'escrow-open':
        this.escrowUsed.add(`${data.command as string}|${data.keyKind as string}`);
        if (data.purpose === 'restore-test' && data.approval === undefined) {
          this.lastAutoRestore.set(data.install as string, when);
        }
        this.recent.push({ at: when, category: 'escrow', customer: data.customer as string });
        this.noteApproval(data.approval);
        this.noteApproval(data.requesterApproval);
        break;
      case 'id-token':
        this.tokenTimes.push({ at: when, client: data.client as string });
        break;
      default:
        break;
    }
    if (kind === 'machine-added' || kind === 'machine-approved') {
      this.noteApproval(data.approval);
      this.noteApproval(data.requesterApproval);
    }
    // Commands older than an escrow opening can use are of no more use here.
    if (kind === 'command') {
      for (const [id, issued] of this.issued) {
        if (when - issued.at > this.limits.escrowCommandMs) this.issued.delete(id);
      }
    }
    // Keep an hour of history and a minute of token times.
    const edge = this.clock().getTime() - hour;
    this.recent = this.recent.filter((r) => r.at > edge);
    while (this.tokenTimes.length > 0 && (this.tokenTimes[0]?.at ?? 0) < edge)
      this.tokenTimes.shift();
  }

  private noteApproval(approval: unknown): void {
    const a = approval as Partial<ApprovalUsed> | undefined;
    if (a?.credentialId && typeof a.signCount === 'number') {
      this.counts.set(a.credentialId, Math.max(this.counts.get(a.credentialId) ?? 0, a.signCount));
    }
    if (typeof a?.assertion === 'string') this.usedAssertions.add(a.assertion);
  }

  private count(category: Category, since: number, customer?: string): number {
    return this.recent.filter(
      (r) =>
        r.category === category &&
        r.at > since &&
        (customer === undefined || r.customer === customer),
    ).length;
  }

  private keyProblem(purpose: 'licence' | 'command' | 'oidc', at?: number): string | null {
    return certificateProblem(
      this.config.keys[purpose].certificate,
      purpose,
      this.trust,
      this.clock(),
      at,
    );
  }

  private unshippedProblem(): string | null {
    const since = this.log.unshippedSince();
    if (since && this.clock().getTime() - since.getTime() > this.limits.unshippedMs) {
      return 'log entries have not reached object storage in time, so nothing more is signed';
    }
    return null;
  }

  private near(date: string): boolean {
    return Math.abs(time(date) - this.clock().getTime()) <= this.limits.skewMs;
  }

  /** Takes a newer revocation list (signed by the root), logs it, and refuses its own revoked keys from then on, also after a restart. */
  acceptRevocations(input: unknown): Promise<Outcome<RevocationBody>> {
    return this.run(async () => {
      const checked = acceptRevocations(input, this.trust, this.trust.revocations);
      if (!checked.ok) return this.refuse('revocations', 'key-unusable', checked.message);
      // The list held already (to the letter, the check above refuses other contents): nothing to write.
      if (this.trust.revocations?.number === checked.value.number) return done(checked.value);
      // A list only tightens, so it is taken also while entries wait for object storage.
      try {
        await this.record('revocations', { list: input });
      } catch {
        return this.refuse('revocations', 'log-failed', 'the log could not be written');
      }
      return done(checked.value);
    });
  }

  // ------------------------------------------------------------ plans, machines, clients

  /** A plan event from a plan source (before billing, the staff approval key), checked here. */
  acceptPlan(input: unknown): Promise<Outcome<PlanBody>> {
    return this.run(async () => {
      const unshipped = this.unshippedProblem();
      if (unshipped) return this.refuse('plan', 'log-unshipped', unshipped);
      const checked = this.plans.accept(input);
      if (!checked.ok) return this.refuse('plan', checked.reason, checked.message);
      // The same event again changes nothing, so it writes nothing.
      if (this.plans.isHeld(checked.value)) return done(checked.value);
      const source = (input as { source: string }).source;
      try {
        await this.record('plan', { plan: checked.value, source });
      } catch {
        return this.refuse('plan', 'log-failed', 'the log could not be written');
      }
      return done(checked.value);
    });
  }

  /**
   * The billing provider's webhook as it arrived: the raw body and the signature header. The
   * signer checks the HMAC with the endpoint secret only it holds, the time, that the event id
   * is new, and the order; the plan's features and limits come from its own catalogue.
   */
  acceptBillingEvent(rawBody: string, signatureHeader: string): Promise<Outcome<PlanBody>> {
    return this.run(async () => {
      const unshipped = this.unshippedProblem();
      if (unshipped) return this.refuse('billing event', 'log-unshipped', unshipped);
      const checked = this.plans.acceptBilling(rawBody, signatureHeader, this.clock().getTime());
      if (!checked.ok) return this.refuse('billing event', checked.reason, checked.message);
      try {
        await this.record('plan', {
          plan: checked.value.plan,
          source: 'billing-webhook',
          eventId: checked.value.eventId,
        });
      } catch {
        return this.refuse('billing event', 'log-failed', 'the log could not be written');
      }
      return done(checked.value.plan);
    });
  }

  /**
   * Adds a machine to the list of ours, with the X25519 key escrowed keys are resealed to.
   * Once approvers are registered (H7g) this needs a second staff approval. Before that, it is
   * allowed but capped per hour and logged, so the enrolment chain (H7b) works, and such a
   * machine is **not trusted**: no hosted licence and no escrowed key goes to a machine that was
   * added without an approval. A machine already on the list cannot be added again (a new key is
   * a rotation, which is not built).
   */
  addMachine(request: MachineRequest): Promise<Outcome<{ machine: string }>> {
    return this.run(async () => {
      const what = `machine ${String((request as { machine?: unknown }).machine)}`;
      const shape = machineRequestShape.safeParse(request);
      if (!shape.success || !x25519PublicKey(request.x25519)) {
        return this.refuse(
          what,
          'machine-malformed',
          'a machine needs an id, an X25519 key and a time',
        );
      }
      const unshipped = this.unshippedProblem();
      if (unshipped) return this.refuse(what, 'log-unshipped', unshipped);
      if (!this.near(request.requestedAt)) {
        return this.refuse(what, 'machine-malformed', 'the request is not from now');
      }
      if (this.machines.has(request.machine)) {
        return this.refuse(what, 'machine-exists', 'this machine is on the list already');
      }
      let approved: { approval: ApprovalUsed; requesterApproval: ApprovalUsed } | undefined;
      if (this.config.approvals && this.config.approvals.approvers.length > 0) {
        const challenge = this.machineChallenge(request);
        if (!challenge) return this.refuse(what, 'machine-malformed', 'not a machine');
        const checked = checkApprovals(
          this.config.approvals,
          request.approval,
          request.requesterApproval,
          challenge,
          [request.actor],
          this.counts,
          this.usedAssertions,
        );
        if (!checked.ok) return this.refuse(what, checked.reason, checked.message);
        approved = checked.value;
      }
      const now = this.clock().getTime();
      if (this.count('machine', now - hour) >= this.limits.machinesPerHour) {
        return this.refuse(what, 'fleet-cap', 'too many machines added this hour');
      }
      try {
        await this.record('machine-added', {
          machine: request.machine,
          x25519: request.x25519,
          role: request.role ?? 'host',
          actor: request.actor,
          approval: approved?.approval,
          requesterApproval: approved?.requesterApproval,
        });
      } catch {
        return this.refuse(what, 'log-failed', 'the log could not be written');
      }
      return done({ machine: request.machine });
    });
  }

  /** The hash a staff member signs to approve adding a machine (or, with `approve`, approving one already on the list). */
  machineChallenge(request: MachineRequest, approve = false): Buffer | null {
    try {
      return approvalChallenge(approve ? 'machine-approve' : 'machine', null, {
        machine: request.machine,
        x25519: request.x25519,
        role: request.role ?? 'host',
        actor: request.actor,
        requestedAt: request.requestedAt,
      });
    } catch {
      return null;
    }
  }

  /**
   * Approves a machine enrolled before approvers existed (or added without an approval): two
   * staff assertions over its id, its X25519 key and its role. Logged, and replayed at start.
   */
  approveMachine(request: MachineRequest): Promise<Outcome<{ machine: string }>> {
    return this.run(async () => {
      const what = `approving machine ${String((request as { machine?: unknown }).machine)}`;
      const shape = machineRequestShape.safeParse(request);
      if (!shape.success) {
        return this.refuse(what, 'machine-malformed', 'a machine needs an id, a key and a time');
      }
      const unshipped = this.unshippedProblem();
      if (unshipped) return this.refuse(what, 'log-unshipped', unshipped);
      if (!this.near(request.requestedAt)) {
        return this.refuse(what, 'machine-malformed', 'the request is not from now');
      }
      const held = this.machines.get(request.machine);
      if (!held || held.x25519 !== request.x25519) {
        return this.refuse(
          what,
          'machine-malformed',
          'no such machine with this key is on the list',
        );
      }
      if (held.approved) {
        return this.refuse(what, 'machine-exists', 'this machine is approved already');
      }
      const challenge = this.machineChallenge(request, true);
      if (!challenge) return this.refuse(what, 'machine-malformed', 'not a machine');
      const checked = checkApprovals(
        this.config.approvals,
        request.approval,
        request.requesterApproval,
        challenge,
        [request.actor],
        this.counts,
        this.usedAssertions,
      );
      if (!checked.ok) return this.refuse(what, checked.reason, checked.message);
      if (this.count('machine', this.clock().getTime() - hour) >= this.limits.machinesPerHour) {
        return this.refuse(what, 'fleet-cap', 'too many machines added this hour');
      }
      try {
        await this.record('machine-approved', {
          machine: request.machine,
          x25519: request.x25519,
          role: request.role ?? 'host',
          actor: request.actor,
          approval: checked.value.approval,
          requesterApproval: checked.value.requesterApproval,
        });
      } catch {
        return this.refuse(what, 'log-failed', 'the log could not be written');
      }
      return done({ machine: request.machine });
    });
  }

  isOurMachine(machine: string): boolean {
    return this.machines.has(machine);
  }

  /** Is it on the list and was it added with a second approval (the only kind trusted)? */
  isApprovedMachine(machine: string): boolean {
    return this.machines.get(machine)?.approved === true;
  }

  /** Adds a sign-in client (one per install) to the list ID tokens may be made for. */
  addClient(client: string): Promise<Outcome<{ client: string }>> {
    return this.run(async () => {
      if (typeof client !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(client)) {
        return this.refuse('client', 'client-malformed', 'not a client id');
      }
      const unshipped = this.unshippedProblem();
      if (unshipped) return this.refuse('client', 'log-unshipped', unshipped);
      if (this.clients.has(client)) return done({ client });
      if (this.count('client', this.clock().getTime() - hour) >= this.limits.clientsPerHour) {
        return this.refuse('client', 'fleet-cap', 'too many clients added this hour');
      }
      try {
        await this.record('client-added', { client });
      } catch {
        return this.refuse('client', 'log-failed', 'the log could not be written');
      }
      return done({ client });
    });
  }

  // ------------------------------------------------------------ licences

  signLicence(request: LicenceRequest): Promise<Outcome<Signed<LicenceBody>>> {
    return this.run(() => this.doSignLicence(request));
  }

  private async doSignLicence(request: LicenceRequest): Promise<Outcome<Signed<LicenceBody>>> {
    const what = `licence ${(request as { licence?: string }).licence ?? '?'}`;
    const unshipped = this.unshippedProblem();
    if (unshipped) return this.refuse(what, 'log-unshipped', unshipped);
    if (tooLarge(request))
      return this.refuse(what, 'request-too-large', 'the request is too large');
    const parsed = licenceRequest.safeParse(request);
    if (!parsed.success) return this.refuse(what, 'licence-malformed', 'not a licence');
    if (Object.keys(parsed.data.limits).length > 50 || parsed.data.features.length > 100) {
      return this.refuse(what, 'licence-malformed', 'too many features or limits');
    }
    const slot = this.config.keys.licence;
    const keyId = slot.certificate.body.keyId;
    if (parsed.data.keyId !== undefined && parsed.data.keyId !== keyId) {
      return this.refuse(what, 'licence-malformed', 'the licence names another key');
    }
    const body: LicenceBody = { ...parsed.data, keyId };
    try {
      canonicalize(body);
    } catch {
      return this.refuse(what, 'licence-malformed', 'the licence holds text that cannot be signed');
    }
    const issuedAt = time(body.issuedAt);
    const expiresAt = time(body.expiresAt);
    const renewAfter = time(body.renewAfter);
    if (!this.near(body.issuedAt)) {
      return this.refuse(what, 'licence-dates', 'a licence is issued now, not before or later');
    }
    if (expiresAt <= issuedAt || renewAfter < issuedAt || renewAfter > expiresAt) {
      return this.refuse(what, 'licence-dates', 'the dates do not run in order');
    }
    if (expiresAt - issuedAt > this.limits.licenceMs) {
      return this.refuse(what, 'licence-too-long', 'a licence lasts at most 14 days');
    }
    const plan = this.plans.get(body.customer);
    if (!plan)
      return this.refuse(what, 'licence-no-plan', 'the signer holds no plan for this customer');
    if (plan.plan !== body.plan) {
      return this.refuse(
        what,
        'licence-plan-mismatch',
        'the licence names another plan than the customer has',
      );
    }
    if (plan.state !== 'active' && plan.state !== 'past-due') {
      return this.refuse(what, 'plan-not-covered', `the plan is ${plan.state}`);
    }
    if (expiresAt > time(plan.coverEnd) + this.limits.coverGraceMs) {
      return this.refuse(
        what,
        'licence-past-cover',
        "a licence ends at most 3 days after the plan's cover",
      );
    }
    const beyond = body.features.filter((feature) => !plan.features.includes(feature));
    if (beyond.length > 0) {
      return this.refuse(what, 'features-beyond-plan', `not in the plan: ${beyond.join(', ')}`);
    }
    // Every limit the plan has is in the licence, within the plan's value, and no other.
    for (const name of Object.keys(plan.limits)) {
      if (!Object.hasOwn(body.limits, name)) {
        return this.refuse(what, 'limits-beyond-plan', `limit ${name} is missing`);
      }
    }
    for (const [name, value] of Object.entries(body.limits)) {
      if (!Object.hasOwn(plan.limits, name) || value > (plan.limits[name] as number)) {
        return this.refuse(what, 'limits-beyond-plan', `limit ${name} is beyond the plan`);
      }
    }
    const bound = this.bindings.get(body.install);
    if (bound !== undefined && bound !== body.customer) {
      return this.refuse(what, 'customer-mismatch', 'this install belongs to another customer');
    }
    const machine = this.machines.get(body.machine);
    if (body.hosted && !machine) {
      return this.refuse(
        what,
        'hosted-machine-not-ours',
        'hosted licences are for our own machines only',
      );
    }
    if (body.hosted && !machine?.approved) {
      return this.refuse(
        what,
        'machine-not-approved',
        'this machine was added without a second approval, so it gets no hosted licence',
      );
    }
    const problem = this.keyProblem('licence', body.hosted ? issuedAt : undefined);
    if (problem) return this.refuse(what, 'key-unusable', problem);
    const cert = slot.certificate.body;
    if (!body.hosted && (issuedAt < time(cert.notBefore) || expiresAt > time(cert.notAfter))) {
      return this.refuse(
        what,
        'licence-key-dates',
        'the licence does not lie inside its key certificate',
      );
    }
    const bytes = signedBytes(labels.licence, canonicalize(body));
    const signed: Signed<LicenceBody> = {
      body,
      signature: await slot.sign(bytes),
      certificate: slot.certificate,
    };
    // What the signer makes must pass the check every build will make.
    const check = verifyLicence(signed, {
      trust: this.trust,
      now: this.clock(),
      expect: {
        install: body.install,
        database: body.database,
        machine: body.machine,
        role: body.role,
        acceptHosted: true,
      },
    });
    if (!check.ok) return this.refuse(what, 'key-unusable', `own check failed: ${check.message}`);
    try {
      await this.record('licence', {
        licence: body.licence,
        customer: body.customer,
        install: body.install,
        machine: body.machine,
        plan: body.plan,
        role: body.role,
        hosted: body.hosted,
        features: body.features,
        limits: body.limits,
        issuedAt: body.issuedAt,
        expiresAt: body.expiresAt,
        keyId,
        digest: digestOf(bytes),
      });
    } catch {
      return this.refuse(what, 'log-failed', 'the log could not be written, so nothing is signed');
    }
    return done(signed);
  }

  // ------------------------------------------------------------ commands

  /** The hash a staff member signs to approve one command (the same digest the command is signed over). */
  commandChallenge(request: CommandRequest): Buffer | null {
    const body = this.finalCommand(request.body);
    return body ? approvalChallenge('command', labels.command, body) : null;
  }

  /** The hash for approving a batch of commands as one bulk action. */
  batchChallenge(requests: readonly CommandRequest[]): Buffer | null {
    const bodies = requests.map((r) => this.finalCommand(r.body));
    if (bodies.some((b) => b === null)) return null;
    return approvalChallenge('batch', null, { commands: bodies });
  }

  private finalCommand(body: CommandRequestBody): CommandBody | null {
    const parsed = commandRequestBody.safeParse(body);
    if (!parsed.success) return null;
    const keyId = this.config.keys.command.certificate.body.keyId;
    if (parsed.data.keyId !== undefined && parsed.data.keyId !== keyId) return null;
    const clean = Object.fromEntries(
      Object.entries(parsed.data).filter(([, value]) => value !== undefined),
    );
    const final = { ...clean, keyId } as CommandBody;
    try {
      canonicalize(final);
    } catch {
      return null; // e.g. a lone surrogate in a string: it has no canonical form
    }
    return final;
  }

  signCommand(
    request: CommandRequest,
    approval?: Approval,
    requesterApproval?: Approval,
  ): Promise<Outcome<Signed<CommandBody>>> {
    return this.run(async () => {
      const result = await this.doSignCommands([request], approval, requesterApproval);
      return result.ok ? done(result.value[0] as Signed<CommandBody>) : result;
    });
  }

  /** Several commands in one call: a bulk action when it is large or holds more than one destructive command. */
  signCommands(
    requests: readonly CommandRequest[],
    approval?: Approval,
    requesterApproval?: Approval,
  ): Promise<Outcome<Signed<CommandBody>[]>> {
    return this.run(() => this.doSignCommands(requests, approval, requesterApproval));
  }

  private async doSignCommands(
    requests: readonly CommandRequest[],
    approval?: Approval,
    requesterApproval?: Approval,
  ): Promise<Outcome<Signed<CommandBody>[]>> {
    const first = requests[0]?.body as { cmd?: string } | undefined;
    const what =
      requests.length === 1 ? `command ${first?.cmd ?? '?'}` : `${requests.length} commands`;
    if (!Array.isArray(requests) || requests.length === 0) {
      return this.refuse(what, 'command-malformed', 'no commands');
    }
    if (tooLarge(requests))
      return this.refuse(what, 'request-too-large', 'the request is too large');
    const unshipped = this.unshippedProblem();
    if (unshipped) return this.refuse(what, 'log-unshipped', unshipped);
    const problem = this.keyProblem('command');
    if (problem) return this.refuse(what, 'key-unusable', problem);

    interface Plan {
      customer: string;
      body: CommandBody;
      destructive: boolean;
      purge: boolean;
      automatic: boolean;
    }
    const plans: Plan[] = [];
    const now = this.clock().getTime();
    for (const request of requests) {
      const body = this.finalCommand(request.body);
      if (!body || typeof request.customer !== 'string' || request.customer === '') {
        return this.refuse(what, 'command-malformed', 'not a command');
      }
      if (this.signedIds.has(body.id) || plans.some((p) => p.body.id === body.id)) {
        return this.refuse(what, 'command-replayed', 'the signer signed a command with this id');
      }
      const owner = body.install === undefined ? undefined : this.bindings.get(body.install);
      const sibling = plans.find(
        (p) => body.install !== undefined && p.body.install === body.install,
      );
      if (
        (owner !== undefined && owner !== request.customer) ||
        (sibling !== undefined && sibling.customer !== request.customer)
      ) {
        return this.refuse(what, 'customer-mismatch', 'this install belongs to another customer');
      }
      if (!(commandList as readonly string[]).includes(body.cmd)) {
        return this.refuse(what, 'command-unknown', `${body.cmd} is not on the list`);
      }
      if (!/^(person|staff|system):.+/.test(body.actor)) {
        return this.refuse(what, 'command-actor', 'the actor is a person, staff or system');
      }
      const machineWide = body.cmd.startsWith('machine.');
      if (machineWide && body.install !== undefined) {
        return this.refuse(what, 'command-install', 'a machine command names no install');
      }
      if (!machineWide && body.install === undefined) {
        return this.refuse(what, 'command-install', 'an install command must name its install');
      }
      const issuedAt = time(body.issuedAt);
      const expiresAt = time(body.expiresAt);
      if (expiresAt <= issuedAt) {
        return this.refuse(what, 'command-dates', 'the command ends before it starts');
      }
      if (expiresAt - issuedAt > this.limits.commandMs) {
        return this.refuse(what, 'command-too-long', 'a command lasts at most 10 minutes');
      }
      if (!this.near(body.issuedAt)) {
        return this.refuse(what, 'command-dates', 'a command is issued now, not before or later');
      }
      const purge = isPurge(body.cmd, body.args);
      plans.push({
        customer: request.customer,
        body,
        destructive: isDestructive(body.cmd, body.args),
        purge,
        automatic: purge && isAutomaticPurge(body.cmd, body.args, body.actor),
      });
    }

    // An automatic purge is only for an install that was deleted, and kept, long enough. Any
    // other purge is one a person asked for and needs the second approval below.
    for (const p of plans) {
      if (!p.automatic) continue;
      const key = `${p.body.install ?? ''}|${p.body.machine}`;
      const deleted = this.deletedAt.get(key);
      // Kept time counts from the later of the delete and the end of the last licence signed for
      // it: whatever the API withholds, an install on a valid licence is not purged unasked.
      const from =
        deleted === undefined ? undefined : Math.max(deleted, this.licenceEnd.get(key) ?? 0);
      if (from === undefined || now - from < this.limits.keptMs) p.automatic = false;
    }

    // Caps, counting what this call adds. Automatic purges have their own cap.
    const since = now - hour;
    const tally = (category: Category, customer?: string) =>
      this.count(category, since, customer) +
      plans.filter(
        (p) =>
          (p.automatic ? 'auto-purge' : p.destructive ? 'destructive' : null) === category &&
          (customer === undefined || p.customer === customer),
      ).length;
    const fleetCaps: [Category, number, number][] = [
      ['destructive', this.limits.destructiveFleetPerHour, this.limits.destructiveCustomerPerHour],
      [
        'auto-purge',
        this.limits.automaticPurgeFleetPerHour,
        this.limits.automaticPurgeCustomerPerHour,
      ],
    ];
    for (const [category, fleet, customerCap] of fleetCaps) {
      if (tally(category) > fleet) {
        return this.refuse(
          what,
          'fleet-cap',
          `too many ${category} commands this hour for the fleet`,
        );
      }
      for (const customer of new Set(plans.map((p) => p.customer))) {
        if (tally(category, customer) > customerCap) {
          return this.refuse(
            what,
            'customer-cap',
            `too many ${category} commands this hour for ${customer}`,
          );
        }
      }
    }

    // A second approval: a purge a person asks for, or a bulk action.
    const manual = plans.filter((p) => !p.automatic);
    const bulk =
      manual.length > this.limits.bulkOver || manual.filter((p) => p.destructive).length > 1;
    const needsApproval = bulk || manual.some((p) => p.purge);
    let approved: { approval: ApprovalUsed; requesterApproval: ApprovalUsed } | undefined;
    if (needsApproval) {
      const challenge =
        plans.length === 1
          ? approvalChallenge('command', labels.command, (plans[0] as Plan).body)
          : approvalChallenge('batch', null, { commands: plans.map((p) => p.body) });
      // The approver must differ from whoever asked for any command in the call.
      const checked = checkApprovals(
        this.config.approvals,
        approval,
        requesterApproval,
        challenge,
        plans.map((p) => p.body.actor),
        this.counts,
        this.usedAssertions,
      );
      if (!checked.ok) return this.refuse(what, checked.reason, checked.message);
      approved = checked.value;
    }

    const slot = this.config.keys.command;
    const signedList: Signed<CommandBody>[] = [];
    const bytesList: Buffer[] = [];
    for (const p of plans) {
      const bytes = signedBytes(labels.command, canonicalize(p.body));
      const signed: Signed<CommandBody> = {
        body: p.body,
        signature: await slot.sign(bytes),
        certificate: slot.certificate,
      };
      const check = verifyCommand(signed, {
        trust: this.trust,
        now: this.clock(),
        machine: p.body.machine,
        installs: p.body.install ? [p.body.install] : [],
      });
      if (!check.ok) return this.refuse(what, 'key-unusable', `own check failed: ${check.message}`);
      signedList.push(signed);
      bytesList.push(bytes);
    }
    try {
      for (const [i, p] of plans.entries()) {
        await this.record('command', {
          id: p.body.id,
          cmd: p.body.cmd,
          machine: p.body.machine,
          install: p.body.install,
          customer: p.customer,
          actor: p.body.actor,
          audit: p.body.audit,
          issuedAt: p.body.issuedAt,
          expiresAt: p.body.expiresAt,
          keyId: p.body.keyId,
          digest: digestOf(bytesList[i] as Buffer),
          purge: p.purge,
          category: p.automatic ? 'auto-purge' : p.destructive ? 'destructive' : null,
          approval: needsApproval ? approved?.approval : undefined,
          requesterApproval: needsApproval ? approved?.requesterApproval : undefined,
        });
      }
    } catch {
      return this.refuse(what, 'log-failed', 'the log could not be written, so nothing is signed');
    }
    return done(signedList);
  }

  // ------------------------------------------------------------ ID tokens

  signIdToken(request: IdTokenRequest): Promise<Outcome<{ token: string }>> {
    return this.run(() => this.doSignIdToken(request));
  }

  private async doSignIdToken(request: IdTokenRequest): Promise<Outcome<{ token: string }>> {
    const what = `id token for ${String((request as { client?: unknown }).client)}`;
    const unshipped = this.unshippedProblem();
    if (unshipped) return this.refuse(what, 'log-unshipped', unshipped);
    if (typeof request.client !== 'string' || !this.clients.has(request.client)) {
      return this.refuse(what, 'client-unknown', 'ID tokens are only for a client on the list');
    }
    const problem = this.keyProblem('oidc');
    if (problem) return this.refuse(what, 'key-unusable', problem);
    const claims = request.claims;
    const issuer = this.config.oidc.issuer;
    if (claims === null || typeof claims !== 'object' || Array.isArray(claims)) {
      return this.refuse(what, 'id-token-claims', 'claims are an object');
    }
    const { sub, aud, iss, iat, exp } = claims as Record<string, unknown>;
    if (typeof sub !== 'string' || sub === '' || sub.length > 255) {
      return this.refuse(what, 'id-token-claims', 'a token needs a subject');
    }
    if (aud !== request.client) {
      return this.refuse(what, 'id-token-claims', 'the audience must be the client alone');
    }
    if (iss !== undefined && iss !== issuer) {
      return this.refuse(what, 'id-token-claims', "the issuer is the signer's own");
    }
    if (!Number.isInteger(iat) || !Number.isInteger(exp)) {
      return this.refuse(what, 'id-token-claims', 'iat and exp are whole seconds');
    }
    const issuedMs = (iat as number) * 1000;
    const expMs = (exp as number) * 1000;
    const now = this.clock().getTime();
    if (Math.abs(issuedMs - now) > this.limits.skewMs) {
      return this.refuse(what, 'id-token-claims', 'a token is issued now');
    }
    if (expMs <= issuedMs || expMs - issuedMs > this.limits.idTokenMs) {
      return this.refuse(what, 'id-token-claims', 'a token lasts at most 10 minutes');
    }
    const payload = { ...claims, iss: issuer };
    const text = JSON.stringify(payload);
    if (text.length > 8192) return this.refuse(what, 'id-token-claims', 'the claims are too large');
    // Rate.
    const minute = now - 60_000;
    const lately = this.tokenTimes.filter((t) => t.at > minute);
    if (lately.length >= this.limits.idTokensFleetPerMinute) {
      return this.refuse(what, 'id-token-rate', 'too many ID tokens this minute');
    }
    if (
      lately.filter((t) => t.client === request.client).length >=
      this.limits.idTokensPerClientPerMinute
    ) {
      return this.refuse(what, 'id-token-rate', 'too many ID tokens for this client this minute');
    }
    const slot = this.config.keys.oidc;
    const header = { alg: 'ES256', typ: 'JWT', kid: slot.certificate.body.keyId };
    const signingInput = `${b64(header)}.${b64(payload)}`;
    const signature = await slot.sign(Buffer.from(signingInput));
    const token = `${signingInput}.${signature}`;
    try {
      await this.record('id-token', {
        client: request.client,
        sub,
        iat,
        exp,
        keyId: header.kid,
        digest: digestOf(Buffer.from(token)),
      });
    } catch {
      return this.refuse(what, 'log-failed', 'the log could not be written, so nothing is signed');
    }
    return done({ token });
  }

  // ------------------------------------------------------------ escrow

  /** The hash a staff member signs to approve an escrow opening. */
  escrowChallenge(request: EscrowRequest): Buffer {
    return approvalChallenge('escrow', null, this.escrowSummary(request));
  }

  private escrowSummary(request: EscrowRequest) {
    return {
      customer: request.customer,
      install: request.install,
      machine: request.machine,
      purpose: request.purpose,
      kind: request.kind,
      command: request.command,
      actor: request.actor,
      requestedAt: request.requestedAt,
      sealed: digestOf(Buffer.from(canonicalize(request.sealed))),
    };
  }

  /**
   * Opens an escrowed key and reseals it to the X25519 key of one of our machines, for a move,
   * a rebuild or a restore test that has a command the signer itself signed for that install
   * and machine. Anything but the automatic weekly restore test needs a second staff approval.
   */
  openEscrow(request: EscrowRequest): Promise<Outcome<{ resealed: SealedBox }>> {
    return this.run(() => this.doOpenEscrow(request));
  }

  private async doOpenEscrow(request: EscrowRequest): Promise<Outcome<{ resealed: SealedBox }>> {
    const what = `escrow opening for ${String((request as { install?: unknown }).install)}`;
    const unshipped = this.unshippedProblem();
    if (unshipped) return this.refuse(what, 'log-unshipped', unshipped);
    if (tooLarge(request))
      return this.refuse(what, 'request-too-large', 'the request is too large');
    const shape = escrowRequestShape.safeParse(request);
    if (!shape.success) {
      return this.refuse(what, 'escrow-purpose', 'a move, a rebuild or a restore test only');
    }
    try {
      this.escrowSummary(request); // text with no canonical form (a lone surrogate) cannot be approved or logged
    } catch {
      return this.refuse(what, 'escrow-purpose', 'the request holds text that cannot be signed');
    }
    const wanted = escrowCommands[request.purpose];
    if (!this.near(request.requestedAt)) {
      return this.refuse(what, 'escrow-purpose', 'the request is not from now');
    }
    const owner = this.bindings.get(request.install);
    if (owner !== undefined && owner !== request.customer) {
      return this.refuse(what, 'customer-mismatch', 'this install belongs to another customer');
    }
    const now = this.clock().getTime();
    const issued = this.issued.get(request.command);
    if (
      !issued ||
      issued.cmd !== wanted ||
      issued.install !== request.install ||
      issued.machine !== request.machine ||
      now - issued.at > this.limits.escrowCommandMs
    ) {
      return this.refuse(
        what,
        'escrow-no-command',
        `no recent ${wanted} signed for this install and machine`,
      );
    }
    const machine = this.machines.get(request.machine);
    if (!machine) {
      return this.refuse(
        what,
        'escrow-machine-not-ours',
        'keys are resealed to our own machines only',
      );
    }
    if (!machine.approved) {
      return this.refuse(
        what,
        'machine-not-approved',
        'this machine was added without a second approval, so it gets no escrowed key',
      );
    }
    if (this.escrowUsed.has(`${request.command}|${request.kind}`)) {
      return this.refuse(what, 'escrow-replayed', 'this command already had its key opened');
    }
    let approved: { approval: ApprovalUsed; requesterApproval: ApprovalUsed } | undefined;
    // Automatic: the weekly restore test, to the region's spare machine, once a week per install.
    // Anything else, however the API labels it, needs the two staff approvals.
    const lastAuto = this.lastAutoRestore.get(request.install);
    const automatic =
      request.purpose === 'restore-test' &&
      request.actor === restoreTestActor &&
      machine.role === 'spare' &&
      (lastAuto === undefined || now - lastAuto >= 7 * day);
    if (!automatic) {
      const checked = checkApprovals(
        this.config.approvals,
        request.approval,
        request.requesterApproval,
        this.escrowChallenge(request),
        [request.actor],
        this.counts,
        this.usedAssertions,
      );
      if (!checked.ok) return this.refuse(what, checked.reason, checked.message);
      approved = checked.value;
    }
    const since = now - hour;
    if (this.count('escrow', since) >= this.limits.escrowFleetPerHour) {
      return this.refuse(what, 'fleet-cap', 'too many escrow openings this hour');
    }
    if (this.count('escrow', since, request.customer) >= this.limits.escrowCustomerPerHour) {
      return this.refuse(
        what,
        'customer-cap',
        'too many escrow openings for this customer this hour',
      );
    }
    const plain = await this.config.escrow.open(
      request.sealed,
      escrowAad(request.install, request.kind),
    );
    if (!plain)
      return this.refuse(what, 'escrow-bad-blob', 'the box does not open for this install');
    let resealed: SealedBox;
    try {
      resealed = seal(
        machine.x25519,
        plain,
        resealedAad(request.machine, request.install, request.kind),
      );
    } finally {
      plain.fill(0);
    }
    try {
      await this.record('escrow-open', {
        customer: request.customer,
        install: request.install,
        machine: request.machine,
        purpose: request.purpose,
        keyKind: request.kind,
        command: request.command,
        actor: request.actor,
        sealed: digestOf(Buffer.from(canonicalize(request.sealed))),
        resealed: digestOf(Buffer.from(canonicalize(resealed))),
        approval: approved?.approval,
        requesterApproval: approved?.requesterApproval,
      });
    } catch {
      return this.refuse(what, 'log-failed', 'the log could not be written, so nothing is opened');
    }
    return done({ resealed });
  }

  // ------------------------------------------------------------ the log

  /**
   * Sends the entries not yet in object storage, each under the lock. An object that is already
   * there must hold exactly this entry, or the log has forked and this throws. Call it at least
   * once a minute; after `unshippedMs` without it nothing more is signed.
   */
  async shipLog(): Promise<number> {
    if (this.shipping) return 0;
    this.shipping = true;
    let sent = 0;
    try {
      const entries = this.log.entries;
      while (this.log.shipped < entries.length) {
        const entry = entries[this.log.shipped] as LogEntry;
        const name = remoteName(entry.body.seq);
        const text = canonicalize(entry);
        // Write first: one round trip in the usual case. Only when the write fails is the object
        // read back, to tell "already there" (fine, if identical) from storage being down.
        try {
          await this.config.remote.put(name, text, {
            lockUntil: new Date(Date.parse(entry.body.at) + this.limits.logRetentionMs),
          });
          sent += 1;
        } catch (error) {
          const there = await this.config.remote.get(name);
          if (there === null) throw error;
          if (there !== text) {
            throw new Error(
              `${name} in storage differs from the signer's entry: the log has forked`,
            );
          }
        }
        this.log.shipped += 1;
      }
    } finally {
      this.shipping = false;
    }
    return sent;
  }

  /**
   * The log check: the entries on disk, and the copy in object storage, each signed, numbered
   * without gaps and chained, and neither shorter than what the signer knows it wrote.
   */
  async checkLog(): Promise<{ local: LogCheck; remote: LogCheck }> {
    const entries = this.log.entries;
    // The disk, as it is now: a word changed or a line cut there is found while the signer runs.
    const local = checkEntries(this.config.entries.readAll(), this.logPublicKey, this.log.head);
    const shipped = this.log.shipped;
    const known =
      shipped > 0 ? { seq: shipped, hash: entryHash(entries[shipped - 1] as LogEntry) } : null;
    const remote = await checkRemoteLog(this.config.remote, this.logPublicKey, known);
    return { local, remote };
  }
}
