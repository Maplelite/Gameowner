import { FACTIONS, MAPS } from '../ids.js';
import { BUILDING_TILES as B } from '@mmorpg/sdk';

/**
 * The twin kingdoms (opening.md A8): Aurenhold and Solmara. A capital is built from one
 * layout (`layout.ts`) fed with a kingdom's data, so the two are fair by construction and a
 * change to the layout reaches both.
 */
export type Realm = 'aurenhold' | 'solmara';

/** The buildings every capital has, by what they are for (the Aurenhold names first). */
export const BUILDING_KEYS = [
  'showcase', // Shard Cathedral / Lampwrights' Hall
  'keep', // Lantern Order Keep / Lampwrights' Guild house
  'hallShield', // Shieldhall / Bronze Yard
  'hallLibrary', // Starlit Library / Sun Observatory
  'hallBow', // Bow Lodge / Caravan Bowyers
  'hallQuiet', // Quiet House / Velvet Arcade
  'hallChapel', // Shard Chapel / Sun Chapel
  'forge', // Great Forge / Sun Forge
  'inn', // Inn and storage
  'auction', // Auction and Guild Hall
] as const;
export type BuildingKey = (typeof BUILDING_KEYS)[number];

export interface Kingdom {
  key: Realm;
  /** The side's id (`FACTIONS`). */
  side: number;
  /** The capital's map id, and where its interiors start. */
  map: number;
  /** Interior maps by building; a kingdom whose interiors are not built yet leaves it out. */
  rooms: Partial<Record<BuildingKey, number>>;
  /** Portal ids: out of the capital's doors, and back out of the rooms. */
  portalBase: number;
  /** Text key of the capital's name. */
  nameKey: string;
  /** The first number of the capital's people (`CAPITAL_NPC_BASE`). */
  npcBase: number;
  /** Roof tiles (slopes, eaves, top), wall and window of its houses. */
  style: {
    roof: readonly [number, number, number];
    wall: number;
    door: number;
    window: number;
  };
  /** The map's look (atmosphere), in the core-world format. */
  atmosphere: Record<string, unknown>;
}

const ROOF_SLATE = [B.slateRoof, B.slateEave, B.roofCap] as const;
const ROOF_RED = [B.redRoof, B.redRoof, B.roofCap] as const;

/**
 * Candlemere: a cool morning (sun at 120 degrees, 40 up), fog `#d4e4ea` with heavy mist at the
 * falls, light shafts, lamps lit all day, a medium depth blur (opening.md A5).
 */
export const AURENHOLD: Kingdom = {
  key: 'aurenhold',
  side: FACTIONS.aurenhold,
  map: MAPS.candlemere,
  rooms: {
    showcase: MAPS.cathedral,
    keep: MAPS.keep,
    hallShield: MAPS.shieldhall,
    hallLibrary: MAPS.library,
    hallBow: MAPS.bowLodge,
    hallQuiet: MAPS.quietHouse,
    hallChapel: MAPS.chapel,
    forge: MAPS.forge,
    inn: MAPS.cmInn,
    auction: MAPS.auction,
  },
  portalBase: 3000,
  nameKey: 'opening.map.candlemere',
  npcBase: 300,
  style: { roof: ROOF_SLATE, wall: B.creamStone, door: B.stoneDoor, window: B.litWindow },
  atmosphere: {
    sun: { azimuth: 120, elevation: 40, shadows: 0.5, softness: 0.5, shading: 1 },
    fog: {
      color: '#d4e4ea',
      density: 0.03,
      start: 6,
      ground: 0.2,
      height: 3,
      max: 0.5,
      wisps: 0.4,
    },
    depth_of_field: { blur: 3, near: 4, far: 8, range: 12 },
    shafts: { intensity: 0.45, color: '#eef6ff', beams: 5, breathing: 0.2 },
    glow: { bloom: 0.4, lights: 0.8 },
  },
};

/**
 * Port Saffron: warm and bright. G7 builds only its outside, so the ferry has somewhere to
 * land; G8 adds the interiors and people.
 */
export const SOLMARA: Kingdom = {
  key: 'solmara',
  side: FACTIONS.solmara,
  map: MAPS.portSaffron,
  rooms: {},
  portalBase: 3300,
  nameKey: 'opening.map.port-saffron',
  npcBase: 400,
  style: { roof: ROOF_RED, wall: B.brick, door: B.door, window: B.flowerWindow },
  atmosphere: {
    sun: { azimuth: 200, elevation: 55, shadows: 0.5, softness: 0.4, shading: 1 },
    fog: { color: '#f6e6c8', density: 0.015, start: 8, ground: 0.08, max: 0.3 },
    glow: { bloom: 0.35, lights: 0.6 },
  },
};

export const KINGDOMS: readonly Kingdom[] = [AURENHOLD, SOLMARA];
