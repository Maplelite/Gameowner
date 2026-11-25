import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ObjectLayer, type CharacterLayer } from '@mmorpg/render-core';
import type { ObjectAtlas } from '@mmorpg/shared';
import { DemoCrowd, type DemoLooks } from '../src/demo/crowd.js';
import { createGardenMap, particleArt, placeGarden } from '../src/demo/garden.js';

/** The game's LPC object atlas, as the garden demo loads it. */
const atlas = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../public/assets/lpc-objects/demo-objects.json'),
    'utf8',
  ),
) as ObjectAtlas;

function garden() {
  const grid = createGardenMap();
  const layer = new ObjectLayer(atlas, new THREE.Texture(), 50);
  const placed = placeGarden(layer, grid);
  return { grid, layer, placed };
}

describe('garden demo (B2.17)', () => {
  it('blocks the ground under its fountain, beds and planters, and a tree at its trunk', () => {
    const { grid, placed } = garden();
    expect(placed).toBeGreaterThan(30);
    // The tall fountain's foot is at tile (11, 12.5): its basin is solid, the lawn beside it not.
    expect(grid.solidAt(11 * 32, 12.5 * 32 - 8)).toBe(true);
    expect(grid.solidAt(11 * 32 - 15, 12.5 * 32 - 20)).toBe(true);
    expect(grid.solidAt(11 * 32 + 48, 12.5 * 32 - 8)).toBe(false);
    // The oak blocks its trunk only, not its whole crown.
    expect(grid.solidAt(4 * 32, 4 * 32 - 8)).toBe(true);
    expect(grid.solidAt(4 * 32 + 60, 4 * 32 - 8)).toBe(false);
  });

  it('keeps walkers off walls, hedges and fountains, with room for their sprites', () => {
    const { grid } = garden();
    const at: { x: number; y: number }[] = [];
    const layer = {
      add: (c: { x: number; y: number }) => at.push({ x: c.x, y: c.y }),
    } as unknown as CharacterLayer;
    const looks: DemoLooks = { look: () => ({}), attack: () => 'slash' };
    new DemoCrowd(layer, grid, looks, 200);
    expect(at).toHaveLength(200);
    for (const p of at) {
      // Beside them and behind them (where the top of a sprite leans) is open ground.
      for (const [dx, dy] of [
        [0, 0],
        [-14, 0],
        [14, 0],
        [0, -36],
      ] as const)
        expect(grid.solidAt(p.x + dx, p.y + dy)).toBe(false);
    }
  });

  it('cuts its leaves and petals from LPC art, each in its own shape', () => {
    const art = particleArt(atlas, new THREE.Texture());
    expect(art.leaves.length).toBeGreaterThanOrEqual(8);
    expect(art.petals.length).toBeGreaterThanOrEqual(4);
    for (const p of [...art.leaves, ...art.petals]) {
      const o = Object.values(atlas.objects).find(
        (x) => (x.kind === 'leaf' || x.kind === 'petal') && x.sprite.w / x.sprite.h === p.aspect,
      );
      expect(o).toBeDefined();
    }
    // Single leaves: none as wide as two side by side.
    for (const o of Object.values(atlas.objects).filter((x) => x.kind === 'leaf'))
      expect(o.sprite.w * o.sprite.h).toBeLessThan(110);
  });
});
