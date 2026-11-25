import {
  coreEvents,
  secretPathsOf,
  type AuditLog,
  type Jobs,
  type Mailer,
  type Settings,
  type SettingsInfo,
} from '@mmorpg/sdk';
import type { z } from 'zod';
import type { CorePersistence } from '../db/persistence.js';
import { coreAuditLog } from '../db/schema.js';
import type { CoreEventBus } from '../events.js';
import type { CoreLogger } from '../logger.js';
import type { Ownership } from '../owner.js';
import { merge, shapeOf, without } from './config-values.js';
import { sendSmtp } from './smtp.js';

/** What a mention becomes when the person it names is deleted (design 2.26.7). */
const DELETED = '[deleted]';

export class CoreAudit {
  constructor(
    private readonly db: CorePersistence,
    private readonly gameId: number,
  ) {}

  forOwner(owner: string): AuditLog {
    return {
      write: (e) =>
        this.write({ ...e, action: owner === 'core' ? e.action : `${owner}.${e.action}` }),
      anonymize: (words, about) => this.anonymize(words, about),
    };
  }

  /**
   * Replaces whole-value mentions of `words` (see AuditLog.anonymize). Entries are found by
   * their text, then changed value by value, so other text and the JSON stay as they were.
   */
  async anonymize(words: string[], about?: string[]): Promise<number> {
    const list = [...new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))];
    if (list.length === 0 || about?.length === 0) return 0;
    const set = new Set(list);
    const hit = (v: string) => set.has(v.toLowerCase());
    const scrub = (v: unknown): unknown => {
      if (typeof v === 'string') return hit(v) ? DELETED : v;
      if (Array.isArray(v)) return v.map(scrub);
      if (v && typeof v === 'object') {
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)]));
      }
      return v;
    };
    // As the words appear inside the JSON text (quotes and backslashes escaped).
    const needles = list.map((w) => JSON.stringify(w).slice(1, -1));
    const rows = await this.db.query<{
      id: string;
      actor: string;
      target: string | null;
      data: unknown;
    }>(
      `SELECT id, actor, target, data FROM core_audit_log
       WHERE game_id = $1
         AND ($3::text[] IS NULL OR actor = ANY($3) OR target = ANY($3) OR action = 'command')
         AND (lower(actor) = ANY($2) OR lower(target) = ANY($2)
           OR EXISTS (SELECT 1 FROM unnest($4::text[]) w WHERE strpos(lower(data::text), w) > 0))
       ORDER BY id`,
      [this.gameId, list, about ?? null, needles],
    );
    let changed = 0;
    for (const r of rows) {
      const actor = hit(r.actor) ? DELETED : r.actor;
      const target = r.target !== null && hit(r.target) ? DELETED : r.target;
      const data = scrub(r.data);
      if (
        actor === r.actor &&
        target === r.target &&
        JSON.stringify(data) === JSON.stringify(r.data)
      ) {
        continue;
      }
      await this.db.query(
        'UPDATE core_audit_log SET actor = $2, target = $3, data = $4 WHERE id = $1',
        [r.id, actor, target, data === null ? null : JSON.stringify(data)],
      );
      changed++;
    }
    if (!about) {
      // Content versions and edits keep their author by name, which is an editor's email.
      for (const table of ['core_content_versions', 'core_content_audit']) {
        await this.db.query(
          `UPDATE ${table} SET author = $3 WHERE game_id = $1 AND lower(author) = ANY($2)`,
          [this.gameId, list, DELETED],
        );
      }
    }
    return changed;
  }

  async write(e: {
    actor: string;
    action: string;
    target?: string;
    data?: Record<string, unknown>;
  }): Promise<void> {
    await this.writeIn(this.db, e);
  }

  /** An entry written in a transaction, so it goes with what it is about (B4.8b). */
  async writeIn(
    q: { query: CorePersistence['query'] },
    e: { actor: string; action: string; target?: string; data?: Record<string, unknown> },
  ): Promise<void> {
    if (q !== this.db) {
      await q.query(
        'INSERT INTO core_audit_log (game_id, actor, action, target, data) VALUES ($1, $2, $3, $4, $5)',
        [this.gameId, e.actor, e.action, e.target ?? null, e.data ? JSON.stringify(e.data) : null],
      );
      return;
    }
    await this.db.drizzle.insert(coreAuditLog).values({
      gameId: this.gameId,
      actor: e.actor,
      action: e.action,
      target: e.target ?? null,
      data: e.data ?? null,
    });
  }
}

