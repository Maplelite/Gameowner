import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sprite, History } from '../src/core/sprite.js';
import { PixelImage } from '../src/core/image.js';
import { rgba } from '../src/core/color.js';
import { Selection, shapeRect, shapeEllipse, shapeLasso, shapeWand } from '../src/core/selection.js';
import {
  scaleImage, rotateImage, flipImage, outlineImage, replaceColor, invertImage, adjustHsl,
  spriteTrim, spriteRotate, spriteResize, brightnessContrast, transformRegion,
} from '../src/core/transform.js';

const RED = rgba(255, 0, 0), BLUE = rgba(0, 0, 255);

test('layers render with opacity, blend modes and visibility', () => {
  const s = new Sprite(2, 1);
  const base = s.layers[0];
  const img = s.celImage(base.id, 0);
  img.set(0, 0, rgba(200, 200, 200)); img.set(1, 0, rgba(200, 200, 200));
  const top = s.addLayer('Top');
  s.celImage(top.id, 0).set(0, 0, rgba(128, 128, 128));
  top.blendMode = 'multiply';
  assert.equal(s.renderFrame(0).get(0, 0), rgba(100, 100, 100));
  top.blendMode = 'normal'; top.opacity = 0;
  assert.equal(s.renderFrame(0).get(0, 0), rgba(200, 200, 200));
  top.opacity = 255; top.visible = false;
  assert.equal(s.renderFrame(0).get(0, 0), rgba(200, 200, 200));
});

test('merge down and flatten', () => {
  const s = new Sprite(1, 1);
  s.celImage(s.layers[0].id, 0).set(0, 0, RED);
  const top = s.addLayer('Top');
  s.celImage(top.id, 0).set(0, 0, rgba(0, 0, 255, 128));
  const expected = s.renderFrame(0).get(0, 0);
  assert.ok(s.mergeDown(top.id));
  assert.equal(s.layers.length, 1);
  assert.equal(s.renderFrame(0).get(0, 0), expected);
  s.addLayer('Another');
  s.flatten();
  assert.equal(s.layers.length, 1);
  assert.equal(s.renderFrame(0).get(0, 0), expected);
});

test('frames: add, copy, remove, move, and tags follow', () => {
  const s = new Sprite(1, 1);
  const L = s.layers[0].id;
  s.celImage(L, 0).set(0, 0, RED);
  s.addFrame(1, 0);
  assert.equal(s.frames.length, 2);
  assert.equal(s.getCel(L, 1).image.get(0, 0), RED);
  s.celImage(L, 1).set(0, 0, BLUE);
  assert.equal(s.getCel(L, 0).image.get(0, 0), RED, 'copied cel is independent');
  s.tags.push({ name: 'walk', from: 1, to: 1, direction: 'forward' });
  s.addFrame(0);
  assert.equal(s.getCel(L, 2).image.get(0, 0), BLUE);
  assert.deepEqual([s.tags[0].from, s.tags[0].to], [2, 2]);
  s.moveFrame(2, 0);
  assert.equal(s.getCel(L, 0).image.get(0, 0), BLUE);
  s.removeFrame(0);
  assert.equal(s.frames.length, 2);
  assert.equal(s.getCel(L, 1).image.get(0, 0), RED);
});

test('play order follows tag direction', () => {
  const s = new Sprite(1, 1);
  for (let i = 0; i < 3; i++) s.addFrame();
  assert.deepEqual(s.playOrder({ from: 0, to: 3, direction: 'forward' }), [0, 1, 2, 3]);
  assert.deepEqual(s.playOrder({ from: 0, to: 3, direction: 'reverse' }), [3, 2, 1, 0]);
  assert.deepEqual(s.playOrder({ from: 0, to: 3, direction: 'pingpong' }), [0, 1, 2, 3, 2, 1]);
  assert.deepEqual(s.playOrder({ from: 1, to: 3, direction: 'pingpong-reverse' }), [3, 2, 1, 2]);
});

