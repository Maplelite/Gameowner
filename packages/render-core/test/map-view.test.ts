import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MapGrid, planRoof } from '@mmorpg/shared';
import {
  CUTAWAY_FADED,
  MapView,
  OVERHEAD_FADED,
  SHADOW_LAYER,
  type Tileset,
} from '../src/index.js';

const tileset: Tileset = { columns: 8, rows: 8, cellPx: 32, wallTile: 9, animated: {} };

describe('map view', () => {
  it('creates one mesh per non-empty chunk layer and rebuilds a chunk after an edit', () => {
    const grid = new MapGrid({ width: 40, height: 20, tileSize: 32 });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) grid.setTile('ground0', x, y, 1);
    grid.setTile('overhead', 3, 3, 2);
    const view = new MapView(grid, tileset, new THREE.Texture());
    // 3 x 2 chunks of ground0, plus one overhead chunk.
    expect(view.chunkMeshes).toBe(7);
    grid.setHeight(20, 5, 64);
    view.rebuildChunk(1, 0);
    expect(view.group.getObjectByName('cliffs:1:0')).toBeDefined();
    grid.setTile('overhead', 3, 3, 0);
    view.rebuildChunk(0, 0);
    expect(view.group.getObjectByName('overhead:0:0')).toBeUndefined();
    view.dispose();
  });
});

describe('cut-away (B2.18)', () => {
  /** Ground at 16; a house of tiles 4..6 x 6..8 raised to 112 under a hip roof. */
  function town() {
    const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        grid.setTile('ground0', x, y, 1);
        grid.setHeight(x, y, 16);
      }
    planRoof(
      { x0: 4, y0: 6, x1: 6, y1: 8, shape: 'hip', ridge: 'x', eave: 112, pitch: 32, height: 32 },
      (tx, ty, packed) => {
        grid.setHeight(tx, ty, 112);
        grid.setRoof(tx, ty, packed);
        grid.setTile('overhead', tx, ty, 2);
      },
    );
    // A porch roof over open ground at 10..12 x 2..3, its eave 64 up.
    planRoof(
      { x0: 10, y0: 2, x1: 12, y1: 3, shape: 'gable', ridge: 'x', eave: 80, pitch: 16, height: 16 },
      (tx, ty, packed) => {
        grid.setRoof(tx, ty, packed);
        grid.setTile('overhead', tx, ty, 2);
      },
    );
    return { grid, view: new MapView(grid, tileset, new THREE.Texture()) };
  }
  const settle = (view: MapView, at: { x: number; y: number }) => {
    for (let i = 0; i < 60; i++) view.updateCutaway(at, 16, 50, 1 / 60);
  };

  it('leaves the shaders alone until a building first hides the player', () => {
    const { view } = town();
    settle(view, { x: 16 * 32, y: 16 * 32 });
    expect(view.material.defines?.CUTAWAY).toBeUndefined();
    expect(view.cutawayAlpha).toBe(1);
    expect(view.cutawayTiles).toBeNull();
  });

  it('cuts away the house and its roof while the player stands behind it, then restores it', () => {
    const { view } = town();
    // Just north of the house: its roof and walls are between the camera and the player.
    settle(view, { x: 5.5 * 32, y: 5.5 * 32 });
    expect(view.material.defines?.CUTAWAY).toBe('');
    expect(view.overheadMaterial.defines?.CUTAWAY).toBe('');
    expect(view.cutawayAlpha).toBeCloseTo(CUTAWAY_FADED, 2);
    expect(view.cutawayTiles).toEqual([4, 6, 6, 8]);
    const rect = view.material.uniforms.cutRect!.value as THREE.Vector4;
    // World y is map y flipped; the box reaches a little past the walls for the eaves.
    expect([rect.x, rect.y, rect.z, rect.w]).toEqual([
      4 * 32 - 4,
      -9 * 32 - 4,
      7 * 32 + 4,
      -6 * 32 + 4,
    ]);
    expect(view.material.uniforms.cutFloor!.value).toBe(20);
    // Far behind it, the player is in view over the roof: the house comes back.
    settle(view, { x: 5.5 * 32, y: 1.5 * 32 });
    expect(view.cutawayAlpha).toBe(1);
    // In front of it, the player hides nothing.
    settle(view, { x: 5.5 * 32, y: 10.5 * 32 });
    expect(view.cutawayAlpha).toBe(1);
  });

  it('cuts away a roof the player walks under', () => {
    const { view } = town();
    settle(view, { x: 11.5 * 32, y: 2.5 * 32 });
    expect(view.cutawayTiles).toEqual([10, 2, 12, 3]);
    expect(view.cutawayAlpha).toBeCloseTo(CUTAWAY_FADED, 2);
  });

  it('eases out of one building before it cuts away the next', () => {
    const { view } = town();
    settle(view, { x: 5.5 * 32, y: 5.5 * 32 });
    view.updateCutaway({ x: 11.5 * 32, y: 2.5 * 32 }, 16, 50, 1 / 60);
    // Still the house, now fading back in.
    expect(view.cutawayTiles).toEqual([4, 6, 6, 8]);
    expect(view.cutawayAlpha).toBeGreaterThan(CUTAWAY_FADED);
    settle(view, { x: 11.5 * 32, y: 2.5 * 32 });
    expect(view.cutawayTiles).toEqual([10, 2, 12, 3]);
  });
});

