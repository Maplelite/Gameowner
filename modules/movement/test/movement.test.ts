import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { coreEvents, defineModule, MapGrid, type Connection, type EntityId } from '@mmorpg/sdk';
import p2d from '@mmorpg/module-p2d';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { moveInput, type MoveCommand, type MovementApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let worldApi: WorldApi;
let api: MovementApi;
const players = new Map<string, EntityId>();

/** Stands in for the session layer (B3.10): a mover on map 1 for each connection. */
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
      const e = worldApi.spawn(worldApi.field(1).id, { x: 100, y: 100 });
      api.makeMover(e);
      api.attach(conn, e);
      players.set(connectionId, e);
    });
  },
  start(ctx) {
    worldApi = ctx.modules.api<WorldApi>('core-world')!;
    api = ctx.modules.api<MovementApi>('movement')!;
  },
});

/**
 * Map 1, 30x30 tiles: a solid wall down collision column 20 (x 320 to 336), and a plateau
 * 64 high from tile 15 east on rows 10 to 29, with three rows of stairs up to it.
 */
function grid(): MapGrid {
  const g = new MapGrid({ width: 30, height: 30, tileSize: 32 });
  for (let cy = 0; cy < 16; cy++) g.setSolidCell(20, cy, true);
  for (let y = 10; y < 30; y++) for (let x = 15; x < 30; x++) g.setHeight(x, y, 64);
  for (let y = 14; y < 17; y++) {
    for (let x = 13; x < 15; x++) {
      g.setRamp(x, y, true);
      g.setHeight(x, y, 21 + (x - 13) * 22);
    }
  }
  return g;
}

