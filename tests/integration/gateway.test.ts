import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectionClosedError, GameClient } from '@mmorpg/client-core';
import { configFromEnv, type ServerConfigInput } from '@mmorpg/core';
import {
  c,
  coreEvents,
  defineMessage,
  defineModule,
  Limiter,
  type ConnectionFlag,
} from '@mmorpg/sdk';
import { encodeFrame, encodeValue } from '@mmorpg/shared';
import { clientAddress } from '../../packages/core/src/net/transport.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { until } from '../support/wait.js';

let ts: TestServer | undefined;
const clients: GameClient[] = [];
const flags: ConnectionFlag[] = [];
const closed: { connectionId: string; reason: string }[] = [];
const handled = { act: 0, other: 0 };

const act = defineMessage('probe.act', c.object({ n: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 10, burst: 10 },
});
/** No limit of its own: the gateway's default applies. */
const other = defineMessage('probe.other', c.object({ n: c.u32 }), { direction: 'client' });

/** A game module stand-in: two client messages, and what the gateway tells modules. */
const probe = defineModule({
  manifest: { id: 'probe', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.protocol.register(act);
    ctx.protocol.register(other);
    ctx.protocol.on(act, () => void handled.act++);
    ctx.protocol.on(other, () => void handled.other++);
    ctx.events.on(coreEvents.connectionFlagged, (f) => void flags.push(f));
    ctx.events.on(coreEvents.connectionClosed, (e) => void closed.push(e));
    ctx.http.route({
      method: 'GET',
      path: '/ip',
      handler: (req) => ({ status: 200, body: { ip: req.ip } }),
    });
    ctx.http.route({
      method: 'POST',
      path: '/limited',
      rateLimit: { perSecond: 0.001, burst: 2 },
      handler: (req) => ({ status: 200, body: { ok: true, signedIn: req.session !== null } }),
    });
    ctx.http.route({
      method: 'POST',
      path: '/mine',
      access: 'signed-in',
      rateLimit: { perSecond: 0.001, burst: 2 },
      handler: () => ({ status: 200, body: { ok: true } }),
    });
  },
});

/** Every token signs in as the account it names: `7` is account 7. */
const auth = defineModule({
  manifest: { id: 'auth', version: '1.0.0', layer: 'foundation' },
  register(ctx) {
    ctx.auth.setHook({
      authenticate: async (token) => ({ ok: true, accountId: Number(token), roles: [] }),
      authenticateHttp: async (req) => {
        const id = req.headers['x-account'];
        return typeof id === 'string' ? { accountId: Number(id), roles: [] } : null;
      },
    });
  },
});

beforeEach(async () => {
  await resetDatabase();
  flags.length = 0;
  closed.length = 0;
  handled.act = 0;
  handled.other = 0;
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await ts?.server.stop();
  ts = undefined;
});

async function boot(config: Partial<ServerConfigInput> = {}) {
  ts = testServer([auth, probe], config);
  await ts.server.start();
  return ts.server;
}

async function connect(token = '1') {
  const client = new GameClient();
  clients.push(client);
  client.register(act, other);
  await client.connect({ url: ts!.server.wsUrl(), clientBuild: 1, token });
  const raw = (client as unknown as { transport: { send(d: Uint8Array): void } }).transport;
  const ids = new Map(client.welcome!.messages.map((m) => [m.name, m.id]));
  /** Sends `n` messages of one type in a single frame, as a scripted flooder would. */
  const flood = (name: 'probe.act' | 'probe.other', n: number) =>
    raw.send(
      encodeFrame(
        Array.from({ length: n }, (_, i) => ({
          typeId: ids.get(name)!,
          payload: encodeValue(act.codec, { n: i }),
        })),
      ),
    );
  let reason = '';
  client.onClose((r) => {
    reason = r;
  });
  return { client, flood, reason: () => reason };
}

/** Runs ticks until queued messages reach their handlers. */
const drain = async (cond: () => boolean, what: string) =>
  until(
    () => {
      ts!.server.runTick();
      return cond();
    },
    3000,
    what,
  );

