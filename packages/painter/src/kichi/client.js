// A client for the KichiCreator editor's own server interface (the requests its editor
// web app makes): the asset library and content rows. It runs on the KichiCreator site
// and signs in with that site's cookie. See docs/kichicreator-integration.md.
import { bytesToBase64 } from '../io/bytes.js';

export class KichiError extends Error {
  constructor(message, status, data = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const why = (status, data, label) => {
  const code = data?.error || data?.code;
  if (status === 0) return `Could not reach ${label}.`;
  if (status === 401) return `Sign in to ${label} first (in another tab on this site), then try again.`;
  if (code === 'code_required') return `${label} asks for your two-step sign-in code: enter it in the ${label} editor, then try again.`;
  if (status === 403) return `Your ${label} account may not change the game's content (it needs the editor's edit permission).`;
  if (status === 404) return `${label} does not have that here.`;
  if (status === 409) return `Someone changed it in ${label} since you opened it.`;
  if (status === 413) return `The picture is too big for ${label} (16 MB at most, 8192 px a side).`;
  if (status === 415) return `${label} cannot store that kind of file.`;
  if (status === 400 && Array.isArray(data?.issues)) return `${label} refused it: ${data.issues.map((i) => `${i.path ? `${i.path}: ` : ''}${i.message}`).join('; ')}`;
  if (status === 423 || code === 'leased') return `Someone is editing it in ${label} right now.`;
  return `${label} answered ${status}${code ? ` (${code})` : ''}.`;
};

export class KichiClient {
  /** config: { api: '/api', assets: '/assets', label } */
  constructor(config = {}, { fetch: f = globalThis.fetch.bind(globalThis) } = {}) {
    this.api = String(config.api || '/api').replace(/\/+$/, '');
    this.assetsBase = String(config.assets || '/assets').replace(/\/+$/, '');
    this.label = config.label || 'KichiCreator';
    this.fetch = f;
    this._types = null;
  }

  async request(method, path, body) {
    let res;
    try {
      res = await this.fetch(`${this.api}${path}`, {
        method,
        credentials: 'include',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new KichiError(why(0, {}, this.label), 0);
    }
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { /* a gateway page */ }
    if (!res.ok) throw new KichiError(why(res.status, data, this.label), res.status, data);
    return data;
  }

  // What the signed-in person may do: { view, edit, publish, ... }.
  access() { return this.request('GET', '/editor/access'); }

  // The content types this server has (cached).
  async types() {
    if (!this._types) this._types = (await this.request('GET', '/editor/types')).types.map((t) => t.id);
    return this._types;
  }

  async hasType(id) { return (await this.types()).includes(id); }

  listAssets(query = {}) {
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '')).toString();
    return this.request('GET', `/editor/assets${q ? `?${q}` : ''}`).then((r) => r.assets || []);
  }

  /** Upload a PNG (bytes). The server keeps it under its sha256; answers { hash, url, ... }. */
  async uploadAsset(bytes, { name, tags = [] }) {
    const r = await this.request('POST', '/editor/assets', { name: String(name).slice(0, 200), tags: tags.slice(0, 20), data: bytesToBase64(bytes) });
    return r.asset;
  }

  assetUrl(hash, mime = 'image/png') {
    return `${this.assetsBase}/${hash}${mime === 'image/webp' ? '.webp' : mime === 'image/png' ? '.png' : ''}`;
  }

  async fetchAsset(hash, mime) {
    let res;
    try { res = await this.fetch(this.assetUrl(hash, mime), { credentials: 'include' }); } catch { throw new KichiError(why(0, {}, this.label), 0); }
    if (!res.ok) throw new KichiError(why(res.status, {}, this.label), res.status);
    return new Uint8Array(await res.arrayBuffer());
  }

  // Rows: [{ row, revision }] (drafts, which the editor shows).
  async rows(type) {
    const r = await this.request('GET', `/editor/content/${encodeURIComponent(type)}`);
    return (r.rows || []).map((x) => (x.row ? x : { row: x, revision: x.revision ?? 0 }));
  }

  /** One row: { row, revision }, or null when there is none (revision 0). */
  async row(type, key) {
    try {
      const r = await this.request('GET', `/editor/content/${encodeURIComponent(type)}/${encodeURIComponent(key)}`);
      return r.row ? { row: r.row, revision: r.revision } : null;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  /** Save a row: revision 0 for a new one, else the revision it was read at. */
  async save(type, key, row, revision) {
    const r = await this.request('PUT', `/editor/content/${encodeURIComponent(type)}/${encodeURIComponent(key)}`, { row, revision });
    return { row: r.row, revision: r.revision };
  }
}

// A row key the server accepts: lowercase letters, digits, _ and -.
export function toKey(text, fallback = 'art') {
  const k = String(text || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^[^a-z0-9]+|[-_]+$/g, '').slice(0, 60);
  return /^[a-z0-9]/.test(k) ? k : fallback;
}
