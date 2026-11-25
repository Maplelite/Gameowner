// The phone layout: on small screens the docks give way to a full-screen canvas, a top
// bar (menu, sprite, undo, redo, play), a scrolling tool strip at the bottom, and the
// panels as sheets that slide up. Switches by itself when the window changes size.
import { app, setDoc } from './state.js';
import { h, $, toast } from './ui.js';
import { run, MENUS, keyFor } from './commands.js';
import { redock, panelElement, panelTitle } from './dock.js';
import { requestRender, fit } from './canvasview.js';
import { icon } from './ui.js';
import { red, green, blue, alpha } from '../core/color.js';

// Narrow screens, and short ones that are touch screens (a phone held sideways); a small
// desktop window keeps the docks.
const query = window.matchMedia('(max-width: 560px), (max-height: 560px) and (pointer: coarse)');
export const isMobile = () => document.body.classList.contains('mobile');

let built = false;
let sheet = null; // { id, el }

const SHEETS = [
  ['options', 'Options', 'adjustments'],
  ['color', 'Colour', null],
  ['palette', 'Palette', 'palette'],
  ['timeline', 'Layers', 'stack-2'],
  ['tileset', 'Tileset', 'grid-pattern'],
  ['tileprops', 'Tile Props', 'adjustments'],
  ['forge', 'Tile Forge', 'square-half'],
  ['preview', 'Preview', 'player-play-filled'],
];

export function initMobile() {
  const apply = () => setMobile(query.matches);
  query.addEventListener('change', apply);
  apply();
  app.on('colors', syncBars);
  app.on('doc', syncBars);
  app.on('change', (what) => { if (what !== 'canvas') syncBars(); });
}

function setMobile(on) {
  if (on === isMobile()) return;
  closeSheet();
  document.body.classList.toggle('mobile', on);
  if (on) {
    if (!built) build();
    $('#mobile-tools').prepend(panelElement('tools'));
    syncBars();
  } else if (!document.body.classList.contains('simple')) {
    redock();
  }
  requestAnimationFrame(() => { if (app.doc) fit(app.doc); requestRender(); });
}

function build() {
  built = true;
  const top = h('div', { id: 'mobile-top', role: 'toolbar', 'aria-label': 'App' },
    h('button', { class: 'm-btn', 'aria-label': 'Menu', title: 'Menu', onclick: () => openMenuSheet() }, '☰'),
    h('select', { id: 'm-doc', 'aria-label': 'Open sprite', onchange: (e) => { const d = app.docs.find((x) => x.id === e.target.value); if (d) setDoc(d); } }),
    h('button', { class: 'm-btn', 'aria-label': 'Undo', title: 'Undo', onclick: () => run('undo') }, '↶'),
    h('button', { class: 'm-btn', 'aria-label': 'Redo', title: 'Redo', onclick: () => run('redo') }, '↷'),
    h('button', { class: 'm-btn', id: 'm-play', 'aria-label': 'Play or stop', title: 'Play or stop', onclick: () => run('play') }, icon('player-play-filled')),
  );
  const bottom = h('div', { id: 'mobile-bottom' },
    h('div', { id: 'mobile-tools', role: 'toolbar', 'aria-label': 'Tools' }),
    h('div', { id: 'mobile-sheets', role: 'toolbar', 'aria-label': 'Panels' },
      SHEETS.map(([id, label, ic]) => h('button', { class: 'm-sheet-btn', 'data-sheet': id, 'aria-label': label, title: label, onclick: () => toggleSheet(id) },
        id === 'color' ? h('span', { class: 'm-swatch' }) : ic ? icon(ic) : null, h('span', { class: 'm-label' }, label)))),
  );
  document.body.append(top, bottom);
}