describe('gateway flood protection (B3.1b)', () => {
  it('slows a flooding client to the limit, flags it, then disconnects it', async () => {
    const server = await boot({ violationDecayPerSecond: 0 });
    const a = await connect('7');
    // A scripted burst: ten fit the bucket, the rest are dropped, each one a violation.
    a.flood('probe.act', 25);
    await drain(() => handled.act === 10, 'the first ten');
    expect(server.metrics.value('core_rate_limited')).toBe(15);
    expect(a.reason()).toBe('');
    // Flagged for staff when the score reached 10; still connected.
    expect(flags).toEqual([
      expect.objectContaining({
        kind: 'core.flood',
        accountId: 7,
        remoteAddress: '127.0.0.1',
        detail: { score: 10, violations: 10, counts: { 'rate limit on probe.act': 10 } },
      }),
    ]);
    // It keeps going: at a score of 20 it is flagged again and closed.
    a.flood('probe.act', 100);
    await until(() => a.reason() !== '', 3000, 'the disconnect');
    expect(a.reason()).toBe('protocol_violation');
    expect(server.metrics.value('core_rate_limited')).toBe(20);
    expect(flags.map((f) => f.kind)).toEqual(['core.flood', 'core.flood']);
    expect(flags[1]!.detail).toMatchObject({ score: 20, disconnected: true });
    server.runTick();
    expect(handled.act).toBe(10);
    // Modules hear why the connection closed.
    await until(() => closed.length === 1, 3000, 'the closed event');
    expect(closed[0]!.reason).toBe('protocol_violation');
  });

  it('gives each connection one budget over all its message types', async () => {
    await boot({ connectionRateLimit: { perSecond: 0.001, burst: 12 }, maxViolations: 100 });
    const a = await connect();
    a.flood('probe.act', 8);
    a.flood('probe.other', 8);
    await drain(() => handled.act + handled.other === 12, 'the budget');
    expect([handled.act, handled.other]).toEqual([8, 4]);
  });

  it('lets violations fade, so an honest lag burst is not punished', async () => {
    const config = {
      defaultRateLimit: { perSecond: 0.001, burst: 1 },
      flagViolations: 5,
      maxViolations: 10,
    };
    await boot({ ...config, violationDecayPerSecond: 100 });
    const a = await connect();
    a.flood('probe.other', 9); // one in, eight over: a score of 8
    await new Promise((r) => setTimeout(r, 150));
    a.flood('probe.other', 9);
    await drain(() => (ts!.server.metrics.value('core_rate_limited') ?? 0) === 17, 'drops');
    expect(a.reason()).toBe('');
    // Flagged once in each burst, never closed.
    expect(flags.map((f) => f.kind)).toEqual(['core.flood', 'core.flood']);
    await ts!.server.stop();

    // Without decay the same traffic closes the connection.
    flags.length = 0;
    await boot({ ...config, violationDecayPerSecond: 0 });
    const b = await connect();
    b.flood('probe.other', 9);
    await new Promise((r) => setTimeout(r, 150));
    b.flood('probe.other', 9);
    await until(() => b.reason() !== '', 3000, 'the disconnect');
    expect(b.reason()).toBe('protocol_violation');
  });

  it("keeps an account's score across reconnects", async () => {
    await boot({
      defaultRateLimit: { perSecond: 0.001, burst: 1 },
      violationDecayPerSecond: 0,
      flagViolations: 100,
    });
    const a = await connect('7');
    a.flood('probe.other', 16); // a score of 15 of 20
    await drain(() => handled.other === 1, 'the first');
    a.client.close();
    await until(() => closed.length === 1, 3000, 'closed');
    // Account 7 comes back with 15; five more close it. Account 8 starts clean.
    const again = await connect('7');
    const fresh = await connect('8');
    again.flood('probe.other', 6);
    fresh.flood('probe.other', 6);
    await until(() => again.reason() !== '', 3000, 'the disconnect');
    expect(again.reason()).toBe('protocol_violation');
    // A closed connection's queued messages are dropped; account 8's one arrives.
    await drain(() => handled.other === 2, 'the others');
    expect(fresh.reason()).toBe('');
  });

  it("shares an account's score between its connections open at once", async () => {
    await boot({
      defaultRateLimit: { perSecond: 0.001, burst: 1 },
      violationDecayPerSecond: 0,
      flagViolations: 100,
    });
    // Both open before either floods: a second connection does not start clean.
    const a = await connect('7');
    const b = await connect('7');
    a.flood('probe.other', 16); // one in, a score of 15 of 20
    await drain(() => handled.other === 1, 'the first');
    b.flood('probe.other', 6); // one in, five more: 20
    await until(() => b.reason() !== '', 3000, 'the disconnect');
    expect(b.reason()).toBe('protocol_violation');
    expect(a.reason()).toBe('');
    // A third one, opened while the first is still open, starts at 20 too.
    const c = await connect('7');
    c.flood('probe.other', 2);
    await until(() => c.reason() !== '', 3000, 'the third disconnect');
    expect(c.reason()).toBe('protocol_violation');
    // Once every connection of the account has closed, the score is still kept.
    a.client.close();
    await until(() => ts!.server.transport.connectionCount === 0, 3000, 'all closed');
    const d = await connect('7');
    d.flood('probe.other', 2);
    await until(() => d.reason() !== '', 3000, 'the fourth disconnect');
    expect(d.reason()).toBe('protocol_violation');
  });

  it('turns away too many new or open connections from one address before the handshake', async () => {
    await boot({ connectRateLimit: { perSecond: 0.001, burst: 3 } });
    for (let i = 0; i < 3; i++) await connect();
    const err = await connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectionClosedError);
    expect((err as ConnectionClosedError).reason).toBe('too_many_connections');
    expect(ts!.server.metrics.value('core_connections_refused')).toBe(1);
    await ts!.server.stop();

    await boot({ maxConnectionsPerAddress: 2 });
    const first = await connect();
    await connect();
    expect(((await connect().catch((e: unknown) => e)) as ConnectionClosedError).reason).toBe(
      'too_many_connections',
    );
    // Once one closes, there is room again.
    first.client.close();
    await until(() => ts!.server.transport.connectionCount === 1, 3000, 'closed');
    await connect();
  });

  it('trusts X-Forwarded-For only through configured proxies', async () => {
    expect(clientAddress('::ffff:10.0.0.2', '203.0.113.9', 0)).toBe('10.0.0.2');
    expect(clientAddress('10.0.0.2', '203.0.113.9', 1)).toBe('203.0.113.9');
    // Two proxies: the client is two hops back; a forged entry further back is ignored.
    expect(clientAddress('10.0.0.2', '6.6.6.6, 203.0.113.9, 10.0.0.1', 2)).toBe('203.0.113.9');
    expect(clientAddress('10.0.0.2', undefined, 1)).toBe('10.0.0.2');

    const ip = async () =>
      (
        (await (
          await fetch(ts!.server.url('/api/probe/ip'), {
            headers: { 'x-forwarded-for': '203.0.113.9' },
          })
        ).json()) as { ip: string }
      ).ip;
    await boot();
    expect(await ip()).toBe('127.0.0.1');
    await ts!.server.stop();
    await boot({ trustProxy: 1 });
    expect(await ip()).toBe('203.0.113.9');
  });
});

