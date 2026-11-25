import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, defineEvent, z, type ModuleDefinition } from '@mmorpg/sdk';
import { ModuleLoadError } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let current: TestServer | undefined;

beforeEach(async () => {
  await resetDatabase();
});

afterEach(async () => {
  await current?.server.stop();
  current = undefined;
});

async function boot(modules: ModuleDefinition[] = [], config = {}) {
  current = testServer(modules, config);
  await current.server.start();
  return current.server;
}

describe('kernel', () => {
  it('boots with zero modules and passes a health check', async () => {
    const server = await boot();
    const res = await fetch(server.url('/healthz'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'ok',
      db: 'ok',
      modules: [],
      contentVersion: 0,
    });
    server.runTick();
    expect(await (await fetch(server.url('/metrics'))).text()).toMatch(/core_tick_ms_count 1/);
  });

  it('fails fast with an error naming the missing dependency', async () => {
    const combat = defineModule({
      manifest: {
        id: 'combat',
        version: '1.0.0',
        layer: 'gameplay',
        requires: { characters: '^1.0.0' },
      },
    });
    current = testServer([combat]);
    const err = await current.server.start().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModuleLoadError);
    expect((err as ModuleLoadError).missing).toBe('characters');
  });

  it('stops a module from reaching another module it did not declare', async () => {
    const other = defineModule({
      manifest: { id: 'other', version: '1.0.0', layer: 'foundation' },
    });
    let error: unknown;
    const sneaky = defineModule({
      manifest: { id: 'sneaky', version: '1.0.0', layer: 'gameplay' },
      register: (ctx) => {
        try {
          ctx.modules.api('other');
        } catch (e) {
          error = e;
        }
      },
    });
    await boot([other, sneaky]);
    expect(String(error)).toMatch(/without declaring it/);
  });
});

describe('optional dependencies', () => {
  const greeter = defineModule({
    manifest: { id: 'greeter', version: '1.0.0', layer: 'foundation' },
    api: () => ({ greet: (name: string) => `hello ${name}` }),
  });
  const results: string[] = [];
  const caller = defineModule({
    manifest: {
      id: 'caller',
      version: '1.0.0',
      layer: 'gameplay',
      optional: { greeter: '^1.0.0' },
    },
    start: (ctx) => {
      const api = ctx.modules.api<{ greet(n: string): string }>('greeter');
      results.push(api ? api.greet('world') : 'greeter disabled, degraded');
    },
  });

  it('uses the API when the dependency is enabled and degrades when disabled', async () => {
    results.length = 0;
    await boot([greeter, caller]);
    await current!.server.stop();
    await boot([caller]);
    expect(results).toEqual(['hello world', 'greeter disabled, degraded']);
  });
});

describe('hot reload', () => {
  const counted = defineEvent<number>('counter.counted');
  const counter = (
    version: string,
    stateVersion = 0,
    extra: Partial<ModuleDefinition['manifest']> = {},
  ) => {
    let count = 0;
    return defineModule<object, number>({
      manifest: { id: 'counter', version, layer: 'gameplay', stateVersion, ...extra },
      register: (ctx) => {
        ctx.commands.register({
          name: 'counter.add',
          description: 'add one',
          params: z.object({}),
          run: () => `${++count}`,
        });
        ctx.scheduler.addSystem({
          name: 'counter.tick',
          phase: 'simulate',
          run: () => ctx.events.emit(counted, count),
        });
      },
      serialize: () => count,
      restore: (_ctx, state) => {
        count = state;
      },
    });
  };

  it('keeps state across a reload when the state version is unchanged', async () => {
    const server = await boot([counter('1.0.0')]);
    await server.executeCommand('counter.add', {});
    await server.executeCommand('counter.add', {});
    await server.reloadModule('counter', counter('1.0.1'));
    expect(await server.executeCommand('counter.add', {})).toEqual({ ok: true, output: '3' });
    // Old registrations are gone: exactly one tick system runs.
    const seen: number[] = [];
    server.events.on('test', counted.name, (n) => void seen.push(n as number));
    server.runTick();
    expect(seen).toEqual([3]);
    const res = await fetch(server.url('/healthz'));
    expect(((await res.json()) as { modules: string[] }).modules).toEqual(['counter']);
  });

  it('rebuilds instead of restoring when the state version changes', async () => {
    const server = await boot([counter('1.0.0')]);
    await server.executeCommand('counter.add', {});
    await server.reloadModule('counter', counter('2.0.0', 1));
    expect(await server.executeCommand('counter.add', {})).toEqual({ ok: true, output: '1' });
  });

  it('refuses to hot-reload a module that requires a restart', async () => {
    const server = await boot([counter('1.0.0', 0, { requiresRestart: true })]);
    await expect(server.reloadModule('counter', counter('1.0.1'))).rejects.toThrow(
      /requires a server restart/,
    );
  });
});

