import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { ISLE_OBJECTS } from '../art.js';
import { grow, inRect, Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const O = ISLE_OBJECTS;
const G = 'opening-objects';
const W = 80;
const H = 56;
/** The north gate to Tidewick and the west way to Gull Cliffs. */
export const BEACH_EXITS = { north: [40, 1.4], west: [1.4, 17] } as const;

/**
 * Driftwood Beach (1-3, opening.md A4b): a grass bank along the north, sand down to the sea in
 * the south with a wavy shore, tide pools on the west flats, driftwood, shells and rocks along
 * the waterline, Kichi's crate on the east dune and a wrecked rowboat at Wreck Point.
 */
export function beachMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Sand');
  const spots = SPOTS[MAPS.beach]!;
  c.use('Grass', 'ground1').use('Water_Deep', 'ground1', true);
  c.use('Water', 'ground2', true).use('Dirt_Tan', 'ground2').use('Grass_Dark', 'ground2');
  // The grass bank, ragged along its edge, a little deeper in the west.
  const bank = (x: number, y: number) => y < 9 + fbm(x, 0, 9, 11) * 8 - x / 40;
  c.mark('Grass', bank);

  // The sea: the shore wavers between rows 47 and 51, and a bay bites in at the south-west.
  const shore = (x: number) => 48.5 + (fbm(x, 3, 10, 21) - 0.5) * 5;
  const bay = blob(6, 54, 13, 9, 22);
  const deep = (x: number, y: number) =>
    y > shore(x) + 3 + fbm(x, y, 5, 23) * 3 || blob(3, 57, 8, 6, 24)(x, y);
  c.mark('Water', (x, y) => (y > shore(x) || bay(x, y)) && !deep(x, y - 1.5));
  c.mark('Water_Deep', deep);
  // Tide pools on the west flats, and one by the wreck.
  const pools = [
    blob(13, 23, 3.2, 2.2, 31),
    blob(24, 28, 3.6, 2.4, 32),
    blob(11, 30, 2.4, 1.8, 33),
    blob(29, 21, 2.2, 1.6, 34),
    blob(19, 34, 2, 1.5, 35),
  ];
  c.mark('Water', (x, y) => pools.some((p) => p(x, y)));
  // The path from the gate down through the grass, fading into the sand.
  const road = path(
    [
      [40, 0],
      [41, 5],
      [39, 11],
      [40, 15],
    ],
    3.4,
    41,
  );
  c.mark('Dirt_Tan', (x, y) => road(x, y) && y < 14 + fbm(x, y, 3, 42) * 3);
  c.mark(
    'Grass_Dark',
    (x, y) => bank(x, y - 3) && !road(x, y) && Math.abs(x - 40) > 5 && fbm(x, y, 6, 13) > 0.5,
  );

  const g = c.paint();
  const keep = [
    grow(spots.crate_cove!, 1),
    grow(spots.tide_pools!, 0),
    grow(spots.wreck_point!, 1),
  ];
  const clear = (x: number, y: number) =>
    road(x, y) ||
    keep.some((r) => inRect(r, x, y) && fbm(x, y, 4, 51) > 0.3) ||
    Math.hypot(x - BEACH_EXITS.north[0], y - BEACH_EXITS.north[1]) < 4 ||
    Math.hypot(x - BEACH_EXITS.west[0], y - BEACH_EXITS.west[1]) < 4;
  const s = new Scatter(c, clear, 7001, ['Water']);
  // Fixed: Kichi's crate on the east dune; the wreck at Wreck Point with what washed out of it.
  s.place(G, 'chest', 66.5, 18.4, 2);
  s.place(O, 'rowboat-long', 41, 47.6, 3);
  s.place(O, 'barrels', 46.5, 45.4, 1.5);
  s.place(O, 'barrel-2', 36.5, 46.2, 1);
  s.place(O, 'driftwood', 33.5, 44.8, 1);
  s.place(O, 'mine-crate', 49.5, 43.2, 1.5);
  // The rocks the Cove hides behind, west of the wreck.
  s.place(O, 'dark-stack', 24.5, 45.6, 2);
  s.place(O, 'dark-rocks-2', 21.5, 46.4, 2);
  s.place(O, 'rock-stack', 27.5, 44.2, 2);
  // The grass bank: bushes, ferns and trees in clumps, thickest at the map's top edge.
  s.sprinkle({
    mix: [
      [G, 'oak', 3],
      [G, 'round-tree', 3],
      [G, 'leafy-tree', 2],
      [O, 'green-tree', 2],
    ],
    count: 26,
    room: 2.6,
    area: [1, 1, 78, 9],
    cluster: { scale: 9, above: 0.42, seed: 61 },
  });
  s.sprinkle({
    mix: [
      [G, 'bush-round', 3],
      [G, 'bush-small', 3],
      [O, 'fern', 3],
      [G, 'shrub', 2],
      [O, 'fern-low', 2],
    ],
    count: 40,
    room: 1.4,
    accept: (x, y) => bank(x, y + 1),
  });
  s.sprinkle({
    mix: [
      [G, 'flowers-yellow', 2],
      [G, 'flowers-blue', 1],
      [G, 'tulips-red', 1],
    ],
    count: 18,
    room: 1,
    accept: (x, y) => bank(x, y),
  });
  // The sand: driftwood and shells along the waterline, rocks in groups, ferns on the dunes.
  s.sprinkle({
    mix: [
      [O, 'driftwood', 2],
      [O, 'driftwood-small', 3],
      [O, 'driftwood-bent', 2],
    ],
    count: 18,
    room: 2,
    accept: (x, y) => y > shore(x) - 7 && y < shore(x) - 1,
  });
  s.sprinkle({
    mix: [
      [O, 'shell', 3],
      [O, 'conch', 1],
      [O, 'starfish', 2],
      [O, 'sand-dollar', 2],
    ],
    count: 40,
    room: 1.2,
    accept: (x, y) => y > 14,
  });
  s.sprinkle({
    mix: [
      [O, 'sand-rocks', 2],
      [O, 'sand-boulder', 2],
      [O, 'sand-boulder-2', 2],
      [O, 'round-rock', 1],
      [O, 'pebbles', 2],
    ],
    count: 30,
    room: 2,
    area: [1, 12, 78, 50],
    cluster: { scale: 7, above: 0.55, seed: 62 },
  });
  s.sprinkle({
    mix: [
      [O, 'dark-rocks', 1],
      [O, 'dark-rocks-3', 1],
      [O, 'mossy-boulder', 1],
    ],
    count: 10,
    room: 2,
    accept: (x, y) => y > shore(x) - 4,
  });
  s.sprinkle({
    mix: [
      [O, 'fern-low', 2],
      [O, 'fern', 1],
    ],
    count: 14,
    room: 2,
    area: [50, 10, 78, 30],
  });
  // A fishing camp on the middle sand: a drying line, a torch, nets of firewood and sacks.
  s.place(O, 'laundry-line', 52.5, 33.6, 2);
  s.place(O, 'torch-post', 47.5, 31.8, 1);
  s.place(O, 'firewood', 49.5, 34.2, 1);
  s.place(O, 'sacks', 55.5, 31.6, 1);
  s.place(O, 'barrel', 56.6, 34.4, 1);
  s.place(O, 'rowboat', 59.5, 36.6, 2);
  s.place(O, 'bench', 50.5, 30.4, 1);
  // Rocks and shells around the tide pools.
  for (const [x, y] of [
    [9.5, 21.9],
    [17.5, 22.4],
    [20.5, 29.9],
    [28.5, 25.9],
    [8.5, 31.4],
    [32.4, 21.6],
    [22.5, 35.4],
  ] as const)
    s.tryPlace(O, x % 2 > 1 ? 'dark-rocks' : 'mossy-boulder-2', x, y, 1.2);
  s.sprinkle({
    mix: [
      [O, 'starfish', 2],
      [O, 'shell', 1],
    ],
    count: 12,
    room: 1,
    area: [6, 18, 34, 37],
  });
  return {
    id: MAPS.beach,
    name: 'opening.map.beach',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 40.5 * 32, y: 4.5 * 32 },
    atmosphere: {
      sun: { azimuth: 110, elevation: 45, shadows: 0.5, softness: 0.4, shading: 1 },
      fog: { color: '#fff1d8', density: 0.012, ground: 0.08, max: 0.25 },
      glow: { bloom: 0.3, lights: 0.4 },
    },
  };
}
