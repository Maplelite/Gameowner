import { P2DCamera } from './camera.js';
import type { MapPoint } from './space.js';

/**
 * The side-view camera (design 3.2, side view): the same perspective camera as P2D, tilted
 * only a little so the lane keeps a slight depth, close enough that a 64 px body reads at
 * about a tenth of the screen, and looking above the body's feet so the ground sits low in
 * the frame and there is room to see what is being jumped onto.
 *
 * The lane is two tiles deep (64 px): the body walks inside it, and the renderer draws the
 * map's cross-section at its front edge. Positions are map pixels, x along the level and z
 * up, as everywhere in the engine.
 */

export interface PlatformerCameraSettings {
  /** Vertical field of view in degrees. */
  fov: number;
  /**
   * Elevation of the view above the ground, in degrees: low, so the lane reads as a side
   * view with a little depth rather than a board seen from above.
   */
  pitch: number;
  /** Pixels of level across the screen at zoom 1. */
  width: number;
  /** The walkable lane's depth in pixels. */
  lane: number;
  /**
   * How far above the feet the camera looks, in pixels: the body then sits low in the frame.
   */
  lookUp: number;
  /** How far ahead of the body the camera leads it, as a fraction of its speed. */
  lead: number;
  /** How fast the camera catches up, per second. */
  followRate: number;
}

export const PLATFORMER_CAMERA: PlatformerCameraSettings = {
  fov: 30,
  pitch: 12,
  // Ten 32 px tiles across, so a body reads at about a seventh of the screen's width and
  // what it jumps onto is visible without squinting (owner: zoom the camera in).
  width: 320,
  lane: 64,
  lookUp: 56,
  lead: 0.18,
  followRate: 12,
};

/** The tile size the engine is authored in: a lane of two of them. */
export const TILE = 32;

export class PlatformerCamera extends P2DCamera {
  readonly platformer: PlatformerCameraSettings;

  constructor(settings: Partial<PlatformerCameraSettings> = {}) {
    const s = { ...PLATFORMER_CAMERA, ...settings };
    super({
      fov: s.fov,
      pitch: s.pitch,
      tilesWide: s.width / TILE,
      // The view is as tall as the screen's shape makes it; this keeps the base distance
      // keyed to the width, which is what a side view cares about.
      tilesHigh: 0,
      followRate: s.followRate,
    });
    this.platformer = s;
  }

  /** The walkable lane's depth, in pixels. */
  get lane(): number {
    return this.platformer.lane;
  }

  /**
   * Follows a body by its feet: the camera looks `lookUp` above them, so the ground stays
   * low in the frame. `vx` (pixels a second) leads the view the way the body runs.
   */
  followBody(feet: MapPoint, z: number, vx = 0): void {
    this.follow({ x: feet.x + vx * this.platformer.lead, y: feet.y }, z + this.platformer.lookUp);
  }

  /** Jumps straight to a body (a map change, a teleport). */
  snapToBody(feet: MapPoint, z: number): void {
    this.snap({ x: feet.x, y: feet.y }, z + this.platformer.lookUp);
  }
}
