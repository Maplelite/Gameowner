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
import classes, { jobs } from '@mmorpg/module-classes';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import events, {
  commonEvents,
  eventPages,
  mapEvents,
  switchDefs,
  variableDefs,
  type EventsApi,
} from '@mmorpg/module-events';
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
import movement, { type MovementApi } from '@mmorpg/module-movement';
import npcs, { npcDefs, placements, type NpcsApi } from '@mmorpg/module-npcs';
import { NpcClient } from '@mmorpg/module-npcs/client';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import quests, { questDefs, type QuestsApi } from '../src/index.js';
import { QuestClient } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/** What the probe reaches on the server. */
export interface Reach {
  ctx: ModuleContext;
  quests: QuestsApi;
  inv: InventoryApi;
  chars: CharactersApi;
  npcs: NpcsApi;
  world: WorldApi;
  mobs: MobsApi;
  combat: CombatApi;
  movement: MovementApi;
  events: EventsApi;
  /** Party members by character: a stand-in for the parties module's group provider. */
  party: Map<number, number[]>;
}

export const reach: Reach = {
  ctx: undefined as never,
  quests: undefined as never,
  inv: undefined as never,
  chars: undefined as never,
  npcs: undefined as never,
  world: undefined as never,
  mobs: undefined as never,
  combat: undefined as never,
  movement: undefined as never,
  events: undefined as never,
  party: new Map(),
};

/** A probe that declares what it calls. */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      quests: '^0.1.0',
      inventory: '^0.1.0',
      characters: '^0.1.0',
      npcs: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
      combat: '^0.1.0',
      movement: '^0.1.0',
      events: '^0.1.0',
    },
  },
  start(c) {
    reach.ctx = c;
    reach.quests = c.modules.api<QuestsApi>('quests')!;
    reach.inv = c.modules.api<InventoryApi>('inventory')!;
    reach.chars = c.modules.api<CharactersApi>('characters')!;
    reach.npcs = c.modules.api<NpcsApi>('npcs')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    reach.mobs = c.modules.api<MobsApi>('mobs')!;
    reach.combat = c.modules.api<CombatApi>('combat')!;
    reach.movement = c.modules.api<MovementApi>('movement')!;
    reach.events = c.modules.api<EventsApi>('events')!;
    reach.chars.groups.register('party', {
      of: (id) => {
        const members = reach.party.get(id);
        return members && { id: 'test', members };
      },
    });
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
  mail,
  mobs,
  npcs,
  events,
  quests,
  probe,
];

/** Items. */
export const POTION = 1;
export const SWORD = 2;
export const PELT = 3;
export const LETTER = 4;

/** Monsters. */
export const SLIME = 1;

/** Jobs. */
export const NOVICE = 0;
export const KNIGHT = 1;

/** NPCs. Players start at (240, 200); each NPC is a few pixels away. */
export const ELDER = 1;
export const HUNTER = 2;
export const SECRET = 3;
export const GATEKEEPER = 4;
export const VETERAN = 5;
export const FAR = 6;

/** Quests. */
export const Q_SLIMES = 1; // kill 3 slimes for the elder
export const Q_PELTS = 2; // after Q_SLIMES: collect 3 pelts for the hunter
export const Q_CHORES = 3; // daily: talk to the hunter, then reach a region; completes itself
export const Q_KNIGHT = 4; // talk to the hunter; the reward makes the player a knight
export const Q_LEVER = 5; // an event objective; no giver
export const Q_CHOICE = 6; // no steps; a choice of rewards
export const Q_LETTER = 7; // repeatable; carries a letter taken away at the end
export const Q_PARTY = 8; // a party quest: kill 2 slimes
export const Q_BAGS = 9; // rewards more swords than the equipment tab holds
export const Q_TWO = 10; // two objectives in one step, then a second step
export const Q_FAR = 11; // a quest for the far NPC, with the pointer
export const Q_GATED = 12; // needs level 5, the knight job, a switch and a potion
export const Q_OFFER = 13; // a second quest from the elder, for the offer list
export const Q_STUCK = 14; // cannot be given up
export const Q_HERE = 15; // a region on map 1
export const Q_ELSEWHERE = 16; // a region of the same id on map 2
export const Q_COLLECT_OWN = 17; // collects its own quest item (the letter), which goes at the end

/** A map event whose second page shows while the lever quest is going. */
export const SIGN = 1;
export const SWITCH_OPEN = 1;
export const VAR_FAME = 1;
export const COMMON_START_LEVER = 1;

export const SPOT = { x: 240, y: 200 };

type Row = [ContentTypeDef, Record<string, unknown>];

const npc = (id: number, roles: string[], over: Record<string, unknown> = {}): Row => [
  npcDefs,
  {
    id,
    name: `quests.test.npc${id}`,
    greeting: `quests.test.greeting${id}`,
    roles: roles.map((role) => ({ role, params: {} })),
    sprite: 'body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light',
    ...over,
  },
];

