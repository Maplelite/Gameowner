// The Tile Forge panel: the LPC tile forge's generator inside the editor. Pick a
// material, tweak it, then open the tiles or the terrain sheet as a sprite, paste a tile
// into the current sprite, or add the material's colours to the palette.
import { app, addDoc, Doc, changed } from './state.js';
import { h, $, toast, setStatus } from './ui.js';
import { LPCTiles as T } from '../tiles/forge.js';
import { bufToImage } from '../tiles/tools.js';
import { Sprite } from '../core/sprite.js';
import { PixelImage } from '../core/image.js';
import { rgba } from '../core/color.js';
import { run } from './commands.js';

const STORE = 'pixel-studio.forge';
const state = { mat: 'grass', seed: 'pixel', amount: 35, variants: 2, details: 2, tint: 0, snap: true, indoor: false };
try { Object.assign(state, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch { /* defaults */ }
if (!T.MATS[state.mat]) state.mat = 'grass';

const opts = () => ({ seed: state.seed, amount: state.amount / 100, variants: state.variants, details: state.details, tint: state.tint, indoor: state.indoor, snap: state.snap });
let tiles = [];
let sheet = null;
let pending = 0;

export function buildForgePanel() {
  const p = $('#forge-panel');
  p.innerHTML = '';
  const field = (label, input) => h('label', { class: 'forge-field' }, h('span', {}, label), input);
  const range = (key, min, max) => {
    const out = h('output', {}, String(state[key]));
    const input = h('input', { type: 'range', min, max, step: 1, value: state[key], 'data-forge': key, oninput: (e) => { state[key] = Number(e.target.value); out.textContent = e.target.value; schedule(); } });
    return [input, out];
  };
  const mat = h('select', { 'data-forge': 'mat', 'aria-label': 'Material', onchange: (e) => { state.mat = e.target.value; schedule(); } },
    T.ORDER.map((k) => h('option', { value: k, selected: k === state.mat }, T.MATS[k].name)));
  const seed = h('input', { type: 'text', value: state.seed, 'data-forge': 'seed', spellcheck: 'false', autocomplete: 'off', oninput: (e) => { state.seed = e.target.value; schedule(); } });
  const reroll = h('button', { class: 'small', title: 'A new random seed', onclick: () => { state.seed = Math.random().toString(36).slice(2, 8); seed.value = state.seed; schedule(); } }, 'New seed');
  const [amount, amountOut] = range('amount', 0, 100);
  const [variants, variantsOut] = range('variants', 0, 6);
  const [details, detailsOut] = range('details', 0, 6);
  const [tint, tintOut] = range('tint', -60, 60);
  const check = (key, label, title) => h('label', { class: 'opt check', title }, h('input', { type: 'checkbox', checked: state[key], 'data-forge': key, onchange: (e) => { state[key] = e.target.checked; schedule(); } }), label);
  p.append(
    h('div', { class: 'forge-controls' },
      field('Material', mat),
      h('div', { class: 'forge-field' }, h('span', {}, 'Seed'), h('div', { class: 'forge-seed' }, seed, reroll)),
      h('label', { class: 'forge-field' }, h('span', {}, 'Texture ', amountOut), amount),
      h('label', { class: 'forge-field' }, h('span', {}, 'Variants ', variantsOut), variants),
      h('label', { class: 'forge-field' }, h('span', {}, 'Detail tiles ', detailsOut), details),
      h('label', { class: 'forge-field' }, h('span', {}, 'Hue shift ', tintOut), tint),
      h('div', { class: 'forge-checks' },
        check('snap', 'LPC palette', 'Keep every colour inside the LPC style guide palette'),
        check('indoor', 'Indoor lighting', 'Cooler and lower contrast, for interiors and caves'))),
    h('div', { class: 'forge-preview' },
      h('canvas', { class: 'forge-tiled', width: 96, height: 96, title: 'The base tile repeated, to check the seams' }),
      h('canvas', { class: 'forge-sheet', width: 96, height: 192, title: 'Terrain sheet (LPC layout)' })),
    h('div', { class: 'forge-strip', 'aria-label': 'Tiles: click one to paste it into the sprite' }),
    h('div', { class: 'forge-actions' },
      h('button', { class: 'small', title: 'Open the tiles as a new sprite, side by side on a 32×32 grid', onclick: () => tilesToSprite() }, 'Tiles → sprite'),
      h('button', { class: 'small forge-sheet-btn', title: 'Open the 96×192 terrain sheet as a new sprite', onclick: () => sheetToSprite() }, 'Terrain sheet → sprite'),
      h('button', { class: 'small', title: "Add the material's colours to the palette", onclick: () => addColors() }, 'Colours → palette')),
    h('p', { class: 'hint forge-note' }, 'Tiles are drawn from noise and simple shapes; nothing is copied from existing LPC art.'),
  );
  schedule();
}

function schedule() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(renderForge);
  localStorage.setItem(STORE, JSON.stringify(state));
}

function drawImage(canvas, img, scale = 1) {
  canvas.width = img.width * scale;
  canvas.height = img.height * scale;
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  const tmp = document.createElement('canvas');
  tmp.width = img.width; tmp.height = img.height;
  tmp.getContext('2d').putImageData(new ImageData(img.toRGBA(), img.width, img.height), 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(tmp, 0, 0, canvas.width, canvas.height);
}

function renderForge() {
  const p = $('#forge-panel');
  if (!p?.firstChild) return;
  const o = opts();
  tiles = T.tileSet(state.mat, o).map((t) => ({ ...t, image: bufToImage(t.buf) }));
  const terrain = T.isTerrain(state.mat);
  sheet = terrain ? bufToImage(T.terrainSheet(state.mat, o)) : null;
  // Base tile repeated 3×3.
  const base = tiles[0].image;
  const rep = new PixelImage(96, 96);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) rep.paste(base, x * 32, y * 32);
  drawImage(p.querySelector('.forge-tiled'), rep, 1);
  const sc = p.querySelector('.forge-sheet');
  sc.hidden = !terrain;
  p.querySelector('.forge-sheet-btn').disabled = !terrain;
  if (sheet) drawImage(sc, sheet, 1);
  const strip = p.querySelector('.forge-strip');
  strip.innerHTML = '';
  tiles.forEach((t, i) => {
    const c = h('canvas', { class: 'forge-tile', width: 32, height: 32 });
    drawImage(c, t.image, 1);
    strip.append(h('button', { class: 'forge-tile-btn', title: `${t.label}: click to paste into the current sprite`, 'data-index': i, onclick: () => pasteTile(i) }, c, h('span', {}, t.label)));
  });
}

function uniqueColors(img, limit = 256) {
  const set = new Set();
  for (const c of img.data) if (c >>> 24) set.add(c | 0xff000000);
  return [...set].slice(0, limit).map((c) => c >>> 0);
}

function newSpriteFrom(img, name) {
  const s = new Sprite(img.width, img.height, { palette: uniqueColors(img) });
  s.gridSize = { w: 32, h: 32 };
  s.setCel(s.layers[0].id, 0, img);
  const doc = new Doc(s, name);
  addDoc(doc);
  app.view.grid = true;
  app.emit('settings');
  setStatus(`Opened ${name}`);
  return doc;
}

export function tilesToSprite() {
  if (!tiles.length) renderForge();
  const img = new PixelImage(32 * tiles.length, 32);
  tiles.forEach((t, i) => img.paste(t.image, i * 32, 0));
  return newSpriteFrom(img, `${T.MATS[state.mat].name} tiles`);
}

export function sheetToSprite() {
  if (!sheet) renderForge();
  if (!sheet) { toast('Only ground materials (grass, dirt, sand, snow, water, lava, cave) have a terrain sheet.', 'warn'); return null; }
  return newSpriteFrom(sheet.clone(), `${T.MATS[state.mat].name} terrain`);
}

function pasteTile(i) {
  const t = tiles[i];
  if (!app.doc) { newSpriteFrom(t.image.clone(), `${T.MATS[state.mat].name} ${t.label}`); return; }
  app.clipboard = { image: t.image.clone(), mask: new Uint8Array(32 * 32).fill(1), x: 0, y: 0 };
  run('paste');
}

function addColors() {
  if (!app.doc) return toast('Open a sprite first.', 'warn');
  const R = T.rampFor(state.mat, opts());
  const cols = Object.entries(R).filter(([k]) => !k.startsWith('x_')).map(([, c]) => rgba(c[0], c[1], c[2]));
  const pal = app.doc.sprite.palette;
  const add = cols.filter((c) => !pal.includes(c));
  if (!add.length) return setStatus('Those colours are already in the palette');
  app.doc.change('Add Colours', () => pal.push(...add.slice(0, 256 - pal.length)));
  changed();
  setStatus(`Added ${add.length} colours`);
}
