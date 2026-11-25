import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isRoot, portFree } from './postgres.js';
import { gamePortReserved, Install, type InstallOptions } from './install.js';
import { takeLock } from './lock.js';
import type { GameLimits } from './game.js';

import { DEFAULT_GAME_PORT } from './settings.js';
import { canSwitchUsers, checkInstallId, LinuxUsers, type UserProvider } from './users.js';

/**
 * The host agent (H5a, hub design 8.1): many installs on one machine, each with its own folder,
 * Postgres, game port and (Linux, agent running as root) account. The hub link comes later
 * (H5b); here the agent holds the installs and keeps them apart.
 *
 *   <home>/agent.json         the installs this agent has (and, later, its machine id and keys)
 *   <home>/installs/<id>/     one install: data/app.json, data/postgres, backups/ (as the server app had)
 *
 * The server app (one install, its folder as it always was) is `attach` without a home.
 */

export interface AgentOptions {
  /** The game's files, shared by every install: packages/, modules/, modules.json, the built apps. */
  appDir: string;
  /** The agent's folder. Without one the agent holds only what `attach` gives it and writes no agent.json. */
  home?: string;
  /**
   * Whether each install runs as an account of its own: 'auto' (the default) does it when the
   * agent is root on Linux, 'off' never does, or a provider (tests). See `isolation`.
   */
  users?: 'auto' | 'off' | UserProvider;
  /** Ports that belong to something else on this computer (the owner's game, the hub): never given to a new install. */
  reservedPorts?: () => number[];
  /** Options every install gets (the node program, timeouts, the launcher's protocol, ...). */
  install?: Omit<
    InstallOptions,
    'home' | 'appDir' | 'id' | 'runAs' | 'checkPort' | 'initialGamePort'
  >;
}

interface AgentFile {
  version: 1;
  installs: { id: string; folder: string; world?: string; limits?: GameLimits }[];
}

/** What a new install is made with (K2): the world it is seeded with, its limits, and settings. */
export interface CreateOptions {
  world?: string;
  limits?: GameLimits;
  /** Written to the install's settings before it first starts (the public address, the website). */
  settings?: {
    publicUrl?: string;
    website?: boolean;
    staffEmail?: string;
    gamePort?: number;
    tunnel?: boolean;
  };
}

export interface Isolation {
  mode: 'users' | 'none';
  /** Why there is none: what the owner is told. */
  reason: string | null;
}

export class Agent extends EventEmitter {
  private readonly installs = new Map<string, Install>();
  private readonly folders = new Map<string, string>();
  /** What each install was made with, kept in agent.json so a restart makes it the same. */
  private readonly extras = new Map<string, { world?: string; limits?: GameLimits }>();
  /** Ids and game ports a `create` has taken but not yet put in `installs` (it awaits in between). */
  private readonly pendingIds = new Set<string>();
  private readonly pendingPorts = new Set<number>();
  private readonly provider: UserProvider | null;
  private releaseLock?: () => Promise<void>;
  private writing: Promise<void> = Promise.resolve();

  readonly isolation: Isolation;

  constructor(private readonly o: AgentOptions) {
    super();
    const users = o.users ?? 'auto';
    if (users === 'off') {
      this.provider = null;
      this.isolation = { mode: 'none', reason: 'Switched off.' };
    } else if (users === 'auto') {
      this.provider = canSwitchUsers() ? new LinuxUsers() : null;
      this.isolation = this.provider
        ? { mode: 'users', reason: null }
        : {
            mode: 'none',
            reason:
              process.platform === 'linux'
                ? 'The agent is not running as root, so every game runs as the same user as the agent.'
                : 'This system has no account per install: every game runs as the agent’s user.',
          };
    } else {
      this.provider = users;
      this.isolation = { mode: 'users', reason: null };
    }
  }

  get home(): string | undefined {
    return this.o.home ? resolve(this.o.home) : undefined;
  }

  private get agentFile(): string {
    return join(this.home!, 'agent.json');
  }

  /**
   * Opens the agent's folder (one agent per folder) and every install it lists. Resolves to
   * `{ heldBy }` when another agent runs in the folder. Call once, first; not for an agent with no home.
   */
  async start(): Promise<{ heldBy: number } | null> {
    if (!this.home) throw new Error('This agent has no folder of its own.');
    // Databases and games run as other accounts and walk through this folder to their own: enter, not list.
    const enter = this.provider !== null || isRoot();
    await mkdir(this.home, { recursive: true, mode: enter ? 0o711 : 0o700 });
    await chmod(this.home, enter ? 0o711 : 0o700);
    const lock = await takeLock(this.home);
    if ('heldBy' in lock) return { heldBy: lock.heldBy };
    this.releaseLock = lock.release;
    const file = await this.readFile();
    for (const { id, folder, world, limits } of file.installs) {
      await this.open(id, resolve(this.home, folder), undefined, { world, limits });
    }
    return null;
  }

