import * as THREE from 'three';
import {
  FOURSEASONS_ATLAS,
  FOURSEASONS_CELLS,
  laneArt,
  type LaneCells,
  type SideMapArt,
} from '@mmorpg/render-core';

/**
 * The tile sheet the lane is drawn with, in the editor: one image that both the 2D lane view
 * cuts cells out of and the 3D preview puts on a texture. It is the same fourSeasons sheet the
 * game draws with (`pnpm tiles:build` writes it into the editor too), so the ground being
 * painted is the ground the player will see.
 */
export interface LaneSheet {
  image: HTMLImageElement;
  columns: number;
  rows: number;
  cells: LaneCells;
  /** The same sheet as a texture, for the 3D preview. */
  art: SideMapArt;
}

export async function loadLaneSheet(): Promise<LaneSheet | null> {
  // The site root, not the editor's base: the game's assets are served from /assets/.
  const url = '/assets/tiles/fourseasons.png';
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`no tile sheet at ${url}`));
      img.src = url;
    });
    const texture = new THREE.Texture(image);
    texture.needsUpdate = true;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return {
      image,
      ...FOURSEASONS_ATLAS,
      cells: FOURSEASONS_CELLS,
      art: laneArt({ texture, ...FOURSEASONS_ATLAS }, FOURSEASONS_CELLS),
    };
  } catch {
    return null;
  }
}

/** Where a tile id is in the sheet, in its own pixels. */
export function tileSource(
  sheet: { columns: number; rows: number },
  id: number,
  cell: number,
): { sx: number; sy: number; size: number } {
  const index = Math.max(0, Math.min(sheet.columns * sheet.rows, Math.round(id)) - 1);
  return {
    sx: (index % sheet.columns) * cell,
    sy: Math.floor(index / sheet.columns) * cell,
    size: cell,
  };
}
