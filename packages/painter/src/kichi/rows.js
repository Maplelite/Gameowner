// Turning sprites into KichiCreator rows: tilesets (with LPC terrains for the map
// editor's Terrain brush), object sets (an atlas with trees, rocks and props, each on its
// foot) and the pictures they use. Pure functions: no server, no page.
import { PixelImage } from '../core/image.js';
import { LPC_CORNERS, LPC_FILLS } from '../tiles/terrain.js';
import { toKey } from './client.js';

export const TILESET = 'core-world.tileset';
export const OBJECT_SET = 'core-world.object-set';
export const ITEM = 'items.item';
export const PART = 'paperdoll.part'; // proposed: see docs/kichicreator-integration.md

// Painter's corner bits (TL 8, TR 4, BL 2, BR 1) as KichiCreator writes them (TL 1, TR 2, BL 4, BR 8).
export const toKichiCorners = (b) => ((b >> 3) & 1) | (((b >> 2) & 1) << 1) | (((b >> 1) & 1) << 2) | ((b & 1) << 3);

/**
 * The terrains of a sheet made of LPC 3 × 6 terrain blocks: every block is one terrain
 * with its fill tiles and its edge and corner tiles. Tile ids count from 1, left to right,
 * top to bottom, as KichiCreator numbers them.
 */
export function lpcTerrains(columns, rows, { name = 'Terrain', image = null, cell = 32 } = {}) {
  if (columns % 3 || rows % 6) return [];
  const out = [];
  const id = (c, r) => r * columns + c + 1;
  for (let by = 0; by < rows / 6; by++) for (let bx = 0; bx < columns / 3; bx++) {
    // Skip an empty block (a sheet with spare room).
    if (image && blockEmpty(image, bx * 3 * cell, by * 6 * cell, 3 * cell, 6 * cell)) continue;
    const c0 = bx * 3, r0 = by * 6;
    const tiles = [];
    for (const [bits, cells] of Object.entries(LPC_CORNERS)) {
      if (cells.length !== 1) continue; // the two diagonals: the brush draws one corner (KichiCreator README)
      const [c, r] = cells[0];
      tiles.push({ id: id(c0 + c, r0 + r), corners: toKichiCorners(Number(bits)) });
    }
    tiles.sort((a, b) => a.id - b.id);
    out.push({ name: out.length || rows / 6 > 1 || columns / 3 > 1 ? `${name} ${out.length + 1}` : name, fill: LPC_FILLS.map(([c, r]) => id(c0 + c, r0 + r)), tiles });
  }
  if (out.length === 1) out[0].name = name;
  return out;
}

function blockEmpty(img, x0, y0, w, h) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (img.get(x, y) >>> 24) return false;
  return true;
}

// The settings a tile can have in KichiCreator, with their defaults.
export const TILE_FLAGS = { name: '', solid: false, height: null, ramp: false, wall: null, above: null, emissive: 0, autotile_border: null, autotile_over: [] };

/**
 * Lay animation frames side by side: tile (c, r) of frame f goes to column c × frames + f,
 * so KichiCreator plays each tile and its next frames − 1 cells in turn.
 * Returns { image, mapId } where mapId turns a one-frame tile id into its id on the sheet.
 */
export function animatedSheet(frameImages, cell) {
  const F = frameImages.length;
  const { width, height } = frameImages[0];
  const cols = width / cell, rows = height / cell;
  const image = new PixelImage(width * F, height);
  frameImages.forEach((img, f) => {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) image.paste(img.crop(c * cell, r * cell, cell, cell), (c * F + f) * cell, r * cell);
  });
  return { image, mapId: (id) => { const c = (id - 1) % cols, r = Math.floor((id - 1) / cols); return r * cols * F + c * F + 1; } };
}

/**
 * A tileset row for `image` cut into `cell`-pixel tiles.
 * - `flags`: tile settings made in Painter ({ [id]: { solid, height, … } }, ids of one frame);
 *   when there are none, settings made in KichiCreator are kept from `previous` (same grid).
 * - `frames` > 1: `image` is an animatedSheet of that many frames, every tile animated.
 * - `terrain`: LPC 3 × 6 blocks become Terrain-brush terrains.
 */
