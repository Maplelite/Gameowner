import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { factionDefs } from '@mmorpg/module-factions';
import { FACTIONS, OPENING_STRINGS, PARTS } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/** B8.1: the two sides are rows of the opening, written when the factions module is on. */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

describe('the opening’s sides', () => {
  it('has Aurenhold and Solmara with a colour each, named in the game text', () => {
    expect(PARTS.map((p) => p.id)).toContain('factions');
    expect(FACTIONS).toEqual({ aurenhold: 1, solmara: 2 });
    expect(OPENING_STRINGS['opening.faction.aurenhold']).toBe('Aurenhold');
    expect(OPENING_STRINGS['opening.faction.solmara']).toBe('Solmara');
  });

  it('seeds both sides and publishes them', { timeout: 180_000 }, async () => {
    await resetDatabase();
    const sources = await discoverModules([resolve(root, 'modules')]);
    const enabled = await readModulesFile(resolve(root, 'modules.json'));
    ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
    await ts.server.start();
    await ts.server.settings.set('opening', { seed: true });
    expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
    const sides = [...ts.server.content.snapshot().all(factionDefs).values()];
    expect(sides.map((s) => [s.id, s.name]).sort()).toEqual([
      [1, 'opening.faction.aurenhold'],
      [2, 'opening.faction.solmara'],
    ]);
    expect(new Set(sides.map((s) => s.color)).size).toBe(2);
  });
});
