// Tilemap layers, as Aseprite 1.3 has them. A sprite keeps tilesets (lists of tiles of one
// size; tile 0 is always the empty tile); a tilemap layer names one, and each of its cels
// keeps a grid of tile numbers. The cel's picture is drawn from its grid, so everything
// that reads pictures (the canvas, exports, thumbnails) works as for any layer.
//
// Drawing on a tilemap layer with the pixel tools edits the picture; syncTilemaps then
// carries the change into the tiles: by default the tile itself changes, so every place
// that uses it changes too ("everywhere"); or the changed places get tiles of their own
// ("here"). An emptied place becomes tile 0, and newly drawn places reuse a tile that
// looks the same, or add one.
//
// sprite.tilesets = [{ id, name, tileW, tileH, tiles: [PixelImage] }]
// layer = { type: 'tilemap', tileset: index, … }
// cel.tilemap = { x, y, cols, rows, data: Uint32Array } — x, y: where tile (0, 0) sits.
import { PixelImage } from './image.js';

export const TILE_ID = 0x1fffffff, FLIP_X = 0x20000000, FLIP_Y = 0x40000000, FLIP_D = 0x80000000;

let nextTilesetId = 1;

export function makeTileset(name, tileW, tileH) {
  return { id: nextTilesetId++, name, tileW, tileH, tiles: [new PixelImage(tileW, tileH)] };
}

// A grid that covers a W × H sprite from (x, y), x and y in (-tileW, 0].
export function makeTilemap(W, H, tileW, tileH, x = 0, y = 0) {
  const cols = Math.max(1, Math.ceil((W - x) / tileW)), rows = Math.max(1, Math.ceil((H - y) / tileH));
  return { x, y, cols, rows, data: new Uint32Array(cols * rows) };
}

export const copyTilemap = (tm) => ({ ...tm, data: tm.data.slice() });
export const copyTilesets = (sets, deep = false) => (sets || []).map((t) => ({ ...t, tiles: deep ? t.tiles.map((i) => i.clone()) : t.tiles.slice() }));

// A tile as drawn, with its flips (diagonal first, then x, then y, as Tiled and Aseprite).
export function tileImage(ts, value) {
  const id = value & TILE_ID;
  const src = ts.tiles[id];
  if (!src || id === 0) return null;
  if (!(value & (FLIP_X | FLIP_Y | FLIP_D))) return src;
  const out = new PixelImage(ts.tileW, ts.tileH);
  for (let y = 0; y < ts.tileH; y++) for (let x = 0; x < ts.tileW; x++) {
    let sx = x, sy = y;
    if (value & FLIP_Y) sy = ts.tileH - 1 - sy;
    if (value & FLIP_X) sx = ts.tileW - 1 - sx;
    if (value & FLIP_D) [sx, sy] = [sy, sx];
    out.data[y * ts.tileW + x] = src.data[sy * src.width + sx] ?? 0;
  }
  return out;
}

// The picture of a tilemap cel.
export function renderTilemap(W, H, ts, tm) {
  const out = new PixelImage(W, H);
  for (let r = 0; r < tm.rows; r++) for (let c = 0; c < tm.cols; c++) {
    const img = tileImage(ts, tm.data[r * tm.cols + c]);
    if (img) out.paste(img, tm.x + c * ts.tileW, tm.y + r * ts.tileH);
  }
  return out;
}

// The grid cell at sprite pixel (px, py), or null outside the grid.
export function cellAt(tm, ts, px, py) {
  const c = Math.floor((px - tm.x) / ts.tileW), r = Math.floor((py - tm.y) / ts.tileH);
  return c >= 0 && r >= 0 && c < tm.cols && r < tm.rows ? [c, r] : null;
}

// Put tile `value` at cell (c, r) of a tilemap cel and draw it into the cel's picture
// (which the caller made writable).
export function setCell(cel, ts, c, r, value) {
  const tm = cel.tilemap;
  if (c < 0 || r < 0 || c >= tm.cols || r >= tm.rows) return false;
  if (tm.data[r * tm.cols + c] === value) return false;
  tm.data[r * tm.cols + c] = value;
  const x0 = tm.x + c * ts.tileW, y0 = tm.y + r * ts.tileH;
  const img = cel.image;
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + ts.tileH); y++) for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + ts.tileW); x++) img.data[y * img.width + x] = 0;
  const t = tileImage(ts, value);
  if (t) img.paste(t, x0, y0);
  return true;
}

