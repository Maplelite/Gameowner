import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelImage } from '../src/core/image.js';
import { rgba } from '../src/core/color.js';
import {
  linePoints, rectPoints, ellipsePoints, polygonPoints, fillRegion, pixelPerfect, Painter,
  brushOffsets, ditherGradient, sprayPoints, applyInk,
} from '../src/core/draw.js';

const RED = rgba(255, 0, 0), BLUE = rgba(0, 0, 255), WHITE = rgba(255, 255, 255);
const key = (pts) => pts.map(([x, y]) => `${x},${y}`).sort().join(' ');
const ascii = (img) => {
  const rows = [];
  for (let y = 0; y < img.height; y++) {
    let s = '';
    for (let x = 0; x < img.width; x++) s += img.get(x, y) >>> 24 ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n');
};

test('lines are continuous Bresenham lines', () => {
  assert.deepEqual(linePoints(0, 0, 3, 0), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(linePoints(0, 0, 2, 2), [[0, 0], [1, 1], [2, 2]]);
  const l = linePoints(5, 1, 0, 3);
  assert.deepEqual(l[0], [5, 1]);
  assert.deepEqual(l[l.length - 1], [0, 3]);
  for (let i = 1; i < l.length; i++) {
    assert.ok(Math.abs(l[i][0] - l[i - 1][0]) <= 1 && Math.abs(l[i][1] - l[i - 1][1]) <= 1);
  }
});

test('rectangles outlined and filled', () => {
  assert.equal(rectPoints(0, 0, 2, 2).length, 8);
  assert.equal(rectPoints(2, 2, 0, 0, true).length, 9);
});

test('ellipses fit their box and are symmetric', () => {
  const img = new PixelImage(7, 5);
  for (const [x, y] of ellipsePoints(0, 0, 6, 4)) img.set(x, y, RED);
  assert.equal(ascii(img), [
    '..###..',
    '.#...#.',
    '#.....#',
    '.#...#.',
    '..###..',
  ].join('\n'));
  const even = ellipsePoints(0, 0, 3, 3);
  const xs = even.map((p) => p[0]), ys = even.map((p) => p[1]);
  assert.equal(Math.min(...xs), 0); assert.equal(Math.max(...xs), 3);
  assert.equal(Math.min(...ys), 0); assert.equal(Math.max(...ys), 3);
  const filled = ellipsePoints(0, 0, 6, 4, true);
  assert.equal(new Set(filled.map(([x, y]) => `${x},${y}`)).size, filled.length);
  assert.ok(filled.some(([x, y]) => x === 3 && y === 2));
});

test('polygon fill covers the inside of a closed path', () => {
  const pts = polygonPoints([[0, 0], [4, 0], [4, 4], [0, 4]]);
  assert.equal(pts.length, 25);
});

test('bucket fill: contiguous, global and tolerance', () => {
  const img = new PixelImage(5, 3);
  img.clear(WHITE);
  for (let y = 0; y < 3; y++) img.set(2, y, RED);
  img.set(4, 0, rgba(250, 250, 250));
  const c = fillRegion(img, 0, 0);
  assert.equal(c.reduce((a, b) => a + b), 6);
  const all = fillRegion(img, 0, 0, { contiguous: false });
  assert.equal(all.reduce((a, b) => a + b), 11);
  const tol = fillRegion(img, 3, 0, { tolerance: 10 });
  assert.equal(tol.reduce((a, b) => a + b), 6);
  const masked = fillRegion(img, 0, 0, { mask: Uint8Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]) });
  assert.equal(masked.reduce((a, b) => a + b), 2);
});

test('pixel-perfect removes L corners', () => {
  assert.deepEqual(pixelPerfect([[0, 0], [1, 0], [1, 1], [2, 1]]), [[0, 0], [1, 1], [2, 1]]);
  const img = new PixelImage(4, 4);
  const p = new Painter(img, { color: RED, pixelPerfect: true });
  p.strokeTo(0, 0); p.strokeTo(1, 0); p.strokeTo(1, 1); p.strokeTo(2, 1);
  assert.equal(ascii(img), ['#...', '.##.', '....', '....'].join('\n'));
});

