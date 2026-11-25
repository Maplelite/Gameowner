import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { coreEvents, defineModule, MapGrid, type ConnectionFlag } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import combat, { basicAttack, weaponTypes } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import security, { type Flag, type SecurityApi } from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let api: SecurityApi;
const attacks = { handled: 0 };
/** Every flag event, as the gateway and modules send them. */
const flagEvents: ConnectionFlag[] = [];

/** Counts the attacks that reach the game, and reaches the module APIs. */
const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'meta',
    optional: {
      security: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      sessions: '^0.1.0',
    },
  },
  register(c) {
    c.protocol.on(basicAttack, () => void attacks.handled++);
    c.events.on(coreEvents.connectionFlagged, (f) => void flagEvents.push(f));
  },
  start(c) {
    api = c.modules.api<SecurityApi>('security')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  attacks.handled = 0;
  flagEvents.length = 0;
  ts = testServer([accounts, characters, world, movement, sessions, combat, security, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 50 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({ key: 'bare_hands', hands: 0, damage_max: '3', attack_ms: 500 }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

const tick = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** Polls the stored flags (they are written after the event, off the tick). */
async function flagsUntil(cond: (f: Flag[]) => boolean, what: string): Promise<Flag[]> {
  const start = Date.now();
  for (;;) {
    const flags = await api.flags({ status: 'all' });
    if (cond(flags)) return flags;
    if (Date.now() - start > 3000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A console command's text. */
const command = async (name: string, params: unknown) =>
  ((await ts.server.executeCommand(name, params)) as { output?: string }).output ?? '';

const get = (path: string, cookie: string) =>
  fetch(ts.server.url(`/api/security${path}`), { headers: { cookie } });

/** A signed-in player with a character; `connect` opens a game client for it. */
async function player(email: string, device?: string) {
  const cookie = await signUp(ts, email, { device });
  const post = (path: string, body: unknown) =>
    fetch(ts.server.url(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    }).then((r) => r.json() as Promise<Record<string, unknown>>);
  const { character } = (await post('/api/characters', { name: email.split('@')[0] })) as {
    character: { id: number };
  };
  const accountId = (
    (await (await fetch(ts.server.url('/api/accounts/me'), { headers: { cookie } })).json()) as {
      accountId: number;
    }
  ).accountId;
  const connect = async (enter = true) => {
    const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
    const client = new GameClient();
    let entered = false;
    let closed = '';
    client.on(enteredWorld, () => (entered = true));
    client.onClose((r) => (closed = r));
    client.register(enterWorld, basicAttack);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    if (enter) {
      client.send(enterWorld, { characterId: character.id });
      client.flush();
      await tick(() => entered, 'entered');
    }
    return { client, closed: () => closed };
  };
  return { cookie, accountId, characterId: character.id, connect };
}

describe('security (B3.1b)', () => {
  it('a scripted client that floods actions is slowed and flagged, and staff can see it', async () => {
    const eve = await player('eve@example.com');
    const a = await eve.connect();
    // A script sends 25 attacks in one frame: the 15 of the message's burst reach the game;
    // ten are dropped and flag the connection.
    for (let i = 0; i < 25; i++) a.client.send(basicAttack, { tick: 0, facing: 3 });
    a.client.flush();
    await tick(() => attacks.handled === 15, 'the attacks that fit');
    let flags = await flagsUntil((f) => f.length === 1, 'the flag');
    expect(flags[0]).toMatchObject({
      kind: 'core.flood',
      subject: `account:${eve.accountId}`,
      accountId: eve.accountId,
      characterId: eve.characterId,
      address: '127.0.0.1',
      count: 1,
      status: 'open',
      detail: { score: 10, counts: { 'rate limit on combat.attack': 10 } },
    });
    expect(flags[0]!.deviceId).toMatch(/^[0-9a-f]{32}$/);
    expect(a.closed()).toBe('');

    // It keeps flooding: the gateway flags it again (at 10 once more if the score faded
    // below it, and at 20) and closes it. Those flags come inside flagEverySeconds, so they
    // are held and written once, on close: one row counting every flag, each once.
    for (let i = 0; i < 100; i++) a.client.send(basicAttack, { tick: 0, facing: 3 });
    a.client.flush();
    await until(() => a.closed() !== '', 3000, 'the disconnect');
    expect(a.closed()).toBe('protocol_violation');
    flags = await flagsUntil((f) => f[0]?.detail.disconnected === true, 'the closing flag');
    expect(flags).toHaveLength(1);
    expect(new Set(flagEvents.map((f) => f.kind))).toEqual(new Set(['core.flood']));
    expect(flagEvents.at(-1)!.detail.disconnected).toBe(true);
    await api.flushHeld();
    await new Promise((r) => setTimeout(r, 50));
    flags = await api.flags({ status: 'all' });
    const count = flags[0]!.count;
    expect(count).toBe(flagEvents.length);
    expect(attacks.handled).toBe(15);

    // Staff read it on the console and through the API; players cannot.
    const listed = await command('security.flags', {});
    expect(listed).toContain(`core.flood account ${eve.accountId}`);
    expect(listed).toContain(`x${count}`);
    expect((await get('/flags', eve.cookie)).status).toBe(403);
    const gm = await player('staff@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'staff@example.com', role: 'gm' });
    const res = await get('/flags', gm.cookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { flags: Flag[] }).flags).toMatchObject([
      { kind: 'core.flood', accountId: eve.accountId, count },
    ]);
    // A flag is not a ban: the player plays again.
    const back = await eve.connect();
    expect(back.closed()).toBe('');
    back.client.close();
  });

  it('counts repeats on one open flag, closes it on review, and audits both', async () => {
    await ts.server.settings.set('security', { flagEverySeconds: 0 });
    const flag = {
      connectionId: 'c1',
      accountId: 42,
      characterId: 7,
      remoteAddress: '198.51.100.4',
      deviceId: null,
      kind: 'skills.early-casts',
      detail: { count: 20 },
    };
    await api.flagged(flag);
    await api.flagged({ ...flag, detail: { count: 40 } });
    let [f] = await api.flags();
    expect(f).toMatchObject({ count: 2, detail: { count: 40 }, status: 'open' });
    expect(await command('security.review', { id: f!.id, status: 'dismissed', note: 'lag' })).toBe(
      `flag #${f!.id} dismissed`,
    );
    expect(await api.flags()).toEqual([]);
    [f] = await api.flags({ status: 'dismissed' });
    expect(f).toMatchObject({ status: 'dismissed', reviewedBy: 'console', note: 'lag' });
    // The next one opens a new flag.
    await api.flagged(flag);
    expect((await api.flags())[0]).toMatchObject({ count: 1 });
    expect((await api.flags())[0]!.id).not.toBe(f!.id);
    // Anonymous connections are kept by address.
    await api.flagged({ ...flag, accountId: null, characterId: null });
    expect((await api.flags({ kind: 'skills.early-casts' })).map((x) => x.subject).sort()).toEqual([
      'account:42',
      'address:198.51.100.4',
    ]);
    const audit = await withClient(
      async (c) =>
        (
          await c.query(
            "SELECT action FROM core_audit_log WHERE action LIKE 'security.%' ORDER BY id",
          )
        ).rows,
    );
    expect(audit.map((r) => r.action)).toEqual([
      'security.flag',
      'security.review',
      'security.flag',
      'security.flag',
    ]);
  });

  it('lists accounts that share a device or a network for GMs, flags them, and never blocks them', async () => {
    await ts.server.settings.set('security', { networkAccounts: 3 });
    const device = 'one-family-computer-device-cookie';
    const ana = await player('ana@example.com', device);
    const bo = await player('bodo@example.com', device);
    const cy = await player('cyra@example.com');
    // Signing in is enough: none of them has connected to the game yet. Each account is
    // flagged when it comes to a device or network that enough accounts used.
    let flags = await flagsUntil((f) => f.length === 2, 'the sign-in flags');
    expect(flags.map((f) => [f.kind, f.accountId]).sort()).toEqual([
      ['security.shared-device', bo.accountId],
      ['security.shared-network', cy.accountId],
    ]);
    expect(ts.server.transport.connectionCount).toBe(0);
    const shared = await api.shared();
    expect(shared.map((s) => [s.kind, s.accounts])).toEqual(
      expect.arrayContaining([
        ['device', [ana.accountId, bo.accountId]],
        ['network', [ana.accountId, bo.accountId, cy.accountId]],
      ]),
    );
    expect(shared.find((s) => s.kind === 'network')!.value).toBe('127.0.0.1');
    // The device is the one the game connection carries too.
    expect(flags.find((f) => f.kind === 'security.shared-device')!.deviceId).toBe(
      shared.find((s) => s.kind === 'device')!.value,
    );
    // By account, and on the console.
    expect((await api.shared({ accountId: cy.accountId })).map((s) => s.kind)).toEqual(['network']);
    expect(await command('security.shared', {})).toContain(
      `accounts ${ana.accountId}, ${bo.accountId}`,
    );

    // Game connections count as well: now every one of them is flagged.
    const a = await ana.connect(false);
    const b = await bo.connect(false);
    const c = await cy.connect(false);
    flags = await flagsUntil((f) => f.length === 5, 'the connection flags');
    expect(flags.map((f) => [f.kind, f.accountId]).sort()).toEqual(
      [
        ['security.shared-device', ana.accountId],
        ['security.shared-device', bo.accountId],
        ['security.shared-network', ana.accountId],
        ['security.shared-network', bo.accountId],
        ['security.shared-network', cy.accountId],
      ].sort(),
    );
    expect((await api.shared()).find((s) => s.kind === 'device')!.value).toBe(
      flags.find((f) => f.kind === 'security.shared-device')!.deviceId,
    );
    // Listed, not punished: all three are still connected.
    for (let i = 0; i < 3; i++) ts.server.runTick();
    expect([a.closed(), b.closed(), c.closed()]).toEqual(['', '', '']);
    expect(ts.server.transport.connectionCount).toBe(3);
  });

  it('flags a connection in play for longSessionHours, once', async () => {
    // Every flag is written at once here, so a second one would show in the count.
    await ts.server.settings.set('security', { longSessionHours: 0.000001, flagEverySeconds: 0 });
    const pat = await player('pat@example.com');
    const sam = await player('sam@example.com');
    const playing = await pat.connect();
    const choosing = await sam.connect(false);
    await new Promise((r) => setTimeout(r, 10));
    api.checkLongSessions();
    api.checkLongSessions();
    // Flag events are sent at once: one, for the player in the world, none for character select.
    expect(flagEvents).toEqual([
      expect.objectContaining({
        kind: 'security.long-session',
        accountId: pat.accountId,
        characterId: pat.characterId,
      }),
    ]);
    const flags = await flagsUntil((f) => f.length === 1, 'the flag');
    await new Promise((r) => setTimeout(r, 50));
    expect(await api.flags({ status: 'all' })).toEqual([
      expect.objectContaining({
        kind: 'security.long-session',
        accountId: pat.accountId,
        characterId: pat.characterId,
        count: 1,
      }),
    ]);
    expect(flags).toHaveLength(1);
    playing.client.close();
    choosing.client.close();
  });

  it('keeps the flags of a connection that never finished its handshake, and forgets it', async () => {
    await ts.server.settings.set('security', { flagEverySeconds: 0.2 });
    // No hello, only text frames: flagged at 10, flagged again and closed at 20.
    const socket = new WebSocket(ts.server.wsUrl());
    let closed = false;
    socket.addEventListener('close', () => (closed = true));
    await new Promise((r) => socket.addEventListener('open', r));
    for (let i = 0; i < 25; i++) socket.send('flood');
    await until(() => closed, 3000, 'the disconnect');
    expect(flagEvents.map((f) => [f.kind, f.accountId, f.detail.disconnected])).toEqual([
      ['core.violations', null, undefined],
      ['core.violations', null, true],
    ]);
    // There is no closed event for it; once the window passes the held flag is written.
    await new Promise((r) => setTimeout(r, 250));
    await api.flushHeld();
    const [flag] = await flagsUntil((f) => f[0]?.count === 2, 'the held flag');
    expect(flag).toMatchObject({
      kind: 'core.violations',
      subject: 'address:127.0.0.1',
      accountId: null,
      count: 2,
      detail: { disconnected: true },
    });
    // At least 20 (the score fades a little between frames).
    expect(flag!.detail.counts).toEqual({ 'text frame': expect.any(Number) });
    expect((flag!.detail.counts as Record<string, number>)['text frame']).toBeGreaterThanOrEqual(
      20,
    );
    expect((api as unknown as { held: Map<string, unknown> }).held.size).toBe(0);
  });

  it('purges old logins and closed flags, and keeps open ones', async () => {
    const flag = {
      accountId: 1,
      characterId: null,
      remoteAddress: '198.51.100.4',
      deviceId: null,
      kind: 'core.flood',
      detail: {},
    };
    const open = await api.record(flag);
    const closed = await api.record({ ...flag, kind: 'core.violations' });
    await api.review(closed.id, 'reviewed', 'gm');
    await withClient(async (c) => {
      await c.query(
        `INSERT INTO security_logins (kind, value, account_id, last_at)
         VALUES ('network', '198.51.100.4', 1, now() - interval '200 days'),
                ('network', '198.51.100.5', 1, now())`,
      );
      await c.query("UPDATE security_flags SET last_at = now() - interval '200 days'");
    });
    await api.purge();
    expect((await api.flags({ status: 'all' })).map((f) => f.id)).toEqual([open.id]);
    const left = await withClient(
      async (c) => (await c.query('SELECT value FROM security_logins')).rows,
    );
    expect(left.map((r) => r.value)).toEqual(['198.51.100.5']);
  });
});
