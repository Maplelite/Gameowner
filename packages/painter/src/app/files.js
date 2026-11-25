// Opening, saving and exporting: local files, GitHub, autosave and the clipboard.
import { app, changed, addDoc, Doc } from './state.js';
import { h, dialog, toast, setStatus, download, pickFile } from './ui.js';
import { commitFloating } from './canvasview.js';
import { readAseprite, writeAseprite } from '../io/aseprite.js';
import { encodePNG } from '../io/png.js';
import { encodeGIF } from '../io/gif.js';
import { buildSpriteSheet } from '../io/spritesheet.js';
import { parsePaletteFile } from '../io/palette.js';
import { textToBytes } from '../io/bytes.js';
import { GitHubClient } from '../github/github.js';
import { ServerClient } from '../server/server.js';
import { config } from './config.js';
import { hostConnected, saveToHost } from './host.js';
import { Sprite } from '../core/sprite.js';
import { PixelImage } from '../core/image.js';
import { scaleImage, spriteResize } from '../core/transform.js';
import { PALETTE_PRESETS } from '../io/palette.js';
import { sliceKey } from '../core/slices.js';

const OPEN_TYPES = '.aseprite,.ase,.png,.gif,.jpg,.jpeg,.webp,.bmp,.gpl,.hex';
const baseName = (n) => n.replace(/\.[^.]+$/, '');
const ext = (n) => (/\.([^./]+)$/.exec(n)?.[1] || '').toLowerCase();

// ---- Decoding ---------------------------------------------------------------------

export async function decodeImageFile(bytes, type = 'image/png') {
  const blob = new Blob([bytes], { type });
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const data = g.getImageData(0, 0, bmp.width, bmp.height).data;
  return PixelImage.fromRGBA(bmp.width, bmp.height, data);
}

function imageToSprite(img) {
  const s = new Sprite(img.width, img.height, { palette: paletteFromImage(img) });
  s.setCel(s.layers[0].id, 0, img);
  return s;
}

function paletteFromImage(img) {
  const set = new Set();
  for (const c of img.data) {
    if (c >>> 24) set.add(c);
    if (set.size > 256) return PALETTE_PRESETS.DB32.slice();
  }
  return [...set];
}

