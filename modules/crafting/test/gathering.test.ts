import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { TestServer } from '../../../tests/support/server.js';
import {
  GEM,
  JUNK,
  join,
  MINING,
  NODE,
  ORE,
  reach,
  refusal,
  SPOT,
  start,
  START,
  ticksUntil,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const give = (p: Player, item: number, quantity = 1) =>
  reach.inv.add(p.characterId, [{ item, quantity }], { reason: 'test' });
const have = (p: Player, item: number) => reach.inv.count(p.characterId, item);
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);
const gather = (p: Player, request: string, placement: number) =>
  reach.crafting.gather(p.characterId, request, placement);
const noGrace = () => ts.server.settings.set('sessions', { reconnectGraceSeconds: 0 });

async function eventually(cond: () => Promise<boolean>, ms = 8000): Promise<void> {
  const end = performance.now() + ms;
  while (!(await cond())) {
    if (performance.now() > end) throw new Error('timed out');
    ts.server.runTick();
    await pause(20);
  }
}

/** A player on the map with its nodes told. */
async function miner(email = 'ana@example.com'): Promise<Player> {
  const p = await join(ts, email, clients);
  await ticksUntil(ts, () => p.craft.current.nodes.length > 0, 'the nodes');
  return p;
}

describe('gathering nodes (B6.10)', () => {
  it('tells the player the nodes of the map, and which one is in reach', async () => {
    ts = await start();
    const p = await miner();
    const nodes = p.craft.current.nodes;
    expect(nodes.map((n) => n.id)).toEqual([SPOT.near, SPOT.second, SPOT.far, SPOT.gold]);
    expect(nodes[0]).toMatchObject({
      node: NODE.copper,
      item: ORE,
      profession: MINING,
      ready: true,
      radius: 40,
    });
    // The nearest node in range wins; the far one is out of range.
    expect(p.craft.nodeNear(START.x, START.y)?.id).toBe(SPOT.near);
    expect(p.craft.nodeNear(245, 201)?.id).toBe(SPOT.gold);
    expect(p.craft.nodeNear(600, 600)).toBeUndefined();
  });

  it('gives the node’s items and a profession point, and the node is empty after', async () => {
    ts = await start();
    const p = await miner();
    const done = await gather(p, 'a', SPOT.near);
    expect(done).toMatchObject({
      kind: 'gathered',
      subject: NODE.copper,
      results: [{ item: ORE, quantity: 3 }],
      profession: MINING,
    });
    expect(await have(p, ORE)).toBe(3);
    const lines = await reach.inv.ledger.of(`character:${p.characterId}`, 50);
    expect(lines.filter((l) => l.reason === 'gather')).toHaveLength(1);
    expect(await refusal(gather(p, 'b', SPOT.near))).toBe('empty_node');
    expect(await have(p, ORE)).toBe(3);
    // Another node of the same kind is its own.
    expect((await gather(p, 'c', SPOT.second)).kind).toBe('gathered');
    expect(await have(p, ORE)).toBe(6);
    await ticksUntil(
      ts,
      () => p.craft.current.nodes.find((n) => n.id === SPOT.near)?.ready === false,
      'the node empties on the map',
    );
  });

  it('comes back after its time, and the client hears it', async () => {
    ts = await start();
    const p = await miner();
    await gather(p, 'a', SPOT.near);
    expect(await refusal(gather(p, 'b', SPOT.near))).toBe('empty_node');
    const ready = () => p.craft.current.nodes.find((n) => n.id === SPOT.near)?.ready;
    await ticksUntil(ts, () => ready() === false, 'the node empties');
    await ticksUntil(ts, () => ready() === true, 'the node refills');
    expect((await gather(p, 'c', SPOT.near)).kind).toBe('gathered');
    expect(await have(p, ORE)).toBe(6);
  }, 15_000);

  it('a node that was empty at a restart is still empty, until its time', async () => {
    ts = await start();
    const p = await miner();
    await gather(p, 'a', SPOT.near);
    await row(`UPDATE crafting_node_state SET respawn_at = now() - interval '1 second'`);
    expect((await gather(p, 'b', SPOT.near)).kind).toBe('gathered');
    expect(await have(p, ORE)).toBe(6);
  });

  it('refuses a node that is out of reach, unknown, or needs a higher level', async () => {
    ts = await start();
    const p = await miner();
    expect(await refusal(gather(p, 'a', SPOT.far))).toBe('too_far');
    expect(await refusal(gather(p, 'b', 999))).toBe('no_node');
    expect(await refusal(gather(p, 'c', SPOT.gold))).toBe('level_too_low');
    expect(await have(p, ORE)).toBe(0);
    expect(await have(p, GEM)).toBe(0);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
    expect(await row('SELECT * FROM crafting_requests')).toEqual([]);
    await reach.crafting.setLevel(p.characterId, MINING, 2);
    expect((await gather(p, 'd', SPOT.gold)).results).toEqual([{ item: GEM, quantity: 1 }]);
  });

  it('levels the profession from use, which opens the better node', async () => {
    ts = await start();
    const p = await miner();
    // Level 1 to 2 takes two points; each gather is worth one.
    expect((await gather(p, 'a', SPOT.near)).levelUp).toBe(0);
    expect((await gather(p, 'b', SPOT.second)).levelUp).toBe(2);
    expect((await gather(p, 'c', SPOT.gold)).kind).toBe('gathered');
  });

  it('serves one player at a time', async () => {
    ts = await start();
    const a = await miner('ana@example.com');
    const b = await miner('bob@example.com');
    const first = gather(a, 'a', SPOT.near);
    await ticksUntil(ts, () => a.craft.current.work?.kind === 'gather', 'a is gathering');
    expect(await refusal(gather(b, 'b', SPOT.near))).toBe('node_busy');
    expect((await first).kind).toBe('gathered');
    expect(await refusal(gather(b, 'c', SPOT.near))).toBe('empty_node');
    expect(await have(a, ORE)).toBe(3);
    expect(await have(b, ORE)).toBe(0);
  });

  it('two players at once on one ready node: one gets it', async () => {
    ts = await start();
    const a = await miner('ana@example.com');
    const b = await miner('bob@example.com');
    const results = await Promise.allSettled([
      gather(a, 'a', SPOT.near),
      gather(b, 'b', SPOT.near),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await have(a, ORE)) + (await have(b, ORE))).toBe(3);
  });

  it('a full bag keeps the node full and gives nothing', async () => {
    ts = await start();
    const p = await miner();
    for (let i = 0; i < 4; i++) await give(p, JUNK);
    expect(await refusal(gather(p, 'a', SPOT.near))).toMatch(/full|no_room|tab/);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
    expect(await row('SELECT * FROM crafting_progress')).toEqual([]);
    expect(p.craft.current.nodes.find((n) => n.id === SPOT.near)?.ready).toBe(true);
    await reach.inv.remove(p.characterId, JUNK, 1, { reason: 'test' });
    expect((await gather(p, 'a', SPOT.near)).kind).toBe('gathered');
    expect(await have(p, ORE)).toBe(3);
  });

  it('a player who leaves mid-gather gets nothing and the node stays full', async () => {
    ts = await start();
    await noGrace();
    const p = await miner();
    const pending = refusal(gather(p, 'a', SPOT.near));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    p.client.close();
    expect(await pending).toBe('cancelled');
    await eventually(async () => !reach.crafting.isWorking(p.characterId));
    expect(await have(p, ORE)).toBe(0);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
    expect(await row('SELECT * FROM crafting_requests')).toEqual([]);
  });

  it('a player who walks away mid-gather gets nothing and the node stays full', async () => {
    ts = await start();
    const p = await miner();
    const pending = refusal(gather(p, 'a', SPOT.near));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    reach.world.moveTo(p.entity, reach.world.field(1).id, { x: 900, y: 700 });
    expect(await pending).toBe('too_far');
    expect(await have(p, ORE)).toBe(0);
    expect(await row('SELECT * FROM crafting_node_state')).toEqual([]);
  });

  it('the Stop button ends a gather with nothing taken', async () => {
    ts = await start();
    const p = await miner();
    const pending = refusal(gather(p, 'a', SPOT.near));
    await ticksUntil(ts, () => p.craft.current.work !== null, 'started');
    p.craft.cancel();
    await ticksUntil(ts, () => !reach.crafting.isWorking(p.characterId), 'stopped');
    expect(await pending).toBe('cancelled');
    expect(await have(p, ORE)).toBe(0);
  });

  it('gathers through the client’s button with no window open', async () => {
    ts = await start();
    const p = await miner();
    expect(p.craft.gather(SPOT.near)).toBe(true);
    await ticksUntil(ts, () => p.craft.current.done !== null, 'done');
    expect(p.craft.current.done).toMatchObject({
      kind: 'gathered',
      results: [{ item: ORE, quantity: 3 }],
    });
    expect(p.craft.current.work).toBeNull();
  });

  it('a request id applies once', async () => {
    ts = await start();
    const p = await miner();
    const first = await gather(p, 'same', SPOT.near);
    expect(first.repeated).toBe(false);
    expect((await gather(p, 'same', SPOT.near)).repeated).toBe(true);
    expect(await have(p, ORE)).toBe(3);
  });
});
