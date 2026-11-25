import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bodyAt, STARTER_LEVEL_SPAWN, starterPlatformerMap, supportAt } from '@mmorpg/shared';
import {
  cellOf,
  FOURSEASONS_ATLAS,
  FOURSEASONS_CELLS,
  laneArt,
  PLATFORMER_CAMERA,
  PlatformerCamera,
  SideMapView,
} from '../src/index.js';

/**
 * The side view: the camera that looks at the lane from low down, and the map drawn as the
 * cross-section a body walks in front of. The level is the starter map, so the numbers here
 * are its own.
 */

const level = starterPlatformerMap();

describe('the platformer camera', () => {
  it('looks at the lane from low down, with the map’s two-tile lane', () => {
    const camera = new PlatformerCamera();
    expect(camera.platformer.pitch).toBe(12);
    expect(camera.platformer.pitch).toBeLessThan(PLATFORMER_CAMERA.fov);
    expect(camera.lane).toBe(64);
    expect(camera.settings.pitch).toBe(12);
  });

  it('puts the feet low in the frame and the head above them', () => {
    const camera = new PlatformerCamera();
    camera.setAspect(960, 600);
    camera.snapToBody({ x: 600, y: 32 }, STARTER_LEVEL_SPAWN.z);
    const feet = camera.project({ x: 600, y: 32 }, STARTER_LEVEL_SPAWN.z);
    const head = camera.project({ x: 600, y: 32 }, STARTER_LEVEL_SPAWN.z + 64);
    // Below the middle of the screen, and the body up from there.
    expect(feet.y).toBeLessThan(0);
    expect(head.y).toBeGreaterThan(feet.y);
    expect(Math.abs(feet.x)).toBeLessThan(0.05);
  });

  it('leads the view the way the body runs, and settles where it looks', () => {
    const camera = new PlatformerCamera();
    camera.snapToBody({ x: 400, y: 32 }, 320);
    camera.followBody({ x: 400, y: 32 }, 320, 200);
    expect(camera.goal.x).toBeCloseTo(400 + 200 * PLATFORMER_CAMERA.lead, 6);
    // The look target sits above the feet by lookUp.
    expect(camera.goal.z - 320).toBeCloseTo(PLATFORMER_CAMERA.lookUp, 6);
  });

  it('catches up smoothly instead of jumping to the body', () => {
    const camera = new PlatformerCamera();
    camera.snapToBody({ x: 0, y: 0 }, 320);
    camera.followBody({ x: 500, y: 0 }, 320, 0);
    camera.update(1 / 60);
    expect(camera.focus.x).toBeGreaterThan(0);
    expect(camera.focus.x).toBeLessThan(500);
  });
});

