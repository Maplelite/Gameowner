// The editor canvas: drawing the sprite (zoom, pan, grid, tiled view, onion skin,
// selection, floating pixels) and turning pointer input into tool actions.
import { app, changed } from './state.js';
import { toast, setStatus, dialogOpen } from './ui.js';
import { PixelImage } from '../core/image.js';
import {
  Painter, linePoints, rectPoints, ellipsePoints, polygonPoints, fillRegion, maskToPoints,
  sprayPoints, ditherGradient, brushOffsets,
} from '../core/draw.js';
import { Selection, shapeRect, shapeEllipse, shapeLasso, shapeWand } from '../core/selection.js';
import { alpha, toHex, red, green, blue } from '../core/color.js';
import { makeFloating as makeFloatingCore, deriveFloating, floatingCorners, toLocal, scaleByHandle, rotateBy } from '../core/floating.js';
import { tileSource } from './tileset-panel.js';
import { drawFlags } from './tileprops-panel.js';
import { newTerrain, paintTerrain, stampTiles, eraseTiles } from '../tiles/terrain.js';
import { drawColor } from '../core/indexed.js';
import { makeTilemap, cellAt, setCell, tileImage, refitTilemap, renderTilemap, copyTilemap } from '../core/tilemap.js';
import { makeSlice, nextSliceName, sliceColor, sliceKey, editKey, sliceAt, normalizeKey } from '../core/slices.js';

export const ZOOMS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64];

export const TOOLS = {
  'rect-marquee': { label: 'Rectangular Marquee', key: 'M', group: 'select' },
  'ellipse-marquee': { label: 'Elliptical Marquee', key: 'Shift+M', group: 'select' },
  lasso: { label: 'Lasso', key: 'Q', group: 'select' },
  'magic-wand': { label: 'Magic Wand', key: 'W', group: 'select' },
  pencil: { label: 'Pencil', key: 'B', group: 'paint' },
  spray: { label: 'Spray', key: 'Shift+B', group: 'paint' },
  eraser: { label: 'Eraser', key: 'E', group: 'paint' },
  eyedropper: { label: 'Eyedropper', key: 'I', group: 'pick' },
  zoom: { label: 'Zoom', key: 'Z', group: 'view' },
  hand: { label: 'Hand', key: 'H', group: 'view' },
  move: { label: 'Move', key: 'V', group: 'move' },
  bucket: { label: 'Paint Bucket', key: 'G', group: 'fill' },
  gradient: { label: 'Gradient (dithered)', key: 'Shift+G', group: 'fill' },
  line: { label: 'Line', key: 'L', group: 'shape' },
  rect: { label: 'Rectangle', key: 'U', group: 'shape' },
  'filled-rect': { label: 'Filled Rectangle', key: 'U', group: 'shape' },
  ellipse: { label: 'Ellipse', key: 'Shift+U', group: 'shape' },
  'filled-ellipse': { label: 'Filled Ellipse', key: 'Shift+U', group: 'shape' },
  contour: { label: 'Contour', key: 'D', group: 'shape' },
  text: { label: 'Text', key: 'T', group: 'text' },
  tile: { label: 'Tile Brush', key: 'K', group: 'tile' },
  slice: { label: 'Slice', key: 'Shift+C', group: 'slice' },
};

const PAINT_TOOLS = new Set(['pencil', 'spray', 'eraser', 'bucket', 'gradient', 'line', 'rect', 'filled-rect', 'ellipse', 'filled-ellipse', 'contour', 'text']);

let canvas, ctx;
let spriteCanvas, spriteCtx; // composite at 1:1
let hover = null; // sprite pixel under the cursor
let drag = null;
let antsOffset = 0;
let frameRequested = false;
const keys = { space: false, alt: false, ctrl: false, shift: false };

export function initCanvas(el) {
  canvas = el;
  ctx = canvas.getContext('2d');
  spriteCanvas = document.createElement('canvas');
  spriteCtx = spriteCanvas.getContext('2d');
  const ro = new ResizeObserver(() => requestRender());
  ro.observe(canvas.parentElement);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', () => { hover = null; requestRender(); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', (e) => {
    const doc = app.doc;
    if (!doc || app.tool !== 'slice') return;
    const p = toSprite(e);
    const sl = sliceAt(doc.sprite.slices, doc.frame, p.px, p.py);
    if (sl) { doc.slice = sl.id; app.emit('run', 'sliceProperties', sl.id); }
  });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', (e) => trackKeys(e, true));
  window.addEventListener('keyup', (e) => trackKeys(e, false));
  window.addEventListener('blur', () => { keys.space = keys.alt = keys.ctrl = keys.shift = false; updateCursor(); });
  setInterval(() => {
    if (app.doc && (app.doc.selection || app.doc.floating)) { antsOffset = (antsOffset + 1) % 8; requestRender(); }
  }, 140);
}

function trackKeys(e, down) {
  const typing = e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  // Space held = Hand tool; letting go always ends it, even inside a text field.
  if (e.code === 'Space' && (!typing || !down)) keys.space = down && !e.ctrlKey && !e.metaKey;
  keys.alt = e.altKey;
  keys.ctrl = e.ctrlKey || e.metaKey;
  keys.shift = e.shiftKey;
  updateCursor();
}

export function requestRender() {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(() => { frameRequested = false; render(); });
}

// ---- Geometry ----------------------------------------------------------------

export function fit(doc = app.doc) {
  if (!doc || !canvas) return;
  const r = canvas.parentElement.getBoundingClientRect();
  const s = doc.sprite;
  let z = Math.max(1, Math.floor(Math.min((r.width - 40) / s.width, (r.height - 40) / s.height)));
  z = ZOOMS.filter((v) => v <= z).pop() || 1;
  doc.view.zoom = z;
  doc.view.panX = Math.round((r.width - s.width * z) / 2);
  doc.view.panY = Math.round((r.height - s.height * z) / 2);
  requestRender();
}

export function zoomTo(z, cx, cy) {
  const doc = app.doc;
  if (!doc) return;
  const r = canvas.parentElement.getBoundingClientRect();
  if (cx == null) { cx = r.width / 2; cy = r.height / 2; }
  const v = doc.view;
  const sx = (cx - v.panX) / v.zoom, sy = (cy - v.panY) / v.zoom;
  v.zoom = Math.max(ZOOMS[0], Math.min(ZOOMS[ZOOMS.length - 1], z));
  v.panX = Math.round(cx - sx * v.zoom);
  v.panY = Math.round(cy - sy * v.zoom);
  setStatus(`Zoom ${v.zoom * 100}%`);
  requestRender();
  app.emit('zoom');
}

export function zoomStep(dir, cx, cy) {
  const z = app.doc.view.zoom;
  const next = dir > 0 ? ZOOMS.find((v) => v > z) : [...ZOOMS].reverse().find((v) => v < z);
  if (next) zoomTo(next, cx, cy);
}