export function tilesetRow({ key, name, hash, image, cell, terrain = true, previous = null, flags = null, frames = 1, frameMs = 250, terrainImage = null }) {
  if (cell < 8 || cell > 256) throw new Error('Tiles must be 8 to 256 pixels for KichiCreator.');
  if (image.width % cell || image.height % cell) throw new Error(`The picture (${image.width} × ${image.height}) is not a whole number of ${cell}-pixel tiles.`);
  const F = Math.max(1, Math.min(16, frames | 0));
  const columns = image.width / cell, rows = image.height / cell;
  if (columns > 256 || rows > 256) throw new Error(F > 1 ? `Animated, it would be ${columns} tiles across: KichiCreator takes 256. Use fewer frames or a narrower sheet.` : 'KichiCreator tilesets have at most 256 tiles across and down.');
  const cols1 = columns / F;
  const mapId = (id) => (F > 1 ? (((id - 1) / cols1 | 0) * columns + ((id - 1) % cols1) * F + 1) : id);
  const count = columns * rows, count1 = cols1 * rows;
  const same = previous && previous.columns === columns && previous.rows === rows && previous.cell_px === cell;
  const mine = flags && Object.keys(flags).length ? flags : null;
  let tiles;
  if (mine) {
    const ref = (v) => (v == null || v === '' ? null : mapId(Number(v)));
    tiles = Object.entries(mine).map(([id, f]) => Number(id)).filter((id) => id >= 1 && id <= count1).sort((a, b) => a - b).map((id) => {
      const f = { ...TILE_FLAGS, ...mine[id] };
      return {
        id: mapId(id), name: String(f.name || ''), solid: !!f.solid,
        height: f.height == null || f.height === '' ? null : Math.max(0, Math.min(255, Number(f.height) | 0)),
        ramp: !!f.ramp, wall: ref(f.wall), above: ref(f.above), emissive: Math.max(0, Math.min(4, Number(f.emissive) || 0)),
        autotile_border: ref(f.autotile_border), autotile_over: (f.autotile_over || []).map(Number).filter((x) => x >= 1 && x <= count1).map(mapId),
        frames: F, frame_ms: frameMs,
      };
    });
  } else {
    tiles = same ? (previous.tiles || []).filter((t) => t.id >= 1 && t.id + (t.frames || 1) - 1 <= count) : [];
  }
  if (F > 1) {
    // Every tile plays its frames: list the ones without settings too.
    const have = new Set(tiles.map((t) => t.id));
    for (let id = 1; id <= count1; id++) if (!have.has(mapId(id))) tiles.push({ id: mapId(id), frames: F, frame_ms: frameMs });
    tiles = tiles.map((t) => ({ ...t, frames: F, frame_ms: frameMs })).sort((a, b) => a.id - b.id);
  }
  const blocks = terrain ? lpcTerrains(cols1, rows, { name: name || 'Terrain', image: terrainImage || (F > 1 ? null : image), cell }) : [];
  const terrains = blocks.map((t) => ({ ...t, fill: t.fill.map(mapId), tiles: t.tiles.map((x) => ({ ...x, id: mapId(x.id) })) }));
  return {
    ...(same ? previous : {}),
    key,
    name: name || previous?.name || key,
    image: hash,
    image_mime: 'image/png',
    columns,
    rows,
    cell_px: cell,
    wall_tile: mine?.wall_tile != null ? mapId(mine.wall_tile) : same ? previous.wall_tile ?? 0 : 0,
    tiles,
    terrains: terrains.length ? terrains : same ? previous.terrains || [] : [],
  };
}

// How many frames a row's tiles play (1 for a still tileset).
export const rowFrames = (row) => Math.max(1, ...(row.tiles || []).map((t) => t.frames || 1));

/** A tile id on an (animated) row's sheet, as the id of the same tile with one frame. */
export function oneFrameId(row, id) {
  const F = rowFrames(row);
  if (F === 1) return id;
  const cols1 = row.columns / F;
  return Math.floor((id - 1) / row.columns) * cols1 + Math.floor(((id - 1) % row.columns) / F) + 1;
}

/** Tile settings from a KichiCreator row, as Painter keeps them (ids of one frame). */
export function flagsFromRow(row) {
  const out = {};
  const F = rowFrames(row);
  const back = (id) => oneFrameId(row, id);
  for (const t of row.tiles || []) {
    const f = {};
    for (const k of Object.keys(TILE_FLAGS)) {
      const v = t[k];
      if (v === undefined || JSON.stringify(v) === JSON.stringify(TILE_FLAGS[k])) continue;
      f[k] = ['wall', 'above', 'autotile_border'].includes(k) && v != null ? back(v) : k === 'autotile_over' ? v.map(back) : v;
    }
    if (Object.keys(f).length) out[back(t.id)] = f;
  }
  if (row.wall_tile) out.wall_tile = back(row.wall_tile);
  return { flags: out, frames: F, frameMs: (row.tiles || []).find((t) => t.frames > 1)?.frame_ms || 250 };
}

// ---- Objects ---------------------------------------------------------------------------

