import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { standardEvents } from '@mmorpg/sdk';
import { coreMigrations, DEPLOY_MIGRATION } from './db/core-migrations.js';
import { MIGRATION_LOCK } from './db/persistence.js';
import type { CoreLogger } from './logger.js';
import type { Server } from './server.js';

/**
 * What a deployed server does at start beyond the kernel's own boot (B9.0b): its public
 * address, a wipe asked for with a word, and the first staff account. All of it comes from
 * environment variables, so a host with no shell (Railway) needs nothing typed on the
 * server; see docs/deploy.md.
 */

/**
 * Held shared by every deployed server for as long as it runs (`holdLive`), and alone by a
 * reset while it empties the database (`resetOnce`).
 */
export const LIVE_LOCK = 0x6d6d6c;
/** Where a reset asks the running servers to stop. */
const RESET_CHANNEL = 'mmorpg_reset';
/** The live lock's connection, as pg_stat_activity names it. */
export const LIVE_NAME = 'mmorpg live lock';

/**
 * The game's public address for the links in mails and the editor's Play from here:
 * PUBLIC_URL, else Railway's own domain (RAILWAY_PUBLIC_DOMAIN) over HTTPS, without a
 * trailing slash. Undefined when neither is set (development: the defaults point at Vite).
 * Throws for an address that is not one.
 */
export function publicUrlFrom(env: NodeJS.ProcessEnv): string | undefined {
  const set = env.PUBLIC_URL?.trim() || undefined;
  const railway = env.RAILWAY_PUBLIC_DOMAIN?.trim() || undefined;
  const url = set ?? (railway && `https://${railway}`);
  if (url === undefined) return undefined;
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    throw new Error('PUBLIC_URL must be an address such as https://play.example.com');
  }
  return url.replace(/\/+$/, '');
}

/** Whether a reset word already emptied this database (no table: a new database). */
async function wordDone(client: pg.Client, word: string): Promise<boolean> {
  const { rows } = await client.query<{ known: boolean }>(
    "SELECT to_regclass('public.core_resets') IS NOT NULL AS known",
  );
  if (!rows[0]!.known) return false;
  const done = await client.query('SELECT 1 FROM core_resets WHERE word = $1', [word]);
  return (done.rowCount ?? 0) > 0;
}

/**
 * Empties the database for a reset word (RESET_DATABASE), as `pnpm db:reset` does, unless
 * that word already emptied it. Run before the server is built. Returns whether it emptied
 * the database.
 *
 * Railway starts a new deployment while the old one still serves players, so the running
 * servers are asked to stop first (they save their players and exit, `holdLive`), and the
 * wipe waits until none is left, at most `waitMs`: a server left running would write its
 * players into the new game, over the new characters with the same ids. The word is kept
 * in the same transaction as the wipe, so a second start with it (a double click, a
 * restart while seeding) leaves the new game and its server alone, even one that was
 * already waiting; a new word wipes it again.
 */