// Turn file bytes into a document (or apply a palette file to the current one).
export async function openBytes(name, bytes, source = null) {
  const e = ext(name);
  if (e === 'gpl' || e === 'hex') {
    if (!app.doc) throw new Error('Open a sprite before loading a palette.');
    const pal = parsePaletteFile(name, new TextDecoder().decode(bytes));
    app.doc.change('Load Palette', () => { app.doc.sprite.palette = pal.slice(0, 256); });
    changed();
    setStatus(`Loaded palette ${name}`);
    return null;
  }
  let sprite;
  if (e === 'aseprite' || e === 'ase') sprite = await readAseprite(bytes);
  else {
    const type = { png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' }[e];
    if (!type) throw new Error(`KichiCreator Painter cannot open .${e} files.`);
    sprite = imageToSprite(await decodeImageFile(bytes, type));
  }
  const doc = new Doc(sprite, baseName(name));
  doc.source = source;
  addDoc(doc);
  setStatus(`Opened ${name}`);
  return doc;
}

export async function openLocal() {
  if (window.showOpenFilePicker) {
    let handles;
    try {
      handles = await window.showOpenFilePicker({
        multiple: true,
        types: [{ description: 'Sprites, images and palettes', accept: { 'application/octet-stream': ['.aseprite', '.ase', '.gpl', '.hex'], 'image/*': ['.png', '.gif', '.jpg', '.jpeg', '.webp', '.bmp'] } }],
      });
    } catch (e) {
      if (e.name === 'AbortError') return;
      handles = null;
    }
    if (handles) {
      for (const handle of handles) {
        const file = await handle.getFile();
        await openSafely(file.name, new Uint8Array(await file.arrayBuffer()), /\.(aseprite|ase)$/i.test(file.name) ? { type: 'file', handle, fileName: file.name } : null);
      }
      return;
    }
  }
  for (const file of await pickFile(OPEN_TYPES, true)) {
    await openSafely(file.name, new Uint8Array(await file.arrayBuffer()), /\.(aseprite|ase)$/i.test(file.name) ? { type: 'local', fileName: file.name } : null);
  }
}

async function openSafely(name, bytes, source) {
  try {
    return await openBytes(name, bytes, source);
  } catch (e) {
    console.error(e);
    toast(`Could not open ${name}: ${e.message}`, 'error', 6000);
    return null;
  }
}

// Files dropped onto the window.
export function installDrop(target) {
  target.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dropping'); });
  target.addEventListener('dragleave', (e) => { if (e.target === target || !target.contains(e.relatedTarget)) document.body.classList.remove('dropping'); });
  target.addEventListener('drop', async (e) => {
    e.preventDefault();
    document.body.classList.remove('dropping');
    for (const file of e.dataTransfer.files) await openSafely(file.name, new Uint8Array(await file.arrayBuffer()), /\.(aseprite|ase)$/i.test(file.name) ? { type: 'local', fileName: file.name } : null);
  });
}

// ---- Saving -------------------------------------------------------------------------

export async function docBytes(doc, name = doc.fileName) {
  commitFloating(doc);
  const e = ext(name);
  if (e === 'png') return encodePNG(doc.sprite.renderFrame(doc.frame));
  if (e === 'gif') return encodeGIF(doc.sprite.frames.map((f, i) => ({ image: doc.sprite.renderFrame(i), duration: f.duration })));
  return writeAseprite(doc.sprite);
}

function markSaved(doc, where) {
  doc.dirty = false;
  changed('tabs');
  saveAutosave(doc);
  setStatus(`Saved ${where}`);
  toast(`Saved ${where}`, 'ok');
}

export async function save(doc) {
  const src = doc.source;
  if (src?.type === 'github') return saveGitHubSilently(doc);
  if (src?.type === 'server' && config.server) return saveServerSilently(doc);
  if (src?.type === 'host' && hostConnected()) return saveHostSilently(doc);
  if (src?.type === 'kichi' && config.kichicreator) {
    const m = await import('./kichi.js');
    try { return await m.resave(doc); } catch (e) { toast(e.message, 'error', 8000); return null; }
  }
  if (src?.type === 'file' && src.handle) {
    try {
      if ((await src.handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') await src.handle.requestPermission?.({ mode: 'readwrite' });
      const w = await src.handle.createWritable();
      await w.write(await docBytes(doc, src.fileName));
      await w.close();
      return markSaved(doc, src.fileName);
    } catch (e) {
      if (e.name === 'AbortError') return;
      toast(`Could not write ${src.fileName}: ${e.message}`, 'error', 6000);
      return;
    }
  }
  return saveAs(doc);
}

export async function saveAs(doc) {
  const r = await dialog({
    title: 'Save As',
    fields: [
      { name: 'name', label: 'File name', value: doc.fileName.replace(/\.(png|gif)$/i, '.aseprite') },
      { name: 'where', label: 'Save to', type: 'select', value: destinations().some(([v]) => v === doc.source?.type) ? doc.source.type : 'file', options: destinations('A file on this computer') },
    ],
    validate: (v) => (/\.(aseprite|ase)$/i.test(v.name) ? null : 'Save as .aseprite or .ase. Use File › Export for PNG and GIF.'),
  });
  if (!r) return;
  doc.name = baseName(r.name);
  if (r.where === 'github') return saveToGitHub(doc, r.name);
  if (r.where === 'server') return saveToServer(doc, r.name);
  if (r.where === 'host') return saveToHostPage(doc, r.name);
  const bytes = await docBytes(doc, r.name);
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: r.name, types: [{ description: 'Aseprite file', accept: { 'application/octet-stream': ['.aseprite', '.ase'] } }] });
      const w = await handle.createWritable();
      await w.write(bytes);
      await w.close();
      doc.source = { type: 'file', handle, fileName: handle.name };
      doc.name = baseName(handle.name);
      return markSaved(doc, handle.name);
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  download(bytes, r.name);
  doc.source = { type: 'local', fileName: r.name };
  markSaved(doc, `${r.name} (downloaded)`);
}

// ---- Exports ---------------------------------------------------------------------------

const scaleField = { name: 'scale', label: 'Scale', type: 'select', value: '1', options: [1, 2, 3, 4, 5, 6, 8, 10, 16].map((n) => [n, `${n * 100}%`]) };

// Where a file can go: [value, label] pairs for a "Save to" field.
export function destinations(fileLabel = 'Download') {
  const out = [['file', fileLabel]];
  if (config.github) out.push(['github', getToken() ? 'GitHub' : 'GitHub (sign in first)']);
  if (config.server) out.push(['server', config.server.label]);
  if (hostConnected()) out.push(['host', 'The page around KichiCreator Painter']);
  return out;
}

async function exportTo(doc, where, name, bytes, extraFiles = []) {
  if (where === 'server') {
    const path = await serverPathDialog('Export to ' + config.server.label, name, 'Export');
    if (!path) return;
    const client = serverClient();
    for (const [n, b] of [[path, bytes], ...extraFiles.map(([n2, b2]) => [path.replace(/[^/]*$/, n2), b2])]) await client.putFile(n, b);
    toast(`Exported to ${config.server.label}: ${path}`, 'ok');
    return;
  }
  if (where === 'host') {
    for (const [n, b] of [[name, bytes], ...extraFiles]) await saveToHost(null, n, b);
    toast('Sent to the page around KichiCreator Painter', 'ok');
    return;
  }
  if (where === 'github') {
    const target = await githubTargetDialog(doc, name, 'Export to GitHub');
    if (!target) return;
    const client = clientOrThrow();
    for (const [n, b] of [[target.path, bytes], ...extraFiles.map(([n2, b2]) => [target.path.replace(/[^/]*$/, n2), b2])]) {
      await client.putFile(target.repo, n, b, { branch: target.branch, message: target.message || `Export ${n.split('/').pop()}` });
    }
    toast(`Exported to ${target.repo}/${target.path}`, 'ok');
    return;
  }
  download(bytes, name, ext(name) === 'png' ? 'image/png' : ext(name) === 'gif' ? 'image/gif' : 'application/octet-stream');
  for (const [n, b] of extraFiles) download(b, n);
}

// Each slice as its own PNG (cut from the chosen frame), named after the slice.
export async function exportSlices(doc) {
  commitFloating(doc);
  const s = doc.sprite;
  if (!s.slices?.length) return toast('This sprite has no slices: draw some with the Slice tool (Shift+C).', 'warn');
  const r = await dialog({
    title: 'Export Slices',
    body: h('p', { class: 'dialog-message' }, `${s.slices.length} slice${s.slices.length > 1 ? 's' : ''}, one PNG each, named after the slice.`),
    fields: [
      { name: 'frame', label: 'Frame', type: 'number', value: doc.frame + 1, min: 1, max: s.frames.length },
      scaleField,
      { name: 'where', label: 'Save to', type: 'select', value: 'file', options: destinations() },
    ],
    validate: (v) => (v.frame >= 1 && v.frame <= s.frames.length ? null : `Choose a frame from 1 to ${s.frames.length}.`),
  });
  if (!r) return;
  const k = Number(r.scale), f = r.frame - 1;
  const img = s.renderFrame(f);
  const used = new Map();
  const named = [];
  for (const sl of s.slices) {
    const key = sliceKey(sl, f);
    let part = new PixelImage(key.w, key.h);
    part.paste(img, -key.x, -key.y);
    if (k > 1) part = scaleImage(part, part.width * k, part.height * k);
    const base = sl.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'slice';
    const n = used.get(base) || 0;
    used.set(base, n + 1);
    named.push([`${base}${n ? `-${n + 1}` : ''}.png`, await encodePNG(part)]);
  }
  await exportTo(doc, r.where, named[0][0], named[0][1], named.slice(1));
}

export async function exportPNG(doc) {
  commitFloating(doc);
  const r = await dialog({
    title: 'Export PNG',
    fields: [
      { name: 'name', label: 'File name', value: `${doc.name}.png` },
      { name: 'frames', label: 'Frames', type: 'select', value: 'current', options: [['current', `Current frame (${doc.frame + 1})`], ['all', 'Every frame, one file each']] },
      scaleField,
      { name: 'where', label: 'Save to', type: 'select', value: 'file', options: destinations() },
    ],
  });
  if (!r) return;
  const s = doc.sprite, k = Number(r.scale);
  const frames = r.frames === 'all' ? s.frames.map((_, i) => i) : [doc.frame];
  const named = [];
  for (const f of frames) {
    const img = s.renderFrame(f);
    const out = k > 1 ? scaleImage(img, img.width * k, img.height * k) : img;
    const n = frames.length > 1 ? `${baseName(r.name)}${String(f + 1).padStart(String(s.frames.length).length, '0')}.png` : r.name.replace(/(\.png)?$/i, '.png');
    named.push([n, await encodePNG(out)]);
  }
  await exportTo(doc, r.where, named[0][0], named[0][1], named.slice(1));
}

export async function exportGIF(doc) {
  commitFloating(doc);
  const s = doc.sprite;
  const r = await dialog({
    title: 'Export GIF',
    fields: [
      { name: 'name', label: 'File name', value: `${doc.name}.gif` },
      { name: 'tag', label: 'Frames', type: 'select', value: '', options: [['', `All frames (${s.frames.length})`], ...s.tags.map((t) => [t.name, `Tag: ${t.name}`])] },
      scaleField,
      { name: 'loop', label: 'Loop forever', type: 'checkbox', value: true },
      { name: 'where', label: 'Save to', type: 'select', value: 'file', options: destinations() },
    ],
  });
  if (!r) return;
  const tag = s.tags.find((t) => t.name === r.tag) || null;
  const k = Number(r.scale);
  const frames = s.playOrder(tag).map((f) => {
    const img = s.renderFrame(f);
    return { image: k > 1 ? scaleImage(img, img.width * k, img.height * k) : img, duration: s.frames[f].duration };
  });
  const bytes = encodeGIF(frames, { loop: r.loop ? 0 : 1 });
  await exportTo(doc, r.where, r.name.replace(/(\.gif)?$/i, '.gif'), bytes);
}

export async function exportSheet(doc) {
  commitFloating(doc);
  const s = doc.sprite;
  const r = await dialog({
    title: 'Export Sprite Sheet',
    fields: [
      { name: 'name', label: 'File name', value: `${doc.name}.png` },
      { name: 'type', label: 'Layout', type: 'select', value: 'horizontal', options: [['horizontal', 'Horizontal strip'], ['vertical', 'Vertical strip'], ['rows', 'By rows'], ['columns', 'By columns']] },
      { name: 'columns', label: 'Columns (by rows) / rows (by columns)', type: 'number', min: 1, max: 1000, value: Math.ceil(Math.sqrt(s.frames.length)) },
      { name: 'padding', label: 'Border padding (px)', type: 'number', min: 0, max: 64, value: 0 },
      { name: 'spacing', label: 'Spacing between frames (px)', type: 'number', min: 0, max: 64, value: 0 },
      { name: 'tag', label: 'Frames', type: 'select', value: '', options: [['', 'All frames'], ...s.tags.map((t) => [t.name, `Tag: ${t.name}`])] },
      scaleField,
      { name: 'json', label: 'JSON data', type: 'select', value: 'hash', options: [['hash', 'Hash (Aseprite default)'], ['array', 'Array'], ['none', 'No JSON']] },
      { name: 'where', label: 'Save to', type: 'select', value: 'file', options: destinations() },
    ],
  });
  if (!r) return;
  const name = r.name.replace(/(\.png)?$/i, '.png');
  const k = Number(r.scale);
  let src = s;
  if (k > 1) {
    src = s.clone();
    spriteResize(src, s.width * k, s.height * k); // slices scale too
  }
  const sheet = buildSpriteSheet(src, {
    type: r.type, columns: r.columns, rows: r.columns, padding: r.padding, spacing: r.spacing,
    json: r.json, image: name.split('/').pop(), name: doc.name, tag: r.tag || null,
  });
  const png = await encodePNG(sheet.image);
  const extra = r.json === 'none' ? [] : [[name.split('/').pop().replace(/\.png$/i, '.json'), textToBytes(JSON.stringify(sheet.json, null, 1))]];
  await exportTo(doc, r.where, name, png, extra);
}

// ---- GitHub ----------------------------------------------------------------------------

const TOKEN_KEY = 'pixel-studio.github-token';
const GH_PREFS = 'pixel-studio.github-prefs';

export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '';
}