test('brushes: square, round and custom', () => {
  assert.equal(brushOffsets({ type: 'square', size: 3 }).length, 9);
  const round = brushOffsets({ type: 'round', size: 5 });
  assert.ok(round.length < 25 && round.length >= 13);
  assert.ok(!round.some(([x, y]) => x === -2 && y === -2));
  const b = new PixelImage(2, 1);
  b.set(0, 0, RED); b.set(1, 0, BLUE);
  const custom = brushOffsets({ type: 'custom', image: b, originX: 0, originY: 0 });
  assert.deepEqual(custom, [[0, 0, RED], [1, 0, BLUE]]);
  const img = new PixelImage(3, 1);
  new Painter(img, { color: WHITE, brush: { type: 'custom', image: b, originX: 0, originY: 0 } }).stamp(1, 0);
  assert.equal(img.get(1, 0), RED);
  assert.equal(img.get(2, 0), BLUE);
});

test('mirror symmetry and selection mask', () => {
  const img = new PixelImage(4, 4);
  const p = new Painter(img, { color: RED, symmetry: { horizontal: true, vertical: true } });
  p.stamp(0, 0);
  assert.equal(ascii(img), ['#..#', '....', '....', '#..#'].join('\n'));
  const img2 = new PixelImage(2, 1);
  new Painter(img2, { color: RED, mask: Uint8Array.from([0, 1]) }).stampAll([[0, 0], [1, 0]]);
  assert.equal(ascii(img2), '.#');
});

test('inks: simple, alpha compositing, lock alpha, shading, erase', () => {
  const semi = rgba(255, 0, 0, 128);
  assert.equal(applyInk('simple', WHITE, RED), RED);
  assert.equal(applyInk('alpha-compositing', WHITE, semi) >>> 24, 255);
  assert.equal(applyInk('lock-alpha', 0, RED), 0);
  assert.equal(applyInk('lock-alpha', rgba(0, 0, 0, 100), RED), rgba(255, 0, 0, 100));
  const ramp = [rgba(0, 0, 0), rgba(100, 100, 100), WHITE];
  assert.equal(applyInk('shading', ramp[0], RED, { shadeRamp: ramp }), ramp[1]);
  assert.equal(applyInk('shading', ramp[2], RED, { shadeRamp: ramp }), ramp[2]);
  assert.equal(applyInk('shading', ramp[1], RED, { shadeRamp: ramp, shadeBackward: true }), ramp[0]);
  assert.equal(applyInk('shading', RED, RED, { shadeRamp: ramp }), RED);
  assert.equal(applyInk('erase', RED, RED), 0);
  // A stroke never paints the same pixel twice.
  const img = new PixelImage(3, 1);
  const p = new Painter(img, { color: semi, ink: 'alpha-compositing' });
  p.strokeTo(0, 0); p.strokeTo(2, 0); p.strokeTo(0, 0);
  assert.equal(img.get(1, 0) >>> 24, 128);
});

test('dithered gradient goes from A to B', () => {
  const pts = [];
  for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) pts.push([x, y]);
  const out = ditherGradient(pts, 0, 0, 15, 0, RED, BLUE);
  const at = (x, y) => out.find((p) => p[0] === x && p[1] === y)[2];
  assert.equal(at(0, 0), RED);
  assert.equal(at(15, 3), BLUE);
  const blues = out.filter((p) => p[2] === BLUE).length;
  assert.ok(blues > 20 && blues < 44, String(blues));
});

test('spray stays within its radius', () => {
  let s = 1;
  const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (const [x, y] of sprayPoints(10, 10, 4, 200, rng)) assert.ok(Math.hypot(x - 10, y - 10) <= 4.8);
});

test('painter reset restores the base image', () => {
  const img = new PixelImage(3, 3);
  img.set(1, 1, BLUE);
  const p = new Painter(img, { color: RED });
  p.stampAll(rectPoints(0, 0, 2, 2, true));
  assert.equal(img.get(1, 1), RED);
  p.reset();
  assert.equal(img.get(1, 1), BLUE);
  assert.equal(img.get(0, 0), 0);
});