const sameData = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
function hashData(d) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 0x01000193); return h >>> 0; }

// Finds tiles by their pixels, to reuse a tile that looks the same.
function tileIndex(ts) {
  const map = new Map();
  ts.tiles.forEach((t, i) => { if (i) { const k = hashData(t.data); (map.get(k) || map.set(k, []).get(k)).push(i); } });
  return {
    find(img) { for (const i of map.get(hashData(img.data)) || []) if (sameData(ts.tiles[i].data, img.data)) return i; return 0; },
    add(img) { ts.tiles.push(img); const k = hashData(img.data); (map.get(k) || map.set(k, []).get(k)).push(ts.tiles.length - 1); return ts.tiles.length - 1; },
  };
}

// The part of the cel's picture at a cell, as a tile (pixels outside the sprite come from
// the old tile, so a cell at the edge keeps what cannot be seen).
function cellPicture(img, tm, ts, c, r, old) {
  const x0 = tm.x + c * ts.tileW, y0 = tm.y + r * ts.tileH;
  const out = old ? old.clone() : new PixelImage(ts.tileW, ts.tileH);
  for (let y = 0; y < ts.tileH; y++) for (let x = 0; x < ts.tileW; x++) {
    const X = x0 + x, Y = y0 + y;
    if (X >= 0 && Y >= 0 && X < img.width && Y < img.height) out.data[y * ts.tileW + x] = img.data[Y * img.width + X];
  }
  return out;
}

const isEmpty = (img) => { for (const v of img.data) if (v >>> 24) return false; return true; };

// Carry the pixel edits of one tilemap cel into its grid and tileset. Returns true when a
// tile of the tileset changed (so other cels must be drawn again).
export function syncCel(sprite, layer, cel, mode = 'everywhere', edited = new Map()) {
  const ts = sprite.tilesets[layer.tileset];
  if (!ts) return false;
  if (!cel.tilemap) cel.tilemap = makeTilemap(sprite.width, sprite.height, ts.tileW, ts.tileH);
  const tm = cel.tilemap, img = cel.image;
  const expected = renderTilemap(sprite.width, sprite.height, ts, tm);
  if (sameData(expected.data, img.data)) return false;
  const idx = tileIndex(ts);
  let tilesChanged = false;
  for (let r = 0; r < tm.rows; r++) for (let c = 0; c < tm.cols; c++) {
    const x0 = tm.x + c * ts.tileW, y0 = tm.y + r * ts.tileH;
    // Is this cell's part of the picture different from what the grid draws?
    let differs = false;
    for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + ts.tileH) && !differs; y++) {
      for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + ts.tileW); x++) if (img.data[y * img.width + x] !== expected.data[y * img.width + x]) { differs = true; break; }
    }
    if (!differs) continue;
    const k = r * tm.cols + c, value = tm.data[k], id = value & TILE_ID;
    const pic = cellPicture(img, tm, ts, c, r, value && !(value & ~TILE_ID) ? ts.tiles[id] : null);
    if (isEmpty(pic)) { tm.data[k] = 0; continue; }
    // Change the tile itself: everywhere mode, a plain (unflipped) tile, the first time.
    if (mode === 'everywhere' && id && !(value & ~TILE_ID) && !edited.has(id)) {
      ts.tiles[id] = pic;
      edited.set(id, pic);
      tilesChanged = true;
      continue;
    }
    if (edited.get(id) && sameData(edited.get(id).data, pic.data) && !(value & ~TILE_ID)) continue;
    // Otherwise this place gets a tile of its own (one that looks the same, or a new one).
    let n = idx.find(pic);
    if (!n) { n = idx.add(pic); }
    tm.data[k] = n;
  }
  cel.image = renderTilemap(sprite.width, sprite.height, ts, tm);
  return tilesChanged;
}

