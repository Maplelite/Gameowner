// The document model: a sprite with layers, frames, cels, tags and a palette.
import { PixelImage } from './image.js';
import { blendImage } from './blend.js';
import { subtreeEnd, parentIndex, childIndices, moveLayer as moveInTree, placeOf } from './layertree.js';
import { copySlices, transformSlices, shiftRect } from './slices.js';
import { copyTilemap, copyTilesets, moveTilemaps, tilemapToLayer } from './tilemap.js';

let nextId = 1;

// A cel can carry the terrain painted on it with the Tile Brush (src/tiles/terrain.js).
// and a tilemap cel its grid of tiles (src/core/tilemap.js); copies of a cel copy both.
const copyTerrain = (cel) => ({
  ...(cel.terrain ? { terrain: { ...cel.terrain, verts: cel.terrain.verts.slice() } } : {}),
  ...(cel.tilemap ? { tilemap: copyTilemap(cel.tilemap) } : {}),
});
export const newId = () => nextId++;

export function makeLayer(name, props = {}) {
  return {
    id: newId(),
    name,
    type: 'image', // or 'group'
    childLevel: 0,
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: 'normal',
    ...props,
  };
}

export class Sprite {
  constructor(width, height, opts = {}) {
    this.width = width;
    this.height = height;
    this.layers = []; // bottom to top
    this.frames = []; // { duration } in ms
    // `${layerId}:${frame}` -> { image, opacity }. Linked cels (frames of one layer sharing a
    // picture, as Aseprite's) are the same object under several keys.
    this.cels = new Map();
    this.tags = []; // { name, from, to, direction, color, repeat }
    this.slices = []; // named rectangles (see slices.js)
    this.tilesets = []; // for tilemap layers (see tilemap.js)
    this.palette = opts.palette ? opts.palette.slice() : [];
    this.transparentIndex = 0;
    this.colorMode = 'rgb'; // or 'indexed' (see indexed.js)
    this.gridSize = { w: 16, h: 16 };
    // Settings for exporting to KichiCreator, kept with the sprite (and in the .aseprite file):
    // { tiles: { [id]: { solid, height, … } }, objects: { [id]: { kind, foot, light, … } } }
    this.meta = {};
    if (!opts.empty) {
      this.layers.push(makeLayer('Layer 1'));
      this.frames.push({ duration: opts.duration || 100 });
      if (opts.background) {
        const bg = makeLayer('Background');
        this.layers.unshift(bg);
        const img = new PixelImage(width, height);
        img.clear(opts.background);
        this.setCel(bg.id, 0, img);
      }
    }
  }

  key(layerId, frame) {
    return `${layerId}:${frame}`;
  }

  layerIndex(id) {
    return this.layers.findIndex((l) => l.id === id);
  }

  layerById(id) {
    return this.layers.find((l) => l.id === id);
  }

  getCel(layerId, frame) {
    return this.cels.get(this.key(layerId, frame)) || null;
  }

  setCel(layerId, frame, image, opacity = 255) {
    this.cels.set(this.key(layerId, frame), { image, opacity });
  }

  deleteCel(layerId, frame) {
    this.cels.delete(this.key(layerId, frame));
  }

  // The image of a cel, ready to be drawn on: created empty when missing, and copied
  // first when an undo step shares it (copy-on-write, see snapshot()).
  celImage(layerId, frame) {
    let cel = this.getCel(layerId, frame);
    if (!cel) {
      cel = { image: new PixelImage(this.width, this.height), opacity: 255 };
      this.cels.set(this.key(layerId, frame), cel);
    }
    if (cel.image.frozen) cel.image = cel.image.clone();
    return cel.image;
  }

  // ---- Linked cels -------------------------------------------------------------------

  // The frames of this layer that share the cel at `frame` (just [frame] when not linked).
  linkedFrames(layerId, frame) {
    const cel = this.getCel(layerId, frame);
    if (!cel) return [];
    const out = [];
    for (let f = 0; f < this.frames.length; f++) if (this.getCel(layerId, f) === cel) out.push(f);
    return out;
  }

  isLinked(layerId, frame) {
    return this.linkedFrames(layerId, frame).length > 1;
  }

  // Link the cels of `frames` in a layer to the first of them that has one; frames with
  // other pictures take that one's. Returns how many frames now share it (0: no cel).
  linkCels(layerId, frames) {
    const src = frames.map((f) => this.getCel(layerId, f)).find(Boolean);
    if (!src) return 0;
    for (const f of frames) this.cels.set(this.key(layerId, f), src);
    return frames.length;
  }

