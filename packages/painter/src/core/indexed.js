// Indexed colour mode. Pixels are kept as RGBA, with one rule: in an indexed sprite every
// pixel is either fully transparent or exactly one of the palette's colours. So changing a
// palette colour changes every pixel of that colour, removing one moves its pixels to the
// nearest colour left, and anything that makes other colours (blending inks, smooth
// scaling, a pasted photo) is brought back to the palette. The palette entry at the
// transparent index stands for "transparent" (as in Aseprite), so it is never drawn with.
import { red, green, blue, alpha } from './color.js';
import { snapToPalette } from '../tiles/tools.js';
import { redrawTilemaps } from './tilemap.js';

// The colours an indexed pixel can have: the palette without the transparent entry and
// without fully transparent entries.
export function drawableColors(sprite) {
  const out = [];
  sprite.palette.forEach((c, i) => { if (i !== sprite.transparentIndex && alpha(c) > 0) out.push(c >>> 0); });
  return out;
}

// The drawable colour nearest to c (RGB and alpha weighed alike), or 0 for transparent.
export function nearestDrawable(c, colors) {
  const a = alpha(c);
  if (!a || !colors.length) return 0;
  const R = red(c), G = green(c), B = blue(c);
  let best = colors[0], bd = Infinity;
  for (const p of colors) {
    const dr = red(p) - R, dg = green(p) - G, db = blue(p) - B, da = alpha(p) - a;
    const d = dr * dr * 3 + dg * dg * 4 + db * db * 2 + da * da * 3;
    if (d < bd) { bd = d; best = p; if (!d) break; }
  }
  // Mostly see-through pixels with no see-through colour to go to become transparent.
  if (a < 128 && alpha(best) === 255) return 0;
  return best;
}

// A copy of img with every pixel transparent or a drawable colour; null if it already was.
export function conformImage(img, colors, cache = new Map(), set = new Set(colors)) {
  let out = null;
  const d = img.data;
  for (let i = 0; i < d.length; i++) {
    const c = d[i];
    if (c === 0 || set.has(c)) continue;
    let n = cache.get(c);
    if (n === undefined) { n = nearestDrawable(c, colors); cache.set(c, n); }
    if (n === c) continue;
    if (!out) out = img.clone();
    out.data[i] = n;
  }
  return out;
}

// Pictures already found to follow the palette, with the palette they were checked against.
// A frozen picture (shared with an undo step) cannot change, so it needs no second look.
const checked = new WeakMap();
export const paletteKey = (sprite) => `${sprite.transparentIndex}:${sprite.palette.join(',')}`;

// Bring every cel of an indexed sprite back to its palette. Returns how many cels changed.
export function conformSprite(sprite) {
  if (sprite.colorMode !== 'indexed') return 0;
  const colors = drawableColors(sprite);
  const set = new Set(colors), cache = new Map(), key = paletteKey(sprite);
  let n = 0;
  // Tiles first: a tilemap cel's picture is drawn from them.
  const changedSets = new Set();
  (sprite.tilesets || []).forEach((ts, i) => {
    ts.tiles = ts.tiles.map((t) => {
      if (checked.get(t) === key) return t;
      const out = conformImage(t, colors, cache, set) || t;
      if (out !== t) changedSets.add(i);
      checked.set(out, key);
      return out;
    });
  });
  for (const i of changedSets) redrawTilemaps(sprite, i);
  sprite.forEachCel((cel) => {
    if (cel.image.frozen && checked.get(cel.image) === key) return;
    const out = conformImage(cel.image, colors, cache, set);
    if (out) { cel.image = out; n++; }
    checked.set(cel.image, key);
  });
  return n;
}

// The colour a tool draws with in an indexed sprite.
export const drawColor = (sprite, c) => (sprite.colorMode === 'indexed' ? nearestDrawable(c, drawableColors(sprite)) : c);

// Recolour every pixel of colour `from` to `to` (a palette entry was edited).
export function recolorSprite(sprite, from, to) {
  sprite.forEachCel((cel) => {
    if (!cel.image.data.includes(from)) return;
    const out = cel.image.clone();
    for (let i = 0; i < out.data.length; i++) if (out.data[i] === from) out.data[i] = to;
    cel.image = out;
  });
}

// Turn an RGB sprite into an indexed one. The palette's transparent entry must be free to
// mean "transparent": when it holds a real colour, a transparent entry is put in front
// (if there is room for it). opts.dither: 'none' | 'ordered'.
export function toIndexedMode(sprite, { dither = 'none' } = {}) {
  const ti = sprite.transparentIndex || 0;
  if (sprite.palette[ti] !== undefined && alpha(sprite.palette[ti]) > 0 && sprite.palette.length < 256) {
    sprite.palette.splice(0, 0, 0);
    sprite.transparentIndex = 0;
  } else if (sprite.palette[ti] === undefined) {
    sprite.transparentIndex = 0;
    if (!sprite.palette.length) sprite.palette.push(0);
  }
  const colors = drawableColors(sprite);
  if (dither === 'ordered' && colors.length) sprite.forEachCel((cel) => { cel.image = snapToPalette(cel.image, colors, { dither: 'ordered' }); });
  sprite.colorMode = 'indexed';
  conformSprite(sprite);
}

// The index a pixel is written with in an indexed file: transparent pixels take the
// transparent index, others the first entry of their colour.
export function indexLookup(sprite) {
  const map = new Map();
  sprite.palette.forEach((c, i) => { if (i !== sprite.transparentIndex && !map.has(c >>> 0)) map.set(c >>> 0, i); });
  const ti = sprite.transparentIndex || 0;
  const colors = drawableColors(sprite);
  // A colour not in the palette (which conformSprite should have left none of) is written
  // as its nearest palette colour rather than lost.
  return (c) => {
    if (c === 0) return ti;
    const i = map.get(c >>> 0);
    if (i !== undefined) return i;
    const n = nearestDrawable(c, colors);
    return n ? map.get(n) : ti;
  };
}
