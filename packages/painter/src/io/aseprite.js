// Reading and writing Aseprite files (.aseprite / .ase), following
// https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
import { ByteReader, ByteWriter, deflate, inflate } from './bytes.js';
import { Sprite, makeLayer } from '../core/sprite.js';
import { PixelImage } from '../core/image.js';
import { rgba } from '../core/color.js';
import { ASE_BLEND_INDEX } from '../core/blend.js';
import { makeSlice } from '../core/slices.js';
import { indexLookup } from '../core/indexed.js';
import { makeTileset, makeTilemap, refitTilemap, renderTilemap, TILE_ID, FLIP_X, FLIP_Y, FLIP_D } from '../core/tilemap.js';

const MAGIC = 0xa5e0;
const FRAME_MAGIC = 0xf1fa;
const DIRECTIONS = ['forward', 'reverse', 'pingpong', 'pingpong-reverse'];
// Painter's own settings travel as the sprite's user data text, after this prefix.
const META_PREFIX = 'KCP-meta:';

const CHUNK = {
  OLD_PALETTE: 0x0004, OLD_PALETTE_64: 0x0011, LAYER: 0x2004, CEL: 0x2005, CEL_EXTRA: 0x2006,
  COLOR_PROFILE: 0x2007, TAGS: 0x2018, PALETTE: 0x2019, USER_DATA: 0x2020, SLICE: 0x2022, TILESET: 0x2023,
};

