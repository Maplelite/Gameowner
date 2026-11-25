// Side panels and bars: toolbar, tool options, colour picker, palette, preview,
// timeline (layers, frames, tags) and document tabs.
import { app, changed, setDoc } from './state.js';
import { h, $, dialog, icon, contextMenu } from './ui.js';
import { TOOLS, requestRender, commitFloating, updateCursor } from './canvasview.js';
import { rgba, red, green, blue, alpha, toHex, fromHex, rgbToHsv, hsvToRgb } from '../core/color.js';
import { BLEND_MODES, BLEND_LABELS } from '../core/blend.js';
import { INKS } from '../core/draw.js';
import { PALETTE_PRESETS } from '../io/palette.js';
import { run } from './commands.js';
import { displayRows, placeOf, childIndices } from '../core/layertree.js';
import { sliceKey } from '../core/slices.js';

// ---- Toolbar -----------------------------------------------------------------

const TOOL_ICONS = {
  'rect-marquee': 'marquee-2', 'ellipse-marquee': 'circle-dashed', lasso: 'lasso', 'magic-wand': 'wand', pencil: 'pencil',
  spray: 'spray', eraser: 'eraser', eyedropper: 'color-picker', zoom: 'zoom-in', hand: 'hand-stop', move: 'arrows-move',
  bucket: 'bucket-droplet', gradient: 'square-half', line: 'line', rect: 'square', 'filled-rect': 'square-filled',
  ellipse: 'circle', 'filled-ellipse': 'circle-filled', contour: 'polygon', text: 'typography', tile: 'grid-pattern', slice: 'slice',
};

// Tools that share a button, like Aseprite: the button shows the last one used, and a
// right-click or a long press opens the others.
export const TOOL_GROUPS = [
  ['rect-marquee', 'ellipse-marquee'], ['lasso'], ['magic-wand'], null,
  ['pencil'], ['spray'], ['eraser'], ['eyedropper'], null,
  ['zoom'], ['hand'], ['move'], ['slice'], null,
  ['bucket', 'gradient'], ['line'], ['rect', 'filled-rect'], ['ellipse', 'filled-ellipse'], ['contour'], ['text'], null,
  ['tile'],
];
const groupShown = new Map(); // group index -> tool shown on its button