describe('third-party module through the SDK only', () => {
  // Imports nothing but @mmorpg/sdk (design 2.9.6 acceptance).
  const weather = defineModule({
    manifest: {
      id: 'weather-plus',
      version: '0.1.0',
      layer: 'gameplay',
      tables: ['weather_plus_log'],
    },
    register(ctx) {
      ctx.db.registerMigrations([
        {
          id: '0001',
          sql: 'CREATE TABLE weather_plus_log (id serial PRIMARY KEY, what text NOT NULL)',
        },
      ]);
      ctx.effects.registerEffect({
        type: 'weather-plus.lightning',
        params: z.object({ power: z.number() }),
        apply: async (_c, p) => {
          await ctx.db.query('INSERT INTO weather_plus_log (what) VALUES ($1)', [
            `lightning ${p.power}`,
          ]);
        },
      });
      ctx.conditions.register({
        name: 'weather-plus.stormy',
        params: z.object({}),
        check: () => true,
      });
      ctx.expressions.registerFunction({
        name: 'weather_plus.gust',
        params: ['number'],
        returns: 'number',
        impl: (a) => (a[0] as number) * 2,
      });
      ctx.expressions.defineContext({
        name: 'weather-plus.strength',
        returns: 'number',
        variables: { base: 'number' },
      });
      ctx.commands.register({
        name: 'weather-plus.strike',
        description: 'Strike lightning',
        permission: 'gm.weather',
        params: z.object({ power: z.number() }),
        run: async (p) => {
          await ctx.effects.run([{ type: 'weather-plus.lightning', params: p }], {
            source: null,
            target: null,
          });
          return 'struck';
        },
      });
      ctx.http.route({
        method: 'GET',
        path: '/log',
        handler: async () => ({
          status: 200,
          body: await ctx.db.query('SELECT what FROM weather_plus_log'),
        }),
      });
      ctx.strings.register({ 'weather-plus.storm': 'A storm rolls in over {map}.' });
    },
  });

  it('registers an effect, a condition, a formula, a GM command, a route and strings', async () => {
    const server = await boot([weather]);
    expect(server.conditions.evaluate({ condition: 'weather-plus.stormy' }, null, {})).toBe(true);
    expect(
      server.expressions
        .compile('weather_plus.gust(base) + 1', 'weather-plus.strength')
        .evaluate({ variables: { base: 5 } }),
    ).toBe(11);
    expect(
      await server.executeCommand(
        'weather-plus.strike',
        { power: 3 },
        { kind: 'gm', id: 'gm1', roles: ['player'] },
      ),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await server.executeCommand(
        'weather-plus.strike',
        { power: 3 },
        { kind: 'gm', id: 'gm1', roles: ['gm'] },
      ),
    ).toEqual({
      ok: true,
      output: 'struck',
    });
    const res = await fetch(server.url('/api/weather-plus/log'));
    expect(await res.json()).toEqual([{ what: 'lightning 3' }]);
    expect(server.strings.t('weather-plus.storm', { map: 'Ellinia' })).toBe(
      'A storm rolls in over Ellinia.',
    );
    const audit = await server.db.query<{ action: string; target: string }>(
      'SELECT action, target FROM core_audit_log',
    );
    expect(audit).toEqual([{ action: 'command', target: 'weather-plus.strike' }]);
  });
});

