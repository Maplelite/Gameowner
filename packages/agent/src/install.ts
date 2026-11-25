import { mirrorSite, SITE_MIRROR_ENV } from './site-mirror.js';
import {
  ensureSite,
  goBackSite,
  installSite,
  readSiteState,
  SITE_ZIP,
  type SiteState,
} from './site-versions.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { chmod, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { dumpDatabase, restoreDatabase } from './dump.js';
import {
  gameEnv,
  readableLine,
  SHUTDOWN_MESSAGE,
  spawnGame,
  checkGameReachable,
  stopGame,
  limitModeFor,
  websiteLimits,
  type GameLimits,
  type LimitMode,
  type RunningGame,
} from './game.js';
import { portFree, AppPostgres } from './postgres.js';
import { platformTarget, ReleaseSource, scrub, type Release } from './releases.js';
import { backupName, keepBackups, nextBackupAt, parseBackupName } from './rotation.js';
import { KeysService } from './keys.js';
import {
  checkEditable,
  checkReleaseToken,
  loadSettings,
  saveSettings,
  type AppSettings,
  type EditableSettings,
} from './settings.js';
import { GameSaves } from './save-game.js';
import { mayRestart, transition, type GameEvent, type Status } from './state.js';
import {
  checkUnpacked,
  cleanLeftovers,
  clearState,
  EXIT_FOR_SWAP,
  LAUNCHER_PROTOCOL,
  nextDir,
  previousVersion,
  readRelease,
  readResult,
  readState,
  unpackRelease,
  updateDir,
  writePlan,
  writeResult,
  writeState,
  type ReleaseFile,
  type UpdateResult,
  type UpdateState,
} from './update.js';

/**
 * How long a start may take before the app gives up (and an update goes back): 30 minutes, since
 * a first start that sets up much new content takes over 5 (21 November).
 */
export const START_TIMEOUT_MS = 30 * 60_000;

/**
 * One install's lifecycle (H1, moved here by H5a; the server app calls it the manager): owns the
 * install's Postgres and the game server and does what the control panel's buttons ask. One
 * thing at a time: while it launches, stops, saves or restores, a second request is refused with
 * a sentence the panel can show. The agent (agent.ts) holds many of these.
 */

/** One database saved before an update by the machine's other installs (a game, the hub): K4. */
export interface ExtraBackup {
  install: string;
  label: string;
  backup: string;
}

/**
 * What an update does for the rest of the machine (K4): back up every game's database and the
 * hub's before the new version starts, and put them all back when the way back restores data.
 * A failed backup of any one throws, and the update stops with nothing changed.
 */
export interface UpdateExtras {
  backup(): Promise<ExtraBackup[]>;
  restore(list: ExtraBackup[]): Promise<void>;
}

export interface InstallOptions {
  /** K4: what an update and a way back do for the machine's other installs (games, the hub). */
  updateExtras?: UpdateExtras;
  /** The install's id under the agent (lower case letters, digits, dashes); only used in the log. */
  id?: string;
  /** Linux, agent running as root: the account this install's database and game run as (users.ts). */
  runAs?: { uid: number; gid: number };
  /**
   * Throws a sentence when another install of the agent already has this game port. Without an
   * agent (one install) there is nothing to check.
   */
  checkPort?: (port: number) => void;
  /** The game port a new install starts with (the agent picks a free one); settings.ts has the default. */
  initialGamePort?: number;
  /** The world a new game is seeded with (the starter world `demo` for a creator's game; default `opening`). */
  world?: string;
  /** What this game may use: its memory and CPU, applied when it starts (game.ts gameCommand). */
  limits?: GameLimits;
  /** The folder with data/ and backups/ in it (beside the app). */
  home: string;
  /** The game's files: packages/, modules/, modules.json and the built apps. */
  appDir: string;
  /** The node program that runs the game (default: the one running the manager). */
  node?: string;
  /**
   * Tests only: a backup every this many milliseconds, in place of the schedule in Settings
   * (H4g). The schedule's on/off switch still applies.
   */
  backupEveryMs?: number;
  /** Where the built apps are, relative to appDir. */
  clientDir?: string;
  editorDir?: string;
  /** How long the game has to start and to stop. */
  startTimeoutMs?: number;
  stopGraceMs?: number;
  /** Starts the game (and the hub) again when it ends on its own (default true). */
  autoRestart?: boolean;
  /** How this computer's home network address is found (default: `networkAddress()`). Tests give a fixed one. */
  networkAddress?: () => string | null;
  /** How long the players read a message before the game stops (default 3 seconds). */
  stopNoticeMs?: number;
  /**
   * What the launcher that started this app can do (KICHI_LAUNCHER; 0 or absent: nothing).
   * An Update needs 2 and an `exit` to hand over to it.
   */
  launcherProtocol?: number;
  /** Ends this process with a code, after releasing the panel and the folder (main.ts). */
  exit?: (code: number) => Promise<void> | void;
  /** The GitHub API to list and fetch releases from (tests use a local one). */
  releaseApi?: string;
  /** The release key's public half (tests give their own; default release-key.ts). */
  releaseKey?: string;
  /** The platform's name in the release zips (default: this one). */
  releaseTarget?: string;
}

export interface LogLine {
  id: number;
  at: string;
  source: 'app' | 'hub' | 'game' | 'database';
  text: string;
}

export interface BackupInfo {
  name: string;
  at: string;
  size: number;
  pinned: boolean;
  /** For a pinned save: what it was made before. */
  kind: 'restore' | 'update' | null;
}

/** A released version as the panel shows it (no download addresses: the manager looks them up). */
export interface ReleaseView {
  tag: string;
  name: string;
  notes: string;
  publishedAt: string;
  /** Newer or older than the running version, or the running one; unknown for a copy with no version. */
  relation: 'newer' | 'running' | 'older' | 'unknown';
  problem: string | null;
}

export interface VersionsInfo {
  /** The running version's tag; null for a copy made from the repository. */
  running: string | null;
  /** The version Game version can go back to. */
  previous: string | null;
  /** Why the Update button cannot work in this copy, or null. */
  cannotUpdate: string | null;
  source: { repo: string; tokenSet: boolean };
  checked: { at: string; releases: ReleaseView[]; error: string | null } | null;
  /** How the last update or going back ended. */
  last: UpdateResult | null;
}

export interface StatusInfo {
  /** The game's state. The hub (the website, apart from the game) has its own, below. */
  status: Status;
  /** W0s2: the hub, which stays up while the game is stopped, and where the game listens. */
  hub: { status: Status; port: number | null };
  /** The port the game listens on, on this computer only, while it runs; the hub passes to it. */
  gamePort: number | null;
  database: 'stopped' | 'running';
  /** What is being done now ("Launching", "Restoring a backup"), or null. */
  busy: string | null;
  error: string | null;
  players: number | null;
  startedAt: string | null;
  uptimeSeconds: number | null;
  addresses: Addresses;
  settings: EditableSettings;
  /** nextAt: the next scheduled backup (while the game runs, or when it would be if it ran); null when they are off. */
  backups: { count: number; lastAt: string | null; nextAt: string | null; scheduled: boolean };
  lastAnnouncement: { text: string; at: string } | null;
  lastSave: { at: string; url: string; files: number } | null;
  versions: VersionsInfo;
  /**
   * The website's own version, apart from the game's (owner, 16 November): what it serves, the
   * one before, and its released versions once checked. Null where the website does not keep a
   * folder of its own (a copy run from the repository).
   */
  site: {
    version: string | null;
    previous: string | null;
    checked: VersionsInfo['checked'];
  };
  /** How this game's limits are applied (K2): systemd scope, Node's heap size, or none. */
  limits: { mode: LimitMode; memoryMb: number | null; cpu: number | null };
}