export function buildToolbar() {
  const bar = $('#toolbar');
  bar.innerHTML = '';
  const grid = h('div', { class: 'tool-grid', role: 'toolbar', 'aria-label': 'Tools' });
  TOOL_GROUPS.forEach((tools, gi) => {
    if (!tools) { grid.append(h('div', { class: 'tool-sep', role: 'separator' })); return; }
    const shown = tools.includes(app.tool) ? app.tool : groupShown.get(gi) || tools[0];
    const t = TOOLS[shown];
    const others = tools.length > 1 ? ` — right-click for ${tools.filter((x) => x !== shown).map((x) => TOOLS[x].label).join(', ')}` : '';
    const btn = h('button', {
      class: 'tool' + (tools.length > 1 ? ' has-more' : ''), 'data-tool': shown, 'data-group': gi,
      title: `${t.label} (${t.key})${others}`, 'aria-label': t.label,
      onclick: () => selectTool(shown),
      oncontextmenu: (e) => { e.preventDefault(); if (tools.length > 1) openFlyout(btn, tools, gi); },
    }, icon(TOOL_ICONS[shown]));
    if (tools.length > 1) {
      let timer = 0;
      btn.addEventListener('pointerdown', (e) => { if (e.button === 0) timer = setTimeout(() => openFlyout(btn, tools, gi), 400); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, () => clearTimeout(timer));
    }
    grid.append(btn);
  });
  bar.append(grid);
  syncToolbar();
}

let flyout = null;
function closeFlyout() { flyout?.remove(); flyout = null; }

function openFlyout(btn, tools, gi) {
  closeFlyout();
  const r = btn.getBoundingClientRect();
  flyout = h('div', { class: 'tool-flyout', role: 'menu' }, tools.map((id) => h('button', {
    class: 'menu-item' + (id === app.tool ? ' current' : ''), role: 'menuitem', 'data-tool': id,
    onclick: () => { groupShown.set(gi, id); closeFlyout(); selectTool(id); },
  }, h('span', { class: 'fly-label' }, icon(TOOL_ICONS[id]), TOOLS[id].label), h('span', { class: 'kbd' }, TOOLS[id].key))));
  document.body.append(flyout);
  const fr = flyout.getBoundingClientRect();
  const left = r.right + fr.width + 4 <= window.innerWidth ? r.right + 2 : Math.max(0, r.left - fr.width - 2);
  flyout.style.left = `${left}px`;
  flyout.style.top = `${Math.max(0, Math.min(r.top, window.innerHeight - fr.height - 4))}px`;
  setTimeout(() => {
    const off = (e) => { if (!flyout?.contains(e.target)) { closeFlyout(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  });
  flyout.querySelector('button')?.focus();
  flyout.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeFlyout(); btn.focus(); } });
}

export function selectTool(id) {
  if (app.doc?.floating && id !== 'move') commitFloating(app.doc);
  app.tool = id;
  syncToolbar();
  buildContextBar();
  updateCursor();
  app.emit('settings');
}

function syncToolbar() {
  const gi = TOOL_GROUPS.findIndex((g) => g && g.includes(app.tool));
  if (gi >= 0) groupShown.set(gi, app.tool);
  const btn = document.querySelector(`#toolbar .tool[data-group="${gi}"]`);
  if (btn && btn.dataset.tool !== app.tool) { buildToolbar(); return; }
  for (const b of document.querySelectorAll('#toolbar .tool')) b.classList.toggle('active', b.dataset.tool === app.tool);
}

// ---- Context bar (tool options) ------------------------------------------------

function optSelect(label, key, options, onChange) {
  return h('label', { class: 'opt' }, label,
    h('select', {
      'data-opt': key,
      onchange: (e) => { const v = e.target.value; app.opts[key] = /^\d+$/.test(v) ? Number(v) : v; onChange?.(); app.emit('settings'); requestRender(); },
    }, options.map(([v, l]) => h('option', { value: v, selected: String(app.opts[key]) === String(v) }, l))));
}

function optNumber(label, key, min, max, title) {
  return h('label', { class: 'opt', title }, label,
    h('input', {
      type: 'number', min, max, value: app.opts[key], 'data-opt': key, class: 'num',
      oninput: (e) => { const v = Math.max(min, Math.min(max, Number(e.target.value) || min)); app.opts[key] = v; app.emit('settings'); requestRender(); },
    }));
}

function optCheck(label, key, title) {
  return h('label', { class: 'opt check', title },
    h('input', { type: 'checkbox', checked: !!app.opts[key], 'data-opt': key, onchange: (e) => { app.opts[key] = e.target.checked; app.emit('settings'); requestRender(); } }),
    label);
}

export function buildContextBar() {
  const bar = $('#contextbar');
  bar.innerHTML = '';
  const t = app.tool;
  const g = TOOLS[t]?.group;
  bar.append(h('span', { class: 'ctx-title' }, TOOLS[t]?.label || ''));
  const brushTools = ['pencil', 'eraser', 'line', 'rect', 'ellipse'];
  if (brushTools.includes(t)) {
    const types = [['square', 'Square'], ['round', 'Round']];
    if (app.opts.customBrush) types.push(['custom', 'Custom']);
    bar.append(optSelect('Brush', 'brushType', types, buildContextBar));
    if (app.opts.brushType !== 'custom') bar.append(optNumber('Size', 'brushSize', 1, 64, 'Brush size (+ / −)'));
  }
  if (g === 'paint' || g === 'shape' || g === 'fill' || t === 'text') {
    if (t !== 'eraser') bar.append(optSelect('Ink', 'ink', INKS.map((i) => [i, { simple: 'Simple', 'alpha-compositing': 'Alpha Compositing', 'lock-alpha': 'Lock Alpha', shading: 'Shading' }[i]])));
    if (t === 'pencil' || t === 'eraser') bar.append(optCheck('Pixel-perfect', 'pixelPerfect', 'Remove the corner pixels of L-shaped steps'));
    bar.append(optCheck('Wrap', 'wrap', 'Seamless tiles: strokes that leave one edge continue at the other'));
    bar.append(optCheck('Mirror ↔', 'symmetryH', 'Horizontal symmetry: mirror across the vertical centre line'));
    bar.append(optCheck('Mirror ↕', 'symmetryV', 'Vertical symmetry: mirror across the horizontal centre line'));
  }
  if (t === 'spray') {
    bar.append(optNumber('Radius', 'sprayRadius', 1, 64));
    bar.append(optNumber('Density', 'sprayDensity', 1, 100));
  }
  if (t === 'bucket' || t === 'magic-wand') {
    bar.append(optNumber('Tolerance', 'tolerance', 0, 255, 'How different a colour can be and still be filled (0–255)'));
    bar.append(optSelect('Fill', 'contiguous', [['true', 'Contiguous'], ['false', 'All matching pixels']], null));
    const sel = bar.querySelector('[data-opt=contiguous]');
    sel.value = String(app.opts.contiguous);
    sel.onchange = (e) => { app.opts.contiguous = e.target.value === 'true'; app.emit('settings'); };
  }
  const onTilemap = app.doc?.layer?.type === 'tilemap';
  if (t === 'tile') {
    bar.append(h('span', { class: 'hint' }, onTilemap
      ? `Places tile ${app.tileIndex} from this layer’s tileset (Tileset panel). Left: place · Right: empty`
      : 'Paints on the tile grid from the Tileset panel. Left: paint · Right: erase'),
    h('button', { class: 'small', onclick: () => run('togglePanel', 'tileset') }, 'Tileset panel'));
  }
  if (onTilemap && (g === 'paint' || g === 'shape' || g === 'fill' || t === 'text')) {
    bar.append(optSelect('Tiles', 'tileEdit', [['everywhere', 'Change everywhere'], ['here', 'New tile here']]));
  }
  if (t === 'slice') {
    const doc = app.doc, sl = doc?.sprite.slices.find((x) => x.id === doc.slice);
    if (sl) {
      const k = sliceKey(sl, doc.frame);
      bar.append(h('span', { class: 'ctx-slice' }, h('strong', {}, sl.name), ` ${k.x}, ${k.y} · ${k.w} × ${k.h}`),
        h('button', { class: 'small', onclick: () => run('sliceProperties', sl.id) }, 'Properties…'),
        h('button', { class: 'small', onclick: () => run('deleteSlice', sl.id) }, 'Delete'));
    } else bar.append(h('span', { class: 'hint' }, 'Drag to make a slice · click one to choose it, drag it or its handles · double-click for its properties'));
    bar.append(h('button', { class: 'small', onclick: () => run('slicesDialog') }, `All Slices (${doc?.sprite.slices.length || 0})…`));
  }
  if (t === 'gradient') bar.append(optSelect('Dither', 'ditherMatrix', [[2, 'Bayer 2×2'], [4, 'Bayer 4×4'], [8, 'Bayer 8×8']]));
  if (g === 'select') {
    bar.append(optSelect('Mode', 'selMode', [['replace', 'Replace'], ['add', 'Add (Shift)'], ['subtract', 'Subtract (Alt)'], ['intersect', 'Intersect (Shift+Alt)']]));
  }
  if (t === 'eyedropper' || t === 'magic-wand') bar.append(optSelect('Sample', 'eyedropperSample', [['merged', 'All layers'], ['layer', 'Current layer']]));
  if (t === 'text') {
    bar.append(optNumber('Size', 'fontSize', 4, 128));
    bar.append(optSelect('Font', 'fontFamily', [['monospace', 'Monospace'], ['sans-serif', 'Sans-serif'], ['serif', 'Serif']]));
  }
  if ((t === 'move' || g === 'select') && app.doc?.floating) {
    const num = (key, label, title) => h('label', { class: 'opt', title }, label,
      h('input', { type: 'number', class: 'num', 'data-float': key, onchange: (e) => run('setFloating', { [key]: Number(e.target.value) }) }));
    bar.append(h('span', { class: 'ctx-sep' }),
      num('x', 'X', 'Left edge'), num('y', 'Y', 'Top edge'), num('w', 'W', 'Width'), num('h', 'H', 'Height'), num('angle', '∠', 'Angle in degrees'),
      h('label', { class: 'opt', title: 'RotSprite keeps pixel-art lines whole when turned; Nearest is faster and blockier' }, 'Rotation',
        h('select', { 'data-float': 'algo', onchange: (e) => run('setFloating', { algo: e.target.value }) },
          h('option', { value: 'rotsprite', selected: (app.doc.floating.algo || 'rotsprite') === 'rotsprite' }, 'RotSprite'),
          h('option', { value: 'nearest', selected: app.doc.floating.algo === 'nearest' }, 'Nearest'))),
      h('button', { class: 'small icon-btn', title: 'Flip horizontally (Shift+H)', onclick: () => run('flipH') }, '⇋'),
      h('button', { class: 'small icon-btn', title: 'Flip vertically (Shift+V)', onclick: () => run('flipV') }, '⇵'),
      h('button', { class: 'small', title: 'Rotate 90° clockwise', onclick: () => run('rotateSel', 90) }, '90°'),
      h('button', { class: 'small primary', onclick: () => run('commitFloating') }, 'Drop (Enter)'),
      h('button', { class: 'small', onclick: () => run('cancel') }, 'Cancel (Esc)'));
    syncFloatingFields();
  }
}

export function syncFloatingFields() {
  const f = app.doc?.floating;
  if (!f) return;
  const bar = $('#contextbar');
  if (!bar.querySelector('[data-float]')) { buildContextBar(); if (!bar.querySelector('[data-float]')) return; }
  for (const [k, v] of Object.entries({ x: f.x, y: f.y, w: f.w, h: f.h, angle: f.angle })) {
    if (k === 'algo') continue;
    const el = bar.querySelector(`[data-float="${k}"]`);
    if (el && document.activeElement !== el) el.value = String(Math.round(v * 10) / 10);
  }
}

// ---- Colour picker -------------------------------------------------------------

let editing = 'fg';
let hsv = { h: 0, s: 0, v: 0 };
let alphaVal = 255;

export function buildColorPanel() {
  const p = $('#color-panel');
  p.innerHTML = '';
  const fg = h('button', { class: 'swatch-big fg', title: 'Foreground colour (left click)', onclick: () => { editing = 'fg'; syncColor(); } });
  const bg = h('button', { class: 'swatch-big bg', title: 'Background colour (right click)', onclick: () => { editing = 'bg'; syncColor(); } });
  const swap = h('button', { class: 'small swap icon-btn', title: 'Swap colours (X)', 'aria-label': 'Swap colours', onclick: () => run('swapColors') }, icon('arrows-exchange'));
  const sv = h('canvas', { class: 'sv', width: 180, height: 120 });
  const hue = h('canvas', { class: 'hue', width: 180, height: 12 });
  const alp = h('canvas', { class: 'alpha', width: 180, height: 12 });
  const hex = h('input', { class: 'hex', 'aria-label': 'Hex colour', spellcheck: 'false', maxlength: 9 });
  const nums = ['R', 'G', 'B', 'A'].map((c) => h('input', { type: 'number', min: 0, max: 255, class: 'num', 'aria-label': c, 'data-ch': c }));
  p.append(
    h('div', { class: 'color-top' }, h('div', { class: 'swatches' }, fg, bg, swap), h('div', { class: 'hex-row' }, hex)),
    sv, hue, alp,
    h('div', { class: 'rgba-row' }, nums.map((n, i) => h('label', {}, ['R', 'G', 'B', 'A'][i], n))),
  );
  const drag = (el, fn) => {
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const r = el.getBoundingClientRect();
        fn(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)));
        commitPicker();
      };
      move(e);
      el.onpointermove = move;
      el.onpointerup = () => { el.onpointermove = null; };
    });
  };
  drag(sv, (x, y) => { hsv.s = x; hsv.v = 1 - y; });
  drag(hue, (x) => { hsv.h = x * 359.9; });
  drag(alp, (x) => { alphaVal = Math.round(x * 255); });
  hex.addEventListener('change', () => {
    const c = fromHex(hex.value);
    if (c === null) { syncColor(); return; }
    setEditing(c);
  });
  nums.forEach((n) => n.addEventListener('change', () => {
    const v = nums.map((x) => Math.max(0, Math.min(255, Number(x.value) || 0)));
    setEditing(rgba(v[0], v[1], v[2], v[3]));
  }));
  syncColor();
}