test('history undo and redo', () => {
  const s = new Sprite(1, 1);
  const h = new History();
  h.push('draw', s.clone());
  s.celImage(s.layers[0].id, 0).set(0, 0, RED);
  const before = h.undo(s.clone());
  assert.equal(before.renderFrame(0).get(0, 0), 0);
  const after = h.redo(before);
  assert.equal(after.renderFrame(0).get(0, 0), RED);
  assert.ok(h.canUndo());
  assert.ok(!h.canRedo());
});

test('selections: rect, ellipse, lasso, wand, add and subtract', () => {
  const sel = new Selection(6, 6);
  sel.combine(shapeRect(6, 6, 0, 0, 2, 2), 'replace');
  assert.deepEqual(sel.bounds(), { x: 0, y: 0, w: 3, h: 3 });
  sel.combine(shapeRect(6, 6, 3, 3, 5, 5), 'add');
  assert.deepEqual(sel.bounds(), { x: 0, y: 0, w: 6, h: 6 });
  sel.combine(shapeRect(6, 6, 0, 0, 5, 2), 'subtract');
  assert.deepEqual(sel.bounds(), { x: 3, y: 3, w: 3, h: 3 });
  assert.ok(!sel.has(0, 0));
  const e = shapeEllipse(6, 6, 0, 0, 5, 5);
  assert.ok(!e[0] && e[2 * 6 + 2]);
  const lasso = shapeLasso(6, 6, [[0, 0], [5, 0], [0, 5]]);
  assert.ok(lasso[0] && lasso[1 * 6 + 1] && !lasso[5 * 6 + 5]);
  const img = new PixelImage(3, 1);
  img.set(0, 0, RED); img.set(1, 0, RED); img.set(2, 0, BLUE);
  assert.deepEqual([...shapeWand(img, 0, 0)], [1, 1, 0]);
  const s2 = new Selection(3, 1, Uint8Array.from([1, 0, 0]));
  s2.offset(1, 0);
  assert.deepEqual([...s2.mask], [0, 1, 0]);
  s2.invert();
  assert.deepEqual([...s2.mask], [1, 0, 1]);
  assert.equal(new Selection(2, 2, Uint8Array.from([1, 0, 0, 0])).edges().length, 4);
});

test('image transforms', () => {
  const img = new PixelImage(2, 1);
  img.set(0, 0, RED); img.set(1, 0, BLUE);
  assert.equal(flipImage(img).get(0, 0), BLUE);
  const r = rotateImage(img, 90);
  assert.deepEqual([r.width, r.height, r.get(0, 0), r.get(0, 1)], [1, 2, RED, BLUE]);
  const r2 = rotateImage(img, 270);
  assert.deepEqual([r2.get(0, 0), r2.get(0, 1)], [BLUE, RED]);
  assert.equal(rotateImage(img, 180).get(0, 0), BLUE);
  const big = scaleImage(img, 4, 2);
  assert.deepEqual([big.get(1, 1), big.get(2, 0)], [RED, BLUE]);
  assert.equal(replaceColor(img, RED, BLUE).get(0, 0), BLUE);
  assert.equal(invertImage(img).get(0, 0), rgba(0, 255, 255));
  const dot = new PixelImage(3, 3);
  dot.set(1, 1, RED);
  const o = outlineImage(dot, BLUE);
  assert.deepEqual([o.get(1, 0), o.get(0, 0), o.get(1, 1)], [BLUE, 0, RED]);
  assert.equal(outlineImage(dot, BLUE, { shape: 'square' }).get(0, 0), BLUE);
  const grey = adjustHsl(img, { saturation: -100 });
  const g = grey.get(0, 0);
  assert.equal(g & 255, (g >>> 8) & 255);
  const hueShift = adjustHsl(img, { hue: 120 });
  assert.equal(hueShift.get(0, 0), rgba(0, 255, 0));
  assert.equal(brightnessContrast(img, 100, 0).get(0, 0), rgba(255, 255, 255));
  const masked = invertImage(img, Uint8Array.from([0, 1]));
  assert.deepEqual([masked.get(0, 0), masked.get(1, 0)], [RED, rgba(255, 255, 0)]);
  const reg = transformRegion(img, Uint8Array.from([1, 1]), { x: 0, y: 0, w: 2, h: 1 }, (p) => flipImage(p));
  assert.deepEqual([reg.get(0, 0), reg.get(1, 0)], [BLUE, RED]);
});

