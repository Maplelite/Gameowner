import { resolve } from 'node:path';
import { configFromEnv, type ServerConfig } from './config.js';
import { grantStaff, holdLive, publicUrlFrom, resetOnce } from './deploy.js';
import { CoreLogger } from './logger.js';
import {
  discoverModules,
  loadEnabledModules,
  readModulesFile,
  type ModuleSource,
} from './modules/discover.js';
import { HUB_MODULES } from './net/hub.js';
import { readSavedConfig } from './saved-config.js';
import { Server } from './server.js';

const root = resolve(import.meta.dirname, '../../..');
const modulesFile = process.env.MODULES_FILE ?? resolve(root, 'modules.json');
const moduleDirs = (process.env.MODULE_DIRS ?? `${resolve(root, 'modules')}:/modules`).split(':');

// The game's public address, for the links in mails and the editor's Play from here
// (B9.0b): modules read PUBLIC_URL as they load. Railway names its domain on its own.
try {
  const publicUrl = publicUrlFrom(process.env);
  if (publicUrl) process.env.PUBLIC_URL = publicUrl;
} catch (err) {
  console.error(`boot failed: ${(err as Error).message}`);
  process.exit(1);
}

// The modules load here (a setting's default from the environment, such as SECOND_PASSWORD,
// is read as its module loads), then the server's own settings.
let sources: Map<string, ModuleSource>;
let enabled: string[];
let config: ServerConfig;
try {
  sources = await discoverModules(moduleDirs);
  enabled = await readModulesFile(modulesFile);
  config = configFromEnv();
  // A hub (SERVER_MODE=hub, W0s2) runs only the accounts and the website; the game's modules
  // run in the game's own process.
  if (config.mode === 'hub') enabled = enabled.filter((id) => HUB_MODULES.includes(id));
} catch (err) {
  console.error(`boot failed: ${(err as Error).message}`);
  process.exit(1);
}
const log = new CoreLogger('deploy', config.logLevel);

// A stop asked for while the server boots (a redeploy, a reset) waits for the boot, then
// stops it; before the server is built there is nothing to save.
let server: Server | undefined;
let booted = false;
let stopping = false;
const shutdown = () =>
  server!
    .stop('shutdown')
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      server!.log.error('shutdown failed', { err: String(err) });
      process.exit(1);
    });
const stop = () => {
  if (stopping) return;
  stopping = true;
  if (booted) void shutdown();
  else if (!server) process.exit(0);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
// The server app (H1) runs this process with a message channel: Windows has no SIGTERM for
// another process, so it asks with a message, and if it goes away the channel closes and the
// game saves everyone and stops rather than run on unmanaged. Without a channel, none of
// this fires.
process.on('message', (message) => {
  if (message === 'mmorpg:shutdown') stop();
});
process.on('disconnect', stop);
if (process.send) {
  // When the app that started this process goes away, the pipes that carry the log have no
  // reader: the first line written then fails with EPIPE, and an unhandled 'error' would end
  // the process before it saved anyone.
  process.stdout.on('error', () => undefined);
  process.stderr.on('error', () => undefined);
}

// RESET_DATABASE set to a new word empties the database once (B9.0b, docs/deploy.md). The
// servers still running on it are asked to stop first.
const resetWord = process.env.RESET_DATABASE?.trim();
if (resetWord) {
  try {
    if (await resetOnce(config.databaseUrl, resetWord)) {
      log.info('database emptied for RESET_DATABASE', {});
    }
  } catch (err) {
    console.error(`boot failed: cannot reset the database: ${(err as Error).message}`);
    process.exit(1);
  }
}

// Running on this database until the process ends: a reset started by a newer deployment
// stops this server, which saves its players first.
try {
  await holdLive(
    config.databaseUrl,
    () => {
      log.warn('the database is being reset: stopping', {});
      stop();
    },
    log,
  );
} catch (err) {
  console.error(`boot failed: cannot reach the database: ${(err as Error).message}`);
  process.exit(1);
}

// What was saved in the settings screen goes over the environment (B4.2c).
let saved: Record<string, unknown>;
try {
  saved = await readSavedConfig(config);
} catch (err) {
  console.error(`boot failed: cannot read the saved settings: ${(err as Error).message}`);
  process.exit(1);
}
try {
  server = new Server({ config, saved, modules: await loadEnabledModules(sources, enabled) });
} catch (err) {
  // A bad SECRETS_KEY, a bad setting in the environment, or a module that cannot load.
  console.error(`boot failed: ${(err as Error).message}`);
  process.exit(1);
}
for (const [id, source] of sources) server.moduleSources.set(id, () => source.load(true));

try {
  await server.start();
} catch (err) {
  server.log.error('boot failed', { err: (err as Error).message });
  await server.stop().catch(() => {});
  process.exit(1);
}
booted = true;
if (stopping) await shutdown();

// The first staff account, with no shell on the server (B9.0b, docs/deploy.md).
// Quotes are stripped: a .env file written by hand on Windows often keeps them.
const staffEmail = process.env.STAFF_EMAIL?.trim()
  .replace(/^["']+|["']+$/g, '')
  .trim();
if (staffEmail) grantStaff(server, staffEmail);
