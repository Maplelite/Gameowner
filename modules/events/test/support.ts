import { vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  z,
  type ContentRow,
  type ContentTypeDef,
  type ModuleContext,
  type ModuleDefinition,
  type ScriptContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, {
  chunkRows,
  mapChunks,
  maps,
  objectSets,
  type WorldApi,
} from '@mmorpg/module-core-world';
import items, { grades, itemDefs, SAMPLE_GRADES } from '@mmorpg/module-items';
import inventory, {
  SAMPLE_SLOTS,
  SAMPLE_TABS,
  slotDefs,
  tabDefs,
  type InventoryApi,
} from '@mmorpg/module-inventory';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import npcs, { npcDefs, placements, type NpcsApi } from '@mmorpg/module-npcs';
import { dialogueMessage, talkMessage, type DialogueView } from '@mmorpg/module-npcs/client';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import events, {
  commonEvents,
  eventPages,
  mapEvents,
  switchDefs,
  variableDefs,
  type EventsApi,
} from '../src/index.js';
import {
  actMessage,
  answerMessage,
  dialogCloseMessage,
  dialogMessage,
  eventInfo,
  refusedMessage,
  type EventDialog,
  type EventInfo,
} from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server, and what it heard. */
export interface Reach {
  ctx: ModuleContext;
  events: EventsApi;
  world: WorldApi;
  movement: MovementApi;
  combat: CombatApi;
  inventory: InventoryApi;
  npcs: NpcsApi;
  characters: CharactersApi;
  /** Characters the `probe.quest` condition holds for (a page's `when`). */
  quest: Set<number>;
  /** How many times `probe.count` ran. */
  counted: number;
  /** The answers `probe.ask` got after its prompt. */
  answers: (number | undefined)[];
  /** Each script caller `probe.note` saw (the kernel command path, Review D10). */
  notes: ScriptContext[];
}

export const reach: Reach = {
  ctx: undefined as never,
  events: undefined as never,
  world: undefined as never,
  movement: undefined as never,
  combat: undefined as never,
  inventory: undefined as never,
  npcs: undefined as never,
  characters: undefined as never,
  quest: new Set(),
  counted: 0,
  answers: [],
  notes: [],
};

/**
 * A module that adds to events as quests and B6.9 will: the condition `probe.quest` (a page's
 * registered condition), event commands that count, loop for ever, and ask the player (a
 * prompt), and a kernel command marked for scripts. It declares what it calls.
 */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      events: '^0.1.0',
      npcs: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      combat: '^0.1.0',
      inventory: '^0.1.0',
      characters: '^0.1.0',
    },
  },
  register(c) {
    c.strings.register({ 'probe.greet': 'Hello, {player}! You have {gold} gold and {v1} kills.' });
    c.conditions.register({
      name: 'probe.quest',
      params: z.object({}),
      check: (_e, _p, context) => reach.quest.has(context.data?.characterId as number),
    });
    c.commands.register({
      name: 'probe.note',
      description: 'Notes who ran it',
      contexts: ['script'],
      params: z.object({}),
      run: (_p, caller) => {
        if (caller.script) reach.notes.push(caller.script);
      },
    });
  },
  start(c) {
    reach.ctx = c;
    reach.events = c.modules.api<EventsApi>('events')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    reach.movement = c.modules.api<MovementApi>('movement')!;
    reach.combat = c.modules.api<CombatApi>('combat')!;
    reach.inventory = c.modules.api<InventoryApi>('inventory')!;
    reach.npcs = c.modules.api<NpcsApi>('npcs')!;
    reach.characters = c.modules.api<CharactersApi>('characters')!;
    undo.push(
      reach.events.commands.register({
        name: 'probe.count',
        module: 'probe',
        description: 'Counts',
        params: z.object({}),
        run: () => void reach.counted++,
      }),
      reach.events.commands.register({
        name: 'probe.loop',
        module: 'probe',
        description: 'Goes back to the first command, for ever',
        params: z.object({}),
        run: () => ({ goto: 0 }),
      }),
      reach.events.commands.register({
        name: 'probe.ask',
        module: 'probe',
        description: 'Waits for the player to answer',
        params: z.object({}),
        run: () => ({ prompt: true }),
      }),
      reach.events.commands.register({
        name: 'probe.call',
        module: 'probe',
        description: 'Runs two counts as a called list, then comes back',
        params: z.object({}),
        // As a called list may come: with no parameters written out.
        run: () => ({ call: [{ command: 'probe.count' }, { command: 'probe.count' }] as never }),
      }),
      reach.events.commands.register({
        name: 'probe.deep',
        module: 'probe',
        description: 'Calls itself for ever',
        params: z.object({}),
        run: () => ({ call: [{ command: 'probe.deep', params: {} }] }),
      }),
      reach.events.commands.register({
        name: 'probe.stop',
        module: 'probe',
        description: 'Ends the run (exit event)',
        params: z.object({}),
        run: () => ({ end: true }),
      }),
      reach.events.commands.register({
        name: 'probe.heard',
        module: 'probe',
        description: 'Notes the answer the prompt got',
        params: z.object({}),
        run: (ctx) => void reach.answers.push(ctx.answer),
      }),
    );
  },
  stop() {
    for (const u of undo.splice(0)) u();
  },
});
const undo: (() => void)[] = [];

