import type { Terrain } from '@mmorpg/sdk';
import type { Atlases, IsleMap } from '../map.js';
import { beachMap } from './beach.js';
import { caveMap } from './cave.js';
import { cliffsMap } from './cliffs.js';
import { farmMap } from './farm.js';
import { marshMap } from './marsh.js';
import { meadowMap } from './meadow.js';
import { orchardMap } from './orchard.js';
import { ruinsMap } from './ruins.js';
import { coveMap, grottoMap, hollowMap } from './secrets.js';

/** Every walkable map of Firstlight Isle but Tidewick and its rooms (opening.md A4b). */
export function islandMaps(terrains: readonly Terrain[], atlases: Atlases): IsleMap[] {
  return [
    beachMap,
    cliffsMap,
    meadowMap,
    farmMap,
    marshMap,
    caveMap,
    orchardMap,
    ruinsMap,
    coveMap,
    grottoMap,
    hollowMap,
  ].map((build) => build(terrains, atlases));
}
