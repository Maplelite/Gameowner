import { vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  z,
  type ContentRow,
  type ContentTypeDef,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import npcs, { npcDefs, placements, type NpcsApi } from '../src/index.js';
import {
  closedMessage,
  closeMessage,
  dialogueMessage,
  npcInfo,
  npcSay,
  refusedMessage,
  roleMessage,
  talkMessage,
  type DialogueView,
  type NpcInfo,
  type NpcSayView,
} from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

type Interacted = NonNullable<(typeof standardEvents.npcInteracted)['__payload']>;

/** What the probe reaches on the server, and what it heard. */
export interface Reach {
  npcs: NpcsApi;
  world: WorldApi;
  movement: MovementApi;
  combat: CombatApi;
  /** Every `npc.interacted`. */
  interacted: Interacted[];
  /** Characters the `probe.knows` condition holds for (the hidden NPC's `show_if`). */
  knows: Set<number>;
  /** What the `probe.quests` marker provider says, by character. */
  markers: Map<number, 'available' | 'ready'>;
  /** Characters whose bank window npcs closed (the role's `closed`). */
  closedWindows: number[];
  /** The mobs module's spawn, when a test game loads it (B7.1b: monsters meet guards). */
  mobs:
    | {
        spawn(
          spaceId: string,
          mob: number,
          at: { x: number; y: number },
          o?: object,
        ): number | undefined;
      }
    | undefined;
  /** Characters the outlaw check `probe` calls outlaws (B8.2b will register the real one). */
  outlaws: Set<number>;
  /** The side each character has, for the stand-in `factions.side` condition. */
  sides: Map<number, number>;
}

export const reach: Reach = {
  npcs: undefined as never,
  world: undefined as never,
  movement: undefined as never,
  combat: undefined as never,
  interacted: [],
  knows: new Set(),
  markers: new Map(),
  closedWindows: [],
  mobs: undefined,
  outlaws: new Set(),
  sides: new Map(),
};

/**
 * A module that offers services through NPCs, as inventory, shops and quests do: the `bank`
 * role (a button, with a `vault` parameter), the `guard` role (a tag, no button), the
 * condition `probe.knows` and a marker provider. It declares what it calls.
 */
export const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      npcs: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      combat: '^0.1.0',
      characters: '^0.1.0',
    },
    optional: { mobs: '^0.1.0' },
  },
  register(c) {
    c.conditions.register({
      name: 'probe.knows',
      params: z.object({}),
      check: (_e, _p, context) => reach.knows.has(context.data?.characterId as number),
    });
    // Stands in for factions' condition, which npcs reads without naming the module.
    c.conditions.register({
      name: 'factions.side',
      params: z.object({ faction: z.number() }),
      check: (_e, p, context) => reach.sides.get(context.data?.characterId as number) === p.faction,
    });
    c.events.on(standardEvents.npcInteracted, (e) => void reach.interacted.push(e));
    c.strings.register({ 'probe.role.bank': 'Bank', 'probe.role.guard': 'Guard' });
  },
  start(c) {
    reach.npcs = c.modules.api<NpcsApi>('npcs')!;
    reach.world = c.modules.api<WorldApi>('core-world')!;
    reach.movement = c.modules.api<MovementApi>('movement')!;
    reach.combat = c.modules.api<CombatApi>('combat')!;
    reach.mobs = c.modules.api<NonNullable<Reach['mobs']>>('mobs');
    undo.push(
      reach.npcs.fighting.outlaws.register('probe', (id) => reach.outlaws.has(id)),
      reach.npcs.roles.register({
        role: 'bank',
        module: 'probe',
        label: 'probe.role.bank',
        params: z.object({ vault: z.string().min(1) }).strict(),
        closed: (characterId) => void reach.closedWindows.push(characterId),
      }),
      reach.npcs.roles.register({
        role: 'guard',
        module: 'probe',
        label: 'probe.role.guard',
        button: false,
      }),
      reach.npcs.markers.register('probe.quests', (viewer) =>
        reach.markers.get(viewer.characterId),
      ),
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
  npcs,
  probe,
];

/** NPC and placement ids of the test game. */
export const KEEPER = 1;
export const WANDERER = 2;
export const SECRET = 3;
export const KEEPER_SPOT = { x: 200, y: 200 };
export const WANDER_SPOT = { x: 600, y: 400 };
export const WANDER_RADIUS = 64;

const SKIN = 'body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light';

type Row = [ContentTypeDef, Record<string, unknown>];

/**
 * The test game: map 1 (40 by 30 tiles of 32 pixels, open) with a keeper facing left that
 * offers the bank, the guard tag, storage and the post (no module offers those two here), a
 * wanderer and a
 * hidden NPC; map 2 with another keeper. Players start at (240, 200), right of the keeper.
 */
export function content(): Row[] {
  const rows: Row[] = [
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [resourceDefs, { key: 'hp', max_stat: 'max_hp' }],
    [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
    [maps, { id: 1, width: 40, height: 30 }],
    [maps, { id: 2, width: 20, height: 20 }],
    [startingKits, { key: 'default', map_id: 1, x: 240, y: 200 }],
    [
      npcDefs,
      {
        id: KEEPER,
        name: 'npcs.name.keeper',
        sprite: SKIN,
        greeting: 'npcs.greeting.keeper',
        roles: [
          { role: 'bank', params: { vault: 'gold' } },
          { role: 'guard' },
          { role: 'storage' },
          { role: 'post' },
        ],
        marker: 'talk',
      },
    ],
    [
      npcDefs,
      {
        id: WANDERER,
        name: 'npcs.name.wanderer',
        sprite: 'sheet:slime',
        greeting: 'npcs.greeting.wanderer',
        speed: 80,
      },
    ],
    [npcDefs, { id: SECRET, name: 'npcs.name.secret', greeting: 'npcs.greeting.secret' }],
    [placements, { id: 1, npc: KEEPER, map: 1, ...KEEPER_SPOT, facing: 'left' }],
    [
      placements,
      {
        id: 2,
        npc: WANDERER,
        map: 1,
        ...WANDER_SPOT,
        wander_radius: WANDER_RADIUS,
        movement: 'wander',
      },
    ],
    [
      placements,
      { id: 3, npc: SECRET, map: 1, x: 200, y: 260, show_if: { condition: 'probe.knows' } },
    ],
    [placements, { id: 4, npc: KEEPER, map: 2, x: 100, y: 100 }],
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
export async function start(
  rows = content(),
  modules: ModuleDefinition[] = MODULES,
): Promise<TestServer> {
  await resetDatabase();
  reach.outlaws.clear();
  reach.sides.clear();
  reach.interacted.length = 0;
  reach.closedWindows.length = 0;
  reach.knows.clear();
  reach.markers.clear();
  const ts = testServer(modules);
  await ts.server.start();
  for (const [def, row] of rows) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  return ts;
}

/** Wall-clock time the tests move by hand: NPCs' walks and holds read Date.now. */
export const clock = {
  now: 0,
  freeze(): void {
    clock.now = Date.now() + 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  },
};

/** What one player's client heard. */
export interface Heard {
  info: NpcInfo[];
  dialogues: DialogueView[];
  closed: number[];
  refused: { entity: number; messageKey: string }[];
  /** The lines NPCs said over their heads (their chat balloons). */
  says: NpcSayView[];
}

export interface Player {
  client: GameClient;
  characterId: number;
  entity: number;
  heard: Heard;
  talk(npc: number): void;
  role(npc: number, role: string): void;
  close(npc: number): void;
}

/** A player entering the world through a client (needed to talk: its connection's view). */
export async function join(ts: TestServer, email: string, clients: GameClient[]): Promise<Player> {
  const mocked = vi.isMockFunction(Date.now);
  if (mocked) vi.mocked(Date.now).mockRestore();
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  if (mocked) vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  const client = new GameClient();
  clients.push(client);
  const heard: Heard = { info: [], dialogues: [], closed: [], refused: [], says: [] };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(npcInfo, (m) => void heard.info.push(m));
  client.on(dialogueMessage, (m) => void heard.dialogues.push(m));
  client.on(closedMessage, (m) => void heard.closed.push(m.entity));
  client.on(refusedMessage, (m) => void heard.refused.push(m));
  client.on(npcSay, (m) => void heard.says.push(m));
  client.register(enterWorld, talkMessage, roleMessage, closeMessage);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await ticksUntil(ts, () => entity !== undefined, 'entered');
  const send = <T>(def: { name: string }, payload: T) => {
    client.send(def as never, payload as never);
    client.flush();
  };
  return {
    client,
    characterId: character.id,
    entity: entity!,
    heard,
    talk: (npc) => send(talkMessage, { entity: npc }),
    role: (npc, role) => send(roleMessage, { entity: npc, role }),
    close: (npc) => send(closeMessage, { entity: npc }),
  };
}

/** Runs ticks (moving the frozen clock 50 ms each, when frozen) until the condition holds. */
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

/** A few real ticks, with time for messages to arrive. */
export async function settle(ts: TestServer, n = 3) {
  for (let i = 0; i < n; i++) {
    if (vi.isMockFunction(Date.now)) clock.now += 50;
    ts.server.runTick();
    await new Promise((r) => setTimeout(r, 15));
  }
}
