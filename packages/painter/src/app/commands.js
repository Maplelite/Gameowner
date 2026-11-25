// Every menu item and keyboard shortcut runs a command from here.
import { app, changed, setDoc, addDoc, Doc, newSprite } from './state.js';
import { h, dialog, confirmDialog, toast, setStatus, pickFile, download } from './ui.js';
import { fit, zoomStep, zoomTo, commitFloating, liftSelection, compositeCurrent, requestRender, isDragging, makeFloating, deriveFloating } from './canvasview.js';
import { selectTool, activeTag, blendOptions, selectedPaletteIndex } from './panels.js';
import * as files from './files.js';
import { config } from './config.js';
import { Selection } from '../core/selection.js';
import { PixelImage } from '../core/image.js';
import { rgba, fromHex, toHex, colorsMatch, alpha, red, green, blue, rgbToHsl } from '../core/color.js';
import { rectPoints, maskToPoints, Painter } from '../core/draw.js';
import {
  flipImage, rotateImage, outlineImage, replaceColor, invertImage, adjustHsl, brightnessContrast,
  spriteResize, spriteCrop, spriteTrim, spriteRotate, spriteFlip, transformRegion, scaleImage,
} from '../core/transform.js';
import { PALETTE_PRESETS, parsePaletteFile, exportGpl, exportHexPalette } from '../io/palette.js';
import { offsetImage, snapToPalette, makeRamp, sliceSheet, uniqueImages } from '../tiles/tools.js';
import { togglePanel, isPanelOpen, resetLayout, allPanels, panelTitle } from './dock.js';
import { tilesToSprite, sheetToSprite } from './forge-panel.js';
import { Sprite } from '../core/sprite.js';
import { subtreeEnd, displayRows } from '../core/layertree.js';
import { makeSlice, nextSliceName, sliceColor, sliceKey, editKey, normalizeKey } from '../core/slices.js';
import { toIndexedMode, recolorSprite, drawableColors, conformSprite } from '../core/indexed.js';
import { makeTileset, makeTilemap, layerToTilemap, tilemapToLayer, syncTilemaps, removeUnusedTiles, tilesetSheet } from '../core/tilemap.js';
import { quantize } from '../io/gif.js';

const doc = () => app.doc;
const sprite = () => app.doc.sprite;

function needDoc() {
  if (!app.doc) { toast('Open or create a sprite first.', 'warn'); return false; }
  return true;
}

function editableLayer() {
  const l = doc().layer;
  if (l.type === 'group') { toast('Select an image layer.', 'warn'); return null; }
  if (l.locked) { toast(`Layer “${l.name}” is locked.`, 'warn'); return null; }
  return l;
}

// Apply fn(image, mask) -> image to the current cel (within the selection, if any).
function editCel(label, fn) {
  if (!needDoc() || !editableLayer()) return;
  commitFloating(doc());
  const d = doc();
  d.change(label, () => {
    const img = d.sprite.celImage(d.layerId, d.frame);
    const out = fn(img, d.selection?.mask || null);
    img.data.set(out.data);
  });
  changed();
}

function playTimer() { return app._playTimer; }

