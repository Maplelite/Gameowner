import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  type MessageDef,
  type ContentRow,
  type ContentTypeDef,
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
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import { portalRefused as portalRefusedMessage } from '@mmorpg/module-core-world/client';
import world, {
  chunkRows,
  mapChunks,
  maps,
  portals,
  regions,
  type WorldApi,
} from '@mmorpg/module-core-world';
import inventory, {
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import items, { grades, itemDefs, SAMPLE_GRADES } from '@mmorpg/module-items';
import mail from '@mmorpg/module-mail';
import mobs, { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import movement from '@mmorpg/module-movement';
import parties, { type PartiesApi } from '@mmorpg/module-parties';
import sessions, { enteredWorld, enterWorld, mapEntered } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import { invitedMessage } from '@mmorpg/module-parties/client';
import dungeons, { dungeonDefs, type DungeonsApi } from '../src/index.js';
import { chestMessage, fogMessage, statusMessage } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

type Payload<M> = M extends MessageDef<infer T> ? T : never;

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  dungeons: DungeonsApi;
  world: WorldApi;
  chars: CharactersApi;
  inv: InventoryApi;
  mobs: MobsApi;
  combat: CombatApi;
  parties: PartiesApi;
  /** The clock dungeons runs on, moved by hand. */
  now: number;
}

export const reach: Reach = {
  ctx: undefined as never,
  dungeons: undefined as never,
  world: undefined as never,
  chars: undefined as never,
  inv: undefined as never,
  mobs: undefined as never,
  combat: undefined as never,
  parties: undefined as never,
  now: 0,
};

/** A probe that declares what it calls. */
const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      dungeons: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      inventory: '^0.1.0',
      mobs: '^0.1.0',
      combat: '^0.1.0',
      parties: '^0.1.0',
    },
  },
  start(c) {
    reach.ctx = c;
    reach.dungeons = c.modules.api<DungeonsApi>('dungeons')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.inv = c.modules.api<InventoryApi>('inventory')!;
    reach.mobs = c.modules.api<MobsApi>('mobs')!;
    reach.combat = c.modules.api<CombatApi>('combat')!;
    reach.parties = c.modules.api<PartiesApi>('parties')!;
    reach.dungeons.useClock(() => reach.now);
  },
});

export const MODULES: ModuleDefinition[] = [
  accounts,
  characters,
  world,
  movement,
  sessions,
  combat,
  statusEffects,
  skills,
  items,
  inventory,
  mail,
  mobs,
  parties,
  dungeons,
  probe,
];

/** Maps: 1 the town, 5 the dungeon (an instance map), 6 a second dungeon. */
export const TOWN = 1;
export const CAVE = 5;
export const CELLAR = 6;
/** Portals: 1 the cave door in town, 2 the way out of the cave, 3 the cellar door. */
export const DOOR = 1;
export const WAY_OUT = 2;
export const CELLAR_DOOR = 3;
/** Dungeons. */
export const D_CAVE = 1;
export const D_CELLAR = 2;
/** Monsters: a grunt and the cave's boss. */
export const GRUNT = 1;
export const BOSS = 2;
/** Items: a sword (equipment tab), a potion. */
export const SWORD = 2;
export const POTION = 1;
/** Regions on the cave map: 2 is the east room. */
export const EAST_ROOM = 2;
/** The town's start point, next to both doors, and the cave's entry hall. */
export const START = { x: 110, y: 100 };
export const HALL = { x: 96, y: 96 };

type Row = [ContentTypeDef, Record<string, unknown>];

export const cave = (over: Record<string, unknown> = {}): Row => [
  dungeonDefs,
  {
    id: D_CAVE,
    name: 'dungeons.test.cave',
    map: CAVE,
    boss: BOSS,
    time_limit_s: 60,
    grace_s: 5,
    linger_s: 5,
    min_party: 1,
    max_party: 3,
    exit_map: TOWN,
    exit_x: 300,
    exit_y: 300,
    rewards: { gold: 50, items: [{ item: POTION, quantity: 2 }] },
    ...over,
  },
];

/**
 * The test game: a town with the doors to two dungeons, a cave (an instance map with a
 * second room as region 2, a way out and a spawn point that is its entry hall) and a
 * cellar, a grunt and a boss, items and a bag.
 */
