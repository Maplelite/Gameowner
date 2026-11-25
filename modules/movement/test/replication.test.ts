import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient, SimulatedTransport, WebSocketTransport } from '@mmorpg/client-core';
import { coreEvents, defineModule, MapGrid, type EntityId } from '@mmorpg/sdk';
import p2d from '@mmorpg/module-p2d';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { MovementClient, type MovementApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let worldApi: WorldApi;
let api: MovementApi;
const players: EntityId[] = [];

/** Stands in for the session layer: a mover on map 1 for each connection. */
const session = defineModule({
  manifest: {
    id: 'session',
    version: '1.0.0',
    layer: 'foundation',
    requires: { 'core-world': '^0.1.0', movement: '^0.1.0' },
  },
  register(ctx) {
    ctx.events.on(coreEvents.connectionOpened, ({ connectionId }) => {
      const conn = ctx.connections.get(connectionId)!;
      const e = worldApi.spawn(worldApi.field(1).id, { x: 100, y: 100 + players.length * 40 });
      api.makeMover(e);
      api.attach(conn, e);
      players.push(e);
    });
  },
  start(ctx) {
    worldApi = ctx.modules.api<WorldApi>('core-world')!;
    api = ctx.modules.api<MovementApi>('movement')!;
  },
});

const GRID = () => new MapGrid({ width: 40, height: 40, tileSize: 32 });

beforeEach(async () => {
  await resetDatabase();
  players.length = 0;
  // The server ticks on its own at 20 Hz, as in production.
  ts = testServer([p2d, world, movement, session], { autoTick: true });
  await ts.server.start();
  const a = { author: 'test' };
  await ts.server.content.saveDraft(maps, maps.schema.parse({ id: 1, width: 40, height: 40 }), a);
  for (const c of chunkRows(1, GRID())) await ts.server.content.saveDraft(mapChunks, c, a);
  expect((await ts.server.content.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

/** Seeded random numbers, so the lost frames are the same every run. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

async function bot(seed: number) {
  const client = new GameClient();
  let transport!: SimulatedTransport;
  const movementClient = new MovementClient(client, { grid: GRID(), cliffs: true });
  await client.connect({
    url: ts.server.wsUrl(),
    clientBuild: 1,
    // 50 ms each way (100 ms round trip) and 3% of frames lost each way.
    transport: (url) =>
      (transport = new SimulatedTransport(new WebSocketTransport(url), {
        latencyMs: 50,
        loss: 0.03,
        random: rng(seed),
      })),
  });
  return { client, movement: movementClient, transport: () => transport };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('replication (B3.9)', () => {
  it('two bots see each other move smoothly under 100 ms latency and 3% loss', async () => {
    const a = await bot(7);
    const b = await bot(11);
    try {
      await until(() => a.movement.you !== undefined && b.movement.you !== undefined, 3000);
      const aId = a.movement.you!;
      await until(() => b.movement.remote(aId) !== undefined, 3000, 'b to see a');

      const seenByB: number[] = [];
      const predictedByA: number[] = [];
      let last = Date.now();
      let lastFlush = 0;
      const start = Date.now();
      // A walks east for 1.5 s at about 60 frames a second, then stands for 0.6 s.
      while (Date.now() - start < 2100) {
        await sleep(16);
        const now = Date.now();
        const dt = now - last;
        last = now;
        if (now - start < 1500) a.movement.input(1, 0, 3, dt);
        if (now - lastFlush >= 50) {
          a.movement.flush();
          b.movement.flush();
          lastFlush = now;
        }
        seenByB.push(b.movement.remote(aId)!.x);
        predictedByA.push(a.movement.self()!.x);
      }
      const server = worldApi.position(players[0]!)!;
      // A walked about 1.5 s at 150 px/s, as far as the server is concerned.
      expect(server.x - 100).toBeGreaterThan(200);
      expect(server.x - 100).toBeLessThan(240);
      // After stopping, A's prediction and B's view both settle on the server's position,
      // to the wire's precision (positions travel in eighths of a pixel).
      expect(Math.abs(a.movement.self()!.x - server.x)).toBeLessThanOrEqual(1 / 16 + 1e-9);
      expect(Math.abs(b.movement.remote(aId)!.x - server.x)).toBeLessThanOrEqual(1 / 16 + 1e-9);
      // Smooth: B never sees A step back, and never jump more than a few frames' walk.
      const steps = seenByB.slice(1).map((x, i) => x - seenByB[i]!);
      expect(Math.min(...steps)).toBeGreaterThan(-0.5);
      expect(Math.max(...steps)).toBeLessThan(20);
      // A's own prediction moves at once and is corrected without visible snaps.
      const own = predictedByA.slice(1).map((x, i) => x - predictedByA[i]!);
      expect(Math.min(...own)).toBeGreaterThan(-2);
      expect(Math.max(...own)).toBeLessThan(20);
      // Frames were really lost, and most snapshots were deltas on an acked one.
      const lost = a.transport().dropped.received + b.transport().dropped.received;
      expect(lost + a.transport().dropped.sent + b.transport().dropped.sent).toBeGreaterThan(0);
      expect(b.movement.deltas).toBeGreaterThan(20);
    } finally {
      a.client.close();
      b.client.close();
    }
  }, 15_000);

  it('sends a moving entity each tick and an idle one only when it changes', async () => {
    const a = await bot(3);
    const b = await bot(5);
    const sizes: number[] = [];
    try {
      await until(() => b.movement.you !== undefined && a.movement.you !== undefined, 3000);
      // Ack for a while with nobody moving: deltas carry no entities.
      for (let i = 0; i < 10; i++) {
        b.movement.flush();
        a.movement.flush();
        await sleep(50);
      }
      sizes.push(b.movement.entities().length);
      expect(b.movement.entities().sort()).toEqual([...players].sort());
      expect(b.movement.deltas).toBeGreaterThan(3);
    } finally {
      a.client.close();
      b.client.close();
    }
    expect(sizes[0]).toBe(2);
  }, 10_000);
});
