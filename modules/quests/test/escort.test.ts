import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { standardEvents } from '@mmorpg/sdk';
import { npcDefs } from '@mmorpg/module-npcs';
import { NpcClient } from '@mmorpg/module-npcs/client';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { QuestClient } from '../src/client.js';
import { questDefs } from '../src/content.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  character,
  content,
  ELDER,
  HUNTER,
  join,
  reach,
  SPOT,
  start,
  ticksUntil,
  type Player,
} from './support.js';

/**
 * Escort objectives (B7.1b): a quest step asks the player to bring an NPC to a place. The NPC
 * appears beside the player when the step starts; the step is done when it reaches the goal
 * alive, and the quest fails when it dies or is left behind.
 */

let ts: TestServer;
const clients: GameClient[] = [];
let counter = 0;

const WARD = 20; // an NPC that follows its player
const STONE = 21; // an NPC with no Escort section
const Q_ESCORT = 20; // escort the ward to (520, 200), hand in to the elder
const Q_THEN = 21; // escort the ward, then talk to the hunter
const GOAL = { map: 1, x: 520, y: 200 };

const escort = {
  mode: 'follow',
  speed: 160,
  follow_distance: 50,
  leave_distance: 400,
  left_behind_ms: 1500,
  hp: 100,
  defense: 0,
};

function rows() {
  return [
    ...content(),
    [npcDefs, { id: WARD, name: 'quests.test.ward', sprite: 'sheet:slime', escort }],
    [npcDefs, { id: STONE, name: 'quests.test.stone', sprite: 'sheet:slime' }],
    [
      questDefs,
      {
        id: Q_ESCORT,
        name: 'quests.test.q20',
        giver: ELDER,
        turn_in: ELDER,
        steps: [{ objectives: [{ kind: 'escort', npc: WARD, point: GOAL, radius: 40 }] }],
        rewards: { gold: 30 },
      },
    ],
    [
      questDefs,
      {
        id: Q_THEN,
        name: 'quests.test.q21',
        steps: [
          { objectives: [{ kind: 'escort', npc: WARD, point: GOAL, radius: 40 }] },
          { objectives: [{ kind: 'talk', npc: HUNTER }] },
        ],
      },
    ],
  ] as Parameters<typeof start>[0];
}