export function content(extra: Row[] = [cave()]): Row[] {
  const tabs = SAMPLE_TABS.map((t): Row => [
    tabDefs,
    t.key === 'equipment' ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 } : t,
  ]);
  const portal = (id: number, map: number, x: number, target: number, tx: number, ty: number) =>
    [
      portals,
      { id, map, x, y: 100, radius: 40, target_map: target, target_x: tx, target_y: ty },
    ] as Row;
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100_000 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    [statDefs, { key: 'knockback_resist', kind: 'base', default_value: 0 }],
    [statDefs, { key: 'defense', kind: 'base', default_value: 0 }],
    [statDefs, { key: 'status_resist', kind: 'base', default_value: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [weaponTypes, { key: 'sword', damage_max: 'a.stat(attack) + 10' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...tabs,
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [maps, { id: TOWN, width: 40, height: 30 }],
    [
      maps,
      {
        id: CAVE,
        width: 40,
        height: 30,
        kind: 'instance',
        return_map: TOWN,
        spawn_x: HALL.x,
        spawn_y: HALL.y,
      },
    ],
    [
      maps,
      {
        id: CELLAR,
        width: 20,
        height: 20,
        kind: 'instance',
        return_map: TOWN,
        spawn_x: 64,
        spawn_y: 64,
      },
    ],
    [regions, { id: EAST_ROOM, map: CAVE, kind: 'room' }],
    [startingKits, { key: 'default', map_id: TOWN, x: START.x, y: START.y }],
    [itemDefs, { id: POTION, kind: 'consumable', max_stack: 100, value: 20 }],
    [
      itemDefs,
      {
        id: SWORD,
        kind: 'equipment',
        equip_type: 'weapon',
        weapon_type: 'sword',
        stats: [{ stat: 'attack', base: 17 }],
        value: 400,
      },
    ],
    [mobDefs, { id: GRUNT, hp: 20, wander_radius: 0, touch_damage: 0, leash: 0 }],
    [mobDefs, { id: BOSS, hp: 500, boss: true, wander_radius: 0, touch_damage: 0, leash: 0 }],
    // The doors in town, the way out of each dungeon.
    portal(DOOR, TOWN, 110, CAVE, HALL.x, HALL.y),
    portal(CELLAR_DOOR, TOWN, 150, CELLAR, 64, 64),
    [
      portals,
      {
        id: WAY_OUT,
        map: CAVE,
        x: 96,
        y: 128,
        radius: 40,
        target_map: TOWN,
        target_x: 160,
        target_y: 160,
      },
    ],
    ...extra,
  ];
  for (const [id, w, h] of [
    [TOWN, 40, 30],
    [CAVE, 40, 30],
    [CELLAR, 20, 20],
  ] as const) {
    const grid = new MapGrid({ width: w, height: h, tileSize: 32 });
    if (id === CAVE) {
      for (let y = 5; y < 10; y++) for (let x = 20; x < 30; x++) grid.setRegion(x, y, EAST_ROOM);
    }
    for (const row of chunkRows(id, grid)) rows.push([mapChunks, row]);
  }
  return rows;
}

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Starts a server with the test game published. */
export async function start(
  rows: Row[] = content(),
  modules: ModuleDefinition[] = MODULES,
): Promise<TestServer> {
  await resetDatabase();
  // Many players sign up from one address.
  const open = { perSecond: 100, burst: 500 };
  const ts = testServer(modules, {
    // About 45 sockets open from one address and stay open until the end of the file.
    connectRateLimit: { perSecond: 100, burst: 500 },
    maxConnectionsPerAddress: 0,
    routeRateLimits: {
      'POST /api/accounts/register': open,
      'POST /api/accounts/login': open,
      'POST /api/accounts/verify': open,
      'POST /api/characters': open,
      'POST /api/accounts/ticket': open,
    },
  });
  await ts.server.start();
  reach.now = Date.now();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  const errors = result.issues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    throw new Error(`the test game does not publish: ${JSON.stringify(errors)}`);
  }
  reach.dungeons.useClock(() => reach.now);
  return ts;
}

export type Status = Payload<typeof statusMessage>;

export interface Player {
  client: GameClient;
  characterId: number;
  id: number;
  entity: number;
  name: string;
  email: string;
  cookie: string;
  statuses: Status[];
  chests: Payload<typeof chestMessage>[];
  fogs: Payload<typeof fogMessage>[];
  refusals: { reason: string; messageKey: string }[];
  /** Party invite ids the client heard. */
  invites: number[];
  /** Maps the client was told it arrived on, newest last. */
  maps: number[];
}

/** A new character with a confirmed account, not in the world. */
export async function character(
  ts: TestServer,
  email: string,
): Promise<{ id: number; cookie: string; name: string }> {
  const cookie = await signUp(ts, email);
  const name = email.split('@')[0]!;
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const made = (await res.json()) as { character?: { id: number } };
  if (!made.character) throw new Error(`no character: ${JSON.stringify(made)}`);
  return { id: made.character.id, cookie, name };
}

/** Puts a character in the world through a real client. */
export async function enter(
  ts: TestServer,
  made: { id: number; cookie: string; name: string; email: string },
  clients: GameClient[],
): Promise<Player> {
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const p: Player = {
    client,
    characterId: made.id,
    id: made.id,
    entity: 0,
    name: made.name,
    email: made.email,
    cookie: made.cookie,
    statuses: [],
    chests: [],
    fogs: [],
    refusals: [],
    invites: [],
    maps: [],
  };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(mapEntered, (m) => void p.maps.push(m.mapId));
  client.on(statusMessage, (m) => void p.statuses.push(m));
  client.on(chestMessage, (m) => void p.chests.push(m));
  client.on(fogMessage, (m) => void p.fogs.push(m));
  client.on(invitedMessage, (m) => void p.invites.push(m.id));
  client.on(portalRefusedMessage, (m) => void p.refusals.push(m));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  p.entity = entity!;
  return p;
}

/** A new player in the world. */
export async function join(ts: TestServer, email: string, clients: GameClient[]): Promise<Player> {
  const made = await character(ts, email);
  return enter(ts, { ...made, email }, clients);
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

/** Moves the dungeons clock and sweeps. */
export function advance(ts: TestServer, ms: number) {
  reach.now += ms;
  ts.server.runTick();
}

/** The first player invites the others to a party and they all accept. */
export async function partyUp(ts: TestServer, leader: Player, ...others: Player[]) {
  for (const o of others) {
    const heard = o.invites.length;
    await reach.parties.invite(leader.id, o.name);
    await ticksUntil(ts, () => o.invites.length > heard, 'the invite');
    await reach.parties.accept(o.id, o.invites.at(-1)!);
  }
}
