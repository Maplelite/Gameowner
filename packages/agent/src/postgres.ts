import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, chown, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { allowedEnv } from './game.js';
import { chownTree } from './users.js';

/**
 * The app's own Postgres (H1): the npm package embedded-postgres carries the server for
 * Windows and Linux (only its program files are used: this file runs initdb and postgres
 * itself, so no password file lands in the shared temp folder and no program gets the agent's
 * environment), the data lives in a folder beside the app, and only this computer can reach it
 * (127.0.0.1, with a password the app made).
 */

export const DATABASE_NAME = 'mmorpg';
export const PREFERRED_PORT = 5432;

/** Whether nothing listens on this port of this computer. */
export function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

/**
 * Ports this process has handed out to a database that may not be listening yet. Two installs
 * of one agent that start together would otherwise both find 5432 free (the first database
 * takes a while to open it) and one of them would fail.
 */
const claimed = new Set<number>();

/** The first free port from `from` upwards (5432 when it is free, else 5433, ...). */
export async function pickPort(from = PREFERRED_PORT, tries = 200): Promise<number> {
  for (let port = from; port < from + tries; port++) {
    if (!claimed.has(port) && (await portFree(port))) return port;
  }
  throw new Error(`No free port found from ${from} to ${from + tries - 1}.`);
}