function toSprite(e) {
  const r = canvas.getBoundingClientRect();
  const v = app.doc.view;
  const x = (e.clientX - r.left - v.panX) / v.zoom, y = (e.clientY - r.top - v.panY) / v.zoom;
  return { x, y, px: Math.floor(x), py: Math.floor(y), sx: e.clientX - r.left, sy: e.clientY - r.top };
}

// ---- Rendering ---------------------------------------------------------------

// The transparency checkerboard: one square per sprite pixel, so it lines up with the
// pixels at every zoom. Kept as a sprite-sized picture, drawn scaled like the sprite.
let checkerCanvas = null;
function checkerFor(w, h) {
  if (checkerCanvas && checkerCanvas.width === w && checkerCanvas.height === h) return checkerCanvas;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const d = new Uint32Array(img.data.buffer);
  const A = 0xfff0f0f0, B = 0xffc8c8c8; // light and dark grey
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = (x + y) & 1 ? B : A;
  g.putImageData(img, 0, 0);
  checkerCanvas = c;
  return c;
}

function imageToCanvas(img, target, tint = null, tintAlpha = 0) {
  target.width = img.width;
  target.height = img.height;
  const g = target.getContext('2d');
  g.putImageData(new ImageData(img.toRGBA(), img.width, img.height), 0, 0);
  if (tint) {
    g.globalCompositeOperation = 'source-atop';
    g.globalAlpha = tintAlpha;
    g.fillStyle = tint;
    g.fillRect(0, 0, img.width, img.height);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
  return target;
}

export function floatingOverlay(doc) {
  const f = doc.floating;
  if (!f) return null;
  const o = new PixelImage(doc.sprite.width, doc.sprite.height);
  o.paste(f.image, f.x, f.y, true, f.mask);
  return o;
}

export function compositeCurrent(doc = app.doc) {
  const overlay = floatingOverlay(doc);
  // The editor shows reference layers; exports leave them out.
  return doc.sprite.renderFrame(doc.frame, overlay ? { afterLayer: doc.layerId, overlay, includeReference: true } : { includeReference: true });
}

const onionCanvases = [];

function render() {
  const doc = app.doc;
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(1, Math.round(rect.width)), H = Math.max(1, Math.round(rect.height));
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  // Clear rather than fill: the workspace colour and its paw prints come from #viewport's CSS.
  ctx.clearRect(0, 0, W, H);
  if (!doc) return;
  if (!doc.view.zoom) fit(doc);
  const s = doc.sprite, v = doc.view, z = v.zoom;
  const sw = s.width * z, sh = s.height * z;

  const tiles = [[0, 0]];
  const t = app.view.tiled;
  if (t === 'x' || t === 'both') tiles.push([-1, 0], [1, 0]);
  if (t === 'y' || t === 'both') tiles.push([0, -1], [0, 1]);
  if (t === 'both') tiles.push([-1, -1], [1, -1], [-1, 1], [1, 1]);

  // Checkerboard
  const chk = checkerFor(s.width, s.height);
  for (const [tx, ty] of tiles) ctx.drawImage(chk, v.panX + tx * sw, v.panY + ty * sh, sw, sh);

  // Onion skin
  if (app.view.onion && !doc.playing) {
    let n = 0;
    const draw = (f, tint, a) => {
      const c = onionCanvases[n] || (onionCanvases[n] = document.createElement('canvas'));
      n++;
      imageToCanvas(s.renderFrame(f), c, tint, 0.45);
      ctx.globalAlpha = a;
      ctx.drawImage(c, v.panX, v.panY, sw, sh);
      ctx.globalAlpha = 1;
    };
    for (let i = app.view.onionBefore; i >= 1; i--) if (doc.frame - i >= 0) draw(doc.frame - i, '#ff3030', 0.5 / i);
    for (let i = app.view.onionAfter; i >= 1; i--) if (doc.frame + i < s.frames.length) draw(doc.frame + i, '#3060ff', 0.5 / i);
  }

  imageToCanvas(compositeCurrent(doc), spriteCanvas);
  for (const [tx, ty] of tiles) {
    ctx.globalAlpha = tx || ty ? 0.85 : 1;
    ctx.drawImage(spriteCanvas, v.panX + tx * sw, v.panY + ty * sh, sw, sh);
  }
  ctx.globalAlpha = 1;

  // Pixel grid and grid
  ctx.save();
  ctx.translate(v.panX, v.panY);
  const lines = (step, color) => {
    if (step * z < 3) return;
    ctx.beginPath();
    for (let x = 0; x <= s.width; x += step) { ctx.moveTo(x * z + 0.5, 0); ctx.lineTo(x * z + 0.5, sh); }
    for (let y = 0; y <= s.height; y += step) { ctx.moveTo(0, y * z + 0.5); ctx.lineTo(sw, y * z + 0.5); }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
  };
  if (app.view.pixelGrid && z >= 4) lines(1, 'rgba(128,128,128,0.35)');
  if (app.view.grid) lines(Math.max(1, s.gridSize.w), 'rgba(0,0,255,0.55)');
  if (app.view.tileFlags && s.meta?.tiles) drawFlags(ctx, s, Math.max(1, s.gridSize.w), z);
  if (doc.layer.type === 'tilemap') drawTilemapGrid(doc);
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.strokeRect(-0.5, -0.5, sw + 1, sh + 1);

  // Symmetry axes
  if (app.opts.symmetryH) {
    ctx.strokeStyle = 'rgba(255,0,200,0.7)';
    ctx.beginPath(); ctx.moveTo((s.width / 2) * z + 0.5, -8); ctx.lineTo((s.width / 2) * z + 0.5, sh + 8); ctx.stroke();
  }
  if (app.opts.symmetryV) {
    ctx.strokeStyle = 'rgba(255,0,200,0.7)';
    ctx.beginPath(); ctx.moveTo(-8, (s.height / 2) * z + 0.5); ctx.lineTo(sw + 8, (s.height / 2) * z + 0.5); ctx.stroke();
  }

  // Selection (marching ants)
  const selection = doc.floating ? floatingSelection(doc) : doc.selection;
  if (selection) {
    const segs = selection.edges();
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of segs) { ctx.moveTo(x0 * z + 0.5, y0 * z + 0.5); ctx.lineTo(x1 * z + 0.5, y1 * z + 0.5); }
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -antsOffset;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (doc.floating && transformTool(app.tool)) drawTransformBox(doc);
  if (app.view.slices !== false || app.tool === 'slice') drawSlices(doc);

  // Shape / selection preview while dragging
  if (drag?.previewMask) {
    ctx.fillStyle = 'rgba(80,140,255,0.25)';
    const m = drag.previewMask;
    for (let i = 0; i < m.length; i++) if (m[i]) ctx.fillRect((i % s.width) * z, Math.floor(i / s.width) * z, z, z);
  }
  if (drag?.tool === 'gradient' && drag.end) {
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo((drag.x0 + 0.5) * z, (drag.y0 + 0.5) * z);
    ctx.lineTo((drag.end[0] + 0.5) * z, (drag.end[1] + 0.5) * z);
    ctx.stroke();
  }

  // Brush preview
  const tool = effectiveTool();
  if (tool === 'tile' && !drag) { if (doc.layer.type === 'tilemap') drawTilemapPreview(doc); else drawTilePreview(doc); }
  if (hover && !drag && PAINT_TOOLS.has(tool) && tool !== 'bucket' && tool !== 'gradient' && tool !== 'text') {
    const offs = brushOffsets(currentBrush());
    ctx.fillStyle = tool === 'eraser' ? 'rgba(255,255,255,0.45)' : toRgbaCss(app.fg, 0.6);
    for (const [dx, dy, c] of offs) {
      if (c != null) ctx.fillStyle = toRgbaCss(c, 0.6);
      ctx.fillRect((hover.px + dx) * z, (hover.py + dy) * z, z, z);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    const xs = offs.map((o) => o[0]), ys = offs.map((o) => o[1]);
    ctx.strokeRect((hover.px + Math.min(...xs)) * z - 0.5, (hover.py + Math.min(...ys)) * z - 0.5,
      (Math.max(...xs) - Math.min(...xs) + 1) * z + 1, (Math.max(...ys) - Math.min(...ys) + 1) * z + 1);
  }
  ctx.restore();
}

const toRgbaCss = (c, a = 1) => `rgba(${red(c)},${green(c)},${blue(c)},${(alpha(c) / 255) * a})`;

function floatingSelection(doc) {
  const f = doc.floating;
  const sel = new Selection(doc.sprite.width, doc.sprite.height);
  for (let y = 0; y < f.image.height; y++) for (let x = 0; x < f.image.width; x++) {
    const X = f.x + x, Y = f.y + y;
    if (f.mask[y * f.image.width + x] && X >= 0 && Y >= 0 && X < sel.width && Y < sel.height) sel.mask[Y * sel.width + X] = 1;
  }
  return sel;
}

// ---- Floating pixels ---------------------------------------------------------

export function commitFloating(doc = app.doc) {
  const f = doc?.floating;
  if (!f) return;
  const img = doc.sprite.celImage(doc.layerId, doc.frame);
  img.paste(f.image, f.x, f.y, true, f.mask);
  doc.selection = floatingSelection(doc);
  doc.floating = null;
  changed();
}

// Lift the selected pixels of the current cel into a floating selection.
export function liftSelection(doc) {
  const sel = doc.selection;
  const b = sel.bounds();
  if (!b) return false;
  const img = doc.sprite.celImage(doc.layerId, doc.frame);
  const part = img.crop(b.x, b.y, b.w, b.h);
  const mask = new Uint8Array(b.w * b.h);
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
    const i = (b.y + y) * img.width + b.x + x;
    if (sel.mask[i]) { mask[y * b.w + x] = 1; img.data[i] = 0; } else part.data[y * b.w + x] = 0;
  }
  doc.floating = makeFloating(part, mask, b.x, b.y);
  doc.selection = null;
  return true;
}

// ---- Tile Brush ------------------------------------------------------------------

// Paint every grid cell on the way from the last cell to this one, so a fast stroke
// leaves no gaps.
function tileAt(doc, d, px, py) {
  const t = d.src.t;
  const cx = Math.floor(px / t), cy = Math.floor(py / t);
  if (d.last && d.last[0] === cx && d.last[1] === cy) return;
  const path = d.last ? linePoints(d.last[0], d.last[1], cx, cy).slice(1) : [[cx, cy]];
  d.last = [cx, cy];
  for (const [x, y] of path) tileCell(doc, d, x, y);
  changed('canvas');
}

function tileCell(doc, d, cx, cy) {
  const { src } = d;
  const t = src.t;
  const s = doc.sprite;
  if (cx < 0 || cy < 0 || cx * t >= s.width || cy * t >= s.height) return;
  const img = s.celImage(doc.layerId, doc.frame);
  if (src.mode === 'terrain') {
    const cel = s.getCel(doc.layerId, doc.frame);
    if (!cel.terrain || cel.terrain.t !== t || cel.terrain.cols !== Math.ceil(s.width / t) || cel.terrain.rows !== Math.ceil(s.height / t)) cel.terrain = newTerrain(s.width, s.height, t);
    paintTerrain(img, src.image, cel.terrain, cx, cy, !d.erase, { variety: src.variety });
  } else if (d.erase) {
    eraseTiles(img, t, cx, cy, src.sel.c1 - src.sel.c0 + 1, src.sel.r1 - src.sel.r0 + 1);
  } else {
    stampTiles(img, src.image, t, src.sel, cx, cy);
  }
}

function drawTilePreview(doc) {
  const src = tileSource();
  if (src.error || !hover) return;
  const t = src.t, z = doc.view.zoom;
  const cx = Math.floor(hover.px / t), cy = Math.floor(hover.py / t);
  const w = src.mode === 'terrain' ? 1 : src.sel.c1 - src.sel.c0 + 1, hh = src.mode === 'terrain' ? 1 : src.sel.r1 - src.sel.r0 + 1;
  if (src.mode === 'tiles') {
    ctx.globalAlpha = 0.6;
    ctx.drawImage(src.canvas, src.sel.c0 * t, src.sel.r0 * t, w * t, hh * t, cx * t * z, cy * t * z, w * t * z, hh * t * z);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = '#7fa8ff';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx * t * z, cy * t * z, w * t * z, hh * t * z);
}

// ---- Tilemap layers ------------------------------------------------------------------

// The current tilemap cel, made writable (its picture copied if an undo step shares it),
// created with an empty grid when the frame has none.
function tilemapCel(doc) {
  const s = doc.sprite, layer = doc.layer, ts = s.tilesets[layer.tileset];
  if (!ts) return null;
  s.celImage(doc.layerId, doc.frame);
  const cel = s.getCel(doc.layerId, doc.frame);
  if (!cel.tilemap) cel.tilemap = makeTilemap(s.width, s.height, ts.tileW, ts.tileH);
  return cel;
}

function tilemapDown(doc, p, right) {
  const layer = doc.layer, s = doc.sprite, ts = s.tilesets[layer.tileset];
  if (layer.locked || !layer.visible) { toast(`Layer “${layer.name}” cannot be painted on.`, 'warn'); return; }
  if (!ts) { toast('This tilemap layer has no tileset.', 'warn'); return; }
  const value = right ? 0 : app.tileIndex | 0;
  if (!right && (value < 1 || value >= ts.tiles.length)) {
    toast(ts.tiles.length > 1 ? 'Choose a tile in the Tileset panel first.' : 'The tileset has no tiles yet: draw on this layer with any tool to make some.', 'warn', 5000);
    return;
  }
  doc.change(right ? 'Erase Tiles' : 'Tile Brush');
  drag = { tool: 'tile', tilemap: true, ts, value, last: null };
  tilemapAt(doc, drag, p.px, p.py);
}

// Put the brush's tile in every cell from the last one to this one.
function tilemapAt(doc, d, px, py) {
  const cel = tilemapCel(doc);
  if (!cel) return;
  const at = cellAt(cel.tilemap, d.ts, px, py);
  if (!at) { d.last = null; return; }
  if (d.last && d.last[0] === at[0] && d.last[1] === at[1]) return;
  const path = d.last ? linePoints(d.last[0], d.last[1], at[0], at[1]) : [at];
  d.last = at;
  for (const [c, r] of path) setCell(cel, d.ts, c, r, d.value);
  changed('canvas');
}

const tileCanvases = new WeakMap();
export function tileCanvas(img) {
  let c = tileCanvases.get(img);
  if (!c) { c = document.createElement('canvas'); imageToCanvas(img, c); tileCanvases.set(img, c); }
  return c;
}

function drawTilemapGrid(doc) {
  const s = doc.sprite, ts = s.tilesets[doc.layer.tileset];
  const tm = s.getCel(doc.layerId, doc.frame)?.tilemap;
  if (!ts) return;
  const z = doc.view.zoom;
  const ox = tm ? tm.x : 0, oy = tm ? tm.y : 0;
  if (ts.tileW * z < 4 || ts.tileH * z < 4) return;
  ctx.beginPath();
  for (let x = ox; x <= s.width; x += ts.tileW) if (x >= 0) { ctx.moveTo(x * z + 0.5, 0); ctx.lineTo(x * z + 0.5, s.height * z); }
  for (let y = oy; y <= s.height; y += ts.tileH) if (y >= 0) { ctx.moveTo(0, y * z + 0.5); ctx.lineTo(s.width * z, y * z + 0.5); }
  ctx.strokeStyle = 'rgba(127,168,255,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawTilemapPreview(doc) {
  if (!hover) return;
  const s = doc.sprite, ts = s.tilesets[doc.layer.tileset];
  if (!ts) return;
  const tm = s.getCel(doc.layerId, doc.frame)?.tilemap || makeTilemap(s.width, s.height, ts.tileW, ts.tileH);
  const at = cellAt(tm, ts, hover.px, hover.py);
  if (!at) return;
  const z = doc.view.zoom, x = (tm.x + at[0] * ts.tileW) * z, y = (tm.y + at[1] * ts.tileH) * z;
  const img = tileImage(ts, app.tileIndex | 0);
  if (img) { ctx.globalAlpha = 0.65; ctx.drawImage(tileCanvas(img), x, y, ts.tileW * z, ts.tileH * z); ctx.globalAlpha = 1; }
  ctx.strokeStyle = '#7fa8ff';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, ts.tileW * z, ts.tileH * z);
}

