import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  type ContentRow,
  type ContentTypeDef,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits, type CharactersApi } from '@mmorpg/module-characters';
import chat, { type ChatApi } from '@mmorpg/module-chat';
import classes from '@mmorpg/module-classes';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import inventory, {
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import items, { itemDefs, useDefs } from '@mmorpg/module-items';
import mail, { type MailApi } from '@mmorpg/module-mail';
import movement from '@mmorpg/module-movement';
import parties, { type PartiesApi } from '@mmorpg/module-parties';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import factions, { factionDefs, type FactionsApi } from '@mmorpg/module-factions';
import friends, { type FriendsApi } from '../src/index.js';
import {
  acceptMessage,
  blockMessage,
  cancelMessage,
  FriendClient,
  groupMessage,
  noteMessage,
  noticeMessage,
  presenceMessage,
  refuseMessage,
  removeMessage,
  requestMessage,
  stateMessage,
  unblockMessage,
  type FriendNotice,
  type FriendsStateView,
} from '../src/client.js';
import { lineMessage, refusedMessage, sayMessage } from '@mmorpg/module-chat/client';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  friends: FriendsApi;
  chars: CharactersApi;
  world: WorldApi;
  chat: ChatApi;
  parties: PartiesApi;
  mail: MailApi;
  inventory: InventoryApi;
  factions: FactionsApi | undefined;
  probe: ProbeApi;
}

export const reach: Reach = {
  friends: undefined as never,
  chars: undefined as never,
  world: undefined as never,
  chat: undefined as never,
  parties: undefined as never,
  mail: undefined as never,
  inventory: undefined as never,
  factions: undefined,
  probe: undefined as never,
};

/** What the stand-in for trade and guilds offers: an invite each, refused by the guard. */
export interface ProbeApi {
  tradeRequest(from: number, to: number): void;
  guildInvite(from: number, to: number): void;
  /** The friends API as it is now (a hot reload makes a new one). */
  friends(): FriendsApi;
}

/**
 * A module as trade and guilds will be (built later): it needs characters only, never
 * friends, and sends its own invites after asking characters' guard for the kinds `trade`
 * and `guild.invite` (design 2.14.3). The rest of its start only hands the test the APIs.
 */
export const probe = defineModule<ProbeApi>({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'social',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    optional: {
      friends: '^0.1.0',
      factions: '^0.1.0',
      chat: '^0.1.0',
      parties: '^0.1.0',
      mail: '^0.1.0',
      inventory: '^0.1.0',
    },
  },
  api: (c): ProbeApi => {
    const guard = (kind: string) => (from: number, to: number) => {
      if (!c.modules.api<CharactersApi>('characters')!.guards.check(from, to, kind)) {
        throw new Error(`${kind} refused`);
      }
    };
    const api: ProbeApi = {
      tradeRequest: guard('trade'),
      guildInvite: guard('guild.invite'),
      friends: () => c.modules.api<FriendsApi>('friends')!,
    };
    reach.probe = api;
    return api;
  },
  start(c) {
    reach.friends = c.modules.api<FriendsApi>('friends')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    reach.chat = c.modules.api<ChatApi>('chat')!;
    reach.parties = c.modules.api<PartiesApi>('parties')!;
    reach.mail = c.modules.api<MailApi>('mail')!;
    reach.inventory = c.modules.api<InventoryApi>('inventory')!;
    reach.factions = c.modules.api<FactionsApi>('factions');
  },
});

export const MODULES: ModuleDefinition[] = [
  accounts,
  characters,
  classes,
  world,
  movement,
  sessions,
  items,
  inventory,
  chat,
  mail,
  parties,
  friends,
  probe,
];

type Row = [ContentTypeDef, Record<string, unknown>];

/** The expansion items: +2 places, and one that tries to add +2 twice. */
export const FRIEND_BOOK = 201;
export const FRIEND_BOOK_TWICE = 202;

