// Dockable panels: docks on the left, right and bottom of the canvas, groups of panels
// shown as tabs, floating windows, collapsing, closing and resizing. The layout is saved
// in the browser and can be reset from the Window menu.
import { h, icon } from './ui.js';

const STORE = 'pixel-studio.layout';
const VERSION = 5;

// id -> { title, el, min: { w, h } }
const panels = new Map();
let layout = null;
let defaultLayout = null;
let root = null; // #workspace
let onChange = () => {};

export function registerPanel(id, title, el, opts = {}) {
  panels.set(id, { id, title, el, ...opts });
  el.classList.add('dock-panel-content');
}

export const panelTitle = (id) => panels.get(id)?.title || id;
export const allPanels = () => [...panels.keys()];

const group = (tabs, extra = {}) => ({ tabs, active: tabs[0], weight: 1, collapsed: false, ...extra });

export function initDock(workspace, defaults, changed) {
  root = workspace;
  defaultLayout = defaults;
  onChange = changed || onChange;
  layout = load() || clone(defaults);
  render();
  window.addEventListener('resize', () => { clampFloats(); renderFloats(); });
}

const clone = (o) => JSON.parse(JSON.stringify(o));

function load() {
  try {
    const l = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (!l || l.version !== VERSION) return null;
    // Drop unknown panels and empty groups.
    for (const z of ['left', 'right', 'bottom']) {
      l[z].groups = l[z].groups.map((g) => ({ ...g, tabs: g.tabs.filter((t) => panels.has(t)) })).filter((g) => g.tabs.length);
    }
    l.floating = (l.floating || []).map((g) => ({ ...g, tabs: g.tabs.filter((t) => panels.has(t)) })).filter((g) => g.tabs.length);
    return l;
  } catch {
    return null;
  }
}

function save() {
  localStorage.setItem(STORE, JSON.stringify(layout));
}

export function resetLayout() {
  layout = clone(defaultLayout);
  save();
  render();
}

// ---- Queries -------------------------------------------------------------------------

function allGroups() {
  const out = [];
  for (const z of ['left', 'right', 'bottom']) layout[z].groups.forEach((g, i) => out.push({ g, zone: z, index: i }));
  layout.floating.forEach((g, i) => out.push({ g, zone: 'floating', index: i }));
  return out;
}

function findPanel(id) {
  return allGroups().find(({ g }) => g.tabs.includes(id)) || null;
}

export const isPanelOpen = (id) => !!findPanel(id);

// ---- Changes ----------------------------------------------------------------------------

function removeTab(id) {
  const f = findPanel(id);
  if (!f) return;
  const { g, zone } = f;
  g.tabs = g.tabs.filter((t) => t !== id);
  if (g.active === id) g.active = g.tabs[0];
  if (!g.tabs.length) {
    const list = zone === 'floating' ? layout.floating : layout[zone].groups;
    list.splice(list.indexOf(g), 1);
  }
}

export function togglePanel(id) {
  if (findPanel(id)) closePanel(id);
  else showPanel(id);
}

export function closePanel(id) {
  removeTab(id);
  commit();
}

// Open a panel where it was by default, or floating if that dock is gone.
export function showPanel(id) {
  const f = findPanel(id);
  if (f) {
    f.g.active = id;
    f.g.collapsed = false;
    commit();
    return;
  }
  for (const z of ['left', 'right', 'bottom']) {
    const dg = defaultLayout[z].groups.findIndex((g) => g.tabs.includes(id));
    if (dg >= 0) {
      layout[z].groups.splice(Math.min(dg, layout[z].groups.length), 0, group([id]));
      if (layout[z].size < 40) layout[z].size = defaultLayout[z].size;
      commit();
      return;
    }
  }
  floatPanel(id, 120, 120);
}

function floatPanel(id, x, y, w = 280, hgt = 320) {
  removeTab(id);
  layout.floating.push(group([id], { x, y, w, h: hgt }));
  commit();
}

function commit() {
  save();
  render();
  onChange();
}

// ---- Rendering ----------------------------------------------------------------------------

const zoneEls = {};

