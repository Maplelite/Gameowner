import { MOB_INFO } from '../../shared/classes';
import { TerrainMap, buildTerrain, type SurfaceKind, type TerrainSegment } from '../../shared/terrain';
import type { MapInfo, MobKind, Npc, Portal } from '../../shared/protocol';

export interface MobSpawn {
  kind: MobKind;
  x: number;
  y: number;
}

export interface MapDef {
  info: MapInfo;
  surfaces: TerrainSegment[];
  terrain: TerrainMap;
  portals: Portal[];
  npcs: Npc[];
  mobs: MobSpawn[];
  spawn: { x: number; y: number };
}

export { MOB_INFO };

type Pt = [number, number];

interface Chain {
  points: Pt[];
  kind?: SurfaceKind;
  layer?: number;
  noDrop?: boolean;
}

const GROUND_Y = 620;

function defineMap(spec: {
  id: string;
  name: string;
  width: number;
  height: number;
  theme: MapInfo['theme'];
  spawn: Pt;
  chains: Chain[];
  portals: Portal[];
  npcs: Npc[];
  mobs: MobSpawn[];
}): MapDef {
  const surfaces = buildTerrain(spec.chains);
  return {
    info: {
      id: spec.id,
      name: spec.name,
      width: spec.width,
      height: spec.height,
      theme: spec.theme,
      // Extra room below the ground so the camera can keep the character centred
      // on short viewports instead of pinning the map to the top edge.
      bounds: { left: 0, top: -120, right: spec.width, bottom: spec.height + 260 },
    },
    surfaces,
    terrain: new TerrainMap(surfaces),
    portals: spec.portals,
    npcs: spec.npcs,
    mobs: spec.mobs,
    spawn: { x: spec.spawn[0], y: spec.spawn[1] },
  };
}

/** Base terrain chain, flat so mob patrols stay grounded. */
const ground = (w: number): Chain => ({ points: [[0, GROUND_Y], [w, GROUND_Y]], kind: 'ground' });
const ledge = (x: number, y: number, w: number, kind: SurfaceKind = 'ledge'): Chain => ({
  points: [[x, y], [x + w, y]],
  kind,
});

const AMHERST: MapDef = defineMap({
  id: 'amherst',
  name: 'Amherst',
  width: 2000,
  height: 720,
  theme: 'town',
  spawn: [320, GROUND_Y],
  chains: [
    ground(2000),
    ledge(250, 520, 190, 'roof'),
    ledge(520, 430, 150, 'roof'),
    // Sloped walkway: one chain, three segments (walking follows prev/next).
    { points: [[820, 520], [900, 506], [1000, 510], [1030, 520]], kind: 'ledge' },
    ledge(1100, 430, 170, 'stone'),
    ledge(1380, 520, 200, 'roof'),
    { points: [[1660, 440], [1750, 424], [1830, 440]], kind: 'stone' },
  ],
  portals: [{ id: 'a1', x: 1900, y: GROUND_Y, w: 84, h: 116, label: 'Snail Garden', to: 'snailGarden', spawnX: 150, spawnY: GROUND_Y }],
  npcs: [{ id: 'sera', name: 'Sera', x: 760, y: GROUND_Y, kind: 'shop' }],
  mobs: [],
});