beforeEach(async () => {
  ts = await start(rows());
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const key = (quest: number, step = 0) => `quests:${quest}:${step}:0`;
const escortsOf = (p: { characterId: number }) => reach.npcs.escorts.of(p.characterId);
const at = (e: number) => {
  const p = reach.world.position(e)!;
  return { x: p.x, y: p.y };
};
const gap = (a: number, b: number) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y);
const nobody = (suffix = '') => `ward${++counter}${suffix}@example.com`;

async function player(): Promise<Player> {
  const p = await join(ts, nobody(), clients);
  reach.movement.teleport(p.entity, SPOT.x, SPOT.y);
  return p;
}

/** A character that was made before, back in the world through a new connection. */
async function comeBack(made: { id: number; cookie: string; name: string }): Promise<Player> {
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
  await ticksUntil(ts, () => entity !== undefined, 'back in the world');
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

const state = (p: Player, quest: number, want: Parameters<typeof reach.quests.inState>[2]) =>
  reach.quests.inState(p.id, quest, want);

describe('an escort step', () => {
  it('starts the escort beside the player and points the arrow at the goal', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_ESCORT);
    const [ward] = escortsOf(p);
    expect(ward!.run.key).toBe(key(Q_ESCORT));
    expect(reach.npcs.npcOf(ward!.entity)!.def.id).toBe(WARD);
    expect(gap(ward!.entity, p.entity)).toBeLessThan(60);
    // The arrow points at the goal, not at the giver.
    expect(reach.quests.pointerOf(p.id)).toMatchObject({ show: true, quest: Q_ESCORT, ...GOAL });
    // The log words the objective with the NPC's name.
    const view = reach.quests.logOf(p.id).quests.find((q) => q.id === Q_ESCORT)!;
    expect(view.steps[0]!.objectives[0]).toMatchObject({ target: WARD, current: 0, count: 1 });
  });

  it('is done when the escort reaches the goal alive: the quest is ready to hand in, and pays', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_ESCORT);
    expect(state(p, Q_ESCORT, 'active')).toBe(true);
    reach.movement.teleport(p.entity, GOAL.x, GOAL.y);
    await ticksUntil(ts, () => state(p, Q_ESCORT, 'ready'), 'the quest to be ready');
    await reach.quests.idle(p.id);
    // Only the escort that arrived is counted, and it goes after a moment.
    await ticksUntil(ts, () => escortsOf(p).length === 0, 'the escort to go');
    expect(await reach.chars.gold.balance(p.id)).toBe(0);
    await reach.quests.complete(p.id, Q_ESCORT, { npcDef: ELDER });
    expect(state(p, Q_ESCORT, 'complete')).toBe(true);
    expect(await reach.chars.gold.balance(p.id)).toBe(30);
  });

  it('goes on to the next step, and the escort is not started again', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_THEN);
    expect(escortsOf(p).map((e) => e.run.key)).toEqual([key(Q_THEN)]);
    reach.movement.teleport(p.entity, GOAL.x, GOAL.y);
    await ticksUntil(
      ts,
      () => state(p, Q_THEN, 'active') && reach.quests.state(p.id, Q_THEN)!.step === 1,
      'step 2',
    );
    await ticksUntil(ts, () => escortsOf(p).length === 0, 'the escort to go');
    await reach.quests.idle(p.id);
    expect(escortsOf(p)).toHaveLength(0);
    await reach.quests.talked(p.id, HUNTER);
    await reach.quests.idle(p.id);
    expect(state(p, Q_THEN, 'complete')).toBe(true);
  });

  it('fails the quest when the escort dies, and the quest can be taken again', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_ESCORT);
    const [ward] = escortsOf(p);
    reach.combat.damage(ward!.entity, 9999, { source: null, kind: 'true' });
    await ticksUntil(ts, () => state(p, Q_ESCORT, 'failed'), 'the quest to fail');
    await reach.quests.idle(p.id);
    expect(state(p, Q_ESCORT, 'active')).toBe(false);
    await ticksUntil(ts, () => escortsOf(p).length === 0, 'the body to go');
    // The elder offers it again; taking it brings a new escort.
    await reach.quests.start(p.id, Q_ESCORT);
    expect(state(p, Q_ESCORT, 'active')).toBe(true);
    expect(escortsOf(p)).toHaveLength(1);
  });

  it('fails the quest when the escort is left behind', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_ESCORT);
    const [ward] = escortsOf(p);
    // The player is out of reach of a walker: here a ward that cannot follow (far, other map).
    reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    await ticksUntil(ts, () => state(p, Q_ESCORT, 'failed'), 'the quest to fail');
    expect(reach.npcs.npcOf(ward!.entity)).toBeUndefined();
  });

  it('keeps the quest and brings the escort back when the player leaves the world and returns', async () => {
    const made = await character(ts, nobody());
    const first = await comeBack(made);
    await reach.quests.start(first.id, Q_ESCORT);
    expect(escortsOf(first)).toHaveLength(1);
    // Someone else stays on the map, so it is awake.
    await player();
    let left = false;
    reach.ctx.events.on(standardEvents.characterLeftWorld, (e) => {
      if (e.characterId === made.id) left = true;
    });
    first.client.close();
    await ticksUntil(ts, () => left && escortsOf(first).length === 0, 'the escort to go');
    // No failure and no event: the escort just went.
    const back = await comeBack(made);
    await ticksUntil(ts, () => escortsOf(back).length === 1, 'the escort to come back');
    expect(gap(escortsOf(back)[0]!.entity, back.entity)).toBeLessThan(80);
    // The quest is still at its step: the same one, not started over.
    expect(state(back, Q_ESCORT, 'active')).toBe(true);
    expect(reach.quests.state(back.id, Q_ESCORT)!.step).toBe(0);
  });

  it('sends the escort away when the quest is given up', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_ESCORT);
    expect(escortsOf(p)).toHaveLength(1);
    await reach.quests.abandon(p.id, Q_ESCORT);
    expect(escortsOf(p)).toHaveLength(0);
  });

  it('does not count an escort someone else brings', async () => {
    const a = await player();
    const b = await player();
    reach.movement.teleport(b.entity, 900, 700);
    await reach.quests.start(a.id, Q_ESCORT);
    reach.movement.teleport(b.entity, GOAL.x, GOAL.y);
    await ticksUntil(ts, () => true, 'a tick');
    // b has no such quest and brings nothing; a's escort has not moved to the goal.
    expect(state(a, Q_ESCORT, 'ready')).toBe(false);
    expect(escortsOf(b)).toHaveLength(0);
  });
});

describe('publishing escort quests', () => {
  it('refuses an escort objective whose NPC has no Escort section, or that has no goal', async () => {
    const c = ts.server.content;
    const bad = (id: number, objective: Record<string, unknown>) =>
      c.saveDraft(
        questDefs,
        questDefs.schema.parse({ id, name: `bad${id}`, steps: [{ objectives: [objective] }] }),
        { author: 'test' },
      );
    await bad(30, { kind: 'escort', npc: STONE, point: GOAL });
    await bad(31, { kind: 'escort', npc: WARD });
    await bad(32, { kind: 'escort', point: GOAL });
    await bad(33, { kind: 'escort', npc: WARD, point: { ...GOAL, map: 99 } });
    const result = await c.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error');
    const text = (n: number) => errors.filter((e) => e.key === String(n)).map((e) => e.message);
    expect(text(30).join()).toMatch(/no Escort section/);
    expect(text(31).join()).toMatch(/needs a goal point/);
    expect(text(32).join()).toMatch(/needs an npc/);
    expect(text(33).join()).toMatch(/goal map 99 does not exist/);
    // The good ones stay clean.
    expect(errors.filter((e) => ['20', '21'].includes(String(e.key)))).toEqual([]);
  });
});
