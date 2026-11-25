import { expect } from 'vitest';
import {
  defineModule,
  MapGrid,
  type Caller,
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
import factions, { factionDefs, type FactionsApi } from '@mmorpg/module-factions';
import movement from '@mmorpg/module-movement';
import parties, { type PartiesApi } from '@mmorpg/module-parties';
import players, { type PlayersApi } from '@mmorpg/module-players';
import pvp, { pvpZones, type PvpApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  chars: CharactersApi;
  world: WorldApi;
  combat: CombatApi;
  parties: PartiesApi;
  factions: FactionsApi;
  pvp: PvpApi;
  players: PlayersApi;
}

/** A probe that declares what it calls (a test module must, like any module). */
export function probe(onStart: (r: Reach) => void): ModuleDefinition {
  return defineModule({
    manifest: {
      id: 'probe',
      version: '1.0.0',
      layer: 'social',
      requires: {
        characters: '^0.1.0',
        'core-world': '^0.1.0',
        combat: '^0.1.0',
        parties: '^0.1.0',
      },
      optional: { factions: '^0.1.0', pvp: '^0.1.0', players: '^0.1.0' },
    },
    start(c) {
      onStart({
        ctx: c,
        chars: c.modules.api<CharactersApi>('characters')!,
        world: c.modules.api<WorldApi>('core-world')!,
        combat: c.modules.api<CombatApi>('combat')!,
        parties: c.modules.api<PartiesApi>('parties')!,
        factions: c.modules.api<FactionsApi>('factions')!,
        pvp: c.modules.api<PvpApi>('pvp')!,
        players: c.modules.api<PlayersApi>('players')!,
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
  combat,
  parties,
  factions,
  players,
  pvp,
];

/** The two sides. */
export const SIDE_1 = 1;
export const SIDE_2 = 2;
/** The maps, one for each rule; the safe one has no row. */
export const MAP = {
  safe: 1,
  open: 2,
  guarded: 3,
  home: 4,
  free: 5,
  open2: 6,
} as const;

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

export type Row = [ContentTypeDef, Record<string, unknown>];

/** The rules of the test world's maps (the safe map has none). */
export function zoneRows(): Row[] {
  return [
    [pvpZones, { map: MAP.open, rule: 'normal' }],
    [pvpZones, { map: MAP.guarded, rule: 'contested' }],
    [pvpZones, { map: MAP.home, rule: 'home', side: SIDE_1 }],
    [pvpZones, { map: MAP.free, rule: 'lawless' }],
    [pvpZones, { map: MAP.open2, rule: 'normal' }],
  ];
}

/**
 * The test game: a map for each rule, two sides, and a bare-handed attack with no wait and no
 * knockback, so attacks can be made one after another from where the players stand.
 */
export function content(zones: Row[] = zoneRows()): Row[] {
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100000 }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    [jobs, { id: 0, tier: 0 }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5', attack_ms: 1, range: 60 }],
    [startingKits, { key: 'default', map_id: MAP.safe, x: 100, y: 100 }],
    [factionDefs, { id: SIDE_1, name: 'test.side1', color: '#2fa39a' }],
    [factionDefs, { id: SIDE_2, name: 'test.side2', color: '#e0aa2e' }],
  ];
  for (const id of Object.values(MAP)) {
    rows.push([maps, { id, width: 30, height: 30, spawn_x: 100, spawn_y: 100 }]);
    for (const row of chunkRows(id, new MapGrid({ width: 30, height: 30, tileSize: 32 }))) {
      rows.push([mapChunks, row]);
    }
  }
  return [...rows, ...zones];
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
  await ts.server.settings.set('characters', { expFormula: '1000000' });
  // No push, flinch or blink: a target stays where it stands, open to the next attack.
  await ts.server.settings.set('combat', { knockback: 0, flinchMs: 0, blinkMs: 0 });
  return ts;
}

export interface Player {
  id: number;
  entity: EntityId;
  name: string;
}

/** A level 10 character standing on a map with no client, in a side when one is given. */
export async function player(
  ts: TestServer,
  r: Reach,
  email: string,
  options: { map: number; at: { x: number; y: number }; side?: number },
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
  await r.chars.progress.setLevel(character.id, 10);
  const entity = r.world.spawn(r.world.field(options.map).id, options.at, character.id);
  const p = { id: character.id, entity, name };
  if (options.side !== undefined) {
    await ts.server.commands.execute('faction.choose', { faction: options.side }, scriptOf(p));
  }
  return p;
}

/** An event command's caller: the player's own character. */
export const scriptOf = (p: Player): Caller => ({
  kind: 'script',
  roles: [],
  script: { runId: 'run', source: 'test', characterId: p.id, entity: p.entity, spaceId: null },
});

/** Runs a few ticks, so the interest index knows who stands where. */
export async function settle(ts: TestServer, n = 3) {
  for (let i = 0; i < n; i++) {
    ts.server.runTick();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
