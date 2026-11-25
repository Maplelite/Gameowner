// Simple mode: an optional, very plain layout for basic drawing, made for phones but
// usable anywhere. A full-screen canvas, big labelled tools, a size slider, big colour
// swatches and a short menu. "Full editor" goes back to everything else.
import { app, addDoc, Doc, newSprite, changed } from './state.js';
import { h, $, icon, toast, setStatus, download, confirmDialog } from './ui.js';
import { run } from './commands.js';
import { redock, panelElement } from './dock.js';
import { fit, requestRender } from './canvasview.js';
import { selectTool } from './panels.js';
import { red, green, blue, alpha, rgba, toHex } from '../core/color.js';
import { PALETTE_PRESETS } from '../io/palette.js';
import { encodePNG } from '../io/png.js';
import { scaleImage } from '../core/transform.js';

const TOOLS = [
  ['pencil', 'Draw', 'pencil'],
  ['eraser', 'Erase', 'eraser'],
  ['bucket', 'Fill', 'bucket-droplet'],
  ['eyedropper', 'Pick', 'color-picker'],
  ['line', 'Line', 'line'],
  ['filled-rect', 'Box', 'square-filled'],
];
const SIZES = [16, 32, 64, 128];

let built = false;
let sheet = null;

export const isSimple = () => document.body.classList.contains('simple');

export function initSimple() {
  app.on('colors', sync);
  app.on('doc', sync);
  app.on('settings', sync);
  app.on('change', (what) => { if (what !== 'canvas') sync(); });
  if (app.view.simple) setSimple(true);
}

export function setSimple(on) {
  if (on === isSimple()) return;
  closeSheet();
  app.view.simple = on;
  document.body.classList.toggle('simple', on);
  if (on) {
    if (!built) build();
    if (!TOOLS.some(([id]) => id === app.tool)) selectTool('pencil');
    if (!app.docs.length) newPicture(32);
    sync();
  } else if (document.body.classList.contains('mobile')) {
    $('#mobile-tools').prepend(panelElement('tools')); // back to the phone layout
  } else {
    redock();
  }
  app.emit('settings');
  requestAnimationFrame(() => { if (app.doc) fit(app.doc); requestRender(); });
}

function build() {
  built = true;
  const top = h('div', { id: 'simple-top' },
    h('button', { class: 's-btn', 'aria-label': 'Menu', onclick: () => openMenu() }, '☰'),
    h('span', { id: 's-title' }),
    h('button', { class: 's-btn big', 'aria-label': 'Undo', title: 'Undo', onclick: () => run('undo') }, '↶'),
    h('button', { class: 's-btn big', 'aria-label': 'Redo', title: 'Redo', onclick: () => run('redo') }, '↷'),
    h('button', { class: 's-btn exit', title: 'Switch to the full editor', onclick: () => setSimple(false) }, 'Full editor'),
  );
  const tools = h('div', { id: 's-tools', role: 'toolbar', 'aria-label': 'Tools' },
    TOOLS.map(([id, label, ic]) => h('button', { class: 's-tool', 'data-tool': id, 'aria-label': label, onclick: () => { selectTool(id); sync(); } }, icon(ic), h('span', {}, label))),
    h('button', { class: 's-tool', id: 's-mirror', 'aria-label': 'Mirror', 'aria-pressed': 'false', onclick: () => { app.opts.symmetryH = !app.opts.symmetryH; app.emit('settings'); requestRender(); sync(); } }, h('span', { class: 's-mirror-ico' }, '⇋'), h('span', {}, 'Mirror')),
  );
  const size = h('input', { type: 'range', id: 's-size', min: 1, max: 8, step: 1, 'aria-label': 'Brush size', oninput: (e) => { app.opts.brushSize = Number(e.target.value); app.opts.brushType = app.opts.brushSize > 2 ? 'round' : 'square'; app.emit('settings'); sync(); } });
  const sizeRow = h('div', { id: 's-size-row' }, h('span', { class: 's-dot small' }), size, h('span', { class: 's-dot' }), h('output', { id: 's-size-out' }));
  const colours = h('div', { id: 's-colours', role: 'listbox', 'aria-label': 'Colours' });
  const bottom = h('div', { id: 'simple-bottom' }, tools, sizeRow, colours);
  document.body.append(top, bottom);
}