// ---- Slices ----------------------------------------------------------------------

const sliceCss = (c) => `rgb(${red(c ?? 0xffff0000)},${green(c ?? 0xffff0000)},${blue(c ?? 0xffff0000)})`;

// The rectangle (in sprite pixels) a slice drag is making, or null.
function newSliceRect(d) {
  if (!d || d.tool !== 'slice' || d.mode !== 'new' || !d.end) return null;
  const s = app.doc.sprite;
  const x0 = Math.max(0, Math.min(d.x0, d.end[0])), y0 = Math.max(0, Math.min(d.y0, d.end[1]));
  const x1 = Math.min(s.width - 1, Math.max(d.x0, d.end[0])), y1 = Math.min(s.height - 1, Math.max(d.y0, d.end[1]));
  if (x1 < x0 || y1 < y0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function drawSlices(doc) {
  const z = doc.view.zoom;
  const s = doc.sprite;
  const editing = app.tool === 'slice';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'bottom';
  for (const sl of s.slices || []) {
    const k = sliceKey(sl, doc.frame);
    const chosen = editing && sl.id === doc.slice;
    const col = sliceCss(sl.color);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.strokeRect(k.x * z - 1.5, k.y * z - 1.5, k.w * z + 3, k.h * z + 3);
    ctx.strokeStyle = col;
    ctx.globalAlpha = editing ? 1 : 0.7;
    ctx.strokeRect(k.x * z - 0.5, k.y * z - 0.5, k.w * z + 1, k.h * z + 1);
    // The name above the slice on a tab in its colour.
    if (editing || z >= 2) {
      const tw = ctx.measureText(sl.name).width + 8;
      ctx.fillStyle = col;
      ctx.fillRect(k.x * z - 1, k.y * z - 16, tw, 15);
      ctx.fillStyle = '#fff';
      ctx.fillText(sl.name, k.x * z + 3, k.y * z - 3);
    }
    ctx.globalAlpha = 1;
    if (!chosen) continue;
    if (k.center) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = col;
      ctx.beginPath();
      for (const x of [k.center.x, k.center.x + k.center.w]) { ctx.moveTo((k.x + x) * z + 0.5, k.y * z); ctx.lineTo((k.x + x) * z + 0.5, (k.y + k.h) * z); }
      for (const y of [k.center.y, k.center.y + k.center.h]) { ctx.moveTo(k.x * z, (k.y + y) * z + 0.5); ctx.lineTo((k.x + k.w) * z, (k.y + y) * z + 0.5); }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (k.pivot) {
      const px = (k.x + k.pivot.x) * z, py = (k.y + k.pivot.y) * z;
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(px - 6, py); ctx.lineTo(px + 6, py); ctx.moveTo(px, py - 6); ctx.lineTo(px, py + 6); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
    }
    for (const [hx, hy] of HANDLES) {
      const x = (k.x + ((hx + 1) / 2) * k.w) * z, y = (k.y + ((hy + 1) / 2) * k.h) * z;
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = col;
      ctx.fillRect(Math.round(x) - 4, Math.round(y) - 4, 8, 8);
      ctx.strokeRect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
    }
  }
  const r = newSliceRect(drag);
  if (r) {
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#7fa8ff';
    ctx.strokeRect(r.x * z - 0.5, r.y * z - 0.5, r.w * z + 1, r.h * z + 1);
    ctx.setLineDash([]);
  }
}

// A handle of the chosen slice at screen point (sx, sy): { hx, hy } or null.
function sliceHandleAt(doc, sx, sy) {
  const sl = doc.sprite.slices.find((x) => x.id === doc.slice);
  if (!sl) return null;
  const k = sliceKey(sl, doc.frame);
  for (const [hx, hy] of HANDLES) {
    const [x, y] = toScreen(doc, k.x + ((hx + 1) / 2) * k.w, k.y + ((hy + 1) / 2) * k.h);
    if (Math.abs(sx - x) <= 6 && Math.abs(sy - y) <= 6) return { slice: sl, hx, hy };
  }
  return null;
}

function sliceCursor(doc, p) {
  const hit = sliceHandleAt(doc, p.sx, p.sy);
  if (hit) return ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'][hit.hx === 0 ? 1 : hit.hy === 0 ? 3 : hit.hx === hit.hy ? 0 : 2];
  return sliceAt(doc.sprite.slices, doc.frame, p.px, p.py) ? 'move' : 'crosshair';
}

function sliceDown(doc, p, e) {
  if (e.button !== 0) return;
  const s = doc.sprite;
  const hit = sliceHandleAt(doc, p.sx, p.sy);
  if (hit) {
    drag = { tool: 'slice', mode: 'resize', slice: hit.slice, hx: hit.hx, hy: hit.hy, start: { ...editKey(hit.slice, doc.frame) }, changed: false };
    return;
  }
  const sl = sliceAt(s.slices, doc.frame, p.px, p.py);
  if (sl) {
    doc.slice = sl.id;
    drag = { tool: 'slice', mode: 'move', slice: sl, sx: p.px, sy: p.py, start: { ...editKey(sl, doc.frame) }, changed: false };
    app.emit('slice');
    return;
  }
  drag = { tool: 'slice', mode: 'new', x0: p.px, y0: p.py, end: [p.px, p.py] };
}

function sliceMove(doc, p) {
  if (drag.mode === 'new') {
    drag.end = [p.px, p.py];
    const r = newSliceRect(drag);
    if (r) setStatus(`${r.w} × ${r.h} at ${r.x}, ${r.y}`);
    return;
  }
  const k = editKey(drag.slice, doc.frame), a = drag.start;
  let next;
  if (drag.mode === 'move') {
    next = { x: a.x + p.px - drag.sx, y: a.y + p.py - drag.sy, w: a.w, h: a.h };
  } else {
    let x0 = a.x, y0 = a.y, x1 = a.x + a.w, y1 = a.y + a.h;
    const ex = Math.round(p.x), ey = Math.round(p.y);
    if (drag.hx < 0) x0 = Math.min(ex, x1 - 1);
    if (drag.hx > 0) x1 = Math.max(ex, x0 + 1);
    if (drag.hy < 0) y0 = Math.min(ey, y1 - 1);
    if (drag.hy > 0) y1 = Math.max(ey, y0 + 1);
    next = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  if (next.x === k.x && next.y === k.y && next.w === k.w && next.h === k.h) return;
  // The undo step is made on the first real change, so a click alone leaves none.
  if (!drag.changed) { doc.change(drag.mode === 'move' ? 'Move Slice' : 'Resize Slice'); drag.changed = true; }
  const key = editKey(drag.slice, doc.frame);
  // A smaller slice keeps its centre and pivot inside it.
  Object.assign(key, next);
  normalizeKey(key);
  setStatus(`${drag.slice.name}: ${key.w} × ${key.h} at ${key.x}, ${key.y}`);
}

function sliceUp(doc) {
  const d = drag;
  if (d.mode !== 'new') return;
  const r = newSliceRect(d);
  const s = doc.sprite;
  if (!r) { doc.slice = null; return; }
  // A plain click on empty canvas only lets go of the chosen slice.
  if (d.x0 === d.end[0] && d.y0 === d.end[1]) { doc.slice = null; app.emit('slice'); return; }
  const sl = doc.change('New Slice', () => { const x = makeSlice(nextSliceName(s.slices), r, { color: sliceColor(s.slices.length) }); s.slices.push(x); return x; });
  doc.slice = sl.id;
  setStatus(`New slice “${sl.name}”: ${r.w} × ${r.h}. Double-click it for its properties.`);
  app.emit('slice');
}

// ---- Transform handles ---------------------------------------------------------

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const toScreen = (doc, x, y) => [doc.view.panX + x * doc.view.zoom, doc.view.panY + y * doc.view.zoom];

// What part of the floating pixels' box is at screen point (sx, sy):
// { kind: 'scale', hx, hy } | { kind: 'rotate' } | { kind: 'move' } | null
function transformHit(doc, sx, sy) {
  const f = doc.floating;
  if (!f) return null;
  const z = doc.view.zoom;
  for (const [hx, hy] of HANDLES) {
    const [lx, ly] = [(hx * f.w) / 2, (hy * f.h) / 2];
    const rad = (f.angle * Math.PI) / 180;
    const px = f.cx + lx * Math.cos(rad) - ly * Math.sin(rad), py = f.cy + lx * Math.sin(rad) + ly * Math.cos(rad);
    const [hsx, hsy] = toScreen(doc, px, py);
    if (Math.abs(sx - hsx) <= 6 && Math.abs(sy - hsy) <= 6) return { kind: 'scale', hx, hy };
  }
  const x = (sx - doc.view.panX) / z, y = (sy - doc.view.panY) / z;
  const [lx, ly] = toLocal(f, x, y);
  if (Math.abs(lx) <= f.w / 2 && Math.abs(ly) <= f.h / 2) return { kind: 'move' };
  // Just outside a corner: rotate.
  for (const [cxs, cys] of floatingCorners(f).map(([cx, cy]) => toScreen(doc, cx, cy))) {
    if (Math.hypot(sx - cxs, sy - cys) <= 26) return { kind: 'rotate' };
  }
  return null;
}

function handleCursor(f, hit) {
  if (!hit) return null;
  if (hit.kind === 'move') return 'move';
  if (hit.kind === 'rotate') return 'grab';
  const ang = ((Math.atan2(hit.hy, hit.hx) * 180) / Math.PI + f.angle + 360) % 180;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(ang / 45) % 4];
}

function drawTransformBox(doc) {
  const f = doc.floating;
  const pts = floatingCorners(f).map(([x, y]) => [x * doc.view.zoom, y * doc.view.zoom]);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#7fa8ff';
  ctx.lineWidth = 1;
  ctx.stroke();
  const rad = (f.angle * Math.PI) / 180;
  for (const [hx, hy] of HANDLES) {
    const lx = (hx * f.w) / 2, ly = (hy * f.h) / 2;
    const x = (f.cx + lx * Math.cos(rad) - ly * Math.sin(rad)) * doc.view.zoom, y = (f.cy + lx * Math.sin(rad) + ly * Math.cos(rad)) * doc.view.zoom;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#2a4fbf';
    ctx.fillRect(Math.round(x) - 4, Math.round(y) - 4, 8, 8);
    ctx.strokeRect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
  }
}

const transformTool = (t) => t === 'move' || TOOLS[t]?.group === 'select';

// ---- Tools -------------------------------------------------------------------

export function currentBrush() {
  const o = app.opts;
  if (o.brushType === 'custom' && o.customBrush) return { type: 'custom', image: o.customBrush };
  return { type: o.brushType === 'custom' ? 'square' : o.brushType, size: o.brushSize };
}

function effectiveTool(e) {
  const k = e ? { space: keys.space, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey } : keys;
  if (k.space) return 'hand';
  const t = app.tool;
  const isSel = TOOLS[t]?.group === 'select';
  if (k.ctrl && !isSel) return 'move';
  if (k.alt && PAINT_TOOLS.has(t)) return 'eyedropper';
  return t;
}

export function updateCursor() {
  if (!canvas) return;
  const t = drag?.tool || effectiveTool();
  canvas.style.cursor = t === 'hand' ? (drag ? 'grabbing' : 'grab') : t === 'move' ? 'move' : t === 'zoom' ? 'zoom-in' : t === 'eyedropper' ? 'copy' : t === 'text' ? 'text' : 'crosshair';
  requestRender();
}

// Records the undo step, then makes a painter for the current cel. The step must come
// first: after it, the cel image is shared with the undo step and celImage copies it.
function painterFor(doc, e, extra = {}) {
  const layer = doc.layer;
  if (layer.type === 'group') { toast('Select an image layer to draw on.', 'warn'); return null; }
  if (layer.locked) { toast(`Layer “${layer.name}” is locked.`, 'warn'); return null; }
  if (!layer.visible) { toast(`Layer “${layer.name}” is hidden.`, 'warn'); return null; }
  if (extra.label) doc.change(extra.label);
  const right = e.button === 2;
  // Indexed sprites draw with the nearest palette colour.
  const color = drawColor(doc.sprite, right ? app.bg : app.fg);
  const o = app.opts;
  const tool = extra.tool;
  const ink = tool === 'eraser' ? 'erase' : o.ink;
  return new Painter(doc.sprite.celImage(doc.layerId, doc.frame), {
    color,
    ink,
    brush: extra.noBrush ? null : currentBrush(),
    mask: doc.selection?.mask || null,
    symmetry: o.symmetryH || o.symmetryV ? { horizontal: o.symmetryH, vertical: o.symmetryV } : null,
    pixelPerfect: o.pixelPerfect && (tool === 'pencil' || tool === 'eraser'),
    wrap: !!o.wrap,
    shadeRamp: doc.sprite.palette,
    shadeBackward: right,
  });
}

function constrain(x0, y0, x1, y1, tool) {
  const dx = x1 - x0, dy = y1 - y0;
  if (tool === 'line') {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.max(Math.abs(dx), Math.abs(dy));
    const cx = Math.round(Math.cos(ang)), cy = Math.round(Math.sin(ang));
    return [x0 + cx * len, y0 + cy * len];
  }
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0 + Math.sign(dx || 1) * m, y0 + Math.sign(dy || 1) * m];
}

function shapePoints(tool, x0, y0, x1, y1) {
  switch (tool) {
    case 'line': return linePoints(x0, y0, x1, y1);
    case 'rect': return rectPoints(x0, y0, x1, y1, false);
    case 'filled-rect': return rectPoints(x0, y0, x1, y1, true);
    case 'ellipse': return ellipsePoints(x0, y0, x1, y1, false);
    case 'filled-ellipse': return ellipsePoints(x0, y0, x1, y1, true);
    default: return [];
  }
}

function selectionMode(e) {
  if (e.shiftKey && e.altKey) return 'intersect';
  if (e.shiftKey) return 'add';
  if (e.altKey) return 'subtract';
  return app.opts.selMode;
}

function applySelection(doc, shape, mode) {
  const s = doc.sprite;
  const sel = mode === 'replace' || !doc.selection ? new Selection(s.width, s.height) : doc.selection.clone();
  if (mode !== 'replace' && !doc.selection) mode = mode === 'subtract' || mode === 'intersect' ? 'intersect' : 'add';
  sel.combine(shape, mode);
  doc.selection = sel.isEmpty() ? null : sel;
  if (doc.selection) doc.lastSelection = doc.selection.clone();
}

function pick(doc, px, py, right) {
  if (!doc.sprite.layers.length) return;
  const img = app.opts.eyedropperSample === 'layer'
    ? doc.sprite.getCel(doc.layerId, doc.frame)?.image
    : compositeCurrent(doc);
  if (!img || !img.inBounds(px, py)) return;
  const c = img.get(px, py);
  if (right) app.bg = c; else app.fg = c;
  app.emit('colors');
  setStatus(`Picked ${toHex(c, alpha(c) < 255)}`);
}

// ---- Touch: one finger draws, two fingers pinch to zoom and drag to pan ----------------

const touches = new Map(); // pointerId -> [x, y] in canvas coordinates

// Keep getting this pointer's moves even outside the canvas. It can fail (a pointer that
// already ended); drawing must go on regardless.
function capture(e) {
  try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
}
let touchHold = false; // after a pinch, ignore the last finger until it lifts

function touchPoint(e) {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function startPinch(doc) {
  // A second finger: whatever the first one started becomes a pinch instead.
  if (drag) {
    if (drag.timer) clearInterval(drag.timer);
    if (drag.undoBefore != null && doc.history.undoStack.length > drag.undoBefore) {
      doc.undo();
      doc.history.redoStack.pop();
    }
  }
  const [a, b] = [...touches.values()];
  drag = {
    tool: 'pinch', mid0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist0: Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1])),
    zoom0: doc.view.zoom, pan0: [doc.view.panX, doc.view.panY],
  };
  changed();
}

