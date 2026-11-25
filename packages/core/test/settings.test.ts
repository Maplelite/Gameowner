import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  coreEvents,
  defineModule,
  formula,
  secret,
  secretPathsOf,
  z,
  type ConfigAdmin,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import { ConnectionClosedError, GameClient } from '@mmorpg/client-core';
import { readSavedConfig, type Server } from '../src/index.js';
import { shapeOf } from '../src/platform/config-values.js';
import { resetDatabase, TEST_DATABASE_URL } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

let current: TestServer | undefined;

beforeEach(async () => {
  await resetDatabase();
});

afterEach(async () => {
  await current?.server.stop();
  current = undefined;
});

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('hex');
const SECRET = 'sk_live_9f2c41d7e8b3a6';

const thingSchema = z.object({
  speed: z.number().positive().default(5).describe('How fast.'),
  name: z.string().default('thing'),
  nested: z.object({ a: z.number().default(1), b: z.number().default(2) }).prefault({}),
  table: z.record(z.string(), z.number()).default({ x: 1 }),
  curve: formula('thing.curve').default('level * 2'),
  /** Empty means none: the default is empty. */
  bonus: formula('thing.curve').default(''),
  cap: z.number().optional(),
  /** An object default over fields with none of their own. */
  limit: z.object({ perSecond: z.number(), burst: z.number() }).default({ perSecond: 1, burst: 2 }),
  provider: z
    .object({
      clientId: z.string().default(''),
      clientSecret: secret('From the provider console').optional(),
    })
    .prefault({}),
});

/** A module with settings it keeps in memory, as the gameplay modules do. */
function thingModule(seen: { settings?: z.output<typeof thingSchema>; ctx?: ModuleContext }) {
  return defineModule({
    manifest: { id: 'thing', version: '1.0.0', layer: 'gameplay' },
    register(ctx) {
      seen.ctx = ctx;
      ctx.expressions.defineContext({
        name: 'thing.curve',
        returns: 'number',
        variables: { level: 'number' },
      });
      ctx.settings.register(thingSchema, {
        restart: ['speed'],
        check: (v) => (v.name === 'forbidden' ? [{ path: 'name', message: 'not that one' }] : []),
      });
    },
    async start(ctx) {
      const load = async () => {
        seen.settings = await ctx.settings.get(thingSchema);
      };
      await load();
      ctx.settings.watch(load);
    },
  });
}

/** The settings screen's side: a meta-layer module holding ctx.config. */
function screenModule(out: { config?: ConfigAdmin }) {
  return defineModule({
    manifest: { id: 'screen', version: '1.0.0', layer: 'meta', configAdmin: true },
    register(ctx) {
      out.config = ctx.config;
    },
  });
}

async function boot(modules: ModuleDefinition[], config = {}) {
  current = testServer(modules, config);
  await current.server.start();
  return current.server;
}

const by = 'account:1';

async function storedRow(server: Server, moduleId: string) {
  const [row] = await server.db.query<{ settings: Record<string, unknown>; revision: number }>(
    'SELECT settings, revision FROM core_module_settings WHERE module_id = $1',
    [moduleId],
  );
  return row;
}

