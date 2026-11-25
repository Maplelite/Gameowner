import { expect, vi } from 'vitest';
import {
  defineModule,
  MapGrid,
  type ContentRow,
  type ContentTypeDef,
  type EntityId,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import classes, { jobs } from '@mmorpg/module-classes';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import items, { grades, itemDefs, SAMPLE_GRADES, type ItemsApi } from '@mmorpg/module-items';
import inventory, {
  InventoryFailure,
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import movement from '@mmorpg/module-movement';
import sessions from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import loot, { LootFailure, lootTables, type Kill, type LootApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  loot: LootApi;
  inv: InventoryApi;
  items: ItemsApi;
  chars: CharactersApi;
  world: WorldApi;
  combat: CombatApi;
}

/** A probe that declares what it calls (a test module must, like any module). */
export function probe(onStart: (r: Reach) => void): ModuleDefinition {
  return defineModule({
    manifest: {
      id: 'probe',
      version: '1.0.0',
      layer: 'gameplay',
      requires: {
        loot: '^0.1.0',
        inventory: '^0.1.0',
        items: '^0.1.0',
        characters: '^0.1.0',
        'core-world': '^0.1.0',
        combat: '^0.1.0',
      },
    },
    start(c) {
      onStart({
        ctx: c,
        loot: c.modules.api<LootApi>('loot')!,
        inv: c.modules.api<InventoryApi>('inventory')!,
        items: c.modules.api<ItemsApi>('items')!,
        chars: c.modules.api<CharactersApi>('characters')!,
        world: c.modules.api<WorldApi>('core-world')!,
        combat: c.modules.api<CombatApi>('combat')!,
      });
    },
  });
}

/**
 * A stand-in for summons (B5.8) with only what loot asks it: the owner of a living summon.
 * summons' own tests use mobs, which uses loot, so loot's tests cannot load the real one.
 */
export const summonOwners = new Map<EntityId, EntityId>();
export const fakeSummons = defineModule({
  manifest: { id: 'summons', version: '0.1.0', layer: 'gameplay' },
  api: () => ({ ownerOf: (e: EntityId) => summonOwners.get(e) }),
});

export const MODULES = [
  accounts,
  characters,
  classes,
  world,
  movement,
  sessions,
  combat,
  statusEffects,
  skills,
  items,
  inventory,
  loot,
];

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Item ids of the test content. */
export const SWORD = 1;
export const POTION = 2;
export const LETTER = 3;
export const RING = 4;

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The test game: a map, the sample tabs (the equipment tab of 4 slots, to fill it) and
 * grades, a sword with a rolled attack, potions that stack, a letter bound on pickup and a
 * ring; and loot tables: `slime` (a sword, 3 potions and 10 to 20 gold, all certain),
 * `bat` (nothing but a ring at 50 percent), `letter`, `chest` (a ring and `letter`), a
 * family table for slimes and a level band.
 */
export function content(): Row[] {
  const tabs = SAMPLE_TABS.map((t): Row => [
    tabDefs,
    t.key === 'equipment' ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 } : t,
  ]);
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 1000 }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    [jobs, { id: 0, tier: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [weaponTypes, { key: 'sword', damage_max: 'a.stat(attack) + 10' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...tabs,
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [
      itemDefs,
      {
        id: SWORD,
        name: 'item.sword',
        kind: 'equipment',
        equip_type: 'weapon',
        weapon_type: 'sword',
        stats: [{ stat: 'attack', base: 17, variance: 5 }],
        look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
      },
    ],
    [itemDefs, { id: POTION, name: 'item.potion', kind: 'consumable', max_stack: 100 }],
    [
      itemDefs,
      { id: LETTER, kind: 'quest', bound_on_pickup: true, tradable: false, auctionable: false },
    ],
    [itemDefs, { id: RING, kind: 'equipment', equip_type: 'ring' }],
    [
      lootTables,
      {
        key: 'slime',
        entries: [
          { item: SWORD, chance: 100 },
          { item: POTION, chance: 100, min: 3, max: 3 },
        ],
        gold_chance: 100,
        gold_min: 10,
        gold_max: 20,
      },
    ],
    [lootTables, { key: 'bat', entries: [{ item: RING, chance: 50 }] }],
    [lootTables, { key: 'letter', entries: [{ item: LETTER, chance: 100 }] }],
    // A chest for the GM's drop: a ring and what `letter` holds.
    [lootTables, { key: 'chest', includes: ['letter'], entries: [{ item: RING, chance: 100 }] }],
    [
      lootTables,
      {
        key: 'slime-family',
        shared: true,
        families: ['slime'],
        entries: [{ item: RING, chance: 100 }],
      },
    ],
    [
      lootTables,
      {
        key: 'band-10-20',
        shared: true,
        min_level: 10,
        max_level: 20,
        entries: [{ item: LETTER, chance: 100 }],
      },
    ],
    [maps, { id: 1, width: 40, height: 30 }],
    [maps, { id: 2, width: 20, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, x: 100, y: 100 }],
  ];
  for (const id of [1, 2]) {
    const size = id === 1 ? { width: 40, height: 30 } : { width: 20, height: 20 };
    for (const row of chunkRows(id, new MapGrid({ ...size, tileSize: 32 }))) {
      rows.push([mapChunks, row]);
    }
  }
  return rows;
}

/** Starts a server with the test game published. */
export async function start(modules: ModuleDefinition[], rows = content()): Promise<TestServer> {
  await resetDatabase();
  summonOwners.clear();
  const ts = testServer(modules);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  // EXP never levels a test character up, so EXP reads as what was given.
  await ts.server.settings.set('characters', { expFormula: '1000000' });
  return ts;
}

/** Wall-clock time the tests move by hand: ownership and the ground read Date.now. */
export const clock = {
  now: 0,
  /** From here on time moves only with `pass`. */
  freeze(): void {
    clock.now = Date.now() + 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  },
  pass(ms: number): void {
    clock.now += ms;
  },
};

/**
 * A character standing on a map with no client: made through the API (with the real
 * clock), its stats loaded, its body put on the map (loot learns it from map.changed)
 * unless `spawn` is false.
 */
export async function player(
  ts: TestServer,
  r: Reach,
  email: string,
  at: { x: number; y: number },
  map = 1,
  spawn = true,
): Promise<{ id: number; entity: EntityId; cookie: string }> {
  const mocked = vi.isMockFunction(Date.now);
  if (mocked) vi.mocked(Date.now).mockRestore();
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await r.chars.stats.load(character.id);
  if (mocked) vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  // Without a body (it enters through a client): -1.
  const entity = spawn ? r.world.spawn(r.world.field(map).id, at, character.id) : -1;
  return { id: character.id, entity, cookie };
}

/** A kill on map 1 at (200, 200) of a level 1 monster worth 100 EXP, from `table`. */
export function kill(
  r: Reach,
  contributors: { entity: EntityId; damage: number }[],
  extra: Partial<Kill> = {},
): Kill {
  return {
    spaceId: r.world.field(1).id,
    at: { x: 200, y: 200 },
    source: 'mob:1',
    level: 1,
    exp: 100,
    table: '',
    family: '',
    killer: contributors[0]?.entity ?? null,
    contributors,
    ...extra,
  };
}

/** The refusal code a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof LootFailure || err instanceof InventoryFailure) return err.code;
    return String(err);
  }
  return 'no refusal';
}

/** A character's EXP as characters keeps it. */
export async function expOf(r: Reach, characterId: number): Promise<number> {
  return (await r.chars.progress.progress(characterId)).exp;
}