// Draw every cel of the tilemap layers that use tileset `tsIndex` (or all) again.
export function redrawTilemaps(sprite, tsIndex = null) {
  for (const l of sprite.layers) {
    if (l.type !== 'tilemap' || (tsIndex != null && l.tileset !== tsIndex)) continue;
    const ts = sprite.tilesets[l.tileset];
    if (!ts) continue;
    const seen = new Set();
    for (let f = 0; f < sprite.frames.length; f++) {
      const cel = sprite.getCel(l.id, f);
      if (!cel || seen.has(cel)) continue;
      seen.add(cel);
      if (!cel.tilemap) cel.tilemap = makeTilemap(sprite.width, sprite.height, ts.tileW, ts.tileH);
      cel.image = renderTilemap(sprite.width, sprite.height, ts, cel.tilemap);
    }
  }
}

// After a change: carry pixel edits on tilemap layers into their tiles, and redraw the
// cels whose tiles changed. Only pictures changed since the last undo step can differ
// (the others are frozen), so only those are compared.
export function syncTilemaps(sprite, mode = 'everywhere') {
  const changedSets = new Set();
  for (const l of sprite.layers) {
    if (l.type !== 'tilemap') continue;
    const edited = new Map();
    const seen = new Set();
    for (let f = 0; f < sprite.frames.length; f++) {
      const cel = sprite.getCel(l.id, f);
      if (!cel || seen.has(cel)) continue;
      seen.add(cel);
      if (cel.image.frozen && cel.tilemap) continue;
      if (syncCel(sprite, l, cel, mode, edited)) changedSets.add(l.tileset);
    }
  }
  for (const i of changedSets) redrawTilemaps(sprite, i);
  return changedSets.size;
}

// Make an image layer a tilemap layer: its cels are cut into tiles of tileW × tileH from
// the top left; tiles that look the same are kept once. Uses tileset `tsIndex` (adding to
// it) or a new one. Returns the tileset's index.
export function layerToTilemap(sprite, layerId, tileW, tileH, tsIndex = null) {
  const layer = sprite.layerById(layerId);
  if (tsIndex == null || !sprite.tilesets[tsIndex]) {
    sprite.tilesets.push(makeTileset(`Tileset ${sprite.tilesets.length + 1}`, tileW, tileH));
    tsIndex = sprite.tilesets.length - 1;
  }
  const ts = sprite.tilesets[tsIndex];
  layer.type = 'tilemap';
  layer.tileset = tsIndex;
  const seen = new Set();
  const idx = tileIndex(ts);
  for (let f = 0; f < sprite.frames.length; f++) {
    const cel = sprite.getCel(layerId, f);
    if (!cel || seen.has(cel)) continue;
    seen.add(cel);
    const tm = makeTilemap(sprite.width, sprite.height, ts.tileW, ts.tileH);
    for (let r = 0; r < tm.rows; r++) for (let c = 0; c < tm.cols; c++) {
      const pic = cellPicture(cel.image, tm, ts, c, r, null);
      if (isEmpty(pic)) continue;
      tm.data[r * tm.cols + c] = idx.find(pic) || idx.add(pic);
    }
    cel.tilemap = tm;
    cel.image = renderTilemap(sprite.width, sprite.height, ts, tm);
  }
  return tsIndex;
}

// Make a tilemap layer an ordinary image layer: its cels keep their pictures.
export function tilemapToLayer(sprite, layerId) {
  const layer = sprite.layerById(layerId);
  if (!layer || layer.type !== 'tilemap') return false;
  layer.type = 'image';
  delete layer.tileset;
  for (let f = 0; f < sprite.frames.length; f++) { const cel = sprite.getCel(layerId, f); if (cel) delete cel.tilemap; }
  return true;
}

// For edits that cannot keep tiles (scaling, turning, flipping the whole sprite): every
// tilemap layer becomes an image layer. Returns how many did.
export function untileAll(sprite) {
  let n = 0;
  for (const l of sprite.layers) if (l.type === 'tilemap' && tilemapToLayer(sprite, l.id)) n++;
  return n;
}