describe('boot failures', () => {
  it('undoes everything that started when a module fails to start', async () => {
    const stopped: string[] = [];
    const first = defineModule({
      manifest: { id: 'first', version: '1.0.0', layer: 'foundation' },
      stop: () => void stopped.push('first'),
    });
    const broken = defineModule({
      manifest: {
        id: 'broken',
        version: '1.0.0',
        layer: 'gameplay',
        requires: { first: '^1.0.0' },
      },
      start: () => {
        throw new Error('cannot start');
      },
    });
    current = testServer([first, broken]);
    await expect(current.server.start()).rejects.toThrow('cannot start');
    expect(stopped).toEqual(['first']);
    expect(current.server.isRunning()).toBe(false);
    await current.server.stop(); // a second stop is a no-op
    await expect(current.server.start()).rejects.toThrow(/only be started once/);
  });
});

describe('strings for clients (B2.19b)', () => {
  type Answer = { locale: string; locales: string[]; strings: Record<string, string> };
  const ask = async (server: Awaited<ReturnType<typeof boot>>, locale: string) =>
    (await (await fetch(server.url(`/api/strings/${locale}`))).json()) as Answer;

  it('answers in the locale asked for, one of its language, or the default', async () => {
    const server = await boot();
    // English only: every ask gets English, and the settings window offers only it.
    expect(await ask(server, 'en-US')).toMatchObject({ locale: 'en', locales: ['en'] });
    await server.strings.setTranslation('core.settings.title', 'fr', 'Réglages');
    await server.strings.setTranslation('core.settings.title', 'pt-BR', 'Configurações');
    // Translated but not allowed for players yet: still only English (B2.19c).
    expect(await ask(server, 'fr')).toMatchObject({ locale: 'en', locales: ['en'] });
    server.strings.setPlayerLocales(['fr', 'pt-BR']);

    const fr = await ask(server, 'fr');
    expect(fr.locale).toBe('fr');
    expect(fr.locales).toEqual(['en', 'fr', 'pt-BR']);
    expect(fr.strings['core.settings.title']).toBe('Réglages');
    // A key with no French falls back to the default locale's text.
    expect(fr.strings['core.settings.close']).toBe('Close');
    // A browser's language with a region, another case, or only the language part.
    expect((await ask(server, 'fr-CA')).locale).toBe('fr');
    expect((await ask(server, 'PT-br')).locale).toBe('pt-BR');
    expect((await ask(server, 'pt')).strings['core.settings.title']).toBe('Configurações');
    // A locale the game does not have (or made up) gets the default, said as such.
    const xx = await ask(server, 'xx');
    expect(xx.locale).toBe('en');
    expect(xx.strings['core.settings.title']).toBe('Settings');
    // `default` is the game's default language, whatever else players may pick (B2.19c):
    // what a client asks for until its player picks a language.
    expect(await ask(server, 'default')).toMatchObject({
      locale: 'en',
      locales: ['en', 'fr', 'pt-BR'],
    });
    expect((await ask(server, 'default')).strings['core.settings.title']).toBe('Settings');
  });
});

