import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let cookie: string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await loadEnabledModules(
    sources,
    await readModulesFile(resolve(root, 'modules.json')),
  );
  ts = testServer(enabled);
  await ts.server.start();
  await ts.server.seed();
  cookie = await signUp(ts, 'dee@example.com');
  await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
}, 60_000);

afterAll(async () => {
  await ts?.server.stop();
});

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/editor${path}`), {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: () => JSON.parse(text) as Record<string, unknown> };
}

/**
 * Rows the seed has none of, with nested lists and objects, condition trees, records,
 * formulas, numbers below zero and text that needs quotes or looks like a formula.
 */
const SAMPLES: [type: string, key: string, row: Record<string, unknown>][] = [
  [
    'characters.stat-def',
    'zz_power',
    {
      key: 'zz_power',
      kind: 'derived',
      value_type: 'decimal',
      formula: 'stat(str) * 1.5 + level',
      max: 999.5,
      display_group: 'Power, "raw"',
      tooltip_order: -3,
    },
  ],
  [
    'combat.weapon-type',
    'zz_whip',
    {
      key: 'zz_whip',
      hands: 2,
      kind: 'magic',
      ammo: '=SUM(A1)',
      range: 72.5,
      shape: 'line',
      width: 8,
      max_targets: 3,
      damage_max: 'a.stat(str) * 2',
      damage_min: '-1 + a.stat(dex)',
      mastery_percent: 35,
    },
  ],
  [
    'status-effects.status',
    'zz_burn',
    {
      key: 'zz_burn',
      category: 'damage_over_time',
      icon: '-burn',
      duration_ms: 8000,
      tick_ms: 1000,
      stacking: 'stack',
      max_stacks: 5,
      cancellable: true,
      blocks: ['cast', 'items'],
      modifiers: [{ stat: 'str', stage: 'percent', value: -10 }],
      tick_damage: 12.5,
      damage_kind: 'magic',
    },
  ],
  [
    'skills.skill',
    '900',
    {
      id: 900,
      icon: '@fire',
      tags: ['fire', 'area'],
      max_level: 3,
      prerequisites: [{ skill: 1, level: 2 }],
      levels: [{ mp: 5, damage: 120 }, { mp: 6, damage: 140 }, { mp: 7.5 }],
      casting: { windup_ms: 200, active_ms: [100, 300], cancel_ms: 250, weapons: ['zz_whip'] },
      cost: { mp: 5, extra: [{ type: 'items.consume', params: { item: 'gem', count: 1 } }] },
      timing: { cooldown_ms: 1500, group: 'fire', charges: 2, recharge_ms: 4000 },
      targeting: { shape: 'circle', range: 80, union: [{ shape: 'line', range: 40 }] },
      damage: { percent: 150, hits: 2, element: 'fire' },
      effects: [{ type: 'status-effects.apply', params: { status: 'zz_burn', chance: 0.5 } }],
      presentation: { sprites: [{ sprite: 'fx/fire', anchor: 'hit', at_ms: 100 }] },
    },
  ],
  [
    'classes.job',
    '900',
    {
      id: 900,
      tier: 1,
      parent: 0,
      advance_level: 10,
      advance_mode: 'quest',
      requirement: {
        all: [
          { condition: 'characters.level', params: { min: 10 } },
          { not: { any: [{ condition: 'quests.done', params: { quest: 'a,b' } }] } },
        ],
      },
      stat_minimums: { str: 35, dex: 12.5 },
      primary_stat: 'str',
      weapons: ['zz_whip'],
      ap_per_level: 4,
    },
  ],
  [
    'audio.def',
    'zz.night',
    { id: 'zz.night', asset: 'music/night.ogg', kind: 'bgm', memory: 'stream', volume: 0.75 },
  ],
  [
    'audio.playlist',
    'zz_town',
    {
      key: 'zz_town',
      name: 'Town at night\n(second line)',
      map: 1,
      priority: -2,
      condition: { condition: 'core-world.time', params: { from: 20, to: 6 } },
      tracks: ['zz.night', ''],
      shuffle: true,
      crossfade_ms: 1500,
    },
  ],
  ['core-world.region', '900', { id: 900, map: 1, kind: 'town', data: { safe: true, tier: 2 } }],
  [
    'items.item',
    '900',
    {
      id: 900,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'zz_whip',
      grade: 'rare',
      stats: [
        { stat: 'str', base: 17, variance: 5 },
        { stat: 'zz_power', base: 1.5, variance: 0.25 },
      ],
      jobs: [900],
      stat_minimums: [{ stat: 'str', min: 35 }],
      requirement: { all: [{ condition: 'characters.level', params: { min: 10 } }] },
      look: [{ layer: 'weapon_main', part: 'lpc.weapon.whip', palette: '"red", dark' }],
      tradable: false,
      auctionable: false,
      storage: 'character',
    },
  ],
  [
    'items.use',
    'zz_potion',
    {
      key: 'zz_potion',
      cooldown_group: 'hp',
      cooldown_ms: 1000,
      effects: [{ type: 'status-effects.apply', params: { status: 'zz_burn', stacks: 2 } }],
    },
  ],
];

describe('every content type as a sheet (B4.2b)', () => {
  it('exports each enabled type, seeded rows and all, and reads it back unchanged', async () => {
    expect((await call('POST', '/leases', { resource: 'map:1' })).status).toBe(200);
    for (const [type, key, row] of SAMPLES) {
      const saved = await call('PUT', `/content/${type}/${encodeURIComponent(key)}`, {
        row,
        revision: 0,
      });
      expect(saved.status, `${type}: ${saved.text}`).toBe(200);
    }
    const types = (await call('GET', '/types')).json().types as { id: string }[];
    expect(types.map((t) => t.id)).toContain('core-world.loading-tip');
    const seeded: string[] = [];
    for (const { id } of types) {
      const view = await call('GET', `/sheets/${id}`);
      if (id === 'core-world.map-chunk') {
        // Map layers are bytes: the map editor edits them.
        expect(view.status).toBe(400);
        continue;
      }
      expect(view.status, id).toBe(200);
      const csv = await call('GET', `/sheets/${id}/csv`);
      expect(csv.status, id).toBe(200);
      const report = (await call('POST', `/sheets/${id}/check`, { csv: csv.text })).json();
      const rows = (view.json().rows as unknown[]).length;
      expect(report, id).toMatchObject({ ok: true, errors: [], summary: { rows, same: rows } });
      if (rows > 0) seeded.push(id);
    }
    // The seed gives a map (with its atmosphere), loading tips and sprite definitions at least.
    expect(seeded).toEqual(
      expect.arrayContaining([
        'core-world.map',
        'core-world.loading-tip',
        'paperdoll.sprite-def',
        ...SAMPLES.map(([type]) => type),
      ]),
    );
  });

  it('finds where a stat is used: reference fields and the formulas of other modules', async () => {
    const used = (await call('GET', '/usage/characters.stat-def/str')).json();
    const uses = (used.uses as { type: string; key: string; path: string }[]).map(
      (u) => `${u.type}/${u.key} ${u.path}`,
    );
    expect(uses).toEqual(
      expect.arrayContaining([
        'characters.stat-def/zz_power formula: stat(str)',
        'combat.weapon-type/zz_whip damage_max: a.stat(str)',
        'classes.job/900 primary_stat',
        'status-effects.status/zz_burn modifiers.0.stat',
        'items.item/900 stats.0.stat',
        'items.item/900 stat_minimums.0.stat',
      ]),
    );
  });
});
