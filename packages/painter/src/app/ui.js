// Small DOM helpers: element builder, modal dialogs, toasts.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sv == null) continue;
        if (sk.startsWith('--')) el.style.setProperty(sk, sv);
        else el.style[sk] = sv;
      }
    }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

// An icon from assets/icons (Tabler Icons, see assets/icons/CREDITS.md), drawn in the
// text colour through a CSS mask.
export function icon(name) {
  const url = new URL(`assets/icons/${name}.svg`, document.baseURI).href;
  return h('span', { class: 'ico', 'aria-hidden': 'true', style: { maskImage: `url("${url}")`, webkitMaskImage: `url("${url}")` } });
}

let toastTimer = 0;
export function toast(message, kind = 'info', ms = 3500) {
  const el = $('#toast');
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, ms);
}

export function setStatus(text) {
  const el = $('#status-text');
  if (el) el.textContent = text;
}

let openDialogs = 0;
export const dialogOpen = () => openDialogs > 0;

/**
 * Show a modal dialog. `fields`: [{ name, label, type: 'text'|'number'|'select'|'checkbox'|'color'|'textarea'|'custom',
 * value, options: [[value,label]], min, max, step, el (custom) }].
 * Resolves with the values object, or null when cancelled.
 */
export function dialog({ title, fields = [], ok = 'OK', cancel = 'Cancel', body = null, width = null, onRender = null, validate = null }) {
  return new Promise((resolve) => {
    openDialogs++;
    const inputs = {};
    const form = h('form', { class: 'dialog-form', novalidate: true });
    if (body) form.append(body);
    for (const f of fields) {
      let input;
      const id = `f-${f.name}-${Math.random().toString(36).slice(2, 7)}`;
      if (f.type === 'select') {
        input = h('select', { id, name: f.name }, (f.options || []).map(([v, l]) => h('option', { value: v, selected: String(v) === String(f.value) }, l)));
      } else if (f.type === 'checkbox') {
        input = h('input', { id, name: f.name, type: 'checkbox', checked: !!f.value });
      } else if (f.type === 'textarea') {
        input = h('textarea', { id, name: f.name, rows: f.rows || 3 }, f.value ?? '');
      } else if (f.type === 'custom') {
        input = f.el;
      } else {
        input = h('input', {
          id, name: f.name, type: f.type || 'text', value: f.value ?? '', min: f.min, max: f.max, step: f.step,
          placeholder: f.placeholder, list: f.list, autocomplete: f.autocomplete || 'off', spellcheck: 'false',
        });
      }
      inputs[f.name] = input;
      const row = h('div', { class: `field field-${f.type || 'text'}` },
        f.type === 'checkbox' ? [input, h('label', { for: id }, f.label)] : [h('label', { for: id }, f.label), input]);
      if (f.hint) row.append(h('div', { class: 'hint' }, f.hint));
      form.append(row);
    }
    const error = h('div', { class: 'dialog-error', role: 'alert' });
    form.append(error);
    const okBtn = h('button', { type: 'submit', class: 'primary' }, ok);
    const cancelBtn = cancel ? h('button', { type: 'button', onclick: () => close(null) }, cancel) : null;
    form.append(h('div', { class: 'dialog-buttons' }, cancelBtn, okBtn));
    const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: width ? { width } : null },
      h('div', { class: 'dialog-title' }, title), form);
    const overlay = h('div', { class: 'overlay' }, box);
    const values = () => {
      const v = {};
      for (const f of fields) {
        const el = inputs[f.name];
        if (f.type === 'custom') v[f.name] = f.getValue ? f.getValue() : undefined;
        else if (f.type === 'checkbox') v[f.name] = el.checked;
        else if (f.type === 'number') v[f.name] = Number(el.value);
        else v[f.name] = el.value;
      }
      return v;
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    function close(result) {
      openDialogs--;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(result);
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = values();
      if (validate) {
        okBtn.disabled = true;
        try {
          const msg = await validate(v);
          if (msg) { error.textContent = msg; return; }
        } catch (err) {
          error.textContent = err.message || String(err);
          return;
        } finally {
          okBtn.disabled = false;
        }
      }
      close(v);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    if (onRender) onRender({ inputs, form, box, close, error, values });
    const first = form.querySelector('input:not([type=checkbox]),select,textarea');
    (first || okBtn).focus();
    if (first?.select) first.select();
  });
}

export async function confirmDialog(title, message, ok = 'OK') {
  const r = await dialog({ title, body: h('p', { class: 'dialog-message' }, message), ok });
  return !!r;
}

export function alertDialog(title, message) {
  return dialog({ title, body: h('p', { class: 'dialog-message' }, message), cancel: null });
}

export function download(bytesOrBlob, name, type = 'application/octet-stream') {
  const blob = bytesOrBlob instanceof Blob ? bytesOrBlob : new Blob([bytesOrBlob], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

// A right-click menu at (x, y). items: [label, fn, { shortcut, disabled, checked }] or '-'.
let ctxMenu = null;
export function closeContextMenu() { ctxMenu?.remove(); ctxMenu = null; }
export function contextMenu(x, y, items) {
  closeContextMenu();
  const list = h('div', { class: 'menu-list ctx-menu', role: 'menu' });
  for (const it of items) {
    if (it === '-') { list.append(h('div', { class: 'menu-sep' })); continue; }
    const [label, fn, o = {}] = it;
    list.append(h('button', {
      class: 'menu-item', role: 'menuitem', disabled: !!o.disabled,
      onclick: () => { closeContextMenu(); fn(); },
    }, h('span', {}, (o.checked ? '✓ ' : '') + label), h('span', { class: 'kbd' }, o.shortcut || '')));
  }
  document.body.append(list);
  const r = list.getBoundingClientRect();
  list.style.left = `${Math.max(0, Math.min(x, window.innerWidth - r.width - 4))}px`;
  list.style.top = `${Math.max(0, Math.min(y, window.innerHeight - r.height - 4))}px`;
  ctxMenu = list;
  setTimeout(() => {
    const off = (e) => { if (!list.contains(e.target)) { closeContextMenu(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  });
  const onKey = (e) => { if (e.key === 'Escape') { closeContextMenu(); document.removeEventListener('keydown', onKey, true); } };
  document.addEventListener('keydown', onKey, true);
  list.querySelector('button:not(:disabled)')?.focus();
  return list;
}