const commands = {
  // ---- File
  newFile: async () => {
    const r = await dialog({
      title: 'New Sprite',
      fields: [
        { name: 'width', label: 'Width', type: 'number', value: app.lastNew?.width || 32, min: 1, max: 4096 },
        { name: 'height', label: 'Height', type: 'number', value: app.lastNew?.height || 32, min: 1, max: 4096 },
        { name: 'background', label: 'Background', type: 'select', value: app.lastNew?.background || 'transparent', options: [['transparent', 'Transparent'], ['white', 'White'], ['black', 'Black'], ['bg', 'Background colour']] },
        { name: 'palette', label: 'Palette', type: 'select', value: app.lastNew?.palette || 'DB32', options: Object.keys(PALETTE_PRESETS).map((k) => [k, k]) },
      ],
      validate: (v) => (v.width >= 1 && v.height >= 1 && v.width <= 4096 && v.height <= 4096 ? null : 'Width and height must be between 1 and 4096.'),
    });
    if (!r) return;
    app.lastNew = r;
    const bg = { transparent: null, white: rgba(255, 255, 255), black: rgba(0, 0, 0), bg: app.bg }[r.background];
    const s = newSprite(r.width | 0, r.height | 0, { background: bg, palette: PALETTE_PRESETS[r.palette] });
    if (bg !== null) s.layers[0].background = true;
    addDoc(new Doc(s));
  },
  open: () => files.openLocal(),
  openGitHub: () => files.openFromGitHub(),
  save: () => needDoc() && files.save(doc()),
  saveAs: () => needDoc() && files.saveAs(doc()),
  saveGitHub: () => needDoc() && files.saveToGitHub(doc()),
  openServer: () => files.openFromServer(),
  saveServer: () => needDoc() && files.saveToServer(doc()),
  exportPNG: () => needDoc() && files.exportPNG(doc()),
  exportSheet: () => needDoc() && files.exportSheet(doc()),
  exportGIF: () => needDoc() && files.exportGIF(doc()),
  githubSignIn: () => files.signIn(),
  githubSignOut: () => files.signOut(),
  closeDoc: async (d = doc()) => {
    if (!d) return;
    if (d.dirty && !(await confirmDialog('Close sprite', `“${d.name}” has changes that are not saved to a file or GitHub. Close it anyway? (It stays in Reopen Closed File until you reload.)`, 'Close'))) return;
    const i = app.docs.indexOf(d);
    app.docs.splice(i, 1);
    app.closed.push(d);
    files.forgetAutosave(d);
    setDoc(app.docs[Math.min(i, app.docs.length - 1)] || null);
  },
  reopenClosed: () => { const d = app.closed.pop(); if (d) addDoc(d); },
  nextTab: (dir = 1) => {
    if (app.docs.length < 2) return;
    const i = app.docs.indexOf(doc());
    setDoc(app.docs[(i + dir + app.docs.length) % app.docs.length]);
  },

  // ---- Edit
  undo: () => { if (!needDoc()) return; if (isDragging()) return; if (doc().undo()) { changed(); setStatus('Undo'); } },
  redo: () => { if (!needDoc()) return; if (doc().redo()) { changed(); setStatus('Redo'); } },
  copy: (merged = false) => {
    if (!needDoc()) return;
    const d = doc();
    if (d.floating) { app.clipboard = { image: d.floating.image.clone(), mask: d.floating.mask.slice(), x: d.floating.x, y: d.floating.y }; return true; }
    const src = merged ? compositeCurrent(d) : d.sprite.getCel(d.layerId, d.frame)?.image || new PixelImage(d.sprite.width, d.sprite.height);
    const sel = d.selection || Selection.all(d.sprite.width, d.sprite.height);
    const b = sel.bounds();
    if (!b) return false;
    const image = src.crop(b.x, b.y, b.w, b.h);
    const mask = new Uint8Array(b.w * b.h);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const m = sel.mask[(b.y + y) * d.sprite.width + b.x + x];
      mask[y * b.w + x] = m;
      if (!m) image.data[y * b.w + x] = 0;
    }
    app.clipboard = { image, mask, x: b.x, y: b.y };
    files.writeSystemClipboard(image);
    setStatus(`Copied ${b.w} × ${b.h}`);
    return true;
  },
  copyMerged: () => commands.copy(true),
  cut: () => {
    if (!needDoc() || !editableLayer()) return;
    if (commands.copy()) commands.clear();
  },
  paste: async () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc();
    commitFloating(d);
    let clip = app.clipboard;
    const sys = await files.readSystemClipboard();
    if (sys && (!clip || clip.fromSystem !== true)) clip = sys;
    if (!clip) { toast('The clipboard is empty.', 'warn'); return; }
    d.change('Paste', () => {
      const { image, mask } = clip;
      let { x, y } = clip;
      if (x + image.width > d.sprite.width || y + image.height > d.sprite.height || x < 0 || y < 0) {
        x = Math.max(0, Math.round((d.sprite.width - image.width) / 2));
        y = Math.max(0, Math.round((d.sprite.height - image.height) / 2));
      }
      d.floating = makeFloating(image, mask, x, y);
      d.selection = null;
    });
    selectTool('move');
    setStatus('Pasted — drag to move, Enter to drop, Esc to cancel');
    changed();
  },
  clear: () => {
    if (!needDoc()) return;
    const d = doc();
    if (d.floating) { d.floating = null; changed(); return; }
    // With the Slice tool, Delete removes the chosen slice.
    if (app.tool === 'slice' && d.slice != null && d.sprite.slices.some((x) => x.id === d.slice)) { commands.deleteSlice(d.slice); return; }
    editCel('Clear', (img, mask) => {
      const out = img.clone();
      for (let i = 0; i < out.data.length; i++) if (!mask || mask[i]) out.data[i] = 0;
      return out;
    });
  },
  fill: () => editCel('Fill', (img, mask) => {
    const out = img.clone();
    const p = new Painter(out, { color: app.fg, ink: app.opts.ink, mask });
    p.fillPoints(maskToPoints(mask || new Uint8Array(img.data.length).fill(1), img.width));
    return out;
  }),
  stroke: () => editCel('Stroke', (img, mask) => {
    const out = img.clone();
    const w = img.width, hgt = img.height;
    const m = mask || new Uint8Array(img.data.length).fill(1);
    const p = new Painter(out, { color: app.fg, ink: app.opts.ink });
    const pts = [];
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      const edge = x === 0 || y === 0 || x === w - 1 || y === hgt - 1 || !m[y * w + x - 1] || !m[y * w + x + 1] || !m[(y - 1) * w + x] || !m[(y + 1) * w + x];
      if (edge) pts.push([x, y]);
    }
    p.fillPoints(pts);
    return out;
  }),
  flipH: () => flipSel(true),
  flipV: () => flipSel(false),
  rotateSel: (deg) => {
    if (!needDoc()) return;
    const d = doc();
    if (!d.selection && !d.floating) return commands.rotateCanvas(deg);
    if (d.floating) {
      d.change('Rotate');
      const f = d.floating;
      f.src = { image: rotateImage(f.src.image, deg), mask: rotateMask(f.src.mask, rotateImage(f.src.image, deg), deg) };
      if (deg % 180) [f.w, f.h] = [f.h, f.w];
      deriveFloating(f);
      changed();
      return;
    }
    editCel('Rotate', (img, mask) => transformRegion(img, mask, d.selection.bounds(), (r) => rotateImage(r, deg)));
    d.selection = null;
  },
  replaceColor: async () => {
    if (!needDoc()) return;
    const r = await dialog({
      title: 'Replace Color',
      fields: [
        { name: 'from', label: 'From (hex)', value: toHex(app.fg, alpha(app.fg) < 255).slice(1) },
        { name: 'to', label: 'To (hex)', value: toHex(app.bg, alpha(app.bg) < 255).slice(1) },
        { name: 'tolerance', label: 'Tolerance', type: 'number', min: 0, max: 255, value: 0 },
      ],
      validate: (v) => (fromHex(v.from) === null || fromHex(v.to) === null ? 'Enter colours as hex, such as ff0000.' : null),
    });
    if (!r) return;
    editCel('Replace Color', (img, mask) => replaceColor(img, fromHex(r.from), fromHex(r.to), r.tolerance, mask));
  },
  invert: () => editCel('Invert Color', (img, mask) => invertImage(img, mask)),
  outline: async () => {
    if (!needDoc()) return;
    const r = await dialog({
      title: 'Outline',
      fields: [
        { name: 'color', label: 'Colour (hex)', value: toHex(app.fg, alpha(app.fg) < 255).slice(1) },
        { name: 'shape', label: 'Matrix', type: 'select', value: 'circle', options: [['circle', 'Circle (4 neighbours)'], ['square', 'Square (8 neighbours)']] },
        { name: 'place', label: 'Place', type: 'select', value: 'outside', options: [['outside', 'Outside'], ['inside', 'Inside']] },
      ],
      validate: (v) => (fromHex(v.color) === null ? 'Enter the colour as hex.' : null),
    });
    if (!r) return;
    editCel('Outline', (img, mask) => outlineImage(img, fromHex(r.color), { shape: r.shape, place: r.place, mask }));
  },
  hueSaturation: () => adjustDialog('Hue/Saturation', [
    { name: 'hue', label: 'Hue (−180…180)', min: -180, max: 180 },
    { name: 'saturation', label: 'Saturation (−100…100)', min: -100, max: 100 },
    { name: 'lightness', label: 'Lightness (−100…100)', min: -100, max: 100 },
    { name: 'alphaShift', label: 'Alpha (−100…100)', min: -100, max: 100 },
  ], (img, v, mask) => adjustHsl(img, v, mask)),
  brightnessContrast: () => adjustDialog('Brightness/Contrast', [
    { name: 'brightness', label: 'Brightness (−100…100)', min: -100, max: 100 },
    { name: 'contrast', label: 'Contrast (−100…100)', min: -100, max: 100 },
  ], (img, v, mask) => brightnessContrast(img, v.brightness, v.contrast, mask)),
  newBrush: () => {
    if (!needDoc()) return;
    const d = doc();
    let image;
    if (d.floating) image = d.floating.image.clone();
    else if (d.selection) {
      const b = d.selection.bounds();
      const src = d.sprite.getCel(d.layerId, d.frame)?.image;
      if (!src) return toast('The selection is empty.', 'warn');
      image = src.crop(b.x, b.y, b.w, b.h);
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (!d.selection.mask[(b.y + y) * d.sprite.width + b.x + x]) image.data[y * b.w + x] = 0;
    } else return toast('Select the pixels to use as a brush first.', 'warn');
    if (image.isEmpty()) return toast('The selection is empty.', 'warn');
    app.opts.customBrush = image;
    app.opts.brushType = 'custom';
    d.selection = null;
    selectTool('pencil');
    setStatus(`Custom brush ${image.width} × ${image.height}`);
    changed();
  },
  swapColors: () => { [app.fg, app.bg] = [app.bg, app.fg]; app.emit('colors'); },
  brushSize: (delta) => {
    app.opts.brushSize = Math.max(1, Math.min(64, app.opts.brushSize + delta));
    if (app.opts.brushType === 'custom') app.opts.brushType = 'square';
    app.emit('settings'); app.emit('tool');
    setStatus(`Brush size ${app.opts.brushSize}`);
  },
  paletteStep: (delta) => {
    const pal = sprite().palette;
    if (!pal.length) return;
    let i = pal.findIndex((c) => c === app.fg);
    i = i < 0 ? 0 : (i + delta + pal.length) % pal.length;
    app.fg = pal[i];
    app.emit('colors');
  },

  // ---- Sprite
  canvasSize: async () => {
    if (!needDoc()) return;
    const s = sprite();
    const r = await dialog({
      title: 'Canvas Size',
      fields: [
        { name: 'width', label: 'Width', type: 'number', value: s.width, min: 1, max: 4096 },
        { name: 'height', label: 'Height', type: 'number', value: s.height, min: 1, max: 4096 },
        { name: 'anchor', label: 'Anchor', type: 'select', value: 'center', options: [['top-left', 'Top left'], ['top', 'Top'], ['top-right', 'Top right'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['bottom-left', 'Bottom left'], ['bottom', 'Bottom'], ['bottom-right', 'Bottom right']] },
      ],
      validate: (v) => (v.width >= 1 && v.height >= 1 && v.width <= 4096 && v.height <= 4096 ? null : 'Width and height must be between 1 and 4096.'),
    });
    if (!r) return;
    const w = r.width | 0, hh = r.height | 0;
    const ax = r.anchor.includes('left') ? 0 : r.anchor.includes('right') ? 1 : 0.5;
    const ay = r.anchor.startsWith('top') ? 0 : r.anchor.startsWith('bottom') ? 1 : 0.5;
    commitFloating(doc());
    doc().change('Canvas Size', () => { s.resizeCanvas(w, hh, Math.round((w - s.width) * ax), Math.round((hh - s.height) * ay)); doc().selection = null; });
    fit(); changed();
  },
  spriteSize: async () => {
    if (!needDoc()) return;
    const s = sprite();
    const r = await dialog({
      title: 'Sprite Size',
      fields: [
        { name: 'width', label: 'Width (px)', type: 'number', value: s.width, min: 1, max: 4096 },
        { name: 'height', label: 'Height (px)', type: 'number', value: s.height, min: 1, max: 4096 },
        { name: 'lock', label: 'Keep aspect ratio', type: 'checkbox', value: true },
      ],
      onRender: ({ inputs }) => {
        inputs.width.addEventListener('input', () => { if (inputs.lock.checked) inputs.height.value = Math.max(1, Math.round((inputs.width.value * s.height) / s.width)); });
        inputs.height.addEventListener('input', () => { if (inputs.lock.checked) inputs.width.value = Math.max(1, Math.round((inputs.height.value * s.width) / s.height)); });
      },
      validate: (v) => (v.width >= 1 && v.height >= 1 && v.width <= 4096 && v.height <= 4096 ? null : 'Width and height must be between 1 and 4096.'),
    });
    if (!r) return;
    commitFloating(doc());
    untiledNote(doc().change('Sprite Size', () => { doc().selection = null; return spriteResize(s, r.width | 0, r.height | 0); }));
    fit(); changed();
  },
  rotateCanvas: (deg) => {
    if (!needDoc()) return;
    commitFloating(doc());
    untiledNote(doc().change('Rotate Canvas', () => { doc().selection = null; return spriteRotate(sprite(), deg); }));
    fit(); changed();
  },
  flipCanvas: (horizontal) => {
    if (!needDoc()) return;
    commitFloating(doc());
    untiledNote(doc().change('Flip Canvas', () => spriteFlip(sprite(), horizontal)));
    changed();
  },
  crop: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const b = d.selection?.bounds();
    if (!b) return toast('Select the area to crop to first.', 'warn');
    d.change('Crop', () => { spriteCrop(d.sprite, b.x, b.y, b.w, b.h); d.selection = null; });
    fit(); changed();
  },
  trim: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const before = [d.sprite.width, d.sprite.height];
    d.change('Trim', () => { spriteTrim(d.sprite); d.selection = null; });
    if (before[0] === d.sprite.width && before[1] === d.sprite.height) setStatus('Nothing to trim');
    fit(); changed();
  },
  spriteProperties: async () => {
    if (!needDoc()) return;
    const s = sprite();
    const r = await dialog({
      title: 'Sprite Properties',
      fields: [
        { name: 'name', label: 'Name', value: doc().name },
        { name: 'gw', label: 'Grid width', type: 'number', value: s.gridSize.w, min: 1, max: 1024 },
        { name: 'gh', label: 'Grid height', type: 'number', value: s.gridSize.h, min: 1, max: 1024 },
      ],
    });
    if (!r) return;
    doc().change('Sprite Properties', () => { s.gridSize = { w: Math.max(1, r.gw | 0), h: Math.max(1, r.gh | 0) }; doc().name = r.name.trim() || doc().name; });
    changed();
  },

  // ---- Layer
  newLayer: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    // Just above the current layer, in the same group.
    const cur = d.sprite.layerIndex(d.layerId);
    const at = subtreeEnd(d.sprite.layers, cur);
    const level = d.sprite.layers[cur].childLevel || 0;
    const l = d.change('New Layer', () => d.sprite.addLayer(null, at, { childLevel: level }));
    d.layerId = l.id;
    changed();
  },
  // ---- Tilemap layers ----
  newTilemapLayer: async () => {
    if (!needDoc()) return;
    const d = doc(), sp = d.sprite;
    const r = await tilemapDialog('New Tilemap Layer', `Tilemap ${sp.layers.filter((l) => l.type === 'tilemap').length + 1}`);
    if (!r) return;
    commitFloating(d);
    const cur = sp.layerIndex(d.layerId);
    const l = d.change('New Tilemap Layer', () => {
      const ti = r.tileset === 'new' ? (sp.tilesets.push(makeTileset(r.tsname || `Tileset ${sp.tilesets.length + 1}`, r.tw, r.th)), sp.tilesets.length - 1) : Number(r.tileset);
      const ts = sp.tilesets[ti];
      const layer = sp.addLayer(r.name, subtreeEnd(sp.layers, cur), { type: 'tilemap', tileset: ti, childLevel: sp.layers[cur].childLevel || 0 });
      for (let f = 0; f < sp.frames.length; f++) sp.cels.set(sp.key(layer.id, f), { image: new PixelImage(sp.width, sp.height), opacity: 255, tilemap: makeTilemap(sp.width, sp.height, ts.tileW, ts.tileH) });
      return layer;
    });
    d.layerId = l.id;
    app.tileIndex = 1;
    changed();
    setStatus('Tilemap layer: place tiles with the Tile Brush (K), or draw with any tool to make and change tiles');
  },
  convertToTilemap: async () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), sp = d.sprite, l = d.layer;
    if (l.type === 'tilemap') return toast('This layer is a tilemap already.', 'warn');
    const r = await tilemapDialog('Convert to Tilemap', l.name, true);
    if (!r) return;
    commitFloating(d);
    const ti = d.change('Convert to Tilemap', () => {
      return layerToTilemap(sp, l.id, r.tw, r.th, r.tileset === 'new' ? null : Number(r.tileset));
    });
    if (r.tileset === 'new' && r.tsname) sp.tilesets[ti].name = r.tsname;
    changed();
    setStatus(`“${l.name}” is a tilemap of ${sp.tilesets[ti].tiles.length - 1} different tiles`);
  },
  convertToLayer: () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), l = d.layer;
    if (l.type !== 'tilemap') return toast('This layer is not a tilemap.', 'warn');
    commitFloating(d);
    d.change('Convert to Normal Layer', () => tilemapToLayer(d.sprite, l.id));
    changed();
  },
  removeUnusedTiles: () => {
    const d = doc(), l = d?.layer;
    if (!l || l.type !== 'tilemap') return toast('Choose a tilemap layer first.', 'warn');
    const before = d.history.undoStack.length;
    const n = d.change('Remove Unused Tiles', () => removeUnusedTiles(d.sprite, l.tileset));
    if (!n) { d.history.undoStack.length = before; setStatus('Every tile is in use'); return; }
    if ((app.tileIndex || 0) >= d.sprite.tilesets[l.tileset].tiles.length) app.tileIndex = 1;
    changed();
    setStatus(`Removed ${n} unused tile${n > 1 ? 's' : ''}`);
  },
  // The tiles as a picture in a new sprite (tile 0, the empty one, left out): to save them,
  // or to export them as a KichiCreator tileset.
  tilesetToSprite: () => {
    const d = doc(), l = d?.layer;
    if (!l || l.type !== 'tilemap') return toast('Choose a tilemap layer first.', 'warn');
    const ts = d.sprite.tilesets[l.tileset];
    if (ts.tiles.length < 2) return toast('The tileset has no tiles yet.', 'warn');
    const img = tilesetSheet(ts, 8);
    const s2 = new Sprite(img.width, img.height, { palette: d.sprite.palette });
    s2.setCel(s2.layers[0].id, 0, img);
    s2.gridSize = { w: ts.tileW, h: ts.tileH };
    addDoc(new Doc(s2, ts.name.replace(/\s+/g, '-')));
    app.view.grid = true;
    changed();
  },
  syncTilemaps: () => {
    const d = doc();
    if (!d || isDragging() || d.floating || !d.sprite.layers.some((l) => l.type === 'tilemap')) return;
    syncTilemaps(d.sprite, app.opts.tileEdit || 'everywhere');
  },
  newGroup: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const n = d.sprite.layers.filter((x) => x.type === 'group').length + 1;
    const g = d.change('New Group', () => d.sprite.addGroup(`Group ${n}`, d.layerId));
    d.layerId = g.id;
    changed();
  },
  groupLayer: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const id = d.layerId;
    const n = d.sprite.layers.filter((x) => x.type === 'group').length + 1;
    d.change('Put in a New Group', () => { const g = d.sprite.addGroup(`Group ${n}`, id); d.sprite.moveLayerTo(id, g.id, 0); });
    changed();
  },
  toggleCollapsed: (id = doc().layerId) => {
    const l = sprite().layerById(id);
    if (l?.type !== 'group') return;
    l.collapsed = !l.collapsed; // a view setting: no undo step, but saved with the file
    doc().dirty = true;
    // A layer hidden inside a folded group can't stay the current one.
    const d = doc();
    if (l.collapsed && !displayRows(d.sprite.layers).some((r) => d.sprite.layers[r.index].id === d.layerId)) d.layerId = l.id;
    changed();
  },
  newReferenceLayer: async () => {
    if (!needDoc()) return;
    const [file] = await pickFile('.png,.gif,.jpg,.jpeg,.webp,.bmp');
    if (!file) return;
    let img;
    try { img = await files.decodeImageFile(new Uint8Array(await file.arrayBuffer()), file.type || 'image/png'); } catch (e) { return toast(`Could not read ${file.name}: ${e.message}`, 'error'); }
    const d = doc(), s = d.sprite;
    commitFloating(d);
    // Shrink a big picture to fit the canvas; centre it.
    const k = Math.min(1, s.width / img.width, s.height / img.height);
    const pic = k < 1 ? scaleImage(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))) : img;
    const full = new PixelImage(s.width, s.height);
    full.paste(pic, Math.round((s.width - pic.width) / 2), Math.round((s.height - pic.height) / 2));
    const l = d.change('New Reference Layer', () => {
      const layer = s.addLayer(`Reference: ${file.name.replace(/\.[^.]+$/, '')}`, s.layers.length, { reference: true, locked: true, opacity: 128 });
      s.setCel(layer.id, d.frame, full);
      return layer;
    });
    void l;
    changed();
    setStatus('Reference layer added: shown here, left out of exports. Unlock it to move it; change its opacity in Layer Properties.');
  },
  duplicateLayer: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const l = d.change('Duplicate Layer', () => d.sprite.duplicateLayer(d.layerId));
    d.layerId = l.id;
    changed();
  },
  removeLayer: () => {
    if (!needDoc()) return;
    const d = doc();
    if (d.sprite.layers.length <= 1) return toast('A sprite needs at least one layer.', 'warn');
    commitFloating(d);
    const i = d.sprite.layerIndex(d.layerId);
    if (!d.change('Remove Layer', () => d.sprite.removeLayer(d.layerId))) { d.history.undoStack.pop(); return toast('A sprite needs at least one image layer.', 'warn'); }
    d.layerId = d.sprite.layers[Math.max(0, Math.min(i - 1, d.sprite.layers.length - 1))].id;
    changed();
  },
  layerUp: () => moveLayer(1),
  layerDown: () => moveLayer(-1),
  // Down / Up go to the row below / above in the timeline.
  prevLayer: () => stepRow(1),
  nextLayer: () => stepRow(-1),
  mergeDown: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const below = d.sprite.layerBelow(d.layerId);
    if (!below || below.type === 'group' || d.layer.type === 'group') return toast('Merge Down needs an image layer just below, in the same group.', 'warn');
    d.change('Merge Down', () => d.sprite.mergeDown(d.layerId));
    d.layerId = below.id;
    changed();
  },
  flatten: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const l = d.change('Flatten', () => d.sprite.flatten());
    d.layerId = l.id;
    changed();
  },
  toggleVisible: (id = doc().layerId) => {
    const l = sprite().layerById(id);
    doc().change(l.visible ? 'Hide Layer' : 'Show Layer', () => { l.visible = !l.visible; });
    changed();
  },
  toggleLock: (id = doc().layerId) => {
    const l = sprite().layerById(id);
    doc().change(l.locked ? 'Unlock Layer' : 'Lock Layer', () => { l.locked = !l.locked; });
    changed();
  },
  layerOpacity: (v) => { const l = doc().layer; doc().change('Layer Opacity', () => { l.opacity = v; }); changed(); },
  layerProperties: async (id = doc().layerId) => {
    if (!needDoc()) return;
    const l = sprite().layerById(id);
    const r = await dialog({
      title: 'Layer Properties',
      fields: [
        { name: 'name', label: 'Name', value: l.name },
        { name: 'mode', label: 'Blend mode', type: 'select', value: l.blendMode, options: blendOptions() },
        { name: 'opacity', label: 'Opacity (0–255)', type: 'number', min: 0, max: 255, value: l.opacity },
        ...(l.type === 'tilemap' && sprite().tilesets[l.tileset] ? [{ name: 'tsname', label: `Tileset name (${sprite().tilesets[l.tileset].tileW} × ${sprite().tilesets[l.tileset].tileH} tiles)`, value: sprite().tilesets[l.tileset].name }] : []),
      ],
    });
    if (!r) return;
    doc().change('Layer Properties', () => {
      if (r.tsname?.trim()) sprite().tilesets[l.tileset].name = r.tsname.trim();
      l.name = r.name.trim() || l.name;
      l.blendMode = r.mode;
      l.opacity = Math.max(0, Math.min(255, r.opacity | 0));
    });
    changed();
  },

  // ---- Frame
  newFrame: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    d.change('New Frame', () => d.sprite.addFrame(d.frame + 1, d.frame));
    d.frame++;
    changed();
  },
  newEmptyFrame: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    d.change('New Empty Frame', () => d.sprite.addFrame(d.frame + 1));
    d.frame++;
    changed();
  },
  removeFrame: () => {
    if (!needDoc()) return;
    const d = doc();
    if (d.sprite.frames.length <= 1) return toast('A sprite needs at least one frame.', 'warn');
    commitFloating(d);
    const [a, b] = d.frameRange || [d.frame, d.frame];
    d.change('Remove Frame', () => { for (let f = b; f >= a && d.sprite.frames.length > 1; f--) d.sprite.removeFrame(f); });
    d.frameRange = null;
    d.frame = Math.min(a, d.sprite.frames.length - 1);
    changed();
  },
  frameProperties: async () => {
    if (!needDoc()) return;
    const d = doc();
    const [a, b] = d.frameRange || [d.frame, d.frame];
    const r = await dialog({
      title: a === b ? `Frame ${a + 1} Properties` : `Frames ${a + 1}–${b + 1} Properties`,
      fields: [{ name: 'duration', label: 'Duration (ms)', type: 'number', min: 1, max: 65535, value: d.sprite.frames[a].duration }],
      validate: (v) => (v.duration >= 1 && v.duration <= 65535 ? null : 'Duration must be 1–65535 ms.'),
    });
    if (!r) return;
    d.change('Frame Duration', () => { for (let f = a; f <= b; f++) d.sprite.frames[f].duration = r.duration | 0; });
    changed();
  },
  reverseFrames: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const [a, b] = d.frameRange || [0, d.sprite.frames.length - 1];
    d.change('Reverse Frames', () => {
      for (let i = 0; i < Math.floor((b - a + 1) / 2); i++) {
        const x = a + i, y = b - i;
        for (const l of d.sprite.layers) {
          const cx = d.sprite.getCel(l.id, x), cy = d.sprite.getCel(l.id, y);
          d.sprite.deleteCel(l.id, x); d.sprite.deleteCel(l.id, y);
          if (cy) d.sprite.cels.set(d.sprite.key(l.id, x), cy);
          if (cx) d.sprite.cels.set(d.sprite.key(l.id, y), cx);
        }
        [d.sprite.frames[x], d.sprite.frames[y]] = [d.sprite.frames[y], d.sprite.frames[x]];
      }
    });
    changed();
  },
  moveFrames: (a, b, to) => {
    // Move frames a..b so they start at the gap `to` (0..n, counted before the move).
    const d = doc(), sp = d.sprite;
    if (to >= a && to <= b + 1) return;
    commitFloating(d);
    const n = b - a + 1;
    d.change(n > 1 ? 'Move Frames' : 'Move Frame', () => {
      if (to > b) { for (let k = 0; k < n; k++) sp.moveFrame(b - k, to - 1 - k); } // last first keeps the order
      else { for (let k = 0; k < n; k++) sp.moveFrame(a + k, to + k); }
    });
    const start = to > b ? to - n : to;
    d.frame = start + (d.frame >= a && d.frame <= b ? d.frame - a : 0);
    d.frameRange = n > 1 ? [start, start + n - 1] : null;
    changed();
  },
  moveLayerTo: (id, parentId, pos) => {
    const d = doc();
    commitFloating(d);
    const before = d.sprite.layers.map((l) => `${l.id}/${l.childLevel}`).join();
    d.change('Move Layer', () => d.sprite.moveLayerTo(id, parentId, pos));
    if (d.sprite.layers.map((l) => `${l.id}/${l.childLevel}`).join() === before) d.history.undoStack.pop(); // nothing moved
    d.layerId = id;
    changed();
  },
  copyFrames: () => {
    const d = doc(), sp = d.sprite;
    const [a, b] = d.frameRange || [d.frame, d.frame];
    commitFloating(d);
    app.frameClipboard = [];
    for (let f = a; f <= b; f++) {
      app.frameClipboard.push({ duration: sp.frames[f].duration, cels: sp.layers.map((l) => { const c = sp.getCel(l.id, f); return c ? { image: c.image.clone(), opacity: c.opacity } : null; }) });
    }
    setStatus(`Copied ${b - a + 1} frame${b > a ? 's' : ''}`);
  },
  pasteFrames: () => {
    const d = doc(), sp = d.sprite;
    const clip = app.frameClipboard;
    if (!clip?.length) return toast('Copy frames first (right-click a frame number).', 'warn');
    if (clip[0].cels.some((c) => c && (c.image.width !== sp.width || c.image.height !== sp.height))) return toast('Those frames come from a sprite of a different size.', 'warn');
    commitFloating(d);
    const at = (d.frameRange ? d.frameRange[1] : d.frame) + 1;
    d.change('Paste Frames', () => {
      clip.forEach((fr, k) => {
        sp.addFrame(at + k);
        sp.frames[at + k].duration = fr.duration;
        fr.cels.forEach((c, li) => { const l = sp.layers[li]; if (c && l && l.type !== 'group') sp.setCel(l.id, at + k, c.image.clone(), c.opacity); });
      });
    });
    d.frame = at;
    d.frameRange = clip.length > 1 ? [at, at + clip.length - 1] : null;
    changed();
  },
  duplicateFrames: () => { commands.copyFrames(); commands.pasteFrames(); },
  // ---- Colour mode ----
  colorMode: async (mode) => {
    if (!needDoc()) return;
    const d = doc(), sp = d.sprite;
    if ((sp.colorMode || 'rgb') === mode) return;
    commitFloating(d);
    if (mode === 'rgb') {
      d.change('Color Mode: RGB', () => { sp.colorMode = 'rgb'; });
      changed();
      setStatus('RGB colour: any colour can be drawn; the palette is only a choice of colours');
      return;
    }
    const used = new Map(); // colour -> how many pixels
    sp.forEachCel((cel) => { for (const c of cel.image.data) if (c >>> 24) used.set(c >>> 0, (used.get(c >>> 0) || 0) + 1); });
    const r = await dialog({
      title: 'Color Mode: Indexed',
      body: h('p', { class: 'dialog-message' }, 'Every pixel becomes one of the palette’s colours, so changing a palette colour changes every pixel that uses it. Index ' + (sp.transparentIndex || 0) + ' of the palette stands for transparent.'),
      fields: [
        { name: 'palette', label: 'Palette', type: 'select', value: sp.palette.length > 1 ? 'keep' : 'make', options: [['keep', `Keep this palette (${sp.palette.length} colours): the nearest one for each pixel`], ['make', `Make one from the sprite’s colours (${used.size} in use)`]] },
        { name: 'colors', label: 'Colours in the new palette', type: 'number', value: Math.min(255, Math.max(2, used.size || 32)), min: 2, max: 255 },
        { name: 'dither', label: 'Dithering', type: 'select', value: 'none', options: [['none', 'None (nearest colour)'], ['ordered', 'Ordered (Bayer 4×4)']] },
      ],
      onRender: ({ inputs }) => { const sync = () => { inputs.colors.closest('.field').hidden = inputs.palette.value !== 'make'; }; inputs.palette.addEventListener('change', sync); sync(); },
      validate: (v) => (v.palette === 'make' && !used.size ? 'The sprite has no colours yet to make a palette from.' : v.palette === 'keep' && !sp.palette.some((c, i) => i !== sp.transparentIndex && alpha(c) > 0) ? 'The palette has no colours to draw with.' : null),
    });
    if (!r) return;
    d.change('Color Mode: Indexed', () => {
      if (r.palette === 'make') {
        const colors = used.size <= r.colors ? [...used.keys()]
          : quantize([...used].map(([c, n]) => [red(c), green(c), blue(c), n]), r.colors).map(([R, G, B]) => rgba(R, G, B));
        sp.palette = [0, ...colors.map((c) => (c | 0xff000000) >>> 0)].slice(0, 256);
        sp.transparentIndex = 0;
      }
      toIndexedMode(sp, { dither: r.dither });
    });
    // The drawing colours become palette colours too.
    const pal = drawableColors(sp);
    if (pal.length) { app.fg = pal.includes(app.fg >>> 0) ? app.fg : pal[pal.length > 1 ? 1 : 0]; app.bg = pal.includes(app.bg >>> 0) ? app.bg : pal[0]; app.emit('colors'); }
    changed();
    setStatus(`Indexed colour: ${sp.palette.length} palette entries, index ${sp.transparentIndex} is transparent`);
  },
  conformIndexed: () => { const d = doc(); if (d && d.sprite.colorMode === 'indexed' && !isDragging() && !d.floating) conformSprite(d.sprite); },
  // ---- Slices ----
  newSlice: () => {
    if (!needDoc()) return;
    const d = doc(), sp = d.sprite;
    commitFloating(d);
    const b = d.selection?.bounds() || { x: 0, y: 0, w: sp.width, h: sp.height };
    const sl = d.change('New Slice', () => { const x = makeSlice(nextSliceName(sp.slices), b, { color: sliceColor(sp.slices.length) }); sp.slices.push(x); return x; });
    d.slice = sl.id;
    changed();
    return sl;
  },
  deleteSlice: (id = doc()?.slice) => {
    const d = doc(), sp = d.sprite;
    const i = sp.slices.findIndex((x) => x.id === id);
    if (i < 0) return;
    const name = sp.slices[i].name;
    d.change('Delete Slice', () => sp.slices.splice(i, 1));
    if (d.slice === id) d.slice = null;
    changed();
    setStatus(`Deleted slice “${name}”`);
  },
  sliceProperties: async (id = doc()?.slice) => {
    const d = doc(), sp = d.sprite;
    const sl = sp.slices.find((x) => x.id === id);
    if (!sl) return toast('Choose a slice first: click one with the Slice tool (Shift+C).', 'warn');
    const k = editKey(sl, d.frame);
    const c = k.center || { x: 0, y: 0, w: k.w, h: k.h }, p = k.pivot || { x: Math.floor(k.w / 2), y: k.h };
    const num = (name, label, value, min = -99999) => ({ name, label, type: 'number', value, min, max: 99999, step: 1 });
    const r = await dialog({
      title: 'Slice Properties',
      body: sl.keys.length > 1 ? h('p', { class: 'dialog-message' }, `This slice changes over the frames; these are its bounds from frame ${k.frame + 1}.`) : null,
      fields: [
        { name: 'name', label: 'Name', value: sl.name },
        num('x', 'X', k.x), num('y', 'Y', k.y), num('w', 'Width', k.w, 1), num('h', 'Height', k.h, 1),
        { name: 'nine', label: '9-slice: a centre part that stretches', type: 'checkbox', value: !!k.center },
        num('cx', 'Centre X (in the slice)', c.x, 0), num('cy', 'Centre Y', c.y, 0), num('cw', 'Centre width', c.w, 1), num('ch', 'Centre height', c.h, 1),
        { name: 'piv', label: 'Pivot: the point it stands on or turns around', type: 'checkbox', value: !!k.pivot },
        num('px', 'Pivot X (in the slice)', p.x), num('py', 'Pivot Y', p.y),
        { name: 'color', label: 'Colour', type: 'color', value: toHex(sl.color ?? rgba(0, 0, 255)).slice(0, 7) },
        { name: 'text', label: 'User data', value: sl.userText || '' },
      ],
      onRender: ({ inputs }) => {
        const sync = () => {
          for (const n of ['cx', 'cy', 'cw', 'ch']) inputs[n].closest('.field').hidden = !inputs.nine.checked;
          for (const n of ['px', 'py']) inputs[n].closest('.field').hidden = !inputs.piv.checked;
        };
        inputs.nine.addEventListener('change', sync); inputs.piv.addEventListener('change', sync); sync();
      },
      validate: (v) => {
        if (!v.name.trim()) return 'Give the slice a name.';
        if (!(v.w >= 1 && v.h >= 1)) return 'Width and height are at least 1.';
        if (v.nine && (v.cx + v.cw > v.w || v.cy + v.ch > v.h || v.cw < 1 || v.ch < 1)) return 'The centre must fit inside the slice.';
        return null;
      },
    });
    if (!r) return;
    d.change('Slice Properties', () => {
      sl.name = r.name.trim();
      sl.color = fromHex(r.color);
      sl.userText = r.text || undefined;
      Object.assign(k, { x: r.x, y: r.y, w: r.w, h: r.h, center: r.nine ? { x: r.cx, y: r.cy, w: r.cw, h: r.ch } : null, pivot: r.piv ? { x: r.px, y: r.py } : null });
      normalizeKey(k);
    });
    changed();
  },
  slicesDialog: async () => {
    if (!needDoc()) return;
    const d = doc(), sp = d.sprite;
    const list = h('div', { class: 'slice-list' });
    let close = null;
    const act = (fn) => async () => { close(null); await fn(); commands.slicesDialog(); };
    const fill = () => {
      list.innerHTML = '';
      if (!sp.slices.length) list.append(h('p', { class: 'hint' }, 'No slices yet. Draw one with the Slice tool (Shift+C), or add one for the selection or the whole sprite.'));
      for (const sl of sp.slices) {
        const k = sliceKey(sl, d.frame);
        list.append(h('div', { class: 'slice-row' + (sl.id === d.slice ? ' current' : '') },
          h('span', { class: 'slice-swatch', style: { background: toHex(sl.color ?? 0xffff0000).slice(0, 7) } }),
          h('span', { class: 'slice-name' }, sl.name),
          h('span', { class: 'slice-bounds' }, `${k.x}, ${k.y} · ${k.w} × ${k.h}${k.center ? ' · 9-slice' : ''}${k.pivot ? ' · pivot' : ''}`),
          h('button', { type: 'button', class: 'small', onclick: act(() => { d.slice = sl.id; return commands.sliceProperties(sl.id); }) }, 'Edit…'),
          h('button', { type: 'button', class: 'small', 'aria-label': `Delete ${sl.name}`, onclick: () => { commands.deleteSlice(sl.id); fill(); } }, 'Delete')));
      }
    };
    fill();
    const add = h('button', { type: 'button', class: 'small', onclick: () => { commands.newSlice(); fill(); } }, d.selection ? 'New Slice from the Selection' : 'New Slice (Whole Sprite)');
    const exp = h('button', { type: 'button', class: 'small', onclick: act(() => files.exportSlices(d)) }, 'Export Slices…');
    await dialog({ title: 'Slices', body: h('div', {}, list, h('div', { class: 'slice-actions' }, add, exp)), ok: 'Done', cancel: null, width: '520px', onRender: (x) => { close = x.close; } });
  },
  exportSlices: () => needDoc() && files.exportSlices(doc()),
  toggleSlices: () => { app.view.slices = app.view.slices === false; app.emit('settings'); changed(); },
  // Link the current layer's cels in the chosen frames (or this frame and the next) to the first.
  linkCels: () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), sp = d.sprite;
    const [a, b] = d.frameRange || [d.frame, d.frame];
    if (a === b) return toast('Choose two or more frames first: Shift+click frame numbers in the timeline.', 'warn');
    const frames = [];
    for (let f = a; f <= b; f++) frames.push(f);
    if (!frames.some((f) => sp.getCel(d.layerId, f))) return toast('Those frames are empty on this layer.', 'warn');
    commitFloating(d);
    d.change('Link Cels', () => sp.linkCels(d.layerId, frames));
    changed();
    setStatus(`Frames ${a + 1}–${b + 1} of this layer now share one picture`);
  },
  unlinkCel: () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), sp = d.sprite;
    const frames = d.frameRange ? Array.from({ length: d.frameRange[1] - d.frameRange[0] + 1 }, (_, k) => d.frameRange[0] + k) : [d.frame];
    if (!frames.some((f) => sp.isLinked(d.layerId, f))) return toast('This cel is not linked.', 'warn');
    commitFloating(d);
    d.change('Unlink Cel', () => { for (const f of frames) sp.unlinkCel(d.layerId, f); });
    changed();
  },
  copyCel: () => {
    const d = doc();
    const c = d.sprite.getCel(d.layerId, d.frame);
    if (!c) return;
    app.celClipboard = { image: c.image.clone(), opacity: c.opacity };
    setStatus('Copied the cel');
  },
  pasteCel: () => {
    const d = doc();
    const c = app.celClipboard;
    if (!c || !editableLayer()) return;
    if (c.image.width !== d.sprite.width || c.image.height !== d.sprite.height) return toast('That cel comes from a sprite of a different size.', 'warn');
    commitFloating(d);
    d.change('Paste Cel', () => d.sprite.setCel(d.layerId, d.frame, c.image.clone(), c.opacity));
    changed();
  },
  clearCel: () => {
    const d = doc();
    if (!editableLayer() || !d.sprite.getCel(d.layerId, d.frame)) return;
    commitFloating(d);
    d.change('Clear Cel', () => d.sprite.deleteCel(d.layerId, d.frame));
    changed();
  },
  celProperties: async () => {
    const d = doc();
    const c = d.sprite.getCel(d.layerId, d.frame);
    if (!c) return;
    const r = await dialog({ title: `Cel Properties — ${d.layer.name}, frame ${d.frame + 1}`, fields: [{ name: 'opacity', label: 'Opacity (0–255)', type: 'number', min: 0, max: 255, value: c.opacity }] });
    if (!r) return;
    d.change('Cel Opacity', () => { d.sprite.getCel(d.layerId, d.frame).opacity = Math.max(0, Math.min(255, r.opacity | 0)); });
    changed();
  },
  theme: (t) => { app.view.theme = t; document.documentElement.dataset.theme = t; app.emit('settings'); changed(); },
  simpleMode: async (on) => { const m = await import('./simple.js'); m.setSimple(on ?? !m.isSimple()); },
  toggleThumbnails: () => { app.view.thumbnails = !app.view.thumbnails; app.emit('settings'); changed(); },
  firstFrame: () => goFrame(0),
  lastFrame: () => goFrame(sprite().frames.length - 1),
  prevFrame: () => goFrame((doc().frame - 1 + sprite().frames.length) % sprite().frames.length),
  nextFrame: () => goFrame((doc().frame + 1) % sprite().frames.length),
  prevFrameInTag: () => { const t = activeTag(doc()); if (!t) return commands.prevFrame(); goFrame(doc().frame <= t.from ? t.to : doc().frame - 1); },
  nextFrameInTag: () => { const t = activeTag(doc()); if (!t) return commands.nextFrame(); goFrame(doc().frame >= t.to ? t.from : doc().frame + 1); },
  play: () => {
    if (!needDoc()) return;
    const d = doc();
    if (d.playing) return commands.stop();
    if (d.sprite.frames.length < 2) return;
    commitFloating(d);
    d.playing = true;
    const tag = activeTag(d);
    const order = d.sprite.playOrder(tag);
    let i = Math.max(0, order.indexOf(d.frame));
    let loops = 0;
    const step = () => {
      if (!d.playing) return;
      d.frame = order[i];
      changed('frame');
      const dur = d.sprite.frames[d.frame]?.duration || 100;
      i++;
      if (i >= order.length) {
        i = 0;
        loops++;
        if (tag?.repeat && loops >= tag.repeat) { app._playTimer = setTimeout(() => commands.stop(), dur); return; }
      }
      app._playTimer = setTimeout(step, dur);
    };
    step();
    changed();
  },
  stop: () => {
    const d = doc();
    if (!d) return;
    clearTimeout(playTimer());
    d.playing = false;
    changed();
  },
  newTag: async () => {
    if (!needDoc()) return;
    const d = doc();
    const [a, b] = d.frameRange || [d.frame, d.frame];
    await tagDialog(null, a, b);
  },
  tagProperties: async (index) => {
    const t = sprite().tags[index];
    if (t) await tagDialog(index, t.from, t.to);
  },

  // ---- Select
  selectAll: () => { if (!needDoc()) return; commitFloating(doc()); doc().change('Select All', () => { doc().selection = Selection.all(sprite().width, sprite().height); }); changed(); },
  deselect: () => {
    if (!needDoc()) return;
    const d = doc();
    if (d.floating) commitFloating(d);
    if (!d.selection) return;
    d.lastSelection = d.selection.clone();
    d.change('Deselect', () => { d.selection = null; });
    changed();
  },
  reselect: () => { const d = doc(); if (!d?.lastSelection) return; d.change('Reselect', () => { d.selection = d.lastSelection.clone(); }); changed(); },
  invertSelection: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    d.change('Invert Selection', () => {
      const s = d.selection ? d.selection.clone() : new Selection(d.sprite.width, d.sprite.height);
      s.invert();
      d.selection = s.isEmpty() ? null : s;
    });
    changed();
  },
  selectContent: () => {
    if (!needDoc()) return;
    const d = doc();
    commitFloating(d);
    const img = d.sprite.getCel(d.layerId, d.frame)?.image;
    if (!img || img.isEmpty()) return toast('The current cel is empty.', 'warn');
    d.change('Select Layer Content', () => { d.selection = new Selection(img.width, img.height, Uint8Array.from(img.data, (c) => (c >>> 24 ? 1 : 0))); });
    changed();
  },
  commitFloating: () => { commitFloating(doc()); app.emit('tool'); },
  cancel: () => {
    const d = doc();
    if (!d) return;
    if (d.floating) { d.undo(); changed(); app.emit('tool'); setStatus('Cancelled'); return; }
    if (d.playing) return commands.stop();
  },
  enter: () => { const d = doc(); if (d?.floating) return commands.commitFloating(); return commands.play(); },

  // ---- View
  toggleGrid: () => { app.view.grid = !app.view.grid; app.emit('settings'); requestRender(); },
  togglePixelGrid: () => { app.view.pixelGrid = !app.view.pixelGrid; app.emit('settings'); requestRender(); },
  tiled: (mode) => { app.view.tiled = app.view.tiled === mode ? 'none' : mode; app.emit('settings'); requestRender(); },
  toggleOnion: () => { app.view.onion = !app.view.onion; app.emit('settings'); changed(); },
  togglePreview: () => togglePanel('preview'),
  zoomIn: () => zoomStep(1),
  zoomOut: () => zoomStep(-1),
  zoom: (z) => zoomTo(z),
  fit: () => fit(),
  shortcuts: () => showShortcuts(),
  about: () => dialog({
    title: 'About KichiCreator Painter',
    cancel: null,
    body: h('div', { class: 'dialog-message' },
      h('p', {}, 'A pixel-art and animation editor that runs in the browser. It opens and saves .aseprite files, exports PNG, sprite sheets and GIFs, and saves to GitHub.'),
      h('p', {}, 'Your work is autosaved in this browser. Save to a file or to GitHub to keep it anywhere else.'),
      h('p', { class: 'hint' }, `Version ${appVersionNow()}`)),
  }),

  // ---- Palette
  loadPreset: (name) => {
    if (!needDoc()) return;
    doc().change('Load Palette', () => { sprite().palette = PALETTE_PRESETS[name].slice(); });
    changed();
  },
  paletteAdd: () => {
    if (!needDoc()) return;
    if (sprite().palette.length >= 256) return toast('A palette holds at most 256 colours.', 'warn');
    if (sprite().palette.some((c) => colorsMatch(c, app.fg))) return setStatus('That colour is already in the palette');
    doc().change('Add Color', () => sprite().palette.push(app.fg));
    changed();
  },
  paletteRemove: (i) => {
    if (!needDoc()) return;
    const pal = sprite().palette;
    if (i < 0 || i >= pal.length) i = pal.findIndex((c) => c === app.fg);
    if (i < 0) return toast('Click a palette colour to select it first.', 'warn');
    doc().change('Remove Color', () => pal.splice(i, 1));
    changed();
  },
  paletteSet: (i, c) => { doc().change('Edit Color', () => { sprite().palette[i] = c; }); changed(); },
  paletteEdit: async (i = selectedPaletteIndex()) => {
    if (!needDoc()) return;
    const pal = sprite().palette;
    if (i < 0 || i >= pal.length) return toast('Click a palette colour first.', 'warn');
    const old = pal[i];
    const sw = h('span', { class: 'edit-swatch' });
    const show = (v) => { const c = fromHex(v); sw.style.background = c === null ? 'transparent' : toHex(c, true); };
    const r = await dialog({
      title: `Edit Colour ${i}`,
      fields: [
        { name: 'hex', label: 'Colour (hex, with alpha if you like)', value: toHex(old, alpha(old) < 255).slice(1) },
        { name: 'swatch', label: 'Preview', type: 'custom', el: h('div', { class: 'edit-swatch-row' }, sw, h('button', { type: 'button', class: 'small', onclick: (e) => { const f = e.currentTarget.closest('form').querySelector('[name=hex]'); f.value = toHex(app.fg, alpha(app.fg) < 255).slice(1); show(f.value); } }, 'Use the foreground colour')) },
        ...(sprite().colorMode === 'indexed' ? [] : [{ name: 'replace', label: 'Also change this colour in the current layer', type: 'checkbox', value: false }]),
      ],
      body: sprite().colorMode === 'indexed' ? h('p', { class: 'dialog-message hint' }, 'Indexed: every pixel of this colour, in every layer and frame, changes with it.') : null,
      onRender: ({ inputs }) => { inputs.hex.addEventListener('input', () => show(inputs.hex.value)); show(inputs.hex.value); },
      validate: (v) => (fromHex(v.hex) === null ? 'Enter the colour as hex, such as 5a9e3c or 5a9e3c80.' : null),
    });
    if (!r) return;
    const c = fromHex(r.hex);
    const d = doc();
    commitFloating(d);
    d.change('Edit Colour', () => {
      pal[i] = c;
      if (d.sprite.colorMode === 'indexed') { if (i !== d.sprite.transparentIndex) recolorSprite(d.sprite, old >>> 0, c >>> 0); return; }
      if (r.replace) for (let f = 0; f < d.sprite.frames.length; f++) {
        const cel = d.sprite.getCel(d.layerId, f);
        if (cel && cel.image.data.includes(old)) d.sprite.celImage(d.layerId, f).data.forEach((px, k, arr) => { if (px === old) arr[k] = c; });
      }
    });
    if (app.fg === old) { app.fg = c; app.emit('colors'); }
    changed();
  },
  paletteInsert: (at = null) => {
    if (!needDoc()) return;
    const pal = sprite().palette;
    if (pal.length >= 256) return toast('A palette holds at most 256 colours.', 'warn');
    doc().change('Insert Colour', () => pal.splice(at == null ? pal.length : at, 0, app.fg));
    changed();
  },
  paletteMove: (from, to) => {
    const pal = sprite().palette;
    if (from === to || from < 0 || from >= pal.length) return;
    doc().change('Move Colour', () => { const [c] = pal.splice(from, 1); pal.splice(Math.min(to, pal.length), 0, c); });
    changed();
  },
  paletteSort: (by) => {
    if (!needDoc()) return;
    const pal = sprite().palette;
    const hsl = (c) => rgbToHsl(red(c), green(c), blue(c));
    const key = { hue: (c) => { const x = hsl(c); return x.s < 0.08 ? -1 + x.l : x.h * 10 + x.l; }, lightness: (c) => hsl(c).l, saturation: (c) => hsl(c).s }[by];
    doc().change('Sort Palette', () => {
      if (by === 'reverse') pal.reverse();
      else { const sorted = pal.slice().sort((a, b) => key(a) - key(b)); pal.splice(0, pal.length, ...sorted); }
    });
    changed();
  },
  paletteFromSprite: () => {
    if (!needDoc()) return;
    const pal = sprite().palette;
    const have = new Set(pal);
    const add = [];
    for (let f = 0; f < sprite().frames.length; f++) for (const c of sprite().renderFrame(f).data) {
      if (c >>> 24 && !have.has(c)) { have.add(c); add.push(c >>> 0); }
    }
    if (!add.length) return setStatus('Every colour in the sprite is in the palette already');
    const room = 256 - pal.length;
    doc().change('Add Sprite Colours', () => pal.push(...add.slice(0, room)));
    changed();
    if (add.length > room) toast(`${add.length - room} colours did not fit: a palette holds 256.`, 'warn');
    else setStatus(`Added ${add.length} colours`);
  },
  paletteRemoveUnused: () => {
    if (!needDoc()) return;
    const used = new Set();
    for (let f = 0; f < sprite().frames.length; f++) for (const c of sprite().renderFrame(f).data) used.add(c >>> 0);
    const pal = sprite().palette;
    const keep = pal.filter((c) => used.has(c));
    if (keep.length === pal.length) return setStatus('Every palette colour is used');
    const removed = pal.length - keep.length;
    doc().change('Remove Unused Colours', () => pal.splice(0, pal.length, ...keep));
    changed();
    setStatus(`Removed ${removed} unused colour${removed > 1 ? 's' : ''}`);
  },
  paletteImport: async () => {
    if (!needDoc()) return;
    const [file] = await pickFile('.gpl,.hex,.txt');
    if (!file) return;
    try {
      const pal = parsePaletteFile(file.name, await file.text());
      if (!pal.length) throw new Error('No colours found in that file.');
      doc().change('Import Palette', () => { sprite().palette = pal.slice(0, 256); });
      changed();
      setStatus(`Loaded ${pal.length} colours from ${file.name}`);
    } catch (e) { toast(e.message, 'error'); }
  },
  paletteExport: async () => {
    if (!needDoc()) return;
    const r = await dialog({ title: 'Export Palette', fields: [{ name: 'format', label: 'Format', type: 'select', value: 'gpl', options: [['gpl', 'GIMP palette (.gpl)'], ['hex', 'Hex list (.hex)']] }] });
    if (!r) return;
    const name = doc().name;
    if (r.format === 'gpl') download(exportGpl(sprite().palette, name), `${name}.gpl`, 'text/plain');
    else download(exportHexPalette(sprite().palette), `${name}.hex`, 'text/plain');
  },
  tool: (id) => selectTool(id),

  transform: () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc();
    if (d.floating) { selectTool('move'); return; }
    const img = d.sprite.getCel(d.layerId, d.frame)?.image;
    if (!d.selection && (!img || img.isEmpty())) return toast('There is nothing to transform on this cel.', 'warn');
    d.change('Transform');
    if (!d.selection) d.selection = new Selection(img.width, img.height, Uint8Array.from(img.data, (c) => (c >>> 24 ? 1 : 0)));
    liftSelection(d);
    selectTool('move');
    setStatus('Drag the handles to scale, just outside a corner to rotate (Shift snaps), Enter to drop');
    changed();
  },
  setFloating: (props) => {
    const f = doc()?.floating;
    if (!f) return;
    if (props.x != null) f.cx += props.x - f.x;
    if (props.y != null) f.cy += props.y - f.y;
    if (props.w != null) f.w = Math.max(1, Math.min(4096, Math.round(props.w)));
    if (props.h != null) f.h = Math.max(1, Math.min(4096, Math.round(props.h)));
    if (props.angle != null) f.angle = ((Number(props.angle) % 360) + 360) % 360;
    if (props.algo) { f.algo = props.algo; app.opts.rotationAlgo = props.algo; app.emit('settings'); }
    deriveFloating(f);
    changed('canvas');
    app.emit('floating');
  },

  // ---- Tiles
  offset: async () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), s = d.sprite;
    const r = await dialog({
      title: 'Offset (wrap around)',
      body: h('p', { class: 'dialog-message hint' }, 'Shifts the layer with what leaves one edge coming in at the other. Shifting by half the tile brings the seams to the middle, where you can paint over them.'),
      fields: [
        { name: 'dx', label: 'Right (px)', type: 'number', value: Math.floor(s.width / 2), min: -s.width, max: s.width },
        { name: 'dy', label: 'Down (px)', type: 'number', value: Math.floor(s.height / 2), min: -s.height, max: s.height },
        { name: 'all', label: 'Every frame of this layer', type: 'checkbox', value: false },
      ],
    });
    if (!r) return;
    commitFloating(d);
    d.change('Offset', () => {
      const frames = r.all ? s.frames.map((_, i) => i) : [d.frame];
      for (const cel of s.uniqueCels(d.layerId, frames)) cel.image = offsetImage(cel.image, r.dx | 0, r.dy | 0, d.selection?.mask || null);
    });
    changed();
  },
  offsetHalf: () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), s = d.sprite;
    commitFloating(d);
    d.change('Offset', () => {
      const cel = s.getCel(d.layerId, d.frame);
      if (cel) cel.image = offsetImage(cel.image, Math.floor(s.width / 2), Math.floor(s.height / 2));
    });
    changed();
    setStatus('Offset by half — the seams are now in the middle');
  },
  toggleWrap: () => { app.opts.wrap = !app.opts.wrap; app.emit('settings'); setStatus(app.opts.wrap ? 'Wrap drawing on: strokes continue across the edges' : 'Wrap drawing off'); },
  snapToPalette: async () => {
    if (!needDoc() || !editableLayer()) return;
    const d = doc(), s = d.sprite;
    if (!s.palette.length) return toast('The palette is empty.', 'warn');
    const r = await dialog({
      title: 'Snap to Palette',
      fields: [
        { name: 'dither', label: 'Dithering', type: 'select', value: 'none', options: [['none', 'None (nearest colour)'], ['ordered', 'Ordered (Bayer 4×4)']] },
        { name: 'all', label: 'Every frame of this layer', type: 'checkbox', value: false },
      ],
    });
    if (!r) return;
    commitFloating(d);
    d.change('Snap to Palette', () => {
      const frames = r.all ? s.frames.map((_, i) => i) : [d.frame];
      for (const cel of s.uniqueCels(d.layerId, frames)) cel.image = snapToPalette(cel.image, s.palette, { dither: r.dither, mask: d.selection?.mask || null });
    });
    changed();
  },
  makeRamp: async () => {
    if (!needDoc()) return;
    const swatches = h('div', { class: 'ramp-preview', 'aria-label': 'Ramp preview' });
    const draw = (v) => {
      const base = fromHex(v.base);
      swatches.innerHTML = '';
      if (base === null) return;
      for (const c of makeRamp(base, { steps: v.steps, hueShift: v.hue, contrast: v.contrast / 100 })) {
        swatches.append(h('span', { class: 'ramp-sw', title: toHex(c), style: { background: toHex(c) } }));
      }
    };
    const r = await dialog({
      title: 'New Colour Ramp',
      body: h('p', { class: 'dialog-message hint' }, 'A ramp from shadow to highlight around a base colour. Shadows lean towards blue and highlights towards yellow, as in most pixel art, so the ramp never looks flat.'),
      fields: [
        { name: 'base', label: 'Base colour (hex)', value: toHex(app.fg).slice(1) },
        { name: 'steps', label: 'Colours', type: 'number', min: 2, max: 16, value: 5 },
        { name: 'hue', label: 'Hue shift (°)', type: 'number', min: 0, max: 120, value: 40 },
        { name: 'contrast', label: 'Contrast (%)', type: 'number', min: 10, max: 100, value: 70 },
        { name: 'preview', label: 'Preview', type: 'custom', el: swatches },
      ],
      onRender: ({ inputs, values }) => { const upd = () => draw(values()); for (const el of Object.values(inputs)) el.addEventListener?.('input', upd); upd(); },
      validate: (v) => (fromHex(v.base) === null ? 'Enter the base colour as hex, such as 5a9e3c.' : null),
    });
    if (!r) return;
    const ramp = makeRamp(fromHex(r.base), { steps: r.steps, hueShift: r.hue, contrast: r.contrast / 100 });
    const pal = sprite().palette;
    const add = ramp.filter((c) => !pal.includes(c)).slice(0, 256 - pal.length);
    if (!add.length) return toast('The palette is full or has these colours already.', 'warn');
    doc().change('New Ramp', () => pal.push(...add));
    changed();
    setStatus(`Added a ramp of ${add.length} colours`);
  },
  importSheet: async () => {
    const [file] = await pickFile('.png,.gif,.jpg,.jpeg,.webp,.bmp');
    if (!file) return;
    let img;
    try { img = await files.decodeImageFile(new Uint8Array(await file.arrayBuffer()), file.type || 'image/png'); } catch (e) { return toast(`Could not read ${file.name}: ${e.message}`, 'error'); }
    const grid = app.doc?.sprite.gridSize || { w: 32, h: 32 };
    const r = await dialog({
      title: 'Import Sprite Sheet',
      body: h('p', { class: 'dialog-message hint' }, `${file.name}: ${img.width} × ${img.height} px. Each cell becomes a frame of a new sprite.`),
      fields: [
        { name: 'tw', label: 'Cell width', type: 'number', min: 1, max: img.width, value: Math.min(grid.w, img.width) },
        { name: 'th', label: 'Cell height', type: 'number', min: 1, max: img.height, value: Math.min(grid.h, img.height) },
        { name: 'margin', label: 'Border (px)', type: 'number', min: 0, max: 256, value: 0 },
        { name: 'spacing', label: 'Spacing (px)', type: 'number', min: 0, max: 256, value: 0 },
        { name: 'skipEmpty', label: 'Leave out empty cells', type: 'checkbox', value: true },
        { name: 'unique', label: 'Leave out repeated cells', type: 'checkbox', value: false },
      ],
      validate: (v) => (v.tw >= 1 && v.th >= 1 && v.tw <= img.width && v.th <= img.height ? null : 'The cell must fit in the image.'),
    });
    if (!r) return;
    let cells = sliceSheet(img, r.tw | 0, r.th | 0, { margin: r.margin | 0, spacing: r.spacing | 0, skipEmpty: r.skipEmpty }).map((c) => c.image);
    if (r.unique) cells = uniqueImages(cells);
    if (!cells.length) return toast('No cells found. Check the cell size and border.', 'warn');
    const s = new Sprite(r.tw | 0, r.th | 0, { palette: sprite0Palette(img) });
    s.gridSize = { w: r.tw | 0, h: r.th | 0 };
    cells.forEach((c, i) => { if (i > 0) s.addFrame(); s.setCel(s.layers[0].id, i, c); });
    addDoc(new Doc(s, file.name.replace(/\.[^.]+$/, '')));
    setStatus(`Imported ${cells.length} cells as frames`);
  },
  forgeTiles: () => tilesToSprite(),
  forgeSheet: () => sheetToSprite(),
  kcCheck: () => kichi().then((m) => m.checkConnection()),
  kcOpenTileset: () => kichi().then((m) => m.openTileset()),
  kcOpenObjects: () => kichi().then((m) => m.openObjectSet()),
  kcOpenAsset: () => kichi().then((m) => m.openAsset()),
  kcExportTileset: () => needDoc() && kichi().then((m) => m.exportTileset(doc())),
  kcExportObjects: () => needDoc() && kichi().then((m) => m.exportObjects(doc())),
  kcExportIcon: () => needDoc() && kichi().then((m) => m.exportItemIcon(doc())),
  kcExportPart: () => needDoc() && kichi().then((m) => m.exportCharacterPart(doc())),
  kcNewPart: () => kichi().then((m) => m.newCharacterPart()),
  kcEditor: () => { window.open(config.kichicreator?.editor || '/', 'kichicreator-editor'); },
  togglePanel: (id) => { togglePanel(id); },
  resetLayout: () => { resetLayout(); setStatus('Layout reset'); },
};

