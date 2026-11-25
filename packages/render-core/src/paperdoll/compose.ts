import type { Direction, SpritePreset } from '../sprites/preset.js';
import { Raster } from '../sprites/raster.js';
import type { FrameSource, Look, Palette, PaperdollLibrary, PartSource, Rgba } from './look.js';

const packRgb = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;

const rampIndexes = new WeakMap<readonly Rgba[], Map<number, number>>();

/**
 * Ramp colour index by packed RGB, including every colour within 1 per channel, so
 * slightly shifted pixels still recolour (the LPC generator's tolerance).
 */
function rampIndex(ramp: readonly Rgba[]): Map<number, number> {
  let index = rampIndexes.get(ramp);
  if (index) return index;
  index = new Map();
  // Exact colours first, so a near miss never shadows another ramp entry's exact colour.
  ramp.forEach((c, i) => index!.set(packRgb(c[0], c[1], c[2]), i));
  ramp.forEach((c, i) => {
    for (let dr = -1; dr <= 1; dr++)
      for (let dg = -1; dg <= 1; dg++)
        for (let db = -1; db <= 1; db++) {
          const r = c[0] + dr;
          const g = c[1] + dg;
          const b = c[2] + db;
          if (r < 0 || g < 0 || b < 0 || r > 255 || g > 255 || b > 255) continue;
          const key = packRgb(r, g, b);
          if (!index!.has(key)) index!.set(key, i);
        }
  });
  rampIndexes.set(ramp, index);
  return index;
}

/** 32-bit views of rasters, to copy a pixel in one move. */
const words = new WeakMap<Uint8ClampedArray, Uint32Array>();
function wordsOf(pixels: Uint8ClampedArray): Uint32Array {
  let w = words.get(pixels);
  if (!w)
    words.set(pixels, (w = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length >> 2)));
  return w;
}

/** One pixel's bytes and the same pixel as a word, whatever the byte order. */
const pixel = new Uint8ClampedArray(4);
const pixelWord = new Uint32Array(pixel.buffer);

/**
 * The part of a frame that has any pixels, per sheet and frame rectangle (sheets do not
 * change once loaded): most of an LPC frame, and of a big weapon frame most of all, is
 * empty, and baking need not look at it.
 */
const trims = new WeakMap<Raster, Map<number, readonly [number, number, number, number]>>();
function trimOf(
  sheet: Raster,
  sx: number,
  sy: number,
  w: number,
  h: number,
): readonly [number, number, number, number] {
  let bySheet = trims.get(sheet);
  if (!bySheet) trims.set(sheet, (bySheet = new Map()));
  const key = ((sy * 8192 + sx) * 4096 + w) * 4096 + h;
  let trim = bySheet.get(key);
  if (trim) return trim;
  const px = sheet.pixels;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  const left = Math.max(0, -sx);
  const right = Math.min(w, sheet.width - sx);
  for (let y = Math.max(0, -sy); y < Math.min(h, sheet.height - sy); y++) {
    let i = ((sy + y) * sheet.width + sx + left) * 4 + 3;
    for (let x = left; x < right; x++, i += 4) {
      if (px[i] === 0) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      y1 = y + 1;
    }
  }
  trim = [x0, y0, x1, y1];
  bySheet.set(key, trim);
  return trim;
}

/**
 * Copies one frame of a sheet onto `out` at (dx, dy), recolouring the ramp colours through
 * the palette (design 4: palettes are applied while baking). Other colours pass through.
 * Pixels outside either image are skipped. Baking runs this for every layer of every frame,
 * so it looks only at the frame's pixels that are not empty, allocates nothing, and
 * recolours a pixel value once per run of equal pixels.
 */
export function blitFrame(
  out: Raster,
  sheet: Raster,
  sx: number,
  sy: number,
  w: number,
  h: number,
  palette: Palette | undefined,
  /** The colours a palette replaces; without one the part keeps its own colours. */
  ramp: readonly Rgba[] | undefined,
  dx = 0,
  dy = 0,
): void {
  const src = sheet.pixels;
  const dst = out.pixels;
  const srcWords = wordsOf(src);
  const dstWords = wordsOf(dst);
  const index = palette && ramp ? rampIndex(ramp) : undefined;
  dx = Math.round(dx);
  dy = Math.round(dy);
  // The rows and columns with pixels that land inside both images.
  const [tx0, ty0, tx1, ty1] = trimOf(sheet, sx, sy, w, h);
  const x0 = Math.max(tx0, -dx, -sx);
  const x1 = Math.min(tx1, out.width - dx, sheet.width - sx);
  const y0 = Math.max(ty0, -dy, -sy);
  const y1 = Math.min(ty1, out.height - dy, sheet.height - sy);
  // The last source pixel seen and what it becomes.
  let last = -1;
  let r = 0;
  let g = 0;
  let b = 0;
  let na = 0;
  let word = 0;
  for (let y = y0; y < y1; y++) {
    let s = (sy + y) * sheet.width + sx + x0;
    let d = (dy + y) * out.width + dx + x0;
    for (let x = x0; x < x1; x++, s++, d++) {
      const a = src[s * 4 + 3]!;
      if (a === 0) continue;
      const p = srcWords[s]!;
      if (p !== last) {
        last = p;
        r = src[s * 4]!;
        g = src[s * 4 + 1]!;
        b = src[s * 4 + 2]!;
        na = a;
        const i = index?.get(packRgb(r, g, b));
        const c = i === undefined ? undefined : palette![i];
        if (c) {
          r = c[0];
          g = c[1];
          b = c[2];
          na = (c[3] * a) / 255;
        }
        pixel[0] = r;
        pixel[1] = g;
        pixel[2] = b;
        pixel[3] = na;
        word = pixelWord[0]!;
      }
      // Later layers cover earlier ones; translucent pixels blend over what is there.
      const di = d * 4;
      if (na >= 255 || dst[di + 3] === 0) dstWords[d] = word;
      else {
        const t = na / 255;
        dst[di] = r * t + dst[di]! * (1 - t);
        dst[di + 1] = g * t + dst[di + 1]! * (1 - t);
        dst[di + 2] = b * t + dst[di + 2]! * (1 - t);
        dst[di + 3] = Math.min(255, na + dst[di + 3]! * (1 - t));
      }
    }
  }
}

