// KichiCreator integration: open and save the game's own tilesets, object sets and
// pictures, and export art as tilesets, objects, item icons and character parts that the
// KichiCreator editor lists straight away. Uses the editor's own requests (see
// docs/kichicreator-integration.md); appears when the settings name a KichiCreator server.
import { app, addDoc, Doc, changed } from './state.js';
import { h, dialog, toast, setStatus } from './ui.js';
import { config } from './config.js';
import { commitFloating } from './canvasview.js';
import { decodeImageFile } from './files.js';
import { KichiClient, toKey } from '../kichi/client.js';
import { TILESET, OBJECT_SET, ITEM, PART, tilesetRow, objectSetRow, findShapes, packAtlas, objectIds, isLpcSheet, LPC_SHEET, animatedSheet, flagsFromRow } from '../kichi/rows.js';
import { encodePNG } from '../io/png.js';
import { Sprite } from '../core/sprite.js';
import { PixelImage } from '../core/image.js';
import { PALETTE_PRESETS } from '../io/palette.js';
import { sliceKey } from '../core/slices.js';

export const kichiOn = () => !!config.kichicreator;
const label = () => config.kichicreator?.label || 'KichiCreator';
let client = null;
const kc = () => {
  if (!config.kichicreator) throw new Error('No KichiCreator server is set up for this Painter.');
  if (!client || client._cfg !== config.kichicreator) { client = new KichiClient(config.kichicreator); client._cfg = config.kichicreator; }
  return client;
};

// Other tabs on this site (the KichiCreator editor) can listen and reload what changed.
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('kichicreator') : null;
const announce = (contentType, key, revision) => channel?.postMessage({ type: 'content-saved', contentType, key, revision, from: 'painter' });

const OBJECT_KINDS = ['prop', 'tree', 'rock', 'plant', 'bush', 'flower', 'building', 'furniture', 'decoration', 'light', 'sign', 'fence'];
const PART_LAYERS = ['hair_front', 'facial_hair', 'eyes', 'expression', 'eyebrows', 'hat', 'helmet', 'torso', 'jacket', 'cape', 'arms', 'hands', 'legs', 'feet', 'belt', 'weapon', 'shield', 'backpack', 'quiver', 'accessory'];
const BODY_TYPES = ['male', 'female', 'muscular', 'teen', 'pregnant', 'child'];
const PREFS = 'pixel-studio.kichi';
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch { return {}; } };
const savePrefs = (p) => localStorage.setItem(PREFS, JSON.stringify({ ...prefs(), ...p }));

function picture(doc) {
  commitFloating(doc);
  return doc.sprite.renderFrame(doc.frame); // reference layers are left out
}

async function upload(image, name, tags) {
  const png = await encodePNG(image);
  if (png.length > 16 * 1048576) throw new Error(`The picture is ${(png.length / 1048576).toFixed(1)} MB: ${label()} takes 16 MB at most.`);
  return kc().uploadAsset(png, { name, tags: [...tags, 'painter'] });
}

function existingNote(found) {
  return found ? `${found.row.name || found.row.key} is already in ${label()}: this replaces its picture and keeps what was set there.` : `A new one in ${label()}.`;
}

// ---- Export: tileset ----------------------------------------------------------------------

