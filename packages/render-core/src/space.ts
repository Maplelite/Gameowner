import * as THREE from 'three';
import { worldToMap, type MapPoint } from '@mmorpg/shared';

/**
 * Coordinate conventions (shared with the server in @mmorpg/shared p2d). Map data is 2D
 * pixels with y pointing down the screen (south). The 3D world puts the ground on the XY
 * plane with Z up:
 *
 *   world X = map x,  world Y = -map y,  world Z = height in pixel units
 *
 * so north (smaller map y) is +Y, away from a camera that looks north.
 */
export type { MapPoint };

/**
 * A map point in the world: `mapToWorld` written out, so a per-frame call with `out`
 * makes no array (name tags and damage numbers place themselves with it every frame).
 */
export function toWorld(x: number, y: number, z = 0, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x, -y, z);
}

export function toMap(v: THREE.Vector3): MapPoint {
  return worldToMap(v.x, v.y);
}