const kichi = () => import('./kichi.js');
const appVersionNow = () => localStorage.getItem('kcp.version') || 'dev';

function sprite0Palette(img) {
  const set = new Set();
  for (const c of img.data) { if (c >>> 24) set.add((c | 0xff000000) >>> 0); if (set.size > 256) return PALETTE_PRESETS.DB32.slice(); }
  return [...set];
}

function goFrame(f) {
  const d = doc();
  if (!d) return;
  commitFloating(d);
  d.frame = Math.max(0, Math.min(f, d.sprite.frames.length - 1));
  d.frameRange = null;
  changed('frame');
}

function moveLayer(dir) {
  if (!needDoc()) return;
  const d = doc();
  commitFloating(d);
  d.change('Move Layer', () => d.sprite.stepLayer(d.layerId, dir)) || d.history.undoStack.pop();
  changed();
}

function stepRow(dir) {
  const d = doc();
  if (!d) return;
  const rows = displayRows(d.sprite.layers);
  const k = rows.findIndex((r) => d.sprite.layers[r.index].id === d.layerId);
  const next = rows[k + dir];
  if (!next) return;
  commitFloating(d);
  d.layerId = d.sprite.layers[next.index].id;
  changed();
}

function rotateMask(mask, rotated, deg) {
  // Rotate a mask the same way as its image (mask shape is the pre-rotation image).
  const w = deg % 180 ? rotated.height : rotated.width, hh = deg % 180 ? rotated.width : rotated.height;
  const m = new PixelImage(w, hh, Uint32Array.from(mask));
  return Uint8Array.from(rotateImage(m, deg).data);
}