export async function exportTileset(doc, { silent = false } = {}) {
  const s = doc.sprite, src = doc.source?.kichi === TILESET ? doc.source : null;
  const o = { animate: s.frames.length > 1, frameMs: s.frames[0].duration, ...(src?.opts || { name: doc.name, key: toKey(doc.name, 'tileset'), cell: s.gridSize?.w || 32, terrain: s.width % ((s.gridSize?.w || 32) * 3) === 0 && s.height % ((s.gridSize?.w || 32) * 6) === 0 }) };
  let r = o;
  if (!silent) {
    const note = h('p', { class: 'dialog-message hint' }, '…');
    r = await dialog({
      title: `Export as Tileset to ${label()}`,
      body: note,
      fields: [
        { name: 'name', label: 'Name', value: o.name },
        { name: 'key', label: 'Key (letters, digits, - and _)', value: o.key },
        { name: 'cell', label: 'Tile size (px)', type: 'number', min: 8, max: 256, value: o.cell },
        { name: 'flagsNote', label: 'Tile settings', type: 'custom', el: h('span', { class: 'hint' }, `${Object.keys(s.meta?.tiles || {}).filter((k) => /^\d+$/.test(k)).length} tiles have settings (Tile Properties panel)`) },
        { name: 'terrain', label: 'Make Terrain-brush terrains from its LPC 3 × 6 blocks', type: 'checkbox', value: o.terrain },
        ...(s.frames.length > 1 ? [
          { name: 'animate', label: `Animated: every tile plays the ${s.frames.length} frames`, type: 'checkbox', value: o.animate },
          { name: 'frameMs', label: 'Each frame (ms)', type: 'number', min: 16, max: 10000, value: o.frameMs },
        ] : []),
      ],
      onRender: ({ inputs }) => {
        const check = async () => { try { note.textContent = existingNote(await kc().row(TILESET, toKey(inputs.key.value))); } catch (e) { note.textContent = e.message; } };
        inputs.name.addEventListener('input', () => { if (!src) inputs.key.value = toKey(inputs.name.value, 'tileset'); check(); });
        inputs.key.addEventListener('change', check);
        check();
      },
      validate: (v) => {
        const c = v.cell | 0;
        if (c < 8 || c > 256) return 'Tiles are 8 to 256 pixels.';
        if (s.width % c || s.height % c) return `The sprite (${s.width} × ${s.height}) is not a whole number of ${c}-pixel tiles. Change its canvas size or the tile size.`;
        return null;
      },
    });
    if (!r) return null;
  }
  const key = toKey(r.key, 'tileset');
  setStatus(`Exporting ${key} to ${label()}…`);
  const animate = r.animate && s.frames.length > 1;
  commitFloating(doc);
  const first = s.renderFrame(animate ? 0 : doc.frame);
  const sheet = animate ? animatedSheet(s.frames.map((_, f) => s.renderFrame(f)), r.cell | 0).image : first;
  const before = await kc().row(TILESET, key);
  const flags = s.meta?.tiles && Object.keys(s.meta.tiles).length ? s.meta.tiles : null;
  // Check before uploading: a bad grid or a sheet too wide must not leave a stray picture.
  tilesetRow({ key, name: r.name, hash: '0'.repeat(64), image: sheet, cell: r.cell | 0, terrain: r.terrain, previous: before?.row, flags, frames: animate ? s.frames.length : 1, frameMs: r.frameMs | 0 || 250, terrainImage: first });
  const asset = await upload(sheet, `${r.name || key}.png`, ['tiles']);
  const row = tilesetRow({ key, name: r.name, hash: asset.hash, image: sheet, cell: r.cell | 0, terrain: r.terrain, previous: before?.row, flags, frames: animate ? s.frames.length : 1, frameMs: r.frameMs | 0 || 250, terrainImage: first });
  const saved = await kc().save(TILESET, key, row, before?.revision ?? 0);
  doc.source = { type: 'kichi', kichi: TILESET, key, revision: saved.revision, opts: { ...r, key } };
  done(doc, TILESET, key, saved.revision, `Tileset ${key}: ${(row.columns * row.rows) / (animate ? s.frames.length : 1)} tiles${animate ? `, ${s.frames.length} frames` : ''}${row.terrains.length ? `, ${row.terrains.length} terrain${row.terrains.length > 1 ? 's' : ''}` : ''}`);
  return saved;
}

// ---- Export: objects -----------------------------------------------------------------------