describe('module settings in the settings screen (B4.2c)', () => {
  it('lists what modules register, stores only what differs from the defaults, and audits each save', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(seen), screenModule(out)], { secretsKey: KEY });
    const config = out.config!;
    expect((await config.groups()).map((g) => g.id)).toEqual(['server', 'thing']);

    const before = (await config.group('thing'))!;
    expect(before).toMatchObject({
      revision: 0,
      updatedAt: null,
      saved: {},
      restart: ['speed'],
      value: { speed: 5, nested: { a: 1, b: 2 }, provider: { clientId: '' } },
    });

    const saved = await config.save(
      'thing',
      { speed: 7, nested: { a: 1, b: 3 }, table: { y: 2 } },
      { by, revision: 0 },
    );
    expect(saved).toMatchObject({ ok: true, changed: ['speed', 'nested.b', 'table'] });
    // Only what differs, so a default changed in code later still reaches the rest.
    expect(await storedRow(server, 'thing')).toEqual({
      settings: { speed: 7, nested: { b: 3 }, table: { y: 2 } },
      revision: 1,
    });
    // The module kept its settings in memory: it reloaded before the save answered.
    expect(seen.settings).toMatchObject({ speed: 7, nested: { a: 1, b: 3 }, table: { y: 2 } });

    // Fields left out keep their value; a field set back to its default is stored no more.
    const back = await config.save('thing', { speed: 5, name: 'renamed' }, { by, revision: 1 });
    expect(back).toMatchObject({ ok: true, changed: ['speed', 'name'] });
    expect((await storedRow(server, 'thing'))!.settings).toEqual({
      name: 'renamed',
      nested: { b: 3 },
      table: { y: 2 },
    });

    const audit = await server.db.query<{
      actor: string;
      action: string;
      target: string;
      data: unknown;
    }>(
      "SELECT actor, action, target, data FROM core_audit_log WHERE action LIKE 'settings.%' ORDER BY id",
    );
    expect(audit).toEqual([
      {
        actor: by,
        action: 'settings.saved',
        target: 'thing',
        data: {
          revision: 1,
          changes: [
            { path: 'speed', from: 5, to: 7 },
            { path: 'nested.b', from: 2, to: 3 },
            { path: 'table', from: { x: 1 }, to: { y: 2 } },
          ],
          via: 'screen',
        },
      },
      {
        actor: by,
        action: 'settings.saved',
        target: 'thing',
        data: {
          revision: 2,
          changes: [
            { path: 'speed', from: 7, to: 5 },
            { path: 'name', from: 'thing', to: 'renamed' },
          ],
          via: 'screen',
        },
      },
    ]);
  });

  it('refuses invalid values, broken formulas, a failed check and a stale revision, keeping the old value', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(seen), screenModule(out)]);
    const config = out.config!;
    expect(await config.save('thing', { speed: 9 }, { by, revision: 0 })).toMatchObject({
      ok: true,
    });

    expect(await config.save('thing', { speed: -1 }, { by, revision: 1 })).toMatchObject({
      ok: false,
      error: 'invalid',
      issues: [{ path: 'speed' }],
    });
    expect(await config.save('thing', { curve: 'level +' }, { by, revision: 1 })).toMatchObject({
      ok: false,
      error: 'invalid',
      issues: [{ path: 'curve' }],
    });
    // An empty formula does not compile either, unless the field's default is empty.
    expect(await config.save('thing', { curve: ' ' }, { by, revision: 1 })).toMatchObject({
      ok: false,
      error: 'invalid',
      issues: [{ path: 'curve', message: expect.stringContaining('end of formula') }],
    });
    expect(await config.save('thing', { name: 'forbidden' }, { by, revision: 1 })).toEqual({
      ok: false,
      error: 'invalid',
      issues: [{ path: 'name', message: 'not that one' }],
    });
    // Someone else saved since revision 0: the late save sees theirs.
    const late = await config.save('thing', { speed: 3 }, { by, revision: 0 });
    expect(late).toMatchObject({ ok: false, error: 'conflict', group: { revision: 1 } });
    expect(await config.save('nothing', {}, { by, revision: 0 })).toEqual({
      ok: false,
      error: 'not_found',
    });
    // The kernel's own row is the server group, never a module group.
    expect(await config.group('core')).toBeUndefined();

    expect(await storedRow(server, 'thing')).toEqual({ settings: { speed: 9 }, revision: 1 });
    expect(seen.settings!.speed).toBe(9);
  });

  it('tells the module at once on any write, and reports a stored row that does not fit', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(seen), screenModule(out)]);
    const events: unknown[] = [];
    server.events.on('test', coreEvents.settingsChanged.name, (p) => {
      events.push(p);
    });
    expect(coreEvents.settingsChanged.global).toBe(true);
    await server.settings.set('thing', { speed: 11 });
    expect(seen.settings!.speed).toBe(11);
    expect(events).toEqual([{ moduleId: 'thing', paths: [] }]);

    // A hand-made row that does not fit: the screen shows why and uses the defaults.
    await server.settings.set('thing', { speed: 'fast' });
    const group = (await out.config!.group('thing'))!;
    expect(group.issues).toEqual([{ path: 'speed', message: expect.any(String) }]);
    expect(group.value.speed).toBe(5);
    expect(await out.config!.save('thing', {}, { by, revision: group.revision })).toMatchObject({
      ok: true,
    });
    expect((await storedRow(server, 'thing'))!.settings).toEqual({});
  });

  it('lets only a module whose manifest says configAdmin use ctx.config, and only modules with defaults register', async () => {
    let refusal: unknown;
    let metaRefusal: unknown;
    const gameplay = defineModule({
      manifest: { id: 'sneaky', version: '1.0.0', layer: 'gameplay' },
      async start(ctx) {
        refusal = await ctx.config.groups().catch((e: unknown) => e);
      },
    });
    // The meta layer alone is not enough.
    const meta = defineModule({
      manifest: { id: 'quiet-meta', version: '1.0.0', layer: 'meta' },
      async start(ctx) {
        metaRefusal = await ctx.config.save('server', {}, { by, revision: 0 }).catch((e) => e);
      },
    });
    await boot([gameplay, meta]);
    expect(String(refusal)).toMatch(/does not say configAdmin/);
    expect(String(metaRefusal)).toMatch(/does not say configAdmin/);
    await current!.server.stop();

    // Only a meta-layer module may say it, and no module may take the kernel's own ids.
    for (const manifest of [
      { id: 'wide', version: '1.0.0', layer: 'gameplay' as const, configAdmin: true },
      { id: 'server', version: '1.0.0', layer: 'meta' as const },
      { id: 'core', version: '1.0.0', layer: 'gameplay' as const },
    ]) {
      current = testServer([defineModule({ manifest })]);
      await expect(current.server.start()).rejects.toThrow(
        /only a meta-layer module can be configAdmin|the kernel's own id/,
      );
    }

    const noDefault = defineModule({
      manifest: { id: 'bare', version: '1.0.0', layer: 'gameplay' },
      register(ctx) {
        ctx.settings.register(z.object({ needed: z.string() }));
      },
    });
    current = testServer([noDefault]);
    await expect(current.server.start()).rejects.toThrow(/needs a default: needed/);
  });

  it('resets a module from the console only, audited, and a screen opened before cannot save over it', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(seen), screenModule(out)]);
    expect(await out.config!.save('thing', { speed: 2 }, { by, revision: 0 })).toMatchObject({
      ok: true,
      group: { revision: 1 },
    });
    const gm = { kind: 'gm' as const, id: 'gm:1', roles: ['admin'] };
    expect((await server.executeCommand('settings.reset', { module: 'thing' }, gm)).ok).toBe(false);
    expect(await server.executeCommand('settings.reset', { module: 'thing' })).toEqual({
      ok: true,
      output: 'settings of thing reset',
    });
    // The row stays, empty, with a higher revision.
    expect(await storedRow(server, 'thing')).toEqual({ settings: {}, revision: 2 });
    expect(seen.settings!.speed).toBe(5);
    expect(await server.executeCommand('settings.reset', { module: 'thing' })).toEqual({
      ok: true,
      output: 'nothing saved for thing',
    });
    const [reset] = await server.db.query<{ actor: string; target: string }>(
      "SELECT actor, target FROM core_audit_log WHERE action = 'settings.reset'",
    );
    expect(reset).toEqual({ actor: 'console', target: 'thing' });

    // The screen still at revision 1 (from before the reset) is refused, not saved over it.
    expect(await out.config!.save('thing', { speed: 2 }, { by, revision: 1 })).toMatchObject({
      ok: false,
      error: 'conflict',
      group: { revision: 2, value: { speed: 5 } },
    });
    expect(await storedRow(server, 'thing')).toEqual({ settings: {}, revision: 2 });
  });

  it('clears an optional field with null, and reads a row that holds only part of an object', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(seen), screenModule(out)]);
    const config = out.config!;
    // An empty formula is none where the default is empty.
    expect(
      await config.save('thing', { cap: 3, bonus: '', limit: { burst: 5 } }, { by, revision: 0 }),
    ).toMatchObject({ ok: true, changed: ['cap', 'limit.burst'] });
    expect((await storedRow(server, 'thing'))!.settings).toEqual({ cap: 3, limit: { burst: 5 } });
    // The module reads the part over the defaults, as the screen shows it.
    expect(seen.settings).toMatchObject({ cap: 3, limit: { perSecond: 1, burst: 5 } });

    // The form's "none" switch is sent as null: the field goes back to unset.
    expect(await config.save('thing', { cap: null }, { by, revision: 1 })).toMatchObject({
      ok: true,
      changed: ['cap'],
    });
    expect((await storedRow(server, 'thing'))!.settings).toEqual({ limit: { burst: 5 } });
    expect(seen.settings!.cap).toBeUndefined();
  });

  it('lists a module once after a hot reload, and only the new instance hears its changes', async () => {
    const first: Parameters<typeof thingModule>[0] = {};
    const second: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(first), screenModule(out)]);
    await server.reloadModule('thing', thingModule(second));
    expect((await out.config!.groups()).map((g) => g.id)).toEqual(['server', 'thing']);
    expect(await out.config!.save('thing', { speed: 8 }, { by, revision: 0 })).toMatchObject({
      ok: true,
    });
    expect(second.settings!.speed).toBe(8);
    expect(first.settings!.speed).toBe(5);
  });
});

