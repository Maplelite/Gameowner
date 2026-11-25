import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { BUSHES, clearOf, FLOWERS, G, O, PINES, raise } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const W = 80;
const H = 64;
/** East: down to the beach (low) and over to the meadow (high). */
export const CLIFFS_EXITS = { beach: [78.5, 50], meadow: [78.5, 14] } as const;

/** Its hunting spots (spots.ts). */
export const CLIFFS_SPOTS = SPOTS[MAPS.cliffs]!;

/**
 * Gull Cliffs (2-4): the island's west end. Wind-bent pines and heath on the high grass, a
 * rookery of white rocks where the gulls nest at the north-west point, grey cliffs dropping
 * to the sea on the west and south, and a sandy tide shelf below them reached by a path down.
 */
export function cliffsMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Grass');
  c.use('Sand', 'ground1').use('Grass_Light', 'ground1');
  c.use('Water', 'ground2', true).use('Dirt_Tan', 'ground2').use('Rock_White', 'ground2');
  /** The high ground: everything but the sea and the shelf. */
  const sea = (x: number, y: number) =>
    x < 4 + fbm(0, y, 8, 701) * 6 || y > 58 + fbm(x, 0, 8, 702) * 3;
  const shelf = blob(40, 52, 26, 7, 703, 0.2);
  const high = (x: number, y: number) =>
    !sea(x, y) && !shelf(x, y) && y < 44 + fbm(x, 0, 9, 704) * 4;
  c.mark('Sand', (x, y) => shelf(x, y) || (!high(x, y) && !sea(x, y)));
  c.mark('Grass_Light', (x, y) => high(x, y) && fbm(x, y, 7, 705) > 0.55);
  c.mark('Water', (x, y) => sea(x, y) && !shelf(x, y));
  const down = path(
    [
      [78, 50],
      [66, 48],
      [58, 44],
      [52, 38],
      [56, 30],
      [66, 20],
      [78, 14],
    ],
    2.6,
    706,
  );
  c.mark('Dirt_Tan', (x, y) => down(x, y) && !sea(x, y));
  c.mark('Rock_White', blob(20, 18, 10, 7, 707, 0.4));
  const g = c.paint();
  // The cliffs: the high ground stands 64 above the shelf and the sea, the path ramps down.
  raise(g, (x, y) => high(x, y) && !down(x, y), 64);
  raise(g, (x, y) => down(x, y) && y < 40, 64);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (down(x + 0.5, y + 0.5) && y >= 40 && y <= 46) g.setRamp(x, y, true);

  const s = new Scatter(
    c,
    clearOf({
      exits: Object.values(CLIFFS_EXITS),
      spots: Object.values(CLIFFS_SPOTS),
      paths: [down],
      open: 0.65,
      seed: 708,
    }),
    7701,
    ['Water'],
  );
  // The rookery: white rocks and shells, feathers on the stone.
  for (const [x, y, o] of [
    [13.5, 13.6, 'slab'],
    [17.5, 11.4, 'rock-pile-grey'],
    [25.5, 12.6, 'standing-rock'],
    [28.5, 16.4, 'slab'],
    [12.5, 21.6, 'rock-pile-grey'],
    [16.5, 25.4, 'pebbles'],
    [24.5, 24.6, 'slab'],
    [30.5, 22.4, 'pebbles'],
    [21.5, 18.4, 'rock-stack'],
  ] as const)
    s.place(O, o, x, y, 1.5);
  s.sprinkle({
    mix: [
      [O, 'shell', 1],
      [O, 'pebbles', 1],
    ],
    count: 14,
    room: 1,
    area: [10, 10, 32, 28],
  });
  // A fallen cairn and a lookout bench where the path tops the cliff.
  s.place(O, 'rock-stack', 58.5, 26.6, 2.5);
  s.place(O, 'rock-pile-grey', 60.5, 28.4, 1.5);
  s.place(O, 'bench', 70.5, 20.4, 1.5);
  s.place(O, 'signpost', 74.5, 17.6, 1);
  // Wind-bent pines and heather on the heights; ferns and driftwood on the shelf below.
  s.sprinkle({
    mix: PINES,
    count: 40,
    room: 2.5,
    accept: high,
    cluster: { scale: 8, above: 0.45, seed: 709 },
  });
  s.sprinkle({ mix: BUSHES, count: 40, room: 1.6, accept: high });
  s.sprinkle({
    mix: [
      [G, 'flowers-purple', 3],
      [G, 'flowers-blue', 1],
      [G, 'flowers-yellow', 1],
    ],
    count: 70,
    room: 1.1,
    accept: high,
    cluster: { scale: 6, above: 0.4, seed: 710 },
  });
  s.sprinkle({ mix: FLOWERS, count: 20, room: 1.2, accept: high });
  s.sprinkle({
    mix: [
      [O, 'driftwood', 2],
      [O, 'driftwood-small', 2],
      [O, 'shell', 2],
      [O, 'starfish', 1],
      [O, 'sand-rocks', 1],
    ],
    count: 40,
    room: 1.4,
    accept: (x, y) => shelf(x, y),
  });
  s.sprinkle({
    mix: [
      [O, 'dark-rocks', 1],
      [O, 'dark-rocks-3', 1],
      [O, 'mossy-boulder', 1],
    ],
    count: 16,
    room: 2,
    accept: (x, y) => shelf(x, y) || (sea(x + 2, y) === false && sea(x - 2, y)),
  });
  s.place(O, 'rowboat', 30.5, 56.8, 2);
  for (const [x, y, o] of [
    [22.5, 50.6, 'driftwood'],
    [36.5, 48.4, 'sand-boulder'],
    [44.5, 54.6, 'driftwood-bent'],
    [52.5, 49.6, 'sand-rocks'],
    [27.5, 53.4, 'starfish'],
    [48.5, 56.4, 'shell'],
    [58.5, 52.4, 'driftwood-small'],
  ] as const)
    s.place(O, o, x, y, 1.5);
  return {
    id: MAPS.cliffs,
    name: 'opening.map.cliffs',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 75.5 * 32, y: 50.5 * 32 },
    atmosphere: {
      sun: { azimuth: 200, elevation: 46, shadows: 0.55, softness: 0.4, shading: 1 },
      fog: { color: '#e8f4ff', density: 0.018, ground: 0.12, max: 0.3, wisps: 0.3 },
      glow: { bloom: 0.25, lights: 0.3 },
      particles: [{ kind: 'leaves', count: 14, speed: 1.6 }],
    },
  };
}
