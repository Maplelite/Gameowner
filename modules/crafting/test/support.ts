import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  type ContentRow,
  type ContentTypeDef,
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
import inventory, {
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import items, { grades, itemDefs, SAMPLE_GRADES, type ItemsApi } from '@mmorpg/module-items';
import movement from '@mmorpg/module-movement';
import npcs, { npcDefs, placements as npcPlacements, type NpcsApi } from '@mmorpg/module-npcs';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import crafting, {
  craftingProfessions,
  craftingRecipes,
  disassemblyTables,
  gatheringNodes,
  nodePlacements,
  type CraftingApi,
} from '../src/index.js';
import { CraftClient } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  crafting: CraftingApi;
  inv: InventoryApi;
  items: ItemsApi;
  chars: CharactersApi;
  npcs: NpcsApi;
  world: WorldApi;
  combat: CombatApi;
}

export const reach: Reach = {
  crafting: undefined as never,
  inv: undefined as never,
  items: undefined as never,
  chars: undefined as never,
  npcs: undefined as never,
  world: undefined as never,
  combat: undefined as never,
};

/** The `item.obtained` events the probe heard, oldest first. */
export const obtained: { characterId: number; itemId: number; quantity: number; reason: string }[] =
  [];

/** A probe that declares what it calls. */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      crafting: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      characters: '^0.1.0',
      npcs: '^0.1.0',
      'core-world': '^0.1.0',
      combat: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.itemObtained, (e) => {
      obtained.push(e);
    });
  },
  start(c) {
    reach.combat = c.modules.api<CombatApi>('combat')!;
    reach.crafting = c.modules.api<CraftingApi>('crafting')!;
    reach.inv = c.modules.api<InventoryApi>('inventory')!;
    reach.items = c.modules.api<ItemsApi>('items')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.npcs = c.modules.api<NpcsApi>('npcs')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
  },
});

export const MODULES: ModuleDefinition[] = [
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
  npcs,
  crafting,
  probe,
];

/** Item ids of the test game. */
export const ORE = 1;
export const BAR = 2;
export const SWORD = 3;
export const HERB = 4;
export const POTION = 5;
export const GEM = 6;
export const JUNK = 7;
export const RING = 8;

/** Profession ids. */
export const SMITH = 1;
export const ALCHEMY = 2;
export const MINING = 3;

/** Recipe ids. */
export const R = {
  bar: 1,
  sword: 2,
  potion: 3,
  locked: 4,
  rich: 5,
  ring: 6,
} as const;

/** Node ids and the placements that stand on map 1 (placement 3 is far away). */
export const NODE = { copper: 1, gold: 2 } as const;
export const SPOT = { near: 1, second: 2, far: 3, gold: 4 } as const;

export const KEEPER_SPOT = { x: 200, y: 200 };
/** Where a new character starts. */
export const START = { x: 240, y: 200 };

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The test game: map 1 with a crafter NPC at (200, 200) (players start at (240, 200)), small
 * gear and etc bag tabs (four slots, to fill them), ore, bars, a sword, herbs, potions,
 * gems, a ring, three professions (Smithing, Alchemy, Mining), six recipes, two nodes
 * placed four times and two disassembly tables.
 */