export const MODULES: ModuleDefinition[] = [
  accounts,
  characters,
  world,
  movement,
  sessions,
  combat,
  items,
  inventory,
  events,
  npcs,
  probe,
];

/** Ids of the test game. */
export const GEM = 1;
export const KEY = 2;
export const CHEST = 1;
export const DOOR = 2;
export const GATE = 3;
export const SIGN = 4;
export const SLOW = 5;
export const PLATE = 6;
export const BELL = 7;
export const WELCOME = 8;
export const TALKER = 9;
export const ASKER = 10;
export const LONG = 11;
export const LOOP = 12;
export const CALLER = 13;
export const DEEP = 14;
export const SWITCH_FESTIVAL = 1;
export const SWITCH_QUEST = 2;
export const VAR_KILLS = 1;
export const COMMON_GIFT = 1;
export const START = { x: 240, y: 200 };
export const CHEST_AT = { x: 240, y: 240 };
export const DOOR_AT = { x: 400, y: 200 };

type Row = [ContentTypeDef, Record<string, unknown>];

const give = (item: number) => ({ command: 'inventory.give', params: { item } });
const self = (letter: string) => ({ command: 'events.self-switch', params: { letter } });

/**
 * The test game: map 1 (40 by 30 tiles of 32 pixels, open), map 2 (a house inside); a chest
 * south of the start (each player's own), a door east of it that opens for a key, a gate
 * whose self switches are everyone's, a sign with six pages, and more events for each
 * trigger. Players start at (240, 200).
 */