function clientOrThrow() {
  const t = getToken();
  if (!t) throw new Error('Sign in to GitHub first (File › Sign in to GitHub).');
  return new GitHubClient(t);
}

const prefs = () => { try { return JSON.parse(localStorage.getItem(GH_PREFS) || '{}'); } catch { return {}; } };
const savePrefs = (p) => localStorage.setItem(GH_PREFS, JSON.stringify({ ...prefs(), ...p }));

export async function signIn() {
  const r = await dialog({
    title: 'Sign in to GitHub',
    body: h('div', { class: 'dialog-message' },
      h('p', {}, 'Paste a personal access token. A fine-grained token needs “Contents: Read and write” on the repositories you save to; a classic token needs the “repo” scope (or “public_repo” for public repositories).'),
      h('p', {}, h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'Create a token on GitHub'), '. The token is sent only to api.github.com.')),
    fields: [
      { name: 'token', label: 'Token', type: 'password', value: '', autocomplete: 'off' },
      { name: 'remember', label: 'Remember on this computer', type: 'checkbox', value: !!localStorage.getItem(TOKEN_KEY) },
    ],
    ok: 'Sign in',
    validate: async (v) => {
      if (!v.token.trim()) return 'Paste a token.';
      const user = await new GitHubClient(v.token.trim()).user();
      v.login = user.login;
      return null;
    },
  });
  if (!r) return false;
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  (r.remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, r.token.trim());
  const login = (await new GitHubClient(r.token.trim()).user()).login;
  savePrefs({ login });
  app.emit('github');
  toast(`Signed in to GitHub as ${login}`, 'ok');
  return true;
}