const SNAIL_GARDEN: MapDef = defineMap({
  id: 'snailGarden',
  name: 'Snail Garden',
  width: 2400,
  height: 720,
  theme: 'meadow',
  spawn: [160, GROUND_Y],
  chains: [
    ground(2400),
    // Ledge that ramps down onto the ground, then continues into the next ledge.
    { points: [[300, 520], [480, 520], [520, 556], [560, 590], [600, 620]], kind: 'ledge' },
    ledge(560, 440, 160),
    ledge(860, 520, 200),
    ledge(1180, 440, 180),
    ledge(1460, 520, 200),
    ledge(1760, 440, 190),
    ledge(2040, 520, 200),
    ledge(700, 330, 150),
    ledge(1620, 330, 160, 'stone'),
  ],
  portals: [
    { id: 'sg1', x: 60, y: GROUND_Y, w: 84, h: 112, label: 'Amherst', to: 'amherst', spawnX: 1820, spawnY: GROUND_Y },
    { id: 'sg2', x: 2320, y: GROUND_Y, w: 84, h: 112, label: 'Henesys Hunting Ground I', to: 'henesys', spawnX: 150, spawnY: GROUND_Y },
  ],
  npcs: [],
  mobs: [
    { kind: 'snail', x: 420, y: GROUND_Y },
    { kind: 'snail', x: 1000, y: GROUND_Y },
    { kind: 'snail', x: 1560, y: GROUND_Y },
    { kind: 'snail', x: 2080, y: GROUND_Y },
    { kind: 'blueSnail', x: 660, y: GROUND_Y },
    { kind: 'blueSnail', x: 1300, y: GROUND_Y },
    { kind: 'blueSnail', x: 1820, y: GROUND_Y },
    { kind: 'shroom', x: 860, y: GROUND_Y },
    { kind: 'shroom', x: 2200, y: GROUND_Y },
    { kind: 'redSnail', x: 1700, y: GROUND_Y },
  ],
});

const HENESYS: MapDef = defineMap({
  id: 'henesys',
  name: 'Henesys Hunting Ground I',
  width: 2800,
  height: 720,
  theme: 'meadow',
  spawn: [180, GROUND_Y],
  chains: [
    ground(2800),
    { points: [[260, 520], [450, 520], [520, 540], [560, 580], [600, 620]], kind: 'ledge' },
    ledge(540, 440, 170),
    ledge(840, 530, 220),
    ledge(1180, 450, 200),
    ledge(1470, 540, 200),
    ledge(1760, 440, 200),
    ledge(2060, 520, 220),
    ledge(2360, 430, 200),
    ledge(640, 330, 140),
    ledge(1600, 320, 160, 'stone'),
    ledge(2260, 330, 150),
  ],
  portals: [
    { id: 'h1', x: 60, y: GROUND_Y, w: 84, h: 112, label: 'Snail Garden', to: 'snailGarden', spawnX: 2220, spawnY: GROUND_Y },
    { id: 'h2', x: 2720, y: GROUND_Y, w: 84, h: 112, label: 'Ellinia Forest', to: 'ellinia', spawnX: 150, spawnY: GROUND_Y },
  ],
  npcs: [],
  mobs: [
    { kind: 'slime', x: 520, y: GROUND_Y },
    { kind: 'slime', x: 1320, y: GROUND_Y },
    { kind: 'slime', x: 2120, y: GROUND_Y },
    { kind: 'pig', x: 820, y: GROUND_Y },
    { kind: 'pig', x: 1720, y: GROUND_Y },
    { kind: 'orangeMushroom', x: 1120, y: GROUND_Y },
    { kind: 'orangeMushroom', x: 2420, y: GROUND_Y },
    { kind: 'ribbonPig', x: 1960, y: GROUND_Y },
  ],
});

const ELLINIA: MapDef = defineMap({
  id: 'ellinia',
  name: 'Ellinia Forest',
  width: 2600,
  height: 720,
  theme: 'forest',
  spawn: [170, GROUND_Y],
  chains: [
    ground(2600),
    ledge(240, 530, 180, 'stone'),
    // Two stone ledges joined by a down-slope in a single chain.
    { points: [[520, 450], [690, 450], [740, 490], [800, 515], [860, 520], [1080, 520]], kind: 'stone' },
    ledge(1180, 420, 200, 'stone'),
    ledge(1480, 520, 180),
    ledge(1780, 430, 220, 'stone'),
    ledge(2080, 520, 200),
    ledge(2350, 430, 180, 'stone'),
    ledge(700, 330, 150),
    ledge(1400, 300, 160, 'stone'),
    ledge(1980, 330, 150),
  ],
  portals: [
    { id: 'e1', x: 60, y: GROUND_Y, w: 84, h: 112, label: 'Henesys Hunting Ground I', to: 'henesys', spawnX: 2620, spawnY: GROUND_Y },
    { id: 'e2', x: 2520, y: GROUND_Y, w: 84, h: 112, label: 'Kerning City Construction Site', to: 'kerning', spawnX: 150, spawnY: GROUND_Y },
  ],
  npcs: [],
  mobs: [
    { kind: 'stump', x: 460, y: GROUND_Y },
    { kind: 'stump', x: 1240, y: GROUND_Y },
    { kind: 'stump', x: 2040, y: GROUND_Y },
    { kind: 'darkStump', x: 920, y: GROUND_Y },
    { kind: 'darkStump', x: 1740, y: GROUND_Y },
    { kind: 'slime', x: 640, y: GROUND_Y },
    { kind: 'greenMushroom', x: 1460, y: GROUND_Y },
    { kind: 'greenMushroom', x: 2320, y: GROUND_Y },
  ],
});