const LOG_LINES = 500;
/** Ports taken for a game that is starting or running, across every install of this process: two
 * installs launching at once must not pick the same next free port. */
const reservedGamePorts = new Set<number>();

/** Whether a game of this process holds the port (running, starting, or kept for its website's link). */
export function gamePortReserved(port: number): boolean {
  return reservedGamePorts.has(port);
}

/** Every address the server app's panel shows (`addressesFor`). */
export interface Addresses {
  /** The game, at the public address when one is set, else on this computer. */
  players: string;
  /** The editor, at the public address when one is set, else on this computer. */
  editor: string;
  /** The game on this computer. */
  local: string;
  /** The editor on this computer. */
  localEditor: string;
  /** The game on the home network, or null when this computer is on none. */
  network: string | null;
  /** The editor on the home network, or null when this computer is on none. */
  networkEditor: string | null;
}

/**
 * The one rule for the addresses (issue 37): the game is at `/play/` when the website is at
 * the front (W0w), else at `/`; the editor at `/editor/`; on this computer at
 * `http://localhost:<gamePort>`, on the home network at `http://<network>:<gamePort>`, and for
 * players at the public address when one is set (it never ends in `/`).
 */
export function addressesFor(
  s: Pick<AppSettings, 'gamePort' | 'publicUrl' | 'website'>,
  network: string | null,
): Addresses {
  const game = s.website ? '/play/' : '/';
  const editor = '/editor/';
  const local = `http://localhost:${s.gamePort}`;
  const base = s.publicUrl || local;
  const home = network ? `http://${network}:${s.gamePort}` : null;
  return {
    players: base + game,
    editor: base + editor,
    local: local + game,
    localEditor: local + editor,
    network: home && home + game,
    networkEditor: home && home + editor,
  };
}

/** The first IPv4 address of this computer on a network (not 127.x), or null. */
export function networkAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return null;
}

export class Install extends EventEmitter {
  private settings!: AppSettings;
  private db!: AppPostgres;
  private game?: RunningGame;
  /** The hub process (W0s2): the website and the accounts, apart from the game. */
  private hub?: RunningGame;
  private hubStatus: Status = 'stopped';
  private hubPort: number | null = null;
  private hubStopAsked = false;
  private hubRestarts: number[] = [];
  /** The secret the hub and the game share; made when the hub starts. */
  private linkToken = '';
  /** The settings the running hub was started with (website, tunnel, address, port): a change needs it restarted. */
  private hubSettingsKey = '';
  private status: Status = 'stopped';
  private busy: string | null = null;
  private error: string | null = null;
  private players: number | null = null;
  private startedAt: number | null = null;
  private adminToken = '';
  /**
   * W0s1, W0s2: the token this start of the hub was given for the control panel (the Server tab
   * of the creator hub), and the panel's port. Fresh at every start of the hub, kept in memory only.
   */
  private hubPanelToken = '';
  private panelPort: number | null = null;
  /**
   * The port the running game was started on. A new port saved in Settings applies at the next
   * start, so the door, the health check and the saves must keep using this one: the key and
   * the admin token must never be sent to a port the game is not on (H2c review).
   */
  private runningPort: number | null = null;
  /**
   * A game with no control panel to ask (a hosted game of the hub): the port its game always starts
   * on while its website runs, which the website is told (GAME_URL), so it passes /play, /editor,
   * /painter and /ws there. Chosen when the website starts and kept, reserved, until it stops.
   */
  private linkPort: number | null = null;
  private readonly lines: LogLine[] = [];
  private nextId = 1;
  private backupTimer?: NodeJS.Timeout;
  /** When the backup timer fires next. */
  private backupDue: Date | null = null;
  private healthTimer?: NodeJS.Timeout;
  private crashes: number[] = [];
  private stopAsked = false;
  private lastBackupAt: Date | null = null;
  private lastAnnouncement: { text: string; at: string } | null = null;
  private readonly saves = new GameSaves({
    port: () => this.runningPort ?? this.settings.gamePort,
    token: () => this.adminToken,
    running: () => this.status === 'running',
    log: (line) => this.log('app', line),
  });
  private quitting = false;
  private restartTimer?: NodeJS.Timeout;
  private running: ReleaseFile | null = null;
  private previous: ReleaseFile | null = null;
  private lastUpdate: UpdateResult | null = null;
  private checked: VersionsInfo['checked'] = null;
  /** The website's version and its released versions (site-versions.ts). */
  private siteState: SiteState | null = null;
  private siteChecked: VersionsInfo['checked'] = null;
  /** The website's folder once it is made (SITE_DIR for the website process). */
  private siteDir: string | undefined;

  /** Keys and tokens (H2c): the page in keys.ts. Uses the settings and the game's door. */
  readonly keys: KeysService;

  readonly settingsFile: string;
  readonly backupsDir: string;
  private readonly backupEveryMs: number | undefined;

  constructor(private readonly o: InstallOptions) {
    super();
    this.settingsFile = join(o.home, 'data', 'app.json');
    this.backupsDir = join(o.home, 'backups');
    this.backupEveryMs = o.backupEveryMs;
    this.keys = new KeysService({
      settings: () => this.settings,
      save: async (next) => {
        this.settings = next;
        this.checked = null;
        await saveSettings(this.settingsFile, next);
      },
      door: () =>
        this.status === 'running' && this.adminToken
          ? { port: this.runningPort ?? this.settings.gamePort, token: this.adminToken }
          : null,
      api: o.releaseApi,
      log: (text) => this.log('app', text),
    });
  }

  /** Tells the manager where its control panel listens, so a game it starts can ask it (W0s1). */
  attachControlPanel(port: number): void {
    this.panelPort = port;
  }