/** How the server sends mail: the server config `mail` and its password secret. */
export interface MailSettings {
  mode: 'log' | 'smtp';
  from: string;
  host: string;
  port: number;
  security: 'starttls' | 'tls' | 'none';
  user: string;
}

/** How long the mailer waits before trying a mail again, by attempt. */
const MAIL_RETRY_MS = [5_000, 60_000];
/** Mails waiting at most; past it a new one is dropped (logged), so memory stays bounded. */
const MAIL_QUEUE_MAX = 1_000;

/**
 * The server's mailer (design 2.26.7, B4.2c). In `log` mode, for development, it writes
 * each mail to the log instead of sending it; in `smtp` mode it sends it through the mail
 * server. It reads its settings at each send, so a change in the settings screen applies
 * to the next mail.
 *
 * `send` never waits for the mail server and never fails: a mail is queued and sent in the
 * background, tried again twice if the server fails, and logged if it still cannot go. So
 * a slow or broken mail server cannot hold up or break a sign-up or a password reset, and
 * the time an answer takes does not tell whether a mail went out.
 */
export class CoreMailer implements Mailer {
  private readonly queue: { mail: { to: string; subject: string; text: string }; tries: number }[] =
    [];
  private sending: Promise<void> | undefined;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(
    private readonly log: CoreLogger,
    private readonly settings: () => MailSettings,
    private readonly password: () => Promise<string | undefined>,
    /**
     * The hub's keys vault (H7g2): when it holds a mail server, mail goes through it, before the
     * server's own setting and environment. Read at each send, so entering SMTP there makes the
     * hub send mail from the next one.
     */
    private readonly vault?: () => Promise<
      { settings: MailSettings; password?: string } | undefined
    >,
  ) {}

  /** Whether the vault held a mail server the last time it was looked at (for `mode`). */
  private vaultMail = false;

  /** Looks at the vault again: called when it changes and at start. */
  async refresh(): Promise<void> {
    await this.effective();
  }

  private poll: ReturnType<typeof setInterval> | undefined;

  /**
   * Looks at the vault now and then, so a process other than the one that took the change (the
   * game next to a hub) learns that mail was set up without a restart.
   */
  watchVault(everyMs = 30_000): void {
    if (!this.vault || this.poll || this.stopped) return;
    this.poll = setInterval(() => void this.refresh().catch(() => undefined), everyMs);
    this.poll.unref();
  }

  private async effective() {
    const v = await this.vault?.().catch((err) => {
      this.log.warn('the keys vault mail settings cannot be read', { err: String(err) });
      return undefined;
    });
    this.vaultMail = v !== undefined;
    return v
      ? { s: v.settings, password: async () => v.password }
      : { s: this.settings(), password: this.password };
  }

  get mode(): 'log' | 'smtp' {
    return this.vaultMail ? 'smtp' : this.settings().mode;
  }

  async send(mail: { to: string; subject: string; text: string }): Promise<void> {
    if ((await this.effective()).s.mode === 'log') {
      this.log.info('mail', mail);
      return;
    }
    if (this.stopped) return;
    if (this.queue.length >= MAIL_QUEUE_MAX) {
      this.log.error('mail dropped: too many waiting', { to: mail.to, subject: mail.subject });
      return;
    }
    this.queue.push({ mail, tries: 0 });
    this.sending ??= this.drain().finally(() => (this.sending = undefined));
  }

