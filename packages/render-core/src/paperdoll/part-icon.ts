import { composeFrame } from './compose.js';
import type { Look, PaperdollLibrary } from './look.js';
import type { Direction, SpritePreset } from '../sprites/preset.js';
import type { Raster } from '../sprites/raster.js';

/**
 * A picture of what a look wears, for an item's icon: the frame composed and then cut to
 * the pixels the parts draw. A sword in a 64 px frame is a thin line beside a body that is
 * not there, so the frame is cropped rather than shrunk: the icon is the item's own art,
 * taken from the pack exactly as the character wears it.
 */
export interface PartIcon {
  width: number;
  height: number;
  /** RGBA, the crop's rows in order. */
  pixels: Uint8ClampedArray;
}

/** The drawn part of a raster, or undefined when it draws nothing. */
export function cropRaster(raster: Raster, cut = 8): PartIcon | undefined {
  let [x0, y0, x1, y1] = [raster.width, raster.height, -1, -1];
  for (let y = 0; y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      if ((raster.alpha(x, y) ?? 0) < cut) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return undefined;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * raster.width + x0) * 4;
    pixels.set(raster.pixels.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, pixels };
}

/** The frame a look draws, cut to what it draws (undefined when it draws nothing). */
export function lookIcon(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  options: { animation?: string; direction?: Direction; frame?: number } = {},
): PartIcon | undefined {
  const raster = composeFrame(
    look,
    library,
    preset,
    options.animation ?? 'stand',
    options.direction ?? 'right',
    options.frame ?? 0,
  );
  return cropRaster(raster);
}