describe('standard events (D8)', () => {
  it('lets a module listen to an event another module emits, with no dependency between them', async () => {
    const { standardEvents, coreEvents } = await import('@mmorpg/sdk');
    const kills: number[] = [];
    const spaces: string[] = [];
    const fighter = defineModule({
      manifest: { id: 'fighter', version: '1.0.0', layer: 'gameplay' },
      register(ctx) {
        ctx.commands.register({
          name: 'fighter.kill',
          description: 'kill a mob',
          params: z.object({ mobId: z.number() }),
          run: ({ mobId }) => {
            const space = ctx.spaces.create('arena');
            ctx.events.emit(standardEvents.entityKilled, {
              spaceId: space.id,
              target: 1,
              killer: 2,
              contributors: [{ entity: 2, damage: 50 }],
              mobId,
            });
            ctx.spaces.destroy(space.id);
          },
        });
      },
    });
    const tally = defineModule({
      manifest: { id: 'tally', version: '1.0.0', layer: 'social' },
      register(ctx) {
        ctx.events.on(standardEvents.entityKilled, (e) => void kills.push(e.mobId ?? -1));
        ctx.events.on(coreEvents.spaceCreated, (e) => void spaces.push(`+${e.kind}`));
        ctx.events.on(coreEvents.spaceDestroyed, (e) => void spaces.push(`-${e.kind}`));
      },
    });
    const server = await boot([fighter, tally]);
    await server.executeCommand('fighter.kill', { mobId: 100100 });
    expect(kills).toEqual([100100]);
    expect(spaces).toEqual(['+arena', '-arena']);
  });
});

describe('HTTP authentication and route permissions (D17)', () => {
  const routes = defineModule({
    manifest: { id: 'tools', version: '1.0.0', layer: 'meta' },
    register(ctx) {
      ctx.http.route({
        method: 'GET',
        path: '/ping',
        handler: () => ({ status: 200, body: 'pong' }),
      });
      ctx.http.route({
        method: 'GET',
        path: '/me',
        access: 'signed-in',
        handler: (req) => ({ status: 200, body: { accountId: req.session!.accountId } }),
      });
      ctx.http.route({
        method: 'POST',
        path: '/publish',
        permission: 'content.publish',
        handler: () => ({ status: 200, body: { published: true } }),
      });
    },
  });
  // Stands in for accounts: the account id and roles come from test headers.
  const gate = defineModule({
    manifest: { id: 'gate', version: '1.0.0', layer: 'foundation' },
    register(ctx) {
      ctx.auth.setHook({
        authenticate: async () => ({ ok: true }),
        authenticateHttp: async ({ headers }) => {
          const id = headers['x-account'];
          if (typeof id !== 'string') return null;
          const roles = headers['x-roles'];
          return {
            accountId: Number(id),
            roles: typeof roles === 'string' ? roles.split(',') : [],
          };
        },
      });
    },
  });
  const call = (
    server: Awaited<ReturnType<typeof boot>>,
    method: string,
    path: string,
    headers = {},
  ) => fetch(server.url(`/api/tools${path}`), { method, headers });

  it('serves public routes to anyone and checks sessions and permissions on the others', async () => {
    const server = await boot([gate, routes], { roles: { designer: ['content.publish'] } });
    expect((await call(server, 'GET', '/ping')).status).toBe(200);
    expect((await call(server, 'GET', '/me')).status).toBe(401);
    const me = await call(server, 'GET', '/me', { 'x-account': '5' });
    expect(await me.json()).toEqual({ accountId: 5 });
    expect((await call(server, 'POST', '/publish')).status).toBe(401);
    const forbidden = await call(server, 'POST', '/publish', {
      'x-account': '5',
      'x-roles': 'player',
    });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: 'forbidden', permission: 'content.publish' });
    expect(
      (await call(server, 'POST', '/publish', { 'x-account': '5', 'x-roles': 'designer' })).status,
    ).toBe(200);
  });

  it('treats every request as anonymous when no module provides authentication', async () => {
    const server = await boot([routes]);
    expect((await call(server, 'GET', '/ping')).status).toBe(200);
    expect((await call(server, 'POST', '/publish', { 'x-account': '5' })).status).toBe(401);
  });
});