describe('secrets (B4.2c)', () => {
  it('stores a secret encrypted, never in settings, audits only that it changed, and gives it only to its module', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    let otherCtx: ModuleContext | undefined;
    const other = defineModule({
      manifest: { id: 'other', version: '1.0.0', layer: 'gameplay' },
      register(ctx) {
        otherCtx = ctx;
      },
    });
    const ts = (current = testServer([thingModule(seen), other, screenModule(out)], {
      secretsKey: KEY,
    }));
    await ts.server.start();
    const config = out.config!;
    expect(config.secretsAvailable).toBe(true);
    expect((await config.group('thing'))!.secrets).toEqual([
      { path: 'provider.clientSecret', set: false, updatedAt: null, readable: true },
    ]);

    const set = await config.setSecret('thing', 'provider.clientSecret', SECRET, by);
    expect(set).toEqual({
      ok: true,
      action: 'set',
      secret: {
        path: 'provider.clientSecret',
        set: true,
        updatedAt: expect.any(Date),
        readable: true,
      },
    });
    expect(await seen.ctx!.secrets.get('provider.clientSecret')).toBe(SECRET);
    // Another module cannot read it, and the settings object never holds it.
    expect(await otherCtx!.secrets.get('provider.clientSecret')).toBeUndefined();
    expect(seen.settings!.provider.clientSecret).toBeUndefined();

    const [row] = await ts.server.db.query<{ ciphertext: Buffer; nonce: Buffer; key_id: string }>(
      'SELECT ciphertext, nonce, key_id FROM core_secrets',
    );
    expect(row!.nonce.length).toBe(12);
    expect(row!.ciphertext.includes(Buffer.from(SECRET))).toBe(false);
    expect(row!.key_id).toMatch(/^[0-9a-f]{16}$/);
    const replaced = await config.setSecret('thing', 'provider.clientSecret', SECRET, by);
    expect(replaced).toMatchObject({ ok: true, action: 'replaced' });
    expect(JSON.stringify(replaced)).not.toContain(SECRET);
    const [again] = await ts.server.db.query<{ ciphertext: Buffer; nonce: Buffer }>(
      'SELECT ciphertext, nonce FROM core_secrets',
    );
    // A fresh nonce each time: the same value never looks the same twice.
    expect(again!.nonce.equals(row!.nonce)).toBe(false);
    expect(again!.ciphertext.equals(row!.ciphertext)).toBe(false);

    // A form or a raw write that carries the secret field does not store it.
    await config.save(
      'thing',
      { provider: { clientId: 'app-1', clientSecret: 'typed-into-a-form' } },
      { by, revision: 0 },
    );
    await ts.server.settings.set('thing', {
      provider: { clientId: 'app-1', clientSecret: 'from-a-tool' },
    });
    expect((await storedRow(ts.server, 'thing'))!.settings).toEqual({
      provider: { clientId: 'app-1' },
    });
    expect(await seen.ctx!.secrets.get('provider.clientSecret')).toBe(SECRET);

    // Only fields marked secret() are secrets.
    expect(await config.setSecret('thing', 'provider.clientId', 'x', by)).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(await config.setSecret('thing', 'provider.clientSecret', '', by)).toEqual({
      ok: false,
      error: 'invalid',
    });

    // The value is bound to its field: moved to another, it no longer opens.
    await ts.server.db.query(
      "INSERT INTO core_secrets (game_id, module_id, path, ciphertext, nonce, key_id) SELECT game_id, 'other', path, ciphertext, nonce, key_id FROM core_secrets",
    );
    expect(await otherCtx!.secrets.get('provider.clientSecret')).toBeUndefined();

    const group = (await config.group('thing'))!;
    expect(JSON.stringify(group)).not.toContain(SECRET);
    expect(await config.clearSecret('thing', 'provider.clientSecret', by)).toMatchObject({
      ok: true,
      action: 'cleared',
      secret: { set: false },
    });
    expect(await config.clearSecret('thing', 'provider.clientSecret', by)).toMatchObject({
      ok: true,
      action: 'unchanged',
    });
    expect(await seen.ctx!.secrets.get('provider.clientSecret')).toBeUndefined();

    const audit = await ts.server.db.query<{ action: string; data: unknown }>(
      "SELECT action, data FROM core_audit_log WHERE action LIKE 'settings.secret.%' ORDER BY id",
    );
    expect(audit).toEqual(
      ['set', 'replaced', 'cleared'].map((a) => ({
        action: `settings.secret.${a}`,
        data: { path: 'provider.clientSecret', via: 'screen' },
      })),
    );
    // Nowhere else either: not the settings, the audit log or the server log.
    const everything = await ts.server.db.query<{ t: string }>(
      "SELECT coalesce(string_agg(settings::text, ' '), '') AS t FROM core_module_settings UNION ALL SELECT coalesce(string_agg(data::text, ' '), '') FROM core_audit_log",
    );
    expect(everything.map((r) => r.t).join(' ')).not.toContain(SECRET);
    expect(JSON.stringify(ts.logs)).not.toContain(SECRET);
  });

  it('finds secret fields by path, and refuses one inside a list or a record', () => {
    expect(secretPathsOf(thingSchema)).toEqual(['provider.clientSecret']);
    expect(() => secretPathsOf(z.object({ keys: z.array(secret()) }))).toThrow(
      /keys\[\] must not sit in a list or a record/,
    );
    expect(() =>
      secretPathsOf(
        z.object({ providers: z.record(z.string(), z.object({ key: secret().optional() })) }),
      ),
    ).toThrow(/providers\.\*\.key must not sit in a list or a record/);
  });

  it('refuses secrets without a key, cannot read them with another, and moves them when the key rotates', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    let server = await boot([thingModule(seen), screenModule(out)]);
    expect(out.config!.secretsAvailable).toBe(false);
    expect(await out.config!.setSecret('thing', 'provider.clientSecret', SECRET, by)).toEqual({
      ok: false,
      error: 'secrets_unavailable',
    });
    await server.stop();

    server = await boot([thingModule(seen), screenModule(out)], { secretsKey: KEY });
    await out.config!.setSecret('thing', 'provider.clientSecret', SECRET, by);
    await server.stop();

    // Another key: the secret reads as not set and the screen asks for it again.
    server = await boot([thingModule(seen), screenModule(out)], { secretsKey: OTHER_KEY });
    expect(await seen.ctx!.secrets.get('provider.clientSecret')).toBeUndefined();
    expect((await out.config!.group('thing'))!.secrets[0]).toMatchObject({
      set: true,
      readable: false,
    });
    await server.stop();

    // Rotating: the old key as the previous one; at start the secret moves to the new key.
    server = await boot([thingModule(seen), screenModule(out)], {
      secretsKey: OTHER_KEY,
      secretsKeyPrevious: KEY,
    });
    expect(await seen.ctx!.secrets.get('provider.clientSecret')).toBe(SECRET);
    await server.stop();
    server = await boot([thingModule(seen), screenModule(out)], { secretsKey: OTHER_KEY });
    expect(await seen.ctx!.secrets.get('provider.clientSecret')).toBe(SECRET);

    expect(() => testServer([], { secretsKey: 'too-short' })).toThrow(/32 random bytes/);
  });
});

