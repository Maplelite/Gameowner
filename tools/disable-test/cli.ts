import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { runDisableTest } from './run.js';

const root = resolve(import.meta.dirname, '../..');
const sources = await discoverModules(
  (process.env.MODULE_DIRS ?? resolve(root, 'modules')).split(':'),
);
const defs = await loadEnabledModules(
  sources,
  await readModulesFile(process.env.MODULES_FILE ?? resolve(root, 'modules.json')),
);
const localUrl = (() => {
  try {
    return readFileSync(resolve(root, '.test-database-url'), 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
})();
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  localUrl ??
  process.env.DATABASE_URL ??
  'postgres://postgres:postgres@127.0.0.1:5432/mmorpg_test';

const results = await runDisableTest(defs, { databaseUrl });
let failed = false;
for (const r of results) {
  const label = r.disabled === null ? 'all enabled' : `without ${r.disabled}`;
  console.log(`${r.outcome === 'failed' ? 'FAIL' : 'ok  '} ${label}: ${r.outcome} (${r.detail})`);
  if (r.outcome === 'failed') failed = true;
}
process.exit(failed ? 1 : 0);
