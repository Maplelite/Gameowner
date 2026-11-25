import { GameClient } from '@mmorpg/client-core';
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
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import chat from '@mmorpg/module-chat';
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
import items, { grades, itemDefs, SAMPLE_GRADES, type ItemsApi } from '@mmorpg/module-items';
import movement from '@mmorpg/module-movement';
import npcs, { npcDefs, placements, type NpcsApi } from '@mmorpg/module-npcs';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import mail, { mailTemplates, type MailApi } from '../src/index.js';
import { MailClient } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp, TEST_PASSWORD, SIGN_UP } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  mail: MailApi;
  inv: InventoryApi;
  items: ItemsApi;
  chars: CharactersApi;
  npcs: NpcsApi;
  world: WorldApi;
}

export const reach: Reach = {
  ctx: undefined as never,
  mail: undefined as never,
  inv: undefined as never,
  items: undefined as never,
  chars: undefined as never,
  npcs: undefined as never,
  world: undefined as never,
};

/** A probe that declares what it calls. */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      mail: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      characters: '^0.1.0',
      npcs: '^0.1.0',
      'core-world': '^0.1.0',
    },
  },
  start(c) {
    reach.ctx = c;
    reach.mail = c.modules.api<MailApi>('mail')!;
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
  chat,
  mail,
  probe,
];

/** Item ids of the test game. */
export const POTION = 1;
export const SWORD = 2;
export const ORE = 3;
export const LETTER = 4;
export const BOUND = 5;
export const GEM = 6;

/** Template keys. */
export const WELCOME = 'welcome';
export const REWARD = 'reward';

export const MAILBOX_SPOT = { x: 200, y: 200 };

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The test game: map 1 with a mailbox NPC at (200, 200) (players start at (240, 200)), the
 * sample bag tabs (the equipment tab small, to fill it), potions, a sword that rolls its
 * attack, ore, a quest letter, an item that cannot be traded, and two mail templates.
 */
export function content(): Row[] {
  const tabs = SAMPLE_TABS.map((t): Row => [
    tabDefs,
    t.key === 'equipment' ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 } : t,
  ]);
  const item = (row: Record<string, unknown>): Row => [itemDefs, row];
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
    item({ id: POTION, kind: 'consumable', max_stack: 100, value: 20 }),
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
    }),
    item({ id: BOUND, kind: 'misc', tradable: false, auctionable: false }),
    item({
      id: GEM,
      kind: 'material',
      max_stack: 10,
      bound_on_pickup: true,
      tradable: false,
      auctionable: false,
    }),
    [
      mailTemplates,
      {
        key: WELCOME,
        sender: 'mail.test.sender',
        subject: 'mail.test.welcome.subject',
        body: 'mail.test.welcome.body',
        gold: 50,
        items: [{ item: POTION, quantity: 5 }],
      },
    ],
    [
      mailTemplates,
      {
        key: REWARD,
        subject: 'mail.test.reward.subject',
        items: [{ item: SWORD, quantity: 1 }],
        expire_days: 3,
      },
    ],
    [
      npcDefs,
      {
        id: 1,
        name: 'mail.npc.postmaster',
        greeting: 'mail.npc.greeting',
        roles: [{ role: 'mail', params: {} }],
        sprite: 'body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light',
      },
    ],
    [placements, { id: 1, npc: 1, map: 1, ...MAILBOX_SPOT, facing: 'right' }],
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
  if (errors.length > 0)
    throw new Error(`the test game does not publish: ${JSON.stringify(errors)}`);
  return ts;
}

/** A new character with a confirmed account, not in the world. */
export async function character(
  ts: TestServer,
  email: string,
  cookie?: string,
): Promise<{ id: number; cookie: string; name: string }> {
  cookie ??= await signUp(ts, email);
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

/** A character whose account never confirmed its email (play first). */
export async function unconfirmed(ts: TestServer, email: string) {
  const post = (path: string, body: unknown) =>
    fetch(ts.server.url(`/api/accounts${path}`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  await post('/register', { email, password: TEST_PASSWORD, ...SIGN_UP });
  const login = await post('/login', { email, password: TEST_PASSWORD });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  return character(ts, email, cookie);
}

export interface Player {
  client: GameClient;
  mail: MailClient;
  characterId: number;
  /** The same as `characterId`, so a player is also one of the tests' `Who`. */
  id: number;
  entity: number;
  name: string;
}

/** A player in the world through a real client (the window needs its connection). */
export async function join(ts: TestServer, email: string, clients: GameClient[]): Promise<Player> {
  const made = await character(ts, email);
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.register(enterWorld);
  const box = new MailClient(client);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  return { client, mail: box, characterId: made.id, id: made.id, entity: entity!, name: made.name };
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

/** The refusal key a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'no refusal';
  } catch (err) {
    const e = err as { code?: string; key?: string };
    return e.key ?? e.code ?? String(err);
  }
}
