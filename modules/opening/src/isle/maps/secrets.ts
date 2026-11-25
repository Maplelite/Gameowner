import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import type { Rect } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { DARK_ROCKS, FLOWERS, G, O, raise } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

/**
 * The island's three secret places (opening.md A4b): Smugglers' Cove under the beach cliffs,
 * Glowmoss Grotto behind the cave's waterfall, and Kichi's Hollow on top of the north cliff.
 * No ring marks the way in or out; each way is an action spot (story/secrets.ts).
 */

/** Where each secret's way back stands, and where its treasure chest is, in tiles. */
export const SECRET_PLACES = {
  cove: { back: [24.5, 6.6], chest: [40.5, 13.6], arrive: [24.5, 9.5] },
  grotto: { back: [24.5, 38.6], chest: [24.5, 9.6], arrive: [24.5, 35.5] },
  hollow: { back: [16.5, 24.6], chest: [9.5, 9.6], arrive: [16.5, 21.5], cushion: [20.5, 11.6] },
} as const;

/** Their hunting spots (the Hollow has none: it is a quiet place). */
export const SECRET_SPOTS: Record<number, Record<string, Rect>> = {
  [MAPS.cove]: { cove_sand: [8, 12, 40, 28] },
  [MAPS.grotto]: { glow_floor: [8, 12, 40, 32] },
};

/** Smugglers' Cove: a hidden beach under the cliffs, a sea cave, a beached longboat and the smugglers' stores. */
export function coveMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const W = 48;
  const H = 40;
  const c = new IsleCanvas(W, H, terrains, 'Sand');
  c.use('Rock_Gray', 'ground1').use('Water_Deep', 'ground1', true);
  c.use('Water', 'ground2', true).use('Hole_Black', 'ground2', true);
  const cliff = (x: number, y: number) =>
    y < 3 + fbm(x, y, 5, 801) * 8 ||
    x < 1 + fbm(x, y, 5, 802) * 9 - (y > 26 ? 4 : 0) ||
    x > 47 - fbm(x, y, 5, 803) * 9 + (y > 26 ? 4 : 0);
  const sea = (x: number, y: number) => y > 31 + (fbm(x, 0, 7, 804) - 0.5) * 4;
  c.mark('Rock_Gray', cliff);
  c.mark('Water_Deep', (x, y) => y > 35 + fbm(x, 0, 5, 805) * 2);
  c.mark('Water', (x, y) => sea(x, y) && !cliff(x, y) && y < 37);
  c.mark('Hole_Black', blob(38, 6, 4, 3, 806));
  const g = c.paint();
  raise(g, (x, y) => cliff(x, y) && !blob(24.5, 5, 2.5, 3, 807)(x, y), 80);
  const s = new Scatter(c, () => false, 7801, ['Water', 'Water_Deep']);
  s.place(O, 'rowboat-long', 18, 30.6, 3);
  s.place(O, 'barrels', 36.5, 12.4, 2);
  s.place(O, 'mine-crate', 33.5, 10.6, 1.5);
  s.place(O, 'sacks', 43.5, 14.2, 1.5);
  s.place(O, 'lantern', 30.5, 9.4, 1);
  s.place(O, 'torch-post', 20.5, 8.4, 1);
  s.place(O, 'firewood', 12.5, 12.4, 1.5);
  s.sprinkle({
    mix: [
      [O, 'shell', 2],
      [O, 'conch', 1],
      [O, 'starfish', 2],
      [O, 'driftwood-small', 2],
      [O, 'driftwood', 1],
    ],
    count: 30,
    room: 1.4,
    area: [4, 8, 44, 31],
  });
  s.sprinkle({
    mix: [...DARK_ROCKS, [O, 'sand-rocks', 2]],
    count: 14,
    room: 2,
    area: [4, 8, 44, 31],
  });
  return {
    id: MAPS.cove,
    name: 'opening.map.cove',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 24.5 * 32, y: 9.5 * 32 },
    atmosphere: {
      sun: { azimuth: 210, elevation: 38, shadows: 0.6, softness: 0.4, shading: 1 },
      fog: { color: '#ffe2bd', density: 0.02, ground: 0.12, max: 0.3 },
      glow: { bloom: 0.4, lights: 0.8 },
    },
  };
}