function flipSel(horizontal) {
  if (!needDoc()) return;
  const d = doc();
  if (d.floating) {
    d.change('Flip');
    const f = d.floating;
    const { image, mask } = f.src;
    f.src = { image: flipImage(image, horizontal), mask: Uint8Array.from(flipImage(new PixelImage(image.width, image.height, Uint32Array.from(mask)), horizontal).data) };
    deriveFloating(f);
    changed();
    return;
  }
  if (!d.selection) {
    editCel('Flip', (img) => flipImage(img, horizontal));
    return;
  }
  const b = d.selection.bounds();
  editCel('Flip', (img, mask) => transformRegion(img, mask, b, (r) => flipImage(r, horizontal)));
  // Flip the selection mask too.
  const sel = d.selection;
  const nm = new Uint8Array(sel.mask.length);
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    if (!sel.mask[y * sel.width + x]) continue;
    const nx = horizontal ? b.x + b.w - 1 - (x - b.x) : x, ny = horizontal ? y : b.y + b.h - 1 - (y - b.y);
    nm[ny * sel.width + nx] = 1;
  }
  sel.mask = nm;
  changed();
}

const untiledNote = (n) => { if (n) toast(`${n} tilemap layer${n > 1 ? 's' : ''} became image layer${n > 1 ? 's' : ''}: tiles cannot be scaled or turned. Layer › Convert to Tilemap makes tiles again.`, 'info', 6000); };

