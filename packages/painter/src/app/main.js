// Boots the editor: builds the menus and panels, wires events and shortcuts,
// and restores autosaved sprites.
import { app, addDoc, Doc, newSprite, changed } from './state.js';
import { h, $, dialog, dialogOpen, toast, setStatus, icon } from './ui.js';
import { initCanvas, requestRender, fit, commitFloating, updateCursor, makeFloating } from './canvasview.js';
import {
  syncFloatingFields, buildToolbar, buildContextBar, buildColorPanel, syncColor, buildPalettePanel, syncPalette,
  buildPreview, buildTimeline, buildTabs, selectTool,
} from './panels.js';
import { run, MENUS, shortcutTable, eventCombo, keyFor } from './commands.js';
import { scheduleAutosave, restoreAutosaves, installDrop, githubLogin, saveAutosave, openFromHost } from './files.js';
import { config, loadConfig } from './config.js';
import { initHost, isEmbedded } from './host.js';
import { registerPanel, initDock, initZoneSplitters } from './dock.js';
import { buildForgePanel } from './forge-panel.js';
import { buildTilesetPanel } from './tileset-panel.js';
import { buildTilePropsPanel } from './tileprops-panel.js';
import { initMobile } from './mobile.js';
import { initSimple } from './simple.js';
import { checkForUpdate, appVersion } from './update.js';
import { PixelImage } from '../core/image.js';
import { PALETTE_PRESETS } from '../io/palette.js';
import { toHex, alpha, red, green, blue } from '../core/color.js';
import { Selection } from '../core/selection.js';

// ---- Menus -----------------------------------------------------------------------

let openMenu = null;

function buildMenus() {
  const bar = $('#menubar');
  bar.innerHTML = '';
  for (const m of MENUS) {
    if (m.visible && !m.visible()) continue;
    const btn = h('button', { class: 'menu-btn', 'aria-haspopup': 'true', 'aria-expanded': 'false' }, m.label);
    const wrap = h('div', { class: 'menu' }, btn);
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(wrap, m); });
    btn.addEventListener('mouseenter', () => { if (openMenu && openMenu !== wrap) toggleMenu(wrap, m); });
    bar.append(wrap);
  }
  const gh = h('button', { class: 'gh-status', id: 'gh-status', hidden: !config.github, onclick: () => run(githubLogin() ? 'githubSignOut' : 'githubSignIn') });
  bar.append(h('div', { class: 'menu-spacer' }), gh);
  syncGitHub();
  document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenus(); });
}

function syncGitHub() {
  const el = $('#gh-status');
  const login = githubLogin();
  el.textContent = login ? `GitHub: ${login}` : 'Sign in to GitHub';
  el.title = login ? 'Signed in with a personal access token. Click to sign out.' : 'Sign in with a personal access token to save to GitHub';
}

// A planned feature: greyed out, still focusable so its note shows on hover and on a click.
function soonItem(it) {
  return h('button', {
    class: 'menu-item soon', role: 'menuitem', 'aria-disabled': 'true', title: `Not available yet. ${it.why}`,
    onclick: (e) => { e.stopPropagation(); toast(`${it.label.replace('…', '')} is not available yet. ${it.why}`, 'info', 5000); },
  }, h('span', {}, it.label), h('span', { class: 'soon-badge' }, 'Soon'));
}

function menuList(items) {
  const list = h('div', { class: 'menu-list', role: 'menu' });
  for (const it of items) {
    if (it === '-') { list.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.items) {
      const sub = h('div', { class: 'menu-item has-sub', role: 'menuitem', tabindex: -1 }, h('span', {}, it.label), h('span', { class: 'kbd' }, '▸'));
      const child = menuList(it.items);
      child.classList.add('submenu');
      sub.append(child);
      list.append(sub);
      continue;
    }
    if (it.soon) { list.append(soonItem(it)); continue; }
    const [rawLabel, cmd, args, defKey, checked, visible] = it;
    const key = keyFor(cmd, args || [], defKey || '');
    if (visible && !visible()) continue;
    const label = typeof rawLabel === 'function' ? rawLabel() : rawLabel;
    const on = checked?.();
    list.append(h('button', {
      class: 'menu-item', role: on === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': on === undefined ? null : String(on),
      onclick: () => { closeMenus(); run(cmd, ...(args || [])); },
    }, h('span', {}, (on ? '✓ ' : on === false ? '  ' : '') + label), h('span', { class: 'kbd' }, key || '')));
  }
  return list;
}