export function signOut() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  savePrefs({ login: '' });
  app.emit('github');
  toast('Signed out of GitHub');
}

export const githubLogin = () => (getToken() ? prefs().login || 'GitHub' : '');

async function ensureSignedIn() {
  if (getToken()) return true;
  return signIn();
}

// Ask for repository, branch, path and commit message. Fills repo/branch lists from GitHub.
async function githubTargetDialog(doc, fileName, title) {
  if (!(await ensureSignedIn())) return null;
  const client = clientOrThrow();
  const p = prefs();
  const src = doc.source?.type === 'github' ? doc.source : null;
  const repoList = h('datalist', { id: 'gh-repos' });
  const branchList = h('datalist', { id: 'gh-branches' });
  const folder = (src?.path || p.lastPath || '').replace(/[^/]*$/, '');
  const r = await dialog({
    title,
    body: h('div', {}, repoList, branchList),
    fields: [
      { name: 'repo', label: 'Repository (owner/name)', value: src?.repo || p.lastRepo || '', list: 'gh-repos', placeholder: 'owner/repository' },
      { name: 'branch', label: 'Branch', value: src?.branch || p.lastBranch || '', list: 'gh-branches', placeholder: 'default branch' },
      { name: 'path', label: 'Path in the repository', value: (src && src.path.split('/').pop() === fileName ? src.path : folder + fileName), placeholder: 'sprites/hero.aseprite' },
      { name: 'message', label: 'Commit message', value: `Save ${fileName}` },
    ],
    ok: 'Save',
    onRender: ({ inputs }) => {
      client.repos().then((repos) => {
        for (const rp of repos) if (rp.permissions?.push !== false) repoList.append(h('option', { value: rp.full_name }));
      }).catch(() => {});
      const loadBranches = () => {
        branchList.innerHTML = '';
        const repo = inputs.repo.value.trim();
        if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
        client.branches(repo).then((bs) => { for (const b of bs) branchList.append(h('option', { value: b.name })); }).catch(() => {});
        if (!inputs.branch.value) client.repoInfo(repo).then((info) => { if (!inputs.branch.value) inputs.branch.placeholder = info.default_branch; }).catch(() => {});
      };
      inputs.repo.addEventListener('change', loadBranches);
      loadBranches();
    },
    validate: (v) => {
      if (!/^[\w.-]+\/[\w.-]+$/.test(v.repo.trim())) return 'Enter the repository as owner/name.';
      if (!v.path.trim() || v.path.endsWith('/')) return 'Enter a file path, such as sprites/hero.aseprite.';
      return null;
    },
  });
  if (!r) return null;
  const out = { repo: r.repo.trim(), branch: r.branch.trim() || undefined, path: r.path.trim().replace(/^\/+/, ''), message: r.message.trim() };
  if (!out.branch) out.branch = (await client.repoInfo(out.repo)).default_branch;
  savePrefs({ lastRepo: out.repo, lastBranch: out.branch, lastPath: out.path });
  return out;
}

