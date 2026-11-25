import * as THREE from 'three';
import type { UvRect } from '../tileset.js';
import type { Raster } from './raster.js';

/** A texture made from a Raster. Row 0 of the raster is the top of the image. */
export function rasterTexture(r: Raster): THREE.DataTexture {
  const t = new THREE.DataTexture(r.pixels, r.width, r.height);
  t.needsUpdate = true;
  return t;
}

/**
 * UVs for a pixel rectangle of a raster texture, or of an image texture loaded with
 * flipY off, oriented for sprites (v0 at the feet), inset by half a texel against bleeding.
 */
export function rasterUv(
  r: { width: number; height: number },
  x: number,
  y: number,
  w: number,
  h: number,
): UvRect {
  const iu = 0.5 / r.width;
  const iv = 0.5 / r.height;
  return {
    u0: x / r.width + iu,
    u1: (x + w) / r.width - iu,
    v0: (y + h) / r.height - iv,
    v1: y / r.height + iv,
  };
}
