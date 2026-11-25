export interface TiltShiftSettings {
  /** Screen height of the sharp band, 0 (bottom) to 1 (top). */
  focus: number;
  /** Blur strength; 0 turns the effect off. */
  strength: number;
}

export const DEFAULT_TILT_SHIFT: TiltShiftSettings = { focus: 0.5, strength: 2 };

/*
 * Tilt-shift (visual reference, third shot; B2.9): sharp around the focus line, blurring
 * toward the top and bottom of the screen. It is the cheap screen-band mode of the post
 * pipeline's depth of field (atmosphere/post.ts): one half-size blur and the composite,
 * on phones too (owner, 30 October: no cut effects). A map's `tilt_shift` turns it on;
 * a map's depth of field by distance (B2.17) replaces it when both are set.
 */