/** Separate shapes in a picture: groups of touching pixels, near neighbours (gap px) joined. */
export function findShapes(img, { gap = 2, minPixels = 4 } = {}) {
  const { width: w, height: h } = img;
  const seen = new Uint8Array(w * h);
  let boxes = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || !(img.data[i] >>> 24)) continue;
    let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
    const st = [i];
    seen[i] = 1;
    while (st.length) {
      const k = st.pop();
      const x = k % w, y = (k - x) / w;
      n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!seen[j] && img.data[j] >>> 24) { seen[j] = 1; st.push(j); }
      }
    }
    boxes.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n });
  }
  // Join boxes that touch or nearly touch (a leaf next to its tree).
  let merged = true;
  while (merged) {
    merged = false;
    for (let a = 0; a < boxes.length && !merged; a++) for (let b = a + 1; b < boxes.length && !merged; b++) {
      const A = boxes[a], B = boxes[b];
      if (A.x - gap <= B.x + B.w && B.x - gap <= A.x + A.w && A.y - gap <= B.y + B.h && B.y - gap <= A.y + A.h) {
        const x = Math.min(A.x, B.x), y = Math.min(A.y, B.y);
        boxes[a] = { x, y, w: Math.max(A.x + A.w, B.x + B.w) - x, h: Math.max(A.y + A.h, B.y + B.h) - y, n: A.n + B.n };
        boxes.splice(b, 1);
        merged = true;
      }
    }
  }
  boxes = boxes.filter((b) => b.n >= minPixels);
  // Reading order: rows of shapes top to bottom, each left to right.
  return boxes.sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.h, b.h) / 2 ? a.x - b.x : a.y - b.y)).map(({ n, ...r }) => r);
}

/**
 * Pack pictures into one atlas, side by side in shelves (2 px apart so edges never bleed),
 * at most `maxWidth` wide. Returns { image, rects: [{ x, y, w, h }] } in the order given.
 */
export function packAtlas(pictures, { gap = 2, maxWidth = 2048 } = {}) {
  const rects = [];
  let x = 0, y = 0, shelf = 0, width = 0;
  for (const p of pictures) {
    if (x > 0 && x + p.width > maxWidth) { x = 0; y += shelf + gap; shelf = 0; }
    rects.push({ x, y, w: p.width, h: p.height });
    x += p.width + gap;
    shelf = Math.max(shelf, p.height);
    width = Math.max(width, x - gap);
  }
  const image = new PixelImage(Math.max(1, width), Math.max(1, y + shelf));
  pictures.forEach((p, i) => image.paste(p, rects[i].x, rects[i].y));
  return { image, rects };
}

/**
 * An object set row. objects: [{ picture (PixelImage), id, label, kind, solid, flat, foot }]
 * where `foot` is where it stands inside its picture (default: bottom centre). Settings made
 * in KichiCreator (glow, light, shadow…) are kept from `previous` for objects with the same id.
 */
export function objectSetRow({ key, name, hash, atlas, rects, objects, credits = '', previous = null }) {
  const old = new Map((previous?.objects || []).map((o) => [o.id, o]));
  return {
    ...(previous || {}),
    key,
    name: name || previous?.name || key,
    image: hash,
    image_mime: 'image/png',
    width: atlas.width,
    height: atlas.height,
    credits: credits || previous?.credits || '',
    composition: null,
    objects: objects.map((o, i) => {
      const r = rects[i];
      const was = old.get(o.id) || {};
      const foot = o.foot || { x: r.w / 2, y: r.h };
      const sprite = { x: r.x, y: r.y, w: r.w, h: r.h };
      // Glow: set in Painter (a strength: the whole sprite's bright pixels glow), or kept from
      // KichiCreator, moved with the sprite and still inside it.
      let glow;
      if (o.glow !== undefined) glow = o.glow ? { ...sprite, strength: Math.max(0.1, Math.min(4, Number(o.glow))) } : null;
      else glow = was.glow && was.glow.w <= r.w && was.glow.h <= r.h ? { ...was.glow, x: r.x + Math.min(was.glow.x - (was.sprite?.x ?? 0), r.w - was.glow.w), y: r.y + Math.min(was.glow.y - (was.sprite?.y ?? 0), r.h - was.glow.h) } : null;
      const light = o.light !== undefined ? (o.light ? { radius: Math.max(8, Math.min(512, o.light.radius || 96)), color: o.light.color || '#ffd8b0', intensity: o.light.intensity ?? 1 } : null) : was.light ?? null;
      return {
        shadow: null, light: null, shaft: null,
        ...was,
        id: o.id,
        label: o.label ?? was.label ?? '',
        kind: o.kind || was.kind || 'prop',
        sprite,
        foot: { x: r.x + foot.x, y: r.y + foot.y },
        flat: o.flat ?? was.flat ?? false,
        solid: o.solid ?? was.solid ?? false,
        glow,
        light,
        shaft: glow ? was.shaft ?? null : null,
      };
    }),
  };
}

/** Object ids from a name: tree, tree-2, tree-3… (unique, server-safe). */
export function objectIds(name, n) {
  const base = toKey(name, 'object');
  return Array.from({ length: n }, (_, i) => (i === 0 ? base : `${base}-${i + 1}`));
}

// The LPC character sheet KichiCreator draws parts from: 13 × 21 frames of 64 px.
export const LPC_SHEET = { width: 832, height: 1344, frame: 64 };
export const isLpcSheet = (img) => img.width === LPC_SHEET.width && img.height === LPC_SHEET.height;