export function content(): Row[] {
  const tabs = SAMPLE_TABS.map((t): Row => [
    tabDefs,
    t.key === 'equipment' || t.key === 'misc'
      ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 }
      : t,
  ]);
  const item = (row: Record<string, unknown>): Row => [itemDefs, row];
  const recipe = (row: Record<string, unknown>): Row => [craftingRecipes, row];
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [jobs, { id: 0, tier: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [weaponTypes, { key: 'sword', damage_max: 'a.stat(attack) + 10' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...tabs,
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [maps, { id: 1, width: 40, height: 30 }],
    [startingKits, { key: 'default', map_id: 1, ...START }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    item({ id: ORE, kind: 'material', max_stack: 50, value: 8 }),
    item({ id: BAR, kind: 'material', max_stack: 50, value: 30 }),
    item({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      stats: [{ stat: 'attack', base: 17, variance: 5 }],
      value: 400,
      level: 5,
    }),
    item({ id: HERB, kind: 'material', max_stack: 50 }),
    item({ id: POTION, kind: 'consumable', max_stack: 100, value: 20 }),
    item({ id: GEM, kind: 'material', max_stack: 10, value: 100 }),
    item({ id: JUNK, kind: 'misc' }),
    item({ id: RING, kind: 'equipment', equip_type: 'ring', value: 100 }),
    [
      craftingProfessions,
      { id: SMITH, name: 'crafting.test.smith', max_level: 5, xp_per_level: 2 },
    ],
    [craftingProfessions, { id: ALCHEMY, name: 'crafting.test.alchemy', max_level: 5 }],
    [
      craftingProfessions,
      {
        id: MINING,
        name: 'crafting.test.mining',
        kind: 'gathering',
        max_level: 5,
        xp_per_level: 2,
      },
    ],
    // Two ore make a bar at once, for 10 gold.
    recipe({
      id: R.bar,
      profession: SMITH,
      product: BAR,
      ingredients: [{ item: ORE, quantity: 2 }],
      gold: 10,
      sort: 1,
    }),
    // Three bars make a sword: Smithing level 2, and it takes a moment.
    recipe({
      id: R.sword,
      profession: SMITH,
      level: 2,
      product: SWORD,
      ingredients: [{ item: BAR, quantity: 3 }],
      craft_ms: 250,
      xp: 2,
      sort: 2,
    }),
    // A potion from four herbs works half the time and loses half of the herbs when it fails.
    recipe({
      id: R.potion,
      profession: ALCHEMY,
      product: POTION,
      quantity: 2,
      ingredients: [{ item: HERB, quantity: 4 }],
      success_percent: 50,
      loss_percent: 50,
      sort: 3,
    }),
    recipe({
      id: R.locked,
      profession: SMITH,
      product: BAR,
      ingredients: [{ item: ORE, quantity: 1 }],
      conditions: { condition: 'characters.level', params: { min: 10 } },
      locked_text: 'crafting.test.locked',
      sort: 4,
    }),
    recipe({
      id: R.rich,
      profession: SMITH,
      product: BAR,
      ingredients: [{ item: ORE, quantity: 1 }],
      gold: 5000,
      sort: 5,
    }),
    // A ring from two bars, at once, with a profession-less cost: for the bag-room tests.
    recipe({
      id: R.ring,
      profession: SMITH,
      product: RING,
      ingredients: [{ item: BAR, quantity: 2 }],
      sort: 6,
    }),
    [
      gatheringNodes,
      {
        id: NODE.copper,
        name: 'crafting.test.copper',
        profession: MINING,
        item: ORE,
        min_amount: 3,
        max_amount: 3,
        gather_ms: 150,
        respawn_seconds: 3,
        xp: 1,
      },
    ],
    [
      gatheringNodes,
      {
        id: NODE.gold,
        name: 'crafting.test.gold',
        profession: MINING,
        level: 2,
        item: GEM,
        gather_ms: 0,
        respawn_seconds: 60,
        xp: 1,
      },
    ],
    [nodePlacements, { id: SPOT.near, node: NODE.copper, map: 1, ...START, radius: 40 }],
    [nodePlacements, { id: SPOT.second, node: NODE.copper, map: 1, x: 250, y: 210, radius: 40 }],
    [nodePlacements, { id: SPOT.far, node: NODE.copper, map: 1, x: 900, y: 700, radius: 40 }],
    [nodePlacements, { id: SPOT.gold, node: NODE.gold, map: 1, x: 245, y: 200, radius: 40 }],
    // Any gear: a bar, and half the time a gem; a sword gives five ore.
    [
      disassemblyTables,
      {
        id: 1,
        gold: 5,
        results: [
          { item: BAR, min: 1, max: 2 },
          { item: GEM, chance: 50 },
        ],
      },
    ],
    [disassemblyTables, { id: 2, item: SWORD, gold: 0, results: [{ item: ORE, min: 5, max: 5 }] }],
    [
      npcDefs,
      {
        id: 1,
        name: 'crafting.test.smith_npc',
        greeting: 'crafting.test.greeting',
        roles: [{ role: 'crafting', params: { profession: String(SMITH) } }],
        sprite: 'body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light',
      },
    ],
    [npcPlacements, { id: 1, npc: 1, map: 1, ...KEEPER_SPOT, facing: 'right' }],
  ];
  for (const row of chunkRows(1, new MapGrid({ width: 40, height: 30, tileSize: 32 }))) {
    rows.push([mapChunks, row]);
  }
  return rows;
}

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Starts a server with the test game published. */
export async function start(rows = content()): Promise<TestServer> {
  await resetDatabase();
  const ts = testServer(MODULES);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  const errors = result.issues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    await ts.server.stop();
    throw new Error(`the test game does not publish: ${JSON.stringify(errors)}`);
  }
  return ts;
}

export interface Player {
  client: GameClient;
  craft: CraftClient;
  characterId: number;
  entity: number;
}

/** A player in the world through a real client (a window needs its connection's view). */
export async function join(ts: TestServer, email: string, clients: GameClient[]): Promise<Player> {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const made = (await res.json()) as { character?: { id: number } };
  if (!made.character) throw new Error(`no character: ${JSON.stringify(made)}`);
  const character = made.character;
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.register(enterWorld);
  const craft = new CraftClient(client);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  return { client, craft, characterId: character.id, entity: entity! };
}

/** Runs ticks until the condition holds. */
export async function ticksUntil(ts: TestServer, cond: () => boolean, what: string) {
  await until(
    () => {
      ts.server.runTick();
      return cond();
    },
    5000,
    what,
  );
}

/** The refusal code a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'no refusal';
  } catch (err) {
    const e = err as { code?: string; key?: string };
    return e.key ?? e.code ?? String(err);
  }
}

/** A second map (id 2) to warp to. */
export function secondMap(): Row[] {
  const rows: Row[] = [[maps, { id: 2, width: 40, height: 30 }]];
  for (const row of chunkRows(2, new MapGrid({ width: 40, height: 30, tileSize: 32 }))) {
    rows.push([mapChunks, row]);
  }
  return rows;
}
