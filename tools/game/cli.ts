import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import {
  configFromEnv,
  discoverModules,
  loadEnabledModules,
  readModulesFile,
  Server,
} from '@mmorpg/core';
import { readTree } from '@mmorpg/module-editor';

/**
 * The saved game as files (H4b), for the admin session:
 *   pnpm game:export [--out <folder>] [--seed]   writes game/<world>/ from the database's published game
 *   pnpm game:check game/<world>                  checks a saved game against the engine's schemas
 * Both boot the modules on DATABASE_URL like db:migrate does (no port, no ticks), so point it
 * at a scratch database when a folder from someone else is checked.
 */
const root = resolve(import.meta.dirname, '../..');
const [command, ...args] = process.argv.slice(2);

async function boot(): Promise<Server> {
  const config = { ...configFromEnv(), logLevel: 'warn' as const, autoTick: false };
  const sources = await discoverModules(
    (process.env.MODULE_DIRS ?? resolve(root, 'modules')).split(':'),
  );
  const enabled = await readModulesFile(process.env.MODULES_FILE ?? resolve(root, 'modules.json'));
  const server = new Server({ config, modules: await loadEnabledModules(sources, enabled) });
  await server.prepare();
  // The published game, as a running server would hold it.
  await server.content.loadActive();
  return server;
}

const option = (name: string) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};

async function exportGame(): Promise<void> {
  const out = resolve(option('--out') ?? root);
  const server = await boot();
  try {
    if (args.includes('--seed') && server.content.activeVersion <= 0) {
      await server.seed();
      const published = await server.content.publish({ author: 'game:export', note: 'seed' });
      if (!published.ok) throw new Error('The seeded content did not publish.');
    }
    const result = await server.executeCommand('game.files-zip', {});
    if (!result.ok) throw new Error(result.error);
    const { data } = JSON.parse(result.output) as { name: string; data: string };
    const files = unzipSync(new Uint8Array(Buffer.from(data, 'base64')));
    const worlds = new Set(Object.keys(files).map((p) => p.split('/').slice(0, 2).join('/')));
    // Nothing is removed or written outside out/game/<world>/ whatever a name holds.
    const gameDir = resolve(out, 'game');
    for (const p of Object.keys(files)) {
      const at = resolve(out, p);
      if (!/^game\/[a-z0-9][a-z0-9-]{0,39}\//.test(p) || !at.startsWith(`${gameDir}/`)) {
        throw new Error(`The file ${p} is not inside game/<world>/, so nothing was written.`);
      }
    }
    // The world's folder is written whole, so a file the game no longer has goes.
    for (const w of worlds) await rm(join(out, w), { recursive: true, force: true });
    for (const [path, bytes] of Object.entries(files)) {
      const file = join(out, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
    console.log(`wrote ${Object.keys(files).length} files to ${[...worlds].join(', ')} in ${out}`);
  } finally {
    await server.stop();
  }
}

async function walk(dir: string, prefix = '', out = new Map<string, Buffer>()) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await walk(join(dir, entry.name), path, out);
    else if (entry.isFile()) out.set(path, await readFile(join(dir, entry.name)));
  }
  return out;
}

async function checkGame(): Promise<void> {
  const folder = args.find((a) => !a.startsWith('--'));
  if (!folder) throw new Error('usage: pnpm game:check game/<world>');
  const dir = resolve(folder);
  const files = await walk(dir).catch(() => {
    throw new Error(`Cannot read the folder ${folder}.`);
  });
  const read = readTree(files);
  let errors = 0;
  const show = (severity: string, where: string, message: string) => {
    if (severity === 'error') errors++;
    console.log(`${severity}: ${where.split(sep).join('/')}: ${message}`);
  };
  for (const i of read.issues) show(i.severity, i.path, i.message);
  if (errors === 0) {
    const server = await boot();
    try {
      const report = await server.transfer.check(read.game);
      for (const i of report.issues) {
        show(
          i.severity,
          [i.contentType, i.key, i.module].filter(Boolean).join(' ') || 'game',
          i.message,
        );
      }
      if (!report.ok && report.issues.every((i) => i.severity !== 'error')) errors++;
    } finally {
      await server.stop();
    }
  }
  const rows = read.game.content.reduce((n, c) => n + c.rows.length, 0);
  console.log(
    `${folder}: ${read.game.content.length} content types, ${rows} rows, ${read.game.assets.length} files, ${
      Object.keys(read.game.strings).length
    } languages: ${errors === 0 ? 'ok' : `${errors} problem(s)`}`,
  );
  if (errors > 0) process.exitCode = 1;
}

(command === 'export'
  ? exportGame()
  : command === 'check'
    ? checkGame()
    : Promise.reject(new Error('usage: tsx tools/game/cli.ts export|check'))
).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
