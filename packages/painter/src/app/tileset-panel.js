// The Tileset panel: choose an open sprite as the tileset, pick tiles from it, and
// paint them with the Tile Brush (K). In Terrain mode, an LPC-layout terrain sheet is
// painted by area and the brush picks the edge and corner tiles itself.
import { app } from './state.js';
import { h, $ } from './ui.js';
import { isLpcTerrainSheet } from '../tiles/terrain.js';
import { run } from './commands.js';
import { tileUse } from '../core/tilemap.js';
import { tileCanvas, requestRender } from './canvasview.js';

const STORE = 'pixel-studio.tileset';
export const tileset = { docId: null, t: 32, mode: 'tiles', sel: { c0: 0, r0: 0, c1: 0, r1: 0 }, variety: true };
try { Object.assign(tileset, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch { /* defaults */ }
const save = () => localStorage.setItem(STORE, JSON.stringify(tileset));

let view = null; // { canvas, scale } of the panel's picture
let cache = { key: '', image: null, canvas: null };

const sourceDoc = () => app.docs.find((d) => d.id === tileset.docId) || null;

// The picture of the tileset sprite (its current frame, all layers).
function sourceImage() {
  const d = sourceDoc();
  if (!d) return null;
  const key = `${d.id}:${d.frame}:${d.history.undoStack.length}:${d.history.redoStack.length}:${d.sprite.width}x${d.sprite.height}`;
  if (cache.key !== key) {
    const image = d.sprite.renderFrame(d.frame);
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    canvas.getContext('2d').putImageData(new ImageData(image.toRGBA(), image.width, image.height), 0, 0);
    cache = { key, image, canvas };
  }
  return cache;
}

/** What the Tile Brush paints with, or { error } explaining what is missing. */
export function tileSource() {
  const d = sourceDoc();
  if (!d) return { error: 'Choose a tileset in the Tileset panel first (Window › Tileset).' };
  const t = Math.max(1, tileset.t | 0);
  const src = sourceImage();
  if (src.image.width < t || src.image.height < t) return { error: 'The tileset is smaller than one tile.' };
  if (tileset.mode === 'terrain' && !isLpcTerrainSheet(src.image, t)) {
    return { error: `Terrain needs a sheet in the LPC layout: 3 × 6 tiles (${3 * t} × ${6 * t} px). This one is ${src.image.width} × ${src.image.height}.` };
  }
  const cols = Math.floor(src.image.width / t), rows = Math.floor(src.image.height / t);
  const s = tileset.sel;
  const sel = { c0: Math.min(s.c0, cols - 1), r0: Math.min(s.r0, rows - 1), c1: Math.min(s.c1, cols - 1), r1: Math.min(s.r1, rows - 1) };
  return { image: src.image, canvas: src.canvas, t, mode: tileset.mode, sel, variety: tileset.variety, sameDoc: d === app.doc };
}

export function buildTilesetPanel() {
  const p = $('#tileset-panel');
  if (!p) return;
  // On a tilemap layer the panel shows that layer's own tileset.
  if (app.doc?.layer?.type === 'tilemap') { buildTilemapTiles(p); return; }
  // Keep the chosen sprite while it is open; otherwise pick a sensible one.
  if (!sourceDoc()) {
    const lpc = app.docs.find((d) => isLpcTerrainSheet(d.sprite, d.sprite.gridSize?.w || 32));
    tileset.docId = (lpc || app.docs.find((d) => d !== app.doc) || app.doc)?.id || null;
  }
  p.innerHTML = '';
  const docSel = h('select', { 'data-tileset': 'doc', 'aria-label': 'Tileset sprite', onchange: (e) => { tileset.docId = e.target.value; const d = sourceDoc(); if (d) tileset.t = d.sprite.gridSize?.w || tileset.t; tileset.sel = { c0: 0, r0: 0, c1: 0, r1: 0 }; save(); buildTilesetPanel(); } },
    app.docs.map((d) => h('option', { value: d.id, selected: d.id === tileset.docId }, `${d.name} (${d.sprite.width}×${d.sprite.height})`)));
  const size = h('input', { type: 'number', class: 'num', min: 1, max: 512, value: tileset.t, 'data-tileset': 't', onchange: (e) => { tileset.t = Math.max(1, Number(e.target.value) | 0); save(); buildTilesetPanel(); } });
  const mode = h('select', { 'data-tileset': 'mode', onchange: (e) => { tileset.mode = e.target.value; save(); buildTilesetPanel(); } },
    h('option', { value: 'tiles', selected: tileset.mode === 'tiles' }, 'Tiles: stamp the picked tiles'),
    h('option', { value: 'terrain', selected: tileset.mode === 'terrain' }, 'Terrain: auto-tile an LPC sheet'));
  const canvas = h('canvas', { class: 'tileset-view', 'aria-label': 'Tiles: click or drag to pick' });
  const note = h('p', { class: 'hint tileset-note' });
  p.append(
    h('label', { class: 'forge-field' }, h('span', {}, 'Tileset sprite'), docSel),
    h('div', { class: 'tileset-row' }, h('label', { class: 'opt' }, 'Tile', size, 'px'), mode),
    tileset.mode === 'terrain' ? h('label', { class: 'opt check' }, h('input', { type: 'checkbox', checked: tileset.variety, 'data-tileset': 'variety', onchange: (e) => { tileset.variety = e.target.checked; save(); } }), 'Mix in the fill variants') : null,
    h('div', { class: 'tileset-wrap' }, canvas),
    note,
    h('div', { class: 'forge-actions' }, h('button', { class: 'small', onclick: () => run('tool', 'tile') }, 'Tile Brush (K)')),
  );
  if (!app.docs.length) { note.textContent = 'Open a sprite to use as the tileset: the Tile Forge can make one.'; return; }
  const src = tileSource();
  if (src.error) note.textContent = src.error;
  else if (tileset.mode === 'terrain') note.textContent = 'Paint with the Tile Brush: left-click adds the terrain, right-click removes it. Edges and corners follow.';
  else note.textContent = 'Click a tile, or drag across several, then paint with the Tile Brush. Right-click erases a tile.';
  drawView(canvas);
  pickOn(canvas);
}

function drawView(canvas) {
  const src = sourceImage();
  if (!src) return;
  const t = Math.max(1, tileset.t | 0);
  const width = Math.max(120, canvas.parentElement.clientWidth || 220);
  const scale = Math.max(1, Math.floor(width / src.image.width)) || 1;
  const fit = Math.min(scale, width / src.image.width);
  canvas.width = Math.round(src.image.width * fit);
  canvas.height = Math.round(src.image.height * fit);
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(src.canvas, 0, 0, canvas.width, canvas.height);
  g.strokeStyle = 'rgba(255,255,255,0.25)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= src.image.width; x += t) { g.moveTo(Math.round(x * fit) + 0.5, 0); g.lineTo(Math.round(x * fit) + 0.5, canvas.height); }
  for (let y = 0; y <= src.image.height; y += t) { g.moveTo(0, Math.round(y * fit) + 0.5); g.lineTo(canvas.width, Math.round(y * fit) + 0.5); }
  g.stroke();
  if (tileset.mode === 'tiles') {
    const s = tileset.sel;
    g.strokeStyle = '#7fa8ff';
    g.lineWidth = 2;
    g.strokeRect(s.c0 * t * fit + 1, s.r0 * t * fit + 1, (s.c1 - s.c0 + 1) * t * fit - 2, (s.r1 - s.r0 + 1) * t * fit - 2);
  }
  view = { canvas, fit };
}

function pickOn(canvas) {
  canvas.addEventListener('pointerdown', (e) => {
    if (tileset.mode !== 'tiles' || !view) return;
    const t = Math.max(1, tileset.t | 0);
    const cell = (ev) => {
      const r = canvas.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * canvas.width / view.fit, y = ((ev.clientY - r.top) / r.height) * canvas.height / view.fit;
      const cols = Math.floor(canvas.width / view.fit / t), rows = Math.floor(canvas.height / view.fit / t);
      return [Math.max(0, Math.min(cols - 1, Math.floor(x / t))), Math.max(0, Math.min(rows - 1, Math.floor(y / t)))];
    };
    const [c, r] = cell(e);
    const upd = (ev) => {
      const [c2, r2] = cell(ev);
      tileset.sel = { c0: Math.min(c, c2), r0: Math.min(r, r2), c1: Math.max(c, c2), r1: Math.max(r, r2) };
      drawView(canvas);
    };
    upd(e);
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = upd;
    canvas.onpointerup = () => { canvas.onpointermove = null; save(); if (app.tool !== 'tile') run('tool', 'tile'); };
  });
}

// ---- A tilemap layer's tileset -------------------------------------------------------------

function buildTilemapTiles(p) {
  const d = app.doc, s = d.sprite, layer = d.layer, ts = s.tilesets[layer.tileset];
  p.innerHTML = '';
  if (!ts) { p.append(h('p', { class: 'hint' }, 'This tilemap layer has no tileset.')); return; }
  if (app.tileIndex >= ts.tiles.length) app.tileIndex = ts.tiles.length > 1 ? 1 : 0;
  const use = tileUse(s, layer.tileset);
  const k = Math.max(1, Math.min(4, Math.floor(40 / Math.max(ts.tileW, ts.tileH)))) || 1;
  const grid = h('div', { class: 'tilemap-tiles', role: 'listbox', 'aria-label': `Tiles of ${ts.name}` });
  ts.tiles.forEach((t, i) => {
    const pic = i ? h('canvas', { width: ts.tileW * k, height: ts.tileH * k }) : h('span', { class: 'tile-empty' }, '∅');
    if (i) { const g = pic.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(tileCanvas(t), 0, 0, pic.width, pic.height); }
    grid.append(h('button', {
      class: 'tilemap-tile' + (i === app.tileIndex ? ' sel' : ''), role: 'option', 'aria-selected': String(i === app.tileIndex), 'data-tile': i,
      title: i ? `Tile ${i}: used ${use.get(i) || 0} time${use.get(i) === 1 ? '' : 's'}` : 'Tile 0: empty (erases)',
      onclick: () => { app.tileIndex = i; if (app.tool !== 'tile') run('tool', 'tile'); buildTilemapTiles(p); requestRender(); },
    }, pic));
  });
  const mode = h('select', { 'data-tileset': 'tile-edit', 'aria-label': 'Drawing on the tilemap changes', onchange: (e) => { app.opts.tileEdit = e.target.value; app.emit('settings'); } },
    h('option', { value: 'everywhere', selected: app.opts.tileEdit !== 'here' }, 'Drawing changes the tile everywhere'),
    h('option', { value: 'here', selected: app.opts.tileEdit === 'here' }, 'Drawing makes a new tile there'));
  p.append(
    h('div', { class: 'tilemap-head' }, h('strong', {}, ts.name), h('span', { class: 'hint' }, ` ${ts.tileW} × ${ts.tileH} · ${ts.tiles.length - 1} tile${ts.tiles.length === 2 ? '' : 's'}`)),
    grid,
    h('p', { class: 'hint tileset-note' }, ts.tiles.length > 1
      ? 'Pick a tile and place it with the Tile Brush (K); right-click places the empty tile. Draw on the layer with any tool to change tiles.'
      : 'No tiles yet: draw on this layer with any tool, and each new tile-sized part becomes a tile.'),
    mode,
    h('div', { class: 'forge-actions' },
      h('button', { class: 'small', onclick: () => run('tool', 'tile') }, 'Tile Brush (K)'),
      h('button', { class: 'small', onclick: () => run('removeUnusedTiles') }, 'Remove Unused'),
      h('button', { class: 'small', onclick: () => run('tilesetToSprite') }, 'Tiles → New Sprite')),
  );
}
