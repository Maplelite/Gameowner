// Application state: open documents, tool settings, colours and change events.
import { Sprite, History } from '../core/sprite.js';
import { rgba } from '../core/color.js';
import { PALETTE_PRESETS } from '../io/palette.js';

let docCounter = 1;

export class Doc {
  constructor(sprite, name) {
    this.id = `doc-${Date.now().toString(36)}-${docCounter++}`;
    this.sprite = sprite;
    this.name = name || `Sprite-${String(docCounter - 1).padStart(3, '0')}`;
    this.history = new History(100);
    this.layerId = sprite.layers[sprite.layers.length - 1].id;
    this.frame = 0;
    this.frameRange = null; // [from, to] selected in the timeline
    this.selection = null; // Selection or null
    this.lastSelection = null;
    this.floating = null; // { image, mask, x, y } pasted or lifted pixels
    this.slice = null; // id of the slice chosen with the Slice tool
    this.dirty = false;
    this.source = null; // { type: 'github', repo, branch, path, sha } | { type: 'local', fileName }
    this.view = { zoom: 0, panX: 0, panY: 0 }; // zoom 0 = fit on first show
    this.playing = false;
  }

  get layer() {
    return this.sprite.layerById(this.layerId) || this.sprite.layers[this.sprite.layers.length - 1];
  }

  snapshot() {
    return { sprite: this.sprite.snapshot(), selection: this.selection ? this.selection.clone() : null, layerId: this.layerId, frame: this.frame };
  }

  restore(state) {
    this.sprite = state.sprite;
    this.selection = state.selection;
    if (this.sprite.layerById(state.layerId)) this.layerId = state.layerId;
    else this.layerId = this.sprite.layers[this.sprite.layers.length - 1].id;
    this.frame = Math.min(state.frame, this.sprite.frames.length - 1);
  }

  // Record an undo step, then run fn (which changes the sprite).
  change(label, fn) {
    this.history.push(label, this.snapshot());
    const result = fn ? fn() : undefined;
    this.dirty = true;
    return result;
  }

  undo() {
    const s = this.history.undo(this.snapshot());
    if (!s) return false;
    this.floating = null;
    this.restore(s);
    this.dirty = true;
    return true;
  }

  redo() {
    const s = this.history.redo(this.snapshot());
    if (!s) return false;
    this.floating = null;
    this.restore(s);
    this.dirty = true;
    return true;
  }

  get fileName() {
    return this.source?.path?.split('/').pop() || this.source?.fileName || `${this.name}.aseprite`;
  }
}

export function newSprite(w = 32, h = 32, { background = null, palette = PALETTE_PRESETS.DB32 } = {}) {
  return new Sprite(w, h, { palette, background });
}

class Emitter {
  constructor() { this.handlers = new Map(); }
  on(ev, fn) { (this.handlers.get(ev) || this.handlers.set(ev, []).get(ev)).push(fn); }
  emit(ev, ...args) { for (const fn of this.handlers.get(ev) || []) fn(...args); }
}

export const app = new Emitter();
Object.assign(app, {
  docs: [],
  doc: null,
  tool: 'pencil',
  fg: rgba(0, 0, 0),
  bg: rgba(255, 255, 255),
  clipboard: null, // { image, mask, x, y }
  opts: {
    brushType: 'square', // square | round | custom
    brushSize: 1,
    customBrush: null, // PixelImage
    ink: 'simple',
    tileEdit: 'everywhere', // drawing on a tilemap layer changes the tile 'everywhere' or makes one 'here'
    pixelPerfect: false,
    wrap: false,
    rotationAlgo: 'rotsprite',
    symmetryH: false,
    symmetryV: false,
    tolerance: 0,
    contiguous: true,
    selMode: 'replace',
    ditherMatrix: 4,
    sprayRadius: 6,
    sprayDensity: 12,
    fontSize: 12,
    fontFamily: 'monospace',
    eyedropperSample: 'merged', // merged | layer
  },
  view: {
    grid: false,
    pixelGrid: false,
    tiled: 'none', // none | x | y | both
    onion: false,
    onionBefore: 1,
    onionAfter: 1,
    showPreview: true,
    previewTiled: false,
    thumbnails: true,
    theme: 'dark', // dark | light | system
    simple: false, // Simple mode (src/app/simple.js)
  },
  closed: [], // recently closed docs for reopen
  tileIndex: 1, // the tile the Tile Brush puts on a tilemap layer
});

export function setDoc(doc) {
  app.doc = doc;
  app.emit('doc');
}

export function addDoc(doc) {
  app.docs.push(doc);
  setDoc(doc);
}

// Notify that the current document changed (redraw everything).
export const changed = (what = 'all') => app.emit('change', what);