/** Glowmoss Grotto: a round cavern behind the waterfall, glowing pools, blue moss and a forgotten lantern. */
export function grottoMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const W = 48;
  const H = 44;
  const c = new IsleCanvas(W, H, terrains, 'Rock_Dark');
  c.use('Dirt_Dark', 'ground1');
  c.use('Water_Purple', 'ground2', true).use('Water', 'ground2', true).use('Grass_Dark', 'ground2');
  const floor = (x: number, y: number) =>
    blob(24, 22, 19, 16, 901, 0.2)(x, y) ||
    path(
      [
        [24, 44],
        [24, 34],
      ],
      5,
      902,
    )(x, y);
  c.mark('Dirt_Dark', floor);

  c.mark(
    'Water_Purple',
    (x, y) => blob(14, 16, 4, 3, 904)(x, y) || blob(34, 26, 4.5, 3, 905)(x, y),
  );
  c.mark('Water', blob(30, 12, 3, 2, 906));
  c.mark(
    'Grass_Dark',
    (x, y) =>
      floor(x, y) &&
      fbm(x, y, 5, 903) > 0.6 &&
      !blob(14, 16, 6, 5, 907)(x, y) &&
      !blob(34, 26, 6.5, 5, 908)(x, y) &&
      !blob(30, 12, 5, 4, 909)(x, y),
  );
  const g = c.paint();
  raise(g, (x, y) => !floor(x, y), 96);
  const s = new Scatter(c, () => false, 7901, ['Water', 'Water_Purple', 'Rock_Dark']);
  s.place(O, 'lantern', 21.5, 10.4, 1);
  s.place(O, 'lantern', 27.5, 10.4, 1);
  s.place(O, 'ore-silver', 8.5, 24.4, 1.5);
  s.place(O, 'ore-gold', 39.5, 18.4, 1.5);
  s.sprinkle({
    mix: [
      [O, 'stalagmite', 2],
      [O, 'stalagmite-2', 2],
      [O, 'stalagmite-small', 3],
      [O, 'dark-stalagmite', 1],
    ],
    count: 40,
    room: 1.6,
    accept: floor,
  });
  s.sprinkle({ mix: DARK_ROCKS, count: 14, room: 2, accept: floor });
  return {
    id: MAPS.grotto,
    name: 'opening.map.grotto',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 24.5 * 32, y: 35.5 * 32 },
    atmosphere: {
      sun: { azimuth: 90, elevation: 70, shadows: 0.2, softness: 0.8, shading: 0.4 },
      fog: { color: '#1c2a3a', density: 0.06, ground: 0.35, max: 0.75 },
      glow: { bloom: 0.9, lights: 1.2 },
      particles: [
        { kind: 'fireflies', count: 60, color: '#8fd8ff', speed: 0.3 },
        { kind: 'motes', count: 30, color: '#b38cff', speed: 0.2 },
      ],
    },
  };
}

/** Kichi's Hollow: a sunny garden on the north cliff, a blossom tree, a pond, a cushion in the grass. */
export function hollowMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const W = 32;
  const H = 28;
  const c = new IsleCanvas(W, H, terrains, 'Grass');
  c.use('Grass_Light', 'ground1').use('Water', 'ground2', true).use('Dirt_Tan', 'ground2');
  const garden = blob(16, 14, 13, 11, 1001, 0.2);
  c.mark('Grass_Light', (x, y) => garden(x, y) && fbm(x, y, 5, 1002) > 0.45);
  c.mark('Water', blob(23, 18, 3.5, 2.5, 1003));
  c.mark(
    'Dirt_Tan',
    path(
      [
        [16, 28],
        [16, 20],
        [18, 14],
      ],
      1.6,
      1004,
    ),
  );
  const g = c.paint();
  raise(g, (x, y) => !garden(x, y), 64);
  const s = new Scatter(c, () => false, 8001, ['Water']);
  s.place(G, 'blossom-tree', 12.5, 12.6, 3);
  s.place(O, 'white-blossom', 25.5, 9.6, 3);
  const [kx, ky] = SECRET_PLACES.hollow.cushion;
  s.place(G, 'round-flower-bed', kx, ky, 1.5);
  s.place(O, 'statue-cat', 19.5, 7.6, 1.5);
  s.place(O, 'bench', 9.5, 17.6, 1.5);
  s.sprinkle({ mix: FLOWERS, count: 40, room: 1, accept: garden });
  s.sprinkle({
    mix: [
      [G, 'petal-1', 1],
      [G, 'petal-2', 1],
      [G, 'petal-5', 1],
    ],
    count: 24,
    room: 0.6,
    accept: garden,
  });
  s.sprinkle({
    mix: [
      [G, 'bush-round', 1],
      [G, 'bush-small', 1],
      [O, 'fern', 1],
    ],
    count: 10,
    room: 1.6,
    accept: garden,
  });
  return {
    id: MAPS.hollow,
    name: 'opening.map.hollow',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 16.5 * 32, y: 21.5 * 32 },
    atmosphere: {
      sun: { azimuth: 160, elevation: 60, shadows: 0.5, softness: 0.5, shading: 1 },
      fog: { color: '#fff3e0', density: 0.01, ground: 0.05, max: 0.2 },
      glow: { bloom: 0.4, lights: 0.4 },
      shafts: { intensity: 0.4, color: '#fff2cc', beams: 3, breathing: 0.2 },
      particles: [
        { kind: 'petals', count: 30 },
        { kind: 'fireflies', count: 20, color: '#fff2a8', speed: 0.3 },
      ],
    },
  };
}