// After the canvas grows, shrinks or is cropped (content moved by dx, dy): the grids move
// with it and are made to cover the new size again.
export function moveTilemaps(sprite, dx, dy) {
  for (const l of sprite.layers) {
    if (l.type !== 'tilemap') continue;
    const ts = sprite.tilesets[l.tileset];
    if (!ts) continue;
    const seen = new Set();
    for (let f = 0; f < sprite.frames.length; f++) {
      const cel = sprite.getCel(l.id, f);
      if (!cel?.tilemap || seen.has(cel)) continue;
      seen.add(cel);
      cel.tilemap = refitTilemap(cel.tilemap, ts, sprite.width, sprite.height, dx, dy);
      cel.image = renderTilemap(sprite.width, sprite.height, ts, cel.tilemap);
    }
  }
}

// The same tiles in the same places, with the grid's origin moved by (dx, dy) and brought
// back into (-tileW, 0] × (-tileH, 0], covering W × H.
export function refitTilemap(tm, ts, W, H, dx = 0, dy = 0) {
  let x = tm.x + dx, y = tm.y + dy;
  const shiftC = Math.ceil(x / ts.tileW), shiftR = Math.ceil(y / ts.tileH); // whole cells to add before
  x -= shiftC * ts.tileW; y -= shiftR * ts.tileH;
  const out = makeTilemap(W, H, ts.tileW, ts.tileH, x, y);
  for (let r = 0; r < tm.rows; r++) for (let c = 0; c < tm.cols; c++) {
    const nc = c + shiftC, nr = r + shiftR;
    if (nc >= 0 && nr >= 0 && nc < out.cols && nr < out.rows) out.data[nr * out.cols + nc] = tm.data[r * tm.cols + c];
  }
  return out;
}

// How many places use each tile, over every tilemap cel of the sprite.
export function tileUse(sprite, tsIndex) {
  const n = new Map();
  const seen = new Set();
  for (const l of sprite.layers) {
    if (l.type !== 'tilemap' || l.tileset !== tsIndex) continue;
    for (let f = 0; f < sprite.frames.length; f++) {
      const cel = sprite.getCel(l.id, f);
      if (!cel?.tilemap || seen.has(cel)) continue;
      seen.add(cel);
      for (const v of cel.tilemap.data) { const id = v & TILE_ID; if (id) n.set(id, (n.get(id) || 0) + 1); }
    }
  }
  return n;
}

// Remove tiles no place uses, renumbering the grids. Returns how many went.
export function removeUnusedTiles(sprite, tsIndex) {
  const ts = sprite.tilesets[tsIndex];
  const use = tileUse(sprite, tsIndex);
  const map = new Uint32Array(ts.tiles.length);
  const kept = [ts.tiles[0]];
  for (let i = 1; i < ts.tiles.length; i++) if (use.get(i)) { map[i] = kept.length; kept.push(ts.tiles[i]); }
  const gone = ts.tiles.length - kept.length;
  if (!gone) return 0;
  ts.tiles = kept;
  const seen = new Set();
  for (const l of sprite.layers) {
    if (l.type !== 'tilemap' || l.tileset !== tsIndex) continue;
    for (let f = 0; f < sprite.frames.length; f++) {
      const cel = sprite.getCel(l.id, f);
      if (!cel?.tilemap || seen.has(cel)) continue;
      seen.add(cel);
      const d = cel.tilemap.data;
      for (let i = 0; i < d.length; i++) { const id = d[i] & TILE_ID; if (id) d[i] = (d[i] & ~TILE_ID & 0xffffffff) | map[id]; }
    }
  }
  return gone;
}

// The tiles of a tileset laid out in a sheet `cols` tiles wide (tile 0, the empty one, left
// out), e.g. to export them as a tileset picture.
export function tilesetSheet(ts, cols = 8) {
  const n = ts.tiles.length - 1;
  const c = Math.max(1, Math.min(cols, n)), r = Math.max(1, Math.ceil(n / c));
  const out = new PixelImage(c * ts.tileW, r * ts.tileH);
  for (let i = 1; i < ts.tiles.length; i++) out.paste(ts.tiles[i], ((i - 1) % c) * ts.tileW, Math.floor((i - 1) / c) * ts.tileH);
  return out;
}
