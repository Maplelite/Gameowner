// A client for a game server's art folder, through the small HTTP interface
// described in docs/embedding.md. `fetch` can be injected for tests.
//
//   GET  {url}/files?path=<folder>  -> [{ name, path, type: 'file'|'dir', size? }]
//   GET  {url}/file?path=<file>     -> the file's bytes (ETag header), 404 if missing
//   PUT  {url}/file?path=<file>     -> body: the bytes; If-Match: <etag> to refuse
//                                      overwriting a changed file (412); answers { etag }

export class ServerError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const cleanPath = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');

export function checkPath(path) {
  const p = cleanPath(path);
  if (!p || p.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new ServerError('Enter a file path such as sprites/hero.aseprite', 400);
  }
  return p;
}

export class ServerClient {
  /** @param {{ url: string, label?: string, headers?: object }} config */
  constructor(config, { fetch: f = globalThis.fetch.bind(globalThis) } = {}) {
    if (!config?.url) throw new ServerError('No server is set up', 400);
    this.url = String(config.url).replace(/\/+$/, '');
    this.label = config.label || 'Game server';
    this.headers = config.headers || {};
    this.fetch = f;
  }

  async request(method, endpoint, path, { body, etag } = {}) {
    const url = `${this.url}/${endpoint}?path=${encodeURIComponent(path)}`;
    let res;
    try {
      res = await this.fetch(url, {
        method,
        credentials: 'include', // the host's own sign-in cookie
        headers: {
          ...this.headers,
          ...(body ? { 'Content-Type': 'application/octet-stream' } : {}),
          ...(etag ? { 'If-Match': etag } : {}),
        },
        body,
      });
    } catch (e) {
      throw new ServerError(`Could not reach ${this.label}: ${e.message}`, 0);
    }
    if (!res.ok) {
      let msg = '';
      try { msg = (await res.json()).message || ''; } catch { /* not JSON */ }
      const why = res.status === 401 || res.status === 403 ? `${this.label} refused: sign in there, or your account cannot change its art`
        : res.status === 404 ? `${path} was not found on ${this.label}`
        : res.status === 412 || res.status === 409 ? `${path} changed on ${this.label} since you opened it`
        : `${this.label} answered ${res.status}`;
      throw new ServerError(msg ? `${why} (${msg})` : why, res.status);
    }
    return res;
  }

  async list(path = '') {
    const res = await this.request('GET', 'files', cleanPath(path));
    const data = await res.json();
    if (!Array.isArray(data)) throw new ServerError(`${this.label} did not answer with a file list`, 500);
    return data
      .filter((e) => e && typeof e.name === 'string' && (e.type === 'file' || e.type === 'dir'))
      .map((e) => ({ name: e.name, path: cleanPath(e.path || (path ? `${cleanPath(path)}/${e.name}` : e.name)), type: e.type, size: e.size }))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  }

  // Returns { bytes, etag } or null when the file does not exist.
  async getFile(path) {
    const p = checkPath(path);
    try {
      const res = await this.request('GET', 'file', p);
      return { bytes: new Uint8Array(await res.arrayBuffer()), etag: res.headers.get('ETag') || null };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  // Saves the bytes. With `etag`, the server refuses (412) if the file changed since.
  async putFile(path, bytes, { etag } = {}) {
    const p = checkPath(path);
    const res = await this.request('PUT', 'file', p, { body: bytes, etag });
    let data = {};
    try { data = await res.json(); } catch { /* empty answer is fine */ }
    return { etag: data.etag || res.headers.get('ETag') || null };
  }
}