function setEditing(c) {
  app[editing] = c >>> 0;
  app.emit('colors');
}

function commitPicker() {
  const { r, g, b } = hsvToRgb(hsv.h, hsv.s, hsv.v);
  app[editing] = rgba(r, g, b, alphaVal);
  app.emit('colors', true);
}

export function syncColor(fromPicker = false) {
  const p = $('#color-panel');
  if (!p.firstChild) return;
  const cur = app[editing];
  const fg = p.querySelector('.fg'), bg = p.querySelector('.bg');
  const css = (c) => `rgba(${red(c)},${green(c)},${blue(c)},${alpha(c) / 255})`;
  fg.style.setProperty('--c', css(app.fg));
  bg.style.setProperty('--c', css(app.bg));
  fg.classList.toggle('editing', editing === 'fg');
  bg.classList.toggle('editing', editing === 'bg');
  if (!fromPicker) {
    const v = rgbToHsv(red(cur), green(cur), blue(cur));
    if (v.s > 0 && v.v > 0) hsv.h = v.h;
    hsv.s = v.s; hsv.v = v.v;
    alphaVal = alpha(cur);
  }
  p.querySelector('.hex').value = toHex(cur, alpha(cur) < 255).slice(1);
  const nums = p.querySelectorAll('.rgba-row input');
  [red(cur), green(cur), blue(cur), alpha(cur)].forEach((v, i) => { nums[i].value = v; });
  // Paint picker canvases.
  const sv = p.querySelector('.sv'), g = sv.getContext('2d');
  const base = hsvToRgb(hsv.h, 1, 1);
  g.fillStyle = `rgb(${base.r},${base.g},${base.b})`;
  g.fillRect(0, 0, sv.width, sv.height);
  let grad = g.createLinearGradient(0, 0, sv.width, 0);
  grad.addColorStop(0, '#fff'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, sv.width, sv.height);
  grad = g.createLinearGradient(0, 0, 0, sv.height);
  grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, '#000');
  g.fillStyle = grad; g.fillRect(0, 0, sv.width, sv.height);
  const mx = hsv.s * sv.width, my = (1 - hsv.v) * sv.height;
  g.strokeStyle = hsv.v > 0.5 ? '#000' : '#fff';
  g.beginPath(); g.arc(mx, my, 4, 0, Math.PI * 2); g.stroke();
  const hue = p.querySelector('.hue'), hg = hue.getContext('2d');
  grad = hg.createLinearGradient(0, 0, hue.width, 0);
  for (let i = 0; i <= 6; i++) { const c = hsvToRgb(i * 60, 1, 1); grad.addColorStop(i / 6, `rgb(${c.r},${c.g},${c.b})`); }
  hg.fillStyle = grad; hg.fillRect(0, 0, hue.width, hue.height);
  hg.fillStyle = '#fff'; hg.fillRect((hsv.h / 360) * hue.width - 1, 0, 2, hue.height);
  const al = p.querySelector('.alpha'), ag = al.getContext('2d');
  for (let x = 0; x < al.width; x += 6) for (let y = 0; y < al.height; y += 6) { ag.fillStyle = (x + y) % 12 ? '#bbb' : '#eee'; ag.fillRect(x, y, 6, 6); }
  grad = ag.createLinearGradient(0, 0, al.width, 0);
  grad.addColorStop(0, `rgba(${red(cur)},${green(cur)},${blue(cur)},0)`); grad.addColorStop(1, `rgb(${red(cur)},${green(cur)},${blue(cur)})`);
  ag.fillStyle = grad; ag.fillRect(0, 0, al.width, al.height);
  ag.fillStyle = '#000'; ag.fillRect((alphaVal / 255) * al.width - 1, 0, 2, al.height);
  syncPalette();
}

