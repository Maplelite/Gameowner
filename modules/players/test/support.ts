import { GameClient } from '@mmorpg/client-core';
import { expect } from 'vitest';
import {
  defineModule,
  MapGrid,
  type ContentRow,
  type ContentTypeDef,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts, { type AccountsApi } from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import classes, { jobs } from '@mmorpg/module-classes';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import inventory, {
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import items, { grades, itemDefs, SAMPLE_GRADES } from '@mmorpg/module-items';
import movement from '@mmorpg/module-movement';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import players, { type PlayersApi } from '../src/index.js';
import {
  profileMessage,
  rosterMessage,
  styleMessage,
  type ProfileView,
  type RosterEntry,
  type StyleView,
} from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  players: PlayersApi;
  inventory: InventoryApi;
  chars: CharactersApi;
  world: WorldApi;
  /** Pairs `viewer>target` the probe's profile check lets through (friends stand in). */
  friends: Set<string>;
  /** The probe's guild names per character (a guild module's fact). */
  guilds: Map<number, string>;
  accounts: AccountsApi;
  /** The probe's badge per character and its label ring (a rank module's, a worn ring's). */
  badges: Map<number, string>;
  rings: Map<number, { frame?: string; color?: string }>;
}

const friends = new Set<string>();
const guilds = new Map<number, string>();
const badges = new Map<number, string>();
const rings = new Map<number, { frame?: string; color?: string }>();

/** A probe that adds a profile check and a fact, as friends and guilds will. */
export function probe(onStart: (r: Reach) => void): ModuleDefinition {
  return defineModule({
    manifest: {
      id: 'probe',
      version: '1.0.0',
      layer: 'social',
      requires: {
        players: '^0.1.0',
        inventory: '^0.1.0',
        characters: '^0.1.0',
        'core-world': '^0.1.0',
        accounts: '^0.1.0',
      },
      optional: { classes: '^0.1.0', friends: '^0.1.0' },
    },
    start(c) {
      const api = c.modules.api<PlayersApi>('players')!;
      api.addProfileCheck('probe.friends', (viewer, target) => friends.has(`${viewer}>${target}`));
      api.addFact('guild', (id) => guilds.get(id));
      api.addBadge('probe.badge', (id) => badges.get(id));
      api.addTagStyle('probe.ring', (id) => rings.get(id));
      onStart({
        ctx: c,
        players: api,
        inventory: c.modules.api<InventoryApi>('inventory')!,
        chars: c.modules.api<CharactersApi>('characters')!,
        world: c.modules.api<WorldApi>('core-world')!,
        friends,
        guilds,
        accounts: c.modules.api<AccountsApi>('accounts')!,
        badges,
        rings,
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
  paperdoll,
  items,
  inventory,
  players,
];

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

export const SWORD = 1;
type Row = [ContentTypeDef, Record<string, unknown>];

/** The test game: two maps, the sample bag tabs and slots, a sword with a look, a job. */
export function content(): Row[] {
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 1000 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [jobs, { id: 0, tier: 0 }],
    [jobs, { id: 1, tier: 0, name: 'job.knight' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...SAMPLE_TABS.map((t): Row => [tabDefs, t]),
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [
      itemDefs,
      {
        id: SWORD,
        name: 'item.sword',
        kind: 'equipment',
        equip_type: 'weapon',
        look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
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

export async function start(modules: ModuleDefinition[]): Promise<TestServer> {
  await resetDatabase();
  friends.clear();
  guilds.clear();
  badges.clear();
  rings.clear();
  const ts = testServer(modules);
  await ts.server.start();
  for (const [def, row] of content()) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  return ts;
}

/** What one player's client heard, and the roster it holds. */
export interface Joined {
  client: GameClient;
  id: number;
  name: string;
  entity: number;
  cookie: string;
  roster: Map<number, RosterEntry>;
  profiles: ProfileView[];
  rosterMessages: number;
  /** The newest tag look the server sent. */
  style: StyleView | undefined;
}

export async function account(ts: TestServer, email: string) {
  const cookie = await signUp(ts, email);
  const name = email.split('@')[0]!.replace(/^./, (ch) => ch.toUpperCase());
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as { character?: { id: number } };
  if (!body.character) throw new Error(`no character for ${email}: ${JSON.stringify(body)}`);
  return { cookie, name, id: body.character.id };
}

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

export async function settle(ts: TestServer, n = 4) {
  for (let i = 0; i < n; i++) {
    ts.server.runTick();
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** A player entering the world through a client that keeps the roster it hears. */
export async function join(
  ts: TestServer,
  email: string,
  clients: GameClient[],
  /** Runs once the character exists, before it plays (grants a staff role, ...). */
  before?: (characterId: number) => Promise<void>,
): Promise<Joined> {
  const made = await account(ts, email);
  await before?.(made.id);
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const out: Joined = {
    client,
    id: made.id,
    name: made.name,
    entity: 0,
    cookie: made.cookie,
    roster: new Map(),
    profiles: [],
    rosterMessages: 0,
    style: undefined,
  };
  client.on(enteredWorld, (m) => (out.entity = m.entity));
  client.on(rosterMessage, (m) => {
    out.rosterMessages++;
    if (m.full) out.roster.clear();
    for (const id of m.gone) out.roster.delete(id);
    for (const e of m.set) out.roster.set(e.character, e);
  });
  client.on(styleMessage, (m) => (out.style = JSON.parse(m.json) as StyleView));
  client.on(profileMessage, (m) => void out.profiles.push(m));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.id });
  client.flush();
  await ticksUntil(ts, () => out.entity !== 0, 'entered');
  return out;
}
