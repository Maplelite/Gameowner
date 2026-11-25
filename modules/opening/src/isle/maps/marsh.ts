import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { BARE, border, BUSHES, clearOf, G, O, raise } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const W = 96;
const H = 72;
/** West to the meadow, east to the Shrine Ruins, south to Bramble Farm. */
export const MARSH_EXITS = { west: [1.5, 36], east: [94.5, 36], south: [48, 70.5] } as const;

/**
 * Saltreed Marsh (5-8): dark wet grass, mud flats and green brackish pools, reeds and dead
 * trees, a plank way across the pools (the Boardwalk), and the broken watchtower on a rise
 * by the eastern pools, under a low mist.
 */
export function marshMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Grass_Dark');
  const spots = SPOTS[MAPS.marsh]!;
  c.use('Mud_Brown', 'ground1');
  c.use('Water', 'ground2', true).use('Dirt_Brown', 'ground2');
  const way = path(
    [
      [0, 36],
      [16, 33],
      [30, 38],
      [42, 26],
      [56, 24],
      [66, 32],
      [80, 35],
      [96, 36],
    ],
    2.4,
    201,
  );
  const south = path(
    [
      [42, 27],
      [46, 44],
      [50, 58],
      [48, 72],
    ],
    2.2,
    202,
  );
  c.mark('Mud_Brown', (x, y) => fbm(x, y, 8, 203) > 0.56 && !way(x, y));
  const rise = blob(76, 44, 4.5, 3.2, 209);
  const pools = (x: number, y: number) =>
    !way(x, y) &&
    !south(x, y) &&
    !blob(76, 44, 7, 5, 214)(x, y) &&
    (fbm(x, y, 7, 205) > 0.68 ||
      blob(70, 55, 6, 3.5, 206)(x, y) ||
      blob(20, 56, 7, 5, 207)(x, y) ||
      blob(52, 12, 6, 4, 208)(x, y));
  c.mark('Water', pools);
  c.mark('Dirt_Brown', (x, y) => way(x, y) || south(x, y));
  const g = c.paint();
  // The watchtower's rise.
  raise(g, rise, 32);

  const s = new Scatter(
    c,
    clearOf({
      exits: Object.values(MARSH_EXITS),
      spots: Object.values(spots),
      paths: [way, south],
      open: 0.7,
      seed: 210,
    }),
    7201,
    ['Water'],
  );
  // The broken watchtower: a stone stack and a fallen cross-beam on the rise, a lantern left on it.
  s.place(O, 'rock-stack', 76, 44.5, 3);
  s.place(O, 'slab', 73.5, 46.2, 1);
  s.place(O, 'lantern', 78.5, 46.6, 1);
  s.place(O, 'standing-rock', 79.5, 43.2, 1);
  // Planks laid across the soft ground along the Boardwalk.
  for (const [x, y] of [
    [44.5, 25.4],
    [48.5, 24.6],
    [52.5, 24.2],
    [58.5, 25.6],
    [62.5, 28.4],
  ] as const)
    s.place(G, 'bridge', x, y, 0.5);
  border(s, W, H, [...BARE, [G, 'spruce', 2], [G, 'fir', 2]], 6, 211);
  s.sprinkle({ mix: BARE, count: 30, room: 3, cluster: { scale: 9, above: 0.5, seed: 212 } });
  s.sprinkle({
    mix: [
      [O, 'twisted-tree', 1],
      [O, 'dead-tree', 2],
    ],
    count: 8,
    room: 4,
  });
  // Reeds: tall grasses and ferns thick at the pools' edges.
  const nearPool = (x: number, y: number) =>
    c.touches('Water', Math.floor(x) - 1, Math.floor(y)) ||
    c.touches('Water', Math.floor(x) + 1, Math.floor(y)) ||
    c.touches('Water', Math.floor(x), Math.floor(y) + 1);
  s.sprinkle({
    mix: [
      [O, 'fern', 3],
      [O, 'fern-low', 3],
      [O, 'corn', 1],
      [G, 'shrub', 1],
    ],
    count: 160,
    room: 1.2,
    accept: nearPool,
  });
  s.sprinkle({ mix: BUSHES, count: 40, room: 1.6 });
  s.sprinkle({
    mix: [
      [O, 'mossy-boulder', 2],
      [O, 'mossy-boulder-2', 2],
      [O, 'dark-rocks', 1],
      [O, 'pebbles', 1],
    ],
    count: 24,
    room: 2,
  });
  s.sprinkle({
    mix: [
      [G, 'flowers-purple', 2],
      [G, 'flowers-blue', 1],
    ],
    count: 40,
    room: 1.2,
    cluster: { scale: 6, above: 0.5, seed: 213 },
  });
  s.place(O, 'signpost', 44.5, 30.6, 1);
  return {
    id: MAPS.marsh,
    name: 'opening.map.marsh',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 4.5 * 32, y: 36.5 * 32 },
    atmosphere: {
      sun: { azimuth: 120, elevation: 40, shadows: 0.4, softness: 0.6, shading: 0.9 },
      fog: { color: '#e0efe6', density: 0.035, ground: 0.25, max: 0.55, wisps: 0.5 },
      glow: { bloom: 0.25, lights: 0.5 },
      particles: [{ kind: 'motes', count: 18, color: '#d9f2c4', speed: 0.4 }],
    },
  };
}