// ---- Palette -------------------------------------------------------------------

let paletteSel = -1;

export function buildPalettePanel() {
  const p = $('#palette-panel');
  p.innerHTML = '';
  const presets = h('select', { 'aria-label': 'Palette preset', onchange: (e) => { if (e.target.value) run('loadPreset', e.target.value); e.target.value = ''; } },
    h('option', { value: '' }, 'Presets…'), Object.keys(PALETTE_PRESETS).map((k) => h('option', { value: k }, k)));
  p.append(
    h('div', { class: 'panel-head' },
      h('div', { class: 'panel-tools' },
        h('button', { class: 'small icon-btn', title: 'Add the foreground colour', 'aria-label': 'Add colour', onclick: () => run('paletteAdd') }, icon('plus')),
        h('button', { class: 'small icon-btn', title: 'Remove the selected colour', 'aria-label': 'Remove colour', onclick: () => run('paletteRemove', paletteSel) }, icon('minus')),
        h('button', { class: 'small', title: 'Palette options', 'aria-label': 'Palette options', onclick: (e) => paletteMenu(e.currentTarget) }, '⋯'),
        h('button', { class: 'small', title: 'Make a hue-shifted colour ramp from the foreground colour', onclick: () => run('makeRamp') }, 'Ramp'),
        h('button', { class: 'small', title: 'Import a .gpl or .hex palette', onclick: () => run('paletteImport') }, 'Import'),
        h('button', { class: 'small', title: 'Export the palette', onclick: () => run('paletteExport') }, 'Export'),
        presets)),
    h('div', { class: 'palette-grid', id: 'palette-grid' }),
  );
  syncPalette();
}

export function syncPalette() {
  const grid = $('#palette-grid');
  if (!grid) return;
  const pal = app.doc?.sprite.palette || [];
  grid.innerHTML = '';
  pal.forEach((c, i) => {
    const sw = h('button', {
      class: 'pal' + (i === paletteSel ? ' sel' : '') + (c === app.fg ? ' is-fg' : '') + (c === app.bg ? ' is-bg' : ''),
      title: app.doc.sprite.colorMode === 'indexed' && i === app.doc.sprite.transparentIndex
        ? `${i}: transparent (indexed colour: this entry stands for no colour) — drag: move`
        : `${i}: ${toHex(c, alpha(c) < 255)} — click: foreground · right-click: background · double-click: edit · drag: move`,
      'data-index': i,
      style: { '--c': `rgba(${red(c)},${green(c)},${blue(c)},${alpha(c) / 255})` },
      onclick: () => { paletteSel = i; app.fg = c; app.emit('colors'); },
      oncontextmenu: (e) => { e.preventDefault(); paletteSel = i; app.bg = c; app.emit('colors'); },
      ondblclick: () => run('paletteEdit', i),
    });
    dragSwatch(sw, i, grid);
    grid.append(sw);
  });
}

export const selectedPaletteIndex = () => paletteSel;

