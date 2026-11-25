import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { itemDefs } from '@mmorpg/module-items';
import { questDefs } from '../src/content.js';
import type { TestServer } from '../../../tests/support/server.js';
import { content, ELDER, join, reach, start, ticksUntil, type Player } from './support.js';

/**
 * Another module's refusal reaches the player: a quest whose reward or start item is a
 * one-of-a-kind item the player already holds is refused with inventory's reason, in the
 * quest window, and the quest stays as it was.
 */
const RING = 9001;
const Q_RING = 9001; // the reward is the ring
const Q_CARRY = 9002; // the start item is the ring

let ts: TestServer;
const clients: GameClient[] = [];
let counter = 0;

beforeAll(async () => {
  ts = await start([
    ...content(),
    [itemDefs, { id: RING, kind: 'misc', max_stack: 1, one_of_a_kind: true }],
    [
      questDefs,
      {
        id: Q_RING,
        name: 'quests.test.ring',
        summary: 'quests.test.ring.summary',
        giver: ELDER,
        turn_in: ELDER,
        steps: [{ objectives: [{ kind: 'event', key: 'x' }] }],
        rewards: { items: [{ item: RING, quantity: 1 }] },
      },
    ],
    [
      questDefs,
      {
        id: Q_CARRY,
        name: 'quests.test.carry',
        summary: 'quests.test.carry.summary',
        giver: ELDER,
        turn_in: ELDER,
        start_items: [{ item: RING, quantity: 1 }],
        steps: [{ objectives: [{ kind: 'event', key: 'x' }] }],
      },
    ],
  ]);
}, 120_000);

afterAll(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

/** A new player in the world, holding the ring. */
async function holder(): Promise<Player> {
  const p = await join(ts, `qr${++counter}@example.com`, clients);
  await reach.inv.add(p.id, [{ item: RING }], { reason: 'test' });
  return p;
}

/** Speaks to the elder and presses its Quests button; waits for the offer window. */
async function open(p: Player) {
  const space = reach.world.spaceOf(p.entity)!.id;
  const entity = reach.npcs.npcsIn(space).find((e) => reach.npcs.npcOf(e)?.def.id === ELDER)!;
  p.quests.closeOffer();
  // Talks are rate limited (4 a second): ask again until the NPC answers.
  for (let tries = 0; p.npcs.talking !== entity; tries++) {
    if (tries > 40) throw new Error('the NPC never answered');
    p.npcs.talk(entity);
    for (let i = 0; i < 20 && p.npcs.talking !== entity; i++) {
      ts.server.runTick();
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  p.npcs.chooseRole(entity, 'quests');
  await ticksUntil(ts, () => p.quests.current.offer?.entity === entity, 'the offer came');
}

describe('a refusal from the bag', () => {
  it('tells the player why a hand-in is refused, and the quest stays going', async () => {
    const p = await holder();
    await reach.quests.start(p.id, Q_RING);
    await reach.quests.advance(p.id, Q_RING, 'x');
    await open(p);
    p.quests.turnIn(Q_RING);
    await ticksUntil(
      ts,
      () => p.quests.current.refused?.messageKey === 'inventory.error.unique_held',
      'refused',
    );
    expect(p.quests.current.refused?.params).toEqual({ item: String(RING) });
    expect(reach.quests.state(p.id, Q_RING)!.status).toBe('active');
    expect(await reach.inv.count(p.id, RING)).toBe(1);
  });

  it('tells the player why taking a quest is refused, and it is not taken', async () => {
    const p = await holder();
    await open(p);
    p.quests.accept(Q_CARRY);
    await ticksUntil(
      ts,
      () => p.quests.current.refused?.messageKey === 'inventory.error.unique_held',
      'refused',
    );
    expect(reach.quests.state(p.id, Q_CARRY)?.status).not.toBe('active');
    expect(await reach.inv.count(p.id, RING)).toBe(1);
  });
});
