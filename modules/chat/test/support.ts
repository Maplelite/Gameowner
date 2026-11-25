import { vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  coreEvents,
  defineModule,
  MapGrid,
  type ConnectionFlag,
  type ContentRow,
  type ContentTypeDef,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits, type CharactersApi } from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import chat, { ChatRefusal, type ChatApi } from '../src/index.js';
import {
  channelsMessage,
  historyMessage,
  lineMessage,
  paramsOf,
  refusedMessage,
  sayMessage,
  type ChannelView,
  type ChatLine,
} from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server, and what it heard. */
export interface Reach {
  chat: ChatApi;
  chars: CharactersApi;
  world: WorldApi;
  /** The `party` group provider's groups: party id to member character ids. */
  parties: Map<string, number[]>;
  /** `from>to` pairs the guard hides (kind `chat`) or refuses (kind `whisper`). */
  blocked: Set<string>;
  /** Every connection flag (security would store them). */
  flags: ConnectionFlag[];
  /** What `/roll` answered. */
  rolls: number[];
}

export const reach: Reach = {
  chat: undefined as never,
  chars: undefined as never,
  world: undefined as never,
  parties: new Map(),
  blocked: new Set(),
  flags: [],
  rolls: [],
};

/**
 * Another module as parties, friends and a minigame would be (B7.5, B7.4): it provides
 * the `party` group kind through characters' groups (Review D4: chat is never called), a
 * guard as friends' block list, and through chat's API a slash command (`/roll`), a GM-only
 * one (`/smite`) and a channel of its own (`trade`, only for characters in `traders`).
 */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'social',
    requires: { chat: '^0.1.0', characters: '^0.1.0', 'core-world': '^0.1.0' },
  },
  register(c) {
    c.events.on(coreEvents.connectionFlagged, (f) => void reach.flags.push(f));
    c.strings.register({
      'probe.roll': '{name} rolls {value}.',
      'probe.usage.roll': '/roll: roll a die',
      'probe.usage.smite': '/smite: GM only',
      'probe.channel.trade': 'Trade',
    });
  },
  start(c) {
    reach.chat = c.modules.api<ChatApi>('chat')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    undo.push(
      reach.chars.groups.register('party', {
        of: (id) => {
          for (const [party, members] of reach.parties) {
            if (members.includes(id)) return { id: party, members };
          }
          return undefined;
        },
      }),
      reach.chars.guards.register('probe.block', (from, to) => !reach.blocked.has(`${from}>${to}`)),
      reach.chat.commands.register({
        name: 'roll',
        module: 'probe',
        usage: 'probe.usage.roll',
        run: ({ speaker, reply }) => {
          const value = reach.rolls.length + 1;
          reach.rolls.push(value);
          reply('probe.roll', { name: speaker.name, value });
        },
      }),
      reach.chat.commands.register({
        name: 'smite',
        module: 'probe',
        usage: 'probe.usage.smite',
        permission: 'gm.smite',
        run: () => {
          throw new ChatRefusal('probe.smitten');
        },
      }),
      reach.chat.channels.register({
        id: 'trade',
        module: 'probe',
        label: 'probe.channel.trade',
        color: '#c0a060',
        command: 'trade',
        joined: (id) => traders.has(id),
        canSpeak: (s) => (traders.has(s.characterId) ? null : new ChatRefusal('no_channel')),
        audience: () => traders,
      }),
    );
  },
  stop() {
    for (const u of undo.splice(0)) u();
  },
});
const undo: (() => void)[] = [];
/** Who has the probe's trade channel. */
export const traders = new Set<number>();

export const MODULES: ModuleDefinition[] = [accounts, characters, world, movement, sessions, chat];

type Row = [ContentTypeDef, Record<string, unknown>];

/** Maps 1 and 2, open; players start on map 1. */
export function content(): Row[] {
  const rows: Row[] = [
    [maps, { id: 1, width: 30, height: 20 }],
    [maps, { id: 2, width: 20, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, x: 200, y: 200 }],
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

/** Starts a server with the test game published. */
export async function start(
  modules: ModuleDefinition[] = [...MODULES, probe],
  rows = content(),
  config: Parameters<typeof testServer>[1] = {},
): Promise<TestServer> {
  await resetDatabase();
  reach.parties.clear();
  reach.blocked.clear();
  reach.flags.length = 0;
  reach.rolls.length = 0;
  traders.clear();
  const ts = testServer(modules, config);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const published = await ts.server.content.publish({ author: 'test' });
  if (!published.ok) throw new Error(JSON.stringify(published.issues));
  return ts;
}

/** What one player's client heard. */
export interface Heard {
  lines: ChatLine[];
  history: ChatLine[][];
  channels: ChannelView[][];
  refused: { messageKey: string; params: Record<string, string> }[];
}

export interface Player {
  client: GameClient;
  name: string;
  email: string;
  cookie: string;
  characterId: number;
  entity: number;
  heard: Heard;
  /** Sends `chat.say`. */
  say(channel: string, text: string, to?: string): void;
  /** The lines heard of a channel, as `name: text`. */
  texts(channel?: string): string[];
}

/** Signs up and makes a character (name from the email), not yet in the world. */
export async function account(ts: TestServer, email: string) {
  const cookie = await signUp(ts, email);
  const name = email.split('@')[0]!.replace(/^./, (c) => c.toUpperCase());
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as { character?: { id: number } };
  if (!body.character) throw new Error(`no character for ${email}: ${JSON.stringify(body)}`);
  return { cookie, name, email, characterId: body.character.id };
}

/** A player entering the world through a client (chat needs its connection). */
export async function join(
  ts: TestServer,
  who: string | Awaited<ReturnType<typeof account>>,
  clients: GameClient[],
): Promise<Player> {
  const mocked = vi.isMockFunction(Date.now);
  const restore = mocked ? vi.mocked(Date.now).getMockImplementation() : undefined;
  if (mocked) vi.mocked(Date.now).mockRestore();
  const made = typeof who === 'string' ? await account(ts, who) : who;
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: made.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  if (restore) vi.spyOn(Date, 'now').mockImplementation(restore);
  const client = new GameClient();
  clients.push(client);
  const heard: Heard = { lines: [], history: [], channels: [], refused: [] };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(lineMessage, (m) => void heard.lines.push(m));
  client.on(historyMessage, (m) => void heard.history.push(m.lines));
  client.on(channelsMessage, (m) => void heard.channels.push(m.channels));
  client.on(refusedMessage, (m) =>
    heard.refused.push({ messageKey: m.messageKey, params: paramsOf(m.params) }),
  );
  client.register(enterWorld, sayMessage);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.characterId });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined && heard.channels.length > 0, 'entered');
  return {
    ...made,
    client,
    entity: entity!,
    heard,
    say: (channel, text, to = '') => {
      client.send(sayMessage, { channel, to, text });
      client.flush();
    },
    texts: (channel) =>
      heard.lines
        .filter((l) => channel === undefined || l.channel === channel)
        .map((l) => (l.key ? l.text : `${l.name}: ${l.text}`)),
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
    await new Promise((r) => setTimeout(r, 15));
  }
}