  /**
   * Whether `given` is the token the running hub was started with (never true for none, and no
   * good once the hub has stopped). It stays good while the game is stopped: the hub must be able
   * to Launch it again.
   */
  isHubToken(given: string): boolean {
    if (!this.hubPanelToken || this.hubStatus === 'stopped') return false;
    const a = Buffer.from(given);
    const b = Buffer.from(this.hubPanelToken);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Reads the settings (making the secrets the first time). Call once, first. */
  async init(): Promise<void> {
    // The first time: the folder is for this account only (the secrets key, the database and
    // the backups with the players' emails and password hashes are in it).
    const first = !existsSync(this.settingsFile);
    await mkdir(join(this.o.home, 'data'), { recursive: true, mode: 0o700 });
    await chmod(join(this.o.home, 'data'), 0o700).catch(() => undefined);
    if (first) await this.restrictFolder();
    this.settings = await loadSettings(this.settingsFile);
    if (first && this.o.initialGamePort !== undefined) {
      this.settings = { ...this.settings, gamePort: this.o.initialGamePort };
      await saveSettings(this.settingsFile, this.settings);
    }
    this.db = new AppPostgres({
      dataDir: join(this.o.home, 'data', 'postgres'),
      password: this.settings.databasePassword,
      onLog: (text) => this.log('database', text),
      runAs: this.o.runAs,
    });
    await mkdir(this.backupsDir, { recursive: true, mode: 0o700 });
    await chmod(this.backupsDir, 0o700).catch(() => undefined);
    if (this.o.runAs) {
      // The install's own account may walk through the folders down to its database (and no
      // further: it cannot list them). The settings (app.json: the secrets key, the database
      // password, the release token) and the backups stay the agent's, 0600 and 0700.
      await chmod(this.o.home, 0o711);
      await chmod(join(this.o.home, 'data'), 0o711);
    }
    this.running = await readRelease(this.o.appDir);
    this.previous = await previousVersion(this.o.home);
    this.lastUpdate = await readResult(this.o.home);
  }

  /** Windows: only this account, SYSTEM and the administrators may use the app's folder. */
  private async restrictFolder(): Promise<void> {
    if (process.platform !== 'win32') return;
    const user = process.env.USERNAME;
    if (!user) return;
    await new Promise<void>((done) => {
      execFile(
        'icacls',
        [
          this.o.home,
          '/inheritance:r',
          '/grant:r',
          `${user}:(OI)(CI)F`,
          '*S-1-5-18:(OI)(CI)F',
          '*S-1-5-32-544:(OI)(CI)F',
        ],
        { windowsHide: true },
        (err) => {
          if (err) this.log('app', `Could not limit the folder to your account: ${err.message}`);
          done();
        },
      );
    });
  }

  /** Removes the half-written saves a killed app left behind. Only the copy that owns the folder. */
  async cleanPartials(): Promise<void> {
    for (const name of await readdir(this.backupsDir).catch(() => [] as string[])) {
      if (name.endsWith('.dump.partial')) await rm(join(this.backupsDir, name), { force: true });
    }
  }

  // --- the log -------------------------------------------------------------------------

  /** Text with the release token cut out: nothing the app says may carry it. */
  private clean(text: string): string {
    return scrub(text, this.settings?.releaseToken ?? '');
  }

  log(source: LogLine['source'], text: string): void {
    const line: LogLine = {
      id: this.nextId++,
      at: new Date().toISOString(),
      source,
      text: this.clean(text),
    };
    this.lines.push(line);
    if (this.lines.length > LOG_LINES) this.lines.splice(0, this.lines.length - LOG_LINES);
    this.emit('log', line);
  }

  logsSince(id = 0): LogLine[] {
    return this.lines.filter((l) => l.id > id);
  }

  // --- what the panel shows ------------------------------------------------------------

  async info(): Promise<StatusInfo> {
    const port = this.settings.gamePort;
    const backups = await this.listBackups().catch(() => []);
    return {
      status: this.status,
      hub: { status: this.hubStatus, port: this.hubPort },
      gamePort: this.status === 'stopped' ? null : this.runningPort,
      database: this.db.running ? 'running' : 'stopped',
      busy: this.busy,
      error: this.error,
      players: this.status === 'running' ? this.players : null,
      startedAt: this.startedAt === null ? null : new Date(this.startedAt).toISOString(),
      uptimeSeconds:
        this.startedAt === null || this.status !== 'running'
          ? null
          : Math.floor((Date.now() - this.startedAt) / 1000),
      addresses: addressesFor(this.settings, (this.o.networkAddress ?? networkAddress)()),
      settings: {
        staffEmail: this.settings.staffEmail,
        gamePort: port,
        publicUrl: this.settings.publicUrl,
        website: this.settings.website,
        tunnel: this.settings.tunnel,
        releaseRepo: this.settings.releaseRepo,
        backups: this.settings.backups,
      },
      backups: {
        count: backups.length,
        lastAt: backups[0]?.at ?? null,
        nextAt: !this.settings.backups.scheduled
          ? null
          : (this.status === 'running' && this.backupTimer && this.backupDue
              ? this.backupDue
              : this.nextScheduled(new Date())
            ).toISOString(),
        scheduled: this.settings.backups.scheduled,
      },
      limits: {
        mode: limitModeFor(this.o.limits),
        memoryMb: this.o.limits?.memoryMb ?? null,
        cpu: this.o.limits?.cpu ?? null,
      },
      lastAnnouncement: this.lastAnnouncement,
      lastSave: this.saves.last,
      versions: {
        running: this.running?.tag ?? null,
        previous: this.previous?.tag ?? null,
        cannotUpdate: this.cannotSwap(),
        source: { repo: this.settings.releaseRepo, tokenSet: this.settings.releaseToken !== '' },
        checked: this.checked,
        last: this.lastUpdate,
      },
      site: {
        version: this.siteState?.version ?? null,
        previous: this.siteState?.previous ?? null,
        checked: this.siteChecked,
      },
    };
  }

  /** A new limit for the next start (a licence went up or down); a running game keeps its own until then. */
  setLimits(limits: GameLimits): void {
    this.o.limits = limits;
  }

  /**
   * Makes the account of the game's owner: the game's admin, with a password the creator is
   * shown once (K2). The game must be running; it does it through its local door.
   */
  async createAdmin(email: string, password: string, gameName?: string): Promise<void> {
    if (this.status !== 'running') throw new Error('The game is not running.');
    const res = await fetch(
      `http://127.0.0.1:${this.runningPort ?? this.settings.gamePort}/local-admin/create-admin`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${this.adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, ...(gameName && { gameName }) }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!res.ok) throw new Error(`The game did not make the admin account (${res.status}).`);
  }

  get currentStatus(): Status {
    return this.status;
  }
  /** K4: the install's website answers (its hub process runs), even while the game process is stopped. */
  get websiteUp(): boolean {
    return this.hubStatus === 'running';
  }
  get databaseUrl(): string {
    return this.db.url;
  }
  get gamePort(): number {
    return this.settings.gamePort;
  }

  private fire(event: GameEvent) {
    const t = transition(this.status, event);
    if (t.changed) {
      this.status = t.status;
      this.emit('status', this.status);
    }
    return t;
  }

  // --- one thing at a time -------------------------------------------------------------

  private async task<T>(what: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error(`Please wait: ${this.busy.toLowerCase()} is in progress.`);
    this.busy = what;
    this.emit('status', this.status);
    try {
      return await fn();
    } finally {
      this.busy = null;
      this.emit('status', this.status);
    }
  }

  // --- the game ------------------------------------------------------------------------

  /**
   * Launch: the database, the hub, then the game. Resolves when the game answers, or throws why
   * not. A hub that runs already stays as it is, so this is also what starts a stopped game from
   * the creator hub (launchGame).
   */
  launch(): Promise<void> {
    return this.task('Launching the server', async () => {
      if (!this.game) await this.refreshHub();
      await this.doLaunch();
    });
  }

  /** The hub's Launch (W0s2): the same, named for what it does there. */
  launchGame(): Promise<void> {
    return this.task('Launching the game', () => this.doLaunch());
  }

  /**
   * The hub's Stop (W0s2): the players are told, saved and signed out, and the game stops. The
   * hub and the database stay up, so the website and the creator hub keep answering.
   */
  stopGameOnly(message?: string): Promise<void> {
    return this.task('Stopping the game', async () => {
      this.cancelRestart();
      if (!this.game) return;
      const said = message?.trim();
      if (said && this.status === 'running') {
        try {
          await this.announce(said);
          await new Promise((r) => setTimeout(r, this.o.stopNoticeMs ?? 3_000));
        } catch (err) {
          this.log('app', `The players could not be told first: ${(err as Error).message}`);
        }
      }
      await this.doStopGame();
    });
  }

  private releaseGamePort(): void {
    const port = this.runningPort;
    this.runningPort = null;
    // The website's link port stays this game's while the website runs.
    if (port !== null && port !== this.linkPort) reservedGamePorts.delete(port);
    if (!this.hub) this.releaseLinkPort();
  }

  /** The website stopped and the game is not running: its link port is free again. */
  private releaseLinkPort(): void {
    if (this.linkPort === null || this.runningPort === this.linkPort) return;
    reservedGamePorts.delete(this.linkPort);
    this.linkPort = null;
  }

  /** The port the game listens on: the next free one after the public port, on this computer. */
  private async pickGamePort(publicPort: number): Promise<number> {
    for (let p = publicPort + 1; p < publicPort + 200; p++) {
      if (p === this.panelPort || reservedGamePorts.has(p)) continue;
      try {
        this.o.checkPort?.(p);
      } catch {
        continue;
      }
      if (reservedGamePorts.has(p)) continue;
      if (await portFree(p)) {
        if (reservedGamePorts.has(p)) continue;
        reservedGamePorts.add(p);
        return p;
      }
    }
    throw new Error(`No free port was found next to ${publicPort} for the game.`);
  }

  private envFor(role: 'hub' | 'game', port: number, publicPort: number) {
    return gameEnv({
      databaseUrl: this.db.url,
      port,
      publicPort,
      role,
      hubToken: this.linkToken,
      secretsKey: this.settings.secretsKey,
      staffEmail: this.settings.staffEmail,
      publicUrl: this.settings.publicUrl,
      website: this.settings.website,
      tunnel: this.settings.tunnel,
      adminToken: this.adminToken,
      ...(this.panelPort !== null && {
        panelUrl: `http://127.0.0.1:${this.panelPort}`,
        panelToken: this.hubPanelToken,
      }),
      releaseRepo: this.settings.releaseRepo,
      ...(this.running?.tag && { engineVersion: this.running.tag }),
      ...(this.o.world && { world: this.o.world }),
      ...(role === 'hub' &&
        this.linkPort !== null && { gameUrl: `http://127.0.0.1:${this.linkPort}` }),
      clientDir: this.o.clientDir ?? 'packages/client-web/dist',
      editorDir: this.o.editorDir ?? 'packages/editor/dist',
      ...(this.siteDir && { siteDir: this.siteDir }),
    });
  }

  /**
   * The website's own folder, made the first time from the website that came with the app; a
   * copy run from the repository (no released version) serves the repository's website.
   */
  private async prepareSite(): Promise<void> {
    if (!this.running?.tag) return;
    try {
      this.siteDir = await ensureSite(this.o.home, this.o.appDir, this.running.tag);
      this.siteState = await readSiteState(this.o.home);
    } catch (err) {
      this.siteDir = undefined;
      this.log(
        'app',
        `The website's own folder could not be made, so it serves the app's: ${(err as Error).message}`,
      );
    }
  }

  private hubSettingsNow(): string {
    const s = this.settings;
    return JSON.stringify([s.website, s.tunnel, s.publicUrl, s.staffEmail, s.gamePort]);
  }

  /**
   * Settings "apply the next time the server starts": a hub that runs with other settings than
   * the ones saved now (the website turned on or off, a tunnel, the address) stops here, while the
   * game is stopped, and starts again with the launch that follows.
   */
  private async refreshHub(): Promise<void> {
    if (this.hub && this.hubStatus === 'running' && this.hubSettingsKey !== this.hubSettingsNow()) {
      this.log('app', 'The settings changed: the website starts again with them.');
      await this.doStopHub();
    }
  }

  /** Starts the hub on the public port, unless it runs. Resolves when it answers. */
  private async startHub(): Promise<void> {
    if (this.hub && this.hubStatus !== 'stopped') return;
    const port = this.settings.gamePort;
    this.o.checkPort?.(port);
    if (!(await portFree(port))) {
      throw new Error(
        `Port ${port} is used by another program. Close it, or choose another port in Settings.`,
      );
    }
    // One secret for the hub and the game while the game runs: a hub that starts again on its own
    // must still be able to ask the running game for its players.
    if (!this.linkToken || !this.game) this.linkToken = randomBytes(24).toString('hex');
    this.hubSettingsKey = this.hubSettingsNow();
    this.hubPanelToken = this.panelPort === null ? '' : randomBytes(24).toString('hex');
    // Without a control panel the website has nobody to ask where its game listens: the game
    // starts on one port for the website's life, and the website is told it. A website that starts
    // again while the game runs keeps the game's port.
    if (this.panelPort === null) {
      this.linkPort = this.runningPort ?? this.linkPort ?? (await this.pickGamePort(port));
    }
    await this.prepareSite();
    this.log('app', `Starting the website and sign-in on port ${port}...`);
    this.hubStatus = 'starting';
    this.hubPort = port;
    this.hubStopAsked = false;
    this.emit('status', this.status);
    const hub = spawnGame({
      appDir: this.o.appDir,
      node: this.o.node,
      runAs: this.o.runAs,
      limits: websiteLimits(this.o.limits),
      onLine: (line) => this.log('hub', readableLine(line)),
      env: this.envFor('hub', port, port),
    });
    this.hub = hub;
    void hub.exited.then((code) => this.onHubExit(hub, code));
    try {
      const deadline = Date.now() + (this.o.startTimeoutMs ?? START_TIMEOUT_MS);
      let ended = false;
      void hub.exited.then(() => (ended = true));
      for (;;) {
        if (ended) throw new Error('The website stopped while starting. See the log for why.');
        if (await this.hubHealthy(port)) break;
        if (Date.now() > deadline)
          throw new Error('The website did not start in time. See the log.');
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch (err) {
      this.hubStopAsked = true;
      await stopGame(hub, 5_000).catch(() => undefined);
      throw err;
    }
    this.hubStatus = 'running';
    this.emit('status', this.status);
    this.log('app', `The website is running at http://localhost:${port}/`);
    // The copy the web server shows while the app is away (an update): best effort.
    const mirror = process.env[SITE_MIRROR_ENV];
    if (mirror) {
      void mirrorSite({ appDir: this.o.appDir, siteDir: this.siteDir, mirror, port }).catch(
        (err: Error) =>
          this.log('app', `The website's copy for updates was not saved: ${err.message}`),
      );
    }
  }

  private async hubHealthy(port: number): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/hub/healthz`, {
        signal: AbortSignal.timeout(2_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private onHubExit(hub: RunningGame, code: number | null): void {
    if (this.hub !== hub) return;
    this.hub = undefined;
    this.releaseLinkPort();
    this.hubStatus = 'stopped';
    this.hubPort = null;
    this.hubPanelToken = '';
    this.log('app', `The website stopped (code ${code ?? 'none'}).`);
    this.emit('status', this.status);
    if (this.hubStopAsked || this.quitting || this.o.autoRestart === false) return;
    this.hubRestarts.push(Date.now());
    if (!mayRestart(this.hubRestarts, Date.now()) || !this.db.running) {
      this.error = 'The website stopped unexpectedly. See the log, then press Launch.';
      return;
    }
    this.log('app', 'The website stopped on its own. Starting it again in 3 seconds...');
    setTimeout(() => {
      if (this.hub || this.quitting || !this.db.running) return;
      void this.startHub().catch((err: Error) =>
        this.log('app', `The website could not start again: ${err.message}`),
      );
    }, 3_000).unref();
  }

  /** Asks the hub to stop and waits (it holds no players, so it is quick). */
  private async doStopHub(): Promise<void> {
    const hub = this.hub;
    if (!hub) return;
    this.hubStopAsked = true;
    this.hubStatus = 'stopping';
    this.emit('status', this.status);
    this.log('app', 'Stopping the website...');
    await stopGame(hub, 15_000);
    await hub.exited;
    if (!this.game) this.linkToken = '';
  }

  private async doLaunch(): Promise<void> {
    if (this.status !== 'stopped') return;
    this.error = null;
    this.fire({ type: 'launch' });
    try {
      await checkGameReachable({ appDir: this.o.appDir, node: this.o.node, runAs: this.o.runAs });
      this.log('app', 'Starting the database...');
      await this.db.start();
      await this.startHub();
      const publicPort = this.hubPort ?? this.settings.gamePort;
      const port = this.linkPort ?? (await this.pickGamePort(publicPort));
      if (this.linkPort !== null && !(await portFree(port))) {
        throw new Error(
          `Port ${port}, where this game runs on this computer, is used by another program. Close it, then press Launch again.`,
        );
      }
      this.runningPort = port;
      this.adminToken = randomBytes(24).toString('hex');
      this.log('app', `Starting the game on port ${port} (this computer only)...`);
      const game = spawnGame({
        appDir: this.o.appDir,
        node: this.o.node,
        runAs: this.o.runAs,
        limits: this.o.limits,
        onLine: (line) => this.log('game', readableLine(line)),
        env: this.envFor('game', port, publicPort),
      });
      this.game = game;
      this.runningPort = port;
      this.stopAsked = false;
      void game.exited.then((code) => this.onExit(game, code));
      await this.waitReady(game);
      this.fire({ type: 'ready' });
      await this.syncPublicAddress();
      this.startedAt = Date.now();
      this.log('app', `The game is running at http://localhost:${publicPort}/`);
      this.startTimers();
    } catch (err) {
      this.error = (err as Error).message;
      this.log('app', `Could not start: ${this.error}`);
      if (this.game) await stopGame(this.game, 5_000).catch(() => undefined);
      this.game = undefined;
      this.releaseGamePort();
      this.fire({ type: 'exited', asked: true });
      throw err;
    }
  }

  private async health(): Promise<{ ok: boolean; connections: number }> {
    try {
      const res = await fetch(
        `http://127.0.0.1:${this.runningPort ?? this.settings.gamePort}/healthz`,
        {
          signal: AbortSignal.timeout(2_000),
        },
      );
      const body = (await res.json()) as { status?: string; connections?: number };
      return { ok: res.ok && body.status === 'ok', connections: body.connections ?? 0 };
    } catch {
      return { ok: false, connections: 0 };
    }
  }

  private async waitReady(game: RunningGame): Promise<void> {
    const deadline = Date.now() + (this.o.startTimeoutMs ?? START_TIMEOUT_MS);
    let ended = false;
    void game.exited.then(() => (ended = true));
    while (!ended) {
      if ((await this.health()).ok) return;
      if (Date.now() > deadline) throw new Error('The game did not start in time. See the log.');
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('The game stopped while starting. See the log for why.');
  }

  private startTimers(): void {
    this.stopTimers();
    this.healthTimer = setInterval(() => {
      void this.health().then((h) => {
        if (this.status === 'running') this.players = h.connections;
      });
    }, 5_000);
    this.scheduleBackups();
  }

  /** When the next scheduled backup is due after `now`: Settings' schedule (H4g). */
  private nextScheduled(now: Date): Date {
    const every = this.backupEveryMs;
    if (every !== undefined) return new Date(Math.floor(now.getTime() / every) * every + every);
    return nextBackupAt(this.settings.backups.schedule, now);
  }

  /** (Re)starts the backup timer from the settings; none when scheduled backups are off. */
  private scheduleBackups(): void {
    clearTimeout(this.backupTimer);
    this.backupTimer = undefined;
    this.backupDue = null;
    if (!this.settings.backups.scheduled) return;
    const due = this.nextScheduled(new Date());
    this.backupDue = due;
    // setTimeout holds at most about 24.8 days; a weekly schedule fits, and a long wait is
    // checked again when it ends.
    const wait = Math.min(Math.max(0, due.getTime() - Date.now()), 2 ** 31 - 1);
    this.backupTimer = setTimeout(() => {
      if (Date.now() < due.getTime()) {
        if (this.status === 'running') this.scheduleBackups();
        return;
      }
      void this.scheduledBackup().finally(() => {
        if (this.status === 'running') this.scheduleBackups();
      });
    }, wait);
  }

  private stopTimers(): void {
    clearInterval(this.healthTimer);
    clearTimeout(this.backupTimer);
    this.healthTimer = this.backupTimer = undefined;
    this.backupDue = null;
  }

  private async scheduledBackup(): Promise<void> {
    if (this.busy || this.status !== 'running' || !this.settings.backups.scheduled) return;
    try {
      await this.task('Saving a backup', () => this.doBackup(false));
    } catch (err) {
      this.log('app', `The automatic backup failed: ${(err as Error).message}`);
    }
  }

  private onExit(game: RunningGame, code: number | null): void {
    if (this.game !== game) return;
    this.game = undefined;
    this.releaseGamePort();
    this.stopTimers();
    this.players = null;
    this.startedAt = null;
    const was = this.status;
    const t = this.fire({ type: 'exited', asked: this.stopAsked });
    this.log('app', `The game stopped (code ${code ?? 'none'}).`);
    // Only a game that was running is started again; one that failed to start is reported.
    if (!t.crashed || was !== 'running' || this.quitting) return;
    this.crashes.push(Date.now());
    if (this.o.autoRestart === false || !mayRestart(this.crashes, Date.now())) {
      this.error = 'The game stopped unexpectedly. See the log, then press Launch.';
      return;
    }
    this.log('app', 'The game stopped on its own. Starting it again in 3 seconds...');
    this.armRestart();
  }

  /**
   * Starts the game again in 3 seconds. A backup or another task may be running then: try again
   * until it is over rather than drop the restart. Shutdown, Restart, Restore and closing the
   * app cancel it.
   */
  private armRestart(attempt = 0): void {
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      if (this.status !== 'stopped' || this.quitting) return;
      if (this.busy) {
        if (attempt < 600) return this.armRestart(attempt + 1);
        this.error = 'The game stopped unexpectedly. See the log, then press Launch.';
        return;
      }
      void this.launch().catch(() => undefined);
    }, 3_000);
  }

