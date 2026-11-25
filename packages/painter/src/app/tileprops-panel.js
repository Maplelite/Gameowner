// The Tile Properties panel: what each tile does on a KichiCreator map. Pick tiles on the
// picture (click, drag, Shift to add), then set collision, height, ramps, walls, the tile
// above (doors and windows two tiles tall), glow and autotile edges. Kept with the sprite
// (sprite.meta.tiles) and sent with Export as Tileset.
import { app, changed } from './state.js';
import { h, $ } from './ui.js';
import { requestRender } from './canvasview.js';
import { TILE_FLAGS } from '../kichi/rows.js';

let sel = new Set([1]);
let view = null;

const tilesOf = (s) => (s.meta.tiles ||= {});
const cellOf = (s) => Math.max(1, s.gridSize?.w || 32);

export function buildTilePropsPanel() {
  const p = $('#tileprops-panel');
  if (!p) return;
  p.innerHTML = '';
  const d = app.doc;
  if (!d) { p.append(h('p', { class: 'hint' }, 'Open a tileset to set what its tiles do.')); return; }
  const s = d.sprite, cell = cellOf(s);
  const cols = Math.floor(s.width / cell), rows = Math.floor(s.height / cell), count = cols * rows;
  sel = new Set([...sel].filter((id) => id >= 1 && id <= count));
  if (!sel.size) sel.add(1);
  const size = h('input', { type: 'number', class: 'num', min: 8, max: 256, value: cell, 'data-tp': 'cell', title: 'The tile size: the sprite’s grid',
    onchange: (e) => { const v = Math.max(8, Math.min(256, Number(e.target.value) | 0)); d.change('Tile Size', () => { s.gridSize = { w: v, h: v }; }); changed(); } });
  const show = h('label', { class: 'opt check', title: 'Mark the tiles’ settings on the canvas' },
    h('input', { type: 'checkbox', checked: !!app.view.tileFlags, 'data-tp': 'overlay', onchange: (e) => { app.view.tileFlags = e.target.checked; app.emit('settings'); requestRender(); } }), 'Show on canvas');
  const canvas = h('canvas', { class: 'tileset-view tp-view', 'aria-label': 'Tiles: click, drag or Shift-click to pick' });
  p.append(
    h('div', { class: 'tileset-row' }, h('label', { class: 'opt' }, 'Tile', size, 'px'), show),
    s.width % cell || s.height % cell ? h('p', { class: 'hint warn-text' }, `The sprite (${s.width} × ${s.height}) is not a whole number of ${cell}-pixel tiles.`) : null,
    h('div', { class: 'tileset-wrap' }, canvas),
    form(d, count),
  );
  draw(canvas, s, cell);
  pickOn(canvas, s, cell, cols, rows);
}

function form(d, count) {
  const s = d.sprite;
  const ids = [...sel].sort((a, b) => a - b);
  const t = { ...TILE_FLAGS, ...(tilesOf(s)[ids[0]] || {}) };
  const set = (patch) => {
    d.change('Tile Settings', () => {
      const all = tilesOf(s);
      for (const id of ids) {
        const next = { ...(all[id] || {}), ...patch };
        // Keep only what differs from the defaults.
        for (const k of Object.keys(next)) if (JSON.stringify(next[k]) === JSON.stringify(TILE_FLAGS[k]) || next[k] === '' || next[k] === undefined) delete next[k];
        if (Object.keys(next).length) all[id] = next; else delete all[id];
      }
    });
    changed();
  };
  const idOrNull = (v) => { const n = Number(v); return v === '' || !Number.isFinite(n) || n < 1 || n > count ? null : n | 0; };
  const check = (key, label, title) => h('label', { class: 'opt check', title }, h('input', { type: 'checkbox', checked: !!t[key], 'data-tp': key, onchange: (e) => set({ [key]: e.target.checked }) }), label);
  const num = (key, label, attrs, parse, title) => h('label', { class: 'tp-field', title }, h('span', {}, label),
    h('input', { type: 'number', class: 'num', value: t[key] ?? '', 'data-tp': key, ...attrs, onchange: (e) => set({ [key]: parse(e.target.value) }) }));
  return h('div', { class: 'tp-form' },
    h('div', { class: 'tp-title' }, ids.length > 1 ? `${ids.length} tiles: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? '…' : ''}` : `Tile ${ids[0]}`),
    h('label', { class: 'tp-field' }, h('span', {}, 'Name'), h('input', { value: t.name || '', 'data-tp': 'name', onchange: (e) => set({ name: e.target.value.trim() }) })),
    h('div', { class: 'tp-checks' },
      check('solid', 'Solid', 'Blocks walking: water, walls, cliffs, holes'),
      check('ramp', 'Ramp', 'Slopes from its height to the ground next to it')),
    num('height', 'Height (0–255, blank: none)', { min: 0, max: 255 }, (v) => (v === '' ? null : Math.max(0, Math.min(255, Number(v) | 0))), 'The ground height painting this tile sets'),
    num('emissive', 'Glow (0–4)', { min: 0, max: 4, step: 0.5 }, (v) => Math.max(0, Math.min(4, Number(v) || 0)), 'How strongly its bright pixels glow: lava, windows, water glints'),
    num('above', 'Tile above (number)', { min: 1, max: count }, idOrNull, 'A door or window two tiles tall: the tile drawn above this one on a wall'),
    num('wall', 'Wall face under it (number)', { min: 1, max: count }, idOrNull, 'The wall drawn under this tile when it is raised'),
    h('details', { class: 'tp-adv' }, h('summary', {}, 'Advanced'),
      num('autotile_border', 'Autotile edge tile', { min: 1, max: count }, idOrNull, 'Painting this tile puts that tile on neighbours listed below'),
      h('label', { class: 'tp-field', title: 'Tile numbers, separated by commas' }, h('span', {}, 'On neighbours that are'),
        h('input', { value: (t.autotile_over || []).join(', '), 'data-tp': 'autotile_over', onchange: (e) => set({ autotile_over: e.target.value.split(/[\s,]+/).map(Number).filter((n) => n >= 1 && n <= count) }) })),
      h('label', { class: 'opt check', title: 'The wall face for raised tiles that name none' },
        h('input', { type: 'checkbox', checked: s.meta.tiles?.wall_tile === ids[0], 'data-tp': 'wall_tile', onchange: (e) => { d.change('Default Wall', () => { if (e.target.checked) tilesOf(s).wall_tile = ids[0]; else delete tilesOf(s).wall_tile; }); changed(); } }),
        'This is the default wall face')),
    h('button', { class: 'small', onclick: () => { d.change('Clear Tile Settings', () => { for (const id of ids) delete tilesOf(s)[id]; }); changed(); } }, ids.length > 1 ? 'Clear these tiles' : 'Clear this tile'),
  );
}

