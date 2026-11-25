import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelImage } from '../src/core/image.js';
import { rgba, rgbToHsv, red, green, blue } from '../src/core/color.js';
import { Painter } from '../src/core/draw.js';
import { offsetImage, snapToPalette, makeRamp, sliceSheet, uniqueImages, bufToImage, nearestColor } from '../src/tiles/tools.js';
import { LPCTiles } from '../src/tiles/forge.js';

const RED = rgba(255, 0, 0), BLUE = rgba(0, 0, 255), GREEN = rgba(0, 255, 0);

test('offset wraps pixels round the edges', () => {
  const img = new PixelImage(4, 2);
  img.set(0, 0, RED); img.set(3, 1, BLUE);
  const o = offsetImage(img, 1, 1);
  assert.equal(o.get(1, 1), RED);
  assert.equal(o.get(0, 0), BLUE, 'bottom-right wraps to top-left');
  assert.ok(offsetImage(offsetImage(img, 2, 1), -2, -1).equals(img));
  const half = offsetImage(img, 2, 1);
  assert.ok(offsetImage(half, 2, 1).equals(img), 'two half offsets are a full turn');
});

test('wrap drawing continues across the edges', () => {
  const img = new PixelImage(4, 4);
  const p = new Painter(img, { color: RED, wrap: true, brush: { type: 'square', size: 3 } });
  p.stamp(0, 0); // covers -1..1 in x and y
  for (const [x, y] of [[0, 0], [3, 0], [0, 3], [3, 3]]) assert.equal(img.get(x, y), RED, `${x},${y}`);
  const q = new Painter(new PixelImage(4, 4), { color: RED, wrap: true });
  q.strokeTo(2, 1); q.strokeTo(5, 1);
  assert.equal(q.target.get(1, 1), RED, 'x=5 wraps to 1');
});

test('snap to palette maps to the nearest colour, keeps alpha, can dither', () => {
  const img = new PixelImage(4, 1);
  img.set(0, 0, rgba(250, 10, 10)); img.set(1, 0, rgba(10, 10, 240, 128)); img.set(2, 0, 0);
  const pal = [RED, BLUE, GREEN];
  const s = snapToPalette(img, pal);
  assert.equal(s.get(0, 0), RED);
  assert.equal(s.get(1, 0), rgba(0, 0, 255, 128));
  assert.equal(s.get(2, 0), 0);
  const mid = new PixelImage(8, 8);
  mid.clear(rgba(128, 0, 128));
  const d = snapToPalette(mid, [RED, BLUE], { dither: 'ordered' });
  const reds = d.data.filter((c) => c === RED).length;
  assert.ok(reds > 10 && reds < 54, `dithered mix: ${reds} red of 64`);
  assert.equal(nearestColor(rgba(0, 200, 0), pal), GREEN);
});

test('ramps go dark to light and shift hue', () => {
  const ramp = makeRamp(rgba(80, 160, 60), { steps: 6 });
  assert.equal(ramp.length, 6);
  const v = ramp.map((c) => rgbToHsv(red(c), green(c), blue(c)).v);
  for (let i = 1; i < v.length; i++) assert.ok(v[i] > v[i - 1], `values rise: ${v}`);
  const hues = ramp.map((c) => rgbToHsv(red(c), green(c), blue(c)).h);
  assert.ok(hues[0] > hues[5], `shadows lean blue, lights lean yellow: ${hues}`);
  assert.equal(makeRamp(RED, { steps: 99 }).length, 16);
});

test('slice a sheet, skipping empty and duplicate tiles', () => {
  const sheet = new PixelImage(2 + 3 * 4 + 2 * 1, 2 + 4 + 2); // margin 1, spacing 1, 3 tiles of 4×4
  const paint = (tx, c) => { for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) sheet.set(1 + tx * 5 + x, 1 + y, c); };
  paint(0, RED); paint(2, RED);
  const all = sliceSheet(sheet, 4, 4, { margin: 1, spacing: 1 });
  assert.equal(all.length, 3);
  assert.equal(all[2].col, 2);
  const used = sliceSheet(sheet, 4, 4, { margin: 1, spacing: 1, skipEmpty: true });
  assert.equal(used.length, 2);
  assert.equal(uniqueImages(used.map((t) => t.image)).length, 1);
});

test('tile forge: deterministic seamless tiles and terrain sheets', () => {
  const opts = { seed: 'meadow', amount: 0.35, variants: 2, details: 1, tint: 0, snap: true };
  const a = LPCTiles.tileSet('grass', opts), b = LPCTiles.tileSet('grass', opts);
  assert.equal(a.length, 4);
  for (let i = 0; i < a.length; i++) assert.ok(bufToImage(a[i].buf).equals(bufToImage(b[i].buf)), 'same seed, same tile');
  const other = LPCTiles.tileSet('grass', { ...opts, seed: 'other' });
  assert.ok(!bufToImage(a[0].buf).equals(bufToImage(other[0].buf)));
  for (const key of LPCTiles.ORDER) {
    const img = bufToImage(LPCTiles.genTile(key, 'center', 0, opts));
    assert.deepEqual([img.width, img.height], [32, 32], key);
    assert.ok(img.data.every((c) => c >>> 24 === 255), `${key} base tile is opaque`);
  }
  const sheet = bufToImage(LPCTiles.terrainSheet('dirt', opts));
  assert.deepEqual([sheet.width, sheet.height], [96, 192]);
  assert.ok(sheet.data.some((c) => c >>> 24 === 0) && sheet.data.some((c) => c >>> 24 === 255), 'transparent outside, opaque inside');
});