function sync() {
  if (!built || !isSimple()) return;
  const d = app.doc;
  $('#s-title').textContent = d ? d.name : '';
  for (const b of document.querySelectorAll('.s-tool[data-tool]')) b.classList.toggle('active', b.dataset.tool === app.tool);
  const m = $('#s-mirror');
  m.classList.toggle('active', !!app.opts.symmetryH);
  m.setAttribute('aria-pressed', String(!!app.opts.symmetryH));
  const sz = $('#s-size');
  sz.value = String(Math.min(8, app.opts.brushSize));
  $('#s-size-out').textContent = `${sz.value} px`;
  $('#s-size-row').classList.toggle('off', !['pencil', 'eraser', 'line'].includes(app.tool));
  // Colours: the sprite's palette (or a friendly default), then "more".
  const pal = (d?.sprite.palette.length ? d.sprite.palette : PALETTE_PRESETS['Sweetie 16']).slice(0, 48);
  const row = $('#s-colours');
  row.innerHTML = '';
  const css = (c) => `rgba(${red(c)},${green(c)},${blue(c)},${alpha(c) / 255})`;
  row.append(h('button', { class: 's-colour current', title: `Current colour ${toHex(app.fg)}`, 'aria-label': 'Current colour: tap for more colours', style: { '--c': css(app.fg) }, onclick: () => openColour() }, h('span', {}, '+')));
  for (const c of pal) {
    row.append(h('button', { class: 's-colour' + (c === app.fg ? ' on' : ''), role: 'option', 'aria-selected': String(c === app.fg), title: toHex(c), style: { '--c': css(c) }, onclick: () => { app.fg = c; app.emit('colors'); if (app.tool === 'eraser' || app.tool === 'eyedropper') selectTool('pencil'); sync(); } }));
  }
}

// ---- Sheets -----------------------------------------------------------------------

function openSheet(title, content, { home = null } = {}) {
  closeSheet();
  const box = h('section', { class: 's-sheet', role: 'dialog', 'aria-label': title },
    h('div', { class: 's-sheet-head' }, h('span', {}, title), h('button', { class: 's-btn', 'aria-label': 'Close', onclick: () => closeSheet() }, '×')),
    h('div', { class: 's-sheet-body' }, content));
  const scrim = h('div', { class: 's-scrim', onpointerdown: () => closeSheet() });
  document.body.append(scrim, box);
  sheet = { box, scrim, content, home };
}

function closeSheet() {
  if (!sheet) return;
  const { box, scrim, content, home } = sheet;
  sheet = null;
  if (home) document.getElementById('dock-park')?.append(content);
  box.remove();
  scrim.remove();
  requestRender();
}

function openColour() {
  const el = panelElement('color');
  openSheet('Colour', el, { home: true });
  app.emit('sheet', 'color');
}

function openMenu() {
  const item = (label, fn, ic) => h('button', { class: 's-menu-item', onclick: () => { closeSheet(); fn(); } }, ic ? icon(ic) : null, h('span', {}, label));
  const canShare = !!navigator.share && !!navigator.canShare;
  openSheet('Menu', h('div', { class: 's-menu' },
    h('div', { class: 's-menu-label' }, 'New picture'),
    h('div', { class: 's-sizes' }, SIZES.map((n) => h('button', { class: 's-size-btn', onclick: () => { closeSheet(); newPicture(n); } }, h('strong', {}, `${n}`), h('small', {}, `× ${n}`)))),
    item('Open…', () => run('open'), 'folder-open'),
    item('Save', () => run('save'), 'device-floppy'),
    item('Save as picture (PNG)', () => savePicture(false), 'photo'),
    canShare ? item('Share picture…', () => savePicture(true), 'share') : null,
    item('Fit to screen', () => run('fit'), 'arrows-maximize'),
    item('Clear the picture', () => clearPicture(), 'trash'),
    item('Switch to the full editor', () => setSimple(false), 'layout-dashboard'),
  ));
}

function newPicture(n) {
  const s = newSprite(n, n, { background: rgba(255, 255, 255), palette: PALETTE_PRESETS['Sweetie 16'] });
  s.layers[0].background = true;
  s.addLayer('Drawing');
  const d = new Doc(s, `Picture ${app.docs.length + 1}`);
  d.layerId = s.layers[1].id;
  addDoc(d);
  setStatus(`New ${n} × ${n} picture`);
}

async function clearPicture() {
  const d = app.doc;
  if (!d) return;
  if (!(await confirmDialog('Clear the picture', 'Clear everything you drew on this picture? You can undo it.', 'Clear'))) return;
  d.change('Clear', () => {
    for (const l of d.sprite.layers) if (l.type !== 'group' && !l.background) d.sprite.deleteCel(l.id, d.frame);
  });
  changed();
}

// A PNG big enough to look sharp when shared: each pixel becomes a block.
async function savePicture(share) {
  const d = app.doc;
  if (!d) return;
  const img = d.sprite.renderFrame(d.frame);
  const k = Math.max(1, Math.min(64, Math.floor(1024 / Math.max(img.width, img.height))));
  const png = await encodePNG(k > 1 ? scaleImage(img, img.width * k, img.height * k) : img);
  const name = `${d.name}.png`;
  if (share) {
    const file = new File([png], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: d.name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    toast('Sharing is not available here; the picture is downloaded instead.', 'warn');
  }
  download(png, name, 'image/png');
}