function draw(canvas, s, cell) {
  const img = s.renderFrame(app.doc.frame);
  const src = document.createElement('canvas');
  src.width = img.width; src.height = img.height;
  src.getContext('2d').putImageData(new ImageData(img.toRGBA(), img.width, img.height), 0, 0);
  const width = Math.max(120, canvas.parentElement.clientWidth || 220);
  const fit = Math.min(Math.max(1, Math.floor(width / img.width)), width / img.width);
  canvas.width = Math.round(img.width * fit);
  canvas.height = Math.round(img.height * fit);
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(src, 0, 0, canvas.width, canvas.height);
  drawFlags(g, s, cell, fit, true);
  view = { fit };
}

// Marks for the tiles' settings: used on the panel's picture and on the main canvas.
export function drawFlags(g, s, cell, scale, withSelection = false) {
  const cols = Math.floor(s.width / cell);
  const tiles = s.meta?.tiles || {};
  const k = cell * scale;
  g.save();
  g.font = `bold ${Math.max(8, Math.min(14, k / 3))}px system-ui, sans-serif`;
  g.textBaseline = 'top';
  for (const [key, f] of Object.entries(tiles)) {
    const id = Number(key);
    if (!Number.isFinite(id)) continue;
    const x = ((id - 1) % cols) * k, y = Math.floor((id - 1) / cols) * k;
    if (f.solid) { g.fillStyle = 'rgba(230,40,40,0.32)'; g.fillRect(x, y, k, k); }
    const marks = [f.height != null ? `H${f.height}` : '', f.ramp ? '◢' : '', f.above ? '↑' : '', f.emissive ? '✦' : '', f.wall ? 'W' : '', f.autotile_border ? 'A' : ''].filter(Boolean).join(' ');
    if (marks && k >= 14) {
      g.fillStyle = 'rgba(0,0,0,0.65)';
      g.fillRect(x + 1, y + 1, Math.min(k - 2, g.measureText(marks).width + 4), Math.max(9, k / 3) + 2);
      g.fillStyle = '#fff';
      g.fillText(marks, x + 3, y + 2);
    }
  }
  if (withSelection) {
    g.strokeStyle = '#7fa8ff';
    g.lineWidth = 2;
    for (const id of sel) g.strokeRect(((id - 1) % cols) * k + 1, Math.floor((id - 1) / cols) * k + 1, k - 2, k - 2);
  }
  g.restore();
}

function pickOn(canvas, s, cell, cols, rows) {
  canvas.addEventListener('pointerdown', (e) => {
    if (!view) return;
    const at = (ev) => {
      const r = canvas.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * canvas.width / view.fit, y = ((ev.clientY - r.top) / r.height) * canvas.height / view.fit;
      return [Math.max(0, Math.min(cols - 1, Math.floor(x / cell))), Math.max(0, Math.min(rows - 1, Math.floor(y / cell)))];
    };
    const [c0, r0] = at(e);
    const base = e.shiftKey ? new Set(sel) : new Set();
    const upd = (ev) => {
      const [c1, r1] = at(ev);
      sel = new Set(base);
      for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) sel.add(r * cols + c + 1);
      draw(canvas, s, cell);
    };
    upd(e);
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = upd;
    canvas.onpointerup = () => { canvas.onpointermove = null; buildTilePropsPanel(); };
  });
}

export const selectedTiles = () => [...sel];