test('tilemap layers: tiles drawn from the grid, pixel edits change the tile everywhere or here, convert, refit, tidy', async () => {
  const { Sprite } = await import('../src/core/sprite.js');
  const T = await import('../src/core/tilemap.js');
  const { rgba } = await import('../src/core/color.js');
  const R = rgba(255, 0, 0), G = rgba(0, 255, 0), B = rgba(0, 0, 255);
  const s = new Sprite(8, 4);
  s.addFrame(0, 0);
  const L = s.layers[0].id;
  // Draw two equal 4×4 squares side by side: converting keeps one tile, used twice.
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) s.celImage(L, 0).set(x, y, R);
  s.celImage(L, 1).set(0, 0, G);
  const ti = T.layerToTilemap(s, L, 4, 4);
  const ts = s.tilesets[ti];
  assert.equal(s.layers[0].type, 'tilemap');
  assert.equal(ts.tiles.length, 3, 'empty tile, the red square, the green-dotted one');
  assert.deepEqual([...s.getCel(L, 0).tilemap.data], [1, 1]);
  assert.deepEqual([...s.getCel(L, 1).tilemap.data], [2, 0]);
  // Everywhere: a pixel drawn on the left tile shows on the right one too, in both frames.
  const snap = s.snapshot();
  s.celImage(L, 0).set(1, 1, B);
  assert.equal(T.syncTilemaps(s, 'everywhere'), 1);
  assert.equal(s.getCel(L, 0).image.get(5, 1) >>> 0, B, 'the other place with that tile changed');
  assert.equal(ts.tiles.length, 3);
  assert.equal(snap.tilesets[ti].tiles[1].get(1, 1) >>> 0, R, 'the undo copy keeps the old tile');
  // Here: the edited place gets a tile of its own; the other keeps the old one.
  s.celImage(L, 0).set(6, 2, G);
  T.syncTilemaps(s, 'here');
  assert.deepEqual([...s.getCel(L, 0).tilemap.data], [1, 3]);
  assert.equal(s.getCel(L, 0).image.get(2, 2) >>> 0, R);
  // Erasing a whole place makes it tile 0; drawing on an empty place reuses a tile that looks the same.
  const img = s.celImage(L, 1);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) img.set(x, y, 0);
  for (let y = 0; y < 4; y++) for (let x = 4; x < 8; x++) img.set(x, y, s.getCel(L, 0).image.get(x - 4, y));
  T.syncTilemaps(s, 'everywhere');
  assert.deepEqual([...s.getCel(L, 1).tilemap.data], [0, 1]);
  // Unused tiles go, and the grids are renumbered.
  assert.equal(T.removeUnusedTiles(s, ti), 1, 'the green-dotted tile is unused now');
  assert.deepEqual([...s.getCel(L, 0).tilemap.data], [1, 2]);
  // Growing the canvas by 2 on the left moves the grid; tiles stay where they were.
  s.resizeCanvas(10, 4, 2, 0);
  const tm = s.getCel(L, 0).tilemap;
  assert.deepEqual([tm.x, tm.cols], [-2, 3]);
  assert.deepEqual([...tm.data], [0, 1, 2]);
  assert.equal(s.getCel(L, 0).image.get(3, 1) >>> 0, B);
  // Flips (from Aseprite files) draw the tile mirrored.
  const flipped = T.tileImage(ts, 1 | T.FLIP_X);
  assert.equal(flipped.get(2, 1) >>> 0, B);
  // A sheet of the tiles, and back to an ordinary layer.
  assert.deepEqual([T.tilesetSheet(ts).width, T.tilesetSheet(ts).height], [8, 4]);
  assert.ok(T.tilemapToLayer(s, L));
  assert.equal(s.layers[0].type, 'image');
  assert.equal(s.getCel(L, 0).tilemap, undefined);
});

test('.aseprite keeps tilemap layers: tilesets, grids, flips and linked tilemap cels', async () => {
  const { Sprite } = await import('../src/core/sprite.js');
  const T = await import('../src/core/tilemap.js');
  const { readAseprite, writeAseprite } = await import('../src/io/aseprite.js');
  const { rgba } = await import('../src/core/color.js');
  const s = new Sprite(6, 6);
  s.addFrame();
  const L = s.layers[0].id;
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) s.celImage(L, 0).set(x, y, rgba(10 * x, 20 * y, 200));
  s.celImage(L, 0).set(4, 4, rgba(1, 2, 3));
  const ti = T.layerToTilemap(s, L, 3, 3);
  s.getCel(L, 0).tilemap.data[3] = 1 | T.FLIP_X;
  T.redrawTilemaps(s);
  s.linkCels(L, [0, 1]);
  s.addLayer('Plain');
  const back = await readAseprite(await writeAseprite(s));
  const B = back.layers[0];
  assert.equal(B.type, 'tilemap');
  assert.equal(back.layers[1].type, 'image');
  const bts = back.tilesets[B.tileset];
  assert.deepEqual([bts.tileW, bts.tileH, bts.tiles.length], [3, 3, s.tilesets[ti].tiles.length]);
  assert.deepEqual([...back.getCel(B.id, 0).tilemap.data], [...s.getCel(L, 0).tilemap.data]);
  assert.ok(back.getCel(B.id, 0).image.equals(s.getCel(L, 0).image));
  assert.equal(back.getCel(B.id, 0), back.getCel(B.id, 1), 'still linked');
});
