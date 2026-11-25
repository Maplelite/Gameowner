import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  type ContentRow,
  type ContentTypeDef,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  nameRules,
  SEED_NAME_RULES,
  statDefs,
  startingKits,
  type CharactersApi,
} from '@mmorpg/module-characters';
import chat, { chatWords, type ChatApi } from '@mmorpg/module-chat';
import { channelsMessage, lineMessage, sayMessage } from '@mmorpg/module-chat/client';
import classes from '@mmorpg/module-classes';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import factions, { factionDefs, type FactionsApi } from '@mmorpg/module-factions';
import friends, { type FriendsApi } from '@mmorpg/module-friends';
import movement from '@mmorpg/module-movement';
import players, { rosterMessage, type PlayersApi, type RosterEntry } from '@mmorpg/module-players';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import guilds, { guildSkills, type GuildsApi } from '../src/index.js';
import {
  inviteGoneMessage,
  invitedMessage,
  noticeMessage,
  stateMessage,
  type GuildStateView,
} from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  guilds: GuildsApi;
  chars: CharactersApi;
  world: WorldApi;
  chat: ChatApi;
  players: PlayersApi;
  friends: FriendsApi;
  factions: FactionsApi | undefined;
}

export const reach: Reach = {
  ctx: undefined as never,
  guilds: undefined as never,
  chars: undefined as never,
  world: undefined as never,
  chat: undefined as never,
  players: undefined as never,
  friends: undefined as never,
  factions: undefined,
};

/** A probe that hands the test the APIs and the context that emits events. */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      characters: '^0.1.0',
      'core-world': '^0.1.0',
      chat: '^0.1.0',
      players: '^0.1.0',
      friends: '^0.1.0',
      guilds: '^0.1.0',
    },
    optional: { factions: '^0.1.0' },
  },
  start(c) {
    reach.ctx = c;
    reach.guilds = c.modules.api<GuildsApi>('guilds')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    reach.chat = c.modules.api<ChatApi>('chat')!;
    reach.players = c.modules.api<PlayersApi>('players')!;
    reach.friends = c.modules.api<FriendsApi>('friends')!;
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
  chat,
  players,
  friends,
  guilds,
  probe,
];

type Row = [ContentTypeDef, Record<string, unknown>];

/** A word the game's name rules block (names of characters and guilds alike). */
export const BLOCKED_WORD = 'darn';
export const CHAT_BLOCKED = 'heck';

/**
 * Map 1, where everyone starts; the name rules a new game starts with (the GM prefix, the staff
 * words), and a blocked word.
 */
export function content(): Row[] {
  const rows: Row[] = [
    [maps, { id: 1, width: 30, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, x: 200, y: 200 }],
    ...SEED_NAME_RULES.filter((x) => x.kind !== 'length' && x.kind !== 'pattern').map((x): Row => [
      nameRules,
      { ...x },
    ]),
    [nameRules, { key: 'darn', kind: 'blocked', text: BLOCKED_WORD }],
    // A word chat's filter refuses (the guild notice goes through it).
    [chatWords, { word: 'heck', action: 'block' }],
    // A stat and a guild skill that raises it (b77g).
    [statDefs, { key: 'attack', kind: 'base' }],
    [
      guildSkills,
      {
        key: 'might',
        name: 'Might',
        max_level: 2,
        points: 10,
        modifiers: [{ stat: 'attack', value: 3 }],
      },
    ],
  ];
  for (const row of chunkRows(1, new MapGrid({ width: 30, height: 20, tileSize: 32 }))) {
    rows.push([mapChunks, row]);
  }
  return rows;
}

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Two sides (the factions rule: guilds stay within a side). */
const SIDES: Row[] = [
  [factionDefs, { id: 1, name: 'guilds.test.north', color: '#2fa39a' }],
  [factionDefs, { id: 2, name: 'guilds.test.south', color: '#e0aa2e' }],
];

/** The modules of a server, with factions when `sides`. */
export const modulesFor = (sides = false) => (sides ? [...MODULES, factions] : MODULES);

/** Whose gold the stand-in inventory was told changed (the real one refreshes the client). */
export const inventoryChanged: number[] = [];

/** A stand-in for inventory: only the call that tells a client its gold changed. */
export const inventoryStandIn = defineModule({
  manifest: { id: 'inventory', version: '0.1.0', layer: 'gameplay', requires: {} },
  api: () => ({
    changed: async (characterId: number) => {
      inventoryChanged.push(characterId);
    },
  }),
});

/**
 * Starts a server with the test game published; `sides` also loads factions with two sides,
 * `inventory` a stand-in inventory.
 */
export async function start(
  options: { sides?: boolean; inventory?: boolean } = {},
): Promise<TestServer> {
  await resetDatabase();
  inventoryChanged.length = 0;
  const ts = testServer([
    ...modulesFor(options.sides),
    ...(options.inventory ? [inventoryStandIn] : []),
  ]);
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
  states: GuildStateView[];
  invited: { id: number; guild: string; from: string }[];
  gone: number[];
  notices: { messageKey: string; refused: boolean; params: Record<string, string> }[];
  /** Chat lines: a system line's key, or `Name: text`. */
  lines: string[];
  /** The ids of the chat channels the player has, as last told. */
  channels: string[];
  /** Other players' entries as the roster last told them, by character. */
  roster: Map<number, RosterEntry>;
}

export interface Player {
  client: GameClient;
  name: string;
  email: string;
  cookie: string;
  characterId: number;
  entity: number;
  heard: Heard;
  /** Sends a chat line on a channel (a slash command is a line on any channel). */
  say(channel: string, text: string): void;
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

/** A player entering the world through a client. */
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
  const heard: Heard = {
    states: [],
    invited: [],
    gone: [],
    notices: [],
    lines: [],
    channels: [],
    roster: new Map(),
  };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(stateMessage, (m) => void heard.states.push(m));
  client.on(invitedMessage, (m) => void heard.invited.push(m));
  client.on(inviteGoneMessage, (m) => void heard.gone.push(m.id));
  client.on(noticeMessage, (m) =>
    heard.notices.push({
      messageKey: m.messageKey,
      refused: m.refused,
      params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
    }),
  );
  client.on(lineMessage, (m) => void heard.lines.push(m.key ? m.text : `${m.name}: ${m.text}`));
  client.on(channelsMessage, (m) => {
    heard.channels = m.channels.map((ch) => ch.id);
  });
  client.on(rosterMessage, (m) => {
    if (m.full) heard.roster.clear();
    for (const e of m.set) heard.roster.set(e.character, e);
    for (const id of m.gone) heard.roster.delete(id);
  });
  client.register(enterWorld, sayMessage);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.characterId });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined && heard.states.length > 0, 'entered');
  return {
    ...made,
    client,
    entity: entity!,
    heard,
    say: (channel, text) => {
      client.send(sayMessage, { channel, to: '', text });
      client.flush();
    },
  };
}

/** The fact `key` a player's client sees on another player, if any. */
export const factOn = (viewer: Player, of: Player, key: string): string | undefined =>
  viewer.heard.roster.get(of.characterId)?.facts.find((f) => f.key === key)?.value;

/** The last guild state a player heard. */
export const lastState = (p: Player): GuildStateView | undefined => p.heard.states.at(-1);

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

/** Emits a character's purge or deletion, as characters does. */
export function emitGone(kind: 'purged' | 'deleted', characterId: number) {
  const def = kind === 'purged' ? standardEvents.characterPurged : standardEvents.characterDeleted;
  reach.ctx.events.emit(def, { characterId, accountId: 0 });
}