  private async drain(): Promise<void> {
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      if (this.stopped) {
        this.log.error('mail not sent: the server stopped', { count: this.queue.length + 1 });
        this.queue.length = 0;
        return;
      }
      const { s, password } = await this.effective();
      if (s.mode === 'log') {
        this.log.info('mail', next.mail);
        continue;
      }
      try {
        await sendSmtp({ ...s, password: await password() }, next.mail);
        this.log.debug('mail sent', { to: next.mail.to, subject: next.mail.subject });
      } catch (err) {
        const wait = MAIL_RETRY_MS[next.tries];
        const data = { to: next.mail.to, subject: next.mail.subject, err: String(err) };
        if (wait === undefined || this.stopped) {
          this.log.error('mail not sent', data);
          continue;
        }
        this.log.warn('mail not sent yet, trying again', { ...data, inMs: wait });
        const again = { mail: next.mail, tries: next.tries + 1 };
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (this.stopped) return;
          this.queue.push(again);
          this.sending ??= this.drain().finally(() => (this.sending = undefined));
        }, wait);
        timer.unref();
        this.timers.add(timer);
      }
    }
  }

  /** Waits until every queued mail was sent or given up on, except those waiting to retry. */
  async idle(): Promise<void> {
    while (this.sending) await this.sending;
  }

  /** At shutdown: the mail being sent finishes; the others are dropped, and logged. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.poll) clearInterval(this.poll);
    this.poll = undefined;
    if (this.timers.size > 0) {
      this.log.error('mail not sent: the server stopped', { count: this.timers.size });
    }
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    await this.idle();
  }
}

export class CoreJobs {
  /** Each module's jobs by `<module>.<name>`, so tests and support can run one now. */
  private readonly jobs = new Map<string, () => Promise<void> | void>();

  constructor(
    private readonly ownership: Ownership,
    private readonly log: CoreLogger,
  ) {}

  /** Runs a job once now, as its timer would, and waits for it; its error is thrown. */
  async run(job: string): Promise<void> {
    const fn = this.jobs.get(job);
    if (!fn) throw new Error(`no job ${job}`);
    await fn();
  }

  forOwner(owner: string): Jobs {
    return {
      every: (name, intervalMs, fn) => {
        const key = `${owner}.${name}`;
        this.jobs.set(key, fn);
        let running = false;
        const timer = setInterval(async () => {
          if (running) return;
          running = true;
          try {
            await fn();
          } catch (err) {
            this.log.error('job failed', { job: `${owner}.${name}`, err: String(err) });
          } finally {
            running = false;
          }
        }, intervalMs);
        timer.unref();
        return this.ownership.add(owner, () => {
          clearInterval(timer);
          if (this.jobs.get(key) === fn) this.jobs.delete(key);
        });
      },
    };
  }
}

type Values = Record<string, unknown>;

interface Registered {
  schema: z.ZodTypeAny;
  info: SettingsInfo<unknown>;
  /** Dotted paths of its secret fields. */
  secrets: string[];
}

/** A settings row as stored. */
export interface SettingsRow {
  settings: Record<string, unknown>;
  revision: number;
  updatedAt: Date | null;
}

const secretPaths = new WeakMap<z.ZodTypeAny, string[]>();
const secretsIn = (schema: z.ZodTypeAny): string[] => {
  let paths = secretPaths.get(schema);
  if (!paths) secretPaths.set(schema, (paths = secretPathsOf(schema)));
  return paths;
};

/**
 * Module settings (design 2.5): one row per game and module in core_module_settings, and
 * the registry the settings screen lists (B4.2c). A secret field never reaches a row: each
 * write leaves secret fields out, and each read ignores them. Every write tells the module
 * (and any other process, once channels exist) through `core.settings.changed`.
 */
export class CoreSettings {
  private readonly registered = new Map<string, Registered>();

  constructor(
    private readonly db: CorePersistence,
    private readonly gameId: number,
    private readonly events: CoreEventBus,
    private readonly jobs: CoreJobs,
    private readonly ownership: Ownership,
  ) {}

  forOwner(owner: string): Settings {
    return {
      get: (schema) => this.get(owner, schema),
      set: (value) => this.set(owner, value),
      register: (schema, info) => this.register(owner, schema, info as SettingsInfo<unknown>),
      watch: (fn) => this.watch(owner, fn),
    };
  }

  /** Lists a module's settings for the screen; removed when the module stops or reloads. */
  register(owner: string, schema: z.ZodTypeAny, info: SettingsInfo<unknown> = {}): void {
    if (this.registered.has(owner)) throw new Error(`${owner} registered its settings already`);
    if (!shapeOf(schema)) throw new Error(`the settings of ${owner} must be an object`);
    const empty = schema.safeParse({});
    if (!empty.success) {
      throw new Error(
        `every setting of ${owner} needs a default: ${empty.error.issues.map((i) => i.path.join('.')).join(', ')}`,
      );
    }
    const entry: Registered = { schema, info, secrets: secretsIn(schema) };
    this.registered.set(owner, entry);
    this.ownership.add(owner, () => {
      if (this.registered.get(owner) === entry) this.registered.delete(owner);
    });
  }

  registration(moduleId: string): Registered | undefined {
    return this.registered.get(moduleId);
  }

  /** Modules with registered settings, by id. */
  registeredIds(): string[] {
    return [...this.registered.keys()].sort();
  }