export async function exportObjects(doc, { silent = false } = {}) {
  const s = doc.sprite, src = doc.source?.kichi === OBJECT_SET ? doc.source : null;
  const p = prefs();
  const o = src?.opts || { name: doc.name, key: toKey(doc.name, 'objects'), split: s.slices?.length ? 'slices' : s.frames.length > 1 ? 'frames' : 'whole', kind: p.kind || 'prop', solid: true, flat: false, credits: p.credits || '' };
  let r = o;
  if (!silent) {
    const note = h('p', { class: 'dialog-message hint' }, '…');
    const kinds = h('datalist', { id: 'kc-kinds' }, OBJECT_KINDS.map((k) => h('option', { value: k })));
    r = await dialog({
      title: `Export as Objects to ${label()}`,
      body: h('div', {}, note, kinds),
      fields: [
        { name: 'name', label: 'Object set name', value: o.name },
        { name: 'key', label: 'Key', value: o.key },
        { name: 'split', label: 'Objects', type: 'select', value: o.split, options: [['whole', 'One object: the whole picture'], ['frames', `One per frame (${s.frames.length})`], ['shapes', 'One per separate shape in this frame'], ...(s.slices?.length ? [['slices', `One per slice (${s.slices.length}), named after it, standing on its pivot`]] : [])] },
        { name: 'kind', label: 'Kind', value: o.kind, list: 'kc-kinds' },
        { name: 'solid', label: 'Solid: blocks walking round its foot', type: 'checkbox', value: o.solid },
        { name: 'flat', label: 'Flat: lies on the ground (rugs, bridges)', type: 'checkbox', value: o.flat },
        { name: 'credits', label: 'Credits (shown with the game’s credits)', type: 'textarea', value: o.credits, rows: 2 },
      ],
      onRender: ({ inputs }) => {
        const check = async () => { try { note.textContent = `${existingNote(await kc().row(OBJECT_SET, toKey(inputs.key.value)))} Each object stands on its bottom centre.`; } catch (e) { note.textContent = e.message; } };
        inputs.name.addEventListener('input', () => { if (!src) inputs.key.value = toKey(inputs.name.value, 'objects'); check(); });
        inputs.key.addEventListener('change', check);
        check();
      },
    });
    if (!r) return null;
    savePrefs({ kind: r.kind, credits: r.credits });
  }
  const key = toKey(r.key, 'objects');
  commitFloating(doc);
  // The pictures of the objects, trimmed to their pixels.
  let pics = [];
  let fromSlices = null; // [{ name, pivot }] when each slice is an object
  const trim = (img) => { const b = img.bounds(); return b ? img.crop(b.x, b.y, b.w, b.h) : null; };
  if (r.split === 'slices' && s.slices?.length) {
    // Each slice as it is drawn (its bounds, not trimmed), so its pivot is where it stands.
    const img = s.renderFrame(doc.frame);
    fromSlices = [];
    for (const sl of s.slices) {
      const k = sliceKey(sl, doc.frame);
      const pic = new PixelImage(k.w, k.h);
      pic.paste(img, -k.x, -k.y);
      if (!pic.bounds()) continue;
      pics.push(pic);
      fromSlices.push({ name: sl.name, pivot: k.pivot ? { ...k.pivot } : null });
    }
  } else if (r.split === 'frames') pics = s.frames.map((_, f) => trim(s.renderFrame(f))).filter(Boolean);
  else if (r.split === 'shapes') { const img = s.renderFrame(doc.frame); pics = findShapes(img).map((b) => img.crop(b.x, b.y, b.w, b.h)); }
  else { const t = trim(s.renderFrame(doc.frame)); if (t) pics = [t]; }
  if (!pics.length) throw new Error('There is nothing to export: the picture is empty.');
  const ids = objectIds(r.name || key, pics.length);
  // Each object's settings: from the review step, or as kept with the sprite.
  const kept = (s.meta.objects ||= {});
  let each = ids.map((id, i) => ({
    id, label: fromSlices ? fromSlices[i].name : pics.length > 1 ? `${r.name} ${i + 1}` : r.name, kind: r.kind, solid: r.solid, flat: r.flat, ...(kept[id] || {}),
    // A slice names its object, and its pivot is where the object stands.
    ...(fromSlices ? { label: fromSlices[i].name } : {}),
    ...(fromSlices?.[i].pivot ? { foot: fromSlices[i].pivot } : {}),
  }));
  if (!silent) {
    each = await reviewObjects(pics, each);
    if (!each) return null;
    doc.change('Object Settings', () => { for (const o of each) { const { id, ...rest } = o; s.meta.objects[id] = rest; } });
  }
  const { image: atlas, rects } = packAtlas(pics);
  setStatus(`Exporting ${pics.length} object${pics.length > 1 ? 's' : ''} to ${label()}…`);
  const before = await kc().row(OBJECT_SET, key);
  const asset = await upload(atlas, `${r.name || key}.png`, ['objects', 'atlas']);
  const row = objectSetRow({ key, name: r.name, hash: asset.hash, atlas, rects, credits: r.credits, previous: before?.row, objects: each });
  const saved = await kc().save(OBJECT_SET, key, row, before?.revision ?? 0);
  doc.source = { type: 'kichi', kichi: OBJECT_SET, key, revision: saved.revision, opts: { ...r, key } };
  done(doc, OBJECT_SET, key, saved.revision, `Object set ${key}: ${pics.length} object${pics.length > 1 ? 's' : ''}`);
  return saved;
}