export async function resetOnce(
  databaseUrl: string,
  word: string,
  waitMs = 120_000,
): Promise<boolean> {
  const client = new pg.Client({ connectionString: databaseUrl });
  // A dropped connection fails the step under way (the boot then fails), not the process.
  client.on('error', () => undefined);
  await client.connect();
  try {
    // Asked again each second: a server may start meanwhile, and it hears only from then.
    const until = Date.now() + waitMs;
    for (;;) {
      // Checked each time: a start with the same word that got there first (a double
      // click) has emptied the database already, and its new server must not be stopped.
      if (await wordDone(client, word)) return false;
      await client.query('SELECT pg_notify($1, $2)', [RESET_CHANNEL, word]);
      const { rows } = await client.query<{ got: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS got',
        [LIVE_LOCK],
      );
      if (rows[0]!.got) break;
      if (Date.now() > until) {
        throw new Error(`a server on this database did not stop within ${waitMs / 1000} s`);
      }
      await sleep(1000);
    }
    try {
      await client.query('BEGIN');
      try {
        // No other process migrates meanwhile.
        await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
        if (await wordDone(client, word)) {
          await client.query('ROLLBACK');
          return false;
        }
        await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
        await client.query(coreMigrations.find((m) => m.id === DEPLOY_MIGRATION)!.sql);
        await client.query('INSERT INTO core_resets (word) VALUES ($1)', [word]);
        await client.query('COMMIT');
        return true;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [LIVE_LOCK]);
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** A running server's hold on the database (holdLive). */
export interface LiveHold {
  close(): Promise<void>;
}

/**
 * Marks this process as a server running on the database until it ends (B9.0b): it holds
 * the live lock shared, so a reset waits for it, and listens for resets, calling `onReset`
 * when another start is about to empty the database (resetOnce); the server should then
 * save its players and stop, as for a redeploy. Waits while a reset is under way, so a
 * server never boots on a database that is being emptied. A lost connection is made again.
 */
export async function holdLive(
  databaseUrl: string,
  onReset: () => void,
  log: CoreLogger,
): Promise<LiveHold> {
  let closed = false;
  let client: pg.Client | undefined;
  const retry = (ms: number): void => {
    setTimeout(() => {
      if (closed) return;
      connect(true).catch((err: unknown) => {
        log.warn('the live lock cannot be taken yet', { err: String(err) });
        retry(5000);
      });
    }, ms).unref();
  };
  const connect = async (again: boolean): Promise<void> => {
    const c = new pg.Client({ connectionString: databaseUrl, application_name: LIVE_NAME });
    c.on('error', (err) => {
      // Before it holds the lock, the step under way fails instead.
      if (closed || client !== c) return;
      client = undefined;
      log.warn('the live lock was lost: taking it again', { err: String(err) });
      void c.end().catch(() => undefined);
      retry(1000);
    });
    c.on('notification', (n) => {
      if (n.channel === RESET_CHANNEL) onReset();
    });
    try {
      await c.connect();
      // Listening first, so a server holding the lock always hears a reset.
      await c.query(`LISTEN ${RESET_CHANNEL}`);
      await c.query('SELECT pg_advisory_lock_shared($1)', [LIVE_LOCK]);
    } catch (err) {
      await c.end().catch(() => undefined);
      throw err;
    }
    if (closed) {
      await c.end().catch(() => undefined);
      return;
    }
    client = c;
    if (again) log.info('the live lock is held again', {});
  };
  await connect(false);
  return {
    close: async () => {
      closed = true;
      await client?.end().catch(() => undefined);
    },
  };
}

/**
 * The first staff account (STAFF_EMAIL): the account with this email gets the admin role
 * through the console command `accounts.role`, at start when it exists, else as soon as
 * someone signs in (`account.signed-in`; signing up in the game signs in). Staff roles
 * count once the email is confirmed, where the server asks for that (accounts, B3.1f: not
 * while mail is not set up), and, in production, after an authenticator code. The role is
 * given only when the email counts at that moment, never parked on an unconfirmed account.
 * Where it is not asked for, whoever signs up first with the email gets the role: the owner
 * signs up with it before sharing the address. Otherwise someone else who signs up with the
 * email first cannot confirm it: the link goes to that mailbox. Returns a function that stops it.
 */
export function grantStaff(server: Server, email: string): () => void {
  let done = false;
  let told = false;
  let toldUnconfirmed = false;
  let queue = Promise.resolve();
  const attempt = async (): Promise<void> => {
    if (done) return;
    const result = await server.executeCommand('accounts.role', {
      email,
      role: 'admin',
      whenConfirmed: true,
    });
    if (result.ok) {
      stop();
      server.log.info('STAFF_EMAIL has the admin role', {});
    } else if (result.error.startsWith('unknown command')) {
      stop();
      server.log.warn('STAFF_EMAIL needs the accounts module', {});
    } else if (result.error.includes('not confirmed yet')) {
      // Not parked on an unconfirmed account: it is given once the email is confirmed.
      if (!toldUnconfirmed) {
        toldUnconfirmed = true;
        server.log.info('STAFF_EMAIL is not confirmed yet: open the link in the mail', {});
      }
    } else if (!told) {
      told = true;
      server.log.info('STAFF_EMAIL has no account yet: sign up with it in the game', {});
    }
  };
  // One try at a time, in order, so the role is granted once.
  const tryNow = (): void => {
    queue = queue
      .then(attempt)
      .catch((err: unknown) =>
        server.log.error('STAFF_EMAIL could not be given the admin role', { err: String(err) }),
      );
  };
  // Signing in is the usual moment; confirming the email also tries, so the order the owner
  // does things in (sign up, confirm, sign in again) never matters.
  const offs = [
    server.events.on('core', standardEvents.accountSignedIn.name, tryNow),
    server.events.on('core', standardEvents.accountEmailConfirmed.name, tryNow),
  ];
  const stop = (): void => {
    done = true;
    for (const off of offs) off();
  };
  tryNow();
  return stop;
}
