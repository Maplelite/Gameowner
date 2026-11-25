import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { clearOf, DARK_ROCKS, O, raise } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const W = 72;
const H = 64;
/** The Mouth, back to the meadow. */
export const CAVE_EXITS = { mouth: [36, 62] } as const;
/** The little waterfall at the back of the Glowpool: behind it, Glowmoss Grotto (opening.md A4b). */
export const CAVE_FALL = [16.5, 21.4] as const;

/**
 * Mossy Cave (5-8): a dark rock floor walled in by high rock, glowing moss in patches, the
 * still Glowpool fed by a small fall in the north-west, stalagmites, and the old miners'
 * corner in the north-east (Gnawers' Den) with its lanterns, ore and a crate.
 */
export function caveMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Dirt_Brown');
  const spots = SPOTS[MAPS.cave]!;
  c.use('Rock_Dark', 'ground1').use('Grass_Dark', 'ground1');
  c.use('Water', 'ground2', true).use('Gravel_1', 'ground2');
  // The open floor: the spots, joined by passages; everything else is rock wall.
  const rooms = [
    blob(36, 51, 24, 8, 301, 0.25),
    blob(22, 31, 14, 11, 302, 0.25),
    blob(51, 15, 15, 10, 303, 0.25),
    blob(36, 60, 6, 5, 304, 0.2),
  ];
  const halls = [
    path(
      [
        [36, 62],
        [34, 50],
        [26, 40],
        [22, 30],
      ],
      6,
      305,
    ),
    path(
      [
        [34, 48],
        [44, 32],
        [50, 18],
      ],
      5.5,
      306,
    ),
    path(
      [
        [24, 26],
        [36, 18],
        [48, 14],
      ],
      4.5,
      307,
    ),
  ];
  const floor = (x: number, y: number) => rooms.some((r) => r(x, y)) || halls.some((h) => h(x, y));
  c.mark('Rock_Dark', (x, y) => !floor(x, y));
  // Glowing moss in patches, the pool and its fall, gravel by the miners' corner.
  c.mark('Grass_Dark', (x, y) => floor(x, y) && fbm(x, y, 4, 308) > 0.68);
  const pool = blob(18, 26, 5, 3.4, 309);
  c.mark('Water', (x, y) => pool(x, y) || (Math.abs(x - 16.5) < 1.2 && y > 17 && y < 24));
  c.mark('Gravel_1', (x, y) => floor(x, y) && blob(54, 12, 8, 5, 310)(x, y));
  const g = c.paint();
  // The walls stand three tiles high and the cave roof is dark above them.
  raise(g, (x, y) => !floor(x, y) && !(Math.abs(x - 16.5) < 1.2 && y > 17 && y < 24), 96);

  const s = new Scatter(
    c,
    clearOf({
      exits: Object.values(CAVE_EXITS),
      spots: Object.values(spots),
      open: 0.5,
      seed: 311,
    }),
    7301,
    ['Water'],
  );
  // Kichi's crack (K7) and Gus by the Mouth stay open: nothing stands near them.
  const keepClear = (x: number, y: number) =>
    !floor(x, y) ||
    Math.hypot(x - 22, y - 30) < 3 ||
    Math.hypot(x - 28, y - 46) < 3 ||
    Math.hypot(x - CAVE_FALL[0], y - CAVE_FALL[1]) < 2.5;
  s.sprinkle({
    mix: [
      [O, 'stalagmite', 2],
      [O, 'stalagmite-2', 2],
      [O, 'stalagmite-small', 3],
      [O, 'dark-stalagmite', 2],
      [O, 'dark-stalagmite-2', 2],
    ],
    count: 110,
    room: 1.4,
    accept: (x, y) => !keepClear(x, y),
  });
  s.sprinkle({ mix: DARK_ROCKS, count: 60, room: 1.8, accept: (x, y) => !keepClear(x, y) });
  s.sprinkle({
    mix: [
      [O, 'pebbles', 1],
      [O, 'mossy-boulder', 1],
    ],
    count: 20,
    room: 1.5,
    accept: (x, y) => !keepClear(x, y),
  });
  // The miners' corner.
  s.place(O, 'mine-crate', 58.5, 9.4, 1.5);
  s.place(O, 'ore-copper', 61.5, 12.2, 1.2);
  s.place(O, 'ore-iron', 46.5, 8.6, 1.2);
  s.place(O, 'ore-silver', 63.5, 17.4, 1.2);
  s.place(O, 'dig-pit', 52.5, 10.2, 2);
  s.place(O, 'barrel-2', 56.5, 8.4, 1);
  s.place(O, 'woodpile', 60.5, 20.2, 1.5);
  // Lanterns the miners left: the cave's only warm light.
  for (const [x, y] of [
    [33.5, 56.4],
    [40.5, 44.4],
    [26.5, 36.6],
    [49.5, 20.4],
    [57.5, 13.4],
    [14.5, 30.4],
  ] as const)
    s.place(O, 'lantern', x, y, 1);
  return {
    id: MAPS.cave,
    name: 'opening.map.cave',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 36.5 * 32, y: 59.5 * 32 },
    atmosphere: {
      sun: { azimuth: 90, elevation: 70, shadows: 0.2, softness: 0.8, shading: 0.5 },
      fog: { color: '#22302c', density: 0.05, ground: 0.3, max: 0.7 },
      glow: { bloom: 0.5, lights: 0.9 },
      shafts: { intensity: 0.5, color: '#d8ffe8', beams: 3, breathing: 0.2 },
      particles: [{ kind: 'fireflies', count: 30, color: '#9dffc8', speed: 0.3 }],
    },
  };
}