// The review step: each object with its picture (click it to set where it stands), its
// name, kind, solid, flat, glow and light.
const LIGHTS = [['', 'No light'], ['48', 'Small light'], ['96', 'Lamp light'], ['160', 'Big light']];
async function reviewObjects(pics, objects) {
  const list = h('div', { class: 'kc-objects' });
  const rows = [];
  const MAX = 60;
  objects.slice(0, MAX).forEach((o, i) => {
    const pic = pics[i];
    const k = Math.max(1, Math.min(8, Math.floor(96 / Math.max(pic.width, pic.height)))) || 1;
    const cv = h('canvas', { class: 'kc-obj-pic', width: pic.width * k, height: pic.height * k, title: 'Click where it stands (its foot)' });
    const foot = { ...(o.foot || { x: pic.width / 2, y: pic.height }) };
    const paint = () => {
      const g = cv.getContext('2d');
      const src = document.createElement('canvas');
      src.width = pic.width; src.height = pic.height;
      src.getContext('2d').putImageData(new ImageData(pic.toRGBA(), pic.width, pic.height), 0, 0);
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, cv.width, cv.height);
      g.drawImage(src, 0, 0, cv.width, cv.height);
      g.strokeStyle = '#ff3b6b'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(foot.x * k - 6, foot.y * k); g.lineTo(foot.x * k + 6, foot.y * k); g.moveTo(foot.x * k, foot.y * k - 6); g.lineTo(foot.x * k, foot.y * k + 6); g.stroke();
    };
    cv.addEventListener('pointerdown', (e) => {
      const r = cv.getBoundingClientRect();
      foot.x = Math.round(((e.clientX - r.left) / r.width) * pic.width);
      foot.y = Math.round(((e.clientY - r.top) / r.height) * pic.height);
      paint();
    });
    paint();
    const f = {
      label: h('input', { value: o.label || '', 'data-obj': 'label', 'aria-label': 'Name' }),
      kind: h('input', { value: o.kind || 'prop', list: 'kc-kinds2', 'data-obj': 'kind', 'aria-label': 'Kind' }),
      solid: h('input', { type: 'checkbox', checked: !!o.solid, 'data-obj': 'solid' }),
      flat: h('input', { type: 'checkbox', checked: !!o.flat, 'data-obj': 'flat' }),
      glow: h('select', { 'data-obj': 'glow', 'aria-label': 'Glow' }, [['0', 'No glow'], ['1', 'Soft glow'], ['2.5', 'Strong glow']].map(([v, l]) => h('option', { value: v, selected: String(o.glow || 0) === v }, l))),
      light: h('select', { 'data-obj': 'light', 'aria-label': 'Light' }, LIGHTS.map(([v, l]) => h('option', { value: v, selected: String(o.light?.radius || '') === v }, l))),
      color: h('input', { type: 'color', value: o.light?.color || '#ffd8b0', 'data-obj': 'color', 'aria-label': 'Light colour' }),
    };
    rows.push({ o, foot, f });
    list.append(h('div', { class: 'kc-obj', 'data-object': o.id }, cv,
      h('div', { class: 'kc-obj-fields' },
        h('div', { class: 'kc-obj-id' }, o.id),
        f.label, f.kind,
        h('div', { class: 'kc-obj-row' }, h('label', { class: 'opt check' }, f.solid, 'Solid'), h('label', { class: 'opt check' }, f.flat, 'Flat')),
        h('div', { class: 'kc-obj-row' }, f.glow, f.light, f.color))));
  });
  if (objects.length > MAX) list.append(h('p', { class: 'hint' }, `${objects.length - MAX} more objects use the settings above the list.`));
  const r = await dialog({
    title: `Objects (${objects.length})`,
    width: 'min(640px, 96vw)',
    body: h('div', {}, h('p', { class: 'dialog-message hint' }, 'Click each picture where the object stands on the ground; the map sorts and blocks by that point.'), h('datalist', { id: 'kc-kinds2' }, OBJECT_KINDS.map((k) => h('option', { value: k }))), list),
    ok: 'Export',
  });
  if (!r) return null;
  return objects.map((o, i) => {
    const row = rows[i];
    if (!row) return o;
    const { f, foot } = row;
    return { ...o, label: f.label.value.trim(), kind: f.kind.value.trim() || 'prop', solid: f.solid.checked, flat: f.flat.checked, foot: { ...foot }, glow: Number(f.glow.value) || 0, light: f.light.value ? { radius: Number(f.light.value), color: f.color.value } : null };
  });
}

