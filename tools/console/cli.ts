import { resolve } from 'node:path';
import {
  configFromEnv,
  discoverModules,
  loadEnabledModules,
  readModulesFile,
  Server,
} from '@mmorpg/core';

/**
 * Runs one console command against the database, for example
 * `pnpm console accounts.role '{"email":"me@example.com","role":"publisher"}'`.
 * It boots the modules without listening or ticking, so it suits commands that change
 * stored data (roles, verification, restores); commands about a running world do not apply.
 */
const root = resolve(import.meta.dirname, '../..');
const [name, json = '{}'] = process.argv.slice(2);

async function main(): Promise<void> {
  const config = { ...configFromEnv(), logLevel: 'warn' as const, autoTick: false };
  const sources = await discoverModules(
    (process.env.MODULE_DIRS ?? resolve(root, 'modules')).split(':'),
  );
  const enabled = await readModulesFile(process.env.MODULES_FILE ?? resolve(root, 'modules.json'));
  const server = new Server({ config, modules: await loadEnabledModules(sources, enabled) });
  try {
    await server.prepare();
    if (!name) {
      for (const c of server.commands.list('console')) console.log(`${c.name}  ${c.description}`);
      return;
    }
    const result = await server.executeCommand(name, JSON.parse(json) as unknown);
    if (!result.ok) throw new Error(result.error);
    if (result.output) console.log(result.output);
  } finally {
    await server.stop();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
