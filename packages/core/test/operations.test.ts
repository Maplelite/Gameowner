import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ConnectionClosedError, GameClient } from '@mmorpg/client-core';
import {
  CoreMessageId,
  coreCodecs,
  encodeFrame,
  encodeValue,
  PROTOCOL_VERSION,
} from '@mmorpg/shared';
import { coreEvents, defineModule } from '@mmorpg/sdk';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
const runs = { fx: 0, ai: 0, simulate: 0 };
/** Why each connection closed, as the session layer hears it. */
const closed: string[] = [];
const silences: number[] = [];

/** Logs in anyone; the token names the roles ('gm', or anything for a player). */
const gate = defineModule({
  manifest: { id: 'gate', version: '1.0.0', layer: 'foundation' },
  register(ctx) {
    ctx.auth.setHook({
      authenticate: async (token) => ({
        ok: true,
        accountId: 1,
        roles: token === 'gm' ? ['gm'] : [],
      }),
      authenticateHttp: async () => null,
    });
    ctx.events.on(coreEvents.connectionClosed, ({ reason, silentMs }) => {
      closed.push(reason);
      silences.push(silentMs ?? -1);
    });
    // Work of three kinds: effects and AI may be shed, simulation never.
    ctx.scheduler.addSystem({
      name: 'gate.fx',
      phase: 'post-simulate',
      shed: 'fx',
      run: () => void runs.fx++,
    });
    ctx.scheduler.addSystem({
      name: 'gate.ai',
      phase: 'simulate',
      shed: 'ai',
      run: () => void runs.ai++,
    });
    ctx.scheduler.addSystem({
      name: 'gate.sim',
      phase: 'simulate',
      run: () => void runs.simulate++,
    });
  },
});

beforeEach(async () => {
  await resetDatabase();
  runs.fx = runs.ai = runs.simulate = 0;
  closed.length = 0;
  silences.length = 0;
});

afterEach(async () => {
  await ts.server.stop();
});

async function login(token: string): Promise<string> {
  const client = new GameClient();
  try {
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
    client.close();
    return 'ok';
  } catch (err) {
    if (err instanceof ConnectionClosedError) return err.reason;
    throw err;
  }
}

describe('maintenance mode (2.26.3)', () => {
  it('lets only the configured roles log in, and can be switched by a GM command', async () => {
    ts = testServer([gate], { maintenance: { enabled: true, roles: ['gm'] } });
    await ts.server.start();
    expect(await login('player')).toBe('maintenance');
    expect(await login('gm')).toBe('ok');
    const gm = { kind: 'console' as const, id: 'gm', roles: [] };
    expect(await ts.server.commands.execute('server.maintenance', { on: false }, gm)).toEqual({
      ok: true,
      output: 'maintenance mode off',
    });
    expect(await login('player')).toBe('ok');
    await ts.server.commands.execute('server.maintenance', { on: true }, gm);
    expect(await login('player')).toBe('maintenance');
  });
});

describe('tick overload (2.26.3)', () => {
  it('sheds work in order and pauses logins under sustained overload, then recovers', async () => {
    ts = testServer([gate], { overload: { tickMs: 100, seconds: 1, shedOrder: ['fx', 'ai'] } });
    await ts.server.start();
    const scheduler = ts.server.scheduler;
    let tickMs = 150;
    scheduler.measure = () => tickMs;
    let t = 0;
    const ticks = (n: number) => {
      for (let i = 0; i < n; i++) scheduler.runTick((t += 50));
    };
    // Under a second of slow ticks: nothing is shed yet.
    ticks(19);
    expect(scheduler.overloaded).toBe(false);
    expect(runs.fx).toBe(19);
    // A second of overload: logins pause and effects stop; AI and simulation go on.
    ticks(2);
    expect(scheduler.overloaded).toBe(true);
    expect(scheduler.shed).toEqual(['fx']);
    expect(await login('player')).toBe('server_busy');
    const fx = runs.fx;
    ticks(10);
    expect(runs.fx).toBe(fx);
    expect(runs.ai).toBe(31);
    // Another second: AI is shed too. Simulation never is.
    ticks(10);
    expect(scheduler.shed).toEqual(['fx', 'ai']);
    const ai = runs.ai;
    ticks(5);
    expect(runs.ai).toBe(ai);
    expect(runs.simulate).toBe(46);
    // Fast ticks for a second: everything runs again and logins reopen.
    tickMs = 10;
    ticks(21);
    expect(scheduler.overloaded).toBe(false);
    ticks(1);
    expect(runs.fx).toBe(fx + 1);
    expect(await login('player')).toBe('ok');
  });
});