function movePinch(doc) {
  const [a, b] = [...touches.values()];
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dist = Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const z = Math.max(0.5, Math.min(64, drag.zoom0 * (dist / drag.dist0)));
  const sx = (drag.mid0[0] - drag.pan0[0]) / drag.zoom0, sy = (drag.mid0[1] - drag.pan0[1]) / drag.zoom0;
  doc.view.zoom = z;
  doc.view.panX = Math.round(mid[0] - sx * z);
  doc.view.panY = Math.round(mid[1] - sy * z);
  app.emit('zoom');
  requestRender();
}

function onDown(e) {
  const doc = app.doc;
  if (!doc || dialogOpen()) return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, touchPoint(e));
    if (touchHold) return;
    if (touches.size === 2) { capture(e); startPinch(doc); return; }
    if (touches.size > 2) return;
  }
  const undoBefore = doc.history.undoStack.length;
  try { onDownTool(e, doc); } finally { if (drag && drag.undoBefore == null) drag.undoBefore = undoBefore; }
}

function onDownTool(e, doc) {
  if (e.button === 1) { e.preventDefault(); drag = { tool: 'hand', sx: e.clientX, sy: e.clientY, px0: doc.view.panX, py0: doc.view.panY }; capture(e); return; }
  if (doc.playing) app.emit('stop');
  capture(e);
  const p = toSprite(e);
  const tool = effectiveTool(e);
  if (doc.floating && !transformTool(tool) && tool !== 'hand' && tool !== 'zoom') commitFloating(doc);
  const right = e.button === 2;
  if (doc.floating && transformTool(tool) && e.button === 0) {
    const hit = transformHit(doc, p.sx, p.sy);
    if (hit?.kind === 'scale' || hit?.kind === 'rotate') {
      drag = { tool: 'transform', kind: hit.kind, hx: hit.hx, hy: hit.hy, start: { ...doc.floating }, x0: p.x, y0: p.y };
      changed('canvas');
      return;
    }
    if (hit?.kind === 'move') {
      drag = { tool: 'move', mode: 'floating', sx: p.px, sy: p.py, start: { ...doc.floating } };
      changed('canvas');
      return;
    }
    if (tool === 'move') return;
    commitFloating(doc);
  }
  // Dragging inside a selection with a selection tool moves its pixels, as in Aseprite.
  if (TOOLS[tool]?.group === 'select' && doc.selection?.has(p.px, p.py) && !e.shiftKey && !e.altKey && e.button === 0 && !doc.layer.locked && doc.layer.type !== 'group') {
    doc.change('Move Selection');
    liftSelection(doc);
    drag = { tool: 'move', mode: 'floating', sx: p.px, sy: p.py, start: { ...doc.floating } };
    changed('canvas');
    return;
  }
  switch (tool) {
    case 'hand':
      drag = { tool, sx: e.clientX, sy: e.clientY, px0: doc.view.panX, py0: doc.view.panY };
      break;
    case 'zoom':
      zoomStep(right || e.altKey ? -1 : 1, p.sx, p.sy);
      break;
    case 'eyedropper':
      pick(doc, p.px, p.py, right);
      drag = { tool, right };
      break;
    case 'pencil':
    case 'eraser': {
      const painter = painterFor(doc, e, { tool, label: TOOLS[tool].label });
      if (!painter) return;
      if (e.shiftKey && doc.lastPoint) painter.strokeTo(doc.lastPoint[0], doc.lastPoint[1]);
      painter.strokeTo(p.px, p.py);
      drag = { tool, painter };
      doc.lastPoint = [p.px, p.py];
      break;
    }
    case 'spray': {
      const painter = painterFor(doc, e, { tool, noBrush: true, label: 'Spray' });
      if (!painter) return;
      drag = { tool, painter, at: [p.x, p.y] };
      const spray = () => {
        const r = app.opts.sprayRadius;
        painter.fillPoints(sprayPoints(drag.at[0] - 0.5, drag.at[1] - 0.5, r, Math.max(1, Math.round(app.opts.sprayDensity * r / 4))));
        changed('canvas');
      };
      spray();
      drag.timer = setInterval(spray, 30);
      break;
    }
    case 'line': case 'rect': case 'filled-rect': case 'ellipse': case 'filled-ellipse': {
      const painter = painterFor(doc, e, { tool, noBrush: tool.startsWith('filled'), label: TOOLS[tool].label });
      if (!painter) return;
      drag = { tool, painter, x0: p.px, y0: p.py };
      drawShape(drag, p.px, p.py, e.shiftKey);
      break;
    }
    case 'contour': {
      const painter = painterFor(doc, e, { tool, noBrush: true, label: 'Contour' });
      if (!painter) return;
      drag = { tool, painter, path: [[p.px, p.py]] };
      painter.fillPoints(drag.path);
      break;
    }
    case 'gradient': {
      const painter = painterFor(doc, e, { tool, noBrush: true, label: 'Gradient' });
      if (!painter) return;
      drag = { tool, painter, x0: p.px, y0: p.py, end: [p.px, p.py], swap: right };
      break;
    }
    case 'bucket': {
      if (p.px < 0 || p.py < 0 || p.px >= doc.sprite.width || p.py >= doc.sprite.height) return;
      const painter = painterFor(doc, e, { tool, noBrush: true, label: 'Paint Bucket' });
      if (!painter) return;
      const img = painter.base;
      const region = fillRegion(img, p.px, p.py, { tolerance: app.opts.tolerance, contiguous: app.opts.contiguous, mask: doc.selection?.mask });
      painter.opts.symmetry = null;
      painter.fillPoints(maskToPoints(region, img.width));
      break;
    }
    case 'text':
      app.emit('text', p.px, p.py);
      break;
    case 'slice':
      sliceDown(doc, p, e);
      break;
    case 'tile': {
      if (doc.layer.type === 'tilemap') { tilemapDown(doc, p, right); break; }
      const src = tileSource();
      if (src.error) { toast(src.error, 'warn', 5000); return; }
      const layer = doc.layer;
      if (layer.type === 'group' || layer.locked || !layer.visible) { toast(`Layer “${layer.name}” cannot be painted on.`, 'warn'); return; }
      if (src.sameDoc) { toast('Paint on another sprite: this one is the tileset.', 'warn'); return; }
      doc.change(src.mode === 'terrain' ? 'Terrain' : 'Tile Brush');
      drag = { tool, src, erase: right, last: null };
      tileAt(doc, drag, p.px, p.py);
      break;
    }
    case 'move': {
      const layer = doc.layer;
      if (layer.locked || layer.type === 'group') { toast('This layer cannot be moved.', 'warn'); return; }
      if (doc.floating) {
        drag = { tool, mode: 'floating', sx: p.px, sy: p.py, start: { ...doc.floating } };
      } else if (doc.selection) {
        doc.change('Move Selection');
        liftSelection(doc);
        drag = { tool, mode: 'floating', sx: p.px, sy: p.py, start: { ...doc.floating } };
      } else if (layer.type === 'tilemap') {
        // A tilemap moves by whole tiles.
        const ts = doc.sprite.tilesets[layer.tileset];
        doc.change('Move');
        const cel = tilemapCel(doc);
        if (!ts || !cel) return;
        drag = { tool, mode: 'tilemap', sx: p.px, sy: p.py, start: copyTilemap(cel.tilemap), cel, ts };
      } else {
        doc.change('Move');
        const img = doc.sprite.celImage(doc.layerId, doc.frame);
        drag = { tool, mode: 'cel', sx: p.px, sy: p.py, base: img.clone(), img };
      }
      break;
    }
    case 'rect-marquee': case 'ellipse-marquee': case 'lasso': {
      drag = { tool, x0: p.px, y0: p.py, path: [[p.px, p.py]], mode: selectionMode(e), before: doc.selection?.clone() || null };
      break;
    }
    case 'magic-wand': {
      const img = app.opts.eyedropperSample === 'layer' ? (doc.sprite.getCel(doc.layerId, doc.frame)?.image || new PixelImage(doc.sprite.width, doc.sprite.height)) : compositeCurrent(doc);
      if (!img.inBounds(p.px, p.py)) return;
      doc.change('Magic Wand');
      applySelection(doc, shapeWand(img, p.px, p.py, { tolerance: app.opts.tolerance, contiguous: app.opts.contiguous }), selectionMode(e));
      break;
    }
  }
  updateCursor();
  changed('canvas');
}

