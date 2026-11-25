// Colours are packed as 32-bit unsigned integers in the same byte order as
// ImageData on little-endian machines: 0xAABBGGRR.

export const TRANSPARENT = 0;

export function rgba(r, g, b, a = 255) {
  return ((a & 255) << 24 | (b & 255) << 16 | (g & 255) << 8 | (r & 255)) >>> 0;
}
export const red = (c) => c & 255;
export const green = (c) => (c >>> 8) & 255;
export const blue = (c) => (c >>> 16) & 255;
export const alpha = (c) => (c >>> 24) & 255;

export function withAlpha(c, a) {
  return ((c & 0x00ffffff) | ((a & 255) << 24)) >>> 0;
}

export function toHex(c, withA = false) {
  const h = (n) => n.toString(16).padStart(2, '0');
  return '#' + h(red(c)) + h(green(c)) + h(blue(c)) + (withA ? h(alpha(c)) : '');
}

export function fromHex(str) {
  let s = String(str).trim().replace(/^#/, '');
  if (s.length === 3 || s.length === 4) s = [...s].map((ch) => ch + ch).join('');
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) return null;
  const n = (i) => parseInt(s.slice(i, i + 2), 16);
  return rgba(n(0), n(2), n(4), s.length === 8 ? n(6) : 255);
}

// HSV with h in [0,360), s and v in [0,1]
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToRgb(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r, g, b;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

export function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const v = l + c / 2;
  const sv = v ? (2 * (v - l)) / v : 0;
  return hsvToRgb(h, sv, v);
}

// Distance used for fill tolerance: largest channel difference (0..255), like Aseprite.
export function colorDistance(a, b) {
  return Math.max(
    Math.abs(red(a) - red(b)),
    Math.abs(green(a) - green(b)),
    Math.abs(blue(a) - blue(b)),
    Math.abs(alpha(a) - alpha(b)),
  );
}

export function colorsMatch(a, b, tolerance = 0) {
  if (alpha(a) === 0 && alpha(b) === 0) return true;
  return colorDistance(a, b) <= tolerance;
}