  private async readFile(): Promise<AgentFile> {
    try {
      const found = JSON.parse(await readFile(this.agentFile, 'utf8')) as AgentFile;
      if (found.version !== 1 || !Array.isArray(found.installs)) throw new Error('unknown format');
      return found;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, installs: [] };
      throw new Error(`Cannot read ${this.agentFile}: ${(err as Error).message}`);
    }
  }

  /** Writes agent.json (one write at a time; a temp file and a rename, 0600). */
  private persist(): Promise<void> {
    const home = this.home;
    if (!home) return Promise.resolve();
    const file: AgentFile = {
      version: 1,
      installs: [...this.folders].map(([id, folder]) => ({
        id,
        folder: folder.startsWith(`${home}/`) ? folder.slice(home.length + 1) : folder,
        ...this.extras.get(id),
      })),
    };
    this.writing = this.writing.then(async () => {
      const temp = `${this.agentFile}.tmp`;
      await writeFile(temp, JSON.stringify(file, null, 2), { mode: 0o600 });
      await rename(temp, this.agentFile);
    });
    return this.writing;
  }

  /** Another install of this agent has this game port. */
  private portCheck(id: string) {
    return (port: number) => {
      for (const [other, install] of this.installs) {
        if (other !== id && install.gamePort === port) {
          throw new Error(`Port ${port} is used by the install "${other}". Choose another port.`);
        }
      }
    };
  }

  /** Makes an install object for a folder and reads its settings; an unknown folder starts a new install. */
  private async open(
    id: string,
    folder: string,
    initialGamePort?: number,
    extra: { world?: string; limits?: GameLimits } = {},
  ): Promise<Install> {
    checkInstallId(id);
    if (this.installs.has(id)) throw new Error(`There is already an install "${id}".`);
    const user = this.provider ? await this.provider.ensure(id) : null;
    // As root, the database runs as another account (the install's, or `postgres`) that walks
    // through this folder to its data: enter, not list.
    if (isRoot()) await mkdir(folder, { recursive: true, mode: 0o711 });
    const install = new Install({
      ...this.o.install,
      id,
      home: folder,
      appDir: this.o.appDir,
      runAs: user ? { uid: user.uid, gid: user.gid } : undefined,
      checkPort: this.portCheck(id),
      initialGamePort,
      ...(extra.world && { world: extra.world }),
      ...(extra.limits && { limits: extra.limits }),
    });
    await install.init();
    this.installs.set(id, install);
    this.folders.set(id, folder);
    if (extra.world || extra.limits) {
      this.extras.set(id, { world: extra.world, limits: extra.limits });
    }
    return install;
  }

  /**
   * Holds an install whose folder already exists (the server app's own), without writing
   * anything about it in an agent folder.
   */
  attach(id: string, folder: string): Promise<Install> {
    return this.open(id, resolve(folder));
  }

  /** Makes a new install in `installs/<id>/` with a free game port. */
  async create(
    id = `i${randomBytes(4).toString('hex')}`,
    options: CreateOptions = {},
  ): Promise<Install> {
    if (!this.home) throw new Error('This agent has no folder to make installs in.');
    checkInstallId(id);
    if (this.installs.has(id) || this.pendingIds.has(id)) {
      throw new Error(`There is already an install "${id}".`);
    }
    this.pendingIds.add(id);
    let port: number | undefined;
    try {
      const enter = this.provider !== null || isRoot();
      await mkdir(join(this.home, 'installs'), { recursive: true, mode: enter ? 0o711 : 0o700 });
      await chmod(join(this.home, 'installs'), enter ? 0o711 : 0o700);
      port = await this.freeGamePort();
      const install = await this.open(id, join(this.home, 'installs', id), port, options);
      if (options.settings) {
        const now = (await install.info()).settings;
        await install.saveSettings({ ...now, ...options.settings });
      }
      await this.persist();
      return install;
    } finally {
      this.pendingIds.delete(id);
      if (port !== undefined) this.pendingPorts.delete(port);
    }
  }

  /** The first game port from 3000 that no install has and nothing listens on. */
  private async freeGamePort(): Promise<number> {
    const reserved = this.o.reservedPorts?.() ?? [];
    const taken = (port: number) =>
      reserved.includes(port) ||
      this.pendingPorts.has(port) ||
      // A game's port, or the one a hosted game's website keeps for it while the game is stopped.
      gamePortReserved(port) ||
      [...this.installs.values()].some((i) => i.gamePort === port);
    for (let port = DEFAULT_GAME_PORT; port < 65_535; port++) {
      if (taken(port)) continue;
      if (await portFree(port)) {
        // Taken before anything else awaits: a second create at once does not get it.
        if (taken(port)) continue;
        this.pendingPorts.add(port);
        return port;
      }
    }
    throw new Error('No free game port.');
  }

  /** A licence went up or down: the install's next start runs with these limits (and a restart of the agent keeps them). */
  async setLimits(id: string, limits: GameLimits): Promise<void> {
    const install = this.installs.get(id);
    if (!install) throw new Error(`There is no install "${id}".`);
    install.setLimits(limits);
    this.extras.set(id, { ...this.extras.get(id), limits });
    await this.persist();
  }

  /**
   * Takes an install away for good (K2: a game that failed to come up): stops it and its
   * database, forgets it in agent.json and deletes its folder, so its port and disk are free.
   * Only an install this agent made (under installs/) can be removed.
   */
  async remove(id: string): Promise<void> {
    const install = this.installs.get(id);
    const folder = this.folders.get(id);
    if (!install || !folder || !this.home) throw new Error(`There is no install "${id}".`);
    if (resolve(dirname(folder)) !== resolve(this.home, 'installs')) {
      throw new Error(`The install "${id}" was not made by this agent and is not removed.`);
    }
    await install.quit();
    this.installs.delete(id);
    this.folders.delete(id);
    this.extras.delete(id);
    await this.persist();
    await rm(folder, { recursive: true, force: true });
  }

  get(id: string): Install | undefined {
    return this.installs.get(id);
  }

  list(): { id: string; install: Install }[] {
    return [...this.installs].map(([id, install]) => ({ id, install }));
  }

  /** Stops every install (everyone saved, a last backup, the databases) and lets go of the folder. */
  async quit(): Promise<void> {
    await Promise.all([...this.installs.values()].map((i) => i.quit()));
    await this.releaseLock?.().catch(() => undefined);
    this.releaseLock = undefined;
  }
}