describe('cut-away in a room (B2.18)', () => {
  it('cuts away the stretch of a tall wall in front of the player, not the whole room', () => {
    // A room of 30 x 12 tiles: floor at 16, walls one tile thick 80 high.
    const grid = new MapGrid({ width: 30, height: 12, tileSize: 32 });
    for (let y = 0; y < 12; y++)
      for (let x = 0; x < 30; x++) {
        const wall = x === 0 || y === 0 || x === 29 || y === 11;
        grid.setTile('ground0', x, y, 1);
        grid.setHeight(x, y, wall ? 96 : 16);
      }
    const view = new MapView(grid, tileset, new THREE.Texture());
    // Just north of the south wall, in the middle of the room.
    for (let i = 0; i < 60; i++) view.updateCutaway({ x: 15.5 * 32, y: 10.4 * 32 }, 16, 50, 1 / 60);
    const [x0, y0, x1, y1] = view.cutawayTiles! as [number, number, number, number];
    expect([y0, y1]).toEqual([11, 11]);
    expect(x1 - x0).toBeLessThanOrEqual(12);
    expect(x0).toBeLessThanOrEqual(15);
    expect(x1).toBeGreaterThanOrEqual(15);
    // In the middle of the room nothing hides the player.
    for (let i = 0; i < 60; i++) view.updateCutaway({ x: 15.5 * 32, y: 5.5 * 32 }, 16, 50, 1 / 60);
    expect(view.cutawayAlpha).toBe(1);
  });
});