// Tile size and tileset for a new tilemap layer, or for turning a layer into one.
async function tilemapDialog(title, name, converting = false) {
  const sp = sprite();
  const g = sp.gridSize || { w: 16, h: 16 };
  const sets = sp.tilesets.map((t, i) => [String(i), `${t.name} (${t.tileW} × ${t.tileH}, ${t.tiles.length - 1} tiles)`]);
  return dialog({
    title,
    body: converting ? h('p', { class: 'dialog-message' }, 'The layer is cut into tiles from its top left; tiles that look the same are kept once. Drawing on it afterwards changes the tiles.') : null,
    fields: [
      ...(converting ? [] : [{ name: 'name', label: 'Layer name', value: name }]),
      { name: 'tileset', label: 'Tileset', type: 'select', value: 'new', options: [['new', 'A new tileset'], ...sets] },
      { name: 'tsname', label: 'Tileset name', value: `Tileset ${sp.tilesets.length + 1}` },
      { name: 'tw', label: 'Tile width (px)', type: 'number', value: g.w || 16, min: 1, max: 1024 },
      { name: 'th', label: 'Tile height (px)', type: 'number', value: g.h || 16, min: 1, max: 1024 },
    ],
    onRender: ({ inputs }) => {
      const sync = () => {
        const ts = inputs.tileset.value === 'new' ? null : sp.tilesets[Number(inputs.tileset.value)];
        for (const n of ['tsname', 'tw', 'th']) inputs[n].closest('.field').hidden = !!ts;
      };
      inputs.tileset.addEventListener('change', sync); sync();
    },
    validate: (v) => (v.tileset !== 'new' || (v.tw >= 1 && v.th >= 1 && v.tw <= 1024 && v.th <= 1024) ? null : 'Tiles are 1 to 1024 pixels a side.'),
  }).then((r) => {
    if (!r) return null;
    if (r.tileset !== 'new') { const ts = sp.tilesets[Number(r.tileset)]; r.tw = ts.tileW; r.th = ts.tileH; }
    r.tw |= 0; r.th |= 0;
    return r;
  });
}