export async function saveToGitHub(doc, fileName = doc.fileName.replace(/\.(png|gif)$/i, '.aseprite')) {
  const target = await githubTargetDialog(doc, fileName, 'Save to GitHub');
  if (!target) return;
  const client = clientOrThrow();
  const same = doc.source?.type === 'github' && doc.source.repo === target.repo && doc.source.branch === target.branch && doc.source.path === target.path;
  setStatus('Saving to GitHub…');
  const bytes = await docBytes(doc, target.path);
  const res = await client.putFile(target.repo, target.path, bytes, { branch: target.branch, message: target.message, sha: same ? doc.source.sha : undefined });
  doc.source = { type: 'github', repo: target.repo, branch: target.branch, path: target.path, sha: res.sha };
  doc.name = baseName(target.path.split('/').pop());
  markSaved(doc, `to ${target.repo}/${target.path} (${target.branch})`);
}

async function saveGitHubSilently(doc) {
  const src = doc.source;
  if (!getToken() && !(await signIn())) return;
  setStatus('Saving to GitHub…');
  try {
    const bytes = await docBytes(doc, src.path);
    const res = await clientOrThrow().putFile(src.repo, src.path, bytes, { branch: src.branch, sha: src.sha, message: `Update ${src.path.split('/').pop()}` });
    src.sha = res.sha;
    markSaved(doc, `to ${src.repo}/${src.path} (${src.branch})`);
  } catch (e) {
    if (e.status === 409 || e.status === 422) {
      toast('The file changed on GitHub since you opened it. Use Save to GitHub… to overwrite it, or reopen it.', 'error', 8000);
    } else throw e;
  }
}