function render() {
  // The phone layout holds the panels itself (src/app/mobile.js); it calls redock() when it ends.
  if (document.body.classList.contains('mobile') || document.body.classList.contains('simple')) return;
  // Park every panel's content so it is never lost while rebuilding.
  let park = document.getElementById('dock-park');
  if (!park) { park = h('div', { id: 'dock-park', hidden: true }); document.body.append(park); }
  for (const p of panels.values()) park.append(p.el);
  for (const z of ['left', 'right', 'bottom']) {
    const el = root.querySelector(`.dock-zone[data-zone="${z}"]`);
    zoneEls[z] = el;
    el.innerHTML = '';
    const zl = layout[z];
    const empty = !zl.groups.length;
    el.classList.toggle('empty', empty);
    const split = root.querySelector(`.dock-split[data-split="${z}"]`);
    split.hidden = empty;
    if (z === 'bottom') el.style.height = empty ? '0px' : `${zl.size}px`;
    else el.style.width = empty ? '0px' : `${zl.size}px`;
    zl.groups.forEach((g, i) => {
      if (i > 0) el.append(groupSplitter(z, i));
      el.append(groupEl(g, z));
    });
  }
  renderFloats();
}

function renderFloats() {
  let layer = document.getElementById('dock-floats');
  if (!layer) { layer = h('div', { id: 'dock-floats' }); document.body.append(layer); }
  layer.innerHTML = '';
  for (const g of layout.floating) layer.append(groupEl(g, 'floating'));
}

function clampFloats() {
  const W = window.innerWidth, H = window.innerHeight;
  for (const g of layout.floating) {
    g.w = Math.max(160, Math.min(g.w, W - 8));
    g.h = Math.max(80, Math.min(g.h, H - 8));
    g.x = Math.max(0, Math.min(g.x, W - Math.min(g.w, 120)));
    g.y = Math.max(0, Math.min(g.y, H - 32));
  }
}

function groupEl(g, zone) {
  const tabs = h('div', { class: 'dock-tabs', role: 'tablist' });
  for (const id of g.tabs) {
    const t = h('button', {
      class: 'dock-tab' + (id === g.active ? ' active' : ''), role: 'tab', 'aria-selected': String(id === g.active), 'data-panel': id,
      title: `${panelTitle(id)} — drag to move, double-click to ${zone === 'floating' ? 'dock' : 'float'}`,
      'aria-label': panelTitle(id),
    }, panels.get(id)?.icon ? icon(panels.get(id).icon) : null, h('span', { class: 'dock-tab-label' }, panelTitle(id)));
    t.addEventListener('pointerdown', (e) => startDrag(e, id, g, zone));
    t.addEventListener('click', () => { if (g.active !== id || g.collapsed) { g.active = id; g.collapsed = false; commit(); } });
    t.addEventListener('dblclick', () => {
      if (zone === 'floating') { removeTab(id); showPanelDocked(id); } else { const r = t.getBoundingClientRect(); floatPanel(id, r.left, r.top); }
    });
    tabs.append(t);
  }
  const grip = h('div', { class: 'dock-grip', title: 'Drag to move this group' });
  grip.addEventListener('pointerdown', (e) => startDrag(e, null, g, zone));
  const btns = h('div', { class: 'dock-btns' },
    h('button', { class: 'dock-btn', title: g.collapsed ? 'Expand' : 'Collapse', 'aria-label': g.collapsed ? 'Expand panel' : 'Collapse panel', onclick: () => { g.collapsed = !g.collapsed; commit(); } }, g.collapsed ? '▸' : '▾'),
    h('button', { class: 'dock-btn', title: zone === 'floating' ? 'Dock' : 'Float', 'aria-label': zone === 'floating' ? 'Dock panel' : 'Float panel', onclick: (e) => {
      const id = g.active;
      if (zone === 'floating') { removeTab(id); showPanelDocked(id); } else { const r = e.currentTarget.closest('.dock-group').getBoundingClientRect(); floatPanel(id, Math.max(0, r.left - 300), r.top, 280, Math.max(160, r.height)); }
    } }, zone === 'floating' ? '⊡' : '⧉'),
    h('button', { class: 'dock-btn', title: `Close ${panelTitle(g.active)} (Window menu reopens it)`, 'aria-label': `Close ${panelTitle(g.active)}`, onclick: () => closePanel(g.active) }, '×'),
  );
  const head = h('div', { class: 'dock-head' }, tabs, grip, btns);
  const body = h('div', { class: 'dock-body' });
  const p = panels.get(g.active);
  if (p) body.append(p.el);
  const el = h('section', { class: `dock-group${g.collapsed ? ' collapsed' : ''}${zone === 'floating' ? ' dock-float' : ''}`, 'data-zone': zone, 'aria-label': panelTitle(g.active) }, head, body);
  if (zone === 'floating') {
    Object.assign(el.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: g.collapsed ? 'auto' : `${g.h}px` });
    const handle = h('div', { class: 'dock-resize', title: 'Resize' });
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY, w0 = g.w, h0 = g.h;
      handle.onpointermove = (ev) => {
        g.w = Math.max(160, w0 + ev.clientX - sx);
        g.h = Math.max(80, h0 + ev.clientY - sy);
        el.style.width = `${g.w}px`; el.style.height = `${g.h}px`;
        onChange('resize');
      };
      handle.onpointerup = () => { handle.onpointermove = null; save(); };
    });
    el.append(handle);
    el.addEventListener('pointerdown', () => { // bring to front
      const i = layout.floating.indexOf(g);
      if (i >= 0 && i < layout.floating.length - 1) { layout.floating.splice(i, 1); layout.floating.push(g); el.parentElement.append(el); save(); }
    }, true);
  } else {
    el.style.flex = g.collapsed ? '0 0 auto' : `${g.weight} 1 0`;
  }
  fitTabsLater(el);
  return el;
}