const KERNING: MapDef = defineMap({
  id: 'kerning',
  name: 'Kerning City Construction Site',
  width: 2600,
  height: 720,
  theme: 'forest',
  spawn: [170, GROUND_Y],
  chains: [
    ground(2600),
    ledge(280, 520, 200, 'stone'),
    ledge(600, 430, 180, 'stone'),
    ledge(920, 520, 200, 'stone'),
    ledge(1240, 420, 200, 'stone'),
    ledge(1560, 520, 200, 'stone'),
    ledge(1880, 430, 200, 'stone'),
    ledge(2180, 520, 220, 'stone'),
    ledge(760, 300, 140, 'stone'),
    ledge(1720, 300, 150, 'stone'),
  ],
  portals: [
    { id: 'k1', x: 60, y: GROUND_Y, w: 84, h: 112, label: 'Ellinia Forest', to: 'ellinia', spawnX: 2420, spawnY: GROUND_Y },
    { id: 'k2', x: 2520, y: GROUND_Y, w: 84, h: 112, label: 'The Land of Wild Boar', to: 'perion', spawnX: 150, spawnY: GROUND_Y },
  ],
  npcs: [],
  mobs: [
    { kind: 'stirge', x: 540, y: GROUND_Y },
    { kind: 'stirge', x: 1080, y: GROUND_Y },
    { kind: 'stirge', x: 1660, y: GROUND_Y },
    { kind: 'stirge', x: 2260, y: GROUND_Y },
    { kind: 'bubbling', x: 780, y: GROUND_Y },
    { kind: 'bubbling', x: 1420, y: GROUND_Y },
    { kind: 'bubbling', x: 2020, y: GROUND_Y },
    { kind: 'greenMushroom', x: 2440, y: GROUND_Y },
  ],
});

const PERION: MapDef = defineMap({
  id: 'perion',
  name: 'The Land of Wild Boar',
  width: 2800,
  height: 720,
  theme: 'rocky',
  spawn: [170, GROUND_Y],
  chains: [
    ground(2800),
    ledge(300, 520, 190, 'stone'),
    ledge(620, 430, 180, 'stone'),
    ledge(940, 520, 210, 'stone'),
    ledge(1280, 430, 200, 'stone'),
    ledge(1620, 520, 200, 'stone'),
    ledge(1960, 430, 210, 'stone'),
    // Last ledge runs into a ramp that meets the ground.
    { points: [[2300, 520], [2500, 520], [2560, 556], [2620, 590], [2680, 620]], kind: 'stone' },
    ledge(820, 300, 150, 'stone'),
    ledge(1800, 300, 160, 'stone'),
  ],
  portals: [{ id: 'p1', x: 60, y: GROUND_Y, w: 84, h: 112, label: 'Kerning City Construction Site', to: 'kerning', spawnX: 2420, spawnY: GROUND_Y }],
  npcs: [],
  mobs: [
    { kind: 'wildBoar', x: 620, y: GROUND_Y },
    { kind: 'wildBoar', x: 1380, y: GROUND_Y },
    { kind: 'wildBoar', x: 2180, y: GROUND_Y },
    { kind: 'fireBoar', x: 1020, y: GROUND_Y },
    { kind: 'fireBoar', x: 1820, y: GROUND_Y },
    { kind: 'fireBoar', x: 2520, y: GROUND_Y },
    { kind: 'darkStump', x: 400, y: GROUND_Y },
  ],
});

export const MAPS: Record<string, MapDef> = {
  amherst: AMHERST,
  snailGarden: SNAIL_GARDEN,
  henesys: HENESYS,
  ellinia: ELLINIA,
  kerning: KERNING,
  perion: PERION,
};

export const START_MAP = 'amherst';
