import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  z,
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
import combat, { weaponTypes } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import inventory, {
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import items, {
  grades,
  itemDefs,
  SAMPLE_GRADES,
  useDefs,
  type ItemsApi,
} from '@mmorpg/module-items';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import npcs, { npcDefs, placements, type NpcsApi } from '@mmorpg/module-npcs';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import shops, { shopDefs, shopEntries, type ShopsApi } from '../src/index.js';
import { ShopClient } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  shops: ShopsApi;
  inv: InventoryApi;
  items: ItemsApi;
  chars: CharactersApi;
  npcs: NpcsApi;
  movement: MovementApi;
  world: WorldApi;
  /** Characters the `probe.flag` condition holds for (a stand-in for a faction rank). */
  flagged: Set<number>;
}

export const reach: Reach = {
  shops: undefined as never,
  inv: undefined as never,
  items: undefined as never,
  chars: undefined as never,
  npcs: undefined as never,
  movement: undefined as never,
  world: undefined as never,
  flagged: new Set(),
};

/** A probe that declares what it calls, and adds a registered condition of its own. */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      shops: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      characters: '^0.1.0',
      npcs: '^0.1.0',
      movement: '^0.1.0',
      'core-world': '^0.1.0',
    },
  },
  register(c) {
    c.conditions.register({
      name: 'probe.flag',
      description: 'A stand-in for a faction rank',
      params: z.object({}),
      check: (_entity, _p, context) => {
        return reach.flagged.has(context.data?.characterId as number);
      },
    });
  },
  start(c) {
    reach.shops = c.modules.api<ShopsApi>('shops')!;
    reach.inv = c.modules.api<InventoryApi>('inventory')!;
    reach.items = c.modules.api<ItemsApi>('items')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.npcs = c.modules.api<NpcsApi>('npcs')!;
    reach.movement = c.modules.api<MovementApi>('movement')!;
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
  shops,
  probe,
];

/** Item ids of the test game. */
export const POTION = 1;
export const SWORD = 2;
export const ORE = 3;
export const LETTER = 4;
export const BOUND = 5;
export const JUNK = 6;
export const GEM = 7;
export const ARROW = 8;

/** Shop ids. */
export const GENERAL = 1;
export const SIDE = 2;
export const NO_BUYS = 3;
export const NO_BACK = 4;

/** Entry ids of the general shop (and the side shop's). */
export const E = {
  potion: 1,
  sword: 2,
  potionForOre: 3,
  potionDaily: 4,
  swordShared: 5,
  arrows: 6,
  potionLevel: 7,
  swordJob: 8,
  potionFlag: 9,
  potionSharedDaily: 10,
  swordTimer: 11,
  side: 12,
  noBuys: 13,
  noBack: 14,
  hidden: 15,
} as const;

export const KEEPER_SPOT = { x: 200, y: 200 };

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The test game: map 1 with a shopkeeper NPC at (200, 200) (players start at (240, 200)),
 * the sample bag tabs (the equipment tab small, to fill it), potions, a sword that rolls its
 * attack, ore used as tokens, a quest letter, a bound item, a worthless item, a gem the shop
 * takes though it is bound, arrows sold in packs, and four shops.
 */
