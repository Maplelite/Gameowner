import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgba, red, green, blue, alpha, toHex, fromHex, rgbToHsv, hsvToRgb, rgbToHsl, hslToRgb, colorDistance } from '../src/core/color.js';
import { blendPixel, blendImage, BLEND_MODES } from '../src/core/blend.js';

test('packs and unpacks channels', () => {
  const c = rgba(1, 2, 3, 4);
  assert.deepEqual([red(c), green(c), blue(c), alpha(c)], [1, 2, 3, 4]);
  assert.equal(toHex(rgba(255, 128, 0)), '#ff8000');
  assert.equal(fromHex('#ff8000'), rgba(255, 128, 0));
  assert.equal(fromHex('f80'), rgba(255, 136, 0));
  assert.equal(fromHex('11223344'), rgba(0x11, 0x22, 0x33, 0x44));
  assert.equal(fromHex('nope'), null);
});

test('HSV and HSL round-trip', () => {
  for (const [r, g, b] of [[255, 0, 0], [12, 200, 99], [0, 0, 0], [255, 255, 255], [128, 64, 200]]) {
    const v = rgbToHsv(r, g, b);
    assert.deepEqual(hsvToRgb(v.h, v.s, v.v), { r, g, b });
    const l = rgbToHsl(r, g, b);
    const back = hslToRgb(l.h, l.s, l.l);
    assert.ok(Math.abs(back.r - r) <= 1 && Math.abs(back.g - g) <= 1 && Math.abs(back.b - b) <= 1);
  }
  assert.equal(colorDistance(rgba(10, 20, 30), rgba(15, 20, 0)), 30);
});

const opaque = (r, g, b) => rgba(r, g, b, 255);
const chans = (c) => [red(c), green(c), blue(c), alpha(c)];

test('normal blending composites with opacity', () => {
  assert.deepEqual(chans(blendPixel(opaque(0, 0, 0), opaque(255, 255, 255), 'normal', 255)), [255, 255, 255, 255]);
  const half = blendPixel(opaque(0, 0, 0), opaque(255, 255, 255), 'normal', 128);
  assert.deepEqual(chans(half), [128, 128, 128, 255]);
  // Onto transparent: source with opacity applied to alpha.
  assert.deepEqual(chans(blendPixel(0, opaque(10, 20, 30), 'normal', 128)), [10, 20, 30, 128]);
  // Transparent source leaves backdrop.
  assert.equal(blendPixel(opaque(1, 2, 3), 0, 'multiply', 255), opaque(1, 2, 3));
});

test('separable blend modes on opaque pixels', () => {
  const B = opaque(200, 100, 50), S = opaque(100, 200, 255);
  const expect = {
    multiply: [78, 78, 50],
    screen: [222, 222, 255],
    darken: [100, 100, 50],
    lighten: [200, 200, 255],
    difference: [100, 100, 205],
    addition: [255, 255, 255],
    subtract: [100, 0, 0],
    exclusion: [144, 144, 205],
    overlay: [188, 157, 100],
    'hard-light': [157, 188, 255],
    'color-dodge': [255, 255, 255],
    'color-burn': [115, 57, 50],
    divide: [255, 128, 50],
  };
  for (const [mode, rgb] of Object.entries(expect)) {
    assert.deepEqual(chans(blendPixel(B, S, mode, 255)).slice(0, 3), rgb, mode);
  }
});

test('soft light, hue, saturation, color and luminosity', () => {
  const B = opaque(200, 100, 50), S = opaque(100, 200, 255);
  // soft light: per W3C
  const sl = chans(blendPixel(B, S, 'soft-light', 255));
  assert.deepEqual(sl.slice(0, 3), [191, 134, 113]);
  // Grey source has no saturation: saturation mode makes the backdrop grey with the same luminosity.
  const sat = chans(blendPixel(B, opaque(128, 128, 128), 'saturation', 255));
  assert.equal(sat[0], sat[1]);
  assert.equal(sat[1], sat[2]);
  // Luminosity of a white source on a colour yields white.
  assert.deepEqual(chans(blendPixel(B, opaque(255, 255, 255), 'luminosity', 255)).slice(0, 3), [255, 255, 255]);
  // Color mode keeps the backdrop's luminosity.
  const col = chans(blendPixel(opaque(128, 128, 128), opaque(255, 0, 0), 'color', 255));
  const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  assert.ok(Math.abs(lum(col) - 128) <= 1);
  assert.ok(col[0] > col[1]);
  // Hue mode takes source hue.
  const hue = chans(blendPixel(opaque(200, 100, 50), opaque(0, 0, 255), 'hue', 255));
  assert.ok(hue[2] > hue[0] && hue[2] > hue[1]);
});

test('every blend mode onto a transparent backdrop gives the source', () => {
  for (const m of BLEND_MODES) {
    assert.deepEqual(chans(blendPixel(0, opaque(9, 99, 199), m, 255)), [9, 99, 199, 255], m);
  }
});

test('semi-transparent backdrop mixes blend result by backdrop alpha', () => {
  const r = chans(blendPixel(rgba(0, 0, 0, 0), opaque(200, 200, 200), 'multiply', 255));
  assert.deepEqual(r, [200, 200, 200, 255]);
  const half = chans(blendPixel(rgba(0, 0, 0, 128), opaque(200, 200, 200), 'multiply', 255));
  assert.ok(half[0] > 80 && half[0] < 120, String(half));
  assert.equal(half[3], 255);
});

test('blendImage matches blendPixel for every pixel, with offsets and clipping', async () => {
  const { PixelImage } = await import('../src/core/image.js');
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed; };
  const pick = () => { const r = rnd() % 4; const a = r === 0 ? 0 : r === 1 ? 255 : (rnd() >>> 8) & 255; return (((a << 24) | (rnd() & 0xffffff)) >>> 0); };
  for (const [mode, op, dx, dy] of [['normal', 255, 0, 0], ['normal', 255, -3, 2], ['normal', 128, 5, -4], ['multiply', 255, 1, 1], ['screen', 200, -20, -20]]) {
    const dst = new PixelImage(16, 12), src = new PixelImage(10, 9);
    for (let i = 0; i < dst.data.length; i++) dst.data[i] = pick();
    for (let i = 0; i < src.data.length; i++) src.data[i] = pick();
    const want = Uint32Array.from(dst.data);
    for (let j = 0; j < src.height; j++) for (let i = 0; i < src.width; i++) {
      const x = dx + i, y = dy + j;
      if (x < 0 || y < 0 || x >= dst.width || y >= dst.height) continue;
      want[y * dst.width + x] = blendPixel(want[y * dst.width + x], src.data[j * src.width + i], mode, op);
    }
    blendImage(dst, src, dx, dy, mode, op);
    assert.deepEqual(Array.from(dst.data), Array.from(want), `${mode} ${op} at ${dx},${dy}`);
  }
});