function toggleMenu(wrap, m) {
  const was = openMenu === wrap;
  closeMenus();
  if (was) return;
  wrap.append(menuList(typeof m.items === 'function' ? m.items() : m.items));
  wrap.classList.add('open');
  wrap.querySelector('.menu-btn').setAttribute('aria-expanded', 'true');
  openMenu = wrap;
  const list = wrap.querySelector('.menu-list');
  const r = list.getBoundingClientRect();
  if (r.right > window.innerWidth) list.style.left = `${window.innerWidth - r.right - 4}px`;
}

function closeMenus() {
  for (const w of document.querySelectorAll('.menu.open')) {
    w.classList.remove('open');
    w.querySelector('.menu-list')?.remove();
    w.querySelector('.menu-btn').setAttribute('aria-expanded', 'false');
  }
  openMenu = null;
}

// ---- Keyboard -----------------------------------------------------------------------

let shortcuts;

function onKey(e) {
  if (dialogOpen()) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) {
    if (e.key === 'Escape') t.blur();
    return;
  }
  if (openMenu && e.key === 'Escape') { closeMenus(); return; }
  if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); return; } // Space: hold for hand tool
  const combo = eventCombo(e);
  const hit = shortcuts.get(combo);
  if (!hit) return;
  e.preventDefault();
  closeMenus();
  run(hit[0], ...(hit[1] || []));
}

// ---- Text tool --------------------------------------------------------------------

async function placeText(x, y) {
  const doc = app.doc;
  const r = await dialog({
    title: 'Text',
    fields: [
      { name: 'text', label: 'Text', type: 'textarea', value: app.lastText || 'Text', rows: 2 },
      { name: 'size', label: 'Size (px)', type: 'number', min: 4, max: 128, value: app.opts.fontSize },
      { name: 'font', label: 'Font', type: 'select', value: app.opts.fontFamily, options: [['monospace', 'Monospace'], ['sans-serif', 'Sans-serif'], ['serif', 'Serif']] },
      { name: 'bold', label: 'Bold', type: 'checkbox', value: !!app.opts.fontBold },
    ],
    validate: (v) => (v.text.trim() ? null : 'Type some text.'),
  });
  if (!r) return;
  app.lastText = r.text;
  Object.assign(app.opts, { fontSize: r.size, fontFamily: r.font, fontBold: r.bold });
  const lines = r.text.split('\n');
  const font = `${r.bold ? 'bold ' : ''}${r.size}px ${r.font}`;
  const c = document.createElement('canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = font;
  const w = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))) + 2;
  const lh = Math.ceil(r.size * 1.2);
  c.width = Math.max(1, w); c.height = Math.max(1, lh * lines.length + 2);
  g.font = font;
  g.textBaseline = 'top';
  g.fillStyle = '#000';
  lines.forEach((l, i) => g.fillText(l, 1, 1 + i * lh));
  const data = g.getImageData(0, 0, c.width, c.height).data;
  const img = new PixelImage(c.width, c.height);
  const mask = new Uint8Array(c.width * c.height);
  // Hard-edged pixels: anything at least half covered becomes the foreground colour.
  for (let i = 0; i < mask.length; i++) if (data[i * 4 + 3] >= 128) { img.data[i] = app.fg; mask[i] = 1; }
  if (!mask.some((v) => v)) { toast('That text is too small to draw any pixels.', 'warn'); return; }
  const layer = doc.layer;
  if (layer.locked || layer.type === 'group') { toast(`Layer “${layer.name}” cannot be drawn on.`, 'warn'); return; }
  commitFloating(doc);
  doc.change('Text', () => { doc.floating = makeFloating(img, mask, x, y - Math.round(r.size * 0.15)); doc.selection = null; });
  selectTool('move');
  setStatus('Drag the text into place, then press Enter');
  changed();
}

