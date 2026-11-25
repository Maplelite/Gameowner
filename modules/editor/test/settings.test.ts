import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, secret, z, type HttpRoute, type ModuleContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import world from '@mmorpg/module-core-world';
import editor from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp, signUpWithTwoStep } from '../../../tests/support/accounts.js';

let ts: TestServer;
const SECRET = 'whsec_4c1e9a77d0b25f3e';
/** The server's encryption key, which must never reach the browser. */
const KEY = randomBytes(32).toString('base64');
/** The server app's door (H2c) is open in these tests. */
const DOOR_TOKEN = 'a-long-enough-door-token-for-tests';

/** A gameplay module that keeps its settings in memory, with a secret among them. */
const tuningSchema = z.object({
  speed: z.number().positive().default(3).describe('How fast.'),
  cap: z.number().optional().describe('A limit, or none.'),
  service: z
    .object({
      account: z.string().default(''),
      apiKey: secret('The key from the service').optional(),
    })
    .prefault({}),
});
const probe: { settings?: z.output<typeof tuningSchema>; ctx?: ModuleContext } = {};
const tuning = defineModule({
  manifest: { id: 'tuning', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    probe.ctx = ctx;
    ctx.settings.register(tuningSchema);
  },
  async start(ctx) {
    const load = async () => {
      probe.settings = await ctx.settings.get(tuningSchema);
    };
    await load();
    ctx.settings.watch(load);
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, world, characters, tuning, editor], {
    secretsKey: KEY,
    adminToken: DOOR_TOKEN,
  });
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

/** A JSON answer; the assertions check its shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
type Reply = { status: number; headers: Headers; body: Json };

async function request(
  cookie: string | null,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Reply> {
  const res = await fetch(ts.server.url(path), {
    method,
    // A redirect is an answer of its own (the Play route sends the browser to the game's address,
    // which is not listening here): its body is what the walk of every route reads.
    redirect: 'manual',
    headers: {
      ...(cookie && { cookie }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { text };
  }
  return { status: res.status, headers: res.headers, body: parsed };
}

/** A person with roles, signed in with or without two-step sign-in. */
async function person(email: string, roles: string[] = [], twoStep = false) {
  const cookie = twoStep ? (await signUpWithTwoStep(ts, email)).cookie : await signUp(ts, email);
  for (const role of roles) {
    const r = await ts.server.executeCommand('accounts.role', { email, role });
    expect(r.ok).toBe(true);
  }
  const call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    request(cookie, method, path, body, headers);
  return {
    cookie,
    call,
    get: (path: string) => call('GET', `/api/editor${path}`),
    put: (path: string, body: unknown, headers?: Record<string, string>) =>
      call('PUT', `/api/editor${path}`, body, headers),
    del: (path: string) => call('DELETE', `/api/editor${path}`),
  };
}

const groupOf = (r: Reply, id: string): Json =>
  (r.body.groups as { id: string }[]).find((g) => g.id === id)!;

describe('who can open the settings screen (B4.2c)', () => {
  it('lets in only staff with settings.edit who signed in with two-step sign-in', async () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/settings'],
      ['PUT', '/settings/accounts', { values: {}, revision: 0 }],
      ['PUT', '/settings/tuning/secrets/service.apiKey', { value: 'x' }],
      ['DELETE', '/settings/tuning/secrets/service.apiKey'],
    ];
    const statuses = async (cookie: string | null) => {
      const out: (number | string)[] = [];
      for (const [method, path, body] of routes) {
        const r = await request(cookie, method, `/api/editor${path}`, body);
        out.push(r.status === 403 ? `403 ${r.body.error}` : r.status);
      }
      return out;
    };
    expect(await statuses(null)).toEqual([401, 401, 401, 401]);
    const player = await person('player@example.com');
    expect(await statuses(player.cookie)).toEqual(Array(4).fill('403 forbidden'));
    for (const role of ['designer', 'publisher', 'gm']) {
      const staff = await person(`${role}@example.com`, [role], true);
      expect(await statuses(staff.cookie)).toEqual(Array(4).fill('403 forbidden'));
      expect((await staff.get('/access')).body).toMatchObject({ settings: false, mfa: true });
    }
    // An admin is refused until the session used the authenticator code, even in development
    // where the accounts settings do not ask for it.
    const admin = await person('admin@example.com', ['admin']);
    expect(await statuses(admin.cookie)).toEqual(Array(4).fill('403 mfa_required'));
    const owner = await person('owner@example.com', ['admin'], true);
    expect((await owner.get('/settings')).status).toBe(200);

    // The web app shows the tab only to those who may open it.
    expect((await player.get('/access')).body).toMatchObject({ settings: false, mfa: false });
    expect((await admin.get('/access')).body).toMatchObject({ settings: true, mfa: false });
    expect((await owner.get('/access')).body).toMatchObject({ settings: true, mfa: true });
    expect((await owner.call('GET', '/api/accounts/me')).body).toMatchObject({ mfa: true });

    // With two-step sign-in required (production), an admin without it has no roles at all.
    await ts.server.settings.set('accounts', { totpRequired: true });
    expect(await statuses(admin.cookie)).toEqual(Array(4).fill('403 forbidden'));
    expect((await owner.get('/settings')).status).toBe(200);
  });
});

