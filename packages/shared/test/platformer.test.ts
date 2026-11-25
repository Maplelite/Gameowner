import { describe, expect, it } from 'vitest';
import {
  bodyAt,
  floorAt,
  groundBetween,
  ontoLane,
  starterPlatformerMap,
  STARTER_LEVEL_SPAWN,
  STARTER_MAP,
  STARTER_MAP_PIXELS,
  jumpArc,
  newBody,
  PLATFORMER_DEFAULTS,
  ropeNear,
  stepPlatformer,
  supportAt,
  surfaceAt,
  wallBetween,
  type Foothold,
  type PlatformerBody,
  type PlatformerInput,
  type PlatformerMap,
} from '../src/index.js';

const WALK: PlatformerInput = { moveX: 0, up: false, down: false, jump: false };
const RIGHT: PlatformerInput = { ...WALK, moveX: 1 };

/** A flat foothold from x1 to x2 at height z. */
function ledge(id: number, x1: number, x2: number, z: number, oneWay = false): Foothold {
  return { id, x1, z1: z, x2, z2: z, oneWay };
}

/** A wall at x, from z1 up to z2. */
function wall(id: number, x: number, z1: number, z2: number): Foothold {
  return { id, x1: x, z1, x2: x, z2, oneWay: false };
}

/** Runs frames of the same input; returns where the body ends and the highest it reached. */
function run(
  map: PlatformerMap,
  body: PlatformerBody,
  input: PlatformerInput,
  frames: number,
  dtMs = 16,
): { body: PlatformerBody; peak: number } {
  let b = body;
  let peak = body.z;
  for (let i = 0; i < frames; i++) {
    // A jump is a press: it is only asked for on the first frame of a run.
    b = stepPlatformer(map, b, i === 0 ? input : { ...input, jump: false }, dtMs);
    peak = Math.max(peak, b.z);
  }
  return { body: b, peak };
}

describe('footholds', () => {
  it('interpolates a sloped foothold and answers null off its ends', () => {
    const slope: Foothold = { id: 1, x1: 0, z1: 100, x2: 100, z2: 200, oneWay: false };
    expect(surfaceAt(slope, 0)).toBe(100);
    expect(surfaceAt(slope, 50)).toBe(150);
    expect(surfaceAt(slope, 100)).toBe(200);
    expect(surfaceAt(slope, 101)).toBeNull();
    expect(surfaceAt(slope, -1)).toBeNull();
  });

  it('lands on the highest surface a fall crossed, not one it started under', () => {
    const map: PlatformerMap = {
      width: 500,
      height: 400,
      footholds: [ledge(1, 0, 500, 50), ledge(2, 0, 500, 150), ledge(3, 0, 500, 250)],
      ropes: [],
    };
    expect(groundBetween(map, 10, 300, 200)?.z).toBe(250);
    expect(groundBetween(map, 10, 200, 100)?.z).toBe(150);
    expect(groundBetween(map, 10, 60, 40)?.z).toBe(50);
    // A body that never got above the lowest one falls past all of them.
    expect(groundBetween(map, 10, 40, 30)).toBeNull();
    // A fall that crossed only the foothold being dropped through catches nothing.
    expect(groundBetween(map, 10, 300, 200, 3)).toBeNull();
    expect(groundBetween(map, 10, 300, 100, 3)?.z).toBe(150);
  });

  it('finds what holds a body up, and nothing when it is in the air', () => {
    const map: PlatformerMap = {
      width: 500,
      height: 400,
      footholds: [ledge(1, 0, 500, 100)],
      ropes: [],
    };
    expect(supportAt(map, 50, 100)?.z).toBe(100);
    expect(supportAt(map, 50, 100.4)?.z).toBe(100);
    expect(supportAt(map, 50, 140)).toBeNull();
  });

  it('stops a walk at a wall and at the edge of the map', () => {
    const map: PlatformerMap = {
      width: 500,
      height: 400,
      footholds: [ledge(1, 0, 500, 100), wall(2, 300, 0, 200)],
      ropes: [],
    };
    expect(wallBetween(map, 290, 310, 100)).toBe(true);
    expect(wallBetween(map, 290, 295, 100)).toBe(false);
    // Above the wall's top the body walks over it.
    expect(wallBetween(map, 290, 310, 250)).toBe(false);
    expect(wallBetween(map, 495, 510, 100)).toBe(true);
  });

  it('finds a rope only beside it and along its length', () => {
    const map: PlatformerMap = {
      width: 500,
      height: 400,
      footholds: [],
      ropes: [{ id: 7, x: 100, z1: 0, z2: 300, kind: 'rope' }],
    };
    expect(ropeNear(map, 105, 150, 12)?.id).toBe(7);
    expect(ropeNear(map, 130, 150, 12)).toBeNull();
    expect(ropeNear(map, 100, 350, 12)).toBeNull();
  });
});