describe('HTTP rate limits (B3.1b)', () => {
  const post = (path: string, account?: number) =>
    fetch(ts!.server.url(`/api/probe${path}`), {
      method: 'POST',
      headers: account === undefined ? {} : { 'x-account': String(account) },
    });

  it('answers 429 with a wait once a public route is over its limit, per address whatever the cookies', async () => {
    await boot();
    expect((await post('/limited')).status).toBe(200);
    expect((await post('/limited', 5)).status).toBe(200);
    const refused = await post('/limited');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await refused.json()).toEqual({
      error: 'rate_limited',
      messageKey: 'core.http.rate_limited',
    });
    // Another account's session from the same address gets no fresh budget.
    expect((await post('/limited', 6)).status).toBe(429);
  });

  it('counts a signed-in route per account, and tries without a session per address', async () => {
    await boot();
    expect((await post('/mine', 5)).status).toBe(200);
    expect((await post('/mine', 5)).status).toBe(200);
    expect((await post('/mine', 5)).status).toBe(429);
    expect((await post('/mine', 6)).status).toBe(200);
    // Made-up or missing sessions get 401 at first, then 429: they cannot flood.
    expect((await post('/mine')).status).toBe(401);
    expect((await post('/mine')).status).toBe(401);
    expect((await post('/mine')).status).toBe(429);
    // A real account is not held back by them.
    expect((await post('/mine', 7)).status).toBe(200);
  });

  it('reads every gateway and route limit from the environment', () => {
    const config = configFromEnv({
      MAX_VIOLATIONS: '40',
      FLAG_VIOLATIONS: '15',
      VIOLATION_DECAY_PER_SECOND: '1',
      MAX_CONNECTIONS_PER_ADDRESS: '400',
      DEFAULT_RATE_LIMIT: '{"perSecond":20,"burst":40}',
      CONNECTION_RATE_LIMIT: '{"perSecond":200}',
      CONNECT_RATE_LIMIT: '{"perSecond":50,"burst":400}',
      ROUTE_RATE_LIMITS: '{"POST /api/accounts/register":{"perSecond":1,"burst":50}}',
    });
    expect(config).toMatchObject({
      maxViolations: 40,
      flagViolations: 15,
      violationDecayPerSecond: 1,
      maxConnectionsPerAddress: 400,
      defaultRateLimit: { perSecond: 20, burst: 40 },
      connectionRateLimit: { perSecond: 200 },
      connectRateLimit: { perSecond: 50, burst: 400 },
      routeRateLimits: { 'POST /api/accounts/register': { perSecond: 1, burst: 50 } },
    });
    // Unset, the defaults hold.
    expect(configFromEnv({})).toMatchObject({ maxViolations: 20, maxConnectionsPerAddress: 64 });
    expect(() => configFromEnv({ MAX_VIOLATIONS: 'many' })).toThrow('MAX_VIOLATIONS');
  });

  it('lets the server config replace a route limit', async () => {
    await boot({ routeRateLimits: { 'POST /api/probe/limited': { perSecond: 0.001, burst: 4 } } });
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push((await post('/limited')).status);
    expect(answers).toEqual([200, 200, 200, 200, 429]);
  });
});

describe('Limiter', () => {
  it('allows at most N per T for each key and forgets refilled keys', () => {
    let now = 0;
    const limiter = new Limiter({ perSecond: 1, burst: 2 }, () => now);
    expect([limiter.take('a'), limiter.take('a'), limiter.take('a')]).toEqual([true, true, false]);
    expect(limiter.take('b')).toBe(true);
    expect(limiter.waitMs('a')).toBe(1000);
    now = 1000;
    expect(limiter.take('a')).toBe(true);
    now = 10_000;
    limiter.sweep();
    expect(limiter.size).toBe(0);
  });
});