interface Draw {
  z: number;
  part: PartSource;
  frame: FrameSource;
  palette: Palette | undefined;
  /** The animation this part plays: the one asked for, or its fallback. */
  animation: string;
}

/**
 * The animation a part plays: the one asked for if it has art for it, else the first
 * fallback it has art for (idle, then stand). A part falls back whole, so its layers
 * never mix two animations.
 */
function animationFor(
  part: PartSource,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
): string | undefined {
  const frames = part.layers?.map((l) => l.frame) ?? (part.frame ? [part.frame] : []);
  for (let a: string | undefined = animation, n = 0; a && n < 4; n++) {
    const tried = a;
    if (frames.some((f) => f(tried, direction, 0))) return a;
    a = preset.animations[a]?.fallback;
  }
  return undefined;
}

/**
 * The animation the whole look plays: the one asked for, or the fallback its body plays
 * when the body has no art for it. Every other part then plays from that fallback too, so
 * a head with run art stays on a skeleton body that walks instead (B2.20). A look with no
 * body, or whose body has no art for the animation at all, plays it as asked.
 */
function lookAnimation(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
): string {
  const body = look.body && library.part(look.body.part);
  if (!body || body.layer !== 'body') return animation;
  return animationFor(body, preset, animation, direction) ?? animation;
}

/** Every image of the look's parts with its depth, back to front. */
function drawsFor(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
): Draw[] {
  const draws: Draw[] = [];
  const asked = lookAnimation(look, library, preset, animation, direction);
  preset.layerOrder(asked, direction).forEach((slot, order) => {
    const entry = look[slot];
    if (!entry) return;
    const part = library.part(entry.part);
    if (!part || part.layer !== slot) return;
    const palette = entry.palette ? library.palette(entry.palette) : undefined;
    const played = animationFor(part, preset, asked, direction);
    if (!played) return;
    if (part.layers) {
      for (const l of part.layers) {
        draws.push({ z: l.z, part, frame: l.frame, palette, animation: played });
      }
    } else if (part.frame) {
      draws.push({ z: order * 10, part, frame: part.frame, palette, animation: played });
    }
  });
  // Array sort is stable, so equal depths keep the preset order.
  return draws.sort((a, b) => a.z - b.z);
}

/**
 * The frame size an animation of the look needs: the body frame, or the widest frame of its
 * art when bigger (an LPC oversize or 128-pixel layer).
 */
export function frameSize(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
): number {
  let size = preset.frameWidth;
  for (const d of drawsFor(look, library, preset, animation, direction)) {
    const px = d.frame(d.animation, direction, 0);
    if (px && px.w > size) size = px.w;
  }
  return size;
}

/**
 * Whether the look has art bigger than the body frame for this animation: an LPC oversize
 * or 128-pixel layer. Such animations bake on a bigger frame.
 */
export function needsOversize(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
): boolean {
  return frameSize(look, library, preset, animation, direction) > preset.frameWidth;
}

/**
 * Composes the frames of one animation in one direction, with the layers and their depths
 * worked out once (baking calls it for every frame). Given `out`, the frame is drawn into
 * it (cleared first) instead of a new raster of `size`.
 */
export function frameComposer(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
  size = preset.frameWidth,
): (frame: number, out?: Raster) => Raster {
  const draws = drawsFor(look, library, preset, animation, direction);
  const bodyX = (size - preset.frameWidth) / 2;
  const bodyY = (size - preset.frameHeight) / 2;
  return (frame, into) => {
    let out = into;
    if (out) out.pixels.fill(0);
    else out = new Raster(size, size);
    for (const d of draws) {
      // A fallback plays its own frames: standing holds one, walking loops eight.
      const f = d.animation === animation ? frame : frame % preset.animations[d.animation]!.frames;
      const px = d.frame(d.animation, direction, f);
      if (!px) continue;
      let dx = (size - px.w) / 2;
      let dy = (size - px.h) / 2;
      if (px.w === preset.frameWidth) {
        dx = bodyX;
        dy = bodyY;
      }
      blitFrame(out, px.image, px.x, px.y, px.w, px.h, d.palette, d.part.ramp, dx, dy);
    }
    return out;
  };
}

/**
 * One frame of a look, back to front. Layered parts (LPC) draw at their own depth;
 * single-image parts draw at their slot's place in the preset's order for this animation
 * and direction. With `size` above the body frame, the body is centred and frames of that
 * size or between are centred on it (LPC oversize and 128-pixel attacks).
 */
export function composeFrame(
  look: Look,
  library: PaperdollLibrary,
  preset: SpritePreset,
  animation: string,
  direction: Direction,
  frame: number,
  size = preset.frameWidth,
): Raster {
  return frameComposer(look, library, preset, animation, direction, size)(frame);
}