// ---- Export: item icon ---------------------------------------------------------------------

export async function exportItemIcon(doc) {
  let items = [];
  try { if (await kc().hasType(ITEM)) items = await kc().rows(ITEM); } catch (e) { toast(e.message, 'error'); return null; }
  const r = await dialog({
    title: `Export as Item Icon to ${label()}`,
    body: h('p', { class: 'dialog-message hint' }, 'The picture goes into the asset library, where the item editor offers it as an icon. Pick an item to give it the icon now.'),
    fields: [
      { name: 'name', label: 'Icon name', value: doc.name },
      { name: 'item', label: 'Give it to the item', type: 'select', value: '', options: [['', '— none, just add it to the library —'], ...items.map(({ row }) => [row.key, `${row.name || row.key} (${row.key})`])] },
    ],
  });
  if (!r) return null;
  const asset = await upload(picture(doc), `${r.name}.png`, ['items', 'icons']);
  if (r.item) {
    const cur = await kc().row(ITEM, r.item);
    if (!cur) throw new Error(`${r.item} is gone from ${label()}.`);
    const saved = await kc().save(ITEM, r.item, { ...cur.row, icon: asset.hash }, cur.revision);
    announce(ITEM, r.item, saved.revision);
    toast(`${cur.row.name || r.item} now has this icon in ${label()}.`, 'ok');
  } else {
    toast(`Icon ${r.name} is in the ${label()} asset library.`, 'ok');
  }
  return asset;
}

// ---- Character parts -----------------------------------------------------------------------