describe('the settings screen (B4.2c)', () => {
  it('lists every module that registered settings, with forms, defaults and secrets', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const r = await owner.get('/settings');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.body.secretsAvailable).toBe(true);
    expect((r.body.groups as { id: string }[]).map((g) => g.id)).toEqual([
      'server',
      'accounts',
      'characters',
      'core-world',
      'editor',
      'tuning',
    ]);
    const accountsGroup = groupOf(r, 'accounts');
    expect(accountsGroup.schema.fields.legal).toMatchObject({
      kind: 'object',
      description: expect.stringContaining('privacy policy'),
      fields: { gameName: { kind: 'string', default: 'Sample Realm' } },
    });
    expect(accountsGroup.value.legal).toMatchObject({ gameName: 'Sample Realm', operatorName: '' });
    // Sign-in providers (B3.1c): the client secrets are secret fields, and each provider
    // shows the redirect address to enter in its console.
    expect(accountsGroup.schema.fields.signIn.fields.google.fields.clientSecret).toMatchObject({
      kind: 'string',
      secret: true,
    });
    expect(accountsGroup.secrets).toContainEqual({
      path: 'signIn.discord.clientSecret',
      set: false,
      updatedAt: null,
      readable: true,
    });
    expect(accountsGroup.notes['signIn.discord']).toEqual({
      text: "Redirect address to enter in the provider's console:",
      value: 'http://localhost:5173/api/accounts/oauth/discord/callback',
    });
    const tuningGroup = groupOf(r, 'tuning');
    expect(tuningGroup.schema.fields.service.fields.apiKey).toMatchObject({
      kind: 'string',
      secret: true,
      optional: true,
    });
    expect(tuningGroup.secrets).toEqual([
      { path: 'service.apiKey', set: false, updatedAt: null, readable: true },
    ]);
    const characterGroup = groupOf(r, 'characters');
    expect(characterGroup.schema.fields.expFormula).toMatchObject({ formula: 'characters.exp' });
    expect(characterGroup.restart).toEqual(['purgeIntervalMinutes', 'regenIntervalMs']);
  });

  it('changes the legal pages at once, with no restart and no wait', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const page = async () => (await request(null, 'GET', '/api/accounts/legal/privacy')).body.text;
    expect(await page()).toContain('Sample Realm');
    const accountsGroup = groupOf(await owner.get('/settings'), 'accounts');
    const legal = accountsGroup.value.legal as Record<string, unknown>;
    const saved = await owner.put('/settings/accounts', {
      values: {
        legal: { ...legal, gameName: 'Moonfall', operatorName: 'Ana Games Ltd' },
      },
      revision: accountsGroup.revision,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.changed).toEqual(['legal.gameName', 'legal.operatorName']);
    const html = await page();
    expect(html).toContain('Moonfall');
    expect(html).toContain('Ana Games Ltd');
    expect((await request(null, 'GET', '/api/accounts/sign-up')).body.game).toBe('Moonfall');
  });

  it('applies a change at once in a module that keeps its settings in memory, audited as the person', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    expect(probe.settings!.speed).toBe(3);
    const r = await owner.put('/settings/tuning', { values: { speed: 8, cap: 4 }, revision: 0 });
    expect(r.status).toBe(200);
    expect(probe.settings).toMatchObject({ speed: 8, cap: 4 });
    // The form's "none" switch arrives as null and clears the field.
    const cleared = await owner.put('/settings/tuning', { values: { cap: null }, revision: 1 });
    expect(cleared.body.changed).toEqual(['cap']);
    expect(probe.settings!.cap).toBeUndefined();

    const audit = await ts.server.db.query<{ actor: string; target: string; data: unknown }>(
      "SELECT actor, target, data FROM core_audit_log WHERE action = 'settings.saved' ORDER BY id",
    );
    const [account] = await ts.server.db.query<{ id: number }>(
      "SELECT id FROM accounts_accounts WHERE email = 'owner@example.com'",
    );
    expect(audit).toEqual([
      {
        actor: `account:${account!.id}`,
        target: 'tuning',
        data: {
          revision: 1,
          changes: [
            { path: 'speed', from: 3, to: 8 },
            { path: 'cap', from: null, to: 4 },
          ],
          via: 'editor',
        },
      },
      {
        actor: `account:${account!.id}`,
        target: 'tuning',
        data: { revision: 2, changes: [{ path: 'cap', from: 4, to: null }], via: 'editor' },
      },
    ]);
  });

  it('refuses bad values, broken formulas and stale saves, and the old value stays', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const other = await person('other@example.com', ['admin'], true);
    const bad = await owner.put('/settings/accounts', { values: { minimumAge: 99 }, revision: 0 });
    expect(bad).toMatchObject({
      status: 400,
      body: { error: 'invalid', issues: [{ path: 'minimumAge' }] },
    });
    const formula = await owner.put('/settings/characters', {
      values: { expFormula: 'level *' },
      revision: 0,
    });
    expect(formula).toMatchObject({
      status: 400,
      body: { error: 'invalid', issues: [{ path: 'expFormula' }] },
    });
    // An empty formula does not compile either.
    expect(
      await owner.put('/settings/characters', { values: { expFormula: '' }, revision: 0 }),
    ).toMatchObject({ status: 400, body: { issues: [{ path: 'expFormula' }] } });
    expect((await owner.put('/settings/nothing', { values: {}, revision: 0 })).status).toBe(404);
    expect((await owner.put('/settings/accounts', { revision: 0 })).status).toBe(400);

    expect(
      (await owner.put('/settings/accounts', { values: { minimumAge: 16 }, revision: 0 })).status,
    ).toBe(200);
    // The other admin opened the settings before that save.
    const late = await other.put('/settings/accounts', { values: { minimumAge: 14 }, revision: 0 });
    expect(late).toMatchObject({
      status: 409,
      body: { error: 'conflict', theirs: { revision: 1, value: { minimumAge: 16 } } },
    });
    const now = groupOf(await owner.get('/settings'), 'accounts');
    expect(now.value.minimumAge).toBe(16);
  });

  it('marks server fields that wait for a restart and applies the live ones at once', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const all = await owner.get('/settings');
    const server = groupOf(all, 'server');
    // The database address, the key and the roles are in no part of the answer.
    for (const part of [server.value, server.defaults, server.saved, server.schema.fields]) {
      for (const k of ['databaseUrl', 'secretsKey', 'secretsKeyPrevious', 'roles']) {
        expect(Object.keys(part as Json)).not.toContain(k);
      }
    }
    const text = JSON.stringify(all.body);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(ts.server.config.databaseUrl);
    const r = await owner.put('/settings/server', {
      values: { minClientBuild: 5, trustProxy: 1 },
      revision: 0,
    });
    expect(r.status).toBe(200);
    expect(r.body.group.pending).toEqual(['trustProxy']);
    const options = (ts.server.transport as unknown as { options: Record<string, unknown> })
      .options;
    expect(options.minClientBuild).toBe(5);
    expect(options.trustProxy).toBe(0);
  });

  it('refuses a change from another site', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const host = new URL(ts.server.url()).host;
    const body = { values: { speed: 4 }, revision: 0 };
    const refused: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example.com' },
      { 'sec-fetch-site': 'same-site' },
      // A browser too old to send sec-fetch-site: its Origin must name this server.
      { origin: 'https://evil.example.com' },
    ];
    for (const headers of refused) {
      expect(await owner.put('/settings/tuning', body, headers)).toMatchObject({
        status: 403,
        body: { error: 'bad_origin' },
      });
      expect(
        (
          await owner.call(
            'DELETE',
            '/api/editor/settings/tuning/secrets/service.apiKey',
            undefined,
            headers,
          )
        ).body,
      ).toEqual({ error: 'bad_origin' });
    }
    expect(probe.settings!.speed).toBe(3);
    expect((await owner.put('/settings/tuning', body, { origin: `http://${host}` })).status).toBe(
      200,
    );
    expect(
      (
        await owner.put(
          '/settings/tuning',
          { values: { speed: 5 }, revision: 1 },
          { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:5174' },
        )
      ).status,
    ).toBe(200);
    expect(probe.settings!.speed).toBe(5);
  });
});