/** Logs in anyone; the token names the roles. */
const gate = defineModule({
  manifest: { id: 'gate', version: '1.0.0', layer: 'foundation' },
  register(ctx) {
    ctx.auth.setHook({
      authenticate: async (token) => ({ ok: true, accountId: 1, roles: [token] }),
      authenticateHttp: async () => null,
    });
  },
});

/** Connects a game client: the open client, or why it was turned away. */
async function connect(server: Server, token: string, clientBuild = 10) {
  const client = new GameClient();
  try {
    await client.connect({ url: server.wsUrl(), clientBuild, token });
    return client;
  } catch (err) {
    if (err instanceof ConnectionClosedError) return err.reason;
    throw err;
  }
}

/** Why a connection was turned away, or ok; either way it is closed before the next. */
const reasonOf = async (server: Server, token: string, clientBuild?: number) => {
  const r = await connect(server, token, clientBuild);
  if (typeof r !== 'string') r.close();
  await until(() => server.transport.connectionCount === 0, 3000, 'closed');
  return typeof r === 'string' ? r : 'ok';
};

describe('server config in the settings screen (B4.2c)', () => {
  it('starts from the environment and keeps what stays there out of the screen', async () => {
    const out: { config?: ConfigAdmin } = {};
    const key = randomBytes(32).toString('base64');
    await boot([screenModule(out)], { minClientBuild: 3, secretsKey: key });
    const group = (await out.config!.group('server'))!;
    expect(group.defaults).toMatchObject({ minClientBuild: 3, tickRate: 20 });
    // What stays in the environment is in no part of the group: not its value, its
    // defaults, what was saved or its form.
    const fields = Object.keys(shapeOf(group.schema)!);
    for (const part of [
      group.value,
      group.defaults,
      group.saved,
      Object.fromEntries(fields.map((f) => [f, 1])),
    ]) {
      for (const k of [
        'databaseUrl',
        'secretsKey',
        'secretsKeyPrevious',
        'roles',
        'port',
        'host',
        'gameId',
      ]) {
        expect(Object.keys(part)).not.toContain(k);
      }
    }
    const text = JSON.stringify({ ...group, schema: undefined });
    expect(text).not.toContain(key);
    expect(text).not.toContain(TEST_DATABASE_URL);
    expect(group.restart).toContain('trustProxy');
    expect(group.secrets).toEqual([
      { path: 'mail.password', set: false, updatedAt: null, readable: true },
    ]);
  });

  it('applies live fields to new connections at once, audited, and marks the rest for a restart', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([gate, screenModule(out)], { minClientBuild: 3 });
    const config = out.config!;
    expect(await reasonOf(server, 'player', 5)).toBe('ok');

    const saved = await config.save(
      'server',
      {
        minClientBuild: 7,
        maxConnectionsPerAddress: 1,
        tickRate: 30,
        maintenance: { enabled: true, roles: ['tester'] },
      },
      { by, revision: 0 },
    );
    expect(saved).toMatchObject({ ok: true, group: { pending: ['tickRate'] } });
    expect(await reasonOf(server, 'tester', 5)).toBe('client_outdated');
    expect(await reasonOf(server, 'player', 8)).toBe('maintenance');
    const tester = await connect(server, 'tester', 8);
    expect(typeof tester).not.toBe('string');
    expect(await connect(server, 'tester', 8)).toBe('too_many_connections');
    (tester as GameClient).close();
    await until(() => server.transport.connectionCount === 0, 3000, 'closed');
    expect(server.config.tickRate).toBe(20);
    // Stored apart from the environment's values, as the kernel's own row.
    expect((await storedRow(server, 'core'))!.settings).toEqual({
      minClientBuild: 7,
      maxConnectionsPerAddress: 1,
      tickRate: 30,
      maintenance: { enabled: true, roles: ['tester'] },
    });
    const [audit] = await server.db.query<{ actor: string; target: string; data: unknown }>(
      "SELECT actor, target, data FROM core_audit_log WHERE action = 'settings.saved'",
    );
    expect(audit).toEqual({
      actor: by,
      target: 'server',
      data: {
        revision: 1,
        changes: [
          { path: 'minClientBuild', from: 3, to: 7 },
          { path: 'maintenance.enabled', from: false, to: true },
          { path: 'maintenance.roles', from: ['admin', 'gm'], to: ['tester'] },
          { path: 'maxConnectionsPerAddress', from: 64, to: 1 },
          { path: 'tickRate', from: 20, to: 30 },
        ],
        via: 'screen',
      },
    });

    // The maintenance command saves the same switch, so the screen and the server agree.
    expect(await server.executeCommand('server.maintenance', { on: false })).toMatchObject({
      ok: true,
    });
    expect((await config.group('server'))!.value.maintenance).toEqual({
      enabled: false,
      roles: ['tester'],
    });
    await config.save('server', { maxConnectionsPerAddress: 64 }, { by, revision: 2 });
    expect(await reasonOf(server, 'player', 8)).toBe('ok');
    await server.stop();

    // The next start reads what was saved before it builds anything.
    const stored = await readSavedConfig({ databaseUrl: TEST_DATABASE_URL, gameId: 1 });
    current = testServer([screenModule(out)], { minClientBuild: 3 }, stored);
    await current.server.start();
    expect(current.server.config).toMatchObject({ tickRate: 30, minClientBuild: 7 });
    expect((await out.config!.group('server'))!.pending).toEqual([]);
  });

  it('refuses values that would stop the server or do not fit together, and starts anyway from a bad row', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)]);
    const config = out.config!;
    const refused: [Record<string, unknown>, string[]][] = [
      [{ resetClock: { timezone: 'Europe/Berln' } }, ['resetClock.timezone']],
      [{ resetClock: { dailyTime: '9:00' } }, ['resetClock.dailyTime']],
      [{ resetClock: { dailyTime: '24:00' } }, ['resetClock.dailyTime']],
      [{ sessionStaleMs: 5_000 }, ['sessionStaleMs']],
      [{ mail: { mode: 'smtp' } }, ['mail.host', 'mail.from']],
      [
        {
          mail: {
            mode: 'smtp',
            host: 'smtp.example.com',
            from: 'a@example.com',
            user: 'me',
            security: 'none',
          },
        },
        ['mail.security'],
      ],
    ];
    for (const [values, paths] of refused) {
      const r = await config.save('server', values, { by, revision: 0 });
      expect(r.ok ? [] : r.error === 'invalid' ? r.issues.map((i) => i.path) : r.error).toEqual(
        paths,
      );
    }
    expect(
      await config.save(
        'server',
        { resetClock: { timezone: 'Europe/Berlin' } },
        { by, revision: 0 },
      ),
    ).toMatchObject({ ok: true, group: { pending: ['resetClock'] } });
    await server.stop();

    // A row made by hand that would stop the start: the environment's values are used.
    const bad = { resetClock: { timezone: 'Mars/Olympus' }, sessionStaleMs: 1, tickRate: 30 };
    await resetDatabase();
    current = testServer([screenModule(out)], {}, bad);
    await current.server.start();
    await current.server.settings.set('core', bad);
    expect(current.server.config).toMatchObject({
      tickRate: 20,
      resetClock: { timezone: 'UTC' },
      sessionStaleMs: 30_000,
    });
    expect(
      current.logs.find((l) => l.msg === 'the saved server settings do not fit and were not used'),
    ).toMatchObject({ data: { fields: 'resetClock.timezone, sessionStaleMs' } });
    // The screen says so too, and shows the values in use.
    const group = (await out.config!.group('server'))!;
    expect(group.issues.map((i) => i.path)).toEqual(['resetClock.timezone', 'sessionStaleMs']);
    expect(group.value).toMatchObject({ tickRate: 20, resetClock: { timezone: 'UTC' } });
  });

  it('clears an optional field over the environment, such as a burst', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)], {
      defaultRateLimit: { perSecond: 30, burst: 60 },
    });
    const r = await out.config!.save(
      'server',
      { defaultRateLimit: { perSecond: 30, burst: null } },
      { by, revision: 0 },
    );
    expect(r).toMatchObject({ ok: true, changed: ['defaultRateLimit.burst'] });
    expect((await storedRow(server, 'core'))!.settings).toEqual({
      defaultRateLimit: { burst: null },
    });
    const group = (await out.config!.group('server'))!;
    expect(group.value.defaultRateLimit).toEqual({ perSecond: 30 });
    const options = (server.transport as unknown as { options: Record<string, unknown> }).options;
    expect(options.defaultRateLimit).toEqual({ perSecond: 30 });
    await server.stop();
    const stored = await readSavedConfig({ databaseUrl: TEST_DATABASE_URL, gameId: 1 });
    current = testServer([], { defaultRateLimit: { perSecond: 30, burst: 60 } }, stored);
    expect(current.server.config.defaultRateLimit).toEqual({ perSecond: 30 });
  });

  it('reaches the running server within a minute when another process resets it, and says it waits until then', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)]);
    await out.config!.save('server', { minClientBuild: 9 }, { by, revision: 0 });
    const options = (server.transport as unknown as { options: Record<string, unknown> }).options;
    expect(options.minClientBuild).toBe(9);

    // The console is its own process: it builds a server without starting it.
    const console_ = testServer([]);
    await console_.server.prepare();
    expect(await console_.server.executeCommand('settings.reset', { module: 'server' })).toEqual({
      ok: true,
      output: 'settings of server reset',
    });
    await console_.server.stop();

    // Saved, not in use yet: the running server reloads it once a minute.
    expect((await out.config!.group('server'))!.pending).toEqual(['minClientBuild']);
    expect(options.minClientBuild).toBe(9);
    await server.jobs.run('core.reload-settings');
    expect(options.minClientBuild).toBe(0);
    expect((await out.config!.group('server'))!.pending).toEqual([]);
  });

  it('clears the mail password when the mail server it goes to changes', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)], { secretsKey: KEY });
    const config = out.config!;
    await config.setSecret('server', 'mail.password', SECRET, by);
    expect(await config.save('server', { minClientBuild: 2 }, { by, revision: 0 })).toMatchObject({
      ok: true,
      clearedSecrets: [],
    });
    expect(await server.secrets.get('core', 'mail.password')).toBe(SECRET);
    const moved = await config.save(
      'server',
      { mail: { host: 'smtp.elsewhere.example' } },
      { by, revision: 1 },
    );
    expect(moved).toMatchObject({
      ok: true,
      changed: ['mail.host'],
      clearedSecrets: ['mail.password'],
      group: {
        secrets: [{ path: 'mail.password', set: false }],
        boundSecrets: {
          'mail.password': ['mail.host', 'mail.port', 'mail.security', 'mail.user'],
        },
      },
    });
    expect(await server.secrets.get('core', 'mail.password')).toBeUndefined();
    const audit = await server.db.query<{ action: string; data: unknown }>(
      "SELECT action, data FROM core_audit_log WHERE action LIKE 'settings.secret.%' ORDER BY id",
    );
    expect(audit.at(-1)).toEqual({
      action: 'settings.secret.cleared',
      data: { path: 'mail.password', because: ['mail.host'], via: 'screen' },
    });
  });
});