test('sprite trim, rotate and resize', () => {
  const s = new Sprite(8, 8);
  s.celImage(s.layers[0].id, 0).set(3, 2, RED);
  s.celImage(s.layers[0].id, 0).set(4, 5, RED);
  spriteTrim(s);
  assert.deepEqual([s.width, s.height], [2, 4]);
  spriteRotate(s, 90);
  assert.deepEqual([s.width, s.height], [4, 2]);
  spriteResize(s, 8, 4);
  assert.deepEqual([s.width, s.height], [8, 4]);
  assert.equal(s.renderFrame(0).width, 8);
});

test('undo snapshots share images and copy only what is drawn on', () => {
  const s = new Sprite(4, 4);
  const L1 = s.layers[0].id;
  const L2 = s.addLayer('Two').id;
  s.celImage(L1, 0).set(0, 0, RED);
  s.celImage(L2, 0).set(1, 1, BLUE);
  const snap = s.snapshot();
  assert.equal(snap.getCel(L1, 0).image, s.getCel(L1, 0).image, 'shared, not copied');
  s.celImage(L1, 0).set(2, 2, BLUE); // copy-on-write
  assert.notEqual(snap.getCel(L1, 0).image, s.getCel(L1, 0).image);
  assert.equal(snap.getCel(L1, 0).image.get(2, 2), 0, 'the undo step is untouched');
  assert.equal(snap.getCel(L2, 0).image, s.getCel(L2, 0).image, 'unchanged cel still shared');
  // Restoring a snapshot and drawing again leaves the snapshot alone too.
  // Undo makes the stored step current again; drawing on it leaves the redo step alone.
  const h = new History();
  h.push('x', snap);
  const back = h.undo(s.snapshot());
  back.celImage(L1, 0).set(3, 3, RED);
  const redo = h.redo(back.snapshot());
  assert.equal(redo.getCel(L1, 0).image.get(3, 3), 0, 'redo step untouched');
  assert.equal(redo.getCel(L1, 0).image.get(2, 2), BLUE);
  assert.equal(back.renderFrame(0).get(3, 3), RED);
});

