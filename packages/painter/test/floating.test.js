import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelImage } from '../src/core/image.js';
import { rgba } from '../src/core/color.js';
import { makeFloating, deriveFloating, scaleByHandle, rotateBy, floatingCorners } from '../src/core/floating.js';

const RED = rgba(255, 0, 0), BLUE = rgba(0, 0, 255);
const full = (w, h) => new Uint8Array(w * h).fill(1);

function arrow() { // 2×1: red, blue
  const img = new PixelImage(2, 1);
  img.set(0, 0, RED); img.set(1, 0, BLUE);
  return img;
}

test('a new floating selection keeps its place and pixels', () => {
  const f = makeFloating(arrow(), full(2, 1), 5, 7);
  assert.deepEqual([f.x, f.y, f.w, f.h, f.angle], [5, 7, 2, 1, 0]);
  assert.ok(f.image.equals(arrow()));
});

test('scaling by a corner handle keeps the opposite corner in place', () => {
  const f = makeFloating(arrow(), full(2, 1), 0, 0);
  // Drag the bottom-right handle from (2,1) to (4,3): 4×3, top-left still at 0,0.
  const g = deriveFloating(scaleByHandle(f, 1, 1, 4, 3));
  assert.deepEqual([g.x, g.y, g.image.width, g.image.height], [0, 0, 4, 3]);
  assert.deepEqual([g.image.get(0, 2), g.image.get(1, 0), g.image.get(2, 0), g.image.get(3, 2)], [RED, RED, BLUE, BLUE]);
  // Left edge handle: the right side stays at x=2.
  const l = deriveFloating(scaleByHandle(f, -1, 0, -2, 0));
  assert.deepEqual([l.x, l.image.width, l.image.height], [-2, 4, 1]);
  // Keep the aspect ratio.
  const k = scaleByHandle(f, 1, 1, 6, 1.2, true);
  assert.deepEqual([k.w, k.h], [6, 3]);
  // Scaling back down gives the original pixels: the source is kept.
  const back = deriveFloating(scaleByHandle(g, 1, 1, 2, 1));
  assert.ok(back.image.equals(arrow()));
});

test('rotating by 90° turns the pixels and the box', () => {
  const f = makeFloating(arrow(), full(2, 1), 0, 0);
  const r = deriveFloating({ ...f, angle: 90 });
  assert.deepEqual([r.image.width, r.image.height], [1, 2]);
  assert.deepEqual([r.image.get(0, 0), r.image.get(0, 1)], [RED, BLUE]);
  const r180 = deriveFloating({ ...f, angle: 180 });
  assert.deepEqual([r180.image.get(0, 0), r180.image.get(1, 0)], [BLUE, RED]);
  // Dragging round the centre a quarter turn, snapped.
  const d = rotateBy(f, 2, 0.5, 1, 2, true);
  assert.equal(d.angle, 90);
  const c = floatingCorners(d);
  assert.ok(Math.abs(c[0][0] - 1.5) < 1e-9 && Math.abs(c[0][1] + 0.5) < 1e-9, JSON.stringify(c[0]));
});

test('a 45° turn grows the box and keeps every pixel inside the mask', () => {
  const img = new PixelImage(8, 8);
  img.clear(RED);
  const r = deriveFloating({ ...makeFloating(img, full(8, 8), 0, 0), angle: 45 });
  assert.ok(r.image.width >= 11 && r.image.width <= 12);
  for (let i = 0; i < r.mask.length; i++) assert.equal(r.mask[i] ? r.image.data[i] : 0, r.mask[i] ? RED : 0);
  assert.equal(r.image.get(0, 0), 0, 'corners of the bigger box are empty');
});

test('Scale2x rounds diagonals and keeps flat areas', async () => {
  const { scale2x } = await import('../src/core/floating.js');
  const img = new PixelImage(2, 2);
  img.set(0, 0, RED); img.set(1, 1, RED); // a diagonal
  const s2 = scale2x(img);
  assert.deepEqual([s2.width, s2.height], [4, 4]);
  assert.equal(s2.get(0, 0), RED, 'inside the first pixel');
  assert.equal(s2.get(1, 1), 0, 'its outer corner is rounded off');
  assert.equal(s2.get(2, 1), RED, 'the diagonal is joined');
  assert.equal(s2.get(3, 0), 0, 'far corners stay empty');
  const flat = new PixelImage(3, 3); flat.clear(BLUE);
  assert.ok(scale2x(flat).data.every((c) => c === BLUE));
});

test('RotSprite keeps a rotated line unbroken where nearest neighbour breaks it', () => {
  // A 1-pixel-thick line, 24 long, turned 30°.
  const img = new PixelImage(24, 3);
  for (let x = 0; x < 24; x++) img.set(x, 1, RED);
  const mask = full(24, 3);
  const gaps = (f) => {
    // Walk the rotated line from end to end: count steps where no lit pixel touches the last one.
    const lit = [];
    for (let y = 0; y < f.image.height; y++) for (let x = 0; x < f.image.width; x++) if (f.image.get(x, y) === RED) lit.push([x, y]);
    const set = new Set(lit.map(([x, y]) => `${x},${y}`));
    let comps = 0; const seen = new Set();
    for (const p of lit) {
      const k = `${p[0]},${p[1]}`; if (seen.has(k)) continue; comps++;
      const st = [p]; seen.add(k);
      while (st.length) { const [x, y] = st.pop(); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const n = `${x + dx},${y + dy}`; if (set.has(n) && !seen.has(n)) { seen.add(n); st.push([x + dx, y + dy]); } } }
    }
    return comps;
  };
  const near = deriveFloating({ ...makeFloating(img, mask, 0, 0), angle: 30, algo: 'nearest' });
  const rot = deriveFloating({ ...makeFloating(img, mask, 0, 0), angle: 30, algo: 'rotsprite' });
  assert.equal(gaps(rot), 1, 'RotSprite: one connected line');
  assert.ok(rot.image.data.filter((c) => c === RED).length >= 20, 'and about as long as before');
  assert.ok(gaps(near) >= 1);
  // Only colours from the picture are used: no blending.
  assert.ok(rot.image.data.every((c) => c === 0 || c === RED));
  // Quarter turns stay exact either way.
  const q = deriveFloating({ ...makeFloating(img, mask, 0, 0), angle: 90 });
  assert.equal(q.image.data.filter((c) => c === RED).length, 24);
});