describe('overhead fade with roofs (B2.18)', () => {
  /** A flat overhead tile at 2,2 and a sloped roof at 5,5, its art on the overhead layer. */
  function both() {
    const grid = new MapGrid({ width: 8, height: 8, tileSize: 32 });
    grid.setTile('overhead', 2, 2, 1);
    grid.setTile('overhead', 5, 5, 1);
    grid.setRoof(5, 5, 80 | (4 << 8));
    return { grid, view: new MapView(grid, tileset, new THREE.Texture()) };
  }

  it('fades flat overhead tiles only; a sloped roof is cut away instead', () => {
    const { view } = both();
    for (let i = 0; i < 60; i++) view.updateOverheadFade({ x: 5.5 * 32, y: 5.5 * 32 }, 1 / 60);
    expect(view.overheadOpacity).toBe(1);
    for (let i = 0; i < 60; i++) view.updateOverheadFade({ x: 2.5 * 32, y: 2.5 * 32 }, 1 / 60);
    expect(view.overheadOpacity).toBeCloseTo(OVERHEAD_FADED, 2);
  });

  it('keeps every sloped roof solid while the flat overhead fade runs', () => {
    const { view } = both();
    for (let i = 0; i < 60; i++) view.updateOverheadFade({ x: 2.5 * 32, y: 2.5 * 32 }, 1 / 60);
    const roofs = view.group.getObjectByName('roofs:0:0') as THREE.Mesh;
    const flat = view.group.getObjectByName('overhead:0:0') as THREE.Mesh;
    // The roof is its own mesh, drawn with the ground's solid material, never the faded one.
    expect(roofs.material).toBe(view.material);
    expect(view.material.transparent).toBe(false);
    expect(view.material.uniforms.opacity!.value).toBe(1);
    expect(flat.material).toBe(view.overheadMaterial);
    expect(flat.geometry.getIndex()!.count).toBe(6);
  });
});

describe('roof meshes (B2.18)', () => {
  /** A 16 x 16 street at 16 with houses (3 x 3 hips, eave 112) at the given corners. */
  function street(corners: [number, number][]) {
    const grid = new MapGrid({ width: 16, height: 16, tileSize: 32 });
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        grid.setTile('ground0', x, y, 1);
        grid.setHeight(x, y, 16);
      }
    for (const [x0, y0] of corners)
      planRoof(
        {
          ...{ x0, y0, x1: x0 + 2, y1: y0 + 2, shape: 'hip', ridge: 'x' },
          ...{ eave: 112, pitch: 32, height: 32 },
        },
        (tx, ty, packed) => {
          grid.setHeight(tx, ty, 112);
          grid.setRoof(tx, ty, packed);
          grid.setTile('overhead', tx, ty, 2);
        },
      );
    return new MapView(grid, tileset, new THREE.Texture());
  }

  it('casts sun shadows from roofs and their gables', () => {
    const view = street([[2, 2]]);
    const roofs = view.group.getObjectByName('roofs:0:0') as THREE.Mesh;
    const caster = roofs.children.find((c) => c.layers.isEnabled(SHADOW_LAYER)) as THREE.Mesh;
    expect(caster).toBeDefined();
    expect(caster.geometry).toBe(roofs.geometry);
    expect(caster.material).toBe(view.casterMaterial);
  });

  it('draws the roofs of a chunk in one mesh however many buildings stand there', () => {
    const one = street([[2, 2]]);
    const four = street([
      [2, 2],
      [8, 2],
      [2, 8],
      [8, 8],
    ]);
    expect(four.chunkMeshes).toBe(one.chunkMeshes);
    const names = (v: MapView) => v.group.children.map((c) => c.name).sort();
    expect(names(four)).toEqual(['cliffs:0:0', 'ground0:0:0', 'roofs:0:0']);
    expect(names(one)).toEqual(names(four));
  });
});

