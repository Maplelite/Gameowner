import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Secrets, SecretState } from '@mmorpg/sdk';
import type { CorePersistence } from '../db/persistence.js';
import type { CoreLogger } from '../logger.js';

/** The longest secret accepted: a provider's key file fits, a book does not. */
export const MAX_SECRET_LENGTH = 16_384;

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

interface Key {
  /** Names the key without giving it away: the start of its sha256. */
  id: string;
  bytes: Buffer;
}

/** A 32-byte key written as base64 or hex (SECRETS_KEY). */
export function parseSecretsKey(text: string, name = 'SECRETS_KEY'): Buffer {
  const t = text.trim();
  let bytes: Buffer | undefined;
  if (/^[0-9a-fA-F]{64}$/.test(t)) bytes = Buffer.from(t, 'hex');
  else if (/^[A-Za-z0-9+/_-]{43}=?$/.test(t)) bytes = Buffer.from(t, 'base64');
  if (bytes?.length !== 32) {
    throw new Error(
      `${name} must be 32 random bytes as base64 or hex, for example from: openssl rand -base64 32`,
    );
  }
  return bytes;
}

function keyOf(text: string | undefined, name: string): Key | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  const bytes = parseSecretsKey(text, name);
  return { id: createHash('sha256').update(bytes).digest('hex').slice(0, 16), bytes };
}

type Row = {
  path: string;
  ciphertext: Buffer;
  nonce: Buffer;
  key_id: string;
  updated_at: Date;
};

/**
 * The secrets entered in the settings screen (B4.2c), in core_secrets: AES-256-GCM with a
 * key from the environment, a fresh nonce for each write, and the game, module and field
 * bound in as additional data, so a stored value cannot be moved to another field. The
 * database and its backups hold only ciphertext. Values are decrypted in memory when a
 * module asks, and never returned by a route, logged or audited.
 */
export class CoreSecrets {
  private readonly key: Key | undefined;
  private readonly previous: Key | undefined;

  constructor(
    private readonly db: CorePersistence,
    private readonly gameId: number,
    private readonly log: CoreLogger,
    key?: string,
    previousKey?: string,
  ) {
    this.key = keyOf(key, 'SECRETS_KEY');
    this.previous = keyOf(previousKey, 'SECRETS_KEY_PREVIOUS');
  }

  /** Whether secrets can be stored: the server has its key. */
  get available(): boolean {
    return this.key !== undefined;
  }

  forOwner(owner: string): Secrets {
    return { get: (path) => this.get(owner, path) };
  }

  private aad(moduleId: string, path: string): Buffer {
    return Buffer.from(`${this.gameId}\0${moduleId}\0${path}`, 'utf8');
  }

  private seal(key: Key, moduleId: string, path: string, value: string) {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, key.bytes, nonce);
    cipher.setAAD(this.aad(moduleId, path));
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), nonce };
  }

  /** The plain text, or undefined when no key we have opens it. */
  private open(moduleId: string, row: Row): string | undefined {
    const key = [this.key, this.previous].find((k) => k?.id === row.key_id);
    if (!key || row.ciphertext.length < TAG_BYTES) return undefined;
    try {
      const decipher = createDecipheriv(ALGORITHM, key.bytes, row.nonce);
      decipher.setAAD(this.aad(moduleId, row.path));
      decipher.setAuthTag(row.ciphertext.subarray(-TAG_BYTES));
      return Buffer.concat([
        decipher.update(row.ciphertext.subarray(0, -TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      return undefined;
    }
  }

  private async rows(moduleId: string, path?: string): Promise<Row[]> {
    return this.db.query<Row>(
      `SELECT path, ciphertext, nonce, key_id, updated_at FROM core_secrets
       WHERE game_id = $1 AND module_id = $2 AND ($3::text IS NULL OR path = $3)
       ORDER BY path`,
      [this.gameId, moduleId, path ?? null],
    );
  }

  /** A module's secret, decrypted; undefined when not set or not readable. */
  async get(moduleId: string, path: string): Promise<string | undefined> {
    const [row] = await this.rows(moduleId, path);
    if (!row) return undefined;
    const value = this.open(moduleId, row);
    if (value === undefined) {
      this.log.warn('a secret cannot be read with the current key: enter it again', {
        module: moduleId,
        path,
      });
    }
    return value;
  }

  /** Whether each of a module's secret fields is set. Never their values. */
  async status(moduleId: string, paths: readonly string[]): Promise<SecretState[]> {
    const rows = new Map((await this.rows(moduleId)).map((r) => [r.path, r]));
    return paths.map((path) => {
      const row = rows.get(path);
      return {
        path,
        set: row !== undefined,
        updatedAt: row?.updated_at ?? null,
        readable: row === undefined || this.open(moduleId, row) !== undefined,
      };
    });
  }

  /** Stores a secret; whether it was new or replaced one. Throws without a key. */
  async set(moduleId: string, path: string, value: string): Promise<'set' | 'replaced'> {
    if (!this.key) throw new Error('SECRETS_KEY is not set: secrets cannot be stored');
    const { ciphertext, nonce } = this.seal(this.key, moduleId, path, value);
    const [row] = await this.db.query<{ created: boolean }>(
      `INSERT INTO core_secrets (game_id, module_id, path, ciphertext, nonce, key_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (game_id, module_id, path) DO UPDATE
         SET ciphertext = EXCLUDED.ciphertext, nonce = EXCLUDED.nonce,
             key_id = EXCLUDED.key_id, updated_at = now()
       RETURNING (xmax = 0) AS created`,
      [this.gameId, moduleId, path, ciphertext, nonce, this.key.id],
    );
    return row!.created ? 'set' : 'replaced';
  }

  /** Removes a secret; whether there was one. */
  async clear(moduleId: string, path: string): Promise<boolean> {
    const rows = await this.db.query(
      'DELETE FROM core_secrets WHERE game_id = $1 AND module_id = $2 AND path = $3 RETURNING path',
      [this.gameId, moduleId, path],
    );
    return rows.length > 0;
  }

  /**
   * Key rotation: secrets stored with SECRETS_KEY_PREVIOUS are stored again with
   * SECRETS_KEY. Runs at start; returns how many moved.
   */
  async rekey(): Promise<number> {
    if (!this.key || !this.previous || this.key.id === this.previous.id) return 0;
    const rows = await this.db.query<Row & { module_id: string }>(
      `SELECT module_id, path, ciphertext, nonce, key_id, updated_at FROM core_secrets
       WHERE game_id = $1 AND key_id = $2`,
      [this.gameId, this.previous.id],
    );
    let moved = 0;
    for (const row of rows) {
      const value = this.open(row.module_id, row);
      if (value === undefined) continue;
      const { ciphertext, nonce } = this.seal(this.key, row.module_id, row.path, value);
      await this.db.query(
        `UPDATE core_secrets SET ciphertext = $4, nonce = $5, key_id = $6
         WHERE game_id = $1 AND module_id = $2 AND path = $3 AND key_id = $7`,
        [this.gameId, row.module_id, row.path, ciphertext, nonce, this.key.id, this.previous.id],
      );
      moved++;
    }
    if (moved > 0) this.log.info('secrets moved to the new key', { count: moved });
    return moved;
  }
}
