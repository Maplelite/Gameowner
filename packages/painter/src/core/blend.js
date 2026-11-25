// Blend modes matching Aseprite's (src/doc/blend_funcs.cpp), which follow the
// W3C compositing spec. Colours are packed RGBA (see color.js).
import { rgba, red, green, blue, alpha } from './color.js';

export const BLEND_MODES = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
  'addition', 'subtract', 'divide',
];
// Order of Aseprite's layer blend mode numbers in the .aseprite file.
export const ASE_BLEND_INDEX = BLEND_MODES;

export const BLEND_LABELS = {
  normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken',
  lighten: 'Lighten', 'color-dodge': 'Color Dodge', 'color-burn': 'Color Burn', 'hard-light': 'Hard Light',
  'soft-light': 'Soft Light', difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue',
  saturation: 'Saturation', color: 'Color', luminosity: 'Luminosity', addition: 'Addition',
  subtract: 'Subtract', divide: 'Divide',
};

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const mul = (a, b) => { const t = a * b + 0x80; return ((t >> 8) + t) >> 8; };
const div255 = (a, b) => (b ? Math.min(255, Math.floor((a * 255 + (b >> 1)) / b)) : 0);

// Per-channel functions (0..255 ints)
const ch = {
  multiply: (b, s) => mul(b, s),
  screen: (b, s) => b + s - mul(b, s),
  overlay: (b, s) => ch['hard-light'](s, b),
  darken: (b, s) => Math.min(b, s),
  lighten: (b, s) => Math.max(b, s),
  'color-dodge': (b, s) => {
    if (b === 0) return 0;
    const inv = 255 - s;
    if (b >= inv) return 255;
    return div255(b, inv);
  },
  'color-burn': (b, s) => {
    if (b === 255) return 255;
    const inv = 255 - b;
    if (inv >= s) return 0;
    return 255 - div255(inv, s);
  },
  'hard-light': (b, s) => (s < 128 ? mul(b, s << 1) : ch.screen(b, (s << 1) - 255)),
  'soft-light': (b, s) => {
    const bf = b / 255, sf = s / 255;
    const d = bf <= 0.25 ? ((16 * bf - 12) * bf + 4) * bf : Math.sqrt(bf);
    const r = sf <= 0.5 ? bf - (1 - 2 * sf) * bf * (1 - bf) : bf + (2 * sf - 1) * (d - bf);
    return Math.round(r * 255);
  },
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * mul(b, s),
  addition: (b, s) => Math.min(b + s, 255),
  subtract: (b, s) => Math.max(b - s, 0),
  divide: (b, s) => {
    if (b === 0) return 0;
    if (b >= s) return 255;
    return div255(b, s);
  },
};

// Non-separable helpers on 0..1 floats
const lum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;
function clipColor(r, g, b) {
  const l = lum(r, g, b), n = Math.min(r, g, b), x = Math.max(r, g, b);
  if (n < 0) { r = l + ((r - l) * l) / (l - n); g = l + ((g - l) * l) / (l - n); b = l + ((b - l) * l) / (l - n); }
  if (x > 1) { r = l + ((r - l) * (1 - l)) / (x - l); g = l + ((g - l) * (1 - l)) / (x - l); b = l + ((b - l) * (1 - l)) / (x - l); }
  return [r, g, b];
}
function setLum(r, g, b, l) { const d = l - lum(r, g, b); return clipColor(r + d, g + d, b + d); }
const sat = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
function setSat(r, g, b, s) {
  const c = [r, g, b];
  const idx = [0, 1, 2].sort((i, j) => c[i] - c[j]);
  const [mn, md, mx] = idx;
  if (c[mx] > c[mn]) {
    c[md] = ((c[md] - c[mn]) * s) / (c[mx] - c[mn]);
    c[mx] = s;
  } else {
    c[md] = c[mx] = 0;
  }
  c[mn] = 0;
  return c;
}
const nonSep = {
  hue: (b, s) => setLum(...setSat(s[0], s[1], s[2], sat(...b)), lum(...b)),
  saturation: (b, s) => setLum(...setSat(b[0], b[1], b[2], sat(...s)), lum(...b)),
  color: (b, s) => setLum(s[0], s[1], s[2], lum(...b)),
  luminosity: (b, s) => setLum(b[0], b[1], b[2], lum(...s)),
};

// Source-over composite of `src` (already blended) onto `back` with opacity 0..255.
function normal(back, src, opacity) {
  if (!(back >>> 24)) {
    const a = mul(alpha(src), opacity);
    return a ? ((src & 0xffffff) | (a << 24)) >>> 0 : 0;
  }
  const Sa = mul(alpha(src), opacity);
  if (!Sa) return back;
  const Ba = alpha(back);
  const Ra = Sa + Ba - mul(Ba, Sa);
  const f = (B, S) => clamp(Math.round(B + ((S - B) * Sa) / Ra));
  return rgba(f(red(back), red(src)), f(green(back), green(src)), f(blue(back), blue(src)), Ra);
}

// Blend `src` onto `back` using `mode` and layer opacity (0..255).
export function blendPixel(back, src, mode = 'normal', opacity = 255) {
  if (!(src >>> 24) || opacity <= 0) return back;
  if (mode === 'normal' || !(back >>> 24)) return normal(back, src, opacity);
  let r, g, b;
  const B = [red(back), green(back), blue(back)];
  const S = [red(src), green(src), blue(src)];
  if (ch[mode]) {
    r = ch[mode](B[0], S[0]); g = ch[mode](B[1], S[1]); b = ch[mode](B[2], S[2]);
  } else if (nonSep[mode]) {
    const res = nonSep[mode](B.map((v) => v / 255), S.map((v) => v / 255));
    [r, g, b] = res.map((v) => clamp(Math.round(v * 255)));
  } else {
    return normal(back, src, opacity);
  }
  // W3C compositing (as in Aseprite 1.3's blending): the blended colour is mixed
  // with the source by the backdrop's alpha, then composited source-over.
  const Ba = alpha(back);
  if (Ba < 255) {
    const mix = (s, v) => Math.round(s + ((v - s) * Ba) / 255);
    r = mix(S[0], r); g = mix(S[1], g); b = mix(S[2], b);
  }
  return normal(back, rgba(r, g, b, alpha(src)), opacity);
}

// Composite a whole image onto another at (dx,dy).
export function blendImage(dst, src, dx = 0, dy = 0, mode = 'normal', opacity = 255) {
  if (opacity <= 0) return;
  const x0 = Math.max(0, -dx), x1 = Math.min(src.width, dst.width - dx);
  const y0 = Math.max(0, -dy), y1 = Math.min(src.height, dst.height - dy);
  if (x0 >= x1 || y0 >= y1) return;
  const sd = src.data, dd = dst.data, sw = src.width, dw = dst.width;
  // Fast path: normal blending at full opacity copies opaque pixels and pixels over empty ones.
  const fast = mode === 'normal' && opacity >= 255;
  for (let j = y0; j < y1; j++) {
    let si = j * sw + x0, di = (dy + j) * dw + dx + x0;
    for (let i = x0; i < x1; i++, si++, di++) {
      const s = sd[si];
      const sa = s >>> 24;
      if (!sa) continue;
      if (fast) {
        const d = dd[di];
        if (sa === 255 || !(d >>> 24)) { dd[di] = s; continue; }
        dd[di] = normal(d, s, 255);
        continue;
      }
      dd[di] = blendPixel(dd[di], s, mode, opacity);
    }
  }
}