function drawShape(d, x, y, shift) {
  let [x1, y1] = [x, y];
  if (shift) [x1, y1] = constrain(d.x0, d.y0, x, y, d.tool);
  d.painter.reset();
  const pts = shapePoints(d.tool, d.x0, d.y0, x1, y1);
  if (d.tool.startsWith('filled')) d.painter.fillPoints(pts);
  else d.painter.stampAll(pts);
  setStatus(`${Math.abs(x1 - d.x0) + 1} × ${Math.abs(y1 - d.y0) + 1}`);
}

function onMove(e) {
  const doc = app.doc;
  if (!doc) return;
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.set(e.pointerId, touchPoint(e));
    if (drag?.tool === 'pinch') { if (touches.size >= 2) movePinch(doc); return; }
    if (touchHold) return;
  }
  const p = toSprite(e);
  const prev = hover;
  hover = p;
  if (!prev || prev.px !== p.px || prev.py !== p.py) {
    const inside = p.px >= 0 && p.py >= 0 && p.px < doc.sprite.width && p.py < doc.sprite.height;
    const c = inside ? compositeCachedPixel(doc, p.px, p.py) : null;
    app.emit('hover', inside ? { x: p.px, y: p.py, color: c } : null);
  }
  if (!drag) {
    if (effectiveTool(e) === 'slice') canvas.style.cursor = sliceCursor(doc, p);
    if (doc.floating && transformTool(effectiveTool(e))) {
      const c = handleCursor(doc.floating, transformHit(doc, p.sx, p.sy));
      canvas.style.cursor = c || (app.tool === 'move' ? 'default' : 'crosshair');
    }
    requestRender();
    return;
  }
  switch (drag.tool) {
    case 'transform': {
      const next = drag.kind === 'scale'
        ? scaleByHandle(drag.start, drag.hx, drag.hy, p.x, p.y, e.shiftKey)
        : rotateBy(drag.start, drag.x0, drag.y0, p.x, p.y, e.shiftKey);
      Object.assign(doc.floating, { cx: next.cx, cy: next.cy, w: next.w, h: next.h, angle: next.angle });
      deriveFloating(doc.floating);
      setStatus(drag.kind === 'scale' ? `${doc.floating.w} × ${doc.floating.h}` : `${doc.floating.angle}°`);
      app.emit('floating');
      break;
    }
    case 'hand':
      doc.view.panX = drag.px0 + (e.clientX - drag.sx);
      doc.view.panY = drag.py0 + (e.clientY - drag.sy);
      break;
    case 'eyedropper':
      pick(doc, p.px, p.py, drag.right);
      break;
    case 'pencil': case 'eraser':
      drag.painter.strokeTo(p.px, p.py);
      doc.lastPoint = [p.px, p.py];
      break;
    case 'spray':
      drag.at = [p.x, p.y];
      break;
    case 'tile':
      if (drag.tilemap) tilemapAt(doc, drag, p.px, p.py);
      else tileAt(doc, drag, p.px, p.py);
      break;
    case 'slice':
      sliceMove(doc, p);
      break;
    case 'line': case 'rect': case 'filled-rect': case 'ellipse': case 'filled-ellipse':
      drawShape(drag, p.px, p.py, e.shiftKey);
      break;
    case 'contour': {
      const last = drag.path[drag.path.length - 1];
      if (last[0] !== p.px || last[1] !== p.py) drag.path.push([p.px, p.py]);
      drag.painter.reset();
      drag.painter.fillPoints(polygonPoints(drag.path));
      break;
    }
    case 'gradient': {
      drag.end = [p.px, p.py];
      drag.painter.reset();
      const s = doc.sprite;
      let pts;
      if (doc.selection) pts = maskToPoints(doc.selection.mask, s.width);
      else { pts = []; for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) pts.push([x, y]); }
      const [a, b] = drag.swap ? [app.bg, app.fg] : [app.fg, app.bg];
      drag.painter.fillPoints(ditherGradient(pts, drag.x0, drag.y0, p.px, p.py, a, b, app.opts.ditherMatrix));
      break;
    }
    case 'move': {
      const dx = p.px - drag.sx, dy = p.py - drag.sy;
      if (drag.mode === 'tilemap') {
        const s = doc.sprite, ts = drag.ts;
        const tx = Math.round(dx / ts.tileW) * ts.tileW, ty = Math.round(dy / ts.tileH) * ts.tileH;
        drag.cel.tilemap = refitTilemap(drag.start, ts, s.width, s.height, tx, ty);
        drag.cel.image = renderTilemap(s.width, s.height, ts, drag.cel.tilemap);
        setStatus(`Move ${tx / ts.tileW}, ${ty / ts.tileH} tiles`);
        break;
      }
      if (drag.mode === 'floating') {
        doc.floating.cx = drag.start.cx + dx;
        doc.floating.cy = drag.start.cy + dy;
        deriveFloating(doc.floating);
        app.emit('floating');
      } else {
        drag.img.clear();
        drag.img.paste(drag.base, dx, dy);
      }
      setStatus(`Move ${dx}, ${dy}`);
      break;
    }
    case 'rect-marquee': case 'ellipse-marquee': case 'lasso': {
      const s = doc.sprite;
      let shape;
      if (drag.tool === 'lasso') {
        const last = drag.path[drag.path.length - 1];
        if (last[0] !== p.px || last[1] !== p.py) drag.path.push([p.px, p.py]);
        shape = shapeLasso(s.width, s.height, drag.path);
      } else {
        let [x1, y1] = [p.px, p.py];
        if (e.shiftKey && drag.mode === 'replace') [x1, y1] = constrain(drag.x0, drag.y0, x1, y1, 'rect');
        shape = (drag.tool === 'rect-marquee' ? shapeRect : shapeEllipse)(s.width, s.height, drag.x0, drag.y0, x1, y1);
        setStatus(`${Math.abs(x1 - drag.x0) + 1} × ${Math.abs(y1 - drag.y0) + 1}`);
      }
      drag.shape = shape;
      drag.previewMask = shape;
      break;
    }
  }
  changed('canvas');
}

