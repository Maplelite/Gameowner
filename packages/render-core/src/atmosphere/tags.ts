import type * as THREE from 'three';

/**
 * The object layer only the sun's shadow camera renders: every caster mesh (a wall chunk,
 * a sprite batch stood up toward the sun) lives here and nowhere else, so the main camera
 * never draws it and the shadow pass needs no material swaps.
 */
export const SHADOW_LAYER = 7;

/**
 * How the atmosphere treats a material (`material.userData.atmosphere`):
 * - surface: tiles and sprites; fogged, sun-shaded and shadowed while the atmosphere is on;
 * - caster: drawn into the sun's shadow map;
 * - baked-shadow: the soft blob and baked shadows, hidden while sun shadows are on;
 * - light: object light pools and beams, shown while the map's lights are on.
 */
export type AtmosphereTag = 'surface' | 'caster' | 'baked-shadow' | 'light';

export function tagMaterial<M extends THREE.Material>(material: M, tag: AtmosphereTag): M {
  material.userData.atmosphere = tag;
  return material;
}