  private cancelRestart(): void {
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
  }

  private async doStopGame(): Promise<void> {
    if (!this.game) return;
    this.stopAsked = true;
    this.fire({ type: 'stop' });
    this.stopTimers();
    this.log('app', 'Saving everyone and stopping the game...');
    const game = this.game;
    const clean = await stopGame(game, this.o.stopGraceMs);
    if (!clean) this.log('app', 'The game had to be forced to stop.');
    await game.exited;
  }

  restart(): Promise<void> {
    return this.task('Restarting the server', async () => {
      this.cancelRestart();
      await this.doStopGame();
      await this.refreshHub();
      await this.doLaunch();
    });
  }

  /** Shutdown: the game stops (everyone saved), a last backup, then the database. */
  shutdown(): Promise<void> {
    return this.task('Shutting down', () => this.doShutdown());
  }

  private async doShutdown(hadGameAlready = false): Promise<void> {
    this.cancelRestart();
    this.error = null;
    const hadGame = this.game !== undefined || hadGameAlready;
    await this.doStopGame();
    if (hadGame && this.db.running && !this.settings.backups.beforeShutdown) {
      this.log('app', 'No backup was made before the shutdown: it is turned off in Backups.');
    } else if (hadGame && this.db.running) {
      try {
        await this.doBackup(false);
      } catch (err) {
        this.log('app', `The last backup failed: ${(err as Error).message}`);
      }
    }
    await this.doStopHub();
    if (this.db.running) {
      this.log('app', 'Stopping the database...');
      await this.db.stop();
    }
    this.log('app', 'Everything is stopped.');
  }

