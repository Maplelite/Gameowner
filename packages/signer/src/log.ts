import { createHash } from 'node:crypto';
import { canonicalize, checkSignature, ed25519PublicKey } from '@mmorpg/licence';
import { signedBytes } from './bytes.js';
import type { EntryStore, ObjectStore } from './store.js';

/** The type label of a log entry's signature, like the labels of the other documents. */
export const logLabel = 'kc-signer-log-1';

/** The `prev` of the first entry. */
export const genesis = '0'.repeat(64);

export type LogKind =
  | 'licence'
  | 'command'
  | 'id-token'
  | 'escrow-open'
  | 'plan'
  | 'machine-added'
  | 'machine-approved'
  | 'client-added'
  | 'revocations'
  | 'started';

export interface LogEntryBody {
  v: 1;
  /** 1, 2, 3 ... with no gaps. */
  seq: number;
  at: string;
  kind: LogKind;
  /** The hash (hex) of the whole previous entry, signature included. */
  prev: string;
  data: Record<string, unknown>;
}

export interface LogEntry {
  body: LogEntryBody;
  signature: string;
}

export interface Head {
  seq: number;
  hash: string;
}

export function entryHash(entry: LogEntry): string {
  return createHash('sha256').update(canonicalize(entry)).digest('hex');
}

export function entrySignedBytes(body: LogEntryBody): Buffer {
  return signedBytes(logLabel, canonicalize(body));
}

export type LogCheck =
  | { ok: true; count: number; head: Head | null }
  | { ok: false; seq: number; reason: LogProblem; message: string };

export type LogProblem =
  | 'bad-signature' // an entry was changed, or not signed by the log key
  | 'chain-broken' // an entry does not hold the hash of the one before (one was changed or removed)
  | 'gap' // numbers skip: an entry is missing
  | 'truncated' // the log ends before the head that was known
  | 'unreadable';

/**
 * Checks a list of entries: every one signed by the log key, numbered without gaps, each
 * holding the hash of the one before. `expected` is the head someone already knew (the signer's
 * own, or yesterday's check); a log that ends before it has lost its last entries.
 */
export function checkEntries(
  entries: readonly LogEntry[],
  logPublicKey: string,
  expected?: Head | null,
): LogCheck {
  const key = ed25519PublicKey(logPublicKey);
  if (!key) return { ok: false, seq: 0, reason: 'unreadable', message: 'no usable log key' };
  let prev = genesis;
  let seq = 0;
  for (const entry of entries) {
    seq += 1;
    let bytes: Buffer;
    try {
      bytes = entrySignedBytes(entry.body);
    } catch {
      return { ok: false, seq, reason: 'unreadable', message: `entry ${seq} cannot be read` };
    }
    if (typeof entry.signature !== 'string' || !checkSignature(key, bytes, entry.signature)) {
      return { ok: false, seq, reason: 'bad-signature', message: `entry ${seq} was changed` };
    }
    if (entry.body.seq !== seq) {
      return { ok: false, seq, reason: 'gap', message: `entry ${seq} is missing or misnumbered` };
    }
    if (entry.body.prev !== prev) {
      return { ok: false, seq, reason: 'chain-broken', message: `entry ${seq} breaks the chain` };
    }
    prev = entryHash(entry);
  }
  const last = entries.at(-1);
  const head = last ? { seq, hash: prev } : null;
  if (expected && (!head || head.seq < expected.seq)) {
    return {
      ok: false,
      seq: (head?.seq ?? 0) + 1,
      reason: 'truncated',
      message: `the log ends at ${head?.seq ?? 0}, but ${expected.seq} was known`,
    };
  }
  if (expected && head) {
    const known = entries[expected.seq - 1];
    if (!known || entryHash(known) !== expected.hash) {
      return {
        ok: false,
        seq: expected.seq,
        reason: 'chain-broken',
        message: `entry ${expected.seq} is not the one that was known`,
      };
    }
  }
  return { ok: true, count: entries.length, head };
}

export const remotePrefix = 'signer-log/';

export function remoteName(seq: number): string {
  return `${remotePrefix}${String(seq).padStart(12, '0')}.json`;
}

/** Reads the log back from object storage, as the daily check does, and checks it. */
export async function checkRemoteLog(
  store: ObjectStore,
  logPublicKey: string,
  expected?: Head | null,
): Promise<LogCheck> {
  const names = await store.list(remotePrefix);
  const entries: LogEntry[] = [];
  for (const name of names) {
    const text = await store.get(name);
    if (text === null) {
      return { ok: false, seq: entries.length + 1, reason: 'gap', message: `${name} vanished` };
    }
    try {
      entries.push(JSON.parse(text) as LogEntry);
    } catch {
      return {
        ok: false,
        seq: entries.length + 1,
        reason: 'unreadable',
        message: `${name} is not JSON`,
      };
    }
  }
  return checkEntries(entries, logPublicKey, expected);
}

/** The signer's view of its own log: the head, the local store, and what has gone to storage. */
export class SignerLog {
  private last: Head | null;
  /** The number of the last entry known to be in object storage. */
  shipped = 0;

  constructor(
    readonly entries: LogEntry[],
    private readonly local: EntryStore,
  ) {
    const last = entries.at(-1);
    this.last = last ? { seq: last.body.seq, hash: entryHash(last) } : null;
  }

  get head(): Head | null {
    return this.last;
  }

  nextBody(kind: LogKind, at: Date, data: Record<string, unknown>): LogEntryBody {
    return {
      v: 1,
      seq: (this.last?.seq ?? 0) + 1,
      at: at.toISOString(),
      kind,
      prev: this.last?.hash ?? genesis,
      data,
    };
  }

  /** Writes a signed entry to disk and moves the head. Throws when the disk fails. */
  commit(entry: LogEntry): void {
    this.local.append(entry);
    this.entries.push(entry);
    this.last = { seq: entry.body.seq, hash: entryHash(entry) };
  }

  /** The age of the oldest entry not yet in object storage, or 0 when all are there. */
  unshippedSince(): Date | null {
    const entry = this.entries[this.shipped];
    return entry ? new Date(entry.body.at) : null;
  }
}