export function content(): Row[] {
  const page = (id: number, event: number, row: Record<string, unknown>): Row => [
    eventPages,
    { id, event, ...row },
  ];
  const rows: Row[] = [
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...SAMPLE_TABS.map((t): Row => [tabDefs, t]),
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [itemDefs, { id: GEM, kind: 'material', max_stack: 100 }],
    [
      itemDefs,
      { id: KEY, kind: 'quest', bound_on_pickup: true, tradable: false, auctionable: false },
    ],
    [maps, { id: 1, width: 40, height: 30 }],
    [maps, { id: 2, width: 20, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, ...START }],
    [
      objectSets,
      {
        key: 'props',
        image: 'a'.repeat(64),
        width: 128,
        height: 128,
        objects: ['chest', 'chest-open', 'door', 'door-open'].map((id, i) => ({
          id,
          sprite: { x: i * 32, y: 0, w: 32, h: 48 },
          foot: { x: i * 32 + 16, y: 46 },
        })),
      },
    ],
    [switchDefs, { id: SWITCH_FESTIVAL, name: 'festival', scope: 'global' }],
    [switchDefs, { id: SWITCH_QUEST, name: 'quest flag', scope: 'player' }],
    [variableDefs, { id: VAR_KILLS, name: 'kills', scope: 'player', initial: 2 }],
    [commonEvents, { id: COMMON_GIFT, name: 'gift', commands: [give(GEM)] }],
    // The chest: each player opens it once.
    [mapEvents, { id: CHEST, name: 'events.name.chest', map: 1, ...CHEST_AT }],
    page(11, CHEST, { look: 'object:props/chest', solid: true, commands: [give(GEM), self('A')] }),
    page(12, CHEST, {
      page: 2,
      conditions: { self_switch: 'A' },
      look: 'object:props/chest-open',
      solid: true,
    }),
    // The door: shut, until the player carries the key; then walking in goes into the house.
    [mapEvents, { id: DOOR, map: 1, ...DOOR_AT }],
    page(21, DOOR, { look: 'object:props/door', solid: true }),
    page(22, DOOR, {
      page: 2,
      conditions: { item: KEY },
      look: 'object:props/door-open',
      trigger: 'touch',
      commands: [{ command: 'events.transfer', params: { map: 2, x: 100, y: 120 } }],
    }),
    // The gate: its self switches are everyone's.
    [mapEvents, { id: GATE, map: 1, x: 600, y: 300, self_scope: 'global' }],
    page(31, GATE, { look: 'object:props/door', solid: true, commands: [self('A')] }),
    page(32, GATE, { page: 2, conditions: { self_switch: 'A' }, look: 'object:props/door-open' }),
    // The sign: a page for each kind of condition; the highest that holds is active.
    [mapEvents, { id: SIGN, map: 1, x: 800, y: 600 }],
    page(41, SIGN, { page: 1, look: 'sheet:slime' }),
    page(42, SIGN, { page: 2, conditions: { switch: SWITCH_FESTIVAL } }),
    page(43, SIGN, { page: 3, conditions: { switch: SWITCH_QUEST } }),
    page(44, SIGN, { page: 4, conditions: { variable: VAR_KILLS, variable_min: 5 } }),
    page(45, SIGN, { page: 5, conditions: { self_switch: 'B' } }),
    page(46, SIGN, { page: 6, conditions: { when: { condition: 'probe.quest' } } }),
    page(47, SIGN, {
      page: 7,
      conditions: { switch: SWITCH_FESTIVAL, switch2: SWITCH_QUEST },
    }),
    // Waits before giving: a player who leaves meanwhile gets nothing.
    [mapEvents, { id: SLOW, map: 1, x: 100, y: 200 }],
    page(51, SLOW, {
      commands: [{ command: 'events.wait', params: { ms: 400 } }, give(GEM), self('A')],
    }),
    // A pressure plate: stepping on it counts once per step.
    [mapEvents, { id: PLATE, map: 1, x: 240, y: 400 }],
    page(61, PLATE, {
      trigger: 'touch',
      priority: 'below',
      commands: [{ command: 'probe.count' }],
    }),
    // A bell in the house that rings for the map in the background, until the festival.
    [mapEvents, { id: BELL, map: 2, x: 500, y: 100 }],
    page(71, BELL, {
      trigger: 'parallel',
      runs_for: 'map',
      commands: [{ command: 'probe.count' }, { command: 'events.wait', params: { ms: 200 } }],
    }),
    page(72, BELL, { page: 2, conditions: { switch: SWITCH_FESTIVAL } }),
    // A welcome that runs once for each player as they arrive (it turns itself off).
    [mapEvents, { id: WELCOME, map: 2, x: 300, y: 300 }],
    page(81, WELCOME, { trigger: 'autorun', commands: [give(GEM), self('A')] }),
    page(82, WELCOME, { page: 2, conditions: { self_switch: 'A' } }),
    // What an NPC runs when spoken to: no trigger of its own.
    [mapEvents, { id: TALKER, map: 1, x: 300, y: 500 }],
    page(91, TALKER, { trigger: 'none', commands: [give(KEY), self('A')] }),
    page(92, TALKER, { page: 2, conditions: { self_switch: 'A' }, trigger: 'none' }),
    // Asks the player, then notes the answer.
    [mapEvents, { id: ASKER, map: 1, x: 500, y: 500 }],
    page(101, ASKER, {
      commands: [{ command: 'probe.ask' }, { command: 'probe.heard' }, { command: 'probe.note' }],
    }),
    // A long list: 250 counts.
    [mapEvents, { id: LONG, map: 1, x: 700, y: 500 }],
    page(111, LONG, { commands: Array.from({ length: 250 }, () => ({ command: 'probe.count' })) }),
    // An endless loop with no wait.
    [mapEvents, { id: LOOP, map: 1, x: 900, y: 500 }],
    page(121, LOOP, { commands: [{ command: 'probe.count' }, { command: 'probe.loop' }] }),
    // A called list, then an exit before the last command.
    [mapEvents, { id: CALLER, map: 1, x: 1000, y: 700 }],
    page(131, CALLER, {
      commands: [
        { command: 'probe.call' },
        { command: 'probe.count' },
        { command: 'probe.stop' },
        { command: 'probe.count' },
      ],
    }),
    // Calls that nest for ever.
    [mapEvents, { id: DEEP, map: 1, x: 1100, y: 700 }],
    page(141, DEEP, { commands: [{ command: 'probe.deep' }] }),
    [npcDefs, { id: 1, name: 'npcs.name.keeper', greeting: 'npcs.greeting.keeper' }],
    [placements, { id: 1, npc: 1, map: 1, x: 300, y: 440, event: TALKER }],
    [placements, { id: 2, npc: 1, map: 1, x: 360, y: 440, common_event: COMMON_GIFT }],
    [placements, { id: 3, npc: 1, map: 1, x: 420, y: 440 }],
  ];
  for (const id of [1, 2]) {
    const size = id === 1 ? { width: 40, height: 30 } : { width: 20, height: 20 };
    for (const row of chunkRows(id, new MapGrid({ ...size, tileSize: 32 }))) {
      rows.push([mapChunks, row]);
    }
  }
  return rows;
}

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Starts a server with the test game saved as drafts (the test publishes). */
export async function start(rows = content(), modules = MODULES): Promise<TestServer> {
  await resetDatabase();
  reach.quest.clear();
  reach.counted = 0;
  reach.answers.length = 0;
  reach.notes.length = 0;
  const ts = testServer(modules);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  return ts;
}

