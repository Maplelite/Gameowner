import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

/**
 * The game server as a child process, the way production runs it (the Dockerfile): from the
 * app folder, `node --import tsx packages/core/src/main.ts`, with its settings in the
 * environment.
 */

export interface GameEnvInput {
  databaseUrl: string;
  port: number;
  secretsKey: string;
  staffEmail: string;
  publicUrl: string;
  /** The website at the front of the address, the game at /play (WEBSITE). */
  website?: boolean;
  /** Players come through a tunnel (the game sees them all from 127.0.0.1): trust its proxy header. */
  tunnel?: boolean;
  adminToken: string;
  /**
   * W0s1: where the game finds the control panel of the app that started it (127.0.0.1 and the
   * panel's port), and the token made for this one start of the game. The game's creator hub
   * asks the panel for the server tools with it; the panel takes it for a closed list of
   * routes only (packages/server-app/src/panel.ts HUB_ROUTES). Never written to a file.
   */
  panelUrl?: string;
  panelToken?: string;
  /** The release source (owner/name): the editor's Save to GitHub starts with it as its repository. */
  releaseRepo?: string;
  /** The version running, for the saved game's game.json. */
  engineVersion?: string;
  /** The folders of the built apps, relative to the app folder. */
  clientDir: string;
  editorDir: string;
  /**
   * W0s2: which of the two processes this is. `hub`: the accounts and the website with its
   * Server page on `port` (the game's public port), passing everything else to the game.
   * `game`: every module, listening only on 127.0.0.1 on `port` (the next free one), behind the
   * hub that has `publicPort`. Without it: the one process that does both, as before (the tests
   * of the environment, a game run by hand).
   */
  role?: 'hub' | 'game';
  publicPort?: number;
  /** The secret the hub and the game share (the hub asks the game who is online with it). */
  hubToken?: string;
  /**
   * The website's way to its game when no control panel tells it: the game's fixed address on
   * this computer (GAME_URL). Only the hub (the website's process) gets it.
   */
  gameUrl?: string;
  /** The world a new game is seeded with (GAME_WORLD): the starter world `demo` for a creator's game; default `opening`. */
  world?: string;
  /**
   * The website's own folder (SITE_DIR), apart from the program folders, so it updates on its
   * own (site-versions.ts). Unset: the website that came with the app.
   */
  siteDir?: string;
}

/**
 * The only names the game takes}

/**
 * The only names the game takes from the agent's own environment (hub design 8.1). Everything
 * else (a token, a key, a database address, another game's settings) stays with the agent: a
 * game gets what its install's settings say and these, nothing more. The first group is what a
 * program needs to run at all; TWO_STEP is the owner's documented switch (docs/server-app.md).
 * Names are compared in upper case, because Windows does not care about case.
 */
export const ALLOWED_ENV = [
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'TWO_STEP',
] as const;

/** The allowed names (and only those) of an environment. */
export function allowedEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && (ALLOWED_ENV as readonly string[]).includes(name.toUpperCase())) {
      out[name] = value;
    }
  }
  return out;
}

/** The environment variables of the game process. */
export function gameEnv(i: GameEnvInput, base: NodeJS.ProcessEnv = process.env) {
  const env: NodeJS.ProcessEnv = {
    ...allowedEnv(base),
    NODE_ENV: 'production',
    SERVER_ROLE: 'live',
    SEED_EMPTY: '1',
    GAME_WORLD: i.world || 'opening',
    DEMO_WORLD: '0',
    SECOND_PASSWORD: 'optional',
    // On the owner's own computer the editor asks for the password only (docs/host-on-pc.md);
    // with a public address strangers can reach the editor, so the authenticator code is asked
    // again. TWO_STEP in the environment the app was started from decides either way.
    TWO_STEP: allowedEnv(base).TWO_STEP ?? (i.publicUrl ? 'on' : 'off'),
    CLIENT_DIR: i.clientDir,
    EDITOR_DIR: i.editorDir,
    ...(i.siteDir ? { SITE_DIR: i.siteDir } : {}),
    DATABASE_URL: i.databaseUrl,
    PORT: String(i.port),
    SECRETS_KEY: i.secretsKey,
    ADMIN_TOKEN: i.adminToken,
    PUBLIC_URL: i.publicUrl || `http://localhost:${i.publicPort ?? i.port}`,
  };
  delete env.SERVER_MODE;
  delete env.HUB_TOKEN;
  delete env.GAME_URL;
  if (i.role) {
    env.SERVER_MODE = i.role;
    if (i.hubToken) env.HUB_TOKEN = i.hubToken;
  }
  if (i.role === 'game') {
    // Only the hub, on this computer, reaches the game; it says who the client is (X-Forwarded-For).
    env.HOST = '127.0.0.1';
  } else if (i.role === 'hub') {
    if (i.gameUrl) env.GAME_URL = i.gameUrl;
    // The hub has no world to seed and no local door; the game has both.
    delete env.SEED_EMPTY;
    delete env.ADMIN_TOKEN;
  }
  // The panel's address and token are the hub's (or the one process's), never the game's.
  if (i.role !== 'game' && i.panelUrl && i.panelToken) {
    env.PANEL_URL = i.panelUrl;
    env.PANEL_TOKEN = i.panelToken;
  } else {
    delete env.PANEL_URL;
    delete env.PANEL_TOKEN;
  }
  if (i.releaseRepo) env.RELEASE_REPO = i.releaseRepo;
  else delete env.RELEASE_REPO;
  if (i.engineVersion) env.ENGINE_VERSION = i.engineVersion;
  else delete env.ENGINE_VERSION;
  if (i.staffEmail) env.STAFF_EMAIL = i.staffEmail;
  else delete env.STAFF_EMAIL;
  // A value from the shell the app was started from must not reach the game.
  delete env.RESET_DATABASE;
  // Only the panel's "tunnel" switch says a proxy is in front: a header from a stranger who
  // reaches the port directly (X-Forwarded-For) must not be believed.
  if (i.website) env.WEBSITE = '1';
  else delete env.WEBSITE;
  // A tunnel connects to the public port, which is the hub's (or the one process, without a hub).
  if (i.role === 'game') env.TRUST_PROXY = '1';
  else if (i.tunnel) env.TRUST_PROXY = '1';
  else delete env.TRUST_PROXY;
  return env;
}

