import { describe, expect, it } from 'vitest';
import type { CharacterLayer } from '@mmorpg/render-core';
import { surfaceAt, type PlatformerMap } from '@mmorpg/shared';

/** Whether some foothold of the level has its surface right where the walker stands. */
const onFoothold = (level: PlatformerMap, x: number, z: number) =>
  level.footholds.some((f) => surfaceAt(f, x) !== null && Math.abs(surfaceAt(f, x)! - z) < 0.001);
import { starterPlatformerMap } from '@mmorpg/shared';
import { DemoCrowd, type DemoLooks } from '../src/demo/crowd.js';

interface Drawn {
  x: number;
  y: number;
  z: number;
  animation: string;
}

/** A character layer that keeps only what the crowd reads and writes. */
function fakeLayer() {
  const drawn = new Map<number, Drawn>();
  const layer = {
    add: (c: Omit<Drawn, 'animation'> & { animation?: string }) => {
      const id = drawn.size + 1;
      drawn.set(id, { x: c.x, y: c.y, z: c.z, animation: c.animation ?? '' });
      return id;
    },
    get: (id: number) => drawn.get(id),
    set: (id: number, c: Partial<Drawn>) => void Object.assign(drawn.get(id)!, c),
  } as unknown as CharacterLayer;
  return { layer, drawn };
}

const looks: DemoLooks = { look: () => ({}), attack: () => 'slash' };

describe('the demo crowd walks the lane', () => {
  it('stands every walker on a foothold, in the lane, and keeps it there', () => {
    const level = starterPlatformerMap();
    const { layer, drawn } = fakeLayer();
    const crowd = new DemoCrowd(layer, level, looks, 60);
    expect(drawn.size).toBe(60);
    const started = [...drawn.values()].map((w) => w.x);
    for (const w of drawn.values()) {
      // The lane's depth is 64 px and a walker stands at its middle.
      expect(w.y).toBe(32);
      // Its feet are on the level's ground, not floating at 0 where there is a platform.
      expect(onFoothold(level, w.x, w.z)).toBe(true);
    }
    // Ten seconds of walking: never off the lane, never off the ground.
    for (let i = 0; i < 100; i++) {
      crowd.update(100);
      for (const w of drawn.values()) {
        expect(w.y).toBe(32);
        expect(onFoothold(level, w.x, w.z)).toBe(true);
      }
    }
    // They walked: the crowd is not a wall of statues.
    expect([...drawn.values()].map((w) => w.x)).not.toEqual(started);
  });

  it('walks only where the ground is level enough to walk, never up a wall', () => {
    const level = starterPlatformerMap();
    const { layer, drawn } = fakeLayer();
    const crowd = new DemoCrowd(layer, level, looks, 40);
    for (let i = 0; i < 200; i++) {
      crowd.update(100);
      for (const w of drawn.values()) {
        // Whatever it stands on, the surface under it is a foothold's.
        expect(onFoothold(level, w.x, w.z)).toBe(true);
        // It stays inside the level, never wandering off its ends.
        expect(w.x).toBeGreaterThanOrEqual(0);
        expect(w.x).toBeLessThanOrEqual(level.width);
      }
    }
  });
});