  // Give a linked frame its own copy of the picture (the copy is made on its first change).
  unlinkCel(layerId, frame) {
    const cel = this.getCel(layerId, frame);
    if (!cel || !this.isLinked(layerId, frame)) return false;
    cel.image.frozen = true;
    this.cels.set(this.key(layerId, frame), { ...cel, ...copyTerrain(cel) });
    return true;
  }

  // The distinct cels of a layer in these frames: a shared cel once.
  uniqueCels(layerId, frames) {
    const seen = new Set();
    for (const f of frames) { const c = this.getCel(layerId, f); if (c) seen.add(c); }
    return [...seen];
  }

  // Copy the cels into another sprite's map, keeping linked cels linked.
  copyCelsTo(s, copy) {
    const made = new Map();
    for (const [k, cel] of this.cels) {
      if (!made.has(cel)) made.set(cel, copy(cel));
      s.cels.set(k, made.get(cel));
    }
  }

  // A copy for undo that shares the cel images instead of copying them. Shared images
  // are marked frozen, so the next write to one (through celImage) copies it first:
  // an undo step costs only the cels that change after it.
  snapshot() {
    const s = new Sprite(this.width, this.height, { empty: true });
    s.layers = this.layers.map((l) => ({ ...l }));
    s.frames = this.frames.map((f) => ({ ...f }));
    s.tags = this.tags.map((t) => ({ ...t }));
    s.palette = this.palette.slice();
    s.transparentIndex = this.transparentIndex;
    s.colorMode = this.colorMode;
    s.gridSize = { ...this.gridSize };
    s.meta = JSON.parse(JSON.stringify(this.meta || {}));
    s.slices = copySlices(this.slices);
    s.tilesets = copyTilesets(this.tilesets); // tiles are replaced, never changed in place
    this.copyCelsTo(s, (cel) => {
      cel.image.frozen = true;
      return { image: cel.image, opacity: cel.opacity, ...copyTerrain(cel) };
    });
    return s;
  }

  addLayer(name, index = this.layers.length, props = {}) {
    const layer = makeLayer(name || `Layer ${this.layers.length + 1}`, props);
    this.layers.splice(index, 0, layer);
    return layer;
  }

  // Remove a layer; a group goes with everything in it. A sprite keeps one image layer.
  removeLayer(id) {
    const i = this.layerIndex(id);
    if (i < 0) return false;
    const end = subtreeEnd(this.layers, i);
    const gone = this.layers.slice(i, end);
    if (!this.layers.some((l, k) => (k < i || k >= end) && l.type !== 'group')) return false;
    this.layers.splice(i, end - i);
    for (const l of gone) for (let f = 0; f < this.frames.length; f++) this.deleteCel(l.id, f);
    return true;
  }

  // Move a layer (a group with its children) to a new place in the tree.
  moveLayerTo(id, parentId, pos) {
    const next = moveInTree(this.layers, id, parentId, pos);
    if (!next) return false;
    this.layers = next;
    return true;
  }

  // Up (+1) or down (-1) among the layers of the same group.
  stepLayer(id, dir) {
    const i = this.layerIndex(id);
    if (i < 0) return false;
    const { parentId, pos } = placeOf(this.layers, i);
    const n = childIndices(this.layers, parentIndex(this.layers, i)).length;
    const to = pos + dir;
    if (to < 0 || to >= n) return false;
    return this.moveLayerTo(id, parentId, dir > 0 ? to + 1 : to);
  }

  // Kept for older callers: move to a flat index among the top-level layers.
  moveLayer(id, toIndex) {
    const i = this.layerIndex(id);
    if (i < 0) return;
    const { parentId } = placeOf(this.layers, i);
    const siblings = childIndices(this.layers, parentIndex(this.layers, i));
    let pos = siblings.findIndex((k) => k >= toIndex);
    if (pos < 0) pos = siblings.length;
    this.moveLayerTo(id, parentId, toIndex > i ? pos + 1 : pos);
  }

  // A new group above layer `aboveId` (or at the top), in the same group as that layer.
  addGroup(name, aboveId = null) {
    const g = makeLayer(name || 'Group', { type: 'group' });
    if (aboveId == null) { this.layers.push(g); return g; }
    const i = this.layerIndex(aboveId);
    g.childLevel = this.layers[i].childLevel || 0;
    this.layers.splice(subtreeEnd(this.layers, i), 0, g);
    return g;
  }

