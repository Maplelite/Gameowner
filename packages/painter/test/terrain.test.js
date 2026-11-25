import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelImage } from '../src/core/image.js';
import { rgba } from '../src/core/color.js';
import { LPC_CORNERS, newTerrain, paintTerrain, drawTerrainCell, cornerBits, isLpcTerrainSheet, stampTiles, eraseTiles } from '../src/tiles/terrain.js';
import { LPCTiles } from '../src/tiles/forge.js';
import { bufToImage } from '../src/tiles/tools.js';

// A sheet whose every cell is a solid, different colour, so we can see which cell was used.
function codedSheet(t = 4) {
  const img = new PixelImage(3 * t, 6 * t);
  for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) {
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) img.set(c * t + x, r * t + y, rgba(c * 80 + 1, r * 40 + 1, 7));
  }
  return img;
}
const code = (c, r) => rgba(c * 80 + 1, r * 40 + 1, 7);

test('every corner combination but empty and full has a tile', () => {
  for (let b = 1; b < 15; b++) assert.ok(LPC_CORNERS[b], `bits ${b.toString(2)}`);
  assert.ok(isLpcTerrainSheet(codedSheet(4), 4));
  assert.ok(!isLpcTerrainSheet(new PixelImage(96, 96), 32));
});

test('painting one cell gives the outer block around it', () => {
  const t = 4, sheet = codedSheet(t);
  const img = new PixelImage(5 * t, 5 * t);
  const tr = newTerrain(img.width, img.height, t);
  paintTerrain(img, sheet, tr, 2, 2, true, { variety: false });
  const at = (cx, cy) => img.get(cx * t + 1, cy * t + 1);
  assert.equal(at(2, 2), code(1, 3), 'centre');
  assert.equal(at(1, 1), code(0, 2), 'top-left corner');
  assert.equal(at(2, 1), code(1, 2), 'top edge');
  assert.equal(at(3, 1), code(2, 2), 'top-right corner');
  assert.equal(at(1, 2), code(0, 3), 'left edge');
  assert.equal(at(3, 2), code(2, 3), 'right edge');
  assert.equal(at(1, 3), code(0, 4), 'bottom-left');
  assert.equal(at(2, 3), code(1, 4), 'bottom edge');
  assert.equal(at(3, 3), code(2, 4), 'bottom-right');
  assert.equal(at(0, 0), 0, 'outside stays empty');
});

test('a hole gives inner corners, and erasing a cell cuts a gap with edges round it', () => {
  const t = 4, sheet = codedSheet(t);
  const img = new PixelImage(5 * t, 5 * t);
  const tr = newTerrain(img.width, img.height, t);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) paintTerrain(img, sheet, tr, x, y, true, { variety: false });
  // Clear one corner (vertex 3,3) and redraw the four cells that share it.
  tr.verts[3 * (tr.cols + 1) + 3] = 0;
  for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]]) drawTerrainCell(img, sheet, tr, x, y, { variety: false });
  const at = (cx, cy) => img.get(cx * t + 1, cy * t + 1);
  assert.equal(at(2, 2), code(1, 0), 'hole at bottom-right');
  assert.equal(at(3, 2), code(2, 0), 'hole at bottom-left');
  assert.equal(at(2, 3), code(1, 1), 'hole at top-right');
  assert.equal(at(3, 3), code(2, 1), 'hole at top-left');
  // Erasing cell (1,1) clears its four corners: it is empty, and its neighbours get edges.
  paintTerrain(img, sheet, tr, 1, 1, false, { variety: false });
  assert.equal(at(1, 1), 0);
  assert.equal(cornerBits(tr, 1, 0), 0b1100, 'above it: only its top corners');
  assert.equal(at(1, 0), code(1, 4), 'so the bottom-edge tile');
});

test('works with a Tile Forge terrain sheet', () => {
  const sheet = bufToImage(LPCTiles.terrainSheet('grass', { seed: 'x' }));
  assert.ok(isLpcTerrainSheet(sheet, 32));
  const img = new PixelImage(96, 96);
  const tr = newTerrain(96, 96, 32);
  paintTerrain(img, sheet, tr, 1, 1, true);
  assert.ok(img.get(48, 48) >>> 24 === 255, 'centre is filled');
  assert.equal(img.get(0, 0) >>> 24, 0, 'the top-left corner tile is empty at its outer corner');
  assert.equal(img.get(31, 31) >>> 24, 255, 'and filled where it meets the centre');
});

test('stamp and erase blocks of tiles on the grid', () => {
  const ts = new PixelImage(8, 4); // two 4×4 tiles
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) ts.set(x, y, x < 4 ? rgba(255, 0, 0) : rgba(0, 0, 255));
  const img = new PixelImage(16, 8);
  stampTiles(img, ts, 4, { c0: 0, r0: 0, c1: 1, r1: 0 }, 1, 1);
  assert.equal(img.get(4, 4), rgba(255, 0, 0));
  assert.equal(img.get(8, 4), rgba(0, 0, 255));
  assert.equal(img.get(0, 0), 0);
  eraseTiles(img, 4, 2, 1);
  assert.equal(img.get(8, 4), 0);
  assert.equal(img.get(4, 4), rgba(255, 0, 0));
});
