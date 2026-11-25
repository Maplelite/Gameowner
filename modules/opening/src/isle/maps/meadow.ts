import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { BUSHES, clearOf, FLOWERS, G, GREY_ROCKS, LEAFY, O, raise, border } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, curve, distTo, fbm, path } from '../shape.js';

const W = 96;
const H = 72;
/** South to Tidewick, east to the marsh, north the cave mouth, west to Gull Cliffs. */
export const MEADOW_EXITS = {
  south: [48, 70],
  east: [94.5, 36],
  cave: [48, 3.5],
  west: [1.5, 30],
} as const;
/** The loose board in the Old Windbreak's fence: Kichi's Hollow (opening.md A4b). */
export const HOLLOW_GAP = [13.5, 9.6] as const;

/**
 * Petal Meadow (3-6): wildflowers and blossom groves, a brook from the north-west hills to
 * the south-east with stepping stones, the Old Windbreak's stone walls, and grass cliffs
 * along the north with the cave mouth in them.
 */
export function meadowMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Grass');
  const spots = SPOTS[MAPS.meadow]!;
  c.use('Grass_Light', 'ground1').use('Dirt_Tan', 'ground2').use('Water', 'ground2', true);
  c.mark('Grass_Light', (x, y) => fbm(x, y, 9, 101) > 0.56);
  // The roads: the town road up the middle to the cave, a lane east to the marsh, one west.
  const road = path(
    [
      [48, 72],
      [46, 62],
      [52, 50],
      [47, 36],
      [44, 22],
      [49, 10],
      [48, 4],
    ],
    2.8,
    102,
  );
  const east = path(
    [
      [50, 42],
      [60, 36],
      [70, 41],
      [82, 35],
      [96, 36],
    ],
    2.4,
    103,
  );
  const west = path(
    [
      [46, 34],
      [36, 28],
      [24, 33],
      [12, 28],
      [0, 30],
    ],
    2.2,
    104,
  );
  // The brook, from the north-west hills to the south-east, under the roads at fords.
  const brookLine = curve([
    [6, 0],
    [12, 14],
    [24, 22],
    [36, 30],
    [44, 44],
    [62, 54],
    [80, 60],
    [96, 64],
  ]);
  const brook = (x: number, y: number) => distTo(brookLine, x, y) < 1.3 + fbm(x, y, 5, 105) * 0.9;
  const ford = (x: number, y: number) => road(x, y) || east(x, y) || west(x, y);
  c.mark('Water', (x, y) => brook(x, y) && !ford(x, y));
  c.mark('Dirt_Tan', (x, y) => ford(x, y));
  const g = c.paint();
  // The grass cliffs along the north; the cave mouth is a cut in them.
  const cliff = (x: number, y: number) => y < 6 + fbm(x, 0, 10, 106) * 5 && Math.abs(x - 48) > 4.5;
  raise(g, cliff, 48);

  const s = new Scatter(
    c,
    clearOf({
      exits: Object.values(MEADOW_EXITS),
      spots: Object.values(spots),
      paths: [road, east, west],
      seed: 107,
    }),
    7101,
    ['Water'],
  );
  s.place(O, 'mine-entrance', 48, 2.6, 4);
  s.place(O, 'torch-post', 45, 6.4, 1);
  s.place(O, 'torch-post', 51, 6.4, 1);
  // The Old Windbreak: low stone walls of piled rock and a rope fence, around the old field.
  for (let x = 8; x <= 36; x += 2.4)
    if (Math.abs(x - 13.5) > 1.5) s.place(O, 'rock-pile-grey', x, 11, 0.8);
  for (let y = 13.4; y <= 35; y += 2.4) s.place(O, 'rock-pile-grey', 8, y, 0.8);
  s.place(O, 'rope-fence', 22, 11.6, 0.5);
  s.place(O, 'scarecrow', 30.5, 24.6, 1.5);
  s.place(G, 'dolmen', 22.5, 18.4, 3);
  // Stepping stones on the brook and the grove by the bridge.
  for (const [x, y] of [
    [28.5, 25.4],
    [30.5, 26.9],
    [57.5, 52.4],
    [59.5, 53.4],
    [71.5, 57.4],
  ] as const)
    s.place(O, 'flat-rock', x, y, 0.5);
  s.sprinkle({
    mix: [
      [G, 'blossom-tree', 4],
      [G, 'fruit-tree', 1],
      [O, 'white-blossom', 2],
    ],
    count: 30,
    room: 2.8,
    cluster: { scale: 10, above: 0.5, seed: 108 },
  });
  border(s, W, H, LEAFY, 6, 109, { n: false, s: true, w: true, e: true });
  s.sprinkle({ mix: LEAFY, count: 12, room: 3, area: [2, 8, 93, 20] });
  s.sprinkle({ mix: BUSHES, count: 70, room: 1.6, cluster: { scale: 6, above: 0.45, seed: 110 } });
  s.sprinkle({
    mix: FLOWERS,
    count: 150,
    room: 1.1,
    cluster: { scale: 7, above: 0.35, seed: 111 },
  });
  s.sprinkle({
    mix: [
      [G, 'petal-1', 1],
      [G, 'petal-2', 1],
      [G, 'petal-3', 1],
      [G, 'petal-4', 1],
    ],
    count: 60,
    room: 0.8,
  });
  s.sprinkle({
    mix: GREY_ROCKS,
    count: 26,
    room: 2,
    cluster: { scale: 8, above: 0.55, seed: 112 },
  });
  s.sprinkle({
    mix: [
      [O, 'mossy-boulder', 1],
      [O, 'round-rock', 1],
    ],
    count: 10,
    room: 1.5,
    accept: (x, y) => brook(x - 1.5, y) || brook(x + 1.5, y),
  });
  // The bench and well by the town road, where people stop.
  s.place(O, 'well-stone', 40.5, 56.4, 2.5);
  s.place(O, 'bench', 54.5, 58.6, 1.5);
  s.place(O, 'signpost', 51.5, 39.6, 1);
  return {
    id: MAPS.meadow,
    name: 'opening.map.meadow',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 48.5 * 32, y: 67.5 * 32 },
    atmosphere: {
      sun: { azimuth: 140, elevation: 52, shadows: 0.5, softness: 0.45, shading: 1 },
      fog: { color: '#eaf6ff', density: 0.015, ground: 0.1, max: 0.3 },
      glow: { bloom: 0.25, lights: 0.4 },
      particles: [{ kind: 'petals', count: 26 }],
    },
  };
}

/** A blob test exported for the Hollow's own map (the same garden from below). */
export const meadowPond = blob(80, 14, 5, 3, 113);
