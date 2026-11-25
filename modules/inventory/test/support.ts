import { expect } from 'vitest';
import {
  defineModule,
  MapGrid,
  type ContentRow,
  type ContentTypeDef,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  creationOptions,
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import classes, { jobs } from '@mmorpg/module-classes';
import combat, { weaponTypes } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps } from '@mmorpg/module-core-world';
import items, {
  ammoTypes,
  collections,
  grades,
  ItemFailure,
  itemDefs,
  SAMPLE_AMMO,
  SAMPLE_GRADES,
  useDefs,
} from '@mmorpg/module-items';
import type { ItemsApi } from '@mmorpg/module-items';
import movement from '@mmorpg/module-movement';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import inventory, {
  InventoryFailure,
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/** What a probe module reaches on one server. */
export interface Reach {
  ctx: ModuleContext;
  inv: InventoryApi;
  items: ItemsApi;
  chars: CharactersApi;
}

/** A probe that declares what it calls (a test module must, like any module). */
export function probe(onStart: (r: Reach) => void): ModuleDefinition {
  return defineModule({
    manifest: {
      id: 'probe',
      version: '1.0.0',
      layer: 'gameplay',
      requires: { inventory: '^0.1.0', items: '^0.1.0', characters: '^0.1.0' },
    },
    start(c) {
      onStart({
        ctx: c,
        inv: c.modules.api<InventoryApi>('inventory')!,
        items: c.modules.api<ItemsApi>('items')!,
        chars: c.modules.api<CharactersApi>('characters')!,
      });
    },
  });
}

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
  paperdoll,
  items,
  inventory,
];

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Item ids of the test content. */
export const SWORD = 1;
export const GREATSWORD = 2;
export const SHIELD = 3;
export const POTION = 4;
export const ARROW = 5;
export const HIGH_HELM = 6;
export const BOW = 7;
export const RING = 8;
export const LETTER = 9;
export const COSTUME_HAT = 10;
export const STR_HELM = 11;
export const ROCK = 12;
export const KEEPSAKE = 13;
export const HEAVY_ARROW = 14;

/**
 * The test game: the sample tabs (the equipment tab small, to fill it) and slots, a sword,
 * a two-handed sword, a shield, potions, arrows, gear with requirements, a ring bound on
 * equip, a quest letter, a costume hat, a rock that cannot be stored (and goes in a
 * collection) and a keepsake only for the character's own storage.
 */
export function content(): [ContentTypeDef, Record<string, unknown>][] {
  const tabs = SAMPLE_TABS.map((t): [ContentTypeDef, Record<string, unknown>] => [
    tabDefs,
    t.key === 'equipment' ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 } : t,
  ]);
  const slots = SAMPLE_SLOTS.map((s): [ContentTypeDef, Record<string, unknown>] => [slotDefs, s]);
  const item = (row: Record<string, unknown>): [ContentTypeDef, Record<string, unknown>] => [
    itemDefs,
    row,
  ];
  return [
    [statDefs, { key: 'str', kind: 'base', default_value: 4, ap_cost: 1 }],
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [jobs, { id: 0, tier: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [weaponTypes, { key: 'sword', damage_max: 'a.stat(attack) + 10' }],
    [weaponTypes, { key: 'bow', ammo: 'arrow', damage_max: 'a.stat(attack) + 8' }],
    ...SAMPLE_GRADES.map((g): [ContentTypeDef, Record<string, unknown>] => [grades, g]),
    ...SAMPLE_AMMO.map((a): [ContentTypeDef, Record<string, unknown>] => [ammoTypes, a]),
    ...tabs,
    ...slots,
    item({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      stats: [{ stat: 'attack', base: 17, variance: 5 }],
      look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    }),
    item({
      id: GREATSWORD,
      kind: 'equipment',
      equip_type: 'two_handed',
      weapon_type: 'sword',
      stats: [{ stat: 'attack', base: 30 }],
    }),
    item({
      id: SHIELD,
      kind: 'equipment',
      equip_type: 'shield',
      stats: [{ stat: 'max_hp', base: 10 }],
      look: [{ layer: 'shield', part: 'lpc.{body}.shield_kite.kite_blue_blue' }],
    }),
    [useDefs, { key: 'red_potion', effects: [{ type: 'combat.heal', params: { percent: 50 } }] }],
    item({ id: POTION, kind: 'consumable', max_stack: 100, use: 'red_potion' }),
    item({ id: ARROW, kind: 'ammo', ammo_type: 'arrow', ammo_attack: 3, max_stack: 2000 }),
    item({
      id: HEAVY_ARROW,
      kind: 'ammo',
      ammo_type: 'arrow',
      ammo_attack: 9,
      max_stack: 2000,
      level: 50,
    }),
    item({ id: HIGH_HELM, kind: 'equipment', equip_type: 'hat', level: 50 }),
    item({ id: BOW, kind: 'equipment', equip_type: 'weapon', weapon_type: 'bow' }),
    item({ id: RING, kind: 'equipment', equip_type: 'ring', bound_on_equip: true }),
    item({
      id: LETTER,
      kind: 'quest',
      bound_on_pickup: true,
      tradable: false,
      auctionable: false,
    }),
    item({
      id: COSTUME_HAT,
      kind: 'costume',
      equip_type: 'hat',
      look: [{ layer: 'hat', part: 'lpc.hat.wizard' }],
    }),
    item({
      id: STR_HELM,
      kind: 'equipment',
      equip_type: 'hat',
      stat_minimums: [{ stat: 'str', min: 50 }],
      look: [
        { layer: 'hat', part: 'lpc.hat.helmet' },
        { layer: 'hair_front', part: '' },
      ],
    }),
    item({ id: ROCK, kind: 'material', max_stack: 50, storage: 'none' }),
    item({ id: KEEPSAKE, kind: 'misc', storage: 'character' }),
    [collections, { key: 'rocks', items: [ROCK] }],
  ];
}

/** The test game with a map to stand on, a body to wear things on and HP to hit. */
export function worldContent(): [ContentTypeDef, Record<string, unknown>][] {
  const rows = content();
  rows.push(
    [maps, { id: 1, width: 40, height: 30 }],
    [startingKits, { key: 'default', map_id: 1, x: 100, y: 100 }],
    [creationOptions, { key: 'male', category: 'body', part: 'lpc.{body}.body' }],
    [creationOptions, { key: 'female', category: 'body', part: 'lpc.{body}.body' }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
  );
  for (const row of chunkRows(1, new MapGrid({ width: 40, height: 30, tileSize: 32 }))) {
    rows.push([mapChunks, row]);
  }
  return rows;
}

/** Starts a server with the test game published. */
export async function start(
  modules: ModuleDefinition[],
  rows = content(),
  reset = true,
): Promise<TestServer> {
  if (reset) await resetDatabase();
  const ts = testServer(modules);
  await ts.server.start();
  if (rows.length > 0) {
    for (const [def, row] of rows) {
      await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
    }
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  }
  return ts;
}

/** A new character (and account, unless a cookie is given); a body in a game with a world. */
export async function newCharacter(
  ts: TestServer,
  email: string,
  name: string,
  cookie?: string,
  appearance?: Record<string, string>,
) {
  cookie ??= await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name, ...(appearance && { appearance }) }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, id: character.id };
}