describe('platformer movement', () => {
  const ground = (): PlatformerMap => ({
    width: 800,
    height: 600,
    footholds: [ledge(1, 0, 800, 100)],
    ropes: [],
  });

  it('falls, lands on the ground and stays there', () => {
    const map = ground();
    const { body } = run(map, newBody(100, 300), WALK, 60);
    expect(body.z).toBe(100);
    expect(body.z).toBeGreaterThan(99);
    expect(body.grounded).toBe(true);
    expect(body.vz).toBe(0);
  });

  it('lands on the first surface it meets, not the lowest', () => {
    const map: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 50), ledge(2, 200, 400, 200)],
      ropes: [],
    };
    const { body } = run(map, newBody(300, 400), WALK, 90);
    expect(body.z).toBe(200);
    expect(body.grounded).toBe(true);
  });

  it('walks at its speed and stops at the edge of the map', () => {
    const map = ground();
    const start = bodyAt(map, 100, 100);
    const { body } = run(map, start, RIGHT, 10);
    expect(body.x).toBeCloseTo(100 + 150 * 0.16, 1);
    expect(body.grounded).toBe(true);
    const edge = run(map, bodyAt(map, 790, 100), RIGHT, 30).body;
    expect(edge.x).toBeGreaterThan(799);
    expect(edge.x).toBeLessThanOrEqual(800);
  });

  it('jumps about the arc it promises and comes back down', () => {
    const map = ground();
    const arc = jumpArc();
    const { body, peak } = run(map, bodyAt(map, 100, 100), { ...WALK, jump: true }, 60);
    expect(peak - 100).toBeGreaterThan(arc.height * 0.9);
    expect(peak - 100).toBeLessThan(arc.height * 1.05);
    expect(body.grounded).toBe(true);
    expect(body.z).toBe(100);
  });

  it('will not jump in mid-air', () => {
    const map = ground();
    const falling = { ...newBody(100, 400), vz: 0, grounded: false };
    const first = stepPlatformer(map, falling, { ...WALK, jump: true }, 16);
    expect(first.vz).toBeLessThan(0);
  });

  it('walks off a ledge and falls', () => {
    const map: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 200, 300), ledge(2, 0, 800, 50)],
      ropes: [],
    };
    const { body } = run(map, bodyAt(map, 180, 300), RIGHT, 90);
    expect(body.z).toBe(50);
    expect(body.grounded).toBe(true);
  });

  it('passes up through a one-way foothold and lands on it coming down', () => {
    const map: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 100), ledge(2, 0, 800, 200, true)],
      ropes: [],
    };
    const { body, peak } = run(map, bodyAt(map, 100, 100), { ...WALK, jump: true }, 90);
    expect(peak).toBeGreaterThan(200); // it went through on the way up
    expect(body.z).toBe(200); // and stopped on it on the way down
    expect(body.grounded).toBe(true);
  });

  it('drops through a one-way foothold with down and jump, but not a solid one', () => {
    const oneWay: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 100), ledge(2, 0, 800, 200, true)],
      ropes: [],
    };
    const dropped = run(oneWay, bodyAt(oneWay, 100, 200), { ...WALK, down: true, jump: true }, 120);
    expect(dropped.body.z).toBe(100);
    expect(dropped.body.grounded).toBe(true);

    const solid: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 100), ledge(2, 0, 800, 200)],
      ropes: [],
    };
    const stayed = run(solid, bodyAt(solid, 100, 200), { ...WALK, down: true, jump: true }, 120);
    // Down and jump is a jump on a solid foothold: it rises and lands back on the same one.
    expect(stayed.peak).toBeGreaterThan(200);
    expect(stayed.body.z).toBe(200);
    expect(stayed.body.grounded).toBe(true);
  });

  it('is stopped by a wall instead of walking through it', () => {
    const map: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 100), wall(2, 300, 0, 200)],
      ropes: [],
    };
    const { body } = run(map, bodyAt(map, 280, 100), RIGHT, 60);
    expect(body.x).toBeLessThanOrEqual(300);
    expect(body.grounded).toBe(true);
  });

  it('takes hold of a rope, climbs it, and lets go with a jump', () => {
    const map: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 100), ledge(2, 250, 400, 400)],
      ropes: [{ id: 9, x: 300, z1: 100, z2: 400, kind: 'rope' }],
    };
    const grabbed = stepPlatformer(map, bodyAt(map, 302, 100), { ...WALK, up: true }, 16);
    expect(grabbed.rope).toBe(9);
    expect(grabbed.x).toBe(300);
    expect(grabbed.grounded).toBe(false);

    const climbed = run(map, grabbed, { ...WALK, up: true }, 30).body;
    expect(climbed.rope).toBe(9);
    expect(climbed.z).toBeGreaterThan(100);

    const jumped = stepPlatformer(map, climbed, { ...WALK, jump: true }, 16);
    expect(jumped.rope).toBeNull();
    expect(jumped.vz).toBeGreaterThan(0);
  });

  it('climbs down a rope and stands on the ground under it', () => {
    const map: PlatformerMap = {
      width: 800,
      height: 600,
      footholds: [ledge(1, 0, 800, 100)],
      ropes: [{ id: 9, x: 300, z1: 100, z2: 400, kind: 'rope' }],
    };
    const held = { ...bodyAt(map, 300, 350), rope: 9, grounded: false };
    const partway = run(map, held, { ...WALK, down: true }, 30).body;
    expect(partway.rope).toBe(9);
    expect(partway.z).toBeLessThan(350);
    const down = run(map, held, { ...WALK, down: true }, 200).body;
    expect(down.z).toBe(100);
    expect(down.rope).toBeNull();
    expect(down.grounded).toBe(true);
  });
});

