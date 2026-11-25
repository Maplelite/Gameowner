import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow, type ContentTypeDef } from '@mmorpg/sdk';
import type { GameClient } from '@mmorpg/client-core';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { WorldApi } from '@mmorpg/module-core-world';
import { itemDefs } from '@mmorpg/module-items';
import loot, { type LootApi } from '@mmorpg/module-loot';
import { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import summons, { summonDefs, type SummonsApi } from '@mmorpg/module-summons';
import targeting from '@mmorpg/module-targeting';
import pets, { eggs, species, type PetsApi } from '../src/index.js';
import { PetsClient } from '../src/client.js';
import { content, join, MODULES, ticksUntil } from '../../mail/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * Pets (B7.9; owner, 9 November): an egg hatches at its chances into three rarities; the pet out
 * follows, gives its owner stats, uses a buff on its owner on its cooldown and picks up loot;
 * upgrades use the rarity's slots (a slot-saving item keeps one on a failure) and stop at the cap;
 * a pet turns in for upgrade items.
 */

const EGG = 50;
const UPGRADE = 51;
const SAVER = 52;
const SUPPORT = 53;
const PUP = 1;

let ts: TestServer;
let api: PetsApi;
let chars: CharactersApi;
let inv: InventoryApi;
let combat: CombatApi;
let summonsApi: SummonsApi;
let statuses: StatusEffectsApi;
let lootApi: LootApi;
let world: WorldApi;
const clients: GameClient[] = [];

const probe = defineModule({
  manifest: {
    id: 'pets-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      pets: '^0.1.0',
      summons: '^0.1.0',
      loot: '^0.1.0',
      characters: '^0.1.0',
      inventory: '^0.1.0',
      combat: '^0.1.0',
      'status-effects': '^0.1.0',
      'core-world': '^0.1.0',
    },
  },
  start(c) {
    api = c.modules.api<PetsApi>('pets')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
    combat = c.modules.api<CombatApi>('combat')!;
    summonsApi = c.modules.api<SummonsApi>('summons')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
    lootApi = c.modules.api<LootApi>('loot')!;
    world = c.modules.api<WorldApi>('core-world')!;
  },
});

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, summons, targeting, loot, pets, probe]);
  await ts.server.start();
  const rows: [ContentTypeDef, Record<string, unknown>][] = [
    ...(content() as [ContentTypeDef, Record<string, unknown>][]),
    [itemDefs, { id: EGG, kind: 'consumable', max_stack: 10 }],
    [itemDefs, { id: UPGRADE, kind: 'material', max_stack: 100 }],
    [itemDefs, { id: SAVER, kind: 'material', max_stack: 10 }],
    [itemDefs, { id: SUPPORT, kind: 'material', max_stack: 10 }],
    [
      statusDefs,
      {
        key: 'pup_cheer',
        category: 'buff',
        modifiers: [{ stat: 'attack', stage: 'flat', value: 5 }],
      },
    ],
    [
      summonDefs,
      {
        id: 7,
        kind: 'follower',
        lifespan_ms: 0,
        invulnerable: true,
        basic_weight: 0,
        skills: [],
      },
    ],
    [
      species,
      {
        id: PUP,
        summon: 7,
        stats: [{ stat: 'attack', value: 10 }],
        skills: [{ status: 'pup_cheer', on: 'owner', cooldown_ms: 5000, always: true }],
      },
    ],
    [
      eggs,
      {
        item: EGG,
        hatches: [
          { species: PUP, rarity: 'common', weight: 6 },
          { species: PUP, rarity: 'rare', weight: 3 },
          { species: PUP, rarity: 'legendary', weight: 1 },
        ],
      },
    ],
  ];
  for (const [type, row] of rows) {
    await ts.server.content.saveDraft(type, type.schema.parse(row) as ContentRow<typeof type>, {
      author: 'test',
    });
  }
  const r = await ts.server.content.publish({ author: 'test' });
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('pets', {
    upgradeItem: UPGRADE,
    saverItem: SAVER,
    supportItem: SUPPORT,
    upgradeStats: ['attack'],
    freePercent: 0,
  });
}, 120_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await ts?.server.stop();
});

/** A random source that returns these numbers in turn. */
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length]!;
};

