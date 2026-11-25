// Saving to and opening from GitHub through the REST API's repository contents
// endpoints, with a personal access token. `fetch` can be injected for tests.
import { bytesToBase64, base64ToBytes } from '../io/bytes.js';

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const encodePath = (path) => String(path).split('/').filter(Boolean).map(encodeURIComponent).join('/');

export function parseRepo(full) {
  const m = /^\s*([\w.-]+)\/([\w.-]+?)(?:\.git)?\s*$/.exec(full || '');
  if (!m) throw new GitHubError('Repository must look like owner/name', 400);
  return { owner: m[1], repo: m[2] };
}

export class GitHubClient {
  constructor(token, { fetch: f = globalThis.fetch.bind(globalThis), api = API } = {}) {
    this.token = token;
    this.fetch = f;
    this.api = api;
  }

  async request(method, url, body) {
    const res = await this.fetch(this.api + url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) {
      const msg = data?.message || `GitHub request failed (${res.status})`;
      const hint = res.status === 401 ? ' — check the token'
        : res.status === 403 || res.status === 404 ? ' — check the repository name and that the token can write its contents'
        : res.status === 409 ? ' — the file changed on GitHub; reopen it or save again to overwrite'
        : '';
      throw new GitHubError(msg + hint, res.status);
    }
    return data;
  }

  user() { return this.request('GET', '/user'); }

  // Repositories the token can see (first 100, most recently pushed).
  repos() { return this.request('GET', '/user/repos?per_page=100&sort=pushed'); }

  branches(repoFull) {
    const { owner, repo } = parseRepo(repoFull);
    return this.request('GET', `/repos/${owner}/${repo}/branches?per_page=100`);
  }

  repoInfo(repoFull) {
    const { owner, repo } = parseRepo(repoFull);
    return this.request('GET', `/repos/${owner}/${repo}`);
  }

  // List a directory: [{ name, path, type: 'file'|'dir', sha, size }]
  async list(repoFull, path = '', ref) {
    const { owner, repo } = parseRepo(repoFull);
    const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    const data = await this.request('GET', `/repos/${owner}/${repo}/contents/${encodePath(path)}${q}`);
    if (!Array.isArray(data)) throw new GitHubError(`${path} is a file, not a folder`, 400);
    return data.map(({ name, path: p, type, sha, size }) => ({ name, path: p, type, sha, size }))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  }

  // Returns { bytes, sha } or null if the file does not exist.
  async getFile(repoFull, path, ref) {
    const { owner, repo } = parseRepo(repoFull);
    const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    let data;
    try {
      data = await this.request('GET', `/repos/${owner}/${repo}/contents/${encodePath(path)}${q}`);
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
    if (Array.isArray(data) || data.type !== 'file') throw new GitHubError(`${path} is not a file`, 400);
    let bytes;
    if (data.content && data.encoding === 'base64') bytes = base64ToBytes(data.content);
    else {
      // Files over 1 MB come without content; fetch the blob.
      const blob = await this.request('GET', `/repos/${owner}/${repo}/git/blobs/${data.sha}`);
      bytes = base64ToBytes(blob.content);
    }
    return { bytes, sha: data.sha };
  }

  /**
   * Create or update a file. If `sha` is not given, the current sha is looked up so
   * an existing file is overwritten. Returns { sha, commit, htmlUrl }.
   */
  async putFile(repoFull, path, bytes, { branch, message, sha } = {}) {
    const { owner, repo } = parseRepo(repoFull);
    if (!path || /(^|\/)\.\.?(\/|$)/.test(path)) throw new GitHubError('Enter a file path such as sprites/hero.aseprite', 400);
    if (sha === undefined) {
      const existing = await this.getFileSha(repoFull, path, branch);
      sha = existing || undefined;
    }
    const body = {
      message: message || `Save ${path.split('/').pop()}`,
      content: bytesToBase64(bytes),
      ...(branch ? { branch } : {}),
      ...(sha ? { sha } : {}),
    };
    const data = await this.request('PUT', `/repos/${owner}/${repo}/contents/${encodePath(path)}`, body);
    return { sha: data.content.sha, commit: data.commit.sha, htmlUrl: data.content.html_url };
  }

  async getFileSha(repoFull, path, ref) {
    const { owner, repo } = parseRepo(repoFull);
    const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    try {
      const data = await this.request('GET', `/repos/${owner}/${repo}/contents/${encodePath(path)}${q}`);
      return Array.isArray(data) ? null : data.sha;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }
}