describe('the starter map', () => {
  it('is a map in its own right: a size in tiles, a spawn on its own ground, a drawn lane', () => {
    expect(STARTER_MAP.id).toBe(1);
    expect(STARTER_MAP.width).toBeGreaterThan(0);
    expect(STARTER_MAP.level.footholds.length).toBeGreaterThan(5);
    const map = starterPlatformerMap();
    // The lane lives in the map's pixels, and the physics is built in that space.
    expect(map.width).toBe(STARTER_MAP_PIXELS.width);
    expect(map.height).toBe(STARTER_MAP_PIXELS.height);
    // Its spawn is the map's, and a body stands there from the first frame.
    expect(STARTER_LEVEL_SPAWN).toBe(STARTER_MAP.spawn);
    expect(supportAt(map, STARTER_LEVEL_SPAWN.x, STARTER_LEVEL_SPAWN.z)?.z).toBe(
      STARTER_LEVEL_SPAWN.z,
    );
    expect(bodyAt(map, STARTER_LEVEL_SPAWN.x, STARTER_LEVEL_SPAWN.z).grounded).toBe(true);
  });

  it('puts its first ledge within one jump of the ground', () => {
    const map = starterPlatformerMap();
    const ground = floorAt(map, STARTER_LEVEL_SPAWN.x)!;
    const ledge = map.footholds.find((f) => f.id === 6)!;
    const reach = jumpArc().height;
    expect(ledge.z1 - ground).toBeLessThanOrEqual(reach);
    expect(ledge.z1 - ground).toBeGreaterThan(reach * 0.8);
  });

  it('is traversable: a jump from the ground lands on the ledge', () => {
    const map = starterPlatformerMap();
    const ledge = map.footholds.find((f) => f.id === 6)!;
    let body = bodyAt(map, ledge.x1 - 30, floorAt(map, ledge.x1 - 30)!);
    for (let frame = 0; frame < 40; frame++) {
      body = stepPlatformer(
        map,
        body,
        { moveX: 1, up: false, down: false, jump: frame === 0 },
        16,
        PLATFORMER_DEFAULTS,
      );
    }
    expect(body.z).toBe(ledge.z1);
    expect(body.grounded).toBe(true);
  });

  it('has one of everything the physics does: a plate, a slope, a wall and both climbs', () => {
    const map = starterPlatformerMap();
    expect(map.footholds.some((f) => f.oneWay)).toBe(true);
    expect(map.footholds.some((f) => f.x1 !== f.x2 && f.z1 !== f.z2 && f.x1 !== f.x2)).toBe(true);
    const wall = map.footholds.find((f) => f.x1 === f.x2)!;
    expect(wallBetween(map, wall.x1 - 10, wall.x1 + 10, (wall.z1 + wall.z2) / 2)).toBe(true);
    expect(wallBetween(map, wall.x1 - 10, wall.x1 + 10, wall.z2 + 100)).toBe(false);
    expect(map.ropes.some((r) => r.kind === 'rope')).toBe(true);
    expect(map.ropes.some((r) => r.kind === 'ladder')).toBe(true);
    for (const rope of map.ropes) {
      expect(ropeNear(map, rope.x + 2, (rope.z1 + rope.z2) / 2, 12)?.id).toBe(rope.id);
    }
  });
});

describe('the lane a body lives in', () => {
  const level: PlatformerMap = {
    width: 600,
    height: 400,
    ropes: [],
    footholds: [
      { id: 1, x1: 0, z1: 100, x2: 600, z2: 100, oneWay: false },
      { id: 2, x1: 200, z1: 300, x2: 400, z2: 300, oneWay: false },
    ],
  };

  it('finds the lowest surface at x, and none where the lane has a pit', () => {
    // A ledge is not the floor: a body under the lane comes back on the ground, not on it.
    expect(floorAt(level, 300)).toBe(100);
    expect(floorAt(level, 100)).toBe(100);
    expect(floorAt({ ...level, footholds: [level.footholds[1]!] }, 100)).toBeNull();
  });

  it('stands a body under the lane on its floor, and leaves its depth as it is', () => {
    expect(ontoLane(level, 300, 42, 0)).toEqual({ y: 42, z: 100 });
    // Already above the floor: untouched.
    expect(ontoLane(level, 300, 42, 350)).toEqual({ y: 42, z: 350 });
    // In a pit, nothing to stand on.
    expect(ontoLane({ ...level, footholds: [] }, 300, 7, -40)).toEqual({ y: 7, z: -40 });
  });
});
