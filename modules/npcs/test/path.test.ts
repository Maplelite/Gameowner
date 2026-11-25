import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { MapGrid } from '@mmorpg/sdk';
import { chunkRows, mapChunks } from '@mmorpg/module-core-world';
import { npcDefs, placements } from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import { clock, content, join, reach, settle, start, ticksUntil, type Player } from './support.js';

/**
 * Movement choices (stand, wander, path) and the path walk: points in order in loop and
 * back-and-forth mode with their waits, the stop and turn when spoken to, and the publish
 * refusal for a blocked point.
 */

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const WALKER = 10;
const LOOP = 20;
const BOUNCE = 21;
const STILL = 22;
/** Points of the loop path: the wait is at the second one. */
const POINTS = [
  { x: 400, y: 500, wait_ms: 0 },
  { x: 400, y: 580, wait_ms: 1000 },
  { x: 300, y: 580, wait_ms: 0 },
];
const BOUNCE_POINTS = POINTS.map((p) => ({ ...p, y: p.y + 200 }));

function rows() {
  return [
    ...content(),
    [
      npcDefs,
      { id: WALKER, name: 'npcs.name.walker', greeting: 'npcs.greeting.walker', speed: 80 },
    ],
    [placements, { id: LOOP, npc: WALKER, map: 1, x: 300, y: 500, movement: 'path', path: POINTS }],
    [
      placements,
      {
        id: BOUNCE,
        npc: WALKER,
        map: 1,
        x: 300,
        y: 700,
        movement: 'path',
        path_mode: 'back_and_forth',
        path: BOUNCE_POINTS,
      },
    ],
    // Movement stand wins over a radius left in the row.
    [
      placements,
      { id: STILL, npc: WALKER, map: 1, x: 800, y: 300, movement: 'stand', wander_radius: 64 },
    ],
  ] as ReturnType<typeof content>;
}

async function setup(): Promise<Player> {
  ts = await start(rows());
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  clock.freeze();
  const p = await join(ts, 'ana@example.com', clients);
  await ticksUntil(ts, () => reach.npcs.npcsIn(reach.world.field(1).id).length >= 6, 'the NPCs');
  return p;
}

function walker(placement: number): number {
  const found = reach.npcs
    .npcsIn(reach.world.field(1).id)
    .find((e) => reach.npcs.npcOf(e)?.placement.id === placement);
  if (found === undefined) throw new Error(`placement ${placement} is not there`);
  return found;
}

const at = (e: number) => {
  const p = reach.world.position(e)!;
  return { x: p.x, y: p.y };
};

/** Runs 50 ms ticks, noting when the NPC reaches each point and how long it stays. */
function walkRecord(e: number, points: { x: number; y: number }[], ticks: number) {
  const visits: { point: number; from: number; to: number }[] = [];
  for (let i = 0; i < ticks; i++) {
    clock.now += 50;
    ts.server.runTick();
    const p = at(e);
    const near = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) <= 2);
    const last = visits[visits.length - 1];
    if (near < 0) continue;
    if (last && last.point === near && last.to >= clock.now - 50) last.to = clock.now;
    else visits.push({ point: near, from: clock.now, to: clock.now });
  }
  return visits;
}

describe('a placement that stands still', () => {
  it('stays put with a radius left in the row, and one with no path stands too', async () => {
    await setup();
    const still = walker(STILL);
    const spot = at(still);
    expect(spot).toEqual({ x: 800, y: 300 });
    for (let i = 0; i < 400; i++) {
      clock.now += 50;
      ts.server.runTick();
    }
    expect(at(still)).toEqual(spot);
  });
});

describe('a path walk', () => {
  it('walks the points in order and loops, waiting where the point says', async () => {
    await setup();
    const e = walker(LOOP);
    const visits = walkRecord(e, POINTS, 700);
    expect(visits.slice(0, 7).map((v) => v.point)).toEqual([0, 1, 2, 0, 1, 2, 0]);
    // The wait is at point 2 (index 1): a second there; the others only pass.
    expect(visits[1]!.to - visits[1]!.from).toBeGreaterThanOrEqual(950);
    expect(visits[0]!.to - visits[0]!.from).toBeLessThan(200);
    expect(visits[2]!.to - visits[2]!.from).toBeLessThan(200);
  });

  it('goes back and forth over its points', async () => {
    await setup();
    const e = walker(BOUNCE);
    const visits = walkRecord(e, BOUNCE_POINTS, 700);
    expect(visits.slice(0, 7).map((v) => v.point)).toEqual([0, 1, 2, 1, 0, 1, 2]);
    expect(visits[1]!.to - visits[1]!.from).toBeGreaterThanOrEqual(950);
  });

  it('stops and turns to a player who talks to it, and walks on to the same point after', async () => {
    const p = await setup();
    const e = walker(LOOP);
    // Walk until it is on its way from point 1 to point 2 (below it, so the player stands under).
    await ticksUntil(ts, () => at(e).x === 400 && at(e).y > 500 && at(e).y < 560, 'on the way');
    const here = at(e);
    reach.movement.teleport(p.entity, here.x + 40, here.y);
    await settle(ts, 2);
    p.talk(e);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    const held = at(e);
    // It faces the player (right of it).
    expect(reach.movement.mover(e)!.facing).toBe(3);
    for (let i = 0; i < 100; i++) {
      clock.now += 50;
      ts.server.runTick();
    }
    expect(at(e)).toEqual(held);
    p.close(e);
    await ticksUntil(ts, () => reach.npcs.talkingTo(p.characterId) === undefined, 'closed');
    // It carries on to the point it was walking to (index 1), then on round the path.
    const visits = walkRecord(e, POINTS, 300);
    expect(visits.slice(0, 3).map((v) => v.point)).toEqual([1, 2, 0]);
  });
});

describe('a blocked path point', () => {
  it('is refused at publish with the point named', async () => {
    const grid = new MapGrid({ width: 40, height: 30, tileSize: 32 });
    // A solid block of cells around (500, 500).
    for (let cy = 29; cy <= 33; cy++)
      for (let cx = 29; cx <= 33; cx++) grid.setSolidCell(cx, cy, true);
    const list = rows().filter(([d]) => d !== mapChunks) as ReturnType<typeof content>;
    for (const row of chunkRows(1, grid)) list.push([mapChunks, row] as never);
    list.push([
      placements,
      {
        id: 30,
        npc: WALKER,
        map: 1,
        x: 100,
        y: 100,
        movement: 'path',
        path: [
          { x: 100, y: 200 },
          { x: 500, y: 500 },
        ],
      },
    ] as never);
    ts = await start(list);
    const result = await ts.server.content.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error');
    expect(errors.map((i) => i.message)).toEqual([
      'path point 2 (500, 500) is blocked: the NPC cannot stand there',
    ]);
  });

  it('is refused when the movement is path and there are no points', async () => {
    const list = rows();
    list.push([
      placements,
      { id: 31, npc: WALKER, map: 1, x: 100, y: 100, movement: 'path' },
    ] as never);
    ts = await start(list);
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([
      'movement is path but the path has no points',
    ]);
  });
});

describe('older placements', () => {
  it('read as wander with a radius above 0 and stand with none', () => {
    const upgrade = placements.migrations![2]!;
    expect(upgrade({ wander_radius: 64 })).toMatchObject({ movement: 'wander', path: [] });
    expect(upgrade({ wander_radius: 0 })).toMatchObject({
      movement: 'stand',
      idle_animation: 'stand',
      path_mode: 'loop',
    });
  });
});