export async function openFromGitHub() {
  if (!(await ensureSignedIn())) return;
  const client = clientOrThrow();
  const p = prefs();
  let repo = p.lastRepo || '', branch = p.lastBranch || '', path = (p.lastPath || '').replace(/[^/]*$/, '').replace(/\/$/, '');
  const list = h('div', { class: 'gh-browser', role: 'listbox', 'aria-label': 'Files' }, h('div', { class: 'hint' }, 'Enter a repository to browse it.'));
  const crumbs = h('div', { class: 'gh-crumbs' });
  const repoList = h('datalist', { id: 'gh-open-repos' });
  const branchList = h('datalist', { id: 'gh-open-branches' });
  let chosen = null;
  let close = null;
  let browseToken = 0;
  const browse = async () => {
    const token = ++browseToken;
    list.innerHTML = '';
    crumbs.innerHTML = '';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { list.append(h('div', { class: 'hint' }, 'Enter a repository as owner/name.')); return; }
    const parts = path ? path.split('/') : [];
    crumbs.append(h('button', { type: 'button', class: 'link', onclick: () => { path = ''; browse(); } }, repo));
    parts.forEach((seg, i) => crumbs.append(' / ', h('button', { type: 'button', class: 'link', onclick: () => { path = parts.slice(0, i + 1).join('/'); browse(); } }, seg)));
    list.append(h('div', { class: 'hint' }, 'Loading…'));
    try {
      const entries = await client.list(repo, path, branch || undefined);
      if (token !== browseToken) return; // a newer listing was asked for
      list.innerHTML = '';
      if (path) list.append(h('button', { type: 'button', class: 'gh-entry dir', onclick: () => { path = path.split('/').slice(0, -1).join('/'); browse(); } }, '⬑ ..'));
      for (const en of entries) {
        const openable = en.type === 'dir' || /\.(aseprite|ase|png|gif|jpe?g|webp|bmp|gpl|hex)$/i.test(en.name);
        list.append(h('button', {
          type: 'button', class: `gh-entry ${en.type}`, disabled: !openable,
          onclick: () => { if (en.type === 'dir') { path = en.path; browse(); } else { chosen = en.path; close?.(); } },
        }, (en.type === 'dir' ? '📁 ' : '📄 ') + en.name));
      }
      if (!entries.length) list.append(h('div', { class: 'hint' }, 'This folder is empty.'));
    } catch (e) {
      if (token !== browseToken) return;
      list.innerHTML = '';
      list.append(h('div', { class: 'dialog-error' }, e.status === 404 ? 'Not found. Check the repository, branch and that the token can read it.' : e.message));
    }
  };
  const r = await dialog({
    title: 'Open from GitHub',
    width: 'min(560px, 94vw)',
    body: h('div', {}, repoList, branchList),
    fields: [
      { name: 'repo', label: 'Repository (owner/name)', value: repo, list: 'gh-open-repos', placeholder: 'owner/repository' },
      { name: 'branch', label: 'Branch', value: branch, list: 'gh-open-branches', placeholder: 'default branch' },
      { name: 'files', label: 'Files', type: 'custom', el: h('div', {}, crumbs, list) },
    ],
    ok: 'Browse',
    onRender: ({ inputs, close: c, form }) => {
      close = () => { form.requestSubmit(); };
      void c;
      client.repos().then((rs) => { for (const x of rs) repoList.append(h('option', { value: x.full_name })); }).catch(() => {});
      const update = () => {
        repo = inputs.repo.value.trim();
        branch = inputs.branch.value.trim();
        branchList.innerHTML = '';
        if (/^[\w.-]+\/[\w.-]+$/.test(repo)) client.branches(repo).then((bs) => { for (const b of bs) branchList.append(h('option', { value: b.name })); }).catch(() => {});
        browse();
      };
      inputs.repo.addEventListener('change', () => { path = ''; update(); });
      inputs.branch.addEventListener('change', update);
      update();
    },
    validate: async () => {
      if (chosen) return null;
      repo = form_value('repo'); branch = form_value('branch');
      await browse();
      return 'Click a file to open it.';
    },
  });
  if (!r || !chosen) return;
  const file = await client.getFile(repo, chosen, branch || undefined);
  if (!file) throw new Error(`${chosen} was not found.`);
  const br = branch || (await client.repoInfo(repo)).default_branch;
  savePrefs({ lastRepo: repo, lastBranch: br, lastPath: chosen });
  const saveable = /\.(aseprite|ase)$/i.test(chosen);
  await openBytes(chosen.split('/').pop(), file.bytes, saveable ? { type: 'github', repo, branch: br, path: chosen, sha: file.sha } : null);
}

function form_value(name) {
  return document.querySelector(`.dialog form [name=${name}]`)?.value.trim() || '';
}

// ---- Game server ---------------------------------------------------------------------

export const serverClient = () => {
  if (!config.server) throw new Error('No game server is set up for this KichiCreator Painter.');
  return new ServerClient(config.server);
};

