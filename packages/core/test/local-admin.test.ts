import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, z } from '@mmorpg/sdk';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/** The local admin door the server app uses (H1): closed unless ADMIN_TOKEN is set. */

const TOKEN = 'a-long-enough-secret-token-for-tests';
let current: TestServer | undefined;
let announced: string[] = [];

const chat = defineModule({
  manifest: { id: 'fake-chat', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.commands.register({
      name: 'chat.announce',
      description: 'announce',
      params: z.object({ text: z.string().min(1).max(500) }),
      run: ({ text }) => {
        announced.push(text);
        return 'announced';
      },
    });
  },
});

async function boot(adminToken?: string) {
  current = testServer([chat], { adminToken });
  await current.server.start();
  return current.server;
}

const post = (
  path: string,
  body: unknown,
  headers: Record<string, string>,
  remoteAddress = '127.0.0.1',
) =>
  current!.server.http.app.inject({
    method: 'POST',
    url: path,
    payload: body as object,
    headers,
    remoteAddress,
  });

beforeEach(async () => {
  announced = [];
  await resetDatabase();
});

afterEach(async () => {
  await current?.server.stop();
  current = undefined;
});

describe('the local admin door', () => {
  it('is not there without a token', async () => {
    await boot();
    const res = await post(
      '/local-admin/announce',
      { text: 'hi' },
      { authorization: `Bearer ${TOKEN}` },
    );
    expect(res.statusCode).toBe(404);
    expect(announced).toEqual([]);
  });

  it('announces a line for the right token from this machine', async () => {
    await boot(TOKEN);
    const res = await post(
      '/local-admin/announce',
      { text: '  Restart in 5 minutes  ' },
      { authorization: `Bearer ${TOKEN}` },
    );
    expect(res.statusCode).toBe(200);
    expect(announced).toEqual(['Restart in 5 minutes']);
  });

  it('answers 404 to a wrong or missing token, another address and any proxy header', async () => {
    await boot(TOKEN);
    const ok = { authorization: `Bearer ${TOKEN}` };
    const cases: [Record<string, string>, string][] = [
      [{ authorization: 'Bearer nope' }, '127.0.0.1'],
      [{ authorization: `Bearer ${TOKEN}x` }, '127.0.0.1'],
      [{}, '127.0.0.1'],
      [ok, '203.0.113.9'],
      [{ ...ok, 'x-forwarded-for': '203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1'],
    ];
    for (const [headers, from] of cases) {
      const res = await post('/local-admin/announce', { text: 'hi' }, headers, from);
      expect(res.statusCode, JSON.stringify([headers, from])).toBe(404);
    }
    expect(announced).toEqual([]);
  });

  it('refuses an empty or too long line', async () => {
    await boot(TOKEN);
    const ok = { authorization: `Bearer ${TOKEN}` };
    expect((await post('/local-admin/announce', { text: '  ' }, ok)).statusCode).toBe(400);
    expect((await post('/local-admin/announce', { text: 'x'.repeat(501) }, ok)).statusCode).toBe(
      400,
    );
  });

  it('refuses a token that is too short to start', async () => {
    current = testServer([chat], { adminToken: 'short' });
    await expect(current.server.start()).rejects.toThrow(/ADMIN_TOKEN/);
    await current.server.stop().catch(() => undefined);
    current = undefined;
  });
});