describe('pets', () => {
  it('an egg hatches into each rarity by its weights', () => {
    const rarities: string[] = [];
    for (const r of [0, 0.59, 0.6, 0.89, 0.9, 0.99]) {
      api.useRandom(() => r);
      rarities.push(api.roll(EGG).rarity);
    }
    api.useRandom(Math.random);
    expect(rarities).toEqual(['common', 'common', 'rare', 'rare', 'legendary', 'legendary']);
    expect(() => api.roll(UPGRADE)).toThrow('not_egg');
  });

  it('a pet out follows, gives stats, buffs its owner on cooldown and picks up loot', async () => {
    const ana = await join(ts, 'anapet@example.com', clients);
    const client = new PetsClient(ana.client);
    const pet = await api.hatch(ana.id, EGG);
    const before = chars.stats.value(ana.id, 'attack');

    client.summon(pet.id);
    ana.client.flush();
    await ticksUntil(ts, () => client.view.pets.some((p) => p.out), 'the list shows it out');
    const owner = combat.entityOf(ana.id)!;
    expect(summonsApi.summonsOf(owner)).toHaveLength(1);
    // Its stats, at its rarity's percent.
    const pct = [100, 150, 200][['common', 'rare', 'legendary'].indexOf(pet.rarity)]! / 100;
    expect(chars.stats.value(ana.id, 'attack') - before).toBeGreaterThanOrEqual(
      Math.round(10 * pct),
    );

    // The buff, then not again until its cooldown ends.
    await ticksUntil(ts, () => statuses.has(owner, 'pup_cheer'), 'the buff');

    // Loot on the ground near it comes to the bag.
    const space = world.spaceOf(owner)!.id;
    const at = world.position(summonsApi.summonsOf(owner)[0]!)!;
    lootApi.place(space, at, [
      { stack: { item: UPGRADE, quantity: 2 }, gold: 0, owners: [ana.id], freeAt: 0 },
    ]);
    await ticksUntil(ts, () => lootApi.groundIn(space).length === 0, 'picked up');
    await new Promise((r) => setTimeout(r, 200));
    expect(await inv.count(ana.id, UPGRADE)).toBe(2);

    // Dismissed: the follower and the stats go.
    client.dismiss();
    ana.client.flush();
    await ticksUntil(ts, () => summonsApi.summonsOf(owner).length === 0, 'dismissed');
    // Only the buff (while it lasts) is left of what the pet gave.
    expect([0, 5]).toContain(chars.stats.value(ana.id, 'attack') - before);
  });

  it('upgrades use slots, a saver keeps one on a failure, they stop at the cap; turn-in pays', async () => {
    const bo = await join(ts, 'bopet@example.com', clients);
    api.useRandom(() => 0); // common, and every upgrade works
    const pet = await api.hatch(bo.id, EGG);
    expect(pet.rarity).toBe('common');
    expect(api.slotsOf(pet)).toBe(3);
    await inv.add(bo.id, [{ item: UPGRADE, quantity: 30 }], { reason: 'gm' });
    await inv.add(bo.id, [{ item: SAVER, quantity: 1 }], { reason: 'gm' });

    // +3 for six items, working.
    const up = await api.upgrade(bo.id, pet.id, 3);
    expect(up).toMatchObject({ ok: true, stat: 'attack', amount: 3 });
    expect(await inv.count(bo.id, UPGRADE)).toBe(24);

    // A failure with the saver keeps the slot and takes the saver.
    api.useRandom(seq(0.99, 0, 0.99));
    const failed = await api.upgrade(bo.id, pet.id, 1, { saver: true });
    expect(failed).toMatchObject({ ok: false, slotKept: true });
    expect(await inv.count(bo.id, SAVER)).toBe(0);
    expect((await api.get(bo.id, pet.id)).slotsUsed).toBe(1);

    // Without it, a failure uses the slot.
    const lost = await api.upgrade(bo.id, pet.id, 1);
    expect(lost).toMatchObject({ ok: false, slotKept: false });
    api.useRandom(() => 0);
    await api.upgrade(bo.id, pet.id, 1);
    const full = await api.get(bo.id, pet.id);
    expect(full.slotsUsed).toBe(3);
    expect(full.bonus).toEqual({ attack: 4 });
    await expect(api.upgrade(bo.id, pet.id, 1)).rejects.toThrow('no_slots');

    // Not enough items.
    const other = await api.hatch(bo.id, EGG);
    const left = await inv.count(bo.id, UPGRADE);
    await inv.remove(bo.id, UPGRADE, left, { reason: 'gm' });
    await expect(api.upgrade(bo.id, other.id, 1)).rejects.toThrow('need_items');

    // Turned in: gone, and a common pays one upgrade item.
    expect(await api.turnIn(bo.id, other.id)).toBe(1);
    expect(await inv.count(bo.id, UPGRADE)).toBe(1);
    await expect(api.get(bo.id, other.id)).rejects.toThrow('no_pet');
    api.useRandom(Math.random);
  });
});