describe('secrets in the settings screen (B4.2c)', () => {
  it('stores a secret encrypted, never returns it from any route, and audits only the change', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const path = '/settings/tuning/secrets/service.apiKey';
    const set = await owner.put(path, { value: SECRET });
    // The whole answer: whether it is set, never the value.
    expect(set.status).toBe(200);
    expect(set.body).toEqual({
      action: 'set',
      secret: {
        path: 'service.apiKey',
        set: true,
        updatedAt: expect.any(String),
        readable: true,
      },
    });
    expect(JSON.stringify(set.body)).not.toContain(SECRET);
    expect(set.headers.get('cache-control')).toBe('no-store');
    const replaced = await owner.put(path, { value: SECRET });
    expect(replaced.body.action).toBe('replaced');
    expect(JSON.stringify(replaced.body)).not.toContain(SECRET);
    // The module reads it on the server.
    expect(await probe.ctx!.secrets.get('service.apiKey')).toBe(SECRET);
    expect(probe.settings!.service.apiKey).toBeUndefined();

    const [row] = await ts.server.db.query<{ ciphertext: Buffer }>(
      "SELECT ciphertext FROM core_secrets WHERE module_id = 'tuning'",
    );
    expect(row!.ciphertext.includes(Buffer.from(SECRET))).toBe(false);

    // Every GET route of every module, as the owner, with every parameter tried.
    const routes = (ts.server.http as unknown as { routes: Map<string, { route: HttpRoute }[]> })
      .routes;
    const bodies: string[] = [];
    for (const [module, list] of routes) {
      for (const { route } of list) {
        if (route.method !== 'GET') continue;
        for (const value of ['tuning', 'service.apiKey', 'privacy', 'en']) {
          const url = `/api/${module}${route.path.replace(/:[a-z]+/gi, encodeURIComponent(value))}`;
          const r = await owner.call('GET', url);
          bodies.push(JSON.stringify(r.body));
        }
      }
    }
    expect(bodies.length).toBeGreaterThan(40);
    expect(bodies.join('\n')).not.toContain(SECRET);

    // Every answer of the settings routes that change something, too.
    for (const r of [
      await owner.put('/settings/tuning', { values: { speed: 4 }, revision: 0 }),
      await owner.put('/settings/tuning', { values: { speed: 4 }, revision: 0 }),
      await owner.put('/settings/tuning/secrets/service.apiKey', { value: '' }),
    ]) {
      expect(JSON.stringify(r.body)).not.toContain(SECRET);
    }
    const cleared = await owner.del(path);
    expect(cleared.body).toEqual({
      action: 'cleared',
      secret: { path: 'service.apiKey', set: false, updatedAt: null, readable: true },
    });
    expect(await probe.ctx!.secrets.get('service.apiKey')).toBeUndefined();

    const audit = await ts.server.db.query<{ actor: string; action: string; data: unknown }>(
      "SELECT actor, action, data FROM core_audit_log WHERE action LIKE 'settings.%' ORDER BY id",
    );
    const [account] = await ts.server.db.query<{ id: number }>(
      "SELECT id FROM accounts_accounts WHERE email = 'owner@example.com'",
    );
    expect(audit.filter((a) => a.action.startsWith('settings.secret.'))).toEqual(
      ['set', 'replaced', 'cleared'].map((a) => ({
        actor: `account:${account!.id}`,
        action: `settings.secret.${a}`,
        data: { path: 'service.apiKey', via: 'editor' },
      })),
    );
    const everything = await ts.server.db.query<{ t: string }>(
      "SELECT coalesce(string_agg(settings::text, ' '), '') AS t FROM core_module_settings UNION ALL SELECT coalesce(string_agg(data::text, ' '), '') FROM core_audit_log",
    );
    expect(everything.map((r) => r.t).join(' ')).not.toContain(SECRET);
    expect(JSON.stringify(ts.logs)).not.toContain(SECRET);
  });

  it('takes a secret only for fields marked secret, never through the form', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    expect((await owner.put('/settings/tuning/secrets/speed', { value: 'x' })).status).toBe(404);
    expect((await owner.put('/settings/tuning/secrets/service.apiKey', { value: '' })).status).toBe(
      400,
    );
    const r = await owner.put('/settings/tuning', {
      values: { service: { account: 'acme', apiKey: SECRET } },
      revision: 0,
    });
    expect(r.status).toBe(200);
    expect(await probe.ctx!.secrets.get('service.apiKey')).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toContain(SECRET);
    const [row] = await ts.server.db.query<{ settings: unknown }>(
      "SELECT settings FROM core_module_settings WHERE module_id = 'tuning'",
    );
    expect(row!.settings).toEqual({ service: { account: 'acme' } });
  });
});

