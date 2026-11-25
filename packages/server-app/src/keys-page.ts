/**
 * The Keys and tokens card of the panel page (H2c): its style, its markup and its script,
 * put into the page by page.ts. A key is typed into a password field that is emptied as soon
 * as it is sent; the page never receives a value, only "set or not" and the time it changed.
 */

export const KEYS_STYLE = String.raw`
.key { border-top: 1px solid var(--line); padding: 14px 0; }
.key:first-of-type { border-top: 0; }
.key h3 { font-size: 16px; margin: 0 0 2px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.provider { border-top: 1px solid var(--line); padding: 14px 0; }
.provider:first-of-type { border-top: 0; }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0 14px; }
.tag { font-size: 12px; font-weight: 600; border-radius: 999px; padding: 1px 10px; border: 1px solid var(--line-strong); color: var(--muted); }
.tag.set { color: var(--ok); border-color: var(--ok); }
.tag.later { color: var(--warn); border-color: var(--warn); }
.key details { margin: 6px 0; }
.key summary { cursor: pointer; color: var(--accent); font-weight: 600; }
.key ol { margin: 6px 0 0; padding-left: 20px; }
.key .row input, .provider .row input { flex: 1; min-width: 200px; }
.key .result { margin-top: 6px; font-size: 14px; }
.key .result.ok { color: var(--ok); } .key .result.bad { color: var(--error); }
`;

export const KEYS_CARD = String.raw`
  <section class="card" id="keys-card">
    <h2>Keys and tokens</h2>
    <p class="muted">Passwords this app and your game need to talk to other services. A key is kept safe and
    <b>never shown again</b>: you can only replace it or remove it. Never paste a key into a chat, an email or a
    document.</p>
    <p id="keys-note" class="notice" hidden></p>
    <div id="keys"></div>
  </section>

  <section class="card" id="signin-card">
    <h2>Sign in with other services</h2>
    <p class="muted">Let players sign in with Google, Discord and others. For each one, make an app in the
    service's console, paste its <b>redirect address</b> there, and put its client id and secret here.
    The redirect address must match the game's public address <b>exactly</b>, so set that first.</p>
    <p id="signin-note" class="notice" hidden></p>
    <div id="signin-base" hidden>
      <label for="signin-url">Public address of the game <span class="hint">For example https://play.example.com. Redirect addresses are built from it. Change it and the redirect addresses change: enter them again in each console.</span></label>
      <div class="row"><input id="signin-url" type="text" autocomplete="off"><button id="signin-url-save" class="small primary">Save address</button></div>
      <p id="signin-url-result" class="result"></p>
    </div>
    <div id="signin"></div>
  </section>
`;