// Drag a swatch onto another to move it there.
function dragSwatch(sw, from, grid) {
  sw.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY;
    let on = false, target = -1;
    const move = (ev) => {
      if (!on && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      on = true;
      document.body.classList.add('tl-dragging');
      for (const el of grid.children) el.classList.remove('drop-before');
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.pal');
      target = over && grid.contains(over) ? Number(over.dataset.index) : -1;
      if (target >= 0 && target !== from) over.classList.add('drop-before');
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('tl-dragging');
      if (!on) return;
      const swallow = (ce) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (target >= 0 && target !== from) { paletteSel = target; run('paletteMove', from, target); }
      else syncPalette();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}

function paletteMenu(btn) {
  const r = btn.getBoundingClientRect();
  const has = paletteSel >= 0 && paletteSel < (app.doc?.sprite.palette.length || 0);
  contextMenu(r.left, r.bottom + 2, [
    ['Edit Selected Colour…', () => run('paletteEdit', paletteSel), { disabled: !has }],
    ['Insert Foreground Colour After', () => run('paletteInsert', has ? paletteSel + 1 : null)],
    ['Delete Selected Colour', () => run('paletteRemove', paletteSel), { disabled: !has }],
    '-',
    ['Sort by Hue', () => run('paletteSort', 'hue')],
    ['Sort by Lightness', () => run('paletteSort', 'lightness')],
    ['Sort by Saturation', () => run('paletteSort', 'saturation')],
    ['Reverse', () => run('paletteSort', 'reverse')],
    '-',
    ['Add Colours Used in the Sprite', () => run('paletteFromSprite')],
    ['Remove Unused Colours', () => run('paletteRemoveUnused')],
    '-',
    ['New Colour Ramp…', () => run('makeRamp')],
    ['Import…', () => run('paletteImport')],
    ['Export…', () => run('paletteExport')],
  ]);
}

// ---- Preview panel ---------------------------------------------------------------

let previewTimer = 0, previewFrame = 0, previewPlaying = true;

export function buildPreview() {
  const p = $('#preview-panel');
  p.innerHTML = '';
  const c = h('canvas', { class: 'preview-canvas', width: 160, height: 120 });
  const btn = h('button', { class: 'small icon-btn', title: 'Play or pause the preview', 'aria-label': 'Play or pause the preview', onclick: () => { previewPlaying = !previewPlaying; btn.replaceChildren(icon(previewPlaying ? 'player-pause-filled' : 'player-play-filled')); } }, icon('player-pause-filled'));
  const tiledBtn = h('button', { class: 'small' + (app.view.previewTiled ? ' on' : ''), title: 'Show the frame repeated 3 × 3, to check that tiles join', 'aria-pressed': String(!!app.view.previewTiled),
    onclick: () => { app.view.previewTiled = !app.view.previewTiled; tiledBtn.classList.toggle('on', app.view.previewTiled); tiledBtn.setAttribute('aria-pressed', String(app.view.previewTiled)); app.emit('settings'); } }, 'Tiled');
  p.append(h('div', { class: 'panel-head' }, h('div', { class: 'panel-tools' }, btn, tiledBtn)), c);
  clearTimeout(previewTimer);
  const tick = () => {
    const doc = app.doc;
    let delay = 100;
    if (doc && c.offsetParent) {
      const order = doc.sprite.playOrder(activeTag(doc));
      if (!previewPlaying || doc.sprite.frames.length === 1) previewFrame = doc.frame;
      else previewFrame = order[(order.indexOf(previewFrame) + 1) % order.length] ?? order[0];
      drawPreview(c, doc, previewFrame);
      delay = doc.sprite.frames[previewFrame]?.duration || 100;
    }
    previewTimer = setTimeout(tick, Math.max(20, delay));
  };
  tick();
}

function drawPreview(c, doc, frame) {
  const s = doc.sprite;
  const g = c.getContext('2d');
  const W = c.clientWidth || 160, H = c.clientHeight || 120;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  g.imageSmoothingEnabled = false;
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--preview-bg').trim() || '#2b2b33';
  g.fillRect(0, 0, W, H);
  const z = Math.max(1, Math.floor(Math.min((W - 8) / s.width, (H - 8) / s.height))) || 1;
  const scale = Math.min(z, Math.min((W - 8) / s.width, (H - 8) / s.height)) || 1;
  const img = s.renderFrame(Math.min(frame, s.frames.length - 1));
  const tmp = document.createElement('canvas');
  tmp.width = s.width; tmp.height = s.height;
  tmp.getContext('2d').putImageData(new ImageData(img.toRGBA(), s.width, s.height), 0, 0);
  if (app.view.previewTiled) {
    const k = Math.max(1, Math.floor(Math.min((W - 8) / (s.width * 3), (H - 8) / (s.height * 3)))) || 1;
    const sc = Math.min(k, Math.min((W - 8) / (s.width * 3), (H - 8) / (s.height * 3))) || 1;
    const w = s.width * sc, hh = s.height * sc;
    const ox = Math.round((W - w * 3) / 2), oy = Math.round((H - hh * 3) / 2);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) g.drawImage(tmp, ox + x * w, oy + y * hh, w, hh);
    return;
  }
  const w = s.width * scale, hh = s.height * scale;
  g.drawImage(tmp, Math.round((W - w) / 2), Math.round((H - hh) / 2), w, hh);
}

export function activeTag(doc) {
  return doc.sprite.tags.find((t) => doc.frame >= t.from && doc.frame <= t.to) || null;
}

// ---- Timeline ----------------------------------------------------------------------

// A small timeline button: an icon, with an optional word beside it.
function ib(name, title, cmd, cls = '', text = '') {
  return h('button', { class: `small icon-btn ${cls}`.trim(), title, 'aria-label': title.replace(/ \(.*\)$/, ''), onclick: () => run(cmd) }, icon(name), text ? h('span', {}, text) : null);
}

export function buildTimeline() {
  const doc = app.doc;
  const tl = $('#timeline');
  tl.innerHTML = '';
  if (!doc) return;
  const s = doc.sprite;
  const ctrl = h('div', { class: 'tl-controls' },
    ib('player-skip-back', 'First frame (Home)', 'firstFrame'),
    ib('player-track-prev', 'Previous frame (Left)', 'prevFrame'),
    ib(doc.playing ? 'player-stop-filled' : 'player-play-filled', 'Play / stop (Enter)', 'play', 'play'),
    ib('player-track-next', 'Next frame (Right)', 'nextFrame'),
    ib('player-skip-forward', 'Last frame (End)', 'lastFrame'),
    h('span', { class: 'tl-sep' }),
    h('label', { class: 'opt check', title: 'Onion skin (F3)' },
      h('input', { type: 'checkbox', checked: app.view.onion, onchange: (e) => { app.view.onion = e.target.checked; app.emit('settings'); requestRender(); } }), 'Onion skin'),
    h('label', { class: 'opt', title: 'Frames shown before' }, '−', h('input', { type: 'number', class: 'num', min: 0, max: 8, value: app.view.onionBefore, oninput: (e) => { app.view.onionBefore = Math.max(0, Math.min(8, Number(e.target.value) || 0)); requestRender(); } })),
    h('label', { class: 'opt', title: 'Frames shown after' }, '+', h('input', { type: 'number', class: 'num', min: 0, max: 8, value: app.view.onionAfter, oninput: (e) => { app.view.onionAfter = Math.max(0, Math.min(8, Number(e.target.value) || 0)); requestRender(); } })),
    h('span', { class: 'tl-sep' }),
    ib('copy-plus', 'New frame (Alt+N)', 'newFrame', '', 'Frame'),
    ib('trash', 'Remove frame (Alt+C)', 'removeFrame', '', 'Frame'),
    ib('tag', 'New tag from the selected frames', 'newTag', '', 'Tag'),
    h('span', { class: 'tl-sep' }),
    ib('plus', 'New layer (Shift+N)', 'newLayer', '', 'Layer'),
    ib('trash', 'Delete layer', 'removeLayer', '', 'Layer'),
    ib('arrow-up', 'Move layer up', 'layerUp'),
    ib('arrow-down', 'Move layer down', 'layerDown'),
    ib('arrow-merge', 'Merge down', 'mergeDown', '', 'Merge'),
    h('span', { class: 'tl-info' }, `Frame ${doc.frame + 1}/${s.frames.length} · ${s.frames[doc.frame].duration} ms`),
  );
  const grid = h('div', { class: 'tl-grid' + (app.view.thumbnails ? ' thumbs' : ''), style: { '--frames': s.frames.length } });
  // Tag row
  const tagRow = h('div', { class: 'tl-row tl-tags' }, h('div', { class: 'tl-head' }, 'Tags'));
  const tagCells = h('div', { class: 'tl-cells' });
  const lanes = [];
  for (const t of s.tags) {
    let lane = lanes.findIndex((end) => end < t.from);
    if (lane < 0) { lane = lanes.length; lanes.push(-1); }
    lanes[lane] = t.to;
    tagCells.append(h('button', {
      class: 'tag', title: `${t.name}: frames ${t.from + 1}–${t.to + 1}, ${t.direction}. Double-click to edit.`,
      style: { gridColumn: `${t.from + 1} / ${t.to + 2}`, gridRow: lane + 1, '--c': toHex(t.color ?? rgba(0, 0, 0)) },
      onclick: () => { doc.frame = t.from; doc.frameRange = [t.from, t.to]; changed(); },
      ondblclick: () => run('tagProperties', s.tags.indexOf(t)),
    }, `${t.name} ${{ forward: '→', reverse: '←', pingpong: '↔', 'pingpong-reverse': '↔' }[t.direction]}`));
  }
  tagRow.append(tagCells);
  grid.append(tagRow);
  // Frame header row
  const head = h('div', { class: 'tl-row tl-frames' }, h('div', { class: 'tl-head' }, 'Layers'));
  const fcells = h('div', { class: 'tl-cells' });
  const range = doc.frameRange;
  s.frames.forEach((f, i) => {
    const btn = h('button', {
      class: 'frame-head' + (i === doc.frame ? ' current' : '') + (range && i >= range[0] && i <= range[1] ? ' in-range' : ''),
      title: `Frame ${i + 1}: ${f.duration} ms. Drag to move, Shift-click to select a range, double-click for properties, right-click for more.`,
      'data-frame': i,
      onclick: (e) => {
        if (e.shiftKey) { const a = doc.frameRange ? doc.frameRange[0] : doc.frame; doc.frameRange = [Math.min(a, i), Math.max(a, i)]; }
        else doc.frameRange = null;
        commitFloating(doc);
        doc.frame = i; changed();
      },
      ondblclick: () => run('frameProperties'),
      oncontextmenu: (e) => {
        e.preventDefault();
        if (!doc.frameRange || i < doc.frameRange[0] || i > doc.frameRange[1]) { doc.frameRange = null; doc.frame = i; changed(); }
        frameMenu(e.clientX, e.clientY);
      },
    }, h('span', { class: 'fnum' }, i + 1), h('span', { class: 'fdur' }, f.duration));
    dragToReorder(btn, 'x', () => fcells.children, (to) => {
      const [a, b] = doc.frameRange && i >= doc.frameRange[0] && i <= doc.frameRange[1] ? doc.frameRange : [i, i];
      run('moveFrames', a, b, to);
    });
    fcells.append(btn);
  });
  head.append(fcells);
  grid.append(head);
  // Layer rows, top first; groups above their layers, which are indented under them.
  for (const { index: li, depth } of displayRows(s.layers)) {
    const l = s.layers[li];
    const isGroup = l.type === 'group';
    const row = h('div', { class: 'tl-row layer' + (l.id === doc.layerId ? ' current' : '') + (isGroup ? ' group' : '') + (l.reference ? ' reference' : '') });
    const fold = isGroup
      ? h('button', { class: 'icon fold', title: l.collapsed ? 'Unfold group' : 'Fold group', 'aria-label': `${l.collapsed ? 'Unfold' : 'Fold'} ${l.name}`, 'aria-expanded': String(!l.collapsed), onclick: (e) => { e.stopPropagation(); run('toggleCollapsed', l.id); } }, l.collapsed ? '▸' : '▾')
      : h('span', { class: 'fold-space' });
    const head2 = h('div', { class: 'tl-head layer-head', style: { paddingLeft: 2 + depth * 12 + 'px' } },
      h('button', { class: 'icon' + (l.visible ? '' : ' off'), title: l.visible ? 'Hide layer' : 'Show layer', 'aria-label': `${l.visible ? 'Hide' : 'Show'} ${l.name}`, 'aria-pressed': String(l.visible), onclick: (e) => { e.stopPropagation(); run('toggleVisible', l.id); } }, icon(l.visible ? 'eye' : 'eye-off')),
      h('button', { class: 'icon' + (l.locked ? ' on' : ' off'), title: l.locked ? 'Unlock layer' : 'Lock layer', 'aria-label': `${l.locked ? 'Unlock' : 'Lock'} ${l.name}`, 'aria-pressed': String(l.locked), onclick: (e) => { e.stopPropagation(); run('toggleLock', l.id); } }, icon(l.locked ? 'lock' : 'lock-open')),
      fold,
      h('span', { class: 'lname', title: `${l.name}${isGroup ? ' (group)' : ''}${l.type === 'tilemap' ? ` (tilemap: ${s.tilesets[l.tileset]?.name || 'no tileset'})` : ''}${l.reference ? ' (reference: shown here, left out of exports)' : ''} — ${BLEND_LABELS[l.blendMode]}, opacity ${l.opacity}. Double-click for properties, drag to move${isGroup ? ', drop a layer on it to put it inside' : ''}.` },
        l.name, l.reference ? h('small', { class: 'ref-badge' }, ' ref') : null,
        l.type === 'tilemap' ? h('small', { class: 'layer-kind', 'aria-label': 'tilemap' }, '▦') : null,
        l.blendMode !== 'normal' || l.opacity < 255 ? h('small', {}, ` ${BLEND_LABELS[l.blendMode]} ${Math.round((l.opacity / 255) * 100)}%`) : null),
    );
    head2.addEventListener('click', () => { commitFloating(doc); doc.layerId = l.id; changed(); });
    head2.addEventListener('dblclick', () => run('layerProperties', l.id));
    head2.addEventListener('contextmenu', (e) => { e.preventDefault(); commitFloating(doc); doc.layerId = l.id; changed(); layerMenu(e.clientX, e.clientY); });
    head2.dataset.layer = l.id;
    layerDrag(head2, l, grid);
    row.append(head2);
    const cells = h('div', { class: 'tl-cells' });
    s.frames.forEach((_, fi) => {
      if (isGroup) {
        cells.append(h('div', { class: 'cel group-cel' + (fi === doc.frame ? ' cur-frame' : '') }));
        return;
      }
      const cel = s.getCel(l.id, fi);
      const has = cel && !cel.image.isEmpty();
      // Shift+click picks a run of frames (for Link Cels and the frame commands); a right-click
      // inside that run keeps it.
      const select = (e) => {
        commitFloating(doc);
        const r = doc.frameRange, inRun = r && fi >= r[0] && fi <= r[1];
        if (e?.shiftKey) { const a = r ? r[0] : doc.frame; doc.frameRange = fi === a ? null : [Math.min(a, fi), Math.max(a, fi)]; }
        else if (!(e?.type === 'contextmenu' && inRun)) doc.frameRange = null;
        doc.layerId = l.id; doc.frame = fi; changed();
      };
      // Linked cels: a bar joins neighbours that share one picture.
      const linkPrev = !!cel && s.getCel(l.id, fi - 1) === cel, linkNext = !!cel && s.getCel(l.id, fi + 1) === cel;
      const links = cel ? s.linkedFrames(l.id, fi) : [];
      cells.append(h('button', {
        class: 'cel' + (fi === doc.frame && l.id === doc.layerId ? ' current' : '') + (fi === doc.frame ? ' cur-frame' : '') + (has ? ' has' : '')
          + (links.length > 1 ? ' linked' : '') + (linkPrev ? ' link-prev' : '') + (linkNext ? ' link-next' : '')
          + (range && l.id === doc.layerId && fi >= range[0] && fi <= range[1] ? ' in-range' : ''),
        title: `${l.name}, frame ${fi + 1}${has ? (cel.opacity < 255 ? `, cel opacity ${cel.opacity}` : '') : ' (empty)'}`
          + (links.length > 1 ? `, linked with frame${links.length > 2 ? 's' : ''} ${links.filter((f) => f !== fi).map((f) => f + 1).join(', ')}` : '') + '. Right-click for more.',
        'data-cel': `${l.id}:${fi}`,
        onclick: select,
        oncontextmenu: (e) => { e.preventDefault(); select(e); celMenu(e.clientX, e.clientY); },
      }, app.view.thumbnails && has ? thumb(cel.image) : has ? '●' : '○'));
    });
    row.append(cells);
    grid.append(row);
  }
  tl.append(ctrl, grid);
  const cur = grid.querySelector('.frame-head.current');
  cur?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

// ---- Timeline helpers ----------------------------------------------------------------

// Small pictures of cels, kept per image. Images are copied before they change
// (see Sprite.celImage), so an image's picture never goes stale.
const thumbs = new WeakMap();
function thumb(img) {
  let url = thumbs.get(img);
  if (!url) {
    const W = 30, H = 22;
    const k = Math.min(W / img.width, H / img.height);
    const w = Math.max(1, Math.round(img.width * k)), hh = Math.max(1, Math.round(img.height * k));
    const src = document.createElement('canvas');
    src.width = img.width; src.height = img.height;
    src.getContext('2d').putImageData(new ImageData(img.toRGBA(), img.width, img.height), 0, 0);
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = k < 1;
    g.drawImage(src, 0, 0, w, hh);
    url = c.toDataURL();
    thumbs.set(img, url);
  }
  return h('img', { class: 'cel-thumb', src: url, alt: '', draggable: 'false' });
}

/**
 * Drag `el` along `axis` among the elements `items()` returns; on release over a new
 * place, calls onDrop(insertIndex) where insertIndex is 0..n (a gap between items).
 * A plain click still works: the click after a drag is swallowed.
 */
function dragToReorder(el, axis, items, onDrop) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.shiftKey || e.target.closest('.icon')) return;
    const start = axis === 'x' ? e.clientX : e.clientY;
    let marker = null, to = -1;
    const list = () => [...items()];
    const from = list().indexOf(el);
    const move = (ev) => {
      const pos = axis === 'x' ? ev.clientX : ev.clientY;
      if (!marker && Math.abs(pos - start) < 6) return;
      if (!marker) { marker = h('div', { class: `tl-drop ${axis}` }); document.body.append(marker); document.body.classList.add('tl-dragging'); }
      const els = list();
      to = els.length;
      for (let i = 0; i < els.length; i++) {
        const r = els[i].getBoundingClientRect();
        if (pos < (axis === 'x' ? r.left + r.width / 2 : r.top + r.height / 2)) { to = i; break; }
      }
      const ref = els[Math.min(to, els.length - 1)].getBoundingClientRect();
      const edge = to >= els.length ? (axis === 'x' ? ref.right : ref.bottom) : (axis === 'x' ? ref.left : ref.top);
      const box = el.closest('.tl-grid').getBoundingClientRect();
      Object.assign(marker.style, axis === 'x'
        ? { left: `${edge - 1}px`, top: `${box.top}px`, height: `${box.height}px`, width: '3px' }
        : { top: `${edge - 1}px`, left: `${box.left}px`, width: `${box.width}px`, height: '3px' });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!marker) return;
      marker.remove();
      document.body.classList.remove('tl-dragging');
      // Swallow the click that may follow the drag (browsers send one only sometimes), but
      // only straight away, so the user's next real click is never lost.
      const swallow = (ce) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (to >= 0 && to !== from && to !== from + 1) onDrop(to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}

// Drag a layer by its name. Over the middle of a group: into it (at the top). Otherwise
// above or below the row under the pointer, in that row's group.
function layerDrag(head, layer, grid) {
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.shiftKey || e.target.closest('.icon')) return;
    const doc = app.doc, s = doc.sprite;
    const sy = e.clientY;
    let marker = null, target = null;
    const move = (ev) => {
      if (!marker && Math.abs(ev.clientY - sy) < 6) return;
      if (!marker) { marker = h('div', { class: 'tl-drop y' }); document.body.append(marker); document.body.classList.add('tl-dragging'); }
      const heads = [...grid.querySelectorAll('.layer-head')];
      const box = grid.getBoundingClientRect();
      target = null;
      let r = null;
      for (const el of heads) {
        const rr = el.getBoundingClientRect();
        if (ev.clientY < rr.bottom || el === heads[heads.length - 1]) { r = rr; target = { id: Number(el.dataset.layer) }; break; }
      }
      if (!target) return;
      const over = s.layerById(target.id);
      const t = (ev.clientY - r.top) / r.height;
      const i = s.layerIndex(target.id);
      const place = placeOf(s.layers, i);
      if (over.type === 'group' && over.id !== layer.id && t > 0.25 && t < 0.75) {
        target = { parentId: over.id, pos: childIndices(s.layers, i).length };
        Object.assign(marker.style, { top: `${r.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${r.height}px` });
        marker.classList.add('into');
      } else if (t <= 0.5) {
        target = { parentId: place.parentId, pos: place.pos + 1 };
        Object.assign(marker.style, { top: `${r.top - 1}px`, left: `${box.left}px`, width: `${box.width}px`, height: '3px' });
        marker.classList.remove('into');
      } else if (over.type === 'group' && !over.collapsed) {
        target = { parentId: over.id, pos: childIndices(s.layers, i).length };
        Object.assign(marker.style, { top: `${r.bottom - 1}px`, left: `${box.left + 12}px`, width: `${box.width - 12}px`, height: '3px' });
        marker.classList.remove('into');
      } else {
        target = { parentId: place.parentId, pos: place.pos };
        Object.assign(marker.style, { top: `${r.bottom - 1}px`, left: `${box.left}px`, width: `${box.width}px`, height: '3px' });
        marker.classList.remove('into');
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!marker) return;
      marker.remove();
      document.body.classList.remove('tl-dragging');
      const swallow = (ce) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (target && 'pos' in target) run('moveLayerTo', layer.id, target.parentId, target.pos);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}

function frameMenu(x, y) {
  const doc = app.doc;
  const [a, b] = doc.frameRange || [doc.frame, doc.frame];
  const many = b > a;
  contextMenu(x, y, [
    ['New Frame', () => run('newFrame'), { shortcut: 'Alt+N' }],
    ['New Empty Frame', () => run('newEmptyFrame'), { shortcut: 'Alt+B' }],
    ['Duplicate Frames', () => run('duplicateFrames')],
    '-',
    [many ? `Copy Frames ${a + 1}–${b + 1}` : 'Copy Frame', () => run('copyFrames')],
    ['Paste Frames After', () => run('pasteFrames'), { disabled: !app.frameClipboard }],
    '-',
    ['Frame Properties…', () => run('frameProperties'), { shortcut: 'P' }],
    ['Reverse Frames', () => run('reverseFrames'), { shortcut: 'Alt+I', disabled: !many && doc.sprite.frames.length < 2 }],
    ['New Tag…', () => run('newTag')],
    '-',
    [many ? 'Remove Frames' : 'Remove Frame', () => run('removeFrame'), { shortcut: 'Alt+C', disabled: doc.sprite.frames.length < 2 }],
  ]);
}

function layerMenu(x, y) {
  const doc = app.doc;
  const l = doc.layer;
  contextMenu(x, y, [
    ['New Layer', () => run('newLayer'), { shortcut: 'Shift+N' }],
    ['New Group', () => run('newGroup')],
    ['Put in a New Group', () => run('groupLayer')],
    ['New Tilemap Layer…', () => run('newTilemapLayer')],
    ['Duplicate Layer', () => run('duplicateLayer')],
    ['Layer Properties…', () => run('layerProperties', l.id), { shortcut: 'Shift+P' }],
    l.type === 'tilemap' ? ['Convert to Normal Layer', () => run('convertToLayer')] : ['Convert to Tilemap…', () => run('convertToTilemap'), { disabled: l.type === 'group' }],
    '-',
    [l.visible ? 'Hide' : 'Show', () => run('toggleVisible', l.id), { shortcut: 'Shift+X' }],
    [l.locked ? 'Unlock' : 'Lock', () => run('toggleLock', l.id)],
    '-',
    ['Move Up', () => run('layerUp')],
    ['Move Down', () => run('layerDown')],
    ['Merge Down', () => run('mergeDown'), { disabled: l.type === 'group' || !doc.sprite.layerBelow(l.id) || doc.sprite.layerBelow(l.id).type === 'group' }],
    ['Flatten', () => run('flatten'), { disabled: doc.sprite.layers.length < 2 }],
    '-',
    [l.type === 'group' ? 'Delete Group and Its Layers' : 'Delete Layer', () => run('removeLayer'), { disabled: doc.sprite.layers.length < 2 }],
  ]);
}

function celMenu(x, y) {
  const doc = app.doc;
  const cel = doc.sprite.getCel(doc.layerId, doc.frame);
  const has = !!cel && !cel.image.isEmpty();
  contextMenu(x, y, [
    ['Copy Cel', () => run('copyCel'), { disabled: !has }],
    ['Paste Cel', () => run('pasteCel'), { disabled: !app.celClipboard }],
    ['Clear Cel', () => run('clearCel'), { disabled: !has }],
    '-',
    ['Link Cels', () => run('linkCels'), { disabled: !doc.frameRange }],
    ['Unlink Cel', () => run('unlinkCel'), { disabled: !cel || !doc.sprite.isLinked(doc.layerId, doc.frame) }],
    '-',
    ['Cel Properties…', () => run('celProperties'), { disabled: !cel }],
    ['Select Content', () => run('selectContent'), { shortcut: 'Ctrl+T', disabled: !has }],
  ]);
}

// ---- Tabs --------------------------------------------------------------------------

export function buildTabs() {
  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const d of app.docs) {
    tabs.append(h('div', { class: 'tab' + (d === app.doc ? ' active' : ''), role: 'tab', 'aria-selected': String(d === app.doc), title: d.source?.type === 'github' ? `${d.source.repo}@${d.source.branch}: ${d.source.path}` : d.fileName },
      h('button', { class: 'tab-name', onclick: () => { if (app.doc?.floating) commitFloating(app.doc); setDoc(d); } }, (d.dirty ? '● ' : '') + d.name),
      h('button', { class: 'tab-close', title: 'Close (Ctrl+W)', 'aria-label': `Close ${d.name}`, onclick: () => run('closeDoc', d) }, '×')));
  }
}

// ---- Layer / blend helpers for dialogs ----------------------------------------------

export const blendOptions = () => BLEND_MODES.map((m) => [m, BLEND_LABELS[m]]);
export { dialog };