async function adjustDialog(title, fields, fn) {
  if (!needDoc() || !editableLayer()) return;
  const d = doc();
  commitFloating(d);
  const img = d.sprite.celImage(d.layerId, d.frame);
  const original = img.clone();
  const mask = d.selection?.mask || null;
  const preview = (v) => { img.data.set(fn(original, v, mask).data); requestRender(); };
  const r = await dialog({
    title,
    fields: fields.map((f) => ({ ...f, type: 'number', value: 0, step: 1 })),
    onRender: ({ inputs, values }) => { for (const el of Object.values(inputs)) el.addEventListener('input', () => preview(values())); },
  });
  img.data.set(original.data);
  if (!r) { requestRender(); return; }
  editCel(title, (src) => fn(src, r, mask));
}

async function tagDialog(index, from, to) {
  const d = doc();
  const s = d.sprite;
  const t = index != null ? s.tags[index] : null;
  const colors = ['#000000', '#e05050', '#e09030', '#d0c030', '#50b050', '#3090d0', '#7050d0', '#c050a0'];
  const r = await dialog({
    title: t ? 'Tag Properties' : 'New Tag',
    fields: [
      { name: 'name', label: 'Name', value: t?.name || `Tag ${s.tags.length + 1}` },
      { name: 'from', label: 'From frame', type: 'number', min: 1, max: s.frames.length, value: from + 1 },
      { name: 'to', label: 'To frame', type: 'number', min: 1, max: s.frames.length, value: to + 1 },
      { name: 'direction', label: 'Direction', type: 'select', value: t?.direction || 'forward', options: [['forward', 'Forward'], ['reverse', 'Reverse'], ['pingpong', 'Ping-pong'], ['pingpong-reverse', 'Ping-pong reverse']] },
      { name: 'repeat', label: 'Repeat (0 = loop forever)', type: 'number', min: 0, max: 65535, value: t?.repeat || 0 },
      { name: 'color', label: 'Colour', type: 'select', value: t ? toHex(t.color ?? 0) : colors[(s.tags.length % 7) + 1], options: colors.map((c) => [c, c]) },
      ...(t ? [{ name: 'remove', label: 'Delete this tag', type: 'checkbox', value: false }] : []),
    ],
    validate: (v) => (v.from >= 1 && v.to >= v.from && v.to <= s.frames.length ? (v.name.trim() ? null : 'Give the tag a name.') : `Frames must be within 1–${s.frames.length}, with From ≤ To.`),
  });
  if (!r) return;
  d.change(t ? 'Tag Properties' : 'New Tag', () => {
    if (t && r.remove) { s.tags.splice(index, 1); return; }
    const tag = { name: r.name.trim(), from: r.from - 1, to: r.to - 1, direction: r.direction, repeat: r.repeat | 0, color: fromHex(r.color) };
    if (t) s.tags[index] = tag; else s.tags.push(tag);
    s.tags.sort((a, b) => a.from - b.from);
  });
  changed();
}

