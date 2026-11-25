import { GameClient } from '@mmorpg/client-core';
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
import chat from '@mmorpg/module-chat';
import classes, { jobs } from '@mmorpg/module-classes';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, {
  chunkRows,
  mapChunks,
  maps,
  portals,
  type WorldApi,
} from '@mmorpg/module-core-world';
import inventory, { SAMPLE_SLOTS, SAMPLE_TABS, slotDefs, tabDefs } from '@mmorpg/module-inventory';
import items, { grades, SAMPLE_GRADES } from '@mmorpg/module-items';
import mail, { type MailApi } from '@mmorpg/module-mail';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import parties, { type PartiesApi } from '@mmorpg/module-parties';
import quests, { type QuestsApi } from '@mmorpg/module-quests';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import shops, { shopDefs, type ShopsApi } from '@mmorpg/module-shops';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import factions, { factionDefs, factionMarks, type FactionsApi } from '../src/index.js';
import { sidesMessage, tagMessage } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  factions: FactionsApi;
  chars: CharactersApi;
  world: WorldApi;
  combat: CombatApi;
  movement: MovementApi;
  parties: PartiesApi;
  mail: MailApi;
  shops: ShopsApi;
  quests: QuestsApi;
}

/** A probe that declares what it calls (a test module must, like any module). */
export function probe(onStart: (r: Reach) => void): ModuleDefinition {
  return defineModule({
    manifest: {
      id: 'probe',
      version: '1.0.0',
      layer: 'social',
      requires: {
        factions: '^0.1.0',
        characters: '^0.1.0',
        'core-world': '^0.1.0',
        combat: '^0.1.0',
        movement: '^0.1.0',
        parties: '^0.1.0',
        mail: '^0.1.0',
        shops: '^0.1.0',
        quests: '^0.1.0',
      },
    },
    start(c) {
      onStart({
        ctx: c,
        factions: c.modules.api<FactionsApi>('factions')!,
        chars: c.modules.api<CharactersApi>('characters')!,
        world: c.modules.api<WorldApi>('core-world')!,
        combat: c.modules.api<CombatApi>('combat')!,
        movement: c.modules.api<MovementApi>('movement')!,
        parties: c.modules.api<PartiesApi>('parties')!,
        mail: c.modules.api<MailApi>('mail')!,
        shops: c.modules.api<ShopsApi>('shops')!,
        quests: c.modules.api<QuestsApi>('quests')!,
      });
    },
  });
}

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
  items,
  inventory,
  shops,
  mail,
  quests,
  chat,
  parties,
  factions,
];

/** The test world's ids. */
export const AURENHOLD = 1;
export const SOLMARA = 2;
export const MAP = {
  island: 1,
  aurenCapital: 2,
  aurenField: 3,
  solCapital: 4,
  solField: 5,
  ashfen: 6,
  dungeon: 7,
} as const;
/** Portals (all stand at 200,200 of their map, radius 64). */
export const PORTAL = {
  islandToAurenField: 10,
  islandToAshfen: 11,
  ashfenToAurenField: 12,
  ashfenToSolField: 13,
  /** To the unmarked dungeon, but the portal itself is Solmara's. */
  islandToDungeonSolmara: 14,
  aurenFieldToAshfen: 15,
} as const;

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The test game: seven maps (an unmarked island, each side's capital and field, shared
 * land and an unmarked dungeon), portals between them, two sides with capitals, the marks,
 * a shop for Aurenhold only and the kit every other module's test has.
 */