/** What one player's client heard. */
export interface Heard {
  info: EventInfo[];
  refused: { entity: number; messageKey: string; text: string }[];
  dialogues: DialogueView[];
  /** What runs showed (B6.9), and the runs whose box was closed. */
  dialogs: EventDialog[];
  closes: number[];
}

export interface Player {
  client: GameClient;
  characterId: number;
  entity: number;
  heard: Heard;
  act(entity: number): void;
  answer(run: number, answer: number): void;
  talk(npc: number): void;
  /** The last `events.info` heard for an event id. */
  seen(event: number): EventInfo | undefined;
}

/** Signs up and makes a character; gives the cookie and the character id. */
export async function character(
  ts: TestServer,
  email: string,
): Promise<{ cookie: string; id: number }> {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character: made } = (await res.json()) as { character: { id: number } };
  return { cookie, id: made.id };
}

/** A player entering the world through a client (its connection's view is what events reads). */
export async function join(
  ts: TestServer,
  who: { cookie: string; id: number },
  clients: GameClient[],
): Promise<Player> {
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: who.cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const heard: Heard = { info: [], refused: [], dialogues: [], dialogs: [], closes: [] };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(eventInfo, (m) => void heard.info.push(m));
  client.on(refusedMessage, (m) => void heard.refused.push(m));
  client.on(dialogueMessage, (m) => void heard.dialogues.push(m));
  client.on(dialogMessage, (m) => void heard.dialogs.push(m));
  client.on(dialogCloseMessage, (m) => void heard.closes.push(m.run));
  client.register(enterWorld, actMessage, answerMessage, talkMessage);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: who.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined && reach.events.state.loaded(who.id), 'entered');
  const send = <T>(def: { name: string }, payload: T) => {
    client.send(def as never, payload as never);
    client.flush();
  };
  return {
    client,
    characterId: who.id,
    entity: entity!,
    heard,
    act: (e) => send(actMessage, { entity: e }),
    answer: (run, answer) => send(answerMessage, { run, answer }),
    talk: (npc) => send(talkMessage, { entity: npc }),
    seen: (event) => heard.info.filter((i) => i.event === event).at(-1),
  };
}

/** Runs ticks (moving a frozen clock 50 ms each) until the condition holds. */
export async function ticksUntil(ts: TestServer, cond: () => boolean, what: string) {
  await until(
    () => {
      if (vi.isMockFunction(Date.now)) clock.now += 50;
      ts.server.runTick();
      return cond();
    },
    5000,
    what,
  );
}

/** A few real ticks, with time for messages and saves to land. */
export async function settle(ts: TestServer, n = 3) {
  for (let i = 0; i < n; i++) {
    if (vi.isMockFunction(Date.now)) clock.now += 50;
    ts.server.runTick();
    await new Promise((r) => setTimeout(r, 15));
  }
}

/** Wall-clock time the tests move by hand: waits and prompts read Date.now. */
export const clock = {
  now: 0,
  freeze(): void {
    clock.now = Date.now() + 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  },
};

/** The entity of an event on a player's map. */
export function eventEntity(p: Player, event: number): number {
  const space = reach.world.spaceOf(p.entity)!;
  const e = reach.events.entityOf(space.id, event);
  if (e === undefined) throw new Error(`event ${event} is not on the map`);
  return e;
}

/** How many of an item a character carries (loaded characters). */
export function carried(characterId: number, item: number): number {
  return reach.inventory.countLoaded(characterId, item);
}
