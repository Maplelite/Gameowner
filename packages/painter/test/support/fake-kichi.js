// A fake KichiCreator editor server (the parts Painter uses), for unit and browser tests.
// It checks what the real one checks for these rows: key format, asset hashes, revisions.
import { createHash } from 'node:crypto';

export function fakeKichi({ signedIn = true, canEdit = true, types = ['core-world.tileset', 'core-world.object-set', 'items.item'] } = {}) {
  const assets = new Map(); // hash -> { bytes, name, tags }
  const rows = new Map(); // `${type}/${key}` -> { row, revision }
  const calls = [];
  const KEY = /^[a-z0-9][a-z0-9_-]*$/, HASH = /^[0-9a-f]{64}$/;
  const json = (status, body) => ({ status, body: JSON.stringify(body), type: 'application/json' });
  function handle(method, url, bodyText) {
    const u = new URL(url, 'http://kc.local');
    calls.push({ method, path: u.pathname });
    const p = u.pathname;
    if (p.startsWith('/assets/')) {
      const a = assets.get(p.slice(8).replace(/\.png$/, ''));
      return a ? { status: 200, body: a.bytes, type: 'image/png' } : { status: 404, body: '' };
    }
    if (!signedIn) return json(401, { error: 'unauthorized' });
    const body = bodyText ? JSON.parse(bodyText) : null;
    if (p === '/api/editor/access') return json(200, { view: true, edit: canEdit, publish: false });
    if (p === '/api/editor/types') return json(200, { types: types.map((id) => ({ id })) });
    if (p === '/api/editor/assets' && method === 'GET') {
      const tag = u.searchParams.get('tag');
      return json(200, { assets: [...assets].filter(([, a]) => !tag || a.tags.includes(tag)).map(([hash, a]) => ({ hash, name: a.name, tags: a.tags, mime: 'image/png', url: `/assets/${hash}.png` })) });
    }
    if (p === '/api/editor/assets' && method === 'POST') {
      if (!canEdit) return json(403, { error: 'forbidden' });
      const bytes = Buffer.from(body.data, 'base64');
      if (bytes[0] !== 0x89 || bytes[1] !== 0x50) return json(415, { error: 'unsupported_file' });
      const hash = createHash('sha256').update(bytes).digest('hex');
      assets.set(hash, { bytes, name: body.name, tags: body.tags || [] });
      return json(200, { asset: { hash, name: body.name, tags: body.tags, mime: 'image/png', url: `/assets/${hash}.png` } });
    }
    const m = /^\/api\/editor\/content\/([^/]+)(?:\/([^/]+))?$/.exec(p);
    if (m) {
      const type = decodeURIComponent(m[1]), key = m[2] && decodeURIComponent(m[2]);
      if (!types.includes(type)) return json(404, { error: 'unknown_type' });
      if (!key) return json(200, { rows: [...rows].filter(([k]) => k.startsWith(`${type}/`)).map(([, v]) => ({ key: v.row.key, row: v.row, revision: v.revision, status: 'added' })), removed: [] });
      const cur = rows.get(`${type}/${key}`);
      if (method === 'GET') return json(200, { row: cur?.row ?? null, revision: cur?.revision ?? 0, live: null, lease: null });
      if (method === 'PUT') {
        if (!canEdit) return json(403, { error: 'forbidden' });
        const row = body.row;
        const issues = [];
        if (!KEY.test(row?.key || '')) issues.push({ path: 'key', message: 'lowercase letters, digits, _ and -' });
        if (row.key !== key) return json(400, { error: 'key_mismatch' });
        if ('image' in row && !HASH.test(row.image)) issues.push({ path: 'image', message: 'an asset hash' });
        if ('image' in row && !assets.has(row.image)) issues.push({ path: 'image', message: 'no such asset' });
        for (const o of row.objects || []) if (!KEY.test(o.id)) issues.push({ path: 'objects', message: `bad id ${o.id}` });
        if (type === 'core-world.tileset') {
          const count = row.columns * row.rows;
          for (const t of row.terrains || []) for (const id of [...t.fill, ...t.tiles.map((x) => x.id)]) if (id < 1 || id > count) issues.push({ path: 'terrains', message: `tile ${id} outside` });
          for (const t of row.terrains || []) for (const x of t.tiles) if (x.corners < 1 || x.corners > 14) issues.push({ path: 'terrains', message: 'corners 1–14' });
        }
        if (issues.length) return json(400, { error: 'invalid', issues });
        if ((cur?.revision ?? 0) !== body.revision) return json(409, { error: 'conflict' });
        const next = { row, revision: (cur?.revision ?? 0) + 1 };
        rows.set(`${type}/${key}`, next);
        return json(200, next);
      }
    }
    return json(404, { error: 'not_found' });
  }
  const fetch = async (url, init = {}) => {
    const r = handle(init.method || 'GET', url, init.body);
    return new Response(r.body, { status: r.status, headers: { 'content-type': r.type || 'application/json' } });
  };
  return { fetch, handle, assets, rows, calls };
}