// ---- Status bar ---------------------------------------------------------------------

function onHover(info) {
  const el = $('#status-pos');
  if (!info) { el.textContent = ''; return; }
  const c = info.color;
  el.innerHTML = '';
  el.append(
    h('span', {}, `${info.x}, ${info.y}`),
    h('span', { class: 'mini-swatch', style: { '--c': `rgba(${red(c)},${green(c)},${blue(c)},${alpha(c) / 255})` } }),
    h('span', {}, alpha(c) ? toHex(c, alpha(c) < 255) : 'transparent'),
  );
}

function syncStatusRight() {
  const d = app.doc;
  const el = $('#status-doc');
  if (!d) { el.textContent = ''; return; }
  const s = d.sprite;
  const sel = d.selection?.bounds();
  el.textContent = [
    `${s.width} × ${s.height}`,
    ...(s.colorMode === 'indexed' ? ['Indexed'] : []),
    `${s.frames.length} frame${s.frames.length > 1 ? 's' : ''}`,
    sel ? `selection ${sel.w} × ${sel.h}` : null,
    `${d.view.zoom * 100}%`,
    d.source?.type === 'github' ? `GitHub: ${d.source.repo}/${d.source.path}` : null,
  ].filter(Boolean).join(' · ');
}

// ---- Boot --------------------------------------------------------------------------

// The welcome screen, shown when no sprite is open: quick ways to start.
function empty() {
  const w = $('#empty');
  w.innerHTML = '';
  const card = (ic, title, text, fn, primary = false) => h('button', { class: 'welcome-card' + (primary ? ' primary' : ''), onclick: fn }, icon(ic), h('strong', {}, title), h('span', {}, text));
  const newSized = (wd, ht, grid, palette = 'DB32') => () => {
    const s = newSprite(wd, ht, { palette: PALETTE_PRESETS[palette] });
    s.gridSize = { w: grid, h: grid };
    addDoc(new Doc(s));
    app.view.grid = grid > 0 && wd > grid;
    app.emit('settings');
  };
  const cards = [
    card('copy-plus', 'New sprite', 'Any size, palette and background', () => run('newFile'), true),
    card('grid-pattern', 'Tile sheet', '8 × 8 tiles of 32 px', newSized(256, 256, 32)),
    card('square-half', 'Terrain block', 'An LPC 3 × 6 block for the Terrain brush', newSized(96, 192, 32)),
    card('stack-2', 'Tile Forge', 'Grass, dirt, water and more', () => { run('togglePanel', 'forge'); }),
    card('folder-open', 'Open a file', '.aseprite, .ase, PNG, GIF, JPEG', () => run('open')),
    config.github ? card('device-floppy', 'Open from GitHub', 'Any repository you can read', () => run('openGitHub')) : null,
    config.kichicreator ? card('layout-dashboard', `Open from ${config.kichicreator.label}`, 'A tileset or object set of the game', () => run('kcOpenTileset')) : null,
    config.kichicreator ? card('pencil', 'Character part', 'An LPC sheet with the body to trace', () => run('kcNewPart')) : null,
    card('photo', 'Simple mode', 'Big buttons, just draw', () => run('simpleMode', true)),
  ].filter(Boolean);
  w.append(h('div', { class: 'welcome' },
    h('img', { class: 'welcome-logo', src: 'assets/app/icon-192.png', alt: '' }),
    h('h2', {}, 'KichiCreator Painter'),
    h('p', { class: 'welcome-lede' }, 'Pixel art, animation, tilesets and objects for your game.'),
    h('div', { class: 'welcome-cards' }, cards),
    h('p', { class: 'hint' }, 'You can also drop .aseprite, .ase, .png or .gif files here.')));
}

