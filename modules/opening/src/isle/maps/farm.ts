import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { border, BUSHES, clearOf, FLOWERS, G, GREY_ROCKS, LEAFY, O } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const W = 96;
const H = 72;
/** West to Tidewick, east to the orchard, north to the marsh. */
export const FARM_EXITS = { west: [1.5, 40], east: [94.5, 40], north: [48, 1.5] } as const;

/** Its hunting spots (spots.ts). */
export const FARM_SPOTS = SPOTS[MAPS.farm]!;

/**
 * Bramble Farm (4-6): Odo's fields east of Tidewick. Tilled rows of cabbage, lettuce and
 * pumpkins in the south-west, a corn patch in the south-east, the barn yard in the north-east
 * with troughs, hay and the Big Sow's pen, a duck pond, and bramble hedges around it all.
 */
export function farmMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Grass');
  c.use('Soil', 'ground1').use('Grass_Light', 'ground1');
  c.use('Dirt_Tan', 'ground2').use('Water', 'ground2', true);
  const road = path(
    [
      [0, 40],
      [20, 38],
      [48, 38],
      [70, 40],
      [96, 40],
    ],
    3,
    501,
  );
  const lane = path(
    [
      [48, 0],
      [47, 14],
      [50, 28],
      [48, 38],
    ],
    2.6,
    502,
  );
  const yard = path(
    [
      [50, 26],
      [62, 20],
      [72, 18],
    ],
    2.4,
    503,
  );
  const fields = [blob(25, 54, 19, 11, 504, 0.15), blob(70, 54, 18, 11, 505, 0.15)];
  const tilled = (x: number, y: number) => fields.some((f) => f(x, y)) && !road(x, y);
  c.mark('Soil', tilled);
  c.mark('Grass_Light', (x, y) => !tilled(x, y) && fbm(x, y, 8, 506) > 0.6);
  c.mark(
    'Dirt_Tan',
    (x, y) => road(x, y) || lane(x, y) || yard(x, y) || blob(73, 18, 11, 7, 507, 0.2)(x, y),
  );
  const pond = blob(22, 18, 7, 5, 508);
  c.mark('Water', pond);
  const g = c.paint();

  const s = new Scatter(
    c,
    clearOf({
      exits: Object.values(FARM_EXITS),
      spots: Object.values(FARM_SPOTS),
      paths: [road, lane, yard],
      open: 0.4,
      seed: 509,
    }),
    7501,
    ['Water'],
  );
  // Crop rows across the tilled fields: cabbages, lettuce and pumpkins west, corn east.
  for (let y = 46; y <= 63; y += 2)
    for (let x = 8; x <= 42; x += 1.5)
      if (tilled(x - 1, y) && tilled(x + 1, y) && fbm(x, y, 4, 510) > 0.2)
        s.place(
          O,
          ['cabbage', 'cabbage-2', 'lettuce', 'pumpkin'][Math.floor(y / 4) % 4]!,
          x,
          y + 0.6,
          0,
        );
  for (let y = 46; y <= 63; y += 2)
    for (let x = 54; x <= 86; x += 1.1)
      if (tilled(x - 1, y) && tilled(x + 1, y) && fbm(x, y, 4, 511) > 0.15)
        s.place(O, y % 4 === 2 ? 'corn' : 'tomatoes', x, y + 0.6, 0);
  for (const [x, y] of [
    [24, 52],
    [40, 60],
    [66, 50],
    [80, 58],
  ] as const)
    s.place(O, 'scarecrow', x + 0.5, y + 0.6, 1.5);
  // The barn yard: troughs, hay, a cart and a woodpile; the Big Sow's pen of rope fence.
  s.place(O, 'hay-trough', 66.5, 14.6, 2);
  s.place(O, 'water-trough', 78.5, 14.6, 2);
  s.place(O, 'haystack', 84.5, 20.6, 2.5);
  s.place(O, 'hay-round', 61.5, 23.4, 2);
  s.place(O, 'hay-bales', 86.5, 12.6, 2);
  s.place(O, 'hay-cart', 64.5, 9.6, 2);
  s.place(O, 'woodpile-big', 82.5, 25.2, 2);
  s.place(O, 'chopping-block', 79.5, 26.6, 1);
  s.place(O, 'well-roofed', 56.5, 15.6, 3);
  s.place(O, 'butter-churn', 59.5, 11.4, 1);
  s.place(O, 'plough', 44.5, 30.8, 2.5);
  s.place(O, 'covered-wagon', 37.5, 33.8, 3);
  for (let x = 62; x <= 86; x += 4) s.place(O, 'rope-fence', x, 6.6, 0.5);
  // The duck pond with reeds, and a bench under a tree.
  s.sprinkle({
    mix: [
      [O, 'fern', 2],
      [O, 'fern-low', 2],
      [G, 'shrub', 1],
    ],
    count: 24,
    room: 1.2,
    accept: (x, y) => blob(22, 18, 9, 7, 512)(x, y) && !pond(x, y),
  });
  s.place(O, 'bench', 22.5, 26.6, 1.5);
  s.place(G, 'oak', 16.5, 27.6, 3);
  s.place(O, 'signpost', 51.5, 35.6, 1);
  // Bramble hedges along the edges, and orchard trees by the east road.
  border(s, W, H, [[G, 'tall-hedge', 2], [G, 'hedge-bed', 1], ...LEAFY], 5, 513);
  s.sprinkle({
    mix: [
      [O, 'apple-tree', 2],
      [O, 'pear-tree', 1],
    ],
    count: 10,
    room: 3,
    area: [70, 30, 92, 38],
  });
  s.sprinkle({ mix: BUSHES, count: 40, room: 1.6, accept: (x, y) => !tilled(x, y) });
  s.sprinkle({
    mix: FLOWERS,
    count: 60,
    room: 1.1,
    accept: (x, y) => !tilled(x, y),
    cluster: { scale: 6, above: 0.4, seed: 514 },
  });
  s.sprinkle({ mix: GREY_ROCKS, count: 12, room: 2, accept: (x, y) => !tilled(x, y) });
  s.sprinkle({
    mix: [
      [O, 'barrel', 1],
      [O, 'sacks', 1],
      [O, 'bucket', 1],
    ],
    count: 8,
    room: 1.5,
    area: [56, 8, 90, 28],
  });
  return {
    id: MAPS.farm,
    name: 'opening.map.farm',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 4.5 * 32, y: 40.5 * 32 },
    atmosphere: {
      sun: { azimuth: 150, elevation: 50, shadows: 0.5, softness: 0.45, shading: 1 },
      fog: { color: '#fff4dc', density: 0.012, ground: 0.08, max: 0.25 },
      glow: { bloom: 0.25, lights: 0.4 },
      particles: [{ kind: 'leaves', count: 12 }],
    },
  };
}