/** The refusal code a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof InventoryFailure || err instanceof ItemFailure ? err.code : String(err);
  }
  return 'no refusal';
}

/** Every item row of a character, as the database has it. */
export async function rows(ts: TestServer, characterId: number) {
  return ts.server.db.query<{
    instance_id: string;
    place: string;
    tab: string;
    slot: number;
    item_id: number;
    quantity: number;
  }>(
    `SELECT instance_id, place, tab, slot, item_id, quantity FROM inventory_items
     WHERE character_id = $1 ORDER BY place, tab, slot`,
    [characterId],
  );
}

/**
 * Holds a character's bag row locked in a transaction of the test's own, so operations on
 * it wait in the database; `release` lets them go, in the order they came. The bag row
 * must exist (any earlier operation makes it).
 */
export async function holdBag(
  ts: TestServer,
  characterId: number,
): Promise<{ release(): Promise<void> }> {
  let release!: () => void;
  const released = new Promise<void>((res) => (release = res));
  held.add(release);
  let locked!: () => void;
  const isLocked = new Promise<void>((res) => (locked = res));
  const done = ts.server.db.transaction(async (tx) => {
    await tx.query('SELECT 1 FROM inventory_bags WHERE character_id = $1 FOR UPDATE', [
      characterId,
    ]);
    locked();
    await released;
  });
  await isLocked;
  return {
    release: async () => {
      held.delete(release);
      release();
      await done;
    },
  };
}

const held = new Set<() => void>();

/** Lets go of every bag a test still holds (a test that failed half way). */
export function releaseBags(): void {
  for (const release of held) release();
  held.clear();
}

/** Waits until `n` sessions of this test database wait for a lock. */
export async function lockWaiters(ts: TestServer, n: number): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          await ts.server.db.query<{ n: string }>(
            `SELECT count(*) AS n FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          )
        ).map((r) => Number(r.n))[0],
      { timeout: 10_000, interval: 10 },
    )
    .toBeGreaterThanOrEqual(n);
}

/** How many of an item the database holds for a character (bag and worn). */
export async function stored(ts: TestServer, characterId: number, itemId: number) {
  const [row] = await ts.server.db.query<{ n: string | null }>(
    `SELECT sum(quantity) AS n FROM inventory_items
     WHERE character_id = $1 AND item_id = $2 AND place <> 'storage'`,
    [characterId, itemId],
  );
  return Number(row?.n ?? 0);
}