  duplicateLayer(id) {
    const i = this.layerIndex(id);
    const end = subtreeEnd(this.layers, i);
    const copies = this.layers.slice(i, end).map((src, k) => ({ ...src, id: newId(), name: k === 0 ? src.name + ' Copy' : src.name, _from: src.id }));
    this.layers.splice(end, 0, ...copies);
    for (const c of copies) {
      const made = new Map(); // linked cels stay linked in the copy
      for (let f = 0; f < this.frames.length; f++) {
        const cel = this.getCel(c._from, f);
        if (!cel) continue;
        if (!made.has(cel)) made.set(cel, { image: cel.image.clone(), opacity: cel.opacity, ...copyTerrain(cel) });
        this.cels.set(this.key(c.id, f), made.get(cel));
      }
      delete c._from;
    }
    return copies[0];
  }

  // The image layer just below this one in the same group, or null.
  layerBelow(id) {
    const i = this.layerIndex(id);
    const sib = childIndices(this.layers, parentIndex(this.layers, i));
    const k = sib.indexOf(i);
    return k > 0 ? this.layers[sib[k - 1]] : null;
  }

  // Merge layer with the one below it (in the same group).
  mergeDown(id) {
    const top = this.layerById(id), below = this.layerBelow(id);
    if (!top || !below || top.type === 'group' || below.type === 'group') return false;
    for (let f = 0; f < this.frames.length; f++) {
      const cel = this.getCel(top.id, f);
      if (!cel || !top.visible) continue;
      this.unlinkCel(below.id, f); // each frame gets its own result
      if (below.type === 'tilemap') tilemapToLayer(this, below.id); // the result is pixels
      const dst = this.celImage(below.id, f);
      const opacity = Math.round((cel.opacity * top.opacity) / 255);
      blendImage(dst, cel.image, 0, 0, top.blendMode, opacity);
    }
    this.removeLayer(top.id);
    return true;
  }

  flatten() {
    const flat = makeLayer('Flattened');
    for (let f = 0; f < this.frames.length; f++) {
      this.setCel(flat.id, f, this.renderFrame(f));
    }
    for (const l of this.layers) for (let f = 0; f < this.frames.length; f++) this.deleteCel(l.id, f);
    this.layers = [flat];
    return flat;
  }

  // Shown only if it and every group holding it are visible.
  isLayerShown(index) {
    for (let i = index; i >= 0; i = parentIndex(this.layers, i)) if (!this.layers[i].visible) return false;
    return true;
  }

  addFrame(index = this.frames.length, copyFrom = -1) {
    const duration = this.frames[Math.max(0, Math.min(index - 1, this.frames.length - 1))]?.duration || 100;
    this.frames.splice(index, 0, { duration });
    this.shiftCels(index, 1);
    if (copyFrom >= 0) {
      const src = copyFrom >= index ? copyFrom + 1 : copyFrom;
      for (const l of this.layers) {
        const cel = this.getCel(l.id, src);
        if (cel) this.cels.set(this.key(l.id, index), { image: cel.image.clone(), opacity: cel.opacity, ...copyTerrain(cel) });
      }
    }
    for (const t of this.tags) {
      if (t.from >= index) t.from++;
      if (t.to >= index) t.to++;
    }
    return index;
  }

  removeFrame(index) {
    if (this.frames.length <= 1) return false;
    for (const l of this.layers) this.deleteCel(l.id, index);
    this.frames.splice(index, 1);
    this.shiftCels(index + 1, -1);
    this.tags = this.tags.filter((t) => {
      if (t.from > index) t.from--;
      if (t.to >= index) t.to--;
      return t.to >= t.from && t.to >= 0;
    });
    return true;
  }

  moveFrame(from, to) {
    if (from === to) return;
    const saved = this.layers.map((l) => this.getCel(l.id, from));
    const dur = this.frames[from];
    this.removeFrameRaw(from);
    this.frames.splice(to, 0, dur);
    this.shiftCels(to, 1);
    this.layers.forEach((l, i) => saved[i] && this.cels.set(this.key(l.id, to), saved[i]));
  }

  removeFrameRaw(index) {
    for (const l of this.layers) this.deleteCel(l.id, index);
    this.frames.splice(index, 1);
    this.shiftCels(index + 1, -1);
  }

  // Shift all cels at frame >= start by delta.
  shiftCels(start, delta) {
    const moved = [];
    for (const [k, cel] of this.cels) {
      const [lid, f] = k.split(':').map(Number);
      if (f >= start) moved.push([lid, f, cel]);
    }
    for (const [lid, f] of moved) this.cels.delete(this.key(lid, f));
    for (const [lid, f, cel] of moved) this.cels.set(this.key(lid, f + delta), cel);
  }

