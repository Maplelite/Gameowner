import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { TestServer } from '../../../tests/support/server.js';
import {
  ELDER,
  join,
  MODULES,
  Q_BAGS,
  reach,
  refusal,
  start,
  SWORD,
  ticksUntil,
} from './support.js';

/**
 * A game without the mail module: a reward that does not fit in the bag has nowhere to go,
 * so the hand-in is refused whole (no gold, no quest done), and works once there is room.
 */
let ts: TestServer;
const clients: GameClient[] = [];

beforeAll(async () => {
  ts = await start(
    undefined,
    MODULES.filter((m) => m.manifest.id !== 'mail'),
  );
}, 120_000);

afterAll(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

describe('a full bag with no mail', () => {
  it('refuses the hand-in whole and completes it once there is room', async () => {
    const p = await join(ts, 'bagger@example.com', clients);
    await reach.quests.start(p.id, Q_BAGS);
    // Fill the equipment tab (four slots in the test game).
    for (let i = 0; i < 4; i++) {
      await reach.inv.add(p.id, [{ item: SWORD }], { reason: 'test' });
    }
    expect(await refusal(reach.quests.complete(p.id, Q_BAGS, { npcDef: ELDER }))).toBe('bag_full');
    // Nothing was given, and the quest is still going.
    expect(await reach.chars.gold.balance(p.id)).toBe(0);
    expect(reach.quests.state(p.id, Q_BAGS)!.status).toBe('active');
    expect(await reach.inv.count(p.id, SWORD)).toBe(4);
    const [row] = await ts.server.db.query<{ status: string; completions: number }>(
      'SELECT status, completions FROM character_quests WHERE character_id = $1 AND quest_id = $2',
      [p.id, Q_BAGS],
    );
    expect(row).toMatchObject({ status: 'active', completions: 0 });
    // Room is made: the six swords need six slots, so take the four away and raise the tab.
    await reach.inv.remove(p.id, SWORD, 4, { reason: 'test' });
    await reach.inv.expand(p.id, 'equipment', 2, { reason: 'test' });
    await reach.quests.complete(p.id, Q_BAGS, { npcDef: ELDER });
    await ticksUntil(ts, () => reach.quests.state(p.id, Q_BAGS)!.status === 'complete', 'done');
    expect(await reach.chars.gold.balance(p.id)).toBe(1);
    expect(await reach.inv.count(p.id, SWORD)).toBe(6);
  });
});
