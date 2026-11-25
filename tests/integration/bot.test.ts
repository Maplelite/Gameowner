import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectionClosedError, GameClient } from '@mmorpg/client-core';
import { decodeFrame, encodeFrame, type CodecType } from '@mmorpg/shared';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { until } from '../support/wait.js';
import { SPEED, walkerInput, walkerModule, walkerState } from '../fixtures/walker.js';

type State = CodecType<typeof walkerState.codec>;

let ts: TestServer;
const clients: GameClient[] = [];

beforeEach(async () => {
  await resetDatabase();
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

/**
 * Waits until the server holds a client message for the next tick's input phase, so ticks
 * run by hand all see it (a fixed sleep is too short on a loaded machine).
 */
const queued = () =>
  until(
    () => (ts.server.transport as unknown as { inbox: unknown[] }).inbox.length > 0,
    3000,
    'the input to arrive',
  );

async function bot(clientBuild = 1) {
  const client = new GameClient();
  clients.push(client);
  let last: State | undefined;
  client.on(walkerState, (s) => {
    last = s;
  });
  await client.connect({ url: ts.server.wsUrl(), clientBuild });
  return { client, state: () => last };
}

describe('headless client-core bot', () => {
  it('connects, moves, and sees another player through interest management', async () => {
    ts = testServer([walkerModule]);
    await ts.server.start();
    const a = await bot();
    expect(a.client.welcome?.tickRate).toBe(20);
    expect(a.client.welcome?.messages.map((m) => m.name)).toEqual(['walker.input', 'walker.state']);
    const b = await bot();

    a.client.send(walkerInput, { seq: 1, moveX: 1, moveY: 0 });
    a.client.flush();
    await until(() => ts.server.transport.connectionCount === 2);
    // Ticks run by hand: wait for the input to arrive, then simulate 20 ticks (one second).
    await queued();
    for (let i = 0; i < 20; i++) ts.server.runTick();

    await until(() => a.state()?.ackSeq === 1, 3000, 'input ack');
    const me = a.state()!.entities.find((e) => e.id === a.state()!.you)!;
    expect(me.x).toBeCloseTo(100 + SPEED, 0);
    expect(me.y).toBe(100);
    // b sees a at the same position.
    await until(() => (b.state()?.entities.length ?? 0) === 2, 3000, 'b to see a');
    expect(b.state()!.entities.find((e) => e.id === a.state()!.you)?.x).toBeCloseTo(100 + SPEED, 0);
  });

  it('clamps oversized input on the server', async () => {
    ts = testServer([walkerModule]);
    await ts.server.start();
    const a = await bot();
    a.client.send(walkerInput, { seq: 9, moveX: 50, moveY: 0 });
    a.client.flush();
    await queued();
    for (let i = 0; i < 20; i++) ts.server.runTick();
    await until(() => a.state()?.ackSeq === 9);
    expect(a.state()!.entities[0]!.x).toBeCloseTo(100 + SPEED, 0);
  });

  it('refuses clients older than the minimum build with a reason code', async () => {
    ts = testServer([walkerModule], { minClientBuild: 5 });
    await ts.server.start();
    const err = await bot(4).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectionClosedError);
    expect((err as ConnectionClosedError).reason).toBe('client_outdated');
  });

  it('disconnects a client that keeps sending invalid traffic', async () => {
    // No fading: five violations make five, however far apart the frames arrive.
    ts = testServer([walkerModule], { maxViolations: 5, violationDecayPerSecond: 0 });
    await ts.server.start();
    const a = await bot();
    let closed = '';
    a.client.onClose((reason) => {
      closed = reason;
    });
    const raw = (a.client as unknown as { transport: { send(d: Uint8Array): void } }).transport;
    for (let i = 0; i < 5; i++) raw.send(new Uint8Array([7, 7, 7]));
    await until(() => closed !== '', 3000, 'disconnect');
    expect(closed).toBe('protocol_violation');
  });

  it('rate-limits a message type per connection', async () => {
    ts = testServer([walkerModule], { maxViolations: 1000 });
    await ts.server.start();
    const a = await bot();
    const id = a.client.welcome!.messages.find((m) => m.name === 'walker.input')!.id;
    const raw = (a.client as unknown as { transport: { send(d: Uint8Array): void } }).transport;
    const payload = new Uint8Array(12);
    raw.send(encodeFrame(Array.from({ length: 100 }, () => ({ typeId: id, payload }))));
    await until(
      () => (ts.server.metrics.value('core_rate_limited') ?? 0) >= 60,
      3000,
      'rate limiting',
    );
    expect(ts.server.metrics.value('core_rate_limited')).toBe(60);
  });

  it('tells connected clients why on graceful shutdown', async () => {
    ts = testServer([walkerModule]);
    await ts.server.start();
    const a = await bot();
    let closed = '';
    a.client.onClose((reason) => {
      closed = reason;
    });
    await ts.server.stop('shutdown');
    await until(() => closed !== '', 3000, 'disconnect');
    expect(closed).toBe('shutdown');
    expect(a.client.disconnectReason?.messageKey).toBe('core.disconnect.shutdown');
  });
});

describe('transport ordering and checks', () => {
  it('keeps frames in order while the handshake waits on a slow auth hook', async () => {
    const { defineModule } = await import('@mmorpg/sdk');
    const slowAuth = defineModule({
      manifest: { id: 'slow-auth', version: '0.1.0', layer: 'foundation' },
      register: (ctx) =>
        ctx.auth.setHook({
          authenticate: async () => {
            await new Promise((r) => setTimeout(r, 100));
            return { ok: true, accountId: 7, roles: ['player'] };
          },
        }),
    });
    ts = testServer([slowAuth, walkerModule]);
    await ts.server.start();
    const { encodeValue, coreCodecs, CoreMessageId, PROTOCOL_VERSION } =
      await import('@mmorpg/shared');
    const ws = new WebSocket(ts.server.wsUrl());
    ws.binaryType = 'arraybuffer';
    const closed = new Promise<number>((r) => ws.addEventListener('close', (e) => r(e.code)));
    await new Promise((r) => ws.addEventListener('open', r));
    const hello = encodeValue(coreCodecs.hello, {
      protocolVersion: PROTOCOL_VERSION,
      clientBuild: 1,
      contentVersion: 0,
      token: 't',
    });
    ws.send(encodeFrame([{ typeId: CoreMessageId.hello, payload: hello }]));
    // Sent before the welcome arrives: must wait for the handshake, not kill the connection.
    ws.send(
      encodeFrame([
        { typeId: CoreMessageId.ping, payload: encodeValue(coreCodecs.ping, { t: 1 }) },
      ]),
    );
    const got: number[] = [];
    ws.addEventListener('message', (e) => {
      for (const m of decodeFrame(new Uint8Array(e.data as ArrayBuffer))) got.push(m.typeId);
    });
    await until(() => got.includes(CoreMessageId.pong), 3000, 'pong');
    expect(got.indexOf(CoreMessageId.welcome)).toBeLessThan(got.indexOf(CoreMessageId.pong));
    ws.close();
    expect(await closed).toBe(1005);
  });

  it('uses the default message key when the auth hook refuses without one', async () => {
    const { defineModule } = await import('@mmorpg/sdk');
    const deny = defineModule({
      manifest: { id: 'deny', version: '0.1.0', layer: 'foundation' },
      register: (ctx) => ctx.auth.setHook({ authenticate: async () => ({ ok: false }) }),
    });
    ts = testServer([deny]);
    await ts.server.start();
    const err = await bot().catch((e: unknown) => e);
    expect(err).toMatchObject({ reason: 'auth_failed', messageKey: 'core.disconnect.auth_failed' });
  });

  it('refuses to send a client-to-server message from the server', async () => {
    ts = testServer([walkerModule]);
    await ts.server.start();
    await bot();
    const conn = ts.server.transport.connectionsApi().list()[0]!;
    expect(() => conn.send(walkerInput, { seq: 1, moveX: 0, moveY: 0 })).toThrow(
      /client-to-server/,
    );
  });
});
