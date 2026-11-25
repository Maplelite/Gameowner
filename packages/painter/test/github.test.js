import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubClient, GitHubError, parseRepo } from '../src/github/github.js';
import { bytesToBase64 } from '../src/io/bytes.js';

// A fake GitHub contents API holding files in memory.
function fakeGitHub({ token = 'good' } = {}) {
  const files = new Map(); // `${branch}:${path}` -> { bytes(base64), sha }
  const calls = [];
  let n = 0;
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetch = async (url, init) => {
    calls.push({ url, ...init, body: init.body ? JSON.parse(init.body) : undefined });
    if (init.headers.Authorization !== `Bearer ${token}`) return json(401, { message: 'Bad credentials' });
    const u = new URL(url);
    if (u.pathname === '/user') return json(200, { login: 'artist' });
    if (u.pathname === '/user/repos') return json(200, [{ full_name: 'artist/sprites', default_branch: 'main' }]);
    let m = /^\/repos\/([^/]+)\/([^/]+)\/branches$/.exec(u.pathname);
    if (m) return json(200, [{ name: 'main' }, { name: 'art' }]);
    m = /^\/repos\/([^/]+)\/([^/]+)\/git\/blobs\/(\w+)$/.exec(u.pathname);
    if (m) {
      const f = [...files.values()].find((x) => x.sha === m[3]);
      return json(200, { content: f.content, encoding: 'base64' });
    }
    m = /^\/repos\/([^/]+)\/([^/]+)\/contents\/?(.*)$/.exec(u.pathname);
    if (!m) return json(404, { message: 'Not Found' });
    const path = decodeURIComponent(m[3]);
    const branch = u.searchParams.get('ref') || init.body?.branch || (init.body ? JSON.parse(init.body).branch : null) || 'main';
    const k = `${branch}:${path}`;
    if (init.method === 'GET') {
      const prefix = path ? path + '/' : '';
      const children = [...files.keys()].filter((key) => key.startsWith(`${branch}:${prefix}`));
      if (files.has(k)) {
        const f = files.get(k);
        if (f.big) return json(200, { type: 'file', sha: f.sha, content: '', encoding: 'none' });
        return json(200, { type: 'file', sha: f.sha, content: f.content.replace(/(.{60})/g, '$1\n'), encoding: 'base64' });
      }
      if (children.length) {
        const names = new Map();
        for (const key of children) {
          const rest = key.slice(branch.length + 1 + prefix.length);
          const [first, ...more] = rest.split('/');
          names.set(first, more.length ? 'dir' : 'file');
        }
        return json(200, [...names].map(([name, type]) => ({ name, type, path: prefix + name, sha: 'x', size: 1 })));
      }
      return json(404, { message: 'Not Found' });
    }
    if (init.method === 'PUT') {
      const body = JSON.parse(init.body);
      const b = body.branch || 'main';
      const key = `${b}:${path}`;
      const existing = files.get(key);
      if (existing && body.sha !== existing.sha) return json(409, { message: 'sha does not match' });
      if (!existing && body.sha) return json(422, { message: 'sha given for new file' });
      const sha = `sha${++n}`;
      files.set(key, { content: body.content, sha });
      return json(existing ? 200 : 201, { content: { sha, html_url: `https://github.com/x/${path}` }, commit: { sha: `c${n}` } });
    }
    return json(405, { message: 'Method not allowed' });
  };
  return { fetch, files, calls };
}

test('parseRepo', () => {
  assert.deepEqual(parseRepo('Maplelite/pixeleditor'), { owner: 'Maplelite', repo: 'pixeleditor' });
  assert.deepEqual(parseRepo(' a/b.git '), { owner: 'a', repo: 'b' });
  assert.throws(() => parseRepo('nope'), GitHubError);
});

test('sends the token and API headers; bad token gives a clear error', async () => {
  const gh = fakeGitHub();
  const client = new GitHubClient('good', { fetch: gh.fetch });
  assert.equal((await client.user()).login, 'artist');
  const h = gh.calls[0].headers;
  assert.equal(h.Accept, 'application/vnd.github+json');
  assert.equal(h['X-GitHub-Api-Version'], '2022-11-28');
  await assert.rejects(new GitHubClient('bad', { fetch: gh.fetch }).user(), (e) => e.status === 401 && /check the token/.test(e.message));
});

test('creates a file, then re-saving updates it with the sha', async () => {
  const gh = fakeGitHub();
  const client = new GitHubClient('good', { fetch: gh.fetch });
  const bytes = Uint8Array.from([1, 2, 3, 250]);
  const first = await client.putFile('artist/sprites', 'art/hero walk.aseprite', bytes, { branch: 'art' });
  const put1 = gh.calls.find((c) => c.method === 'PUT');
  assert.equal(put1.url, 'https://api.github.com/repos/artist/sprites/contents/art/hero%20walk.aseprite');
  assert.equal(put1.body.content, bytesToBase64(bytes));
  assert.equal(put1.body.branch, 'art');
  assert.equal(put1.body.sha, undefined);
  assert.equal(put1.body.message, 'Save hero walk.aseprite');
  // Re-save with the known sha.
  const second = await client.putFile('artist/sprites', 'art/hero walk.aseprite', Uint8Array.from([9]), { branch: 'art', sha: first.sha, message: 'Update hero' });
  assert.notEqual(second.sha, first.sha);
  // Saving with a stale sha reports a conflict.
  await assert.rejects(
    client.putFile('artist/sprites', 'art/hero walk.aseprite', Uint8Array.from([7]), { branch: 'art', sha: first.sha }),
    (e) => e.status === 409 && /changed on GitHub/.test(e.message),
  );
  // Without a sha it looks the current one up and overwrites.
  await client.putFile('artist/sprites', 'art/hero walk.aseprite', Uint8Array.from([7]), { branch: 'art' });
  const got = await client.getFile('artist/sprites', 'art/hero walk.aseprite', 'art');
  assert.deepEqual([...got.bytes], [7]);
  assert.equal(await client.getFile('artist/sprites', 'art/hero walk.aseprite', 'main'), null);
});

test('browses folders and reads large files through the blob API', async () => {
  const gh = fakeGitHub();
  const client = new GitHubClient('good', { fetch: gh.fetch });
  await client.putFile('artist/sprites', 'a.png', Uint8Array.from([1]));
  await client.putFile('artist/sprites', 'sprites/b.aseprite', Uint8Array.from([2]));
  const root = await client.list('artist/sprites', '');
  assert.deepEqual(root.map((e) => [e.name, e.type]), [['sprites', 'dir'], ['a.png', 'file']]);
  const f = gh.files.get('main:sprites/b.aseprite');
  f.big = true;
  const got = await client.getFile('artist/sprites', 'sprites/b.aseprite');
  assert.deepEqual([...got.bytes], [2]);
  assert.ok(gh.calls.some((c) => c.url.includes('/git/blobs/')));
  assert.deepEqual((await client.branches('artist/sprites')).map((b) => b.name), ['main', 'art']);
  await assert.rejects(client.list('artist/sprites', 'a.png'), /is a file/);
});

test('rejects bad paths before calling GitHub', async () => {
  const gh = fakeGitHub();
  const client = new GitHubClient('good', { fetch: gh.fetch });
  await assert.rejects(client.putFile('artist/sprites', '', new Uint8Array(1)), /file path/);
  await assert.rejects(client.putFile('artist/sprites', '../x.png', new Uint8Array(1)), /file path/);
  assert.equal(gh.calls.length, 0);
});