const stack = (item: number, quantity = 1) => ({ item, quantity });
const kill = (mob: number, count: number) => ({ kind: 'kill', mob, count });
const talk = (npcId: number) => ({ kind: 'talk', npc: npcId });
const collect = (item: number, count: number) => ({ kind: 'collect', item, count });
const one = (...objectives: Record<string, unknown>[]) => ({ objectives });

/**
 * The test game: map 1 with a few NPCs around the start (the elder and the hunter give
 * quests; the others show under conditions), a slime, items, a knight job below the novice,
 * a switch, and quests that cover each kind of step, reward and rule.
 */
export function content(): Row[] {
  const tabs = SAMPLE_TABS.map((t): Row => [
    tabDefs,
    t.key === 'equipment' ? { ...t, start_slots: 4, expand_step: 2, max_slots: 6 } : t,
  ]);
  const item = (row: Record<string, unknown>): Row => [itemDefs, row];
  const quest = (row: Record<string, unknown>): Row => [
    questDefs,
    { name: `quests.test.q${row.id}`, summary: `quests.test.q${row.id}.summary`, ...row },
  ];
  const rows: Row[] = [
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [statDefs, { key: 'max_mp', kind: 'base', default_value: 50 }],
    [resourceDefs, { key: 'mp', max_stat: 'max_mp' }],
    [jobs, { id: NOVICE, tier: 0 }],
    [jobs, { id: KNIGHT, tier: 1, parent: NOVICE }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [weaponTypes, { key: 'sword', damage_max: 'a.stat(attack) + 10' }],
    ...SAMPLE_GRADES.map((g): Row => [grades, g]),
    ...tabs,
    ...SAMPLE_SLOTS.map((s): Row => [slotDefs, s]),
    [maps, { id: 1, width: 40, height: 30 }],
    [maps, { id: 2, width: 20, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, x: SPOT.x, y: SPOT.y }],
    item({ id: POTION, kind: 'consumable', max_stack: 100, value: 20 }),
    item({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      stats: [{ stat: 'attack', base: 17, variance: 5 }],
      value: 400,
    }),
    item({ id: PELT, kind: 'material', max_stack: 50, value: 8 }),
    item({ id: LETTER, kind: 'quest', bound_on_pickup: true, tradable: false, auctionable: false }),
    [mobDefs, { id: SLIME, hp: 10, exp: 0, wander_radius: 0, touch_damage: 0 }],
    [switchDefs, { id: SWITCH_OPEN, name: 'gate open', scope: 'player' }],
    [variableDefs, { id: VAR_FAME, name: 'fame', scope: 'player', initial: 5 }],
    npc(ELDER, ['quests']),
    npc(HUNTER, ['quests']),
    // Shows only once the knight quest is done, only with the switch, only from level 3.
    npc(SECRET, []),
    npc(GATEKEEPER, []),
    npc(VETERAN, []),
    npc(FAR, ['quests']),
    [placements, { id: 1, npc: ELDER, map: 1, x: 200, y: 200, facing: 'right' }],
    [placements, { id: 2, npc: HUNTER, map: 1, x: 240, y: 160, facing: 'down' }],
    [
      placements,
      {
        id: 3,
        npc: SECRET,
        map: 1,
        x: 280,
        y: 200,
        show_if: { condition: 'quests.state', params: { quest: Q_KNIGHT, state: 'complete' } },
      },
    ],
    [
      placements,
      {
        id: 4,
        npc: GATEKEEPER,
        map: 1,
        x: 240,
        y: 240,
        show_if: { condition: 'events.switch', params: { id: SWITCH_OPEN } },
      },
    ],
    [
      placements,
      {
        id: 5,
        npc: VETERAN,
        map: 1,
        x: 200,
        y: 240,
        show_if: { condition: 'characters.level', params: { min: 3 } },
      },
    ],
    [placements, { id: 6, npc: FAR, map: 1, x: 900, y: 700 }],
    [mapEvents, { id: SIGN, map: 1, x: 100, y: 100 }],
    [eventPages, { id: 1, event: SIGN, page: 1, trigger: 'none' }],
    [
      eventPages,
      {
        id: 2,
        event: SIGN,
        page: 2,
        trigger: 'none',
        conditions: {
          when: { condition: 'quests.state', params: { quest: Q_LEVER, state: 'going' } },
        },
      },
    ],
    [
      commonEvents,
      {
        id: COMMON_START_LEVER,
        name: 'start the lever quest',
        commands: [{ command: 'quests.start', params: { quest: Q_LEVER } }],
      },
    ],
    quest({
      id: Q_SLIMES,
      giver: ELDER,
      turn_in: ELDER,
      level: 1,
      steps: [one(kill(SLIME, 3))],
      rewards: { exp: 100, gold: 50, items: [stack(POTION, 2)] },
    }),
    quest({
      id: Q_PELTS,
      giver: HUNTER,
      turn_in: HUNTER,
      prerequisites: { quests: [Q_SLIMES] },
      steps: [one(collect(PELT, 3))],
      rewards: { items: [stack(SWORD)] },
    }),
    quest({
      id: Q_CHORES,
      giver: HUNTER,
      repeat: 'daily',
      steps: [one(talk(ELDER)), one({ kind: 'region', region: 'meadow' })],
      rewards: { gold: 10 },
    }),
    quest({
      id: Q_KNIGHT,
      giver: ELDER,
      turn_in: ELDER,
      steps: [one(talk(HUNTER))],
      rewards: { effects: [{ type: 'classes.set-job', params: { job: KNIGHT } }] },
    }),
    quest({
      id: Q_LEVER,
      turn_in: ELDER,
      steps: [one({ kind: 'event', key: 'lever' })],
      rewards: { gold: 5 },
    }),
    quest({
      id: Q_CHOICE,
      giver: ELDER,
      turn_in: ELDER,
      rewards: { choices: [stack(POTION, 5), stack(SWORD)] },
    }),
    quest({
      id: Q_LETTER,
      giver: ELDER,
      turn_in: ELDER,
      repeat: 'repeatable',
      start_items: [stack(LETTER)],
      quest_items: [LETTER],
      steps: [one(talk(HUNTER))],
      rewards: { gold: 7 },
    }),
    quest({
      id: Q_PARTY,
      giver: ELDER,
      turn_in: ELDER,
      party_share: true,
      steps: [one(kill(SLIME, 2))],
      rewards: { gold: 20 },
    }),
    quest({
      id: Q_BAGS,
      giver: ELDER,
      turn_in: ELDER,
      rewards: { gold: 1, items: [stack(SWORD, 6)] },
    }),
    quest({
      id: Q_TWO,
      giver: ELDER,
      turn_in: ELDER,
      steps: [one(kill(SLIME, 1), collect(PELT, 1)), one(talk(HUNTER))],
      rewards: { gold: 3 },
    }),
    quest({
      id: Q_FAR,
      giver: FAR,
      turn_in: FAR,
      steps: [one({ kind: 'event', key: 'x', point: { map: 1, x: 500, y: 300 } })],
    }),
    quest({
      id: Q_GATED,
      giver: ELDER,
      turn_in: ELDER,
      prerequisites: {
        min_level: 1,
        max_level: 50,
        jobs: [KNIGHT],
        item: stack(POTION),
        switch: SWITCH_OPEN,
        quests: [Q_KNIGHT],
      },
      rewards: { gold: 1 },
    }),
    quest({ id: Q_OFFER, giver: ELDER, turn_in: ELDER, steps: [one(talk(HUNTER))] }),
    quest({ id: Q_HERE, steps: [one({ kind: 'region', region: 'gate', map: 1 })] }),
    quest({ id: Q_ELSEWHERE, steps: [one({ kind: 'region', region: 'gate', map: 2 })] }),
    quest({
      id: Q_COLLECT_OWN,
      giver: ELDER,
      turn_in: ELDER,
      start_items: [stack(LETTER)],
      quest_items: [LETTER],
      steps: [one(collect(LETTER, 1))],
      rewards: { gold: 3 },
    }),
    quest({
      id: Q_STUCK,
      giver: ELDER,
      turn_in: ELDER,
      abandonable: false,
      steps: [one(talk(HUNTER))],
    }),
  ];
  for (const row of chunkRows(1, new MapGrid({ width: 40, height: 30, tileSize: 32 }))) {
    rows.push([mapChunks, row]);
  }
  for (const row of chunkRows(2, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    rows.push([mapChunks, row]);
  }
  return rows;
}

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

/** Starts a server with the test game published. */
export async function start(
  rows = content(),
  modules: ModuleDefinition[] = MODULES,
): Promise<TestServer> {
  await resetDatabase();
  // Many players sign up from one address.
  const open = { perSecond: 100, burst: 500 };
  const ts = testServer(modules, {
    routeRateLimits: {
      'POST /api/accounts/register': open,
      'POST /api/accounts/login': open,
      'POST /api/accounts/verify': open,
      'POST /api/characters': open,
      'POST /api/accounts/ticket': open,
    },
  });
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const result = await ts.server.content.publish({ author: 'test' });
  const errors = result.issues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    throw new Error(`the test game does not publish: ${JSON.stringify(errors)}`);
  }
  return ts;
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

export interface Player {
  client: GameClient;
  quests: QuestClient;
  npcs: NpcClient;
  characterId: number;
  id: number;
  entity: number;
  name: string;
}

/** A player in the world through a real client. */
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
  const log = new QuestClient(client);
  const seen = new NpcClient(client);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: made.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  await ticksUntil(ts, () => reach.quests.isLoaded(made.id), 'quests loaded');
  return {
    client,
    quests: log,
    npcs: seen,
    characterId: made.id,
    id: made.id,
    entity: entity!,
    name: made.name,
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

/** The refusal key a promise ends with, or 'no refusal'. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'no refusal';
  } catch (err) {
    const e = err as { code?: string; key?: string };
    return e.code ?? e.key ?? String(err);
  }
}
