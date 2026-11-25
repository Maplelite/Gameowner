import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerClient, ServerError, checkPath } from '../src/server/server.js';

// A fake game server holding files in memory, following docs/embedding.md.
function fakeServer({ signedIn = true } = {}) {
  const files = new Map();
  const calls = [];
  let n = 0;
  const fetch = async (url, init) => {
    calls.push({ url, ...init });
    const u = new URL(url, 'http://host');
    const path = u.searchParams.get('path');
    const reply = (status, body, headers = {}) => new Response(body, { status, headers });
    if (!signedIn) return reply(401, JSON.stringify({ message: 'not signed in' }));
    if (u.pathname.endsWith('/files')) {
      const prefix = path ? path + '/' : '';
      const seen = new Map();
      for (const k of files.keys()) if (k.startsWith(prefix)) { const r = k.slice(prefix.length).split('/'); seen.set(r[0], r.length > 1 ? 'dir' : 'file'); }
      return reply(200, JSON.stringify([...seen].map(([name, type]) => ({ name, type }))));
    }
    const f = files.get(path);
    if (init.method === 'GET') return f ? reply(200, f.bytes, { ETag: f.etag }) : reply(404, '');
    if (init.method === 'PUT') {
      const ifMatch = init.headers['If-Match'];
      if (ifMatch && f && ifMatch !== f.etag) return reply(412, JSON.stringify({ message: 'changed' }));
      const etag = `"v${++n}"`;
      files.set(path, { bytes: new Uint8Array(init.body), etag });
      return reply(200, JSON.stringify({ etag }));
    }
    return reply(405, '');
  };
  return { fetch, files, calls };
}

test('saves, re-saves with the etag, and refuses to overwrite a changed file', async () => {
  const s = fakeServer();
  const c = new ServerClient({ url: '/api/art/', label: 'Test server' }, { fetch: s.fetch });
  const first = await c.putFile('sprites/hero.aseprite', Uint8Array.from([1, 2]));
  assert.equal(first.etag, '"v1"');
  const put = s.calls[0];
  assert.equal(put.url, '/api/art/file?path=sprites%2Fhero.aseprite');
  assert.equal(put.credentials, 'include');
  assert.equal(put.headers['Content-Type'], 'application/octet-stream');
  const second = await c.putFile('sprites/hero.aseprite', Uint8Array.from([3]), { etag: first.etag });
  assert.equal(second.etag, '"v2"');
  await assert.rejects(c.putFile('sprites/hero.aseprite', Uint8Array.from([4]), { etag: first.etag }), (e) => e.status === 412 && /changed on Test server/.test(e.message));
  const got = await c.getFile('sprites/hero.aseprite');
  assert.deepEqual([...got.bytes], [3]);
  assert.equal(got.etag, '"v2"');
  assert.equal(await c.getFile('nope.png'), null);
});

test('lists folders, folders first', async () => {
  const s = fakeServer();
  const c = new ServerClient({ url: '/api/art' }, { fetch: s.fetch });
  await c.putFile('a.png', Uint8Array.from([1]));
  await c.putFile('sprites/b.aseprite', Uint8Array.from([1]));
  assert.deepEqual((await c.list('')).map((e) => [e.name, e.type, e.path]), [['sprites', 'dir', 'sprites'], ['a.png', 'file', 'a.png']]);
  assert.deepEqual((await c.list('sprites')).map((e) => e.path), ['sprites/b.aseprite']);
});

test('explains a refused sign-in and rejects bad paths without a request', async () => {
  const s = fakeServer({ signedIn: false });
  const c = new ServerClient({ url: '/api/art', label: 'My game' }, { fetch: s.fetch });
  await assert.rejects(c.list(''), (e) => e.status === 401 && /My game refused/.test(e.message));
  const n = s.calls.length;
  await assert.rejects(c.putFile('../secret', new Uint8Array(1)), ServerError);
  await assert.rejects(c.putFile('', new Uint8Array(1)), ServerError);
  assert.equal(s.calls.length, n);
  assert.equal(checkPath('/sprites//x.png'.replace('//', '/')), 'sprites/x.png');
  assert.throws(() => new ServerClient({}), ServerError);
});

test('an unreachable server gives a clear error', async () => {
  const c = new ServerClient({ url: 'http://x', label: 'Far server' }, { fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(c.list(''), (e) => e.status === 0 && /Could not reach Far server/.test(e.message));
});
