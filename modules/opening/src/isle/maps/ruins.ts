import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { BARE, border, clearOf, G, O, raise } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const W = 96;
const H = 72;
/** West to the marsh, south to the orchard. */
export const RUINS_EXITS = { west: [1.5, 36], south: [48, 70.5] } as const;

/** Its hunting spots (spots.ts). */
export const RUINS_SPOTS = SPOTS[MAPS.ruins]!;

/** The three old stones of "Stones That Hum" (SQ-I10), in tiles. */
export const HUM_STONES = [
  [18.5, 36.6],
  [40.5, 20.6],
  [86.5, 46.6],
] as const;

/**
 * The Shrine Ruins (8-10): a grey hill north of the orchard where the old shrine stood.
 * Broken columns and toppled statues in pale stone, an altar on a raised plaza with steps,
 * dead grass going to ash, bare trees; the grey spreads from here.
 */
export function ruinsMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Rock_Gray');
  c.use('Grass_Dead', 'ground1').use('Grass', 'ground1');
  c.use('Stone_White', 'ground2').use('Gravel_1', 'ground2');
  const way = path(
    [
      [0, 36],
      [16, 34],
      [30, 38],
      [44, 30],
      [58, 26],
      [70, 20],
    ],
    2.8,
    601,
  );
  const south = path(
    [
      [48, 72],
      [50, 58],
      [46, 46],
      [44, 32],
    ],
    2.4,
    602,
  );
  const plaza = blob(72, 13, 11, 7, 603, 0.15);
  const hall = blob(25, 50, 15, 7, 611, 0.2);
  c.mark('Grass_Dead', (x, y) => fbm(x, y, 8, 604) > 0.55 && !plaza(x, y) && !hall(x, y));
  c.mark('Grass', (x, y) => x < 4 + fbm(x, y, 7, 605) * 18);
  c.mark('Stone_White', (x, y) => plaza(x, y) || (hall(x, y) && fbm(x, y, 3, 612) > 0.35));
  c.mark('Gravel_1', (x, y) => (way(x, y) || south(x, y)) && !plaza(x, y));
  const g = c.paint();
  // The plaza stands a step above the hill, with stairs where the way meets it.
  raise(g, (x, y) => plaza(x, y), 24);
  // Broad steps up on every side: the plaza's edge ring is a ramp.
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const inside = plaza(x + 0.5, y + 0.5);
      const edge = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(([dx, dy]) => plaza(x + 0.5 + dx!, y + 0.5 + dy!) !== inside);
      if (inside && edge) g.setRamp(x, y, true);
    }

  const s = new Scatter(
    c,
    clearOf({
      exits: Object.values(RUINS_EXITS),
      spots: Object.values(RUINS_SPOTS),
      paths: [way, south],
      open: 0.6,
      seed: 606,
    }),
    7601,
  );
  s.place(O, 'altar-steps', 74, 11.6, 3);
  s.place(O, 'statue-maiden', 66.5, 9.4, 1.5);
  s.place(O, 'statue-cat', 81.5, 9.4, 1.5);
  s.place(O, 'torch-post', 69.5, 15.4, 1);
  s.place(O, 'torch-post', 78.5, 15.4, 1);
  for (const [x, y] of HUM_STONES) s.place(G, 'standing-stone', x, y, 1.5);
  // Broken columns in rows where the old hall was, some fallen.
  for (let x = 12; x <= 38; x += 5)
    for (const y of [44, 56])
      if (fbm(x, y, 3, 607) > 0.3)
        s.place(O, x % 10 === 2 ? 'slab' : 'standing-rock', x + 0.5, y + 0.6, 1.5);
  s.place(G, 'dolmen', 28.5, 50.6, 3);
  s.place(G, 'statue', 20.5, 49.6, 1.5);
  s.place(O, 'stone-fountain', 34.5, 51.6, 2.5);
  s.place(G, 'statue', 60.5, 40.6, 1.5);
  s.sprinkle({
    mix: [
      [O, 'grave-cross', 1],
      [G, 'headstone', 2],
      [G, 'headstone-dark', 2],
      [G, 'stone-cross', 1],
      [G, 'wooden-cross', 1],
    ],
    count: 18,
    room: 2,
    area: [6, 8, 40, 30],
  });
  s.sprinkle({
    mix: [
      [O, 'rock-pile-grey', 2],
      [O, 'slab', 2],
      [O, 'pebbles', 2],
      [O, 'round-rock', 1],
      [G, 'rock-pile', 2],
    ],
    count: 50,
    room: 1.8,
    cluster: { scale: 7, above: 0.4, seed: 608 },
  });
  border(s, W, H, [...BARE, [O, 'twisted-tree', 1]], 6, 609);
  s.sprinkle({ mix: BARE, count: 36, room: 2.6, cluster: { scale: 9, above: 0.45, seed: 610 } });
  s.sprinkle({
    mix: [
      [G, 'leaf-brown-1', 1],
      [G, 'leaf-brown-3', 1],
      [G, 'leaf-orange-1', 1],
    ],
    count: 50,
    room: 0.8,
  });
  s.sprinkle({
    mix: [
      [G, 'bush-small', 1],
      [O, 'fern-low', 1],
    ],
    count: 14,
    room: 1.6,
    area: [1, 1, 16, 70],
  });
  return {
    id: MAPS.ruins,
    name: 'opening.map.ruins',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 4.5 * 32, y: 36.5 * 32 },
    atmosphere: {
      sun: { azimuth: 110, elevation: 38, shadows: 0.45, softness: 0.65, shading: 0.8 },
      fog: { color: '#c9cdca', density: 0.04, ground: 0.25, max: 0.55, wisps: 0.5 },
      glow: { bloom: 0.3, lights: 0.6 },
      shafts: { intensity: 0.35, color: '#eef2ff', beams: 4, breathing: 0.2 },
      particles: [{ kind: 'motes', count: 40, color: '#b9bdbb', speed: 0.5 }],
    },
  };
}