describe('the side-view map', () => {
  it('draws one face a tile across for every foothold, and the wall', () => {
    const view = new SideMapView(level, null);
    // A face a tile across for every floor the map draws, and one for each wall.
    const tiles = (px: number) => Math.ceil(px / 32);
    const floors = level.footholds.filter((f) => f.x1 !== f.x2);
    const walls = level.footholds.filter((f) => f.x1 === f.x2);
    expect(view.quads.front).toBe(floors.reduce((n, f) => n + tiles(Math.abs(f.x2 - f.x1)), 0));
    expect(view.quads.walls).toBe(walls.length);
    // The lane's back edge, a shade darker, for depth.
    expect(view.quads.back).toBe(view.quads.front);
    view.dispose();
  });

  it('puts a platform’s face at its surface height, over the lane’s depth', () => {
    const view = new SideMapView(level, null);
    const heights: number[] = [];
    view.group.traverse((o) => {
      if (!(o instanceof Object) || !('isMesh' in o)) return;
      const mesh = o as { geometry?: { getAttribute(name: string): { array: Float32Array } } };
      const position = mesh.geometry?.getAttribute('position');
      if (!position) return;
      for (let i = 2; i < position.array.length; i += 3) heights.push(position.array[i]!);
    });
    expect(heights.length).toBeGreaterThan(0);
    // The highest edge of the level is the map's highest foothold; the plate above the
    // ground is a platform's surface, and its face is drawn there.
    expect(Math.max(...heights)).toBe(Math.max(...level.footholds.flatMap((f) => [f.z1, f.z2])));
    const plate = level.footholds.find((f) => f.oneWay)!;
    expect(heights.filter((z) => z === plate.z1).length).toBeGreaterThan(0);
    view.dispose();
  });

  it('scrolls the background slower than the level', () => {
    const view = new SideMapView(level, null, {
      background: [
        { color: 0x88aacc, parallax: 0.2, distance: 400 },
        { color: 0x557799, parallax: 0, distance: 800 },
      ],
    });
    const far = view.backgroundMesh!;
    // Behind the lane, never in front of it: the ground must be drawn over the sky.
    expect(far.position.y).toBeGreaterThan(0);
    view.update(600, 320);
    const before = far.position.x;
    view.update(1000, 320);
    // A fifth of the move: 400 px of level takes the far hill 80 px.
    expect(far.position.x - before).toBeCloseTo(400 * 0.2, 6);
    view.dispose();
  });

  it('keeps the lane’s front at the body’s depth when art is drawn', () => {
    const view = new SideMapView(level, null, { lane: 64, back: false });
    expect(view.quads.back).toBe(0);
    expect(view.lane).toBe(64);
    view.dispose();
  });

  it('draws the map’s tiles along its footholds, and a body stands on the tile it is drawn on', () => {
    const art = laneArt({ texture: new THREE.Texture(), ...FOURSEASONS_ATLAS }, FOURSEASONS_CELLS);
    const view = new SideMapView(level, art);
    expect(view.edges.length).toBeGreaterThan(0);
    for (const edge of view.edges) {
      // A body put on the tile's top-left corner stands on the drawn surface, not beside it
      // and not inside it: the picture and the physics are the same ground.
      const body = bodyAt(level, edge.x, edge.z);
      expect(body.grounded).toBe(true);
      expect(body.z).toBe(edge.z);
      // On a slope the drawn top is the surface at that corner too.
      expect(supportAt(level, edge.x, edge.z)?.z).toBe(edge.z);
    }
    // One-way plates are drawn with the plate's own cell, and counted.
    expect(view.quads.plates).toBe(view.edges.filter((e) => e.oneWay).length);
    expect(view.quads.plates).toBeGreaterThan(0);
    expect(art.plate).not.toEqual(art.surface);
    view.dispose();
  });

  it('draws art only where the lane is: every surface tile is one the map has', () => {
    const art = laneArt({ texture: new THREE.Texture(), ...FOURSEASONS_ATLAS }, FOURSEASONS_CELLS);
    const view = new SideMapView(level, art);
    const tiles = view.edges.length;
    // Surface plus earth under each tile, and a plate gets its own.
    expect(view.quads.front).toBe(tiles * 2);
    for (const edge of view.edges) {
      const f = level.footholds.find(
        (x) => x.x1 !== x.x2 && edge.x >= Math.min(x.x1, x.x2) && edge.x < Math.max(x.x1, x.x2),
      );
      expect(f).toBeDefined();
    }
    view.dispose();
  });

  it('cuts a tile sheet cell by cell, row by row, with v up', () => {
    const atlas = { texture: new THREE.Texture(), ...FOURSEASONS_ATLAS };
    expect(cellOf(atlas, 1)).toEqual({ u0: 0, v0: 0.95, u1: 0.125, v1: 1 });
    expect(cellOf(atlas, 25)).toEqual({ u0: 0, v0: 0.8, u1: 0.125, v1: 0.85 });
    expect(cellOf(atlas, 8)).toEqual({ u0: 0.875, v0: 0.95, u1: 1, v1: 1 });
    const last = cellOf(atlas, 160);
    expect(last.u0).toBeCloseTo(0.875, 9);
    expect(last.v0).toBe(0);
    expect(last.u1).toBe(1);
    expect(last.v1).toBeCloseTo(0.05, 9);
    // The lane's four cells are all inside the sheet and all different from each other.
    const cells = Object.values(FOURSEASONS_CELLS).map((id) => cellOf(atlas, id));
    const keys = new Set(cells.map((c) => [c.u0, c.v0].join(',')));
    expect(keys.size).toBe(4);
  });
});