export function content(): Row[] {
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 1000 }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    [jobs, { id: 0, tier: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...SAMPLE_TABS.map((t): Row => [tabDefs, t]),
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [startingKits, { key: 'default', map_id: 1, x: 100, y: 100 }],
    // Maps. The Aurenhold field returns to the island by its own return map; the rule must
    // send an Aurenhold player to the capital instead.
    [maps, { id: MAP.island, width: 30, height: 30, spawn_x: 100, spawn_y: 100 }],
    [maps, { id: MAP.aurenCapital, width: 30, height: 30, spawn_x: 300, spawn_y: 300 }],
    [
      maps,
      {
        id: MAP.aurenField,
        width: 30,
        height: 30,
        spawn_x: 120,
        spawn_y: 120,
        return_map: MAP.island,
      },
    ],
    [maps, { id: MAP.solCapital, width: 30, height: 30, spawn_x: 310, spawn_y: 310 }],
    [
      maps,
      {
        id: MAP.solField,
        width: 30,
        height: 30,
        spawn_x: 130,
        spawn_y: 130,
        return_map: MAP.island,
      },
    ],
    [
      maps,
      {
        id: MAP.ashfen,
        width: 30,
        height: 30,
        spawn_x: 140,
        spawn_y: 140,
        return_map: MAP.island,
      },
    ],
    [
      maps,
      {
        id: MAP.dungeon,
        width: 30,
        height: 30,
        spawn_x: 150,
        spawn_y: 150,
        return_map: MAP.island,
      },
    ],
  ];
  const portal = (id: number, from: number, to: number): Row => [
    portals,
    {
      id,
      map: from,
      x: 200,
      y: 200,
      radius: 64,
      target_map: to,
      target_x: 400,
      target_y: 400,
    },
  ];
  rows.push(
    portal(PORTAL.islandToAurenField, MAP.island, MAP.aurenField),
    portal(PORTAL.islandToAshfen, MAP.island, MAP.ashfen),
    portal(PORTAL.ashfenToAurenField, MAP.ashfen, MAP.aurenField),
    portal(PORTAL.ashfenToSolField, MAP.ashfen, MAP.solField),
    portal(PORTAL.islandToDungeonSolmara, MAP.island, MAP.dungeon),
    portal(PORTAL.aurenFieldToAshfen, MAP.aurenField, MAP.ashfen),
  );
  rows.push(
    [
      factionDefs,
      { id: AURENHOLD, name: 'test.aurenhold', color: '#2fa39a', capital_map: MAP.aurenCapital },
    ],
    [
      factionDefs,
      { id: SOLMARA, name: 'test.solmara', color: '#e0aa2e', capital_map: MAP.solCapital },
    ],
    [factionMarks, { id: 1, kind: 'map', target: MAP.aurenCapital, side: AURENHOLD }],
    [factionMarks, { id: 2, kind: 'map', target: MAP.aurenField, side: AURENHOLD }],
    [factionMarks, { id: 3, kind: 'map', target: MAP.solCapital, side: SOLMARA }],
    [factionMarks, { id: 4, kind: 'map', target: MAP.solField, side: SOLMARA }],
    [factionMarks, { id: 5, kind: 'map', target: MAP.ashfen, side: 0 }],
    [factionMarks, { id: 6, kind: 'portal', target: PORTAL.islandToDungeonSolmara, side: SOLMARA }],
    // A shop for Aurenhold only, and a quest for Solmara only.
    [
      shopDefs,
      {
        id: 1,
        name: 'test.shop',
        conditions: { condition: 'factions.side', params: { faction: AURENHOLD } },
      },
    ],
    [shopDefs, { id: 2, name: 'test.shop.open' }],
  );
  for (const id of Object.values(MAP)) {
    for (const row of chunkRows(id, new MapGrid({ width: 30, height: 30, tileSize: 32 }))) {
      rows.push([mapChunks, row]);
    }
  }
  return rows;
}

/** Starts a server with the test game published. */
export async function start(modules: ModuleDefinition[], rows = content()): Promise<TestServer> {
  await resetDatabase();
  const ts = testServer(modules);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  // EXP never levels a test character up on its own.
  await ts.server.settings.set('characters', { expFormula: '1000000' });
  return ts;
}

export interface Player {
  id: number;
  entity: EntityId;
  cookie: string;
  name: string;
}

/**
 * A character standing on a map with no client: made through the API, its stats loaded, its
 * level set, its body put on the map.
 */
export async function player(
  ts: TestServer,
  r: Reach,
  email: string,
  options: {
    map?: number;
    level?: number;
    at?: { x: number; y: number };
    /** False: the character is not in the world (it enters through a client). */
    spawn?: boolean;
  } = {},
): Promise<Player> {
  const cookie = await signUp(ts, email);
  const name = email.split('@')[0]!.replace(/^./, (ch) => ch.toUpperCase());
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await r.chars.stats.load(character.id);
  await r.chars.progress.setLevel(character.id, options.level ?? 10);
  const entity =
    options.spawn === false
      ? -1
      : r.world.spawn(
          r.world.field(options.map ?? MAP.island).id,
          options.at ?? { x: 200, y: 200 },
          character.id,
        );
  return { id: character.id, entity, cookie, name };
}

/** The map a body stands on. */
export const mapOf = (r: Reach, entity: EntityId): number | undefined => {
  const space = r.world.spaceOf(entity);
  return space && r.world.instance(space.id)?.mapId;
};

/** A character's side as the database holds it. */
export async function stored(r: Reach, characterId: number): Promise<number | undefined> {
  const [row] = await r.ctx.db.query<{ faction_id: number }>(
    'SELECT faction_id FROM factions_members WHERE character_id = $1',
    [characterId],
  );
  return row?.faction_id;
}

// ---------------------------------------------------------------- players with a client

/** What one player's client heard. */
export interface Heard {
  sides: { id: number; name: string; color: string; emblem: string }[][];
  tags: { entity: number; faction: number }[];
}

export interface Joined {
  client: GameClient;
  id: number;
  name: string;
  entity: number;
  heard: Heard;
}

/** A few real ticks, with time for messages to arrive. */
export async function settle(ts: TestServer, n = 4) {
  for (let i = 0; i < n; i++) {
    ts.server.runTick();
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** Runs ticks (messages from clients are read in the tick) until the condition holds. */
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

/** A player entering the world through a client. */
export async function join(
  ts: TestServer,
  p: Pick<Player, 'id' | 'name' | 'cookie'>,
  clients: GameClient[],
): Promise<Joined> {
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: p.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const heard: Heard = { sides: [], tags: [] };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(sidesMessage, (m) => void heard.sides.push(m.sides));
  client.on(tagMessage, (m) => void heard.tags.push(m));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: p.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  return { client, id: p.id, name: p.name, entity: entity!, heard };
}

export { vi };