function refresh(what = 'all') {
  const doc = app.doc;
  document.body.classList.toggle('has-doc', !!doc);
  requestRender();
  if (what === 'canvas') return;
  if (what === 'frame') { buildTimeline(); syncStatusRight(); return; }
  buildTabs();
  buildTimeline();
  buildTilesetPanel();
  buildTilePropsPanel();
  buildContextBar();
  syncPalette();
  syncStatusRight();
  if (doc) { scheduleAutosave(doc); document.title = `${doc.dirty ? '● ' : ''}${doc.name} — KichiCreator Painter`; } else document.title = 'KichiCreator Painter';
}

function saveSettings() {
  const { customBrush, ...opts } = app.opts;
  void customBrush;
  localStorage.setItem('pixel-studio.settings', JSON.stringify({ tool: app.tool, fg: app.fg, bg: app.bg, opts, view: app.view }));
}

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('pixel-studio.settings') || 'null');
    if (!s) return;
    if (s.tool) app.tool = s.tool;
    if (Number.isFinite(s.fg)) app.fg = s.fg >>> 0;
    if (Number.isFinite(s.bg)) app.bg = s.bg >>> 0;
    Object.assign(app.opts, s.opts || {}, { customBrush: null });
    if (app.opts.brushType === 'custom') app.opts.brushType = 'square';
    Object.assign(app.view, s.view || {});
  } catch { /* ignore broken settings */ }
}

// Where the panels start, and where Window › Reset Layout puts them back.
const DEFAULT_LAYOUT = {
  version: 5,
  left: { size: 50, groups: [{ tabs: ['tools'], active: 'tools', weight: 1, collapsed: false }] },
  right: {
    size: 252,
    groups: [
      { tabs: ['color'], active: 'color', weight: 1.55, collapsed: false },
      { tabs: ['palette'], active: 'palette', weight: 0.85, collapsed: false },
      { tabs: ['preview', 'forge', 'tileset', 'tileprops'], active: 'preview', weight: 0.8, collapsed: false },
    ],
  },
  bottom: { size: 190, groups: [{ tabs: ['timeline'], active: 'timeline', weight: 1, collapsed: false }] },
  floating: [],
};

// The loading screen (in index.html): what it says, how far along, and taking it away.
const splashStart = performance.now();
function splash(text, progress) {
  const el = document.getElementById('splash');
  if (!el) return;
  if (text) el.querySelector('.splash-status').textContent = text;
  if (progress != null) el.querySelector('.splash-fill').style.width = `${Math.round(Math.max(0.08, Math.min(1, progress)) * 100)}%`;
}
async function hideSplash() {
  const el = document.getElementById('splash');
  if (!el) return;
  splash('Ready!', 1);
  el.querySelector('.splash-version').textContent = `Version ${appVersion}`;
  // Long enough to see, never long enough to wait for.
  const shown = performance.now() - splashStart;
  if (shown < 450) await new Promise((ok) => setTimeout(ok, 450 - shown));
  el.classList.add('gone'); // fades out; it lets taps through from now on
  setTimeout(() => el.remove(), 400);
}