let cachedComposite = null, cachedKey = '';
function compositeCachedPixel(doc, x, y) {
  const key = `${doc.id}:${doc.frame}:${doc.history.undoStack.length}:${drag ? Math.random() : ''}`;
  if (key !== cachedKey) { cachedComposite = compositeCurrent(doc); cachedKey = key; }
  return cachedComposite.get(x, y);
}

function onUp(e) {
  if (e.pointerType === 'touch') {
    touches.delete(e.pointerId);
    if (drag?.tool === 'pinch') {
      if (touches.size < 2) { drag = null; touchHold = touches.size > 0; changed(); }
      return;
    }
    if (touchHold) { if (!touches.size) touchHold = false; return; }
  }
  const doc = app.doc;
  const d = drag;
  drag = null;
  if (!doc || !d) return;
  try { canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  if (d.timer) clearInterval(d.timer);
  if (d.tool === 'slice') { drag = d; sliceUp(doc); drag = null; }
  if (d.tool === 'rect-marquee' || d.tool === 'ellipse-marquee' || d.tool === 'lasso') {
    const usable = d.shape && (d.tool !== 'lasso' || d.path.length >= 3);
    if (usable) doc.change('Select', () => applySelection(doc, d.shape, d.mode));
    else if (d.mode === 'replace' && doc.selection) doc.change('Deselect', () => { doc.selection = null; });
  }
  updateCursor();
  changed();
}

function onWheel(e) {
  const doc = app.doc;
  if (!doc) return;
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  if (e.shiftKey && !e.ctrlKey) {
    doc.view.panX -= e.deltaY || e.deltaX;
  } else if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    doc.view.panX -= e.deltaX;
  } else {
    zoomStep(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
    return;
  }
  requestRender();
}

export const isDragging = () => !!drag;
export { deriveFloating };
// Floating pixels rotate with the chosen method (RotSprite unless set to Nearest).
export function makeFloating(image, mask, x, y) {
  const f = makeFloatingCore(image, mask, x, y);
  f.algo = app.opts.rotationAlgo || 'rotsprite';
  return f;
}