/**
 * The game writes its log as JSON lines; the panel shows them as a person reads them:
 * `INFO core: server started port=3000`. Any other line is kept as it is.
 */
export function readableLine(line: string): string {
  if (!line.startsWith('{')) return line;
  try {
    const { t: _t, level, scope, msg, ...rest } = JSON.parse(line) as Record<string, unknown>;
    if (typeof msg !== 'string') return line;
    const extra = Object.entries(rest)
      .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(' ');
    const level_ = String(level ?? 'info').toUpperCase();
    return `${level_} ${scope ? `${String(scope)}: ` : ''}${msg}${extra ? ` ${extra}` : ''}`;
  } catch {
    return line;
  }
}

/**
 * Linux, a game that runs as an install's account: that account must be able to enter every
 * folder on the way to the app folder and to the node program, and read the game's start file.
 * Without it the launch fails with a bare "spawn EACCES"; this names the folder instead (as
 * the database does for its own folders). Judged from the folders' modes, the way the system does.
 */
export async function checkGameReachable(opts: {
  appDir: string;
  node?: string;
  runAs?: { uid: number; gid: number };
}): Promise<void> {
  const { runAs } = opts;
  if (!runAs || process.platform === 'win32') return;
  const allows = (s: { mode: number; uid: number; gid: number }, bit: number) =>
    s.uid === runAs.uid
      ? (s.mode & (bit << 6)) !== 0
      : s.gid === runAs.gid
        ? (s.mode & (bit << 3)) !== 0
        : (s.mode & bit) !== 0;
  const walk = async (target: string, what: string, last: number) => {
    for (let dir = dirname(target); ; dir = dirname(dir)) {
      const found = await stat(dir).catch(() => null);
      if (found && !allows(found, 1)) {
        throw new Error(
          `The folder ${dir} cannot be entered by the install's own account, so the game (${what}) cannot start. Move the app out of it (for example to /opt) or run chmod o+x on it.`,
        );
      }
      if (dirname(dir) === dir) break;
    }
    const leaf = await stat(target).catch(() => null);
    if (leaf && !allows(leaf, last)) {
      throw new Error(
        `${target} cannot be ${last === 4 ? 'read' : 'run'} by the install's own account, so the game cannot start. Run chmod o+${last === 4 ? 'r' : 'x'} on it.`,
      );
    }
  };
  await walk(resolve(opts.appDir, 'packages/core/src/main.ts'), 'the app folder', 4);
  const node = opts.node ?? process.execPath;
  if (isAbsolute(node)) await walk(node, 'the node program', 1);
}

/** The message that asks the game to save everyone and stop (packages/core/src/main.ts). */
export const SHUTDOWN_MESSAGE = 'mmorpg:shutdown';

export interface RunningGame {
  child: ChildProcess;
  /** Resolves when the process has ended. */
  exited: Promise<number | null>;
}

/** What one game may use (K2): the memory and the CPU its licence reserves. */
export interface GameLimits {
  memoryMb: number;
  cpu: number;
}

/** How limits are applied: a systemd scope (the strong way), Node's own heap size (the floor), or not at all. */
export type LimitMode = 'systemd' | 'node' | 'none';

/**
 * Whether a systemd scope can be made here: Linux, running as root (a scope on the system bus
 * needs it), systemd running, and `systemd-run` there. A game's limits then are enforced by the
 * kernel (cgroups) and one game cannot starve the others.
 */
export function systemdAvailable(): boolean {
  if (process.platform !== 'linux' || process.getuid?.() !== 0) return false;
  if (!existsSync('/run/systemd/system')) return false;
  return ['/usr/bin/systemd-run', '/bin/systemd-run', '/usr/local/bin/systemd-run'].some((p) =>
    existsSync(p),
  );
}