describe('bound secrets and the order of a save', () => {
  it('has cleared the bound secret before the new settings row is written, so no token meets a new address', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)], { secretsKey: KEY });
    await out.config!.setSecret('server', 'mail.password', SECRET, by);
    const write = server.settings.write.bind(server.settings);
    const seen: (string | undefined)[] = [];
    server.settings.write = async (...args: Parameters<typeof write>) => {
      seen.push(await server.secrets.get('core', 'mail.password'));
      return write(...args);
    };
    const moved = await out.config!.save(
      'server',
      { mail: { host: 'smtp.elsewhere.example' } },
      { by, revision: 0 },
    );
    expect(moved).toMatchObject({ ok: true, clearedSecrets: ['mail.password'] });
    expect(seen).toEqual([undefined]);
  });

  it('clears nothing for a stale revision', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)], { secretsKey: KEY });
    await out.config!.save('server', { minClientBuild: 2 }, { by, revision: 0 });
    await out.config!.setSecret('server', 'mail.password', SECRET, by);
    const late = await out.config!.save(
      'server',
      { mail: { host: 'smtp.elsewhere.example' } },
      { by, revision: 0 },
    );
    expect(late).toMatchObject({ ok: false, error: 'conflict' });
    expect(await server.secrets.get('core', 'mail.password')).toBe(SECRET);
  });
});

