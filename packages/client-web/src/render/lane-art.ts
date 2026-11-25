import * as THREE from 'three';
import {
  FOURSEASONS_ATLAS,
  FOURSEASONS_CELLS,
  laneArt,
  type SideMapArt,
} from '@mmorpg/render-core';

/**
 * The lane's tile art: the fourSeasonsPlatformer terrain sheet (`pnpm tiles:build`), cut into
 * the four cells a lane is drawn with. Null when the sheet is missing — the lane is then
 * drawn flat, which is ugly but still the right shape.
 */
export async function loadLaneArt(base: string): Promise<SideMapArt | null> {
  try {
    const texture = await new THREE.TextureLoader().loadAsync(`${base}tiles/fourseasons.png`);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return laneArt({ texture, ...FOURSEASONS_ATLAS }, FOURSEASONS_CELLS);
  } catch {
    return null;
  }
}