/** The mode used for a game given limits: with none asked for, none. */
export function limitModeFor(
  limits: GameLimits | undefined,
  systemd = systemdAvailable(),
): LimitMode {
  if (!limits) return 'none';
  return systemd ? 'systemd' : 'node';
}

/**
 * The command that runs a game: node on the game's start file, wrapped in `systemd-run --scope`
 * with MemoryMax and CPUQuota when it can, else with Node's --max-old-space-size (three quarters
 * of the limit, as a heap floor: it does not cover everything the process uses, which is why the
 * scope is the real guard). Pure, so it is tested without starting anything.
 */
export function gameCommand(o: {
  node: string;
  main: string;
  limits?: GameLimits;
  mode: LimitMode;
  /** The account the game runs as: with a scope, systemd-run switches to it (the spawn must stay root). */
  runAs?: { uid: number; gid: number };
}): { command: string; args: string[] } {
  const run = ['--import', 'tsx'];
  if (!o.limits || o.mode === 'none') return { command: o.node, args: [...run, o.main] };
  if (o.mode === 'node') {
    const heap = Math.max(64, Math.floor(o.limits.memoryMb * 0.75));
    return { command: o.node, args: [`--max-old-space-size=${heap}`, ...run, o.main] };
  }
  const quota = `${Math.max(1, Math.round(o.limits.cpu * 100))}%`;
  return {
    command: 'systemd-run',
    args: [
      '--scope',
      '--quiet',
      '-p',
      `MemoryMax=${Math.round(o.limits.memoryMb)}M`,
      '-p',
      `CPUQuota=${quota}`,
      ...(o.runAs ? [`--uid=${o.runAs.uid}`, `--gid=${o.runAs.gid}`] : []),
      o.node,
      `--max-old-space-size=${Math.max(64, Math.floor(o.limits.memoryMb * 0.75))}`,
      ...run,
      o.main,
    ],
  };
}

/**
 * The limit of a creator game's website process (the hub of its install), beside the game's own:
 * a fixed share, so one game cannot make its website grow without bound. It is the website part
 * of the per-game share the hub reserves (docs/vps.md); an install with no limits has none.
 */
export const GAME_WEBSITE_LIMITS: GameLimits = { memoryMb: 256, cpu: 0.25 };
export function websiteLimits(game: GameLimits | undefined): GameLimits | undefined {
  return game ? GAME_WEBSITE_LIMITS : undefined;
}

export function spawnGame(opts: {
  appDir: string;
  env: NodeJS.ProcessEnv;
  node?: string;
  /** What this game may use (K2); applied with a systemd scope when it can, else Node's heap size. */
  limits?: GameLimits;
  /** Linux, agent running as root: the account the game runs as (users.ts). */
  runAs?: { uid: number; gid: number };
  onLine: (line: string) => void;
}): RunningGame {
  const { command, args } = gameCommand({
    node: opts.node ?? process.execPath,
    main: resolve(opts.appDir, 'packages/core/src/main.ts'),
    limits: opts.limits,
    mode: limitModeFor(opts.limits),
    runAs: opts.runAs,
  });
  const scoped = command === 'systemd-run';
  const child = spawn(command, args, {
    cwd: opts.appDir,
    env: opts.env,
    ...(opts.runAs && !scoped && { uid: opts.runAs.uid, gid: opts.runAs.gid }),
    // stdin ignored; the IPC channel carries the stop request (Windows has no SIGTERM).
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
    // On Windows a closed console window ends every program in it at once; a console of its
    // own (hidden) lets the game see the manager go (its message channel closes) and still
    // save everyone.
    // Everywhere: a Ctrl+C or a closed terminal reaches the manager only, which stops the
    // game and the database in order (Linux: a process group of its own).
    detached: true,
  });
  for (const stream of [child.stdout!, child.stderr!]) {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (text: string) => {
      const lines = (rest + text).split(/\r?\n/);
      rest = lines.pop() ?? '';
      for (const line of lines) if (line) opts.onLine(line);
    });
    stream.on('end', () => rest && opts.onLine(rest));
  }
  const exited = new Promise<number | null>((done) => {
    child.once('error', (err) => {
      opts.onLine(`Could not start the game: ${err.message}`);
      done(null);
    });
    child.once('exit', (code) => done(code));
  });
  return { child, exited };
}

/**
 * Asks the game to stop and waits: first politely (it saves every player, and has 30 seconds),
 * then with SIGTERM, then for good. Returns whether it stopped without being forced.
 */
export async function stopGame(game: RunningGame, graceMs = 45_000): Promise<boolean> {
  if (game.child.exitCode !== null || game.child.signalCode !== null) return true;
  const waitFor = (ms: number) =>
    Promise.race([
      game.exited.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), ms)),
    ]);
  try {
    game.child.send(SHUTDOWN_MESSAGE);
  } catch {
    game.child.kill('SIGTERM');
  }
  if (await waitFor(graceMs)) return true;
  game.child.kill('SIGTERM');
  if (await waitFor(10_000)) return false;
  game.child.kill('SIGKILL');
  await waitFor(5_000);
  return false;
}