export const KEYS_SCRIPT = String.raw`
const keyResults = {};
let keysView = null, signView = null;
const drafts = {};
function typingInKeys() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest('#keys, #signin, #signin-base') && a.tagName === 'INPUT' && a.type !== 'checkbox') || Array.from(document.querySelectorAll('#keys input, #signin input, #signin-base input')).some((i) => i.dataset.dirty && (i.type === 'checkbox' || i.type !== 'password' || i.value !== ''));
}
function tagFor(k) {
  const tag = document.createElement('span');
  tag.className = 'tag' + (k.forLater ? ' later' : k.set ? ' set' : '');
  tag.textContent = k.forLater ? 'For later' : k.set ? 'Set' : 'Not set';
  return tag;
}
function keyRow(k, afterChange, before) {
  const box = document.createElement('div');
  const row = document.createElement('div'); row.className = 'row';
  const input = document.createElement('input'); input.type = 'password'; input.autocomplete = 'new-password';
  input.placeholder = k.set ? 'Paste a new one to replace it' : 'Paste it here'; input.setAttribute('aria-label', k.name); input.oninput = () => { input.dataset.dirty = '1'; };
  const save = document.createElement('button'); save.className = 'primary small'; save.textContent = k.set ? 'Replace' : 'Save';
  const out = document.createElement('div'); out.className = 'result';
  const show = (text, ok) => { out.textContent = text; out.className = 'result ' + (ok ? 'ok' : 'bad'); keyResults[k.id] = { text, ok }; };
  save.onclick = async () => {
    const value = input.value; input.value = '';
    if (!value.trim()) { show('Paste the key first.', false); return; }
    try { if (before) await before(); await api('/api/keys/set', { id: k.id, value }); keyResults[k.id] = { text: 'Saved. It is not shown again.', ok: true }; await afterChange(); }
    catch (e) { show(e.message, false); }
  };
  row.append(input, save);
  if (k.set) {
    const rm = document.createElement('button'); rm.className = 'danger small'; rm.textContent = 'Remove';
    rm.onclick = async () => {
      if (!confirm('Remove "' + k.name + '"? What uses it stops working until you set it again. Earlier backups of the game still hold it, so if it leaked, also revoke it with the service that gave it to you.')) return;
      try { await api('/api/keys/clear', { id: k.id }); keyResults[k.id] = { text: 'Removed.', ok: true }; await afterChange(); } catch (e) { show(e.message, false); }
    };
    row.append(rm);
  }
  if (k.set && k.canTest) {
    const t = document.createElement('button'); t.className = 'small'; t.textContent = 'Test';
    t.onclick = async () => { t.disabled = true; show('Testing...', true); try { const r = await api('/api/keys/test', { id: k.id }); show(r.message, r.ok); } catch (e) { show(e.message, false); } t.disabled = false; };
    row.append(t);
  }
  box.append(row);
  const r = keyResults[k.id]; if (r) { out.textContent = r.text; out.className = 'result ' + (r.ok ? 'ok' : 'bad'); }
  box.append(out);
  return box;
}
function stepsFor(steps) {
  const det = document.createElement('details'); const sum = document.createElement('summary'); sum.textContent = 'Where to get it';
  const ol = document.createElement('ol'); for (const s of steps) { const li = document.createElement('li'); li.textContent = s; ol.append(li); }
  det.append(sum, ol); return det;
}
function changedLine(k) {
  const c = document.createElement('p'); c.className = 'hint';
  c.textContent = (k.set ? 'Saved' : 'Removed') + (k.changedAt ? ' ' + when(k.changedAt) : '') + (k.set && !k.readable ? '. The game cannot read it any more: enter it again.' : '.');
  return c;
}
async function reloadKeys() { keysView = await api('/api/keys'); renderKeys(); signView = await api('/api/sign-in'); renderSignIn(); refresh(); }
function renderKeys() {
  const box = $('keys'); box.replaceChildren();
  const note = $('keys-note'); note.hidden = !keysView.gameNote; note.textContent = keysView.gameNote || '';
  for (const k of keysView.keys) {
    if (k.section === 'signin') continue;
    const d = document.createElement('div'); d.className = 'key';
    const h = document.createElement('h3'); h.append(k.name, tagFor(k)); d.append(h);
    const p = document.createElement('p'); p.className = 'muted'; p.textContent = k.purpose; d.append(p);
    if (k.set || k.changedAt) d.append(changedLine(k));
    if (k.steps.length) d.append(stepsFor(k.steps));
    if (!k.forLater) d.append(keyRow(k, reloadKeys));
    box.append(d);
  }
}
function field(label, value, onInput, hint) {
  const wrap = document.createElement('div');
  const l = document.createElement('label'); l.textContent = label;
  if (hint) { const h = document.createElement('span'); h.className = 'hint'; h.textContent = ' ' + hint; l.append(h); }
  const i = document.createElement('input'); i.type = 'text'; i.autocomplete = 'off'; i.value = value;
  i.oninput = () => { i.dataset.dirty = '1'; onInput(i.value); };
  wrap.append(l, i); return wrap;
}
function renderSignIn() {
  const note = $('signin-note'); note.hidden = !signView.note; note.textContent = signView.note || '';
  $('signin-base').hidden = !signView.available;
  if (document.activeElement !== $('signin-url') && !$('signin-url').dataset.dirty) $('signin-url').value = signView.publicUrl;
  const box = $('signin'); box.replaceChildren();
  for (const p of signView.providers) {
    const d = document.createElement('div'); d.className = 'provider';
    const h = document.createElement('h3'); h.style.cssText = 'font-size:16px;margin:0 0 4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap';
    h.append(p.label, tagFor({ set: p.enabled })); h.lastChild.textContent = p.enabled ? 'On' : 'Off';
    d.append(h);
    // A draft holds only the fields the person edited; every other field follows the game's fresh view.
    const draft = drafts[p.id] || (drafts[p.id] = {});
    const same = (k, v) => (typeof v === 'string' ? v.trim() : v) === (p[k] === undefined || p[k] === null ? (k === 'enabled' ? false : '') : p[k]);
    for (const k of Object.keys(draft)) if (same(k, draft[k])) delete draft[k];
    const val = (k) => (k in draft ? draft[k] : p[k] === undefined || p[k] === null ? (k === 'enabled' ? false : '') : p[k]);
    const on = document.createElement('label'); on.style.fontWeight = '400';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = val('enabled'); cb.onchange = () => { cb.dataset.dirty = '1'; draft.enabled = cb.checked; };
    on.append(cb, ' Show this sign-in in the game'); d.append(on);
    const grid = document.createElement('div'); grid.className = 'fields';
    grid.append(field(p.id === 'apple' ? 'Services ID (client id)' : 'Client ID', val('clientId'), (v) => { draft.clientId = v; }, 'Not secret.'));
    if (p.id === 'apple') {
      grid.append(field('Team ID', val('teamId'), (v) => { draft.teamId = v; }), field('Key ID', val('keyId'), (v) => { draft.keyId = v; }));
    }
    d.append(grid);
    const addr = document.createElement('div'); addr.className = 'addr';
    const al = document.createElement('span'); al.textContent = 'Redirect address';
    const code = document.createElement('code'); code.textContent = p.redirectUri;
    addr.append(al, code, copyButton(p.redirectUri)); d.append(addr);
    const hint = document.createElement('p'); hint.className = 'hint'; hint.textContent = 'Enter this in the service’s console exactly as shown. If it differs by one letter, sign-in fails.'; d.append(hint);
    const saveRow = document.createElement('div'); saveRow.className = 'row';
    const sb = document.createElement('button'); sb.className = 'primary small'; sb.textContent = 'Save settings';
    const res = document.createElement('span'); res.className = 'result';
    const idChanged = () => ['clientId', 'teamId', 'keyId'].some((k) => k in draft && !same(k, draft[k]));
    const changed = () => idChanged() || ('enabled' in draft && !same('enabled', draft.enabled));
    const saveCard = async () => {
      const body = { provider: p.id, enabled: val('enabled'), clientId: val('clientId') };
      if (p.id === 'apple') { body.teamId = val('teamId'); body.keyId = val('keyId'); }
      const wasSet = p.secret.set;
      signView = await api('/api/sign-in/settings', body);
      delete drafts[p.id];
      if (signView.cleared && signView.cleared.length) keyResults[p.secret.id] = { text: 'The ' + p.secret.name.toLowerCase() + ' was removed because the ' + (p.id === 'apple' ? 'ids' : 'client id') + ' changed: paste it again.', ok: false };
      return wasSet;
    };
    sb.onclick = async () => {
      if (idChanged() && p.secret.set && !confirm('Changing the client id removes the saved ' + p.secret.name.toLowerCase() + ' so it cannot be used with another app. You will paste it again. Continue?')) return;
      try { await saveCard(); renderSignIn(); } catch (e) { res.textContent = e.message; res.className = 'result bad'; }
    };
    const before = async () => {
      if (!changed()) return;
      if (idChanged() && p.secret.set && !confirm('Changing the client id removes the saved secret. Continue?')) throw new Error('Not saved.');
      await saveCard();
    };
    saveRow.append(sb, res); d.append(saveRow);
    d.append(stepsFor(p.steps));
    const kh = document.createElement('p'); kh.style.cssText = 'margin:10px 0 2px;font-weight:600'; kh.append(p.secret.name + ' ', tagFor(p.secret)); d.append(kh);
    if (p.secret.set || p.secret.changedAt) d.append(changedLine(p.secret));
    d.append(keyRow(p.secret, reloadKeys, before));
    box.append(d);
  }
}
$('signin-url').oninput = () => { $('signin-url').dataset.dirty = '1'; };
$('signin-url-save').onclick = async () => {
  const out = $('signin-url-result');
  const typed = $('signin-url').value.trim();
  try { signView = await api('/api/sign-in/settings', { publicUrl: typed }); delete $('signin-url').dataset.dirty; renderSignIn(); out.textContent = typed === '' ? 'Back to the default address. Check the redirect addresses below.' : 'Saved here and in Settings. Check the redirect addresses below.'; out.className = 'result ok'; }
  catch (e) { out.textContent = e.message; out.className = 'result bad'; }
};
async function loadKeys() {
  if (typingInKeys()) return;
  try { keysView = await api('/api/keys'); renderKeys(); signView = await api('/api/sign-in'); renderSignIn(); } catch (e) {}
}
`;