describe('the server app and the settings screen share the same secrets (H2c)', () => {
  const door = (method: 'GET' | 'POST', url: string, payload?: object) =>
    ts.server.http.app.inject({
      method,
      url,
      payload,
      headers: { authorization: `Bearer ${DOOR_TOKEN}` },
      remoteAddress: '127.0.0.1',
    });

  it('shows a key set through the door in the editor, and a key set in the editor in the door', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const where = { group: 'tuning', path: 'service.apiKey' };
    const state = async () => {
      const screen = groupOf(await owner.get('/settings'), 'tuning').secrets[0];
      const listed = (
        (await door('GET', '/local-admin/secrets')).json() as { fields: Json[] }
      ).fields.find((f) => f.group === 'tuning')!;
      return { screen, listed };
    };

    // Set from the server app: the editor shows it set, with the same time.
    const set = await door('POST', '/local-admin/secrets/set', { ...where, value: SECRET });
    expect(set.json()).toMatchObject({ ok: true, action: 'set' });
    let { screen, listed } = await state();
    expect(screen).toMatchObject({ path: 'service.apiKey', set: true });
    expect(listed).toMatchObject({ set: true, updatedAt: screen.updatedAt });
    expect(await probe.ctx!.secrets.get('service.apiKey')).toBe(SECRET);

    // Cleared in the editor: the server app sees it removed.
    await owner.del('/settings/tuning/secrets/service.apiKey');
    ({ screen, listed } = await state());
    expect(screen.set).toBe(false);
    expect(listed.set).toBe(false);

    // Set in the editor: the server app sees it set.
    await owner.put('/settings/tuning/secrets/service.apiKey', { value: SECRET });
    ({ screen, listed } = await state());
    expect(screen.set).toBe(true);
    expect(listed).toMatchObject({ set: true, updatedAt: screen.updatedAt });

    // Nothing the door or the editor said holds the value.
    expect(JSON.stringify([screen, listed, set.body])).not.toContain(SECRET);
  });

  it('sets a sign-in provider’s plain settings through the door and the editor shows them; the redirect address is the editor’s own note', async () => {
    const owner = await person('owner@example.com', ['admin'], true);
    const before = (await door('GET', '/local-admin/sign-in')).json() as Json;
    expect(before.available).toBe(true);
    expect(before.providers.map((p: Json) => p.id)).toEqual([
      'google',
      'discord',
      'apple',
      'twitch',
      'facebook',
      'other',
    ]);
    const google = () => before.providers.find((p: Json) => p.id === 'google');
    expect(google().enabled).toBe(false);

    // Needs a client id to turn on: the game's own message comes back.
    const refused = await door('POST', '/local-admin/sign-in/settings', {
      provider: 'google',
      enabled: true,
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({
      error: 'invalid',
      issues: [{ path: 'signIn.google.clientId' }],
    });

    const base = 'https://play.example.com';
    await door('POST', '/local-admin/sign-in/settings', { publicUrl: base });
    const saved = await door('POST', '/local-admin/sign-in/settings', {
      provider: 'google',
      clientId: 'client-1.apps.example',
      enabled: true,
    });
    expect(saved.statusCode).toBe(200);
    const after = saved.json() as Json;
    expect(after.publicUrl).toBe(base);
    const g = after.providers.find((p: Json) => p.id === 'google');
    expect(g).toMatchObject({
      enabled: true,
      clientId: 'client-1.apps.example',
      redirectUri: `${base}/api/accounts/oauth/google/callback`,
    });

    // The editor's Settings screen shows the same values and the same redirect note.
    const screen = groupOf(await owner.get('/settings'), 'accounts');
    expect(screen.value.signIn.google).toMatchObject({
      enabled: true,
      clientId: 'client-1.apps.example',
    });
    expect(screen.notes['signIn.google'].value).toBe(g.redirectUri);
    expect(screen.value.publicUrl).toBe(base);

    // Only the plain fields: anything else is refused, and Apple's ids only on Apple.
    expect(
      (await door('POST', '/local-admin/sign-in/settings', { provider: 'google', endpoints: {} }))
        .statusCode,
    ).toBe(400);
    expect(
      (await door('POST', '/local-admin/sign-in/settings', { provider: 'nope', enabled: true }))
        .statusCode,
    ).toBe(404);
    await door('POST', '/local-admin/sign-in/settings', {
      provider: 'apple',
      teamId: 'TEAM123',
      keyId: 'KEY456',
    });
    const apple = ((await door('GET', '/local-admin/sign-in')).json() as Json).providers.find(
      (p: Json) => p.id === 'apple',
    );
    expect(apple).toMatchObject({ teamId: 'TEAM123', keyId: 'KEY456' });
    // The audit log names the author.
    const audit = await ts.server.db.query<{ actor: string }>(
      "SELECT actor FROM core_audit_log WHERE action = 'settings.saved' AND actor = 'server app'",
    );
    expect(audit.length).toBeGreaterThan(0);
  });
  it('says when a client id change removed the secret, keeps it when nothing bound changed, and refuses an empty or odd public address', async () => {
    const where = { group: 'accounts', path: 'signIn.google.clientSecret' };
    await door('POST', '/local-admin/sign-in/settings', {
      provider: 'google',
      clientId: 'client-1.apps.example',
    });
    await door('POST', '/local-admin/secrets/set', { ...where, value: SECRET });
    const same = await door('POST', '/local-admin/sign-in/settings', {
      provider: 'google',
      enabled: true,
      clientId: ' client-1.apps.example ',
    });
    expect(same.json()).toMatchObject({ clearedSecrets: [] });
    expect(
      ((await door('GET', '/local-admin/secrets')).json() as { fields: Json[] }).fields.find(
        (f) => f.path === where.path,
      ),
    ).toMatchObject({ set: true });
    const changed = await door('POST', '/local-admin/sign-in/settings', {
      provider: 'google',
      clientId: 'client-2.apps.example',
    });
    expect(changed.json()).toMatchObject({ clearedSecrets: [where.path] });
    expect(JSON.stringify(changed.json())).not.toContain(SECRET);
    expect(
      ((await door('GET', '/local-admin/secrets')).json() as { fields: Json[] }).fields.find(
        (f) => f.path === where.path,
      ),
    ).toMatchObject({ set: false });

    // One public address: empty means "back to the default", never an empty address.
    const url = (await door('GET', '/local-admin/sign-in')).json() as Json;
    await door('POST', '/local-admin/sign-in/settings', { publicUrl: 'https://play.example.com' });
    const reset = (
      await door('POST', '/local-admin/sign-in/settings', { publicUrl: '' })
    ).json() as Json;
    expect(reset.publicUrl).toBe(url.publicUrl);
    expect(reset.providers[0].redirectUri).toMatch(/^https?:\/\/.+\/api\/accounts\/oauth\/google/);
    for (const publicUrl of ['javascript:alert(1)', 'play.example.com', '/path']) {
      expect((await door('POST', '/local-admin/sign-in/settings', { publicUrl })).statusCode).toBe(
        400,
      );
    }
  });
});

/** Stand-ins for the services a Test calls; each answers by what the request asks. */
describe('the Test of a key, against stand-ins for the services (H2c)', () => {
  let fake: Server | undefined;
  let seen: { method: string; url: string; auth?: string; body: string }[] = [];
  const door = (method: 'GET' | 'POST', url: string, payload?: object) =>
    ts.server.http.app.inject({
      method,
      url,
      payload,
      headers: { authorization: `Bearer ${DOOR_TOKEN}` },
      remoteAddress: '127.0.0.1',
    });
  async function service(
    answer: (r: { method: string; url: string; body: string }) => [number, unknown],
    /** The stand-in answers the discovery document itself (a test of discovery says no). */
    { discovery = true } = {},
  ) {
    let base = '';
    fake = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        // The provider's discovery document: the stand-in is the issuer, so no test reaches
        // the real provider (the check runs offline).
        if (discovery && req.url === '/.well-known/openid-configuration') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ issuer: base }));
          return;
        }
        const entry = { method: req.method!, url: req.url!, auth: req.headers.authorization, body };
        seen.push(entry);
        const [status, json] = answer(entry);
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(json));
      });
    });
    await new Promise<void>((r) => fake!.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    return base;
  }
  afterEach(() => {
    fake?.close();
    fake = undefined;
    seen = [];
  });
  const test = async (group: string, path: string) =>
    (await door('POST', '/local-admin/secrets/test', { group, path })).json() as {
      ok: boolean;
      message: string;
    };
  const setSecret = (group: string, path: string, value: string) =>
    door('POST', '/local-admin/secrets/set', { group, path, value });

  describe('the Save to GitHub token', () => {
    const TOKEN = 'github_pat_11PLANTEDtoken0123456789abcdef';
    const run = async (
      mode:
        | 'ok'
        | 'bad'
        | 'hidden'
        | 'read-only'
        | 'no-branch'
        | 'gone'
        | 'token-read-only'
        | 'limited',
    ) => {
      const api = await service((r) => {
        if (mode === 'bad') return [401, { message: `Bad credentials ${TOKEN}` }];
        if (r.url === '/repos/owner/game') {
          if (mode === 'hidden') return [404, { message: 'Not Found' }];
          return [200, { default_branch: 'main', permissions: { push: mode !== 'read-only' } }];
        }
        if (r.url.startsWith('/repos/owner/game/branches/')) {
          return mode === 'no-branch' ? [404, {}] : [200, { name: 'content/game-edits' }];
        }
        if (r.method === 'POST' && r.url === '/repos/owner/game/git/blobs') {
          if (mode === 'token-read-only') {
            return [403, { message: 'Resource not accessible by personal access token' }];
          }
          if (mode === 'limited') return [429, { message: 'Too many requests' }];
          return [201, { sha: 'abc' }];
        }
        return [500, {}];
      });
      await ts.server.settings.set('editor', { github: { repo: 'owner/game', api } });
      await setSecret('editor', 'github.token', TOKEN);
      return test('editor', 'github.token');
    };

    it('works when the token can write to the repository and the branch is there', async () => {
      const r = await run('ok');
      expect(r.ok).toBe(true);
      expect(r.message).toContain('owner/game');
      expect(seen.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
      expect(JSON.stringify(seen.map((s) => s.body))).not.toContain(TOKEN);
    });
    it('says the first save makes a branch that is not there yet', async () => {
      expect(await run('no-branch')).toMatchObject({
        ok: true,
        message: expect.stringContaining('first save makes it'),
      });
    });
    it('fails plainly for a wrong token, a repository it cannot see and a read-only token, never quoting the token', async () => {
      const bad = await run('bad');
      expect(bad).toMatchObject({
        ok: false,
        message: expect.stringMatching(/refused this token/),
      });
      expect(JSON.stringify(bad)).not.toContain(TOKEN);
    });
    it('fails for a repository the token cannot see', async () => {
      expect(await run('hidden')).toMatchObject({
        ok: false,
        message: expect.stringContaining('cannot see owner/game'),
      });
    });
    it('fails for a token that can only read', async () => {
      expect(await run('read-only')).toMatchObject({
        ok: false,
        message: expect.stringContaining('Contents: Read and write'),
      });
    });
    it('fails for a fine-grained token with read-only Contents although the repository shows push', async () => {
      expect(await run('token-read-only')).toMatchObject({
        ok: false,
        message: expect.stringContaining('Contents: Read and write'),
      });
    });
    it('does not wait out or repeat a rate limit: one answer, one request with the token', async () => {
      const r = await run('limited');
      expect(r).toMatchObject({ ok: false, message: expect.stringContaining('limiting requests') });
      expect(seen.filter((s) => s.method === 'POST')).toHaveLength(1);
    });
    it('asks for the repository first, and sends the token nowhere without one', async () => {
      await setSecret('editor', 'github.token', TOKEN);
      expect(await test('editor', 'github.token')).toMatchObject({
        ok: false,
        message: expect.stringContaining('Set the repository first'),
      });
      expect(seen).toEqual([]);
    });
  });

  describe('a sign-in client', () => {
    const SECRET_TWO = 'planted-client-secret-9f3a1c';
    const configure = async (id: string, tokenUrl: string, more: object = {}) => {
      await ts.server.settings.set('accounts', {
        signIn: {
          [id]: {
            clientId: 'app-1',
            endpoints: { tokenUrl, issuer: new URL(tokenUrl).origin },
            ...more,
          },
        },
      });
    };
    const path = (id: string) => `signIn.${id}.clientSecret`;

    it('tells a right Twitch pair from a wrong one in Twitch’s own answers', async () => {
      const url = await service((r) =>
        new URLSearchParams(r.body).get('client_secret') === 'right'
          ? [200, { access_token: 'x', expires_in: 1, token_type: 'bearer' }]
          : [403, { status: 403, message: 'invalid client secret' }],
      );
      await configure('twitch', `${url}/oauth2/token`);
      await setSecret('accounts', path('twitch'), 'wrong');
      expect(await test('accounts', path('twitch'))).toMatchObject({
        ok: false,
        message: expect.stringContaining('does not accept this client id and secret'),
      });
      await setSecret('accounts', path('twitch'), 'right');
      expect(await test('accounts', path('twitch'))).toMatchObject({ ok: true });
      expect(new URLSearchParams(seen[0]!.body).get('grant_type')).toBe('client_credentials');
    });

    it('tells a right Facebook pair from a wrong one in Facebook’s own answers', async () => {
      const url = await service((r) =>
        new URLSearchParams(r.body).get('client_secret') === 'right'
          ? [200, { access_token: 'x|y', token_type: 'bearer' }]
          : [
              400,
              {
                error: {
                  message: 'Error validating client secret.',
                  type: 'OAuthException',
                  code: 1,
                },
              },
            ],
      );
      await configure('facebook', `${url}/v19.0/oauth/access_token`);
      await setSecret('accounts', path('facebook'), 'wrong');
      expect((await test('accounts', path('facebook'))).ok).toBe(false);
      await setSecret('accounts', path('facebook'), 'right');
      expect((await test('accounts', path('facebook'))).ok).toBe(true);
    });

    it('does not take invalid_request for a right client, and sends the game’s real redirect address', async () => {
      const url = await service(() => [400, { error: 'invalid_request' }]);
      await configure('discord', `${url}/token`);
      await setSecret('accounts', path('discord'), SECRET_TWO);
      const r = await test('accounts', path('discord'));
      expect(r.ok).toBe(false);
      expect(r.message).toContain('cannot be told apart');
      expect(JSON.stringify(r)).not.toContain(SECRET_TWO);
      const redirect = new URLSearchParams(seen[0]!.body).get('redirect_uri');
      expect(redirect).toMatch(/\/api\/accounts\/oauth\/discord\/callback$/);
    });

    it('reads an OpenID provider’s discovery document: it matches, or it does not', async () => {
      let mode: 'match' | 'mismatch' = 'match';
      const url = await service(
        (r) => {
          if (r.url.endsWith('/.well-known/openid-configuration')) {
            return [200, { issuer: mode === 'match' ? fakeIssuer : 'https://elsewhere.example' }];
          }
          return [400, { error: 'invalid_grant' }];
        },
        { discovery: false },
      );
      const fakeIssuer = url;
      await configure('other', `${url}/token`, {
        endpoints: { kind: 'oidc', issuer: url, tokenUrl: `${url}/token` },
      });
      await setSecret('accounts', path('other'), SECRET_TWO);
      expect(await test('accounts', path('other'))).toMatchObject({
        ok: true,
        message: expect.stringContaining('discovery document is right'),
      });
      mode = 'mismatch';
      expect(await test('accounts', path('other'))).toMatchObject({
        ok: false,
        message: expect.stringContaining('does not name the issuer'),
      });
    });

    it('checks Apple’s key: a good EC key works, a certificate, a cut-off key and another curve are refused, and the ids are needed', async () => {
      const pem = (curve: string) =>
        generateKeyPairSync('ec', { namedCurve: curve }).privateKey.export({
          type: 'pkcs8',
          format: 'pem',
        }) as string;
      const good = pem('prime256v1');
      const url = await service((r) => {
        const jwt = new URLSearchParams(r.body).get('client_secret') ?? '';
        return jwt.split('.').length === 3 && !jwt.includes('BEGIN')
          ? [400, { error: 'invalid_grant' }]
          : [400, { error: 'invalid_client' }];
      });
      await configure('apple', `${url}/auth/token`);
      await setSecret('accounts', path('apple'), good);
      expect(await test('accounts', path('apple'))).toMatchObject({
        ok: false,
        message: expect.stringContaining('Team ID'),
      });
      await configure('apple', `${url}/auth/token`, { teamId: 'TEAM123', keyId: 'KEY456' });
      expect(await test('accounts', path('apple'))).toMatchObject({ ok: true });
      for (const [bad, words] of [
        ['-----BEGIN CERTIFICATE-----\nMIIBAAAA\n-----END CERTIFICATE-----', 'not a private key'],
        [good.slice(0, 80), 'not a private key'],
        [pem('secp384r1'), 'not an EC P-256'],
      ] as const) {
        await setSecret('accounts', path('apple'), bad);
        const r = await test('accounts', path('apple'));
        expect(r.ok).toBe(false);
        expect(r.message).toContain(words);
        expect(r.message).not.toContain('MIIB');
      }
    });
  });
});