// When a group is too narrow for its tabs' names, its tabs show only their icons (the name
// is still the tab's tooltip and label); with room again, the names come back.
const tabObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((entries) => { for (const e of entries) fitTabs(e.target); }) : null;
function fitTabsLater(el) {
  requestAnimationFrame(() => fitTabs(el));
  tabObserver?.observe(el);
}
export function fitTabs(el) {
  const tabs = el.querySelector('.dock-tabs');
  if (!tabs || !el.isConnected) return;
  el.classList.remove('compact-tabs');
  const all = [...tabs.querySelectorAll('.dock-tab')];
  if (all.length < 2) return;
  // A name cut short (its text wider than the space it got) means: icons only.
  if (all.some((t) => { const l = t.querySelector('.dock-tab-label'); return l && l.scrollWidth > l.clientWidth + 1; })) el.classList.add('compact-tabs');
}

function showPanelDocked(id) {
  for (const z of ['left', 'right', 'bottom']) {
    if (defaultLayout[z].groups.some((g) => g.tabs.includes(id))) {
      layout[z].groups.push(group([id]));
      if (layout[z].size < 40) layout[z].size = defaultLayout[z].size;
      return commit();
    }
  }
  layout.right.groups.push(group([id]));
  commit();
}

// Splitter between two groups in a dock: changes their weights.
function groupSplitter(zone, index) {
  const vertical = zone !== 'bottom';
  const s = h('div', { class: `dock-gsplit ${vertical ? 'h' : 'v'}`, role: 'separator', 'aria-orientation': vertical ? 'horizontal' : 'vertical' });
  s.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    s.setPointerCapture(e.pointerId);
    const a = layout[zone].groups[index - 1], b = layout[zone].groups[index];
    const ea = s.previousElementSibling, eb = s.nextElementSibling;
    const ra = ea.getBoundingClientRect(), rb = eb.getBoundingClientRect();
    const total = vertical ? ra.height + rb.height : ra.width + rb.width;
    const start = vertical ? e.clientY : e.clientX;
    const sizeA = vertical ? ra.height : ra.width;
    const wsum = a.weight + b.weight;
    if (a.collapsed || b.collapsed) return;
    s.onpointermove = (ev) => {
      const d = (vertical ? ev.clientY : ev.clientX) - start;
      const na = Math.max(60, Math.min(total - 60, sizeA + d));
      a.weight = (wsum * na) / total;
      b.weight = wsum - a.weight;
      ea.style.flex = `${a.weight} 1 0`;
      eb.style.flex = `${b.weight} 1 0`;
      onChange('resize');
    };
    s.onpointerup = () => { s.onpointermove = null; save(); };
  });
  return s;
}