describe('reset and bound secrets', () => {
  it('clears the mail password when the server settings are reset, so it cannot go to a default host', async () => {
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([screenModule(out)], { secretsKey: KEY });
    await out.config!.save(
      'server',
      { mail: { host: 'smtp.elsewhere.example' } },
      { by, revision: 0 },
    );
    await out.config!.setSecret('server', 'mail.password', SECRET, by);
    expect(await server.secrets.get('core', 'mail.password')).toBe(SECRET);
    expect(await server.executeCommand('settings.reset', { module: 'server' })).toMatchObject({
      ok: true,
    });
    expect(await server.secrets.get('core', 'mail.password')).toBeUndefined();
  });
});

describe('routes that need two-step sign-in (B4.2c)', () => {
  it('answers 403 mfa_required to a session that did not pass it, whatever its roles', async () => {
    const mod = defineModule({
      manifest: { id: 'guarded', version: '1.0.0', layer: 'meta' },
      register(ctx) {
        ctx.auth.setHook({
          authenticate: async () => ({ ok: true }),
          authenticateHttp: async ({ headers }) =>
            headers['x-account']
              ? { accountId: 1, roles: ['admin'], mfa: headers['x-mfa'] === 'yes' }
              : null,
        });
        ctx.http.route({
          method: 'GET',
          path: '/inside',
          permission: 'settings.edit',
          mfa: true,
          handler: () => ({ status: 200, body: { ok: true } }),
        });
      },
    });
    const server = await boot([mod]);
    const get = (headers: Record<string, string>) =>
      fetch(server.url('/api/guarded/inside'), { headers }).then(async (r) => ({
        status: r.status,
        body: (await r.json()) as unknown,
      }));
    expect(await get({})).toEqual({ status: 401, body: { error: 'unauthenticated' } });
    expect(await get({ 'x-account': '1' })).toEqual({
      status: 403,
      body: { error: 'mfa_required' },
    });
    expect(await get({ 'x-account': '1', 'x-mfa': 'yes' })).toEqual({
      status: 200,
      body: { ok: true },
    });
  });
});

describe('settings rows from before the settings screen (B4.2c)', () => {
  it('saves over a row that has no revision yet', async () => {
    const seen: Parameters<typeof thingModule>[0] = {};
    const out: { config?: ConfigAdmin } = {};
    const server = await boot([thingModule(seen), screenModule(out)]);
    await server.db.query(
      `INSERT INTO core_module_settings (game_id, module_id, settings, revision)
       VALUES (1, 'thing', '{"speed": 4}', 0)`,
    );
    const group = (await out.config!.group('thing'))!;
    expect(group).toMatchObject({ revision: 0, value: { speed: 4 } });
    expect(await out.config!.save('thing', { speed: 6 }, { by, revision: 0 })).toMatchObject({
      ok: true,
      group: { revision: 1, value: { speed: 6 } },
    });
    expect(await out.config!.save('thing', { speed: 7 }, { by, revision: 0 })).toMatchObject({
      ok: false,
      error: 'conflict',
    });
  });
});