  /**
   * Composite a frame into a new image. Groups composite their layers first, then blend
   * the result with their own opacity and blend mode, as Aseprite does.
   * opts: includeHidden, onlyLayer (id), includeReference (reference layers are for the
   * editor only, so they are left out of exports by default), afterLayer + overlay.
   */
  renderFrame(frame, opts = {}) {
    const out = new PixelImage(this.width, this.height);
    if (opts.onlyLayer != null) {
      const i = this.layerIndex(opts.onlyLayer);
      if (i >= 0) this.drawLayer(out, i, frame, { ...opts, onlyLayer: null, includeHidden: true });
      return out;
    }
    for (const i of childIndices(this.layers, -1)) this.drawLayer(out, i, frame, opts);
    return out;
  }

  drawLayer(out, i, frame, opts) {
    const layer = this.layers[i];
    if (!opts.includeHidden && !layer.visible) return;
    if (layer.reference && !opts.includeReference) return;
    if (layer.type === 'group') {
      const kids = childIndices(this.layers, i);
      if (!kids.length) return;
      // A group at full opacity and normal blending draws straight in; otherwise into its own image first.
      if (layer.opacity >= 255 && layer.blendMode === 'normal') { for (const k of kids) this.drawLayer(out, k, frame, opts); return; }
      const tmp = new PixelImage(this.width, this.height);
      for (const k of kids) this.drawLayer(tmp, k, frame, opts);
      blendImage(out, tmp, 0, 0, layer.blendMode, layer.opacity);
      return;
    }
    const cel = this.getCel(layer.id, frame);
    const override = opts.override && opts.override.layerId === layer.id ? opts.override.image : null;
    const img = override || cel?.image;
    if (img) blendImage(out, img, 0, 0, layer.blendMode, Math.round(((cel ? cel.opacity : 255) * layer.opacity) / 255));
    if (opts.afterLayer === layer.id && opts.overlay) blendImage(out, opts.overlay, 0, 0, 'normal', 255);
  }

  // Frames in play order for a tag (or all frames).
  playOrder(tag) {
    const from = tag ? tag.from : 0, to = tag ? tag.to : this.frames.length - 1;
    const fwd = [];
    for (let f = from; f <= to; f++) fwd.push(f);
    const dir = tag?.direction || 'forward';
    if (dir === 'reverse') return fwd.reverse();
    if (dir === 'pingpong') return fwd.concat(fwd.slice(1, -1).reverse());
    if (dir === 'pingpong-reverse') { const r = fwd.reverse(); return r.concat(r.slice(1, -1).reverse()); }
    return fwd;
  }

  // Apply fn(cel, layer, frame) to every cel (creating none); a linked cel once.
  forEachCel(fn) {
    const seen = new Set();
    for (const l of this.layers) {
      for (let f = 0; f < this.frames.length; f++) {
        const cel = this.getCel(l.id, f);
        if (cel && !seen.has(cel)) { seen.add(cel); fn(cel, l, f); }
      }
    }
  }

  // Resize canvas, keeping content at offset (ox, oy).
  resizeCanvas(w, h, ox = 0, oy = 0) {
    this.forEachCel((cel) => {
      const img = new PixelImage(w, h);
      img.paste(cel.image, ox, oy);
      cel.image = img;
    });
    transformSlices(this, shiftRect(ox, oy));
    this.width = w;
    this.height = h;
    moveTilemaps(this, ox, oy);
  }

  clone() {
    const s = new Sprite(this.width, this.height, { empty: true });
    s.layers = this.layers.map((l) => ({ ...l }));
    s.frames = this.frames.map((f) => ({ ...f }));
    s.tags = this.tags.map((t) => ({ ...t }));
    s.palette = this.palette.slice();
    s.transparentIndex = this.transparentIndex;
    s.colorMode = this.colorMode;
    s.gridSize = { ...this.gridSize };
    s.meta = JSON.parse(JSON.stringify(this.meta || {}));
    s.slices = copySlices(this.slices);
    s.tilesets = copyTilesets(this.tilesets, true);
    this.copyCelsTo(s, (cel) => ({ image: cel.image.clone(), opacity: cel.opacity, ...copyTerrain(cel) }));
    return s;
  }

  // Replace own state with another sprite's (used by undo).
  assign(other) {
    Object.assign(this, other);
  }
}

// Snapshot-based undo/redo.
export class History {
  constructor(limit = 100) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }

  // Record the state before a change. `state` should be a clone.
  push(label, state) {
    this.undoStack.push({ label, state });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  undo(current) {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push({ label: e.label, state: current });
    return e.state;
  }

  redo(current) {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push({ label: e.label, state: current });
    return e.state;
  }
}