const SERVER_PREFS = 'pixel-studio.server-prefs';
const serverPrefs = () => { try { return JSON.parse(localStorage.getItem(SERVER_PREFS) || '{}'); } catch { return {}; } };

// Browse the server's folders; resolves with a file path, or null.
// mode 'open' picks an existing file; mode 'save' takes a path (a file click fills it in).
async function serverPathDialog(title, fileName, ok = 'Save', mode = 'save', startPath = null) {
  const client = serverClient();
  const last = startPath ?? serverPrefs().lastPath ?? '';
  let folder = last.includes('/') ? last.replace(/\/[^/]*$/, '') : '';
  let chosen = null;
  const list = h('div', { class: 'gh-browser', role: 'listbox', 'aria-label': 'Files' });
  const crumbs = h('div', { class: 'gh-crumbs' });
  let token = 0;
  let pathInput = null;
  let submit = null;
  const browse = async () => {
    const t = ++token;
    crumbs.innerHTML = '';
    const parts = folder ? folder.split('/') : [];
    crumbs.append(h('button', { type: 'button', class: 'link', onclick: () => { folder = ''; browse(); } }, config.server.label));
    parts.forEach((seg, i) => crumbs.append(' / ', h('button', { type: 'button', class: 'link', onclick: () => { folder = parts.slice(0, i + 1).join('/'); browse(); } }, seg)));
    list.innerHTML = '';
    list.append(h('div', { class: 'hint' }, 'Loading…'));
    try {
      const entries = await client.list(folder);
      if (t !== token) return;
      list.innerHTML = '';
      if (folder) list.append(h('button', { type: 'button', class: 'gh-entry dir', onclick: () => { folder = folder.split('/').slice(0, -1).join('/'); browse(); } }, '⬑ ..'));
      for (const en of entries) {
        const openable = en.type === 'dir' || /\.(aseprite|ase|png|gif|jpe?g|webp|bmp|gpl|hex)$/i.test(en.name);
        list.append(h('button', {
          type: 'button', class: `gh-entry ${en.type}`, disabled: !openable,
          onclick: () => {
            if (en.type === 'dir') { folder = en.path; browse(); if (pathInput) pathInput.value = `${folder}/${pathInput.value.split('/').pop()}`; return; }
            if (mode === 'open') { chosen = en.path; submit?.(); } else if (pathInput) pathInput.value = en.path;
          },
        }, (en.type === 'dir' ? '📁 ' : '📄 ') + en.name));
      }
      if (!entries.length) list.append(h('div', { class: 'hint' }, 'This folder is empty.'));
    } catch (e) {
      if (t !== token) return;
      list.innerHTML = '';
      list.append(h('div', { class: 'dialog-error' }, e.message));
    }
  };
  const fields = [];
  if (mode === 'save') fields.push({ name: 'path', label: 'Path', value: (folder ? folder + '/' : '') + fileName, placeholder: 'sprites/hero.aseprite' });
  fields.push({ name: 'files', label: 'Files', type: 'custom', el: h('div', {}, crumbs, list) });
  const r = await dialog({
    title,
    width: 'min(560px, 94vw)',
    fields,
    ok: mode === 'open' ? 'Open' : ok,
    onRender: ({ inputs, form }) => { pathInput = inputs.path || null; submit = () => form.requestSubmit(); browse(); },
    validate: (v) => {
      if (mode === 'open') return chosen ? null : 'Click a file to open it.';
      if (!v.path.trim() || v.path.trim().endsWith('/')) return 'Enter a file path, such as sprites/hero.aseprite.';
      return null;
    },
  });
  if (!r) return null;
  const path = mode === 'open' ? chosen : r.path.trim().replace(/^\/+/, '');
  localStorage.setItem(SERVER_PREFS, JSON.stringify({ lastPath: path }));
  return path;
}

export async function saveToServer(doc, fileName = doc.fileName.replace(/\.(png|gif)$/i, '.aseprite')) {
  const startPath = doc.source?.type === 'server' ? doc.source.path : null;
  const path = await serverPathDialog(`Save to ${config.server.label}`, fileName, 'Save', 'save', startPath);
  if (!path) return;
  const client = serverClient();
  const same = doc.source?.type === 'server' && doc.source.path === path;
  const bytes = await docBytes(doc, path);
  const res = await client.putFile(path, bytes, { etag: same ? doc.source.etag : undefined });
  doc.source = { type: 'server', path, etag: res.etag };
  doc.name = baseName(path.split('/').pop());
  markSaved(doc, `to ${config.server.label}: ${path}`);
}