export function run(name, ...args) {
  const fn = commands[name];
  if (!fn) { console.warn('Unknown command', name); return; }
  try {
    const r = fn(...args);
    if (r?.catch) r.catch((e) => { console.error(e); toast(e.message || String(e), 'error', 6000); });
    return r;
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), 'error', 6000);
  }
}

// ---- Menus and shortcuts ---------------------------------------------------------------

// [label, command, args, shortcut]  — '-' is a separator, { label, items } a submenu.
// A menu entry for something planned but not built yet: shown greyed out with a "Soon" badge.
export const soon = (label, why) => ({ soon: true, label, why });
export const SOON_KC = 'Needs a KichiCreator change first (see the requests for the admin in docs/kichicreator-integration.md).';

export const MENUS = [
  { label: 'File', items: [
    ['New…', 'newFile', [], 'Ctrl+N'],
    ['Open…', 'open', [], 'Ctrl+O'],
    ['Open from GitHub…', 'openGitHub', [], 'Ctrl+Alt+O', null, () => config.github],
    [() => `Open from ${config.server?.label}…`, 'openServer', [], '', null, () => !!config.server],
    ['Reopen Closed File', 'reopenClosed', [], 'Ctrl+Shift+T'],
    '-',
    ['Save', 'save', [], 'Ctrl+S'],
    ['Save As…', 'saveAs', [], 'Ctrl+Shift+S'],
    ['Save to GitHub…', 'saveGitHub', [], 'Ctrl+Alt+S', null, () => config.github],
    [() => `Save to ${config.server?.label}…`, 'saveServer', [], '', null, () => !!config.server],
    '-',
    ['Export PNG…', 'exportPNG', [], 'Ctrl+Alt+Shift+S'],
    ['Export Sprite Sheet…', 'exportSheet', [], 'Ctrl+E'],
    ['Export GIF…', 'exportGIF', [], ''],
    ['Export Slices…', 'exportSlices', [], ''],
    '-',
    ['Sign in to GitHub…', 'githubSignIn', [], '', null, () => config.github],
    ['Sign out of GitHub', 'githubSignOut', [], '', null, () => config.github],
    '-',
    ['Close', 'closeDoc', [], 'Ctrl+W'],
  ] },
  { label: 'Edit', items: [
    ['Undo', 'undo', [], 'Ctrl+Z'],
    ['Redo', 'redo', [], 'Ctrl+Y'],
    '-',
    ['Cut', 'cut', [], 'Ctrl+X'],
    ['Copy', 'copy', [], 'Ctrl+C'],
    ['Copy Merged', 'copyMerged', [], 'Ctrl+Shift+C'],
    ['Paste', 'paste', [], 'Ctrl+V'],
    ['Clear', 'clear', [], 'Del'],
    '-',
    ['Fill', 'fill', [], 'F'],
    ['Stroke', 'stroke', [], 'S'],
    '-',
    ['Transform', 'transform', [], 'Ctrl+Alt+T'],
    ['Flip Horizontal', 'flipH', [], 'Shift+H'],
    ['Flip Vertical', 'flipV', [], 'Shift+V'],
    { label: 'Rotate', items: [
      ['180°', 'rotateSel', [180], ''],
      ['90° CW', 'rotateSel', [90], ''],
      ['90° CCW', 'rotateSel', [270], ''],
    ] },
    '-',
    ['Replace Color…', 'replaceColor', [], 'Shift+R'],
    ['Invert Color', 'invert', [], ''],
    ['Outline…', 'outline', [], 'Shift+O'],
    { label: 'Adjustments', items: [
      ['Hue/Saturation…', 'hueSaturation', [], 'Ctrl+U'],
      ['Brightness/Contrast…', 'brightnessContrast', [], ''],
      ['Snap to Palette…', 'snapToPalette', [], ''],
    ] },
    '-',
    ['New Brush from Selection', 'newBrush', [], 'Ctrl+B'],
    ['Keyboard Shortcuts', 'shortcuts', [], 'Ctrl+Alt+Shift+K'],
  ] },
  { label: 'Sprite', items: [
    ['Properties…', 'spriteProperties', [], 'Ctrl+P'],
    '-',
    ['Canvas Size…', 'canvasSize', [], 'C'],
    ['Sprite Size…', 'spriteSize', [], 'Ctrl+Alt+I'],
    { label: 'Rotate Canvas', items: [
      ['180°', 'rotateCanvas', [180], ''],
      ['90° CW', 'rotateCanvas', [90], ''],
      ['90° CCW', 'rotateCanvas', [270], ''],
    ] },
    ['Flip Canvas Horizontal', 'flipCanvas', [true], ''],
    ['Flip Canvas Vertical', 'flipCanvas', [false], ''],
    '-',
    ['Crop to Selection', 'crop', [], ''],
    ['Trim', 'trim', [], ''],
    '-',
    { label: 'Color Mode', items: [
      ['RGB Color', 'colorMode', ['rgb'], '', () => (app.doc?.sprite.colorMode || 'rgb') === 'rgb'],
      ['Indexed', 'colorMode', ['indexed'], '', () => app.doc?.sprite.colorMode === 'indexed'],
    ] },
    ['Slices…', 'slicesDialog', [], ''],
    ['New Slice', 'newSlice', [], ''],
  ] },
  { label: 'Layer', items: [
    ['New Layer', 'newLayer', [], 'Shift+N'],
    ['New Group', 'newGroup', [], ''],
    ['Put in a New Group', 'groupLayer', [], ''],
    ['New Reference Layer from File…', 'newReferenceLayer', [], ''],
    ['Duplicate', 'duplicateLayer', [], ''],
    ['Delete Layer', 'removeLayer', [], ''],
    ['Properties…', 'layerProperties', [], 'Shift+P'],
    ['Show/Hide', 'toggleVisible', [], 'Shift+X'],
    ['Lock/Unlock', 'toggleLock', [], ''],
    ['Fold/Unfold Group', 'toggleCollapsed', [], ''],
    '-',
    ['Move Up', 'layerUp', [], ''],
    ['Move Down', 'layerDown', [], ''],
    ['Merge Down', 'mergeDown', [], ''],
    ['Flatten', 'flatten', [], ''],
    '-',
    ['New Tilemap Layer…', 'newTilemapLayer', [], ''],
    ['Convert to Tilemap…', 'convertToTilemap', [], ''],
    ['Convert to Normal Layer', 'convertToLayer', [], ''],
    ['Remove Unused Tiles', 'removeUnusedTiles', [], ''],
    ['Tileset → New Sprite', 'tilesetToSprite', [], ''],
  ] },
  { label: 'Frame', items: [
    ['New Frame', 'newFrame', [], 'Alt+N'],
    ['New Empty Frame', 'newEmptyFrame', [], 'Alt+B'],
    ['Remove Frame', 'removeFrame', [], 'Alt+C'],
    ['Frame Properties…', 'frameProperties', [], 'P'],
    ['Reverse Frames', 'reverseFrames', [], 'Alt+I'],
    '-',
    ['New Tag…', 'newTag', [], ''],
    '-',
    ['Copy Frames', 'copyFrames', [], ''],
    ['Paste Frames', 'pasteFrames', [], ''],
    ['Duplicate Frames', 'duplicateFrames', [], ''],
    ['Cel Properties…', 'celProperties', [], ''],
    ['Link Cels', 'linkCels', [], ''],
    ['Unlink Cel', 'unlinkCel', [], ''],
    '-',
    ['Play Animation', 'enter', [], 'Enter'],
    ['First Frame', 'firstFrame', [], 'Home'],
    ['Previous Frame', 'prevFrame', [], 'Left'],
    ['Next Frame', 'nextFrame', [], 'Right'],
    ['Last Frame', 'lastFrame', [], 'End'],
    ['Previous Frame in Tag', 'prevFrameInTag', [], ','],
    ['Next Frame in Tag', 'nextFrameInTag', [], '.'],
  ] },
  { label: 'Tiles', items: [
    ['Wrap Drawing (seamless)', 'toggleWrap', [], '', () => !!app.opts.wrap],
    ['Offset by Half', 'offsetHalf', [], 'Shift+F'],
    ['Offset…', 'offset', [], ''],
    ['Tiled View', 'tiled', ['both'], '', () => app.view.tiled === 'both'],
    '-',
    ['Import Sprite Sheet…', 'importSheet', [], 'Ctrl+I'],
    ['New Colour Ramp…', 'makeRamp', [], ''],
    ['Snap to Palette…', 'snapToPalette', [], ''],
    '-',
    ['Tile Forge', 'togglePanel', ['forge'], '', () => isPanelOpen('forge')],
    ['Tile Properties', 'togglePanel', ['tileprops'], '', () => isPanelOpen('tileprops')],
    ['Forge Tiles → New Sprite', 'forgeTiles', [], ''],
    ['Forge Terrain Sheet → New Sprite', 'forgeSheet', [], ''],
  ] },
  { label: 'KichiCreator', visible: () => !!config.kichicreator, items: [
    ['Open Tileset…', 'kcOpenTileset', [], ''],
    ['Open Object Set…', 'kcOpenObjects', [], ''],
    ['Open a Picture from the Asset Library…', 'kcOpenAsset', [], ''],
    '-',
    ['Export as Tileset…', 'kcExportTileset', [], ''],
    ['Export as Objects…', 'kcExportObjects', [], ''],
    ['Export as Item Icon…', 'kcExportIcon', [], ''],
    ['Export as Character Part…', 'kcExportPart', [], ''],
    '-',
    ['New Character Part (LPC sheet)…', 'kcNewPart', [], ''],
    soon('Export as Monster Sheet…', SOON_KC + ' (R5: monster, animal and NPC sheets)'),
    soon('New Item from This Icon…', SOON_KC + ' (R6: new items from Painter)'),
    '-',
    ['Check the Connection', 'kcCheck', [], ''],
    ['Open the KichiCreator Editor', 'kcEditor', [], ''],
  ] },
  { label: 'Select', items: [
    ['All', 'selectAll', [], 'Ctrl+A'],
    ['Deselect', 'deselect', [], 'Ctrl+D'],
    ['Reselect', 'reselect', [], 'Ctrl+Shift+D'],
    ['Inverse', 'invertSelection', [], 'Ctrl+Shift+I'],
    ['Layer Content', 'selectContent', [], 'Ctrl+T'],
  ] },
  { label: 'View', items: [
    ['Show Grid', 'toggleGrid', [], "Ctrl+'", () => app.view.grid],
    ['Show Pixel Grid', 'togglePixelGrid', [], "Ctrl+Shift+'", () => app.view.pixelGrid],
    ['Onion Skin', 'toggleOnion', [], 'F3', () => app.view.onion],
    ['Show Slices', 'toggleSlices', [], '', () => app.view.slices !== false],
    ['Preview', 'togglePreview', [], 'F7', () => isPanelOpen('preview')],
    ['Timeline Thumbnails', 'toggleThumbnails', [], 'F6', () => app.view.thumbnails],
    ['Simple Mode', 'simpleMode', [], '', () => !!app.view.simple],
    { label: 'Theme', items: [
      ['Dark', 'theme', ['dark'], '', () => app.view.theme === 'dark'],
      ['Light', 'theme', ['light'], '', () => app.view.theme === 'light'],
      ['Match the Device', 'theme', ['system'], '', () => app.view.theme === 'system'],
    ] },
    { label: 'Tiled Mode', items: [
      ['Both Axes', 'tiled', ['both'], '', () => app.view.tiled === 'both'],
      ['X Axis', 'tiled', ['x'], '', () => app.view.tiled === 'x'],
      ['Y Axis', 'tiled', ['y'], '', () => app.view.tiled === 'y'],
    ] },
    '-',
    ['Zoom In', 'zoomIn', [], 'Ctrl++'],
    ['Zoom Out', 'zoomOut', [], 'Ctrl+-'],
    ['Fit to Window', 'fit', [], 'Ctrl+0'],
    ['Actual Size', 'zoom', [1], '1'],
    '-',
    ['Next Tab', 'nextTab', [1], 'Ctrl+Tab'],
    ['Previous Tab', 'nextTab', [-1], 'Ctrl+Shift+Tab'],
  ] },
  { label: 'Window', items: () => [
    ...allPanels().map((id) => [panelTitle(id), 'togglePanel', [id], '', () => isPanelOpen(id)]),
    '-',
    ['Reset Layout', 'resetLayout', [], ''],
  ] },
  { label: 'Help', items: [
    ['Keyboard Shortcuts', 'shortcuts', [], ''],
    ['About', 'about', [], ''],
  ] },
];