describe('the GitHub Test uses the cleaned-up values a Save uses', () => {
  it('reads a pasted repository address, a .git name, a refs/heads branch and a trailing slash', async () => {
    const { testGitHubToken } = await import('../src/github.js');
    const urls: string[] = [];
    const fetcher = (async (url: string, init?: { method?: string }) => {
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      const body = url.endsWith('/repos/owner/name') ? { permissions: { push: true } } : {};
      return new Response(JSON.stringify(body), { status: init?.method === 'POST' ? 201 : 200 });
    }) as unknown as typeof fetch;
    const r = await testGitHubToken({
      api: 'https://api.example.test/',
      repo: ' https://github.com/owner/name.git ',
      branch: 'refs/heads/content/x',
      token: 'github_pat_11PLANTEDtoken0123456789abcdef',
      root: 'game',
      fetch: fetcher,
    });
    expect(r).toMatchObject({
      ok: true,
      message: expect.stringContaining('branch content/x is there'),
    });
    expect(urls).toEqual([
      'GET https://api.example.test/repos/owner/name',
      'POST https://api.example.test/repos/owner/name/git/blobs',
      'GET https://api.example.test/repos/owner/name/branches/content/x',
    ]);
  });
  it('reads no more than a small part of an answer that never ends', async () => {
    const { testGitHubToken } = await import('../src/github.js');
    let cancelled = false;
    const endless = (async () =>
      new Response(
        new ReadableStream({
          pull: (c) => c.enqueue(new Uint8Array(16_384).fill(32)),
          cancel: () => {
            cancelled = true;
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const r = await testGitHubToken({
      api: 'https://api.example.test',
      repo: 'owner/name',
      branch: 'content/x',
      token: 'github_pat_11PLANTEDtoken0123456789abcdef',
      root: 'game',
      fetch: endless,
    });
    expect(cancelled).toBe(true);
    expect(r.ok).toBe(true);
  });
});