  /** Runs fn at each change of the owner's settings, and once a minute (other processes). */
  watch(owner: string, fn: () => void | Promise<void>): () => void {
    const off = this.events.on(owner, coreEvents.settingsChanged.name, (payload) =>
      (payload as { moduleId: string }).moduleId === owner ? fn() : undefined,
    );
    const stop = this.jobs.forOwner(owner).every('reload-settings', 60_000, fn);
    return () => {
      off();
      stop();
    };
  }

  /** The stored row; secret fields are never in it. */
  async read(moduleId: string): Promise<SettingsRow> {
    const [row] = await this.db.query<{
      settings: Record<string, unknown>;
      revision: number;
      updated_at: Date;
    }>(
      'SELECT settings, revision, updated_at FROM core_module_settings WHERE game_id = $1 AND module_id = $2',
      [this.gameId, moduleId],
    );
    const secrets = this.registered.get(moduleId)?.secrets ?? [];
    return row
      ? {
          settings: without(row.settings, secrets),
          revision: row.revision,
          updatedAt: row.updated_at,
        }
      : { settings: {}, revision: 0, updatedAt: null };
  }

  /**
   * The settings parsed, the stored row laid over the defaults field by field as the
   * settings screen shows them, so a row that holds only part of an object still reads.
   */
  async get<S extends z.ZodTypeAny>(moduleId: string, schema: S): Promise<z.output<S>> {
    const { settings } = await this.read(moduleId);
    const row = without(settings, secretsIn(schema));
    const defaults = schema.safeParse({});
    const value =
      defaults.success && shapeOf(schema) ? merge(schema, defaults.data as Values, row) : row;
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new Error(
        `settings for ${moduleId} are invalid: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    return parsed.data;
  }

  /** Replaces the stored row as it is (tests and tools), secret fields left out. */
  async set(moduleId: string, value: Record<string, unknown>): Promise<void> {
    const clean = without(value, this.registered.get(moduleId)?.secrets ?? []);
    await this.db.query(
      `INSERT INTO core_module_settings (game_id, module_id, settings, revision)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (game_id, module_id) DO UPDATE
         SET settings = EXCLUDED.settings, revision = core_module_settings.revision + 1,
             updated_at = now()`,
      [this.gameId, moduleId, JSON.stringify(clean)],
    );
    await this.changed(moduleId, []);
  }

  /**
   * Writes the row if it is still at `revision` (0: none yet, or one written before rows had
   * revisions). Undefined when someone else saved in between. Revisions only go up (a reset
   * raises it too), so a save that started from an older one never lands.
   */
  async write(
    moduleId: string,
    value: Record<string, unknown>,
    revision: number,
    db: { query: CorePersistence['query'] } = this.db,
  ): Promise<{ revision: number } | undefined> {
    const clean = JSON.stringify(without(value, this.registered.get(moduleId)?.secrets ?? []));
    const [row] =
      revision === 0
        ? await db.query<{ revision: number }>(
            `INSERT INTO core_module_settings (game_id, module_id, settings, revision)
             VALUES ($1, $2, $3, 1)
             ON CONFLICT (game_id, module_id) DO UPDATE
               SET settings = EXCLUDED.settings, revision = core_module_settings.revision + 1,
                   updated_at = now()
               WHERE core_module_settings.revision = 0
             RETURNING revision`,
            [this.gameId, moduleId, clean],
          )
        : await db.query<{ revision: number }>(
            `UPDATE core_module_settings
             SET settings = $3, revision = revision + 1, updated_at = now()
             WHERE game_id = $1 AND module_id = $2 AND revision = $4
             RETURNING revision`,
            [this.gameId, moduleId, clean, revision],
          );
    return row;
  }

  /**
   * Empties a module's stored settings, so every field is its default again. The row stays
   * with a higher revision, so a screen opened before the reset cannot save over it.
   */
  async reset(moduleId: string): Promise<boolean> {
    const rows = await this.db.query(
      `UPDATE core_module_settings SET settings = '{}', revision = revision + 1, updated_at = now()
       WHERE game_id = $1 AND module_id = $2 AND settings <> '{}'::jsonb
       RETURNING module_id`,
      [this.gameId, moduleId],
    );
    if (rows.length > 0) await this.changed(moduleId, []);
    return rows.length > 0;
  }

  /**
   * Tells the module its settings changed and waits for it to reload them, so a save
   * answers once the change is in effect. A module that fails to reload is logged.
   */
  async changed(moduleId: string, paths: string[]): Promise<void> {
    await this.events
      .emitAndWait(coreEvents.settingsChanged.name, { moduleId, paths })
      .catch(() => undefined);
  }
}
