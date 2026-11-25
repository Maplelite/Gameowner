import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { join } from 'node:path';
import {
  Agent,
  applySettingOptions,
  loadSettings,
  saveSettings,
  takeLock,
  LAUNCHER_ENV,
  readState,
  type Install,
} from '@mmorpg/agent';
import { PANEL_APP_ID, PANEL_PORT, startPanelForGame, type Panel } from './panel.js';

/**
 * The server app (H1): the agent (packages/agent, H5a) with one install in this folder and the
 * local control panel. Run from the bundle's launcher, or in development with
 * `pnpm --filter @mmorpg/server-app start`. Options (or the environment variable):
 *   --home <folder>   (MMORPG_HOME)  where data/ and backups/ live; default: .server-app here
 *   --app <folder>    (MMORPG_APP)   the game's files; default: this repository
 *   --panel-port <n>                 the control panel's port; default 7777
 *   --no-open                        do not open the browser
 *   --launch                         start the game at once
 *   --set key=value                  change a setting before the start (repeatable; staffEmail,
 *                                    gamePort, publicUrl, website, tunnel, releaseRepo): the
 *                                    VPS install writes its first settings this way
 *   --settings-only                  with --set: save the settings and end, start nothing
 */

function option(name: string, env?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  return env ? process.env[env] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    const p = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      // Not the app folder (the launcher's current folder): on Windows a browser that starts
      // from there would hold `app` open and block the next Update's rename.
      cwd: homedir(),
    });
    p.on('error', () => undefined);
    p.unref();
  } catch {
    // The address is printed anyway.
  }
}

const repoRoot = resolve(import.meta.dirname, '../../..');
const appDir = resolve(option('app', 'MMORPG_APP') ?? repoRoot);
const home = resolve(option('home', 'MMORPG_HOME') ?? resolve(repoRoot, '.server-app'));
const wantedPort = Number(option('panel-port', 'MMORPG_PANEL_PORT') ?? PANEL_PORT);

const say = (text = '') => console.log(text);

/** Every value of a repeatable option: --set a=1 --set b=2. */
function optionValues(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === `--${name}` && process.argv[i + 1] !== undefined) out.push(process.argv[i + 1]!);
  });
  return out;
}

// Settings given on the command line (B1), written before anything starts. A wrong value ends
// the app with a sentence and changes nothing.
const setOptions = optionValues('set');
if (setOptions.length > 0 || flag('settings-only')) {
  try {
    const file = join(home, 'data', 'app.json');
    const saved = await loadSettings(file);
    await saveSettings(file, applySettingOptions(saved, setOptions));
    say(`Settings saved: ${setOptions.map((p) => p.split('=')[0]).join(', ') || 'none changed'}.`);
  } catch (err) {
    say(`Could not change the settings: ${(err as Error).message}`);
    process.exit(1);
  }
  if (flag('settings-only')) process.exit(0);
}
say('==============================================================');
say('  KichiCreator Server');
say('  Keep this window open while the game runs.');
say('  To stop: press Shutdown in the control panel in your browser.');
say('==============================================================');

// The launcher says what it can do (an Update needs it to change the program folders); a copy
// started any other way says nothing, and its Update button explains why it cannot work.
const launcher = process.env[LAUNCHER_ENV];
const oldLauncher =
  option('home') !== undefined && option('app') !== undefined && appDir === resolve(home, 'app');
const agent = new Agent({
  appDir,
  // One install, run as the account that runs this app.
  users: 'off',
  install: {
    // An older launcher (protocol 1) says nothing but always passes --home and --app = <home>/app.
    launcherProtocol:
      launcher === undefined ? (oldLauncher ? 1 : undefined) : Number(launcher) || 0,
    // Update and Game version end this program for the launcher (exit code 75): the game, the
    // database and the saves are done by then; let go of the panel's port and the folder.
    exit: async (code) => {
      quitting = true;
      await panel?.close();
      await folderLock.release?.().catch(() => undefined);
      process.exit(code);
    },
  },
});
let manager!: Install;
let panel: Panel | undefined;
const folderLock: { release?: () => Promise<void> } = {};
let quitting = false;
async function quit(): Promise<never> {
  if (!quitting) {
    quitting = true;
    say('Stopping the game and the database...');
    await agent.quit();
    await panel?.close();
    await folderLock.release?.().catch(() => undefined);
  }
  // The Postgres package prints a warning when the process exits with its own exit hook
  // pending; the database is already stopped, so say nothing.
  const error = console.error;
  console.error = (...args: unknown[]) => {
    if (!String(args[0]).startsWith('SYNCHRONOUS TERMINATION NOTICE')) error(...args);
  };
  process.exit(0);
}

try {
  manager = await agent.attach('main', home);
  manager.on('log', (l: { source: string; text: string }) => {
    if (l.source !== 'database') console.log(`[${l.source}] ${l.text}`);
  });
  // The website this app starts asks the panel (W0s1) for the owner's Server page.
  panel = await startPanelForGame(manager, {
    port: wantedPort,
    onQuit: () => void quit(),
  });
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    // Perhaps this app is already open: show it instead.
    const open = `http://127.0.0.1:${wantedPort}/`;
    const ours = await fetch(`${open}ping`, { signal: AbortSignal.timeout(2_000) })
      .then((r) => r.json() as Promise<{ app?: string }>)
      .then((j) => j.app === PANEL_APP_ID)
      .catch(() => false);
    if (ours) {
      say(`The server app is already open. Showing it: ${open}`);
      if (!flag('no-open')) openBrowser(open);
      process.exit(0);
    }
    say(`Port ${wantedPort} is used by another program. Close it and start this app again.`);
    process.exit(1);
  }
  say(`Could not start: ${(err as Error).message}`);
  process.exit(1);
}

// One copy per folder, whatever its panel port.
const lock = await takeLock(join(home, 'data'));
if ('heldBy' in lock) {
  await panel.close();
  say(
    `Another copy of this app (process ${lock.heldBy}) is using the folder ${home}. Close it first. If no copy is open, delete ${join(home, 'data', 'app.lock')}.`,
  );
  process.exit(1);
}
folderLock.release = lock.release;
await manager.cleanPartials().catch(() => undefined);

say(`Control panel: ${panel.url}`);
// After an update or a way back the page that is open reloads itself; do not open another tab.
const continuing = (await readState(home)) !== null;
if (!flag('no-open') && !continuing) openBrowser(panel.url);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
  process.on(signal, () => void quit());
}
// Tests read this line.
say(`PANEL_READY ${panel.port}`);
// An update or a way back that was done while the app was closed: finish it (it starts the game).
const finishing = await manager.resumeUpdate().catch((e: Error) => {
  say(`Could not finish the update: ${e.message}`);
  return false;
});
if (flag('launch') && !finishing) {
  void manager.launch().catch((e: Error) => say(`Launch failed: ${e.message}`));
}