async function boot() {
  splash('Checking for updates…', 0.15);
  if ((await checkForUpdate(splash)) === 'reloading') return;
  splash('Loading…', 0.45);
  await loadConfig();
  loadSettings();
  document.documentElement.dataset.theme = app.view.theme || 'dark';
  document.body.classList.toggle('embedded', isEmbedded());
  buildMenus();
  buildToolbar();
  buildContextBar();
  buildColorPanel();
  buildPalettePanel();
  buildPreview();
  buildForgePanel();
  registerPanel('tools', 'Tools', $('#toolbar'), { icon: 'pencil' });
  registerPanel('color', 'Colour', $('#color-panel'), { icon: 'color-picker' });
  registerPanel('palette', 'Palette', $('#palette-panel'), { icon: 'palette' });
  registerPanel('preview', 'Preview', $('#preview-panel'), { icon: 'player-play-filled' });
  registerPanel('timeline', 'Timeline', $('#timeline'), { icon: 'stack-2' });
  registerPanel('forge', 'Tile Forge', $('#forge-panel'), { icon: 'square-half' });
  registerPanel('tileset', 'Tileset', $('#tileset-panel'), { icon: 'grid-pattern' });
  registerPanel('tileprops', 'Tile Properties', $('#tileprops-panel'), { icon: 'adjustments' });
  initDock($('#workspace'), DEFAULT_LAYOUT, (why) => { requestRender(); if (why !== 'resize') { buildTimeline(); syncColor(); buildTilesetPanel(); buildTilePropsPanel(); } });
  initZoneSplitters();
  initCanvas($('#canvas'));
  initMobile();
  empty();
  shortcuts = shortcutTable();
  window.addEventListener('keydown', onKey);
  installDrop(document.body);

  app.on('doc', () => { if (app.doc && !app.doc.view.zoom) fit(app.doc); refresh(); syncColor(); updateCursor(); });
  app.on('change', (what) => {
    // An indexed sprite keeps to its palette: after each finished change, pixels of other
    // colours (from blending, scaling, pasting) go to the nearest palette colour.
    // Drawing on a tilemap layer changes its tiles (see core/tilemap.js).
    if (what !== 'canvas') { run('syncTilemaps'); run('conformIndexed'); }
    refresh(what);
    if (app.tool === 'slice') buildContextBar();
    if (what === 'canvas' && app.doc) scheduleAutosave(app.doc);
  });
  app.on('colors', (fromPicker) => { syncColor(fromPicker === true); saveSettings(); });
  app.on('settings', () => { saveSettings(); buildContextBar(); });
  app.on('tool', () => buildContextBar());
  app.on('floating', () => syncFloatingFields());
  app.on('zoom', syncStatusRight);
  app.on('hover', onHover);
  app.on('text', placeText);
  app.on('stop', () => run('stop'));
  app.on('run', (cmd, ...args) => run(cmd, ...args));
  app.on('slice', () => buildContextBar());
  app.on('github', syncGitHub);
  app.on('shortcuts', () => { shortcuts = shortcutTable(); });
  app.on('sheet', (id) => { if (id === 'color') syncColor(); if (id === 'tileset') buildTilesetPanel(); if (id === 'tileprops') buildTilePropsPanel(); if (id === 'timeline') buildTimeline(); });

  splash('Opening your sprites…', 0.75);
  const restored = await restoreAutosaves();
  if (app.docs.length) {
    app.doc = app.docs[0];
    app.emit('doc');
    setStatus(`Restored ${restored} autosaved sprite${restored > 1 ? 's' : ''}`);
  } else {
    addDoc(new Doc(newSprite(32, 32)));
    app.doc.dirty = false;
    refresh();
  }
  window.addEventListener('beforeunload', () => { for (const d of app.docs) saveAutosave(d); });
  initHost({
    onOpen: openFromHost,
    onConfigure: () => { buildMenus(); shortcuts = shortcutTable(); },
  });
  initSimple();
  // ?open=<type>:<key> (an "Edit in Painter" button in the KichiCreator editor).
  const openSpec = new URL(window.location.href).searchParams.get('open');
  if (openSpec && config.kichicreator) import('./kichi.js').then((m) => m.openFromAddress(openSpec)).catch((e) => toast(e.message, 'error', 7000));
  window.pixelStudio = { app, run, PixelImage, Selection }; // for the browser test and the console
  openLaunchedFiles();
  // Ready once the loading screen has stepped aside, so a first tap reaches the canvas.
  await hideSplash();
  document.body.classList.add('ready');
}

// Files opened with the installed app from the computer's file manager.
function openLaunchedFiles() {
  if (!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async (params) => {
    for (const handle of params.files || []) {
      const file = await handle.getFile();
      const { openBytes } = await import('./files.js');
      try {
        await openBytes(file.name, new Uint8Array(await file.arrayBuffer()), /\.(aseprite|ase)$/i.test(file.name) ? { type: 'file', handle, fileName: file.name } : null);
      } catch (e) { toast(`Could not open ${file.name}: ${e.message}`, 'error'); }
    }
  });
}

boot().catch((e) => {
  console.error(e);
  splash(`Could not start: ${e.message}`, null);
  toast(`KichiCreator Painter failed to start: ${e.message}`, 'error', 20000);
});