describe('audit anonymize (B3.2b, design 2.26.7)', () => {
  type Entry = { actor: string; action: string; target: string | null; data: unknown };
  const entries = (server: Awaited<ReturnType<typeof boot>>) =>
    server.db.query<Entry>('SELECT actor, action, target, data FROM core_audit_log ORDER BY id');

  it('replaces whole values only, in the entries about the person, and keeps the JSON valid', async () => {
    const server = await boot();
    // The purged account 7 had a character 12 named True, once called Account, and 123.
    await server.audit.write({
      actor: 'account:7',
      action: 'characters.restore',
      target: 'character:12',
      data: { name: 'True', accountId: 7, byPlayer: true, reason: null, slot: 123 },
    });
    await server.audit.write({
      actor: 'item',
      action: 'characters.rename',
      target: 'character:12',
      data: { from: 'Account', to: 'TRUE', note: 'True story', list: ['123', 123, false] },
    });
    // A GM command's parameters name it too.
    await server.audit.write({
      actor: 'gm:1',
      action: 'command',
      target: 'characters.rename',
      data: { params: { id: 12, name: 'Account' } },
    });
    // Another player's entries: their character is now called Account, and 123 is an id.
    await server.audit.write({
      actor: 'account:8',
      action: 'characters.rename',
      target: 'character:123',
      data: { from: 'Bodo', to: 'Account', Account: 'key' },
    });
    await server.audit.write({ actor: 'account:123', action: 'x', target: 'account:123' });

    const about = ['character:12', 'account:7'];
    expect(await server.audit.anonymize(['True', 'Account', '123', ' '], about)).toBe(3);
    expect(await entries(server)).toEqual([
      {
        actor: 'account:7',
        action: 'characters.restore',
        target: 'character:12',
        data: { name: '[deleted]', accountId: 7, byPlayer: true, reason: null, slot: 123 },
      },
      {
        actor: 'item',
        action: 'characters.rename',
        target: 'character:12',
        data: {
          from: '[deleted]',
          to: '[deleted]',
          note: 'True story',
          list: ['[deleted]', 123, false],
        },
      },
      {
        actor: 'gm:1',
        action: 'command',
        target: 'characters.rename',
        data: { params: { id: 12, name: '[deleted]' } },
      },
      {
        actor: 'account:8',
        action: 'characters.rename',
        target: 'character:123',
        data: { from: 'Bodo', to: 'Account', Account: 'key' },
      },
      { actor: 'account:123', action: 'x', target: 'account:123', data: null },
    ]);
    // A second run finds nothing left; no refs means nothing to do.
    expect(await server.audit.anonymize(['True', 'Account', '123'], about)).toBe(0);
    expect(await server.audit.anonymize(['Bodo'], [])).toBe(0);
  });

  it('replaces an email everywhere, as a whole value, and as the author of content', async () => {
    const server = await boot();
    await server.audit.write({
      actor: 'ann@example.com',
      action: 'x',
      target: 'Ann@Example.com',
      data: { to: 'jo.ann@example.com', cc: ['ann@example.com.au', 'ANN@example.com'] },
    });
    await server.audit.write({ actor: 'system', action: 'y', data: { who: 'jo-ann@example.com' } });
    await server.db.query(
      `INSERT INTO core_content_audit (game_id, content_type, row_key, action, author)
       VALUES (1, 't', 'k', 'save', 'ann@example.com'), (1, 't', 'k', 'save', 'jo.ann@example.com')`,
    );
    await server.db.query(
      "INSERT INTO core_content_versions (game_id, author) VALUES (1, 'Ann@example.com')",
    );

    expect(await server.audit.anonymize(['ann@example.com'])).toBe(1);
    expect((await entries(server)).map((e) => [e.actor, e.target, e.data])).toEqual([
      [
        '[deleted]',
        '[deleted]',
        { to: 'jo.ann@example.com', cc: ['ann@example.com.au', '[deleted]'] },
      ],
      ['system', null, { who: 'jo-ann@example.com' }],
    ]);
    const authors = await server.db.query<{ author: string }>(
      `SELECT author FROM core_content_audit UNION ALL
       SELECT author FROM core_content_versions WHERE game_id = 1 ORDER BY author`,
    );
    expect(authors.map((a) => a.author).sort()).toEqual([
      '[deleted]',
      '[deleted]',
      'jo.ann@example.com',
    ]);
  });
});
