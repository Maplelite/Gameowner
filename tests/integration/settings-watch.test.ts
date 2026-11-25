import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type ConfigAdmin } from '@mmorpg/sdk';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let config: ConfigAdmin;
/** Each settings read, by module, with what it read. */
const reads: { moduleId: string; value: Record<string, unknown> }[] = [];

/** The settings screen's side: holds ctx.config, as the editor does. */
const screen = defineModule({
  manifest: { id: 'watch-probe', version: '1.0.0', layer: 'meta', configAdmin: true },
  register(ctx) {
    config = ctx.config;
  },
});

/**
 * The modules that keep their settings in memory, each with a field the change is made
 * in. Each must read its settings again before the save answers (`ctx.settings.watch`).
 */
const KEPT: [string, string, number | string][] = [
  ['audio', 'refreshSeconds', 6],
  ['combat', 'critRate', 7],
  ['editor', 'leaseSeconds', 301],
  ['inventory', 'ammoAttackStat', 'magic_attack'],
  ['items', 'collectionScope', 'account'],
  ['mobs', 'corpseMs', 1001],
  ['movement', 'baseSpeed', 151],
  ['security', 'retentionDays', 91],
  ['sessions', 'reconnectGraceSeconds', 31],
  ['skills', 'nearbyRadius', 1537],
  ['status-effects', 'pvpDurationPercent', 90],
  ['summons', 'ownerCap', 4],
  ['targeting', 'range', 449],
];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await loadEnabledModules(
    sources,
    await readModulesFile(resolve(root, 'modules.json')),
  );
  ts = testServer([...enabled, screen]);
  const settings = ts.server.settings;
  const get = settings.get.bind(settings);
  settings.get = async (moduleId, schema) => {
    const value = await get(moduleId, schema);
    reads.push({ moduleId, value: value as Record<string, unknown> });
    return value;
  };
  await ts.server.start();
});

afterAll(async () => {
  await ts.server.stop();
});

describe('a save in the settings screen reaches each module at once (B4.2c)', () => {
  it.each(KEPT)('%s reads its settings again before the save answers', async (id, field, to) => {
    const group = (await config.group(id))!;
    expect(group.value[field]).not.toBe(to);
    const from = reads.length;
    const saved = await config.save(
      id,
      { [field]: to },
      { by: 'account:1', revision: group.revision },
    );
    expect(saved).toMatchObject({ ok: true, changed: [field] });
    const after = reads.slice(from).filter((r) => r.moduleId === id);
    expect(after.at(-1)?.value[field]).toBe(to);
  });
});