export async function readAseprite(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const r = new ByteReader(bytes);
  r.u32(); // file size
  if (r.u16() !== MAGIC) throw new Error('Not an Aseprite file');
  const frameCount = r.u16();
  const width = r.u16(), height = r.u16();
  const depth = r.u16();
  const flags = r.u32();
  r.u16(); r.u32(); r.u32();
  const transparentIndex = r.u8();
  r.skip(3);
  r.u16(); // number of colours
  r.u8(); r.u8(); // pixel ratio
  r.i16(); r.i16();
  const gridW = r.u16(), gridH = r.u16();
  r.skip(84);
  if (![8, 16, 32].includes(depth)) throw new Error(`Unsupported colour depth ${depth}`);

  const sprite = new Sprite(width, height, { empty: true });
  sprite.transparentIndex = transparentIndex;
  // An indexed file stays indexed (grayscale files open as RGB).
  sprite.colorMode = depth === 8 ? 'indexed' : 'rgb';
  if (gridW && gridH) sprite.gridSize = { w: gridW, h: gridH };
  let palette = [];
  const pendingCels = []; // read after palette is known
  const pendingTilesets = [];
  let lastTagsChunk = null;
  let lastSlice = null; // the user data after a slice chunk is that slice's
  let afterPalette = false, spriteDataSeen = false;

  for (let f = 0; f < frameCount; f++) {
    const start = r.pos;
    const frameBytes = r.u32();
    if (r.u16() !== FRAME_MAGIC) throw new Error(`Bad frame header in frame ${f}`);
    const oldChunks = r.u16();
    const duration = r.u16();
    r.skip(2);
    const newChunks = r.u32();
    const chunks = newChunks || oldChunks;
    sprite.frames.push({ duration: duration || 100 });

    for (let c = 0; c < chunks; c++) {
      const cstart = r.pos;
      const size = r.u32();
      const type = r.u16();
      const d = new ByteReader(bytes.subarray(r.pos, cstart + size));
      if (type === CHUNK.LAYER) {
        const lflags = d.u16(), ltype = d.u16(), level = d.u16();
        d.u16(); d.u16();
        const blend = d.u16();
        const opacity = d.u8();
        d.skip(3);
        const name = d.string();
        const isGroup = ltype === 1;
        const tilesetId = ltype === 2 ? d.u32() : null;
        sprite.layers.push(makeLayer(name, {
          type: isGroup ? 'group' : ltype === 2 ? 'tilemap' : 'image',
          ...(ltype === 2 ? { tilesetId } : {}),
          childLevel: level,
          visible: !!(lflags & 1),
          locked: !(lflags & 2),
          background: !!(lflags & 8),
          collapsed: !!(lflags & 32),
          reference: !!(lflags & 64),
          // Header flag 1: layer opacity is valid; flag 2: also for groups.
          opacity: (isGroup ? flags & 2 : flags & 1) ? opacity : 255,
          blendMode: (isGroup && !(flags & 2) ? 'normal' : ASE_BLEND_INDEX[blend]) || 'normal',
        }));
      } else if (type === CHUNK.CEL) {
        const layer = d.u16(), x = d.i16(), y = d.i16(), opacity = d.u8(), ctype = d.u16();
        d.i16(); d.skip(5);
        const cel = { frame: f, layer, x, y, opacity, ctype };
        if (ctype === 0 || ctype === 2) {
          cel.w = d.u16(); cel.h = d.u16();
          cel.data = d.take(d.remaining).slice();
        } else if (ctype === 1) {
          cel.link = d.u16();
        } else if (ctype === 3) {
          // A compressed tilemap: tiles across and down, bits per tile, the masks, the tiles.
          cel.w = d.u16(); cel.h = d.u16();
          cel.bits = d.u16();
          cel.masks = [d.u32(), d.u32(), d.u32(), d.u32()];
          d.skip(10);
          cel.data = d.take(d.remaining).slice();
        }
        pendingCels.push(cel);
      } else if (type === CHUNK.PALETTE) {
        const size2 = d.u32(), first = d.u32(), last = d.u32();
        d.skip(8);
        if (palette.length < size2) palette.length = size2;
        for (let i = first; i <= last; i++) {
          const pf = d.u16();
          palette[i] = rgba(d.u8(), d.u8(), d.u8(), d.u8());
          if (pf & 1) d.string();
        }
      } else if (type === CHUNK.OLD_PALETTE || type === CHUNK.OLD_PALETTE_64) {
        if (!palette.length) {
          const packets = d.u16();
          let idx = 0;
          for (let p = 0; p < packets; p++) {
            idx += d.u8();
            let n = d.u8() || 256;
            for (; n > 0; n--) {
              let R = d.u8(), G = d.u8(), B = d.u8();
              if (type === CHUNK.OLD_PALETTE_64) { R = (R << 2) | (R >> 4); G = (G << 2) | (G >> 4); B = (B << 2) | (B >> 4); }
              palette[idx++] = rgba(R, G, B, 255);
            }
          }
        }
      } else if (type === CHUNK.TAGS) {
        const n = d.u16();
        d.skip(8);
        const tags = [];
        for (let i = 0; i < n; i++) {
          const from = d.u16(), to = d.u16(), dir = d.u8(), repeat = d.u16();
          d.skip(6);
          const R = d.u8(), G = d.u8(), B = d.u8();
          d.u8();
          const name = d.string();
          tags.push({ name, from, to, direction: DIRECTIONS[dir] || 'forward', repeat, color: rgba(R, G, B) });
        }
        sprite.tags = tags;
        lastTagsChunk = tags.slice();
      } else if (type === CHUNK.TILESET) {
        const id = d.u32(), tflags = d.u32(), ntiles = d.u32(), tw = d.u16(), th = d.u16();
        d.i16(); d.skip(14);
        const name = d.string();
        if (tflags & 1) { d.u32(); d.u32(); } // a link to an external file: its tiles are not here
        const ts = { id, name, tw, th, ntiles, data: null };
        if (tflags & 2) { const len = d.u32(); ts.data = d.take(len).slice(); }
        pendingTilesets.push(ts);
      } else if (type === CHUNK.SLICE) {
        const nkeys = d.u32(), sflags = d.u32();
        d.u32();
        const name = d.string();
        const slice = makeSlice(name, { x: 0, y: 0, w: 1, h: 1 });
        slice.keys = [];
        for (let i = 0; i < nkeys; i++) {
          const key = { frame: d.u32(), x: d.i32(), y: d.i32(), w: d.u32(), h: d.u32(), center: null, pivot: null };
          if (sflags & 1) key.center = { x: d.i32(), y: d.i32(), w: d.u32(), h: d.u32() };
          if (sflags & 2) key.pivot = { x: d.i32(), y: d.i32() };
          slice.keys.push(key);
        }
        if (slice.keys.length) { sprite.slices.push(slice); lastSlice = slice; }
      } else if (type === CHUNK.USER_DATA && lastSlice) {
        const uflags = d.u32();
        if (uflags & 1) lastSlice.userText = d.string();
        if (uflags & 2) lastSlice.color = rgba(d.u8(), d.u8(), d.u8(), d.u8());
      } else if (type === CHUNK.USER_DATA && afterPalette) {
        // The user data right after the first palette is the sprite's (Aseprite 1.3).
        const uflags = d.u32();
        if (uflags & 1) {
          const text = d.string();
          if (text.startsWith(META_PREFIX)) { try { sprite.meta = JSON.parse(text.slice(META_PREFIX.length)); } catch { /* not ours */ } }
          else sprite.userText = text;
        }
      } else if (type === CHUNK.USER_DATA && lastTagsChunk) {
        // Tag colours in newer files come as user data after the tags chunk.
        const tag = lastTagsChunk.shift();
        const uflags = d.u32();
        if (uflags & 1) d.string();
        if (uflags & 2 && tag) tag.color = rgba(d.u8(), d.u8(), d.u8(), d.u8());
        if (!lastTagsChunk.length) lastTagsChunk = null;
      } else if (type !== CHUNK.USER_DATA) {
        lastTagsChunk = null;
      }
      if (type !== CHUNK.SLICE) lastSlice = null;
      afterPalette = f === 0 && (type === CHUNK.PALETTE || type === CHUNK.OLD_PALETTE || type === CHUNK.OLD_PALETTE_64) && !spriteDataSeen;
      if (type === CHUNK.USER_DATA) spriteDataSeen = true;
      r.pos = cstart + size;
    }
    r.pos = start + frameBytes;
  }

  for (let i = 0; i < palette.length; i++) if (palette[i] === undefined) palette[i] = rgba(0, 0, 0, 255);
  sprite.palette = palette;

  // Tilesets (by their id, which tilemap layers name).
  const tilesetIndex = new Map();
  for (const t of pendingTilesets) {
    const ts = makeTileset(t.name || `Tileset ${sprite.tilesets.length + 1}`, t.tw, t.th);
    ts.tiles = [];
    const pix = t.data ? decodePixels(await inflate(t.data), t.tw, t.th * t.ntiles, depth, palette, transparentIndex, false) : null;
    for (let i = 0; i < t.ntiles; i++) ts.tiles.push(pix ? pix.crop(0, i * t.th, t.tw, t.th) : new PixelImage(t.tw, t.th));
    if (!ts.tiles.length) ts.tiles.push(new PixelImage(t.tw, t.th));
    tilesetIndex.set(t.id, sprite.tilesets.length);
    sprite.tilesets.push(ts);
  }
  for (const l of sprite.layers) {
    if (l.type !== 'tilemap') continue;
    l.tileset = tilesetIndex.get(l.tilesetId);
    delete l.tilesetId;
    if (l.tileset === undefined) { l.type = 'image'; delete l.tileset; } // its tileset is not in the file
  }

  // Decode cels (in file order, so a linked cel comes after the frame it names).
  for (const cel of pendingCels) {
    const layer = sprite.layers[cel.layer];
    if (!layer || layer.type === 'group') continue;
    if (cel.ctype === 3) {
      const ts = sprite.tilesets[layer.tileset];
      if (!ts || layer.type !== 'tilemap' || cel.bits !== 32) continue;
      const raw = await inflate(cel.data);
      const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const [idMask, xm, ym, dm] = cel.masks;
      const tm = makeTilemap(0, 0, ts.tileW, ts.tileH, cel.x, cel.y);
      tm.cols = cel.w; tm.rows = cel.h;
      tm.data = new Uint32Array(cel.w * cel.h);
      for (let i = 0; i < tm.data.length && i * 4 + 3 < raw.length; i++) {
        const v = dv.getUint32(i * 4, true);
        tm.data[i] = ((v & idMask & TILE_ID) | (v & xm ? FLIP_X : 0) | (v & ym ? FLIP_Y : 0) | (v & dm ? FLIP_D : 0)) >>> 0;
      }
      const fitted = refitTilemap(tm, ts, width, height);
      sprite.cels.set(sprite.key(layer.id, cel.frame), { image: renderTilemap(width, height, ts, fitted), opacity: cel.opacity, tilemap: fitted });
      continue;
    }
    let image;
    if (cel.ctype === 1) {
      // A linked cel: the same cel as the frame it names.
      const src = sprite.getCel(layer.id, cel.link);
      if (!src) continue;
      sprite.cels.set(sprite.key(layer.id, cel.frame), src);
      continue;
    } else if (cel.ctype === 0 || cel.ctype === 2) {
      const raw = cel.ctype === 2 ? await inflate(cel.data) : cel.data;
      const part = decodePixels(raw, cel.w, cel.h, depth, palette, transparentIndex, layer.background);
      image = new PixelImage(width, height);
      image.paste(part, cel.x, cel.y);
    } else continue;
    sprite.setCel(layer.id, cel.frame, image, cel.opacity);
  }
  if (!sprite.layers.length) sprite.layers.push(makeLayer('Layer 1'));
  if (!sprite.frames.length) sprite.frames.push({ duration: 100 });
  return sprite;
}