async function saveServerSilently(doc) {
  const src = doc.source;
  setStatus(`Saving to ${config.server.label}…`);
  try {
    const res = await serverClient().putFile(src.path, await docBytes(doc, src.path), { etag: src.etag || undefined });
    src.etag = res.etag;
    markSaved(doc, `to ${config.server.label}: ${src.path}`);
  } catch (e) {
    if (e.status === 412 || e.status === 409) toast(`${src.path} changed on ${config.server.label} since you opened it. Use Save As to save it anyway, or reopen it.`, 'error', 8000);
    else throw e;
  }
}

export async function openFromServer() {
  const path = await serverPathDialog(`Open from ${config.server.label}`, '', 'Open', 'open');
  if (!path) return;
  const file = await serverClient().getFile(path);
  if (!file) throw new Error(`${path} was not found on ${config.server.label}.`);
  const saveable = /\.(aseprite|ase)$/i.test(path);
  await openBytes(path.split('/').pop(), file.bytes, saveable ? { type: 'server', path, etag: file.etag } : null);
}

// ---- The page around KichiCreator Painter (embedding) ------------------------------------------

export async function openFromHost(name, bytes, id) {
  const saveable = /\.(aseprite|ase)$/i.test(name);
  await openBytes(name, bytes, saveable ? { type: 'host', id, fileName: name } : null);
}

async function saveToHostPage(doc, fileName) {
  const bytes = await docBytes(doc, fileName);
  setStatus('Saving…');
  const res = await saveToHost(doc.source?.type === 'host' ? doc.source.id : null, fileName, bytes);
  doc.source = { type: 'host', id: res.id ?? null, fileName };
  markSaved(doc, fileName);
}

async function saveHostSilently(doc) {
  const src = doc.source;
  setStatus('Saving…');
  const res = await saveToHost(src.id, src.fileName, await docBytes(doc, src.fileName));
  if (res.id != null) src.id = res.id;
  markSaved(doc, src.fileName);
}

// ---- Autosave (IndexedDB) ------------------------------------------------------------

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('pixel-studio', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('docs', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction('docs', mode);
    const store = t.objectStore('docs');
    const r = fn(store);
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  }));
}

const timers = new Map();
export function scheduleAutosave(doc) {
  if (!doc) return;
  clearTimeout(timers.get(doc.id));
  timers.set(doc.id, setTimeout(() => saveAutosave(doc), 1200));
}

export async function saveAutosave(doc) {
  try {
    if (!app.docs.includes(doc)) return;
    const bytes = await writeAseprite(doc.sprite);
    const { handle, ...rest } = doc.source || {};
    const record = {
      id: doc.id, name: doc.name, bytes, dirty: doc.dirty, order: app.docs.indexOf(doc),
      source: doc.source ? { ...rest, ...(handle ? { handle } : {}) } : null, savedAt: Date.now(),
      frame: doc.frame, layerIndex: doc.sprite.layerIndex(doc.layerId),
    };
    try { await tx('readwrite', (s) => s.put(record)); } catch { delete record.source?.handle; await tx('readwrite', (s) => s.put(record)); }
    app.emit('autosaved');
  } catch (e) {
    console.warn('Autosave failed', e);
  }
}

export function forgetAutosave(doc) {
  clearTimeout(timers.get(doc.id));
  tx('readwrite', (s) => s.delete(doc.id)).catch(() => {});
}

export async function restoreAutosaves() {
  let records = [];
  try { records = (await tx('readonly', (s) => s.getAll())) || []; } catch { return 0; }
  records.sort((a, b) => a.order - b.order);
  for (const r of records) {
    try {
      const sprite = await readAseprite(r.bytes);
      const doc = new Doc(sprite, r.name);
      doc.id = r.id;
      doc.source = r.source;
      doc.dirty = r.dirty;
      doc.frame = Math.min(r.frame || 0, sprite.frames.length - 1);
      if (sprite.layers[r.layerIndex]) doc.layerId = sprite.layers[r.layerIndex].id;
      app.docs.push(doc);
    } catch (e) {
      console.warn('Could not restore an autosaved sprite', e);
    }
  }
  return records.length;
}

// ---- System clipboard -------------------------------------------------------------------

export async function writeSystemClipboard(image) {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return;
    const png = await encodePNG(image);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    app.clipboardStamp = Date.now();
  } catch { /* clipboard permission is optional */ }
}

// Only used when the internal clipboard is empty: images copied from other apps.
export async function readSystemClipboard() {
  if (app.clipboard) return null;
  try {
    if (!navigator.clipboard?.read) return null;
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const img = await decodeImageFile(new Uint8Array(await (await item.getType(type)).arrayBuffer()), type);
      return { image: img, mask: new Uint8Array(img.width * img.height).fill(1), x: 0, y: 0, fromSystem: true };
    }
  } catch { /* no permission or no image */ }
  return null;
}