// Splitters between a dock and the canvas.
export function initZoneSplitters() {
  for (const s of root.querySelectorAll('.dock-split')) {
    const z = s.dataset.split;
    s.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      s.setPointerCapture(e.pointerId);
      const start = z === 'bottom' ? e.clientY : e.clientX;
      const size0 = layout[z].size;
      const max = z === 'bottom' ? window.innerHeight * 0.7 : window.innerWidth * 0.45;
      const min = z === 'left' ? 40 : z === 'right' ? 150 : 60;
      s.onpointermove = (ev) => {
        const p = z === 'bottom' ? ev.clientY : ev.clientX;
        const d = z === 'left' ? p - start : start - p;
        layout[z].size = Math.round(Math.max(min, Math.min(max, size0 + d)));
        const el = zoneEls[z];
        if (z === 'bottom') el.style.height = `${layout[z].size}px`; else el.style.width = `${layout[z].size}px`;
        onChange('resize');
      };
      s.onpointerup = () => { s.onpointermove = null; save(); };
    });
  }
}

// ---- Dragging panels ---------------------------------------------------------------------

let drag = null;

function startDrag(e, id, g, zone) {
  if (e.button !== 0 || e.target.closest('.dock-btn')) return;
  const sx = e.clientX, sy = e.clientY;
  const groupEl0 = e.currentTarget.closest('.dock-group');
  const r0 = groupEl0.getBoundingClientRect();
  const move = (ev) => {
    if (!drag) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      drag = { ids: id ? [id] : g.tabs.slice(), g, zone, ghost: null, offX: sx - r0.left, offY: sy - r0.top, floatEl: zone === 'floating' && (!id || g.tabs.length === 1) ? groupEl0 : null };
      document.body.classList.add('dock-dragging');
      if (!drag.floatEl) {
        drag.ghost = h('div', { class: 'dock-ghost' }, drag.ids.map(panelTitle).join(', '));
        document.body.append(drag.ghost);
      }
      drag.marker = h('div', { class: 'dock-marker' });
      document.body.append(drag.marker);
    }
    if (drag.floatEl) {
      drag.floatEl.style.left = `${ev.clientX - drag.offX}px`;
      drag.floatEl.style.top = `${ev.clientY - drag.offY}px`;
      drag.floatEl.style.pointerEvents = 'none';
    } else {
      drag.ghost.style.left = `${ev.clientX + 12}px`;
      drag.ghost.style.top = `${ev.clientY + 8}px`;
    }
    drag.target = dropTarget(ev.clientX, ev.clientY);
    showMarker(drag.target);
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (!drag) return;
    const d = drag;
    drag = null;
    document.body.classList.remove('dock-dragging');
    d.ghost?.remove();
    d.marker?.remove();
    if (d.floatEl) d.floatEl.style.pointerEvents = '';
    drop(d, d.target, ev.clientX, ev.clientY);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

// What is under the pointer: { kind: 'tabs', g } | { kind: 'insert', zone, index } | null (float)
function dropTarget(x, y) {
  const ws = root.getBoundingClientRect();
  const EDGE = 28;
  for (const el of document.elementsFromPoint(x, y)) {
    if (drag.floatEl && drag.floatEl.contains(el)) continue;
    const gEl = el.closest?.('.dock-group');
    if (gEl) {
      const zone = gEl.dataset.zone;
      const g = groupFromEl(gEl);
      if (!g) return null;
      if (g === drag.g && drag.ids.length === g.tabs.length) return zone === 'floating' ? null : { kind: 'self', rect: gEl.getBoundingClientRect() };
      const head = gEl.querySelector('.dock-head').getBoundingClientRect();
      const r = gEl.getBoundingClientRect();
      if (y <= head.bottom || zone === 'floating') return { kind: 'tabs', g, rect: head };
      const list = layout[zone].groups;
      const i = list.indexOf(g);
      if (zone === 'bottom') {
        const after = x > r.left + r.width / 2;
        return { kind: 'insert', zone, index: after ? i + 1 : i, rect: { left: after ? r.right - 4 : r.left, top: r.top, width: 4, height: r.height } };
      }
      const after = y > r.top + r.height / 2;
      return { kind: 'insert', zone, index: after ? i + 1 : i, rect: { left: r.left, top: after ? r.bottom - 4 : r.top, width: r.width, height: 4 } };
    }
    const zEl = el.closest?.('.dock-zone');
    if (zEl && !zEl.classList.contains('empty')) {
      const zone = zEl.dataset.zone;
      const r = zEl.getBoundingClientRect();
      return { kind: 'insert', zone, index: layout[zone].groups.length, rect: zone === 'bottom' ? { left: r.right - 4, top: r.top, width: 4, height: r.height } : { left: r.left, top: r.bottom - 4, width: r.width, height: 4 } };
    }
  }
  // Edges of the workspace dock into a dock, even an empty one.
  if (y >= ws.top && y <= ws.bottom) {
    if (x - ws.left < EDGE) return { kind: 'insert', zone: 'left', index: 0, rect: { left: ws.left, top: ws.top, width: 6, height: ws.height } };
    if (ws.right - x < EDGE) return { kind: 'insert', zone: 'right', index: 0, rect: { left: ws.right - 6, top: ws.top, width: 6, height: ws.height } };
    if (ws.bottom - y < EDGE) return { kind: 'insert', zone: 'bottom', index: 0, rect: { left: ws.left, top: ws.bottom - 6, width: ws.width, height: 6 } };
  }
  return null;
}

function groupFromEl(el) {
  const zone = el.dataset.zone;
  const all = el.parentElement.querySelectorAll(':scope > .dock-group');
  const i = [...all].indexOf(el);
  return zone === 'floating' ? layout.floating[i] : layout[zone].groups[i];
}

function showMarker(t) {
  const m = drag.marker;
  if (!t) { m.style.display = 'none'; return; }
  const r = t.rect;
  Object.assign(m.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  m.classList.toggle('tabs', t.kind === 'tabs');
  m.classList.toggle('self', t.kind === 'self');
}

function drop(d, t, x, y) {
  const { ids, g: src, zone: srcZone } = d;
  if (t?.kind === 'self') return;
  if (!t) {
    // Float. A floating window that was moved just keeps its place.
    if (srcZone === 'floating' && d.floatEl) {
      src.x = Math.max(0, x - d.offX);
      src.y = Math.max(0, y - d.offY);
      clampFloats();
      commit();
      return;
    }
    const w = 280, hh = 320;
    for (const id of ids) removeTab(id);
    layout.floating.push(group(ids, { x: Math.max(0, x - 40), y: Math.max(0, y - 12), w, h: hh, active: ids[0] }));
    clampFloats();
    commit();
    return;
  }
  // Insert positions count the source group, which may be removed first.
  if (t.kind === 'insert' && t.zone === srcZone && srcZone !== 'floating') {
    const list = layout[srcZone].groups;
    const si = list.indexOf(src);
    if (ids.length === src.tabs.length && si >= 0 && si < t.index) t.index--;
  }
  const keepWeight = ids.length === src.tabs.length ? src.weight : 1;
  for (const id of ids) removeTab(id);
  if (t.kind === 'tabs') {
    for (const id of ids) if (!t.g.tabs.includes(id)) t.g.tabs.push(id);
    t.g.active = ids[0];
    t.g.collapsed = false;
  } else {
    const zl = layout[t.zone];
    zl.groups.splice(Math.min(t.index, zl.groups.length), 0, group(ids, { weight: keepWeight, active: ids[0] }));
    if (zl.size < 40) zl.size = defaultLayout[t.zone].size;
  }
  commit();
}

export const getLayout = () => layout;
// Put every panel back where the layout says (after the phone layout borrowed them).
export const redock = () => render();
export const panelElement = (id) => panels.get(id)?.el;