/** Maps 1 and 2, open; players start on map 1. */
export function content(): Row[] {
  const rows: Row[] = [
    [maps, { id: 1, width: 30, height: 20, name: 'friends.test.meadow' }],
    [maps, { id: 2, width: 20, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, x: 200, y: 200 }],
    ...SAMPLE_TABS.map((t): Row => [tabDefs, t]),
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    // Friend list expansion items, made as a game maker makes them: an item and its use row.
    [useDefs, { key: 'friend_book', effects: [{ type: 'friends.expand', params: { places: 2 } }] }],
    [
      useDefs,
      {
        key: 'friend_book_twice',
        effects: [
          { type: 'friends.expand', params: { places: 2 } },
          { type: 'friends.expand', params: { places: 2 } },
        ],
      },
    ],
    [itemDefs, { id: FRIEND_BOOK, kind: 'consumable', max_stack: 10, use: 'friend_book' }],
    [
      itemDefs,
      { id: FRIEND_BOOK_TWICE, kind: 'consumable', max_stack: 10, use: 'friend_book_twice' },
    ],
  ];
  for (const id of [1, 2]) {
    const size = id === 1 ? { width: 30, height: 20 } : { width: 20, height: 20 };
    for (const row of chunkRows(id, new MapGrid({ ...size, tileSize: 32 }))) {
      rows.push([mapChunks, row]);
    }
  }
  return rows;
}

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Two sides, one with each map as its capital (the factions tests of the owner's rule). */
const SIDES: Row[] = [
  [factionDefs, { id: 1, name: 'friends.test.north', color: '#2fa39a', capital_map: 1 }],
  [factionDefs, { id: 2, name: 'friends.test.south', color: '#e0aa2e', capital_map: 2 }],
];

/** Starts a server with the test game published; `sides` also loads factions with two sides. */
export async function start(options: { sides?: boolean } = {}): Promise<TestServer> {
  await resetDatabase();
  const ts = testServer(options.sides ? [...MODULES, factions] : MODULES);
  await ts.server.start();
  for (const [def, row] of [...content(), ...(options.sides ? SIDES : [])]) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const published = await ts.server.content.publish({ author: 'test' });
  if (!published.ok) throw new Error(JSON.stringify(published.issues));
  return ts;
}

/** What one player's client heard. */
export interface Heard {
  notices: FriendNotice[];
  presence: { id: number; online: boolean; mapId: number; level: number }[];
  lines: string[];
  /** The keys of what chat refused this player. */
  refused: string[];
  states: FriendsStateView[];
}

export interface Player {
  client: GameClient;
  friends: FriendClient;
  name: string;
  email: string;
  cookie: string;
  characterId: number;
  entity: number;
  heard: Heard;
  /** Sends a chat line (a whisper is `/w Name text`). */
  say(channel: string, text: string, to?: string): void;
}

/** Signs up and makes a character (name from the email), not yet in the world. */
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
  return { cookie, name, email, characterId: body.character.id };
}

/** A player entering the world through a client (the window needs its connection). */
export async function join(
  ts: TestServer,
  who: string | Awaited<ReturnType<typeof account>>,
  clients: GameClient[],
): Promise<Player> {
  const made = typeof who === 'string' ? await account(ts, who) : who;
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const heard: Heard = { notices: [], presence: [], lines: [], refused: [], states: [] };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(stateMessage, (m) => void heard.states.push(m));
  client.on(presenceMessage, (m) => void heard.presence.push(m));
  client.on(lineMessage, (m) => void heard.lines.push(m.key ? m.text : `${m.name}: ${m.text}`));
  client.on(refusedMessage, (m) => void heard.refused.push(m.messageKey));
  client.on(noticeMessage, (m) =>
    heard.notices.push({
      messageKey: m.messageKey,
      refused: m.refused,
      params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
    }),
  );
  client.register(
    enterWorld,
    sayMessage,
    requestMessage,
    acceptMessage,
    refuseMessage,
    cancelMessage,
    removeMessage,
    groupMessage,
    noteMessage,
    blockMessage,
    unblockMessage,
  );
  const friendClient = new FriendClient(client);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.characterId });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined && heard.states.length > 0, 'entered');
  return {
    ...made,
    client,
    friends: friendClient,
    entity: entity!,
    heard,
    say: (channel, text, to = '') => {
      client.send(sayMessage, { channel, to, text });
      client.flush();
    },
  };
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

/** A few real ticks, with time for messages to arrive. */
export async function settle(ts: TestServer, n = 4) {
  for (let i = 0; i < n; i++) {
    ts.server.runTick();
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** The refusal key a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return String((err as { key?: string; code?: string }).key ?? (err as Error).message);
  }
  return 'no refusal';
}