beforeEach(async () => {
  await resetDatabase();
  players.clear();
  ts = testServer([p2d, world, movement, session], { maxViolations: 5 });
  await ts.server.start();
  const a = { author: 'test' };
  await ts.server.content.saveDraft(maps, maps.schema.parse({ id: 1, width: 30, height: 30 }), a);
  for (const c of chunkRows(1, grid())) await ts.server.content.saveDraft(mapChunks, c, a);
  expect((await ts.server.content.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

/** A connection-shaped object for driving input without a socket. */
function fakeConnection(): Connection & { violations: string[] } {
  const violations: string[] = [];
  return {
    id: `fake-${Math.random()}`,
    session: { id: 's', accountId: null, characterId: null, roles: [], worldId: 1, channelId: 1 },
    remoteAddress: 'test',
    send: () => {},
    close: () => {},
    flag: () => {},
    reportViolation: (what) => void violations.push(what),
    view: null,
    data: new Map(),
    violations,
  };
}

let seq = 0;
const cmds = (n: number, moveX: number, moveY: number, dtMs = 50): MoveCommand[] =>
  Array.from({ length: n }, () => ({
    seq: ++seq,
    moveX,
    moveY,
    dtMs,
    facing: 3,
    actions: 0,
    jump: 0,
    up: 0,
    down: 0,
  }));

/** One frame with the jump pressed. */
const jump = (dtMs = 50): MoveCommand => ({
  seq: ++seq,
  moveX: 0,
  moveY: 0,
  dtMs,
  facing: 3,
  actions: 0,
  jump: 1,
  up: 0,
  down: 0,
});

function mover(at: { x: number; y: number }) {
  const e = worldApi.spawn(worldApi.field(1).id, at);
  api.makeMover(e);
  const conn = fakeConnection();
  api.attach(conn, e);
  return { e, conn };
}

const tick = (t: number) => ts.server.scheduler.runTick(t);

describe('server movement', () => {
  it('moves at the server speed whatever the client claims, and acks the input', () => {
    const { e, conn } = mover({ x: 100, y: 100 });
    // 10 frames of 50 ms (half a second) with a vector 5 times too long: 75 px east.
    api.receive(conn, cmds(10, 5, 0));
    tick(1000);
    expect(worldApi.position(e)!.x).toBeCloseTo(175, 5);
    expect(api.mover(e)!.seq).toBe(seq);
    expect(api.mover(e)!.facing).toBe(3);
    expect(conn.violations).toEqual([]);
  });

  it('refuses input time the client has not earned: a speed hack', () => {
    const { e, conn } = mover({ x: 100, y: 100 });
    // Three seconds of input sent at once, in two messages as a client sends its unacked
    // input; only the slack (500 ms) and the time that really passed can be spent.
    const input = cmds(60, 1, 0);
    api.receive(conn, input.slice(0, 30));
    api.receive(conn, input.slice(30));
    tick(1000);
    const x = worldApi.position(e)!.x;
    expect(x - 100).toBeLessThanOrEqual(150 * 0.6);
    expect(x - 100).toBeGreaterThanOrEqual(150 * 0.5 - 1);
    // One violation per message, not one per refused command.
    expect(conn.violations).toEqual([
      'movement: input faster than real time',
      'movement: input faster than real time',
    ]);
    // Replayed or old sequence numbers do nothing.
    api.receive(conn, [
      { seq: 1, moveX: 1, moveY: 0, dtMs: 50, facing: 0, actions: 0, jump: 0, up: 0, down: 0 },
    ]);
    tick(1050);
    expect(worldApi.position(e)!.x).toBe(x);
  });

  it('never counts honest lag as a violation: resent commands and a catch-up after a stall', () => {
    // A phone on a slow link resends every unacked command: on a 120 Hz screen with 300 ms of
    // lag that is about 40 commands a message, most of them repeats (owner, 13 November 2026:
    // "Disconnected: invalid network traffic" after less than a minute of play).
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    try {
      const { e, conn } = mover({ x: 100, y: 100 });
      const frames = cmds(40, 1, 0, 8);
      for (let i = 0; i < 10; i++) {
        vi.setSystemTime(Date.now() + 50);
        // The window slides by six new frames a message, the rest resent.
        api.receive(conn, frames.slice(Math.max(0, i * 6 - 34), i * 6 + 6));
      }
      expect(conn.violations).toEqual([]);
      // Then the network stalls 1.5 s and 30 messages of input arrive together.
      vi.setSystemTime(Date.now() + 1500);
      const stalled = cmds(180, 1, 0, 8);
      for (let i = 0; i < 30; i++) api.receive(conn, stalled.slice(0, (i + 1) * 6));
      expect(conn.violations).toEqual([]);
      tick(Date.now());
      expect(worldApi.position(e)!.x).toBeGreaterThan(100);
      // The ack covers the refused input too, so the client does not send it again.
      expect(api.mover(e)!.seq).toBe(stalled.at(-1)!.seq);
      vi.setSystemTime(Date.now() + 50);
      api.receive(conn, stalled);
      expect(conn.violations).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a client that keeps claiming more time than passes gets a violation per message', () => {
    vi.useFakeTimers({ now: 2_000_000, toFake: ['Date'] });
    try {
      const { conn } = mover({ x: 100, y: 100 });
      // Twice real time, message after message (50 ms apart, 250 ms of input each).
      for (let i = 0; i < 20; i++) {
        vi.setSystemTime(Date.now() + 50);
        api.receive(conn, cmds(5, 1, 0, 50));
      }
      expect(conn.violations.length).toBeGreaterThanOrEqual(15);
      expect(new Set(conn.violations)).toEqual(new Set(['movement: input faster than real time']));
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads at most maxCommands commands of one message, the newest (B3.1b)', () => {
    const { e, conn } = mover({ x: 100, y: 100 });
    // Thousands of zero-length commands would all queue; only the newest 32 are read.
    const input = cmds(4000, 1, 0, 0);
    api.receive(conn, input);
    expect(conn.violations).toEqual(['movement: too many commands']);
    expect(api.mover(e)!.queue.map((c) => c.seq)).toEqual(input.slice(-32).map((c) => c.seq));
  });

  it('walks a side view: a wall stops it, a ledge drops it, a jump carries it up', () => {
    const spaceId = worldApi.field(1).id;
    api.setPlatformerMap(spaceId, {
      width: 800,
      height: 400,
      footholds: [
        { id: 1, x1: 0, z1: 0, x2: 400, z2: 0, oneWay: false },
        { id: 2, x1: 0, z1: 100, x2: 100, z2: 100, oneWay: false },
        { id: 3, x1: 200, z1: 0, x2: 200, z2: 60, oneWay: false },
      ],
      ropes: [],
    });

    // A wall at x = 200 stops the walk.
    const wall = mover({ x: 150, y: 100 });
    api.setSpeed(wall.e, 400);
    api.receive(wall.conn, cmds(5, 1, 0));
    tick(1000);
    expect(worldApi.position(wall.e)!.x).toBeLessThanOrEqual(200);

    // Standing on the ledge (z 100), walking past its east end (x 100) drops to the ground.
    const ledge = mover({ x: 90, y: 100 });
    const body = api.mover(ledge.e)!;
    api.setSpeed(ledge.e, 400);
    body.body = { ...body.body, z: 100, vz: 0, grounded: true };
    api.receive(ledge.conn, cmds(3, 1, 0)); // 150 ms: 60 px east, off the end
    tick(2000);
    for (let i = 0; i < 12; i++) tick(2050 + i * 50);
    expect(worldApi.position(ledge.e)!.z).toBe(0);

    // A jump from the ground under the ledge lands on it: gravity owns z now.
    const hopper = mover({ x: 50, y: 100 });
    tick(4000); // settle on the ground first, so the jump is allowed
    api.receive(hopper.conn, [jump()]);
    for (let i = 0; i < 20; i++) tick(4050 + i * 50);
    expect(worldApi.position(hopper.e)!.z).toBe(100);
  });

  it('walks an entity sideways through the platformer: monsters walk the lane with it', () => {
    const spaceId = worldApi.field(1).id;
    api.setPlatformerMap(spaceId, {
      width: 800,
      height: 400,
      footholds: [
        { id: 1, x1: 0, z1: 0, x2: 800, z2: 0, oneWay: false },
        { id: 2, x1: 400, z1: 0, x2: 400, z2: 60, oneWay: false },
      ],
      ropes: [],
    });
    const walker = mover({ x: 200, y: 100 });
    api.setSpeed(walker.e, 200);
    // 200 px/s for the time 150 px takes: it goes the whole way.
    const free = api.walk(walker.e, 150);
    expect(free.x).toBeGreaterThan(340);
    expect(free.x).toBeLessThan(360);
    expect(free.blocked).toBe(false);
    // Into the wall at x 400: it stops at it, and says it was stopped.
    const walled = api.walk(walker.e, 200);
    expect(walled.x).toBeLessThanOrEqual(400);
    expect(walled.blocked).toBe(true);
    expect(worldApi.position(walker.e)!.x).toBeCloseTo(walled.x, 5);
    // It never leaves the lane's depth: walking moves x, not y.
    expect(worldApi.position(walker.e)!.y).toBe(100);
  });

  it('walks on the lane stored on the map, not on the starter level', async () => {
    const a = { author: 'test' };
    // A map of its own, painted in the side view: one floor 500 px up.
    await ts.server.content.saveDraft(
      maps,
      maps.schema.parse({
        id: 2,
        width: 30,
        height: 30,
        level: {
          footholds: [{ id: 1, x1: 0, z1: 500, x2: 960, z2: 500, oneWay: false }],
          ropes: [],
        },
      }),
      a,
    );
    expect((await ts.server.content.publish(a)).issues).toEqual([]);
    const space = worldApi.field(2).id;
    const map = api.platformerMap(space);
    expect(map.footholds).toHaveLength(1);
    expect(map.footholds[0]!.z1).toBe(500);
    expect([map.width, map.height]).toEqual([960, 960]);
    // A body put on the map stands on that floor, not on the starter level's ground.
    const e = worldApi.spawn(space, { x: 100, y: 100 });
    api.makeMover(e);
    expect(worldApi.position(e)!.z).toBe(500);
  });

  it('puts a body spawned under the lane on its floor, and never lets it sink', () => {
    const spaceId = worldApi.field(1).id;
    api.setPlatformerMap(spaceId, {
      width: 800,
      height: 600,
      footholds: [{ id: 1, x1: 0, z1: 320, x2: 800, z2: 320, oneWay: false }],
      ropes: [],
    });
    // A spawn written for a top-down map: its feet at the tile's height, under the lane.
    const spawned = mover({ x: 200, y: 300 });
    expect(worldApi.position(spawned.e)!.z).toBe(320);
    expect(worldApi.position(spawned.e)!.y).toBe(300);
    // Gravity keeps it there, and walking never takes it under the lane either.
    api.setSpeed(spawned.e, 200);
    api.receive(spawned.conn, cmds(5, 1, 0));
    tick(1000);
    expect(worldApi.position(spawned.e)!.z).toBe(320);
    const went = api.walk(spawned.e, 100);
    expect(went.x).toBeGreaterThan(200);
    expect(worldApi.position(spawned.e)!.z).toBe(320);
  });

  it('keeps 250 ms of positions and rewinds between ticks', () => {
    const { e, conn } = mover({ x: 100, y: 100 });
    // Ten ticks of 50 ms (the input the slack allows at once), 7.5 px each: after tick k,
    // at 1000 + 50k ms, the mover is at 100 + 7.5 (k + 1).
    for (let k = 0; k < 10; k++) {
      api.receive(conn, cmds(1, 1, 0));
      tick(1000 + k * 50);
    }
    expect(worldApi.position(e)!.x).toBeCloseTo(175, 5);
    expect(api.rewind(e, 0)!.x).toBeCloseTo(175, 5);
    expect(api.rewind(e, 100)!.x).toBeCloseTo(160, 5);
    expect(api.rewind(e, 125)!.x).toBeCloseTo(156.25, 5);
    expect(api.rewind(e, 250)!.x).toBeCloseTo(137.5, 5);
    // Further back than the history: as far as it goes.
    expect(api.rewind(e, 1000)!.x).toBeCloseTo(137.5, 5);
    // A teleport starts a new history.
    api.teleport(e, 500, 500);
    expect(api.rewind(e, 100)).toMatchObject({ x: 500, y: 500 });
  });

  it('moves with collision for dashes and knockback', () => {
    const { e } = mover({ x: 250, y: 100 });
    expect(api.tryMove(e, 200, 0)).toMatchObject({ blocked: true });
    expect(worldApi.position(e)!.x).toBeLessThanOrEqual(312);
    // An entity that is not a mover moves at the size it is given (combat's hit size).
    const rock = worldApi.spawn(worldApi.field(1).id, { x: 250, y: 150 });
    expect(api.tryMove(rock, 200, 0, 12)).toMatchObject({ blocked: true });
    expect(worldApi.position(rock)!.x).toBeLessThanOrEqual(320 - 12);
    expect(worldApi.position(rock)!.x).toBeGreaterThan(300);
    // A mover keeps its own size whatever it is given.
    const { e: small } = mover({ x: 250, y: 200 });
    api.tryMove(small, 200, 0, 30);
    expect(worldApi.position(small)!.x).toBeGreaterThan(320 - 12);
  });
});

describe('over the network', () => {
  it('moves a client that sends input, and disconnects one that keeps cheating', async () => {
    const honest = new GameClient();
    const cheat = new GameClient();
    try {
      await honest.connect({ url: ts.server.wsUrl(), clientBuild: 1 });
      await cheat.connect({ url: ts.server.wsUrl(), clientBuild: 1 });
      await until(() => players.size === 2);
      const [honestEntity, cheatEntity] = [...players.values()];
      honest.send(moveInput, { ack: 0, commands: cmds(4, 1, 0) });
      honest.flush();
      // Message after message of three seconds of input each: one violation per message,
      // then disconnected.
      const closed = new Promise<unknown>((resolve) => cheat.onClose((reason) => resolve(reason)));
      for (let i = 0; i < 30; i++) {
        cheat.send(moveInput, { ack: 0, commands: cmds(30, 1, 0, 100) });
        cheat.flush();
        await new Promise((r) => setTimeout(r, 10));
      }
      await new Promise((r) => setTimeout(r, 100));
      tick(Date.now());
      expect(worldApi.position(honestEntity!)!.x).toBeCloseTo(100 + 30, 5);
      expect(await closed).toBe('protocol_violation');
      expect(worldApi.position(cheatEntity!)!.x - 100).toBeLessThan(150 * 0.7);
    } finally {
      honest.close();
      cheat.close();
    }
  });
});