function syncBars() {
  if (!built) return;
  const sel = $('#m-doc');
  sel.innerHTML = '';
  for (const d of app.docs) sel.append(h('option', { value: d.id, selected: d === app.doc }, (d.dirty ? '● ' : '') + d.name));
  if (!app.docs.length) sel.append(h('option', { value: '' }, 'No sprite'));
  const c = app.fg;
  $('.m-swatch')?.style.setProperty('--c', `rgba(${red(c)},${green(c)},${blue(c)},${alpha(c) / 255})`);
  $('#m-play')?.replaceChildren(icon(app.doc?.playing ? 'player-stop-filled' : 'player-play-filled'));
}

// ---- Sheets --------------------------------------------------------------------------

function toggleSheet(id) {
  if (sheet?.id === id) { closeSheet(); return; }
  openSheet(id);
}

function openSheet(id, content = null, title = null) {
  closeSheet();
  const body = h('div', { class: 'm-sheet-body' });
  let el;
  if (content) el = content;
  else if (id === 'options') el = $('#contextbar');
  else el = panelElement(id);
  const home = el.parentElement, next = el.nextSibling;
  body.append(el);
  const box = h('section', { class: 'm-sheet', role: 'dialog', 'aria-label': title || label(id) },
    h('div', { class: 'm-sheet-head' }, h('span', {}, title || label(id)), h('button', { class: 'm-btn', 'aria-label': 'Close', onclick: () => closeSheet() }, '×')),
    body);
  // Sheets sit between the top bar and the bottom bars, which stay usable.
  const root = document.documentElement.style;
  root.setProperty('--m-top', `${$('#mobile-top').offsetHeight}px`);
  root.setProperty('--m-bottom', `${$('#mobile-bottom').offsetHeight}px`);
  document.body.append(box);
  sheet = { id, el: box, panel: el, home, next };
  for (const b of document.querySelectorAll('.m-sheet-btn')) b.classList.toggle('active', b.dataset.sheet === id);
  app.emit('sheet', id);
}

function label(id) {
  return SHEETS.find((s) => s[0] === id)?.[1] || panelTitle(id);
}

export function closeSheet() {
  if (!sheet) return;
  const { el, panel, home, next, id } = sheet;
  sheet = null;
  // The context bar goes back to its place; panels go back to the dock's parking area.
  if (id === 'options' && home) home.insertBefore(panel, next);
  else if (panel && id !== 'menu') document.getElementById('dock-park')?.append(panel);
  el.remove();
  for (const b of document.querySelectorAll('.m-sheet-btn')) b.classList.remove('active');
  requestRender();
}

function openMenuSheet() {
  const list = h('div', { class: 'm-menu' });
  for (const m of MENUS) {
    if (m.visible && !m.visible()) continue;
    const items = typeof m.items === 'function' ? m.items() : m.items;
    const sec = h('details', { class: 'm-menu-sec' }, h('summary', {}, m.label));
    const add = (its, prefix = '') => {
      for (const it of its) {
        if (it === '-') continue;
        if (it.items) { add(typeof it.items === 'function' ? it.items() : it.items, `${it.label} › `); continue; }
        if (it.soon) {
          sec.append(h('button', { class: 'menu-item soon', 'aria-disabled': 'true', onclick: () => toast(`${it.label.replace('…', '')} is not available yet. ${it.why}`, 'info', 5000) },
            h('span', {}, prefix + it.label), h('span', { class: 'soon-badge' }, 'Soon')));
          continue;
        }
        const [lab, cmd, args, def, checked, visible] = it;
        if (visible && !visible()) continue;
        const on = checked?.();
        const text = (typeof lab === 'function' ? lab() : lab);
        sec.append(h('button', { class: 'menu-item', onclick: () => { closeSheet(); run(cmd, ...(args || [])); } },
          h('span', {}, (on ? '✓ ' : '') + prefix + text), h('span', { class: 'kbd' }, keyFor(cmd, args || [], def || ''))));
      }
    };
    add(items);
    list.append(sec);
  }
  openSheet('menu', list, 'Menu');
}

export const sheetOpen = () => sheet?.id || null;