export function content(): Row[] {
  const tabs = SAMPLE_TABS.map((t): Row => [
    tabDefs,
    t.key === 'equipment' ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 } : t,
  ]);
  const item = (row: Record<string, unknown>): Row => [itemDefs, row];
  const entry = (row: Record<string, unknown>): Row => [shopEntries, { shop: GENERAL, ...row }];
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [jobs, { id: 0, tier: 0 }],
    [jobs, { id: 1, tier: 1, parent: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [weaponTypes, { key: 'sword', damage_max: 'a.stat(attack) + 10' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...tabs,
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [maps, { id: 1, width: 40, height: 30 }],
    [startingKits, { key: 'default', map_id: 1, x: 240, y: 200 }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    [useDefs, { key: 'red_potion', effects: [{ type: 'combat.heal', params: { percent: 50 } }] }],
    item({ id: POTION, kind: 'consumable', max_stack: 100, use: 'red_potion', value: 20 }),
    item({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      stats: [{ stat: 'attack', base: 17, variance: 5 }],
      value: 400,
    }),
    item({ id: ORE, kind: 'material', max_stack: 50, value: 8 }),
    item({
      id: LETTER,
      kind: 'quest',
      bound_on_pickup: true,
      tradable: false,
      auctionable: false,
      value: 100,
    }),
    item({ id: BOUND, kind: 'misc', tradable: false, auctionable: false, value: 100 }),
    item({ id: JUNK, kind: 'misc' }),
    item({
      id: GEM,
      kind: 'material',
      max_stack: 10,
      tradable: false,
      auctionable: false,
      value: 100,
      sellable: 'yes',
    }),
    item({ id: ARROW, kind: 'consumable', max_stack: 2000, value: 2 }),
    [shopDefs, { id: GENERAL, name: 'shops.name.general', buyback_size: 3 }],
    [
      shopDefs,
      {
        id: SIDE,
        name: 'shops.name.side',
        conditions: { condition: 'probe.flag' },
        locked_text: 'shops.locked.side',
      },
    ],
    [shopDefs, { id: NO_BUYS, name: 'shops.name.nobuys', buys: false }],
    [shopDefs, { id: NO_BACK, name: 'shops.name.noback', buyback_size: 0, sell_percent: 50 }],
    entry({ id: E.potion, item: POTION, price: 50, sort: 1 }),
    entry({ id: E.sword, item: SWORD, price: 500, sort: 2 }),
    entry({
      id: E.potionForOre,
      item: POTION,
      price: 3,
      currency: 'item',
      currency_item: ORE,
      sort: 3,
    }),
    entry({
      id: E.potionDaily,
      item: POTION,
      price: 10,
      stock_kind: 'player',
      stock_limit: 3,
      sort: 4,
    }),
    entry({
      id: E.swordShared,
      item: SWORD,
      price: 100,
      stock_kind: 'shared',
      stock_limit: 2,
      restock: 'timer',
      restock_minutes: 1,
      sort: 5,
    }),
    entry({ id: E.arrows, item: ARROW, bundle: 50, price: 100, sort: 6 }),
    entry({
      id: E.potionLevel,
      item: POTION,
      price: 5,
      conditions: { condition: 'characters.level', params: { min: 10 } },
      locked_text: 'shops.locked.level',
      sort: 7,
    }),
    entry({
      id: E.swordJob,
      item: SWORD,
      price: 5,
      conditions: { condition: 'classes.job', params: { jobs: [1] } },
      locked_text: 'shops.locked.job',
      sort: 8,
    }),
    entry({
      id: E.potionFlag,
      item: POTION,
      price: 1,
      conditions: { condition: 'probe.flag' },
      locked_text: 'shops.locked.flag',
      sort: 9,
    }),
    entry({
      id: E.potionSharedDaily,
      item: POTION,
      price: 2,
      stock_kind: 'shared',
      stock_limit: 1,
      restock: 'daily',
      sort: 10,
    }),
    entry({
      id: E.swordTimer,
      item: SWORD,
      price: 1,
      stock_kind: 'shared',
      stock_limit: 5,
      restock: 'timer',
      restock_minutes: 10,
      sort: 11,
    }),
    [shopEntries, { id: E.side, shop: SIDE, item: POTION, price: 10 }],
    [shopEntries, { id: E.noBuys, shop: NO_BUYS, item: POTION, price: 10 }],
    [shopEntries, { id: E.noBack, shop: NO_BACK, item: POTION, price: 10 }],
    [
      npcDefs,
      {
        id: 1,
        name: 'shops.npc.keeper',
        greeting: 'shops.npc.greeting',
        roles: [{ role: 'shop', params: { shop: String(GENERAL) } }],
        sprite: 'body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light',
      },
    ],
    [placements, { id: 1, npc: 1, map: 1, ...KEEPER_SPOT, facing: 'right' }],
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
  reach.flagged.clear();
  const ts = testServer(MODULES);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  const errors = result.issues.filter((i) => i.severity === 'error');
  if (errors.length > 0)
    throw new Error(`the test game does not publish: ${JSON.stringify(errors)}`);
  return ts;
}

export interface Player {
  client: GameClient;
  shop: ShopClient;
  characterId: number;
  entity: number;
}

/** A player in the world through a real client (a shop needs its connection's view). */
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
  const shop = new ShopClient(client);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  return { client, shop, characterId: character.id, entity: entity! };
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
