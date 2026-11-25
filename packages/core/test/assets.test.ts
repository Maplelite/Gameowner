import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;

/** Two upload routes: one with the default 1 MB limit, one that takes 3 MB. */
const uploads = defineModule({
  manifest: { id: 'uploads', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    const echo = async (req: { body: unknown }) => ({
      status: 200,
      body: { size: String((req.body as { data: string }).data).length },
    });
    ctx.http.route({ method: 'POST', path: '/small', handler: echo });
    ctx.http.route({ method: 'POST', path: '/big', bodyLimit: 3 * 1_048_576, handler: echo });
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([uploads]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

describe('asset store (B4.5)', () => {
  it('stores bytes once by hash and serves them with a cache that never expires', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const a = await ts.server.assets.put(png, 'image/png');
    const b = await ts.server.assets.put(png, 'image/png');
    expect(a).toEqual(b);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.url).toBe(`/assets/${a.hash}.png`);
    expect(await ts.server.assets.has(a.hash)).toBe(true);
    expect(await ts.server.assets.has('nope')).toBe(false);

    const res = await fetch(ts.server.url(a.url));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
    expect((await fetch(ts.server.url(`/assets/${'0'.repeat(64)}.png`))).status).toBe(404);
    expect((await fetch(ts.server.url('/assets/../etc/passwd'))).status).toBe(404);
  });

  it('limits request bodies per route', async () => {
    const post = (path: string, bytes: number) =>
      fetch(ts.server.url(`/api/uploads${path}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: 'x'.repeat(bytes) }),
      });
    expect((await post('/small', 500_000)).status).toBe(200);
    expect((await post('/small', 1_500_000)).status).toBe(413);
    expect((await post('/big', 1_500_000)).status).toBe(200);
    expect((await post('/big', 3_500_000)).status).toBe(413);
  });
});