test('groups: opacity and blend mode, hidden groups, removing, merging and duplicating', async () => {
  const { readAseprite, writeAseprite } = await import('../src/io/aseprite.js');
  // Bottom first: Back, Group > [A, B]
  const s = new Sprite(1, 1, { empty: true });
  s.frames.push({ duration: 100 });
  s.layers.push({ ...s.addLayer('Back'), childLevel: 0 });
  s.layers.length = 1;
  const g = s.addGroup('Group', s.layers[0].id);
  const a = s.addLayer('A', s.layers.length, { childLevel: 1 });
  const b = s.addLayer('B', s.layers.length, { childLevel: 1 });
  s.celImage(s.layers[0].id, 0).set(0, 0, rgba(0, 0, 0));
  s.celImage(a.id, 0).set(0, 0, rgba(255, 255, 255));
  assert.equal(s.renderFrame(0).get(0, 0), rgba(255, 255, 255));
  g.opacity = 128;
  assert.equal(s.renderFrame(0).get(0, 0), rgba(128, 128, 128), 'group opacity');
  g.opacity = 255; g.blendMode = 'multiply';
  s.celImage(a.id, 0).set(0, 0, rgba(255, 0, 0));
  s.celImage(s.layers[0].id, 0).set(0, 0, rgba(255, 255, 255));
  assert.equal(s.renderFrame(0).get(0, 0), rgba(255, 0, 0), 'group blend mode');
  g.blendMode = 'normal';
  g.visible = false;
  assert.ok(!s.isLayerShown(s.layerIndex(a.id)), 'a hidden group hides its layers');
  assert.equal(s.renderFrame(0).get(0, 0), rgba(255, 255, 255));
  g.visible = true;
  // Merge B down onto A (same group).
  s.celImage(b.id, 0).set(0, 0, rgba(0, 0, 255, 128));
  const before = s.renderFrame(0).get(0, 0);
  assert.equal(s.layerBelow(b.id).id, a.id);
  assert.ok(s.mergeDown(b.id));
  assert.equal(s.renderFrame(0).get(0, 0), before);
  assert.equal(s.layerBelow(a.id), null, 'A is the bottom of its group');
  // Duplicate the group: its layer comes too, with its pixels.
  const copy = s.duplicateLayer(g.id);
  assert.deepEqual(s.layers.map((l) => [l.name, l.childLevel]), [['Back', 0], ['Group', 0], ['A', 1], ['Group Copy', 0], ['A', 1]]);
  assert.equal(s.getCel(s.layers[4].id, 0).image.get(0, 0), s.getCel(a.id, 0).image.get(0, 0));
  // Save and read back: groups, levels, opacity, folded state.
  g.opacity = 77; g.collapsed = true;
  const back = await readAseprite(await writeAseprite(s));
  assert.deepEqual(back.layers.map((l) => [l.name, l.type, l.childLevel]), s.layers.map((l) => [l.name, l.type, l.childLevel]));
  assert.equal(back.layers[1].opacity, 77);
  assert.equal(back.layers[1].collapsed, true);
  assert.ok(back.renderFrame(0).equals(s.renderFrame(0)));
  // Removing a group removes its layers; the last image layer is kept.
  assert.ok(s.removeLayer(copy.id));
  assert.equal(s.layers.length, 3);
  assert.ok(s.stepLayer(g.id, -1));
  assert.deepEqual(s.layers.map((l) => l.name), ['Group', 'A', 'Back']);
});

test('reference layers show in the editor only', () => {
  const s = new Sprite(1, 1);
  const r = s.addLayer('Ref', 1, { reference: true });
  s.celImage(r.id, 0).set(0, 0, rgba(255, 0, 0));
  assert.equal(s.renderFrame(0).get(0, 0), 0, 'left out of exports');
  assert.equal(s.renderFrame(0, { includeReference: true }).get(0, 0), rgba(255, 0, 0));
});

test('linked cels share one picture through drawing, undo, transforms and frame changes', () => {
  const s = new Sprite(4, 4);
  s.addFrame(); s.addFrame();
  const L = s.layers[0].id;
  s.celImage(L, 0).set(0, 0, RED);
  assert.equal(s.linkCels(L, [0, 1, 2]), 3);
  assert.deepEqual(s.linkedFrames(L, 2), [0, 1, 2]);
  // Drawing on one frame shows on all, also after an undo snapshot froze the picture.
  const before = s.snapshot();
  s.celImage(L, 2).set(1, 0, BLUE);
  assert.equal(s.getCel(L, 0).image.get(1, 0), BLUE);
  assert.equal(before.getCel(L, 0).image.get(1, 0), 0, 'the snapshot keeps the old picture');
  assert.equal(before.getCel(L, 0), before.getCel(L, 1), 'and its cels stay linked');
  // A whole-sprite flip turns the shared picture once, not once per frame.
  spriteRotate(s, 180);
  assert.equal(s.getCel(L, 1).image.get(3, 3), RED);
  // Unlink: the frame keeps the picture but changes alone from then on.
  assert.ok(s.unlinkCel(L, 1));
  s.celImage(L, 1).set(2, 2, BLUE);
  assert.equal(s.getCel(L, 0).image.get(2, 2), 0);
  assert.deepEqual(s.linkedFrames(L, 0), [0, 2]);
  // Moving and removing frames keep the link; a duplicated layer has its own linked copy.
  s.moveFrame(2, 1);
  assert.deepEqual(s.linkedFrames(L, 0), [0, 1]);
  const copy = s.duplicateLayer(L);
  assert.equal(s.getCel(copy.id, 0), s.getCel(copy.id, 1));
  assert.notEqual(s.getCel(copy.id, 0), s.getCel(L, 0));
  const c = s.clone();
  assert.equal(c.getCel(L, 0), c.getCel(L, 1));
  assert.notEqual(c.getCel(L, 0).image, s.getCel(L, 0).image);
  s.removeFrame(0);
  assert.equal(s.isLinked(L, 0), false);
  assert.deepEqual(s.uniqueCels(L, [0, 1]).length, 2);
});

