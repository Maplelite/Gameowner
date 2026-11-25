// Tile stamping and LPC-layout terrain auto-tiling.
//
// A terrain is painted on the corners (vertices) of the tile grid. Each tile then
// depends on which of its four corners hold terrain, and is taken from a sheet in the
// Liberated Pixel Cup layout, 3 × 6 tiles (96 × 192 at 32 px):
//
//   row 0–1, col 0: small patches          row 0–1, cols 1–2: inner corners (a hole)
//   rows 2–4: the outer block (corners, edges, centre)     row 5: three fill variants
//
// That is the layout of the LPC base terrains (grass, dirt, water, …) and of the Tile
// Forge's terrain sheets.
import { PixelImage } from '../core/image.js';

// Corner bits: TL = 8, TR = 4, BL = 2, BR = 1.
// Which sheet cell(s) [col, row] draw a tile with those corners.
export const LPC_CORNERS = {
  0b0001: [[0, 2]], 0b0010: [[2, 2]], 0b0100: [[0, 4]], 0b1000: [[2, 4]], // outer corners
  0b0011: [[1, 2]], 0b1100: [[1, 4]], 0b0101: [[0, 3]], 0b1010: [[2, 3]], // edges
  0b1110: [[1, 0]], 0b1101: [[2, 0]], 0b1011: [[1, 1]], 0b0111: [[2, 1]], // inner corners
  0b1001: [[2, 4], [0, 2]], 0b0110: [[0, 4], [2, 2]], // diagonals: two outer corners together
};
export const LPC_FILLS = [[1, 3], [0, 5], [1, 5], [2, 5]];

export function isLpcTerrainSheet(img, t) {
  return !!img && t > 0 && img.width === 3 * t && img.height === 6 * t;
}

// A terrain's state for one cel: corner flags on a (cols+1) × (rows+1) grid.
export function newTerrain(width, height, t) {
  const cols = Math.ceil(width / t), rows = Math.ceil(height / t);
  return { t, cols, rows, verts: new Uint8Array((cols + 1) * (rows + 1)) };
}

export const cornerBits = (tr, cx, cy) => {
  const v = (x, y) => tr.verts[y * (tr.cols + 1) + x];
  return (v(cx, cy) << 3) | (v(cx + 1, cy) << 2) | (v(cx, cy + 1) << 1) | v(cx + 1, cy + 1);
};

// A small stable number per cell, so fill variants don't flicker as you paint.
const cellHash = (x, y) => ((Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663)) >>> 0) % 100;

// Draw one tile of the terrain into img from the sheet.
export function drawTerrainCell(img, sheet, tr, cx, cy, { variety = true } = {}) {
  const t = tr.t;
  const x0 = cx * t, y0 = cy * t;
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) img.set(x0 + x, y0 + y, 0);
  const bits = cornerBits(tr, cx, cy);
  if (!bits) return;
  let cells;
  if (bits === 0b1111) {
    const h = cellHash(cx, cy);
    cells = [variety && h >= 70 ? LPC_FILLS[1 + (h % 3)] : LPC_FILLS[0]];
  } else cells = LPC_CORNERS[bits];
  cells.forEach(([sc, sr], i) => img.paste(sheet.crop(sc * t, sr * t, t, t), x0, y0, i > 0));
}

/**
 * Set terrain on the four corners of cell (cx, cy) (on = true) or clear them, then
 * redraw the cells those corners touch. Returns the redrawn cells.
 */
export function paintTerrain(img, sheet, tr, cx, cy, on, opts) {
  if (cx < 0 || cy < 0 || cx >= tr.cols || cy >= tr.rows) return [];
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) tr.verts[(cy + dy) * (tr.cols + 1) + cx + dx] = on ? 1 : 0;
  const done = [];
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x < 0 || y < 0 || x >= tr.cols || y >= tr.rows) continue;
    drawTerrainCell(img, sheet, tr, x, y, opts);
    done.push([x, y]);
  }
  return done;
}

// Stamp a block of tiles (cells c0..c1 × r0..r1 of the tileset) with its top-left at cell (cx, cy).
export function stampTiles(img, tileset, t, sel, cx, cy) {
  for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) {
    img.paste(tileset.crop(c * t, r * t, t, t), (cx + c - sel.c0) * t, (cy + r - sel.r0) * t);
  }
}

export function eraseTiles(img, t, cx, cy, w = 1, hgt = 1) {
  for (let y = cy * t; y < (cy + hgt) * t; y++) for (let x = cx * t; x < (cx + w) * t; x++) img.set(x, y, 0);
}

export { PixelImage };
