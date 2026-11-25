import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';
import {
  configFromEnv,
  discoverModules,
  loadEnabledModules,
  readModulesFile,
  Server,
} from '@mmorpg/core';

/** db:migrate, db:seed, db:reset and db:backup (design 2.5). */
const root = resolve(import.meta.dirname, '../..');
const command = process.argv[2];
const config = { ...configFromEnv(), logLevel: 'warn' as const, autoTick: false };

async function server(): Promise<Server> {
  const sources = await discoverModules(
    (process.env.MODULE_DIRS ?? resolve(root, 'modules')).split(':'),
  );
  const enabled = await readModulesFile(process.env.MODULES_FILE ?? resolve(root, 'modules.json'));
  return new Server({ config, modules: await loadEnabledModules(sources, enabled) });
}

async function migrate(): Promise<void> {
  const s = await server();
  try {
    const plan = await s.prepare();
    console.log(`migrated core and ${plan.length} module(s)`);
  } finally {
    await s.stop();
  }
}

async function run(): Promise<void> {
  switch (command) {
    case 'migrate':
      return migrate();
    case 'seed': {
      const s = await server();
      try {
        const seeded = await s.seed();
        console.log(seeded.length ? `seeded: ${seeded.join(', ')}` : 'no module has seed data');
        // Seeds write drafts; publishing them gives a new game a world to walk in.
        if (seeded.length) {
          const result = await s.content.publish({ author: 'seed', note: 'starter content' });
          for (const i of result.issues) {
            console.log(`${i.severity}: ${i.contentType ?? ''} ${i.key ?? ''} ${i.message}`);
          }
          if (!result.ok) throw new Error('the seeded content did not publish');
          console.log(`published content version ${result.versionId}`);
        }
      } finally {
        await s.stop();
      }
      return;
    }
    case 'reset': {
      if (!process.argv.includes('--yes')) {
        throw new Error(
          `db:reset drops every table in ${new URL(config.databaseUrl).pathname.slice(1)}. Run again with --yes.`,
        );
      }
      const client = new pg.Client({ connectionString: config.databaseUrl });
      await client.connect();
      await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
      await client.end();
      console.log('dropped all tables');
      return migrate();
    }
    case 'backup': {
      const dir = resolve(root, 'backups');
      await mkdir(dir, { recursive: true });
      const file = resolve(dir, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
      await new Promise<void>((ok, fail) => {
        const p = spawn('pg_dump', ['--format=custom', `--file=${file}`, config.databaseUrl], {
          stdio: 'inherit',
        });
        p.on('error', (e) => fail(new Error(`pg_dump not found: ${e.message}`)));
        p.on('exit', (code) =>
          code === 0 ? ok() : fail(new Error(`pg_dump exited with ${code}`)),
        );
      });
      console.log(`backup written to ${file}`);
      console.log(`restore with: pg_restore --clean --if-exists --dbname=<url> ${file}`);
      return;
    }
    default:
      throw new Error('usage: tsx tools/db/cli.ts migrate|seed|reset|backup');
  }
}

run().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