/** The folder of the platform package that holds Postgres's files (native/bin, native/lib). */
function nativeDir(): string {
  const platformPackage = `@embedded-postgres/${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  // (Not import.meta.resolve: the test runner does not have it.)
  const epFile = createRequire(import.meta.url).resolve('embedded-postgres');
  const entry = createRequire(epFile).resolve(platformPackage);
  return join(dirname(entry), '..', 'native');
}

/**
 * The platform package keeps some library links as a list (native/pg-symlinks.json) that its
 * install step turns into links. A zip or an install with no scripts has not: make them here.
 */
async function hydrateLinks(native: string): Promise<void> {
  if (process.platform === 'win32') return;
  let list: { source: string; target: string }[] = [];
  try {
    list = JSON.parse(await readFile(join(native, 'pg-symlinks.json'), 'utf8')) as typeof list;
  } catch {
    return;
  }
  const { symlink } = await import('node:fs/promises');
  const { relative, resolve } = await import('node:path');
  const root = join(native, '..');
  for (const { source, target } of list) {
    const from = resolve(root, source);
    const to = resolve(root, target);
    try {
      await symlink(relative(dirname(to), from), to);
    } catch {
      // Already there.
    }
  }
}

export interface PostgresOptions {
  dataDir: string;
  password: string;
  onLog: (line: string) => void;
  /**
   * Linux, agent running as root: run the database as this account (the install's own user,
   * users.ts) instead of `postgres`, so one install's database files cannot be read by another's.
   */
  runAs?: { uid: number; gid: number };
}

/** Whether this process is root on Linux: Postgres refuses to run as root. */
export const isRoot = () => process.platform !== 'win32' && process.getuid?.() === 0;

/** The uid and gid of the `postgres` user, when this process is root; none while it does not exist. */
function runAs(): { uid?: number; gid?: number } {
  if (!isRoot()) return {};
  try {
    return {
      uid: Number(execSync('id -u postgres', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()),
      gid: Number(execSync('id -g postgres', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()),
    };
  } catch {
    return {};
  }
}

/**
 * The environment of every Postgres program: the same allowed list as a game's (game.ts), so
 * nothing of the agent's own (a key, a token, NODE_OPTIONS, LD_PRELOAD) sits in a process the
 * install's account owns and whose superuser the game signs in as.
 */
export function databaseEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = allowedEnv(base);
  for (const name of Object.keys(env)) if (name.toUpperCase() === 'TWO_STEP') delete env[name];
  return { ...env, LC_MESSAGES: 'C' };
}

const exe = (name: string) =>
  join(nativeDir(), 'bin', process.platform === 'win32' ? `${name}.exe` : name);

export class AppPostgres {
  private child?: ChildProcess;
  port = 0;
  running = false;

  constructor(private readonly o: PostgresOptions) {}

  /** The account the database runs as: the install's own, else `postgres` (as root), else this one. */
  private ids(): { uid?: number; gid?: number } {
    return isRoot() && this.o.runAs ? this.o.runAs : runAs();
  }

  get url(): string {
    return `postgres://postgres:${encodeURIComponent(this.o.password)}@127.0.0.1:${this.port}/${DATABASE_NAME}`;
  }

  private log(text: string) {
    for (const line of text.split(/\r?\n/)) if (line.trim()) this.o.onLog(line.trimEnd());
  }

  private connection(port: number, database = 'postgres') {
    return new pg.Client({
      host: '127.0.0.1',
      port,
      user: 'postgres',
      password: this.o.password,
      database,
    });
  }

  /** A Postgres this app started earlier and left running (the app was killed): use it. */
  private async adopt(): Promise<boolean> {
    const pidFile = join(this.o.dataDir, 'postmaster.pid');
    if (!existsSync(pidFile)) return false;
    const port = Number(readFileSync(pidFile, 'utf8').split('\n')[3]);
    if (!port) return false;
    const client = this.connection(port);
    try {
      await client.connect();
      await client.end();
    } catch {
      return false;
    }
    this.port = port;
    claimed.add(port);
    return true;
  }

  async start(): Promise<void> {
    if (this.running) return;
    try {
      await this.doStart();
    } catch (err) {
      // Not running: the port goes back.
      if (!this.child) claimed.delete(this.port);
      throw err;
    }
  }

  private async doStart(): Promise<void> {
    const native = nativeDir();
    await hydrateLinks(native);
    await mkdir(dirname(this.o.dataDir), { recursive: true });
    // As root, Postgres runs as another user that must walk down to the data folder (also to
    // stop a database an earlier run left running). An install's own user only needs to enter
    // the folder, not to list it.
    if (isRoot()) await chmod(dirname(this.o.dataDir), this.o.runAs ? 0o711 : 0o755);
    if (await this.adopt()) {
      this.log('Using the database that was left running.');
    } else {
      const root = isRoot();
      // Postgres will not run as root: on a root-only Linux box it runs as the `postgres`
      // user, which must be able to walk down to the data folder.
      if (root) await this.warnIfNotReachable();
      this.port = await pickPort();
      claimed.add(this.port);
      if (root && this.ids().uid === undefined) await this.makePostgresUser();
      const ids = this.ids();
      if (root && ids.uid === undefined) {
        throw new Error(
          'Postgres cannot run as root and there is no `postgres` user to run it as.',
        );
      }
      if (!existsSync(join(this.o.dataDir, 'PG_VERSION'))) {
        this.log('Making the database for the first time (about a minute).');
        await this.initdb(ids);
      } else if (root && ids.uid !== undefined) {
        // A folder made under another account (an earlier run without one): handed over once.
        // (Never after initdb: the install's account can write the tree and root must not
        // follow what it puts there.)
        const owner = (await stat(this.o.dataDir)).uid;
        if (owner !== ids.uid) await chownTree(this.o.dataDir, { uid: ids.uid, gid: ids.gid! });
      }
      if (root) await chmod(this.o.dataDir, 0o700);
      await this.spawnPostgres(ids);
    }
    await this.ensureDatabase();
    this.running = true;
  }

  /** As root with no `postgres` user: makes it, as the package did. */
  private async makePostgresUser(): Promise<void> {
    try {
      execSync('groupadd postgres', { stdio: 'ignore' });
    } catch {
      // The group may exist.
    }
    try {
      execSync('useradd -g postgres postgres', { stdio: 'ignore' });
    } catch {
      // Reported by the caller when it still cannot be found.
    }
  }

  /**
   * Runs initdb, as the account the database will run as. The password file is in a folder
   * made for it (0700, that account's) beside the data folder, not in the shared temp folder,
   * and goes when initdb ends. UTF-8 whatever the computer's language: the game's text is not
   * limited to one code page.
   */
  private async initdb(ids: { uid?: number; gid?: number }): Promise<void> {
    const initdb = exe('initdb');
    await chmod(initdb, 0o755).catch(() => undefined);
    const owner =
      isRoot() && ids.uid !== undefined ? { uid: ids.uid, gid: ids.gid ?? ids.uid } : null;
    const work = await mkdtemp(join(dirname(this.o.dataDir), '.initdb-'));
    try {
      await chmod(work, 0o700);
      await mkdir(this.o.dataDir, { recursive: true, mode: 0o700 });
      const pwfile = join(work, 'password');
      await writeFile(pwfile, `${this.o.password}\n`, { mode: 0o600 });
      if (owner) {
        // Only these three, which this process just made: the folders are not walked.
        for (const path of [work, pwfile, this.o.dataDir]) await chown(path, owner.uid, owner.gid);
      }
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          initdb,
          [
            `--pgdata=${this.o.dataDir}`,
            '--auth=scram-sha-256',
            '--username=postgres',
            `--pwfile=${pwfile}`,
            '--lc-messages=C',
            '--encoding=UTF8',
            '--locale=C',
          ],
          { ...(owner ?? {}), env: databaseEnv(), windowsHide: true },
        );
        let errors = '';
        child.stdout.on('data', (chunk: Buffer) => this.log(chunk.toString('utf8')));
        child.stderr.on('data', (chunk: Buffer) => {
          errors += chunk.toString('utf8');
          this.log(`[STDERR] ${chunk.toString('utf8')}`);
        });
        child.once('error', reject);
        child.once('close', (code, signal) =>
          code === 0
            ? resolve()
            : reject(
                new Error(
                  `Postgres init script failed (code: ${code ?? 'null'}, signal: ${signal ?? 'null'}). ERROR OUTPUT: ${errors}`,
                ),
              ),
        );
      });
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Starts postgres itself rather than through the package, which kills it outright when it
   * stops on Windows and ties it to our console. On Windows it gets a console of its own
   * (hidden), so closing the app's window does not cut it off before the game has saved.
   */
  private async spawnPostgres(ids: { uid?: number; gid?: number }): Promise<void> {
    if (process.platform === 'win32') return this.startWithPgCtl();
    const postgres = exe('postgres');
    await chmod(postgres, 0o755).catch(() => undefined);
    const child = spawn(
      postgres,
      [
        '-D',
        this.o.dataDir,
        '-p',
        String(this.port),
        '-c',
        'listen_addresses=127.0.0.1',
        // No Unix socket: the agent and the game use 127.0.0.1. The socket and its lock file
        // would be in the shared /tmp, where a lock left by another account (a database that
        // was killed) stops this one from starting.
        '-c',
        'unix_socket_directories=',
      ],
      {
        ...ids,
        // A process group of its own: Ctrl+C or a closed terminal reaches the manager only, which
        // stops the game first and the database after it.
        detached: true,
        env: databaseEnv(),
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    this.child = child;
    child.stderr!.on('data', (chunk: Buffer) => this.log(chunk.toString('utf8')));
    let gone = false;
    child.once('exit', (code) => {
      gone = true;
      // Ended on its own after it was up (killed, out of disk): the next Launch starts it again.
      if (this.child === child) {
        this.child = undefined;
        claimed.delete(this.port);
        if (this.running) {
          this.running = false;
          this.log(`The database stopped on its own (code ${code ?? 'none'}).`);
        }
      }
    });
    child.once('error', () => (gone = true));
    const deadline = Date.now() + 120_000;
    for (;;) {
      if (gone) throw new Error('The database stopped while starting. See the log above.');
      if (Date.now() > deadline) throw new Error('The database did not start in 2 minutes.');
      const client = this.connection(this.port);
      client.on('error', () => undefined);
      try {
        await client.connect();
        await client.end();
        return;
      } catch (err) {
        await client.end().catch(() => undefined);
        // Wrong password means it is up (and the settings file does not match the data).
        if (/password authentication failed/.test((err as Error).message)) return;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  /** A home under a folder the `postgres` user cannot enter (such as /root) fails later and obscurely. */
  private async warnIfNotReachable(): Promise<void> {
    for (let dir = dirname(this.o.dataDir); dirname(dir) !== dir; dir = dirname(dir)) {
      const { mode } = await stat(dir).catch(() => ({ mode: 0o777 }));
      if ((mode & 0o001) === 0) {
        this.log(
          `The folder ${dir} cannot be entered by the postgres user. If the database does not start, move the app out of it (for example to /opt) or run chmod o+x on it.`,
        );
        return;
      }
    }
  }

  /**
   * Windows: postgres.exe refuses to run when it holds administrator rights (the app was
   * started with "Run as administrator"). pg_ctl start gives it a restricted token. It runs
   * in a hidden console of its own, so closing the app's window does not cut it off.
   */
  private startWithPgCtl(): Promise<void> {
    const logFile = join(dirname(this.o.dataDir), 'postgres.log');
    return new Promise((resolve, reject) => {
      const p = spawn(
        exe('pg_ctl'),
        [
          'start',
          '-w',
          '-t',
          '120',
          '-D',
          this.o.dataDir,
          '-o',
          `-p ${this.port} -c listen_addresses=127.0.0.1`,
          '-l',
          logFile,
        ],
        { detached: true, windowsHide: true, stdio: 'ignore', env: databaseEnv() },
      );
      p.once('error', reject);
      p.once('exit', async (code) => {
        if (code === 0) return resolve();
        const tail = await readFile(logFile, 'utf8')
          .then((t) => t.trim().split(/\r?\n/).slice(-5).join(' '))
          .catch(() => '');
        reject(new Error(`The database did not start (pg_ctl exited ${code}). ${tail}`.trim()));
      });
    });
  }

  private async ensureDatabase(): Promise<void> {
    const client = this.connection(this.port);
    try {
      await client.connect();
    } catch (err) {
      throw new Error(
        `Cannot sign in to the database (${(err as Error).message}). If data/app.json was deleted or replaced, put the old one back.`,
      );
    }
    try {
      const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
        DATABASE_NAME,
      ]);
      if (found.rowCount === 0) await client.query(`CREATE DATABASE ${DATABASE_NAME}`);
      const encoding = await client.query<{ e: string }>(
        `SELECT pg_encoding_to_char(encoding) e FROM pg_database WHERE datname = $1`,
        [DATABASE_NAME],
      );
      if (encoding.rows[0]?.e !== 'UTF8') {
        throw new Error(
          `The database uses the text encoding ${encoding.rows[0]?.e}, not UTF-8, so some letters of the game cannot be saved. Delete the data/postgres folder (it holds no game yet) and start again.`,
        );
      }
    } finally {
      await client.end();
    }
  }

  /**
   * pg_ctl stop: `fast` waits for the clients to be cut and the data to be written; `immediate`
   * (after a fast stop that did not finish, 21 November) stops at once and the database recovers
   * on its next start, which is safe.
   */
  private pgCtlStop(mode: 'fast' | 'immediate' = 'fast'): Promise<void> {
    return new Promise((resolve, reject) => {
      const p = spawn(
        exe('pg_ctl'),
        ['stop', '-D', this.o.dataDir, '-m', mode, '-w', '-t', mode === 'fast' ? '180' : '60'],
        {
          ...this.ids(),
          env: databaseEnv(),
          windowsHide: true,
        },
      );
      p.on('error', reject);
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`pg_ctl exited ${code}`))));
    });
  }

  async stop(): Promise<void> {
    if (!this.running && !this.child) return;
    this.running = false;
    const child = this.child;
    this.child = undefined;
    try {
      // A fast stop that timed out left the database running, so the next start failed (the
      // update of 21 November): then stop it at once.
      await this.pgCtlStop().catch(() => this.pgCtlStop('immediate'));
    } finally {
      claimed.delete(this.port);
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      await Promise.race([
        new Promise((r) => child.once('exit', r)),
        new Promise((r) => setTimeout(r, 15_000)),
      ]);
    }
  }
}