/** A raw client that says hello, then stops reading: a phone whose signal went. */
async function deadClient(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const hello = encodeValue(coreCodecs.hello, {
    protocolVersion: PROTOCOL_VERSION,
    clientBuild: 1,
    contentVersion: 0,
    token: 'player',
  });
  ws.send(encodeFrame([{ typeId: CoreMessageId.hello, payload: hello }]));
  await new Promise<void>((resolve) => ws.once('message', () => resolve()));
  // It neither sends nor answers the closing handshake from now on.
  (ws as unknown as { _socket: { pause(): void } })._socket.pause();
  return ws;
}

describe('dropped and outdated clients (B3.10b)', () => {
  it('drops a connection that sends nothing for the timeout, without waiting for its close', async () => {
    ts = testServer([gate], { connectionTimeoutMs: 300 });
    await ts.server.start();
    const dead = await deadClient(ts.server.wsUrl());
    expect(ts.server.transport.connectionCount).toBe(1);
    const at = Date.now();
    // The sweep runs every second; a closing handshake that never comes would take 30 s.
    await until(() => closed.length === 1, 3000, 'dropped');
    expect(Date.now() - at).toBeLessThan(2500);
    expect(closed).toEqual(['timed_out']);
    // Sessions count that silence toward the combat logout time.
    expect(silences[0]).toBeGreaterThan(300);
    expect(ts.server.transport.connectionCount).toBe(0);
    dead.terminate();
  });

  it('keeps a client that pings while it has nothing else to send, and never drops with 0', async () => {
    ts = testServer([gate], { connectionTimeoutMs: 300 });
    await ts.server.start();
    const client = new GameClient();
    await client.connect({
      url: ts.server.wsUrl(),
      clientBuild: 1,
      token: 'player',
      keepAliveMs: 100,
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(client.connected).toBe(true);
    expect(closed).toEqual([]);
    client.close();
    await ts.server.stop();

    ts = testServer([gate], { connectionTimeoutMs: 0 });
    await ts.server.start();
    const dead = await deadClient(ts.server.wsUrl());
    ts.server.transport.dropSilent(Date.now() + 3_600_000);
    expect(ts.server.transport.connectionCount).toBe(1);
    dead.terminate();
  });

  it('notices a silent server itself, and its close listeners hear it once, at once', async () => {
    ts = testServer([gate], { connectionTimeoutMs: 0 });
    await ts.server.start();
    const client = new GameClient();
    const heard: string[] = [];
    client.onClose((r) => void heard.push(r));
    // No pings either: nothing makes the server answer, as on a dead link.
    await client.connect({
      url: ts.server.wsUrl(),
      clientBuild: 1,
      token: 'player',
      keepAliveMs: 0,
      silenceMs: 200,
    });
    await until(() => heard.length > 0, 3000, 'silence noticed');
    await new Promise((r) => setTimeout(r, 300));
    expect(heard).toEqual(['timed_out']);
    expect(client.silent).toBe(true);
  });

  it('tells connected clients about a publish, and about a raised oldest build', async () => {
    ts = testServer([gate]);
    await ts.server.start();
    const client = new GameClient();
    const updates: { contentVersion: number; minClientBuild: number }[] = [];
    client.onUpdate((u) => void updates.push(u));
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: 'player' });
    const published = await ts.server.content.publish({ author: 'test' });
    await until(() => updates.length === 1, 3000, 'content update');
    expect(updates[0]).toEqual({ contentVersion: published.versionId, minClientBuild: 0 });

    // The settings screen raises the oldest build: told at once, and older clients are refused.
    const group = (await ts.server.configAdmin.group('server'))!;
    const saved = await ts.server.configAdmin.save(
      'server',
      { minClientBuild: 2 },
      { by: 'test', revision: group.revision },
    );
    expect(saved.ok).toBe(true);
    await until(() => updates.length === 2, 3000, 'build update');
    expect(updates[1]).toEqual({ contentVersion: published.versionId, minClientBuild: 2 });
    expect(await login('player')).toBe('client_outdated');
    // A change elsewhere in the settings tells no one.
    const again = (await ts.server.configAdmin.group('server'))!;
    await ts.server.configAdmin.save(
      'server',
      { minClientBuild: 2, handshakeTimeoutMs: 9000 },
      { by: 'test', revision: again.revision },
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(updates).toHaveLength(2);
    client.close();
  });
});
