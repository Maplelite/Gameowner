import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, secret, z, type ConfigAdmin } from '@mmorpg/sdk';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/** The local admin door's secret routes (H2c): list, set, clear and test the game's secrets. */

const TOKEN = 'a-long-enough-secret-token-for-tests';
const KEY = Buffer.alloc(32, 7).toString('base64');
const SECRET = 'planted-secret-value-4f9c1e';
const AUTH = { authorization: `Bearer ${TOKEN}` };

const schema = z.object({
  provider: z
    .object({
      clientId: z.string().default(''),
      clientSecret: secret('From the provider console').optional(),
      endpoints: z
        .object({ kind: z.string().default('oauth2'), tokenUrl: z.string().default('') })
        .prefault({}),
    })
    .prefault({}),
});

const thing = defineModule({
  manifest: { id: 'thing', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.settings.register(schema);
  },
});

let current: TestServer | undefined;
let fake: HttpServer | undefined;
const config: { admin?: ConfigAdmin } = {};
const screen = defineModule({
  manifest: { id: 'screen', version: '1.0.0', layer: 'meta', configAdmin: true },
  register(ctx) {
    config.admin = ctx.config;
  },
});

/** A fake provider: a token request with the right client answers invalid_grant. */
async function fakeProvider(goodSecret: string) {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const ok = new URLSearchParams(body).get('client_secret') === goodSecret;
      res.writeHead(ok ? 400 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: ok ? 'invalid_grant' : 'invalid_client' }));
    });
  });
  await new Promise<void>((r) => fake!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(fake.address() as AddressInfo).port}/token`;
}

async function boot(withKey = true) {
  current = testServer([thing, screen], {
    adminToken: TOKEN,
    secretsKey: withKey ? KEY : undefined,
  });
  await current.server.start();
  return current.server;
}

const call = (
  method: 'GET' | 'POST',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = AUTH,
  remoteAddress = '127.0.0.1',
) =>
  current!.server.http.app.inject({
    method,
    url,
    payload: payload as object,
    headers,
    remoteAddress,
  });
const set = (value: string | null, path = 'provider.clientSecret') =>
  call('POST', '/local-admin/secrets/set', { group: 'thing', path, value });

beforeEach(async () => {
  await resetDatabase();
});
afterEach(async () => {
  await current?.server.stop();
  current = undefined;
  fake?.close();
  fake = undefined;
});

describe('the local admin door: secrets', () => {
  it('lists every secret field of every group, with state only', async () => {
    await boot();
    const res = await call('GET', '/local-admin/secrets');
    expect(res.statusCode).toBe(200);
    const body = res.json() as { available: boolean; fields: { group: string; path: string }[] };
    expect(body.available).toBe(true);
    expect(body.fields.map((f) => `${f.group}:${f.path}`)).toEqual([
      'server:mail.password',
      'thing:provider.clientSecret',
    ]);
    expect(body.fields[1]).toMatchObject({
      description: 'From the provider console',
      set: false,
      updatedAt: null,
      readable: true,
    });
  });

  it('sets, replaces and clears one, shows the same state as the settings screen, and audits the author', async () => {
    const server = await boot();
    expect((await set(SECRET)).json()).toMatchObject({ ok: true, action: 'set' });
    expect((await set(`${SECRET}-2`)).json()).toMatchObject({ action: 'replaced' });
    const fromScreen = (await config.admin!.group('thing'))!.secrets[0]!;
    expect(fromScreen).toMatchObject({ path: 'provider.clientSecret', set: true });
    const listed = (await call('GET', '/local-admin/secrets')).json() as {
      fields: { path: string; set: boolean; updatedAt: string }[];
    };
    expect(listed.fields.find((f) => f.path === 'provider.clientSecret')).toMatchObject({
      set: true,
      updatedAt: fromScreen.updatedAt!.toISOString(),
    });
    // The game reads what the door wrote.
    expect(await server.secrets.get('thing', 'provider.clientSecret')).toBe(`${SECRET}-2`);
    expect((await set(null)).json()).toMatchObject({ ok: true, action: 'cleared' });
    expect((await set(null)).json()).toMatchObject({ action: 'unchanged' });
    expect((await config.admin!.group('thing'))!.secrets[0]!.set).toBe(false);
    const audit = await server.db.query<{ actor: string; action: string; data: unknown }>(
      "SELECT actor, action, data FROM core_audit_log WHERE action LIKE 'settings.secret.%' ORDER BY id",
    );
    expect(audit.map((a) => [a.actor, a.action])).toEqual([
      ['server app', 'settings.secret.set'],
      ['server app', 'settings.secret.replaced'],
      ['server app', 'settings.secret.cleared'],
    ]);
  });

  it('never has a value in a response, the audit log, the database in clear or a log line', async () => {
    const server = await boot();
    const seen = [
      (await set(SECRET)).body,
      (await call('GET', '/local-admin/secrets')).body,
      (
        await call('POST', '/local-admin/secrets/test', {
          group: 'thing',
          path: 'provider.clientSecret',
        })
      ).body,
      (await set(SECRET, 'provider.clientId')).body,
      (await call('POST', '/local-admin/secrets/set', { group: 'thing', path: 'x', value: 5 }))
        .body,
    ];
    const stored = await server.db.query<{ t: string }>(
      "SELECT coalesce(string_agg(data::text, ' '), '') AS t FROM core_audit_log UNION ALL SELECT coalesce(string_agg(settings::text, ' '), '') FROM core_module_settings UNION ALL SELECT coalesce(string_agg(encode(ciphertext, 'escape'), ' '), '') FROM core_secrets",
    );
    for (const text of [...seen, ...stored.map((r) => r.t), JSON.stringify(current!.logs)]) {
      expect(text).not.toContain(SECRET);
    }
  });

  it('refuses an unknown field, a non-secret field, an empty or non-text value, and a game without its key', async () => {
    await boot();
    expect((await set(SECRET, 'provider.clientId')).statusCode).toBe(404);
    expect(
      (await call('POST', '/local-admin/secrets/set', { group: 'nope', path: 'a', value: 'x' }))
        .statusCode,
    ).toBe(404);
    expect((await set('')).statusCode).toBe(400);
    expect(
      (
        await call('POST', '/local-admin/secrets/set', {
          group: 'thing',
          path: 'provider.clientSecret',
          value: 5,
        })
      ).statusCode,
    ).toBe(400);
    await current!.server.stop();
    await resetDatabase();
    await boot(false);
    expect((await call('GET', '/local-admin/secrets')).json()).toMatchObject({ available: false });
    expect((await set(SECRET)).statusCode).toBe(409);
  });

  it('answers 404 to another address, a proxy header, no token and a wrong token, on every route', async () => {
    await boot();
    const ok = AUTH;
    const cases: [Record<string, string>, string][] = [
      [{ authorization: 'Bearer nope' }, '127.0.0.1'],
      [{}, '127.0.0.1'],
      [ok, '203.0.113.9'],
      [{ ...ok, 'x-forwarded-for': '203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, via: '1.1 proxy' }, '127.0.0.1'],
      [{ ...ok, forwarded: 'for=203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, 'x-real-ip': '203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, 'true-client-ip': '203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, 'x-client-ip': '203.0.113.9' }, '127.0.0.1'],
      [{ ...ok, 'cdn-loop': 'cloudflare' }, '127.0.0.1'],
      // A tunnel or a rebinding page names its own host.
      [{ ...ok, host: 'play.example.com' }, '127.0.0.1'],
      [{ ...ok, host: 'localhost.evil.example:3000' }, '127.0.0.1'],
      [ok, '::ffff:10.0.0.1'],
      [ok, '10.0.0.1'],
    ];
    const body = { group: 'thing', path: 'provider.clientSecret', value: SECRET };
    for (const [headers, from] of cases) {
      for (const [method, url] of [
        ['GET', '/local-admin/secrets'],
        ['POST', '/local-admin/secrets/set'],
        ['POST', '/local-admin/secrets/test'],
        ['GET', '/local-admin/sign-in'],
        ['POST', '/local-admin/sign-in/settings'],
      ] as const) {
        const res = await call(method, url, method === 'GET' ? undefined : body, headers, from);
        expect(res.statusCode, JSON.stringify([url, headers, from])).toBe(404);
      }
      // A body far too big gets the same 404, so a stranger learns nothing from the size limit.
      const big = await call(
        'POST',
        '/local-admin/secrets/set',
        { ...body, value: 'x'.repeat(50_000) },
        headers,
        from,
      );
      expect(big.statusCode).toBe(404);
    }
    expect((await config.admin!.group('thing'))!.secrets[0]!.set).toBe(false);
  });

  it('answers a request from this machine over IPv4, IPv6 and a mapped address, with the Host the manager sends', async () => {
    await boot();
    for (const from of ['127.0.0.1', '127.0.0.5', '::1', '::ffff:127.0.0.1']) {
      for (const host of ['127.0.0.1:3000', 'localhost:3000', '[::1]:3000', 'localhost']) {
        const res = await call('GET', '/local-admin/secrets', undefined, { ...AUTH, host }, from);
        expect(res.statusCode, `${from} ${host}`).toBe(200);
      }
    }
  });

  it('refuses a body that is too big, and a flood', async () => {
    await boot();
    const big = await set('x'.repeat(30_000));
    expect(big.statusCode).toBe(413);
    // A value just over the longest secret is refused by the check, not stored.
    expect((await set('x'.repeat(16_385))).statusCode).toBe(400);
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) codes.push((await set(`v${i}`)).statusCode);
    expect(codes).toContain(429);
    expect(codes[0]).toBe(200);
    const tests: number[] = [];
    for (let i = 0; i < 15; i++) {
      tests.push(
        (
          await call('POST', '/local-admin/secrets/test', {
            group: 'thing',
            path: 'provider.clientSecret',
          })
        ).statusCode,
      );
    }
    expect(tests).toContain(429);
  });

  it('tests a sign-in client against a fake provider: a wrong secret fails clearly, a right one passes', async () => {
    const server = await boot();
    const tokenUrl = await fakeProvider('right-secret');
    await server.settings.set('thing', {
      provider: { clientId: 'app-1', endpoints: { tokenUrl } },
    });
    const test = async () =>
      (
        await call('POST', '/local-admin/secrets/test', {
          group: 'thing',
          path: 'provider.clientSecret',
        })
      ).json() as {
        ok: boolean;
        message: string;
      };
    expect(await test()).toMatchObject({
      ok: false,
      message: expect.stringContaining('no key saved'),
    });
    await set('wrong-secret');
    const wrong = await test();
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toContain('does not accept this client id and secret');
    expect(JSON.stringify(wrong)).not.toContain('wrong-secret');
    await set('right-secret');
    const right = await test();
    expect(right).toMatchObject({ ok: true });
    expect(JSON.stringify(right)).not.toContain('right-secret');
    // The other secret (the mail password) has no test.
    const mail = await call('POST', '/local-admin/secrets/test', {
      group: 'server',
      path: 'mail.password',
    });
    expect(mail.json()).toMatchObject({ ok: false });
  });

  it('stops reading a provider that streams a body without end, and calls its answer untellable', async () => {
    const server = await boot();
    let sent = 0;
    fake = createServer((_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      const timer = setInterval(() => {
        if (res.destroyed) return clearInterval(timer);
        sent += 16_384;
        res.write(' '.repeat(16_384));
      }, 1);
      res.on('close', () => clearInterval(timer));
    });
    await new Promise<void>((r) => fake!.listen(0, '127.0.0.1', r));
    const tokenUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/token`;
    await server.settings.set('thing', {
      provider: { clientId: 'app-1', endpoints: { tokenUrl } },
    });
    await set(SECRET);
    const started = Date.now();
    const res = (
      await call('POST', '/local-admin/secrets/test', {
        group: 'thing',
        path: 'provider.clientSecret',
      })
    ).json() as { ok: boolean; message: string };
    expect(res.message).toContain('cannot be told apart');
    expect(Date.now() - started).toBeLessThan(6000);
    expect(sent).toBeLessThan(4 * 1024 * 1024);
  });

  it('says plainly when the provider cannot be reached', async () => {
    const server = await boot();
    await server.settings.set('thing', {
      provider: { clientId: 'app-1', endpoints: { tokenUrl: 'http://127.0.0.1:9/token' } },
    });
    await set(SECRET);
    const res = (
      await call('POST', '/local-admin/secrets/test', {
        group: 'thing',
        path: 'provider.clientSecret',
      })
    ).json() as { ok: boolean; message: string };
    expect(res.ok).toBe(false);
    expect(res.message).toContain('could not be reached');
    expect(res.message).not.toContain(SECRET);
  });

  it('says there are no sign-in providers when the accounts module is not loaded', async () => {
    await boot();
    const res = await call('GET', '/local-admin/sign-in');
    expect(res.json()).toEqual({ available: false, publicUrl: '', providers: [] });
    const save = await call('POST', '/local-admin/sign-in/settings', {
      provider: 'google',
      enabled: true,
    });
    expect(save.statusCode).toBe(404);
  });
});