export async function exportCharacterPart(doc, { silent = false } = {}) {
  const s = doc.sprite;
  const has = await kc().hasType(PART).catch(() => false);
  if (!isLpcSheet(s)) {
    toast(`A character part is an LPC sheet of ${LPC_SHEET.width} × ${LPC_SHEET.height} (13 × 21 frames of 64 px). Start one with KichiCreator › New Character Part.`, 'warn', 7000);
    return null;
  }
  const src = doc.source?.kichi === PART ? doc.source : null;
  const o = src?.opts || { name: doc.name, key: toKey(doc.name, 'part'), layer: doc.partLayer || 'hair_front', bodies: [doc.partBody || 'male'], material: '', credits: prefs().credits || '' };
  let r = o;
  if (!silent) {
    r = await dialog({
      title: `Export as Character Part to ${label()}`,
      body: h('p', { class: 'dialog-message hint' }, has
        ? 'The part goes into the game’s part library for the body types you tick, on its layer: creation options, looks, NPCs and equipment can use it at once.'
        : `${label()} cannot take new character parts yet (it has no ${PART} rows: see docs/kichicreator-integration.md, request R2). The sheet can still go into the asset library, tagged as a part, ready for when it can.`),
      fields: [
        { name: 'name', label: 'Name', value: o.name },
        { name: 'key', label: 'Key', value: o.key },
        { name: 'layer', label: 'Layer', type: 'select', value: o.layer, options: PART_LAYERS.map((l) => [l, l.replace(/_/g, ' ')]) },
        ...BODY_TYPES.map((b) => ({ name: `body_${b}`, label: `For ${b} bodies`, type: 'checkbox', value: o.bodies.includes(b) })),
        { name: 'material', label: 'Recolour as', type: 'select', value: o.material, options: [['', 'Not recoloured'], ['hair', 'Hair'], ['cloth', 'Cloth'], ['metal', 'Metal'], ['body', 'Skin'], ['eye', 'Eyes'], ['wood', 'Wood']] },
        { name: 'credits', label: 'Credits', type: 'textarea', value: o.credits, rows: 2 },
      ],
      ok: has ? 'Export' : 'Upload the sheet',
      validate: (v) => (BODY_TYPES.some((b) => v[`body_${b}`]) ? null : 'Tick at least one body type.'),
    });
    if (!r) return null;
    r.bodies = BODY_TYPES.filter((b) => r[`body_${b}`]);
    savePrefs({ credits: r.credits });
  }
  const key = toKey(r.key, 'part');
  const asset = await upload(picture(doc), `${r.name}.png`, ['paperdoll', 'part', r.layer]);
  if (!has) {
    toast(`The sheet is in the ${label()} asset library (tags: paperdoll, part, ${r.layer}). It becomes a part once ${label()} supports them.`, 'ok', 7000);
    return asset;
  }
  const before = await kc().row(PART, key);
  const row = {
    ...(before?.row || {}),
    key, name: r.name, layer: r.layer, material: r.material || '', credits: r.credits || '',
    sheets: Object.fromEntries(r.bodies.map((b) => [b, asset.hash])),
  };
  const saved = await kc().save(PART, key, row, before?.revision ?? 0);
  doc.source = { type: 'kichi', kichi: PART, key, revision: saved.revision, opts: { ...r, key } };
  done(doc, PART, key, saved.revision, `Character part ${key} on ${r.layer}`);
  return saved;
}

export async function newCharacterPart() {
  const lpc = (config.kichicreator?.lpc || '/assets/lpc').replace(/\/+$/, '');
  const r = await dialog({
    title: 'New Character Part',
    body: h('p', { class: 'dialog-message hint' }, `An LPC sheet (${LPC_SHEET.width} × ${LPC_SHEET.height}, 64 px frames) with the game’s body on a reference layer to draw over. It is left out when you export.`),
    fields: [
      { name: 'name', label: 'Name', value: 'New part' },
      { name: 'body', label: 'Body', type: 'select', value: 'male', options: BODY_TYPES.map((b) => [b, b]) },
      { name: 'layer', label: 'Layer', type: 'select', value: 'hair_front', options: PART_LAYERS.map((l) => [l, l.replace(/_/g, ' ')]) },
      { name: 'from', label: 'Start from an existing part (its id, optional)', value: '', placeholder: 'lpc.male.hair_plain' },
    ],
  });
  if (!r) return null;
  const s = new Sprite(LPC_SHEET.width, LPC_SHEET.height, { palette: PALETTE_PRESETS.DB32 });
  s.gridSize = { w: 64, h: 64 };
  s.layers[0].name = r.layer.replace(/_/g, ' ');
  const load = async (path) => decodeImageFile(await kc().fetchAssetPath(`${lpc}/${path}`), 'image/png');
  try {
    const body = await load(`sheets/${r.body}/body/layer_1.png`);
    const ref = s.addLayer(`Reference: ${r.body} body`, 0, { reference: true, locked: true, opacity: 160 });
    s.setCel(ref.id, 0, fitTo(body, s.width, s.height));
  } catch (e) {
    toast(`The ${r.body} body could not be loaded from ${label()} (${e.message}). The sheet starts blank.`, 'warn', 6000);
  }
  if (r.from.trim()) {
    try {
      const slot = await (await fetch(`${lpc}/parts/${r.body}/${r.layer}.json`, { credentials: 'include' })).json();
      const part = slot.parts?.[r.from.trim()];
      if (!part) throw new Error(`no part ${r.from} on ${r.layer} for ${r.body}`);
      s.setCel(s.layers[1].id, 0, fitTo(await load(part.layers[0].sheet), s.width, s.height));
    } catch (e) { toast(`Could not start from ${r.from}: ${e.message}`, 'warn', 6000); }
  }
  const d = new Doc(s, r.name);
  d.layerId = s.layers[s.layers.length - 1].id;
  d.partLayer = r.layer;
  d.partBody = r.body;
  app.view.grid = true;
  addDoc(d);
  return d;
}