function decodePixels(raw, w, h, depth, palette, transparentIndex, opaqueIndex) {
  const img = new PixelImage(w, h);
  for (let i = 0; i < w * h; i++) {
    if (depth === 32) img.data[i] = rgba(raw[i * 4], raw[i * 4 + 1], raw[i * 4 + 2], raw[i * 4 + 3]);
    else if (depth === 16) { const v = raw[i * 2]; img.data[i] = rgba(v, v, v, raw[i * 2 + 1]); }
    else {
      const k = raw[i];
      img.data[i] = k === transparentIndex && !opaqueIndex ? 0 : (palette[k] ?? 0);
    }
  }
  return img;
}

// Writes an Aseprite file: RGBA (32-bit), or indexed (8-bit) for an indexed sprite.
// Returns a Uint8Array.
export async function writeAseprite(sprite) {
  const indexed = sprite.colorMode === 'indexed' && sprite.palette.length > 0 && sprite.palette.length <= 256;
  const toIndex = indexed ? indexLookup(sprite) : null;
  const w = new ByteWriter(4096);
  // Header
  w.u32(0); // file size, patched later
  w.u16(MAGIC);
  w.u16(sprite.frames.length);
  w.u16(sprite.width);
  w.u16(sprite.height);
  w.u16(indexed ? 8 : 32);
  w.u32(1 | 2); // layer opacity is valid, for groups too
  w.u16(sprite.frames[0]?.duration || 100);
  w.u32(0); w.u32(0);
  w.u8(indexed ? sprite.transparentIndex || 0 : 0);
  w.zeros(3);
  const ncolors = Math.min(sprite.palette.length, 256);
  w.u16(ncolors === 256 ? 0 : ncolors);
  w.u8(1); w.u8(1);
  w.i16(0); w.i16(0);
  w.u16(sprite.gridSize?.w || 16); w.u16(sprite.gridSize?.h || 16);
  w.zeros(84);

  const layerIndex = new Map(sprite.layers.map((l, i) => [l.id, i]));
  const firstWritten = new Map(); // cel -> the first frame it was written in

  for (let f = 0; f < sprite.frames.length; f++) {
    const chunks = [];
    if (f === 0) {
      // Colour profile: sRGB
      chunks.push([CHUNK.COLOR_PROFILE, new ByteWriter(16).u16(1).u16(0).u32(0).zeros(8).result()]);
      // Palette
      const pal = sprite.palette.length ? sprite.palette : [rgba(0, 0, 0, 255)];
      const pw = new ByteWriter(pal.length * 6 + 20);
      pw.u32(pal.length).u32(0).u32(pal.length - 1).zeros(8);
      for (const c of pal) pw.u16(0).u8(c & 255).u8((c >>> 8) & 255).u8((c >>> 16) & 255).u8(c >>> 24);
      chunks.push([CHUNK.PALETTE, pw.result()]);
      // The sprite's user data: Painter's export settings (Aseprite keeps it as the sprite's text).
      const meta = sprite.meta && Object.keys(sprite.meta).length ? META_PREFIX + JSON.stringify(sprite.meta) : sprite.userText;
      if (meta) chunks.push([CHUNK.USER_DATA, new ByteWriter(meta.length + 16).u32(1).string(meta).result()]);
      // Tilesets (before the layers that name them), tiles stacked top to bottom
      for (const [i, ts] of (sprite.tilesets || []).entries()) {
        const sheet = new PixelImage(ts.tileW, ts.tileH * ts.tiles.length);
        ts.tiles.forEach((t, k) => sheet.paste(t, 0, k * ts.tileH));
        const raw = indexed ? Uint8Array.from(sheet.data, toIndex) : new Uint8Array(sheet.data.buffer, sheet.data.byteOffset, sheet.data.length * 4);
        const comp = await deflate(raw);
        const tw = new ByteWriter(comp.length + 64 + ts.name.length * 3);
        tw.u32(i).u32(2 | 4).u32(ts.tiles.length).u16(ts.tileW).u16(ts.tileH).i16(1).zeros(14).string(ts.name);
        tw.u32(comp.length).bytes(comp);
        chunks.push([CHUNK.TILESET, tw.result()]);
      }
      // Layers
      for (const l of sprite.layers) {
        const lw = new ByteWriter(64);
        let lf = 0;
        if (l.visible) lf |= 1;
        if (!l.locked) lf |= 2;
        if (l.background) lf |= 8;
        if (l.collapsed) lf |= 32;
        if (l.reference) lf |= 64;
        lw.u16(lf).u16(l.type === 'group' ? 1 : l.type === 'tilemap' ? 2 : 0).u16(l.childLevel || 0).u16(0).u16(0);
        lw.u16(Math.max(0, ASE_BLEND_INDEX.indexOf(l.blendMode)));
        lw.u8(l.opacity).zeros(3).string(l.name);
        if (l.type === 'tilemap') lw.u32(l.tileset);
        chunks.push([CHUNK.LAYER, lw.result()]);
      }
      // Tags (and their colours as user data, as Aseprite 1.3 writes them)
      if (sprite.tags.length) {
        const tw = new ByteWriter(64);
        tw.u16(sprite.tags.length).zeros(8);
        for (const t of sprite.tags) {
          const c = t.color ?? rgba(0, 0, 0);
          tw.u16(t.from).u16(t.to).u8(Math.max(0, DIRECTIONS.indexOf(t.direction))).u16(t.repeat || 0).zeros(6);
          tw.u8(c & 255).u8((c >>> 8) & 255).u8((c >>> 16) & 255).u8(0).string(t.name);
        }
        chunks.push([CHUNK.TAGS, tw.result()]);
        for (const t of sprite.tags) {
          const c = t.color ?? rgba(0, 0, 0);
          chunks.push([CHUNK.USER_DATA, new ByteWriter(8).u32(2).u8(c & 255).u8((c >>> 8) & 255).u8((c >>> 16) & 255).u8(255).result()]);
        }
      }
      // Slices, each followed by its user data (colour, and text if it has any)
      for (const sl of sprite.slices || []) {
        const nine = sl.keys.some((k) => k.center), piv = sl.keys.some((k) => k.pivot);
        const sw = new ByteWriter(64 + sl.keys.length * 40);
        sw.u32(sl.keys.length).u32((nine ? 1 : 0) | (piv ? 2 : 0)).u32(0).string(sl.name);
        for (const k of sl.keys) {
          sw.u32(k.frame).i32(k.x).i32(k.y).u32(k.w).u32(k.h);
          if (nine) { const c = k.center || { x: 0, y: 0, w: k.w, h: k.h }; sw.i32(c.x).i32(c.y).u32(c.w).u32(c.h); }
          if (piv) { const p = k.pivot || { x: 0, y: 0 }; sw.i32(p.x).i32(p.y); }
        }
        chunks.push([CHUNK.SLICE, sw.result()]);
        const c = sl.color ?? rgba(0, 0, 255);
        const uw = new ByteWriter(16 + (sl.userText?.length || 0) * 3).u32(2 | (sl.userText ? 1 : 0));
        if (sl.userText) uw.string(sl.userText);
        uw.u8(c & 255).u8((c >>> 8) & 255).u8((c >>> 16) & 255).u8(c >>> 24);
        chunks.push([CHUNK.USER_DATA, uw.result()]);
      }
    }
    // Cels
    for (const l of sprite.layers) {
      if (l.type === 'group') continue;
      const cel = sprite.getCel(l.id, f);
      if (!cel) continue;
      // A cel shared with an earlier frame is written as a link to that frame.
      const first = firstWritten.get(cel);
      if (first != null && first.layer === l.id) {
        chunks.push([CHUNK.CEL, new ByteWriter(24).u16(layerIndex.get(l.id)).i16(0).i16(0).u8(cel.opacity).u16(1).i16(0).zeros(5).u16(first.frame).result()]);
        continue;
      }
      if (l.type === 'tilemap' && cel.tilemap) {
        const tm = cel.tilemap;
        const data = new Uint8Array(tm.data.buffer.slice(tm.data.byteOffset, tm.data.byteOffset + tm.data.byteLength));
        const comp = await deflate(data);
        const cw = new ByteWriter(comp.length + 48);
        cw.u16(layerIndex.get(l.id)).i16(tm.x).i16(tm.y).u8(cel.opacity).u16(3).i16(0).zeros(5);
        cw.u16(tm.cols).u16(tm.rows).u16(32).u32(TILE_ID).u32(FLIP_X).u32(FLIP_Y).u32(FLIP_D).zeros(10).bytes(comp);
        chunks.push([CHUNK.CEL, cw.result()]);
        firstWritten.set(cel, { layer: l.id, frame: f });
        continue;
      }
      const b = cel.image.bounds();
      if (b) firstWritten.set(cel, { layer: l.id, frame: f });
      if (!b) continue;
      const part = cel.image.crop(b.x, b.y, b.w, b.h);
      const raw = indexed ? Uint8Array.from(part.data, toIndex) : new Uint8Array(part.data.buffer, part.data.byteOffset, b.w * b.h * 4);
      const comp = await deflate(raw);
      const cw = new ByteWriter(comp.length + 32);
      cw.u16(layerIndex.get(l.id)).i16(b.x).i16(b.y).u8(cel.opacity).u16(2).i16(0).zeros(5);
      cw.u16(b.w).u16(b.h).bytes(comp);
      chunks.push([CHUNK.CEL, cw.result()]);
    }
    const frameStart = w.pos;
    w.u32(0);
    w.u16(FRAME_MAGIC);
    w.u16(Math.min(chunks.length, 0xffff));
    w.u16(sprite.frames[f].duration);
    w.zeros(2);
    w.u32(chunks.length);
    for (const [type, data] of chunks) {
      w.u32(data.length + 6);
      w.u16(type);
      w.bytes(data);
    }
    w.patchU32(frameStart, w.pos - frameStart);
  }
  w.patchU32(0, w.pos);
  return w.result();
}