test('slices: keys by frame, hit testing, and they follow resize, crop, canvas size, rotate and flip', async () => {
  const { makeSlice, sliceKey, sliceAt, nextSliceName, normalizeKey } = await import('../src/core/slices.js');
  const s = new Sprite(10, 8);
  const a = makeSlice('Door', { x: 2, y: 1, w: 4, h: 5 }, { center: { x: 1, y: 1, w: 2, h: 3 }, pivot: { x: 2, y: 5 } });
  a.keys.push({ frame: 3, x: 0, y: 0, w: 2, h: 2, center: null, pivot: null });
  s.slices.push(a);
  assert.equal(sliceKey(a, 0).x, 2);
  assert.equal(sliceKey(a, 2).x, 2);
  assert.equal(sliceKey(a, 5).w, 2);
  assert.equal(sliceAt(s.slices, 0, 3, 3), a);
  assert.equal(sliceAt(s.slices, 0, 9, 7), null);
  assert.equal(nextSliceName(s.slices), 'Slice 2');
  // Undo copies are separate.
  const snap = s.snapshot();
  sliceKey(a, 0).x = 7;
  assert.equal(sliceKey(snap.slices[0], 0).x, 2);
  sliceKey(a, 0).x = 2;
  // Rotate 90° clockwise in a 10 × 8 sprite: the rectangle and its centre and pivot turn.
  spriteRotate(s, 90);
  assert.deepEqual([s.width, s.height], [8, 10]);
  let k = sliceKey(a, 0);
  assert.deepEqual([k.x, k.y, k.w, k.h], [8 - 1 - 5, 2, 5, 4]);
  assert.deepEqual(k.center, { x: 1, y: 1, w: 3, h: 2 });
  assert.deepEqual(k.pivot, { x: 0, y: 2 });
  spriteRotate(s, 270);
  k = sliceKey(a, 0);
  assert.deepEqual([k.x, k.y, k.w, k.h], [2, 1, 4, 5]);
  assert.deepEqual(k.center, { x: 1, y: 1, w: 2, h: 3 });
  // Flip, scale, crop and canvas size.
  const { spriteFlip, spriteCrop } = await import('../src/core/transform.js');
  spriteFlip(s, true);
  assert.equal(sliceKey(a, 0).x, 10 - 2 - 4);
  spriteFlip(s, true);
  spriteResize(s, 20, 16);
  k = sliceKey(a, 0);
  assert.deepEqual([k.x, k.y, k.w, k.h], [4, 2, 8, 10]);
  spriteCrop(s, 2, 2, 12, 12);
  assert.deepEqual([sliceKey(a, 0).x, sliceKey(a, 0).y], [2, 0]);
  s.resizeCanvas(14, 14, 1, 1);
  assert.deepEqual([sliceKey(a, 0).x, sliceKey(a, 0).y], [3, 1]);
  // A centre never sticks out of its slice.
  const n = normalizeKey({ x: 0, y: 0, w: 3, h: 3, center: { x: 2, y: 2, w: 5, h: 5 }, pivot: null });
  assert.deepEqual(n.center, { x: 2, y: 2, w: 1, h: 1 });
});