function fitTo(img, w, hh) {
  if (img.width === w && img.height === hh) return img;
  const out = new PixelImage(w, hh);
  out.paste(img, 0, 0);
  return out;
}

KichiClient.prototype.fetchAssetPath = async function fetchAssetPath(path) {
  const res = await this.fetch(path, { credentials: 'include' });
  if (!res.ok) throw new Error(`${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

// ---- Open ----------------------------------------------------------------------------------

async function pick(title, items, empty) {
  let chosen = null;
  const filter = h('input', { placeholder: 'Find…', class: 'kc-filter', spellcheck: 'false' });
  const list = h('div', { class: 'gh-browser kc-list', role: 'listbox' });
  let submit = null;
  const draw = () => {
    list.innerHTML = '';
    const q = filter.value.toLowerCase();
    const shown = items.filter((i) => i.label.toLowerCase().includes(q));
    for (const it of shown) list.append(h('button', { type: 'button', class: 'gh-entry file', 'data-key': it.key, onclick: () => { chosen = it; submit?.(); } }, it.label));
    if (!shown.length) list.append(h('div', { class: 'hint' }, items.length ? 'Nothing matches.' : empty));
  };
  filter.addEventListener('input', draw);
  draw();
  const r = await dialog({ title, body: h('div', {}, filter, list), ok: 'Open', width: 'min(560px, 94vw)', onRender: ({ form }) => { submit = () => form.requestSubmit(); filter.focus(); }, validate: () => (chosen ? null : 'Click one to open it.') });
  return r ? chosen : null;
}

async function openRow(type, what, key = null) {
  let it;
  if (key) {
    const r = await kc().row(type, key);
    if (!r) throw new Error(`There is no ${what} ${key} in ${label()}.`);
    it = { key, row: r.row, revision: r.revision };
  } else {
    const rows = await kc().rows(type);
    it = await pick(`Open ${what} from ${label()}`, rows.map(({ row, revision }) => ({ key: row.key, row, revision, label: `${row.name || row.key} (${row.key})` })), `There are no ${what}s in ${label()} yet.`);
  }
  if (!it) return null;
  const img = await decodeImageFile(await kc().fetchAsset(it.row.image, it.row.image_mime), it.row.image_mime || 'image/png');
  let s;
  if (type === TILESET) {
    // Tile settings come back into Painter; an animated tileset comes back as frames.
    const { flags, frames, frameMs } = flagsFromRow(it.row);
    const cell = it.row.cell_px, cols1 = it.row.columns / frames;
    s = new Sprite(cols1 * cell, img.height, { palette: colours(img) });
    for (let f = 0; f < frames; f++) {
      if (f > 0) s.addFrame();
      s.frames[f].duration = frameMs;
      const fr = new PixelImage(cols1 * cell, img.height);
      for (let r = 0; r < it.row.rows; r++) for (let c = 0; c < cols1; c++) fr.paste(img.crop((c * frames + f) * cell, r * cell, cell, cell), c * cell, r * cell);
      s.setCel(s.layers[0].id, f, frames > 1 ? fr : img);
    }
    s.gridSize = { w: cell, h: cell };
    s.meta.tiles = flags; // includes wall_tile, as one-frame ids
  } else {
    s = new Sprite(img.width, img.height, { palette: colours(img) });
    s.setCel(s.layers[0].id, 0, img);
  }
  const d = new Doc(s, it.row.name || it.row.key);
  // Saving puts the picture back in place: a tileset keeps its grid, an object set its objects.
  d.source = { type: 'kichi', kichi: type, key: it.row.key, revision: it.revision, opts: type === TILESET ? { name: it.row.name, key: it.row.key, cell: it.row.cell_px, terrain: (it.row.terrains || []).length > 0, animate: s.frames.length > 1, frameMs: s.frames[0].duration } : { atlas: true } };
  addDoc(d);
  if (type === TILESET) { app.view.grid = true; app.emit('settings'); }
  setStatus(`Opened ${it.row.key} from ${label()}`);
  return d;
}

function colours(img) {
  const set = new Set();
  for (const c of img.data) { if (c >>> 24) set.add((c | 0xff000000) >>> 0); if (set.size > 256) return PALETTE_PRESETS.DB32.slice(); }
  return [...set];
}

export const openTileset = () => openRow(TILESET, 'tileset');
export const openObjectSet = () => openRow(OBJECT_SET, 'object set');

/** Open what the address names: ?open=core-world.tileset:grass or core-world.object-set:oak. */
export async function openFromAddress(spec) {
  const [type, key] = String(spec).split(':');
  if (!key) return null;
  if (type === TILESET) return openRow(TILESET, 'tileset', key);
  if (type === OBJECT_SET) return openRow(OBJECT_SET, 'object set', key);
  toast(`Painter cannot open ${type} rows.`, 'warn');
  return null;
}

export async function openAsset() {
  const assets = (await kc().listAssets({ kind: 'image' })).filter((a) => (a.mime || 'image/png').startsWith('image/'));
  const it = await pick(`Open a Picture from the ${label()} Asset Library`, assets.map((a) => ({ key: a.hash, asset: a, label: `${a.name || a.hash.slice(0, 12)}${a.tags?.length ? ` — ${a.tags.join(', ')}` : ''}` })), 'The asset library is empty.');
  if (!it) return null;
  const img = await decodeImageFile(await kc().fetchAsset(it.asset.hash, it.asset.mime), it.asset.mime || 'image/png');
  const s = new Sprite(img.width, img.height, { palette: colours(img) });
  s.setCel(s.layers[0].id, 0, img);
  const d = new Doc(s, (it.asset.name || 'picture').replace(/\.[^.]+$/, ''));
  addDoc(d);
  return d;
}

// ---- Saving back (Ctrl+S) --------------------------------------------------------------------

export async function resave(doc) {
  const src = doc.source;
  if (src.kichi === OBJECT_SET && src.opts?.atlas) return saveAtlas(doc);
  if (src.kichi === TILESET) return exportTileset(doc, { silent: true });
  if (src.kichi === OBJECT_SET) return exportObjects(doc, { silent: true });
  if (src.kichi === PART) return exportCharacterPart(doc, { silent: true });
  return null;
}

// An object set opened from KichiCreator: the new picture replaces the atlas; objects stay.
async function saveAtlas(doc) {
  const src = doc.source;
  const cur = await kc().row(OBJECT_SET, src.key);
  if (!cur) throw new Error(`${src.key} is gone from ${label()}.`);
  if (cur.revision !== src.revision) throw Object.assign(new Error(`${src.key} changed in ${label()} since you opened it. Reopen it to get the new version.`), { status: 409 });
  const image = picture(doc);
  if (image.width !== cur.row.width || image.height !== cur.row.height) throw new Error(`The atlas must stay ${cur.row.width} × ${cur.row.height}: its objects are cut from it.`);
  const asset = await upload(image, `${cur.row.name || src.key}.png`, ['objects', 'atlas']);
  const saved = await kc().save(OBJECT_SET, src.key, { ...cur.row, image: asset.hash, image_mime: 'image/png' }, cur.revision);
  src.revision = saved.revision;
  done(doc, OBJECT_SET, src.key, saved.revision, `Object set ${src.key}`);
  return saved;
}

function done(doc, type, key, revision, what) {
  doc.dirty = false;
  announce(type, key, revision);
  changed('tabs');
  setStatus(`${what} saved in ${label()}`);
  toast(`${what} saved in ${label()}: the editor lists it now.`, 'ok', 5000);
}

export async function checkConnection() {
  try {
    kc()._types = null; // read again what the server supports (it may have been updated)
    const a = await kc().access();
    toast(a.edit ? `Connected to ${label()}: you can change its content.` : `Connected to ${label()}, but your account may only look (it needs the editor's edit permission).`, a.edit ? 'ok' : 'warn', 6000);
    return a;
  } catch (e) {
    toast(e.message, 'error', 7000);
    return null;
  }
}