// Shortcuts not shown in menus (Aseprite defaults).
export const EXTRA_SHORTCUTS = [
  ['M', 'tool', ['rect-marquee']], ['Shift+M', 'tool', ['ellipse-marquee']], ['Q', 'tool', ['lasso']], ['W', 'tool', ['magic-wand']],
  ['B', 'tool', ['pencil']], ['Shift+B', 'tool', ['spray']], ['E', 'tool', ['eraser']], ['I', 'tool', ['eyedropper']],
  ['H', 'tool', ['hand']], ['V', 'tool', ['move']], ['Z', 'tool', ['zoom']], ['G', 'tool', ['bucket']], ['Shift+G', 'tool', ['gradient']],
  ['L', 'tool', ['line']], ['U', 'toolCycle', ['rect', 'filled-rect']], ['Shift+U', 'toolCycle', ['ellipse', 'filled-ellipse']],
  ['D', 'tool', ['contour']], ['T', 'tool', ['text']], ['K', 'tool', ['tile']], ['Shift+C', 'tool', ['slice']],
  ['X', 'swapColors', []], ['Esc', 'cancel', []], ['Enter', 'enter', []],
  ['Ctrl+R', 'redo', []], ['Ctrl+Shift+Z', 'redo', []], ['Backspace', 'clear', []], ['F2', 'layerProperties', []],
  ['Up', 'nextLayer', []], ['Down', 'prevLayer', []],
  ['+', 'brushSize', [1]], ['=', 'brushSize', [1]], ['-', 'brushSize', [-1]],
  ['[', 'paletteStep', [-1]], [']', 'paletteStep', [1]], ['9', 'paletteStep', [-1]], ['0', 'paletteStep', [1]],
  ['2', 'zoom', [2]], ['3', 'zoom', [4]], ['4', 'zoom', [8]], ['5', 'zoom', [16]], ['6', 'zoom', [32]],
  ['Ctrl+=', 'zoomIn', []], ['Ctrl+Shift+=', 'zoomIn', []],
  ['Shift+1', 'layerOpacity', [64]], ['Shift+2', 'layerOpacity', [128]], ['Shift+3', 'layerOpacity', [192]], ['Shift+4', 'layerOpacity', [255]],
  ['Ctrl+PageDown', 'nextTab', [1]], ['Ctrl+PageUp', 'nextTab', [-1]], ['Ctrl+Alt+O', 'openGitHub', []],
  ['Ctrl+Space', 'commandPalette', []],
];

commands.toolCycle = (a, b) => selectTool(app.tool === a ? b : a);

// ---- Changing shortcuts -----------------------------------------------------------------

const KEYS_STORE = 'pixel-studio.shortcuts';
let overrides = {};
try { overrides = JSON.parse(localStorage.getItem(KEYS_STORE) || '{}') || {}; } catch { overrides = {}; }

const EXTRA_LABELS = {
  swapColors: 'Swap colours', cancel: 'Cancel paste or move', enter: 'Drop pasted pixels / play', redo: 'Redo',
  clear: 'Clear', layerProperties: 'Layer properties', nextLayer: 'Next layer up', prevLayer: 'Next layer down',
  brushSize: 'Brush size', paletteStep: 'Palette colour', zoom: 'Zoom', zoomIn: 'Zoom in', layerOpacity: 'Layer opacity',
  nextTab: 'Tab', openGitHub: 'Open from GitHub…', commandPalette: 'Command palette',
};
const TOOL_LABELS = { 'rect-marquee': 'Rectangular Marquee', 'ellipse-marquee': 'Elliptical Marquee', lasso: 'Lasso', 'magic-wand': 'Magic Wand', pencil: 'Pencil', spray: 'Spray', eraser: 'Eraser', eyedropper: 'Eyedropper', hand: 'Hand', move: 'Move', zoom: 'Zoom', bucket: 'Paint Bucket', gradient: 'Gradient', line: 'Line', contour: 'Contour', text: 'Text', tile: 'Tile Brush', slice: 'Slice' };

function extraLabel(cmd, args) {
  if (cmd === 'tool') return `Tool › ${TOOL_LABELS[args[0]] || args[0]}`;
  if (cmd === 'toolCycle') return `Tool › ${args[0] === 'rect' ? 'Rectangle / Filled Rectangle' : 'Ellipse / Filled Ellipse'}`;
  const base = EXTRA_LABELS[cmd] || cmd;
  if (cmd === 'brushSize') return `${base} ${args[0] > 0 ? 'up' : 'down'}`;
  if (cmd === 'paletteStep') return `${base} ${args[0] > 0 ? 'next' : 'previous'}`;
  if (cmd === 'zoom') return `${base} ${args[0] * 100}%`;
  if (cmd === 'layerOpacity') return `${base} ${Math.round((args[0] / 255) * 100)}%`;
  if (cmd === 'nextTab') return `${base} ${args[0] > 0 ? 'next' : 'previous'}`;
  return base;
}

// Every command that can have a key: { id, label, cmd, args, def, key }.
export function allBindings() {
  const out = [];
  const add = (label, cmd, args = [], def = '') => {
    const id = `${cmd}:${JSON.stringify(args)}@${def}`;
    out.push({ id, label, cmd, args, def, key: id in overrides ? overrides[id] : def });
  };
  const walk = (items, prefix) => {
    for (const it of items) {
      if (it === '-' || it.soon) continue;
      if (it.items) { walk(typeof it.items === 'function' ? it.items() : it.items, `${prefix}${it.label} › `); continue; }
      if (it[5] && !it[5]()) continue;
      const label = typeof it[0] === 'function' ? it[0]() : it[0];
      add(prefix + label.replace('…', ''), it[1], it[2] || [], it[3] || '');
    }
  };
  for (const m of MENUS) if (m.label !== 'Window' && (!m.visible || m.visible())) walk(typeof m.items === 'function' ? m.items() : m.items, `${m.label} › `);
  for (const [k, c, a] of EXTRA_SHORTCUTS) add(extraLabel(c, a), c, a, k);
  return out;
}

// The key shown and used for a menu item.
export function keyFor(cmd, args = [], def = '') {
  const id = `${cmd}:${JSON.stringify(args)}@${def}`;
  return id in overrides ? overrides[id] : def;
}

// Give binding `id` the key `combo` ('' for none); any other command with that key loses it.
export function setShortcut(id, combo) {
  if (combo) {
    const n = normalizeCombo(combo);
    for (const b of allBindings()) if (b.id !== id && b.key && normalizeCombo(b.key) === n) overrides[b.id] = '';
  }
  overrides[id] = combo;
  localStorage.setItem(KEYS_STORE, JSON.stringify(overrides));
  app.emit('shortcuts');
}

export function resetShortcuts() {
  overrides = {};
  localStorage.removeItem(KEYS_STORE);
  app.emit('shortcuts');
}

// ctrl+shift+k -> Ctrl+Shift+K
export function displayCombo(norm) {
  return norm.split('+').filter(Boolean).map((p) => ({ ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', space: 'Space', esc: 'Esc', del: 'Del', pageup: 'PageUp', pagedown: 'PageDown', backspace: 'Backspace', enter: 'Enter', tab: 'Tab', home: 'Home', end: 'End', left: 'Left', right: 'Right', up: 'Up', down: 'Down' }[p] || (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))).join('+').replace(/\+\+$/, '++');
}

// ---- Command palette ----------------------------------------------------------------------

commands.commandPalette = () => {
  if (document.querySelector('.cmd-palette')) return;
  const items = allBindings().filter((b) => !['cancel', 'enter'].includes(b.cmd));
  const input = h('input', { class: 'cmd-input', placeholder: 'Type a command…', 'aria-label': 'Command', spellcheck: 'false', autocomplete: 'off' });
  const list = h('div', { class: 'cmd-list', role: 'listbox' });
  const box = h('div', { class: 'cmd-palette', role: 'dialog', 'aria-label': 'Command palette' }, input, list);
  const overlay = h('div', { class: 'overlay cmd-overlay' }, box);
  let shown = [], sel = 0;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', key, true); };
  const go = (b) => { close(); run(b.cmd, ...b.args); };
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = items.filter((b) => words.every((w) => b.label.toLowerCase().includes(w))).slice(0, 60);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = '';
    shown.forEach((b, i) => list.append(h('button', { class: 'menu-item' + (i === sel ? ' current' : ''), role: 'option', 'aria-selected': String(i === sel), onclick: () => go(b) },
      h('span', {}, b.label), h('span', { class: 'kbd' }, b.key || ''))));
    if (!shown.length) list.append(h('div', { class: 'hint cmd-none' }, 'No command matches.'));
    list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (shown[sel]) go(shown[sel]); }
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', key, true);
  document.body.append(overlay);
  draw();
  input.focus();
};

export function shortcutTable() {
  const table = new Map();
  for (const b of allBindings()) {
    if (!b.key) continue;
    const k = normalizeCombo(b.key);
    if (!table.has(k)) table.set(k, [b.cmd, b.args]);
  }
  return table;
}

export function normalizeCombo(s) {
  const parts = s.split('+');
  let key = parts.pop();
  if (key === '' && s.endsWith('++')) { parts.pop(); key = '+'; }
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const k = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  return `${mods.has('ctrl') ? 'ctrl+' : ''}${mods.has('alt') ? 'alt+' : ''}${mods.has('shift') ? 'shift+' : ''}${k}`;
}

const KEY_NAMES = { ' ': 'space', Escape: 'esc', Delete: 'del', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', PageUp: 'pageup', PageDown: 'pagedown' };

// Build the combo string for a keyboard event, matching normalizeCombo.
export function eventCombo(e) {
  let key = KEY_NAMES[e.key] || e.key;
  // Use the physical key for letters/digits so Shift and Alt don't change them.
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (e.code === 'Quote') key = "'";
  else if (e.code === 'Equal') key = e.shiftKey && !e.ctrlKey && !e.metaKey ? '+' : '=';
  else if (e.code === 'Minus') key = '-';
  else if (e.code === 'NumpadAdd') key = '+';
  else if (e.code === 'NumpadSubtract') key = '-';
  else if (e.code === 'BracketLeft') key = '[';
  else if (e.code === 'BracketRight') key = ']';
  else if (e.code === 'Comma') key = ',';
  else if (e.code === 'Period') key = '.';
  key = key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  const shift = e.shiftKey && !(key === '+' && !ctrl && e.code === 'Equal');
  return `${ctrl ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${shift ? 'shift+' : ''}${key}`;
}

function showShortcuts() {
  const body = h('div', { class: 'shortcut-list' });
  const filter = h('input', { class: 'shortcut-filter', placeholder: 'Find a command…', 'aria-label': 'Find a command', spellcheck: 'false' });
  const draw = () => {
    const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = allBindings().filter((b) => words.every((w) => b.label.toLowerCase().includes(w) || (b.key || '').toLowerCase().includes(w)));
    body.innerHTML = '';
    body.append(h('table', {}, h('tbody', {}, rows.map((b) => {
      const kbd = h('kbd', { class: b.key === b.def ? '' : 'changed' }, b.key || '—');
      const change = h('button', { type: 'button', class: 'small', 'data-binding': b.id, onclick: () => capture(b, kbd, change) }, 'Change');
      return h('tr', {}, h('td', {}, b.label), h('td', {}, kbd), h('td', {}, change));
    }))));
  };
  // Wait for the next key press and make it this command's shortcut.
  const capture = (b, kbd, btn) => {
    kbd.textContent = 'Press keys…';
    btn.disabled = true;
    const onKey = (e) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      window.removeEventListener('keydown', onKey, true);
      if (e.key === 'Escape') { draw(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { setShortcut(b.id, ''); draw(); return; }
      setShortcut(b.id, displayCombo(eventCombo(e)));
      draw();
    };
    window.addEventListener('keydown', onKey, true);
  };
  filter.addEventListener('input', draw);
  draw();
  dialog({
    title: 'Keyboard Shortcuts',
    cancel: null,
    ok: 'Done',
    width: 'min(720px, 96vw)',
    body: h('div', {},
      h('p', { class: 'dialog-message hint' }, 'The defaults are Aseprite\'s. Change gives a command the next keys you press; Backspace removes its shortcut. A key already in use moves to the new command. Hold Space for the Hand tool, Alt for the Eyedropper, Ctrl for Move.'),
      h('div', { class: 'shortcut-tools' }, filter, h('button', { type: 'button', class: 'small', onclick: () => { resetShortcuts(); draw(); } }, 'Reset all')),
      body),
  });
}