describe('cut-away while walking (B2.18)', () => {
  /** Walks from one point to another at a speed, calling the cut-away each frame. */
  function walk(
    view: MapView,
    from: { x: number; y: number },
    to: { x: number; y: number },
    speed: number,
  ): number[] {
    const alphas: number[] = [];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    // At least a second, so standing still settles.
    const steps = Math.max(60, Math.ceil((length / speed) * 60));
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      const at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
      view.updateCutaway(at, 16, 50, 1 / 60);
      alphas.push(view.cutawayAlpha);
    }
    return alphas;
  }

  it('keeps a long wall cut away while the player walks along it', () => {
    const grid = new MapGrid({ width: 30, height: 12, tileSize: 32 });
    for (let y = 0; y < 12; y++)
      for (let x = 0; x < 30; x++) {
        const wall = x === 0 || y === 0 || x === 29 || y === 11;
        grid.setTile('ground0', x, y, 1);
        grid.setHeight(x, y, wall ? 96 : 16);
      }
    const view = new MapView(grid, tileset, new THREE.Texture());
    const y = 10.4 * 32;
    walk(view, { x: 4.5 * 32, y }, { x: 4.5 * 32, y }, 150);
    expect(view.cutawayAlpha).toBeCloseTo(CUTAWAY_FADED, 2);
    // East along the south wall at movement's speed, then back west.
    const east = walk(view, { x: 4.5 * 32, y }, { x: 25.5 * 32, y }, 150);
    const west = walk(view, { x: 25.5 * 32, y }, { x: 4.5 * 32, y }, 150);
    expect(Math.max(...east, ...west)).toBeCloseTo(CUTAWAY_FADED, 2);
  });

  it('keeps a hall wider than its search cut away while the player walks behind it', () => {
    const grid = new MapGrid({ width: 40, height: 14, tileSize: 32 });
    for (let y = 0; y < 14; y++)
      for (let x = 0; x < 40; x++) {
        grid.setTile('ground0', x, y, 1);
        grid.setHeight(x, y, 16);
      }
    planRoof(
      { x0: 5, y0: 6, x1: 30, y1: 9, shape: 'gable', ridge: 'x', eave: 112, pitch: 32, height: 64 },
      (tx, ty, packed) => {
        grid.setHeight(tx, ty, 112);
        grid.setRoof(tx, ty, packed);
        grid.setTile('overhead', tx, ty, 2);
      },
    );
    const view = new MapView(grid, tileset, new THREE.Texture());
    const y = 5.6 * 32;
    walk(view, { x: 7.5 * 32, y }, { x: 7.5 * 32, y }, 100);
    const along = walk(view, { x: 7.5 * 32, y }, { x: 28.5 * 32, y }, 100);
    expect(Math.max(...along)).toBeCloseTo(CUTAWAY_FADED, 2);
    // North and south behind it, too.
    const back = walk(view, { x: 20.5 * 32, y }, { x: 20.5 * 32, y: 4.2 * 32 }, 150);
    expect(Math.max(...back)).toBeLessThan(0.5);
  });

  it('looks again as the body crosses into a column inside a tile', () => {
    const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        grid.setTile('ground0', x, y, 1);
        grid.setHeight(x, y, 16);
      }
    planRoof(
      { x0: 10, y0: 6, x1: 12, y1: 8, shape: 'hip', ridge: 'x', eave: 112, pitch: 32, height: 32 },
      (tx, ty, packed) => {
        grid.setHeight(tx, ty, 112);
        grid.setRoof(tx, ty, packed);
        grid.setTile('overhead', tx, ty, 2);
      },
    );
    const view = new MapView(grid, tileset, new THREE.Texture());
    const y = 5.5 * 32;
    // Entering tile 13 from the east, clear of the house: nothing to cut away.
    walk(view, { x: 13.95 * 32, y }, { x: 13.95 * 32, y }, 100);
    expect(view.cutawayTiles).toBeNull();
    // Further west in the same tile, a third of the body is behind the roof.
    walk(view, { x: 13.95 * 32, y }, { x: 13.1 * 32, y }, 100);
    expect(view.cutawayTiles).toEqual([10, 6, 12, 8]);
  });
});

describe('cut-away and the land (B2.18)', () => {
  it('never cuts away a plateau, only buildings and thin walls', () => {
    const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) grid.setHeight(x, y, y >= 8 ? 96 : 16);
    const view = new MapView(grid, tileset, new THREE.Texture());
    for (let i = 0; i < 60; i++) view.updateCutaway({ x: 10.5 * 32, y: 7.8 * 32 }, 16, 50, 1 / 60);
    expect(view.cutawayTiles).toBeNull();
    expect(view.material.defines?.CUTAWAY).toBeUndefined();
  });
});
