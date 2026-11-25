import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { LogEntry } from './log.js';

/**
 * Where the signer keeps its log on its own disk. An entry is written here, and only then does
 * the signer hand out the signature it describes. Outside the hub's database.
 */
export interface EntryStore {
  append(entry: LogEntry): void;
  readAll(): LogEntry[];
}

export class MemoryEntryStore implements EntryStore {
  readonly entries: LogEntry[] = [];
  /** Tests make the disk fail with this. */
  failing = false;
  append(entry: LogEntry): void {
    if (this.failing) throw new Error('the disk refused the write');
    this.entries.push(structuredClone(entry));
  }
  readAll(): LogEntry[] {
    return structuredClone(this.entries);
  }
}

/** One JSON entry per line, flushed as it is written. */
export class FileEntryStore implements EntryStore {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }
  append(entry: LogEntry): void {
    appendFileSync(this.path, `${JSON.stringify(entry)}\n`, { flush: true });
  }
  readAll(): LogEntry[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, 'utf8')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as LogEntry);
  }
}

/**
 * The object storage the log is sent to, under a lock. The real one is a bucket with object
 * lock at another company (hub.md 4.4, question 2); the signer only needs this much of it:
 * write an object once, with a date before which it cannot be deleted or replaced, and read
 * and list.
 */
export interface ObjectStore {
  /** Fails when the name exists: an object is written once. */
  put(name: string, body: string, options: { lockUntil: Date }): Promise<void>;
  get(name: string): Promise<string | null>;
  /** Names with this prefix, in order. */
  list(prefix: string): Promise<string[]>;
}

/** A test double with the lock's rules. */
export class MemoryObjectStore implements ObjectStore {
  private readonly objects = new Map<string, { body: string; lockUntil: number }>();
  /** Tests make storage unreachable with this. */
  unreachable = false;

  async put(name: string, body: string, options: { lockUntil: Date }): Promise<void> {
    if (this.unreachable) throw new Error('storage cannot be reached');
    if (this.objects.has(name)) throw new Error(`${name} exists and is locked`);
    this.objects.set(name, { body, lockUntil: options.lockUntil.getTime() });
  }
  async get(name: string): Promise<string | null> {
    if (this.unreachable) throw new Error('storage cannot be reached');
    return this.objects.get(name)?.body ?? null;
  }
  async list(prefix: string): Promise<string[]> {
    if (this.unreachable) throw new Error('storage cannot be reached');
    return [...this.objects.keys()].filter((name) => name.startsWith(prefix)).sort();
  }
  /** What a delete or a replace does under the lock: it fails until the lock date has passed. */
  deleteAt(name: string, now: Date): void {
    const object = this.objects.get(name);
    if (!object) return;
    if (now.getTime() < object.lockUntil) throw new Error(`${name} is locked`);
    this.objects.delete(name);
  }
  /** For tests only: what someone with the storage company's root account could do. */
  tamperForTest(name: string, body: string): void {
    const object = this.objects.get(name);
    if (object) object.body = body;
  }
  removeForTest(name: string): void {
    this.objects.delete(name);
  }
}
