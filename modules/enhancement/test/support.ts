import { defineModule, type ContentTypeDef, type ModuleDefinition } from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { itemDefs, type ItemsApi } from '@mmorpg/module-items';
import type { InventoryApi, Instance } from '@mmorpg/module-inventory';
import enhancement, {
  scrolls,
  slotTables,
  supports,
  type Asked,
  type EnhancementApi,
} from '../src/index.js';
import {
  MODULES as INVENTORY_MODULES,
  newCharacter,
  worldContent,
} from '../../inventory/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

export { newCharacter, signUp };

/** Item ids of the test game. */
export const SWORD = 1;
export const STARTER = 31;
export const HAT = 32;
export const RING = 33;
export const S100 = 40;
export const S60 = 41;
export const RISK = 42;
export const KEEP = 43;
export const PROTECT = 50;
export const LUCK = 51;
export const SAFEGUARD = 52;
export const RESTORE = 53;
export const RESET = 54;
export const LUCK_S60 = 55;
export const POTION = 4;

export interface Reach {
  enh: EnhancementApi;
  inv: InventoryApi;
  items: ItemsApi;
  chars: CharactersApi;
}

export const reach: Reach = {
  enh: undefined as never,
  inv: undefined as never,
  items: undefined as never,
  chars: undefined as never,
};

/** A probe that declares what it calls. */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      enhancement: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      characters: '^0.1.0',
    },
  },
  start(c) {
    reach.enh = c.modules.api<EnhancementApi>('enhancement')!;
    reach.inv = c.modules.api<InventoryApi>('inventory')!;
    reach.items = c.modules.api<ItemsApi>('items')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
  },
});

export const MODULES: ModuleDefinition[] = [...INVENTORY_MODULES, enhancement, probe];

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The inventory test game with a scrollable attack stat and a test sword of tier 1 (three
 * scroll slots), a starter sword of tier 0 (none), a hat and a ring with slots that no
 * scroll fits, scrolls at 100%, 60% (losing 10 points a level), a risk scroll (10%, half the
 * failures destroy), one that keeps its slot, and every kind of helper.
 */
export function content(): Row[] {
  const rows = worldContent().filter(
    ([def, row]) =>
      !(def === itemDefs && row.id === SWORD) && !(def === statDefs && row.key === 'attack'),
  );
  const item = (row: Record<string, unknown>): Row => [itemDefs, row];
  rows.push(
    [statDefs, { key: 'attack', kind: 'base', scrollable: true }],
    item({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      tier: 1,
      stats: [{ stat: 'attack', base: 17, variance: 0 }],
    }),
    item({
      id: STARTER,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      tier: 0,
      stats: [{ stat: 'attack', base: 5 }],
    }),
    item({ id: HAT, kind: 'equipment', equip_type: 'hat', tier: 1 }),
    item({ id: RING, kind: 'equipment', equip_type: 'ring', tier: 1 }),
  );
  for (const id of [S100, S60, RISK, KEEP, PROTECT, LUCK, SAFEGUARD, RESTORE, RESET, LUCK_S60]) {
    rows.push(item({ id, kind: 'consumable', max_stack: 100 }));
  }
  rows.push(
    [slotTables, { key: 'gear', equip_types: ['weapon', 'hat'], by_tier: [{ tier: 1, slots: 3 }] }],
    [
      scrolls,
      {
        key: 's100',
        family: 'attack',
        item: S100,
        stat: 'attack',
        fits: ['weapon'],
        success: 100,
        gains: [{ tier: 1, gain: 3 }],
      },
    ],
    [
      scrolls,
      {
        key: 's60',
        family: 'attack',
        item: S60,
        stat: 'attack',
        fits: ['weapon'],
        success: 60,
        success_step: 10,
        gains: [{ tier: 1, gain: 5 }],
        max_level: 3,
      },
    ],
    [
      scrolls,
      {
        key: 'risk',
        family: 'attack',
        item: RISK,
        stat: 'attack',
        fits: ['weapon'],
        success: 10,
        destroy: 50,
        gains: [{ tier: 1, gain: 8 }],
      },
    ],
    [
      scrolls,
      {
        key: 'keep',
        family: 'attack',
        item: KEEP,
        stat: 'attack',
        fits: ['weapon'],
        success: 50,
        on_fail: 'keep',
        gains: [{ tier: 1, gain: 1 }],
      },
    ],
    [supports, { key: 'protect', item: PROTECT, kind: 'protect' }],
    [supports, { key: 'luck', item: LUCK, kind: 'luck', amount: 10 }],
    [supports, { key: 'safeguard', item: SAFEGUARD, kind: 'safeguard' }],
    [supports, { key: 'restore', item: RESTORE, kind: 'restore', amount: 50 }],
    [supports, { key: 'reset', item: RESET, kind: 'reset' }],
    [supports, { key: 'luck_s60', item: LUCK_S60, kind: 'luck', amount: 30, scrolls: ['s60'] }],
  );
  return rows;
}

/** Starts a server with the test game published (warnings allowed, errors not). */
export async function start(rows = content(), extra: ModuleDefinition[] = []): Promise<TestServer> {
  await resetDatabase();
  const ts = testServer([...MODULES, ...extra]);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, def.schema.parse(row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  const errors = result.issues.filter((i) => i.severity === 'error');
  if (errors.length > 0)
    throw new Error(`the test game does not publish: ${JSON.stringify(errors)}`);
  return ts;
}

/** A sequence of rolls (0 up to 1): each `fail` is 0.999, each `win` is 0. */
export const WIN = 0;
export const FAIL = 0.999;
export function rolls(...values: number[]): () => number {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('more rolls than the test planned');
    return values[i++]!;
  };
}

/** Where an instance is, as a request names it. */
export const spotOf = (i: Pick<Instance, 'place' | 'tab' | 'slot'>) => ({
  where: i.place === 'worn' ? 1 : 0,
  tab: i.tab,
  slot: i.slot,
});

export function asked(main: Instance, target: Instance, helpers: Instance[] = []): Asked {
  return { main: spotOf(main), target: spotOf(target), supports: helpers.map(spotOf) };
}

/** Puts `n` of an item in a bag and returns the stack. */
export async function give(characterId: number, item: number, n = 1): Promise<Instance> {
  const done = await reach.inv.add(characterId, [{ item, quantity: n }], { reason: 'test' });
  return done.value![0]!;
}

/** The instance now in the bag or worn (read again, so its slots and level are current). */
export async function fresh(characterId: number, instanceId: number) {
  return (await reach.inv.contents(characterId)).find((i) => i.id === instanceId);
}

/** How many of an item a character holds (bag and worn). */
export async function held(characterId: number, item: number): Promise<number> {
  return (await reach.inv.contents(characterId))
    .filter((i) => i.itemId === item)
    .reduce((n, i) => n + i.quantity, 0);
}

/** The refusal code a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    const e = err as { code?: string };
    return e.code ?? String(err);
  }
  return 'no refusal';
}