  /** Closing the app: the same as Shutdown, and nothing starts again. */
  async quit(): Promise<void> {
    this.quitting = true;
    this.cancelRestart();
    this.stopTimers();
    // The game saves everyone as soon as it is asked: a task that is running (a backup, a
    // launch) may take a long time, and the window's grace after the X is short.
    const hadGame = this.game !== undefined;
    if (this.game) {
      this.stopAsked = true;
      try {
        this.game.child.send(SHUTDOWN_MESSAGE);
      } catch {
        // The channel is already closed: the game is stopping on its own.
      }
    }
    for (let i = 0; this.busy && i < 600; i++) await new Promise((r) => setTimeout(r, 500));
    await this.task('Shutting down', () => this.doShutdown(hadGame)).catch((err) =>
      this.log('app', `Shutdown problem: ${(err as Error).message}`),
    );
  }

  /** A button's work failed after the panel was told "started": show it there. */
  reportFailure(what: string, err: Error): void {
    this.error = this.clean(err.message);
    this.log('app', `${what} failed: ${err.message}`);
    this.emit('status', this.status);
  }

  // --- backups -------------------------------------------------------------------------

  async listBackups(): Promise<BackupInfo[]> {
    const names = await readdir(this.backupsDir).catch(() => [] as string[]);
    const out: BackupInfo[] = [];
    for (const name of names) {
      const entry = parseBackupName(name);
      if (!entry) continue;
      const { size } = await stat(join(this.backupsDir, name));
      out.push({
        name,
        at: entry.at.toISOString(),
        size,
        pinned: entry.pinned,
        kind: entry.kind ?? null,
      });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }

  backupNow(): Promise<BackupInfo> {
    if (!this.db.running) {
      return Promise.reject(new Error('The database is not running. Press Launch first.'));
    }
    return this.task('Saving a backup', () => this.doBackup(false));
  }

  private async doBackup(pinned: boolean | 'update'): Promise<BackupInfo> {
    // Names go down to the second; a name that exists is never written over (a save made
    // just before a restore, undone at once, must not replace the state it holds).
    let when = new Date();
    while (existsSync(join(this.backupsDir, backupName(when, pinned)))) {
      when = new Date(when.getTime() + 1_000);
    }
    const name = backupName(when, pinned);
    const file = join(this.backupsDir, name);
    this.log('app', `Saving a backup: ${name}`);
    await dumpDatabase(this.db.url, file);
    this.lastBackupAt = new Date();
    // The save before a restore does not thin: the file about to be restored must stay.
    if (!pinned) await this.thin();
    const { size } = await stat(file);
    this.log('app', `Backup saved (${(size / 1_048_576).toFixed(1)} MB).`);
    const parsed = parseBackupName(name)!;
    return {
      name,
      at: parsed.at.toISOString(),
      size,
      pinned: parsed.pinned,
      kind: parsed.kind ?? null,
    };
  }

  /** Deletes the backups the keeping rules let go (rotation.ts). */
  private async thin(): Promise<void> {
    const names = await readdir(this.backupsDir);
    const entries = names.map((n) => parseBackupName(n)).filter((e) => e !== undefined);
    for (const e of keepBackups(entries, new Date(), this.settings.backups.keep).remove) {
      await rm(join(this.backupsDir, e.name), { force: true });
    }
  }

  /**
   * Restore: stops the game (everyone saved), saves the current state, puts the chosen backup
   * in, and starts the game again.
   */
  restore(name: string): Promise<void> {
    return this.task('Restoring a backup', async () => {
      if (!parseBackupName(name)) throw new Error('That is not a backup file.');
      const file = resolve(this.backupsDir, name);
      await stat(file).catch(() => {
        throw new Error('That backup is gone.');
      });
      this.error = null;
      this.cancelRestart();
      await this.doStopGame();
      if (!this.db.running) await this.db.start();
      if (this.settings.backups.beforeRestore) {
        this.log('app', 'Saving the current state first...');
        const safety = await this.doBackup(true);
        this.log('app', `Restoring ${name} (the current state is kept as ${safety.name}).`);
      } else {
        this.log(
          'app',
          `Restoring ${name}. No backup of the current state was made: it is turned off in Backups.`,
        );
      }
      await restoreDatabase(this.db.url, file);
      this.log('app', 'The backup is in place. Starting the game...');
      await this.doLaunch();
    });
  }

  /** K4: a backup of this install's database for an update of the machine; its database is started for it when it is stopped. */
  backupForUpdate(): Promise<string> {
    return this.task('Saving a backup before the update', async () => {
      const started = !this.db.running;
      if (started) await this.db.start();
      try {
        return (await this.doBackup('update')).name;
      } finally {
        if (started) await this.db.stop();
      }
    });
  }

  /** K4: puts a backup made by `backupForUpdate` back (the way back); the website process of a hub is stopped for it. */
  restoreForUpdate(name: string): Promise<void> {
    return this.task('Putting a backup back', async () => {
      if (!parseBackupName(name)) throw new Error('that is not a backup file');
      const file = resolve(this.backupsDir, name);
      await stat(file);
      await this.doStopHub();
      const started = !this.db.running;
      if (started) await this.db.start();
      try {
        await restoreDatabase(this.db.url, file);
      } finally {
        if (started) await this.db.stop();
      }
    });
  }

  // --- versions: check, update, go back -----------------------------------------------

  /** Why this copy cannot swap its program folders (H4), or null when it can. */
  private cannotSwap(): string | null {
    if ((this.o.launcherProtocol ?? 0) < LAUNCHER_PROTOCOL || !this.o.exit) {
      return this.o.launcherProtocol === undefined
        ? 'This copy was not started from the program file (the .exe), so it cannot change its own program folders.'
        : 'The program file you started (the .exe) is older and cannot change the program folders. Download the newest zip once and unzip it in a new folder; copy the folders data and backups across (docs/server-app.md). Until then the app keeps working as it is.';
    }
    return null;
  }

  private source(): ReleaseSource {
    return new ReleaseSource({
      repo: this.settings.releaseRepo,
      token: this.settings.releaseToken,
      api: this.o.releaseApi,
      ...(this.o.releaseKey === undefined ? {} : { publicKey: this.o.releaseKey }),
      target: this.o.releaseTarget ?? platformTarget(),
    });
  }

  private view(releases: Release[]): ReleaseView[] {
    const at = releases.findIndex((r) => r.tag === this.running?.tag);
    // The running version may not be in this source (it came from another one): then its build
    // time says which releases are newer, when it has one.
    const built = Date.parse(this.running?.builtAt ?? '');
    const byTime = (r: Release): ReleaseView['relation'] => {
      const published = Date.parse(r.publishedAt);
      if (Number.isNaN(built) || Number.isNaN(published)) return 'unknown';
      return published > built ? 'newer' : 'older';
    };
    return releases.map((r, i) => ({
      tag: r.tag,
      name: r.name,
      notes: r.notes,
      publishedAt: r.publishedAt,
      relation: at < 0 ? byTime(r) : i === at ? 'running' : i < at ? 'newer' : 'older',
      problem: r.problem,
    }));
  }

  /** Check for updates: asks GitHub which versions are released. The list is kept for the panel. */
  async checkForUpdates(): Promise<void> {
    const at = new Date().toISOString();
    try {
      const releases = await this.source().list();
      this.checked = { at, releases: this.view(releases), error: null };
      this.log(
        'app',
        releases.length === 0
          ? `No released versions in ${this.settings.releaseRepo}.`
          : `${releases.length} released version(s) in ${this.settings.releaseRepo}; the newest is ${releases[0]!.tag}.`,
      );
    } catch (err) {
      const message = this.clean((err as Error).message);
      this.checked = { at, releases: [], error: message };
      this.log('app', `Could not check for updates: ${message}`);
      throw new Error(message);
    }
    this.emit('status', this.status);
  }

  /**
   * Update: downloads a released version, checks it, saves everyone, stops the game, makes a
   * backup, and hands over to the launcher, which puts the new `app` and `node` in place. The
   * new copy of this app starts the game (resumeUpdate) and goes back by itself if it will not
   * start. Nothing is changed before the download has been checked.
   */
  update(tag: string): Promise<void> {
    return this.task('Updating the game', async () => {
      const blocked = this.cannotSwap();
      if (blocked) throw new Error(blocked);
      if (tag === this.running?.tag) throw new Error(`${tag} is the version that runs already.`);
      this.error = null;
      this.log('app', `Looking for ${tag} in ${this.settings.releaseRepo}...`);
      const source = this.source();
      const release = (await source.list()).find((r) => r.tag === tag);
      if (!release)
        throw new Error(`${tag} is not among the released versions. Check for updates again.`);
      if (release.problem) throw new Error(release.problem);
      const home = this.o.home;
      await cleanLeftovers(home);
      try {
        this.log('app', `Downloading ${tag}...`);
        const zip = await source.fetchZip(release, join(updateDir(home), 'download'));
        this.log('app', 'The download matches its checksum. Unpacking it...');
        await unpackRelease(zip, nextDir(home));
        await rm(join(updateDir(home), 'download'), { recursive: true, force: true });
        const node = process.platform === 'win32' ? 'node.exe' : 'node';
        await checkUnpacked(nextDir(home), tag, node, this.o.launcherProtocol ?? 0);
      } catch (err) {
        await cleanLeftovers(home);
        throw new Error(
          `${(err as Error).message.replace(/ Nothing was changed\.$/, '')} Nothing was changed.`,
        );
      }
      await this.handOver('update', this.running?.tag ?? 'the old version', tag, 'update');
    });
  }

  private siteSource(): ReleaseSource {
    return new ReleaseSource({
      repo: this.settings.releaseRepo,
      token: this.settings.releaseToken,
      api: this.o.releaseApi,
      ...(this.o.releaseKey === undefined ? {} : { publicKey: this.o.releaseKey }),
      target: this.o.releaseTarget ?? platformTarget(),
      asset: SITE_ZIP,
    });
  }

  /** The website's released versions (apart from the game's), kept for the Admin page. */
  async checkSiteUpdates(): Promise<void> {
    const at = new Date().toISOString();
    try {
      const releases = await this.siteSource().list();
      const served = this.siteState?.version ?? null;
      this.siteChecked = {
        at,
        error: null,
        releases: releases.map((r) => ({
          tag: r.tag,
          name: r.name,
          notes: r.notes,
          publishedAt: r.publishedAt,
          relation: r.tag === served ? 'running' : 'newer',
          problem: r.problem,
        })),
      };
    } catch (err) {
      const message = this.clean((err as Error).message);
      this.siteChecked = { at, releases: [], error: message };
      throw new Error(message);
    }
    this.emit('status', this.status);
  }

  /**
   * Website update: downloads a website release, checks its checksum and its files, and serves
   * it. The game is not touched: it keeps running, and its players see nothing.
   */
  updateSite(tag: string): Promise<void> {
    return this.task('Updating the website', async () => {
      if (!this.siteDir)
        throw new Error(
          'This copy serves the website from its program folder: it cannot update the website on its own.',
        );
      if (tag === this.siteState?.version)
        throw new Error(`${tag} is the website version served already.`);
      const source = this.siteSource();
      const release = (await source.list()).find((r) => r.tag === tag);
      if (!release)
        throw new Error(`${tag} is not among the website's released versions. Check again.`);
      if (release.problem) throw new Error(release.problem);
      const dir = join(updateDir(this.o.home), 'site-download');
      try {
        this.log('app', `Downloading the website ${tag}...`);
        const zip = await source.fetchZip(release, dir);
        this.siteState = await installSite(this.o.home, zip, tag);
      } catch (err) {
        throw new Error(
          `${(err as Error).message.replace(/ Nothing was changed\.$/, '')} Nothing was changed.`,
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      this.log('app', `The website is now ${tag}. The game was not touched.`);
      await this.refreshMirror();
    });
  }

  /** Website, going back: the version before is served again. */
  goBackSite(): Promise<void> {
    return this.task('Going back to the earlier website', async () => {
      if (!this.siteDir) throw new Error('This copy serves the website from its program folder.');
      this.siteState = await goBackSite(this.o.home);
      this.log(
        'app',
        `The website is back to ${this.siteState.version}. The game was not touched.`,
      );
      await this.refreshMirror();
    });
  }

  /** The copy the web server shows during a game update, made again from the website served. */
  private async refreshMirror(): Promise<void> {
    const mirror = process.env[SITE_MIRROR_ENV];
    if (!mirror || this.hubPort === null) return;
    await mirrorSite({
      appDir: this.o.appDir,
      siteDir: this.siteDir,
      mirror,
      port: this.hubPort,
    }).catch((err: Error) =>
      this.log('app', `The website's copy for updates was not saved: ${err.message}`),
    );
  }

  /** Game version, going back: the previous version again (a backup first). */
  goBack(): Promise<void> {
    return this.task('Going back to the previous version', async () => {
      const blocked = this.cannotSwap();
      if (blocked) throw new Error(blocked);
      const previous = await previousVersion(this.o.home);
      if (!previous) throw new Error('There is no previous version to go back to.');
      this.error = null;
      await this.handOver('back', this.running?.tag ?? 'the old version', previous.tag, 'exchange');
    });
  }

  /**
   * The part both share: stop the game (everyone saved), make the backup, write what the new
   * copy of the app needs to know, and end this process with the code that asks the launcher
   * to swap the folders. If anything fails before that, the game is started again as it was.
   */
  private async handOver(
    kind: UpdateState['kind'],
    from: string,
    to: string,
    action: 'update' | 'exchange',
  ): Promise<void> {
    const home = this.o.home;
    const hadGame = this.game !== undefined;
    this.cancelRestart();
    try {
      await this.doStopGame();
      if (!this.db.running) await this.db.start();
      let backup: string | null = null;
      let extras: ExtraBackup[] = [];
      if (this.settings.backups.beforeUpdate) {
        backup = (await this.doBackup('update')).name;
      } else {
        this.log(
          'app',
          'No backup of this install was made before the update: it is turned off in Backups. If the new version fails, its data cannot be put back from a backup.',
        );
      }
      // The hub's and the other games' backups do not depend on this install's own switch.
      try {
        extras = (await this.o.updateExtras?.backup()) ?? [];
      } catch (err) {
        throw new Error(
          `A game or the hub could not be backed up (${(err as Error).message}), so the update was stopped.`,
        );
      }
      if (extras.length > 0)
        this.log('app', `Backed up before the update: ${extras.map((e) => e.label).join(', ')}.`);
      await writeState(home, {
        stage: 'swapped',
        kind,
        from,
        to,
        backup,
        restore: false,
        ...(extras.length > 0 && { extras }),
      });
      await writePlan(home, { action, after: 'swapped' });
    } catch (err) {
      await rm(join(updateDir(home), 'state.json'), { force: true });
      await rm(join(updateDir(home), 'plan.json'), { force: true });
      await cleanLeftovers(home);
      if (hadGame) {
        this.log('app', 'Starting the game again as it was...');
        await this.doLaunch().catch(() => undefined);
      }
      throw new Error(`${(err as Error).message} Nothing was changed.`);
    }
    this.log(
      'app',
      `Everything is saved. Switching to ${to}: the app closes and opens again by itself...`,
    );
    await this.leave();
  }

  /** Stops the database and ends this process for the launcher (code 75). */
  private async leave(): Promise<void> {
    this.quitting = true;
    this.stopTimers();
    await this.doStopHub();
    if (this.db.running) await this.db.stop();
    await this.o.exit!(EXIT_FOR_SWAP);
  }

  /**
   * Call once after init(). Finishes an update or going back that the launcher has done (or
   * failed to do): the new version starts the game and, if it will not start, asks for the old
   * one back; the old one, once back, restores the backup and starts the game. Returns whether
   * there was anything to finish.
   */
  async resumeUpdate(): Promise<boolean> {
    const home = this.o.home;
    const state = await readState(home);
    if (!state) {
      await cleanLeftovers(home);
      return false;
    }
    const tag = this.running?.tag ?? 'this version';
    // state.json can be older than the folders (the launcher was cut off before or in the swap):
    // believe the version that really runs.
    const sameVersion = state.from !== state.to;
    const stillOld = this.running !== null && sameVersion && this.running.tag === state.from;
    const stillNew = this.running !== null && sameVersion && this.running.tag === state.to;
    if (state.stage === 'undoing' && stillNew) {
      // The way back was asked for, but the old folders are not back (the launcher was cut off).
      return this.task('Going back', async () => {
        this.log('app', `${state.from} is not back yet. Asking again...`);
        await writePlan(home, {
          action: state.kind === 'update' ? 'undo-update' : 'exchange',
          after: 'rolledback',
        });
        await this.leave();
      }).then(() => true);
    }
    await this.task('Checking the version', async () => {
      if (state.stage === 'swapped' && !stillOld) return this.verifyNewVersion(state, tag);
      const failed = state.stage === 'failed' || state.stage === 'swapped';
      const message = failed
        ? `${state.reason ?? (state.stage === 'swapped' ? 'The change of program folders did not happen (the app was closed before it).' : 'The folders could not be changed.')} Nothing was changed; ${tag} still runs.`
        : `${state.reason ?? `${state.to} did not start`}. ${tag} is back${state.restore ? ', with the data as it was before the update' : ''}.`;
      this.log('app', message);
      if (state.stage === 'swapped') await rm(join(updateDir(home), 'plan.json'), { force: true });
      if (state.restore && state.backup) await this.restoreBeforeUpdate(state.backup, state.extras);
      await this.finishUpdate(false, message);
      await this.cleanAfter(home);
      try {
        await this.doLaunch();
      } catch (err) {
        this.error = `${message} The game did not start either: ${(err as Error).message} The backup "saved before an update" holds the data as it was; restore it from the list.`;
        this.log('app', this.error);
        return;
      }
      this.error = message;
    });
    return true;
  }

  private async cleanAfter(home: string): Promise<void> {
    await cleanLeftovers(home);
    this.previous = await previousVersion(home);
  }

  private async finishUpdate(ok: boolean, message: string): Promise<void> {
    this.lastUpdate = { ok, message, at: new Date().toISOString() };
    await writeResult(this.o.home, this.lastUpdate);
    await clearState(this.o.home);
  }

  /** The new version is in place: start the game; when it answers the update is done. */
  private async verifyNewVersion(state: UpdateState, tag: string): Promise<void> {
    const home = this.o.home;
    this.log('app', `Now running ${tag}. Starting the game to check that it works...`);
    try {
      await this.doLaunch();
    } catch (err) {
      const reason = `The game did not start on ${state.to} (${(err as Error).message})`;
      this.log('app', `${reason}. Going back to ${state.from}...`);
      await writeState(home, { ...state, stage: 'undoing', restore: true, reason });
      await writePlan(home, {
        action: state.kind === 'update' ? 'undo-update' : 'exchange',
        after: 'rolledback',
      });
      await this.leave();
      return;
    }
    const message =
      state.kind === 'update'
        ? `Updated from ${state.from} to ${tag}. The game runs.`
        : `Went back from ${state.from} to ${tag}. The game runs.`;
    await this.finishUpdate(true, message);
    await this.cleanAfter(home);
    this.log('app', message);
  }

  /** Puts the backup made before an update back (the new version never ran for anyone). */
  private async restoreBeforeUpdate(name: string, extras: ExtraBackup[] = []): Promise<void> {
    const file = resolve(this.backupsDir, name);
    try {
      if (!parseBackupName(name)) throw new Error('that is not a backup file');
      await stat(file);
      if (!this.db.running) await this.db.start();
      this.log('app', `Putting the data back as it was before the update (${name})...`);
      await restoreDatabase(this.db.url, file);
      if (extras.length > 0) await this.o.updateExtras?.restore(extras);
    } catch (err) {
      this.log(
        'app',
        `Could not put the backup back: ${(err as Error).message}. The backup is still in the list.`,
      );
    }
  }

  // --- announcements and settings ------------------------------------------------------

  async announce(text: string): Promise<void> {
    const line = text.trim();
    if (!line) throw new Error('Type a message first.');
    if (line.length > 500) throw new Error('The message is too long (500 letters at most).');
    if (this.status !== 'running') throw new Error('The server is not running.');
    const res = await fetch(
      `http://127.0.0.1:${this.runningPort ?? this.settings.gamePort}/local-admin/announce`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${this.adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text: line }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) throw new Error(`The game did not take the announcement (${res.status}).`);
    this.lastAnnouncement = { text: line, at: new Date().toISOString() };
    this.log('app', `Announcement sent: ${line}`);
  }

  /** Save the published game to GitHub (H4b); the game does it, see save-game.ts. */
  saveGame(message: unknown): Promise<Record<string, unknown>> {
    return this.saves.save(message);
  }

  /** The published game as a zip of readable files (H4b), for download. */
  gameZip(): Promise<{ name: string; data: Buffer }> {
    return this.saves.zip();
  }

  async saveSettings(input: unknown): Promise<void> {
    const edited = checkEditable(input, this.settings);
    this.o.checkPort?.(edited.gamePort);
    const given = (input ?? {}) as Record<string, unknown>;
    // The token is only ever written here: a new one replaces the saved one, nothing keeps it,
    // and "clear" removes it. It is not part of the editable settings the panel gets back.
    let releaseToken = this.settings.releaseToken;
    const typed = checkReleaseToken(given.releaseToken);
    if (typed !== undefined) releaseToken = typed;
    if (given.clearReleaseToken === true) releaseToken = '';
    if (edited.releaseRepo !== this.settings.releaseRepo) this.checked = null;
    const addressChanged = edited.publicUrl !== this.settings.publicUrl;
    const backupsChanged = JSON.stringify(edited.backups) !== JSON.stringify(this.settings.backups);
    this.settings = { ...this.settings, ...edited, releaseToken };
    await saveSettings(this.settingsFile, this.settings);
    this.log('app', 'Settings saved. They apply the next time the server starts.');
    // The backup settings apply at once: the timer follows the new schedule.
    if (backupsChanged) {
      this.log('app', 'The backup settings apply now.');
      if (this.status === 'running' && this.healthTimer) this.scheduleBackups();
    }
    // One public address (H2c): the game's sign-in links follow it at once, so the Keys page's
    // address and this one cannot disagree. A game without sign-in or a closed door is fine.
    if (addressChanged && this.status === 'running') await this.syncPublicAddress();
  }

  /**
   * Gives the game Settings' public address through the door (empty clears the game's own saved
   * one, so the launch default applies). Done at every launch too: a card-saved address in the
   * game must not outlive a different one set in Settings while it was stopped. A refusal is
   * logged, not swallowed; a game without sign-in simply has nothing to update.
   */
  private async syncPublicAddress(): Promise<void> {
    try {
      await this.keys.saveSignIn({ publicUrl: this.settings.publicUrl });
    } catch (err) {
      this.log('app', `The game's public address was not updated: ${(err as Error).message}`);
    }
  }
}

/** The server app's name for it, and the one its tests use. */
export { Install as Manager };
export type { InstallOptions as ManagerOptions };
