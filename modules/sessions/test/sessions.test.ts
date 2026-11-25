import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, standardEvents, z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits, type CharactersApi } from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, {
  enteredWorld,
  enterRefused,
  enterWorld,
  resumeWorld,
  type SessionsApi,
} from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let api: SessionsApi;
let worldApi: WorldApi;
let moveApi: MovementApi;
let chars: CharactersApi;
const fighting = new Set<number>();
const events: { name: string; payload: unknown }[] = [];

/** Stands in for combat: the in-combat condition, and listens to world events. */
const combat = defineModule({
  manifest: {
    id: 'combat-stand-in',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { sessions: '^0.1.0', characters: '^0.1.0', movement: '^0.1.0' },
  },
  register(ctx) {
    ctx.conditions.register({
      name: 'combat.in-combat',
      params: z.unknown(),
      check: (_e, _p, c) => fighting.has(c.data?.characterId as number),
    });
    ctx.events.on(
      standardEvents.characterEnteredWorld,
      (p) => void events.push({ name: 'entered', payload: p }),
    );
    ctx.events.on(
      standardEvents.characterLeftWorld,
      (p) => void events.push({ name: 'left', payload: p }),
    );
  },
  start(ctx) {
    api = ctx.modules.api<SessionsApi>('sessions')!;
    chars = ctx.modules.api<CharactersApi>('characters')!;
    worldApi = ctx.modules.api('core-world' as never) as WorldApi;
    moveApi = ctx.modules.api<MovementApi>('movement')!;
  },
});
// The stand-in reaches core-world through sessions' dependencies only in tests.
(combat.manifest as { requires: Record<string, string> }).requires['core-world'] = '^0.1.0';

beforeEach(async () => {
  await resetDatabase();
  fighting.clear();
  events.length = 0;
  ts = testServer([accounts, characters, world, movement, sessions, combat]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    maps,
    maps.schema.parse({ id: 1, width: 20, height: 20, spawn_x: 64, spawn_y: 64 }),
    a,
  );
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

/** Signs up, creates a character and returns a way to get game tickets for the account. */
async function player(email: string, name: string, device?: string) {
  const cookie = await signUp(ts, email, { device });
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const characterId = ((await res.json()) as { character: { id: number } }).character.id;
  const ticket = async () => {
    const r = await fetch(ts.server.url('/api/accounts/ticket'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
    });
    return ((await r.json()) as { ticket: string }).ticket;
  };
  return { characterId, ticket };
}

type Entered = {
  characterId: number;
  entity: number;
  mapId: number;
  x: number;
  y: number;
  resumeToken: string;
};

/** A connected game client that records what the sessions module tells it. */
async function connect(ticket: string) {
  const client = new GameClient();
  let entered: Entered | undefined;
  let refused: { reason: string } | undefined;
  let closedWith: string | undefined;
  client.on(enteredWorld, (m) => (entered = m));
  client.on(enterRefused, (m) => (refused = m));
  client.register(enterWorld, resumeWorld);
  client.onClose((reason) => (closedWith = reason));
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  return {
    client,
    entered: () => entered,
    refused: () => refused,
    closed: () => closedWith,
    send(characterId: number) {
      client.send(enterWorld, { characterId });
      client.flush();
    },
    resume(token: string) {
      client.send(resumeWorld, { token });
      client.flush();
    },
  };
}

/** Runs ticks so queued messages reach their handlers. */
async function settle(cond: () => boolean, what: string) {
  await until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );
}

/**
 * Waits for the character to have left (`times` times in all): the event comes after the
 * save. The presence goes as the leave starts, so it does not tell that the leave is done.
 */
const left = (characterId: number, reason: string, times = 1) =>
  settle(
    () =>
      events.filter(
        (e) =>
          e.name === 'left' &&
          (e.payload as { characterId: number; reason: string }).characterId === characterId &&
          (e.payload as { reason: string }).reason === reason,
      ).length >= times,
    `left (${reason})`,
  );

const row = (id: number) =>
  withClient(
    async (c) => (await c.query('SELECT map_id, x, y FROM characters WHERE id = $1', [id])).rows[0],
  );

describe('entering and leaving the world', () => {
  it('places a character on its map, and saves it and releases it on disconnect', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    expect(a.entered()).toMatchObject({ characterId: p.characterId, mapId: 1, x: 100, y: 100 });
    const entity = a.entered()!.entity;
    expect(worldApi.position(entity)).toMatchObject({ x: 100, y: 100 });
    expect(await ts.server.sessions.isLive(p.characterId)).toBe(true);
    expect(events[0]).toMatchObject({ name: 'entered', payload: { characterId: p.characterId } });

    moveApi.teleport(entity, 300, 260);
    a.client.close();
    await left(p.characterId, 'disconnect');
    expect(await row(p.characterId)).toEqual({ map_id: 1, x: 300, y: 260 });
    expect(chars.stats.ifLoaded(p.characterId)).toBeUndefined();
    expect(await ts.server.sessions.isLive(p.characterId)).toBe(false);
    expect(worldApi.spaceOf(entity)).toBeUndefined();
    expect(events.at(-1)).toEqual({
      name: 'left',
      payload: { characterId: p.characterId, reason: 'disconnect' },
    });
  });

  it("refuses another account's character and a second character on one connection", async () => {
    const p = await player('ana@example.com', 'Anika');
    const q = await player('bo@example.com', 'Bowen');
    const a = await connect(await p.ticket());
    a.send(q.characterId);
    await settle(() => a.refused() !== undefined, 'refused');
    expect(a.refused()).toMatchObject({ reason: 'not_found' });
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    a.send(p.characterId);
    await settle(() => a.refused()?.reason === 'already_in_world', 'refused twice');
    a.client.close();
  });

  it('resumes with the token inside the grace window, and not after', async () => {
    await ts.server.settings.set('sessions', { reconnectGraceSeconds: 0.5 });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const token = a.entered()!.resumeToken;
    a.client.close();
    await left(p.characterId, 'disconnect');

    const b = await connect(await p.ticket());
    b.resume(token);
    await settle(() => b.entered() !== undefined, 'resumed');
    expect(b.entered()!.characterId).toBe(p.characterId);
    const second = b.entered()!.resumeToken;
    expect(second).not.toBe(token);
    b.client.close();
    await settle(() => api.presence(p.characterId) === undefined, 'left again');
    await new Promise((r) => setTimeout(r, 600));
    const c = await connect(await p.ticket());
    c.resume(second);
    await settle(() => c.refused() !== undefined, 'expired');
    expect(c.refused()).toEqual({ reason: 'bad_token', messageKey: 'sessions.bad_token' });
    c.client.close();
  });

  it('plays one character per device: another account entering there ends the first (B3.1b)', async () => {
    const device = 'one-shared-browser-device-cookie';
    const p = await player('ana@example.com', 'Anika', device);
    const q = await player('bo@example.com', 'Bowen', device);
    const r = await player('cy@example.com', 'Cyra');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    const c = await connect(await r.ticket());
    c.send(r.characterId);
    await settle(() => a.entered() !== undefined && c.entered() !== undefined, 'both in');
    fighting.add(p.characterId);
    const b = await connect(await q.ticket());
    b.send(q.characterId);
    await settle(() => b.entered() !== undefined, 'the second account in');
    await until(() => a.closed() !== undefined, 3000, 'the first closed');
    expect(a.closed()).toBe('one_per_device');
    expect(a.client.disconnectReason?.messageKey).toBe('sessions.one_per_device');
    // It leaves as any dropped client does: in combat it stays for the combat logout.
    await settle(() => api.presence(p.characterId)?.connected === false, 'dropped');
    expect(events.filter((e) => e.name === 'left')).toEqual([]);
    // A player on another device plays on.
    expect(c.closed()).toBeUndefined();
    b.client.close();
    c.client.close();
  });

  it('ends nothing on the device when the new entry is refused (B3.1b)', async () => {
    const device = 'one-shared-browser-device-cookie';
    const p = await player('ana@example.com', 'Anika', device);
    const q = await player('bo@example.com', 'Bowen', device);
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'the first in');
    // The second account's character is on a map that no longer exists.
    await withClient((c) =>
      c.query('UPDATE characters SET map_id = 999 WHERE id = $1', [q.characterId]),
    );
    const b = await connect(await q.ticket());
    b.send(q.characterId);
    await settle(() => b.refused() !== undefined, 'refused');
    expect(b.refused()).toMatchObject({ reason: 'no_map' });
    for (let i = 0; i < 5; i++) ts.server.runTick();
    await new Promise((r) => setTimeout(r, 50));
    expect(a.closed()).toBeUndefined();
    expect(api.presence(p.characterId)).toMatchObject({ connected: true });
    a.client.close();
    b.client.close();
  });

  it('lets only one of two entries at once from one device in (B3.1b)', async () => {
    const device = 'one-shared-browser-device-cookie';
    const p = await player('ana@example.com', 'Anika', device);
    const q = await player('bo@example.com', 'Bowen', device);
    const a = await connect(await p.ticket());
    const b = await connect(await q.ticket());
    // Both picks reach the server before a tick, so their handlers run together.
    a.send(p.characterId);
    b.send(q.characterId);
    const inbox = (ts.server.transport as unknown as { inbox: unknown[] }).inbox;
    await until(() => inbox.length === 2, 3000, 'both picks queued');
    await settle(
      () => [a, b].some((x) => x.entered()) && [a, b].some((x) => x.refused()),
      'one in, one refused',
    );
    const [inside, outside] = a.entered() ? [a, b] : [b, a];
    expect(outside.refused()).toEqual({
      reason: 'device_busy',
      messageKey: 'sessions.device_busy',
    });
    expect(outside.entered()).toBeUndefined();
    expect(inside.closed()).toBeUndefined();
    // Trying again then works, and ends the first as usual.
    outside.send(outside === a ? p.characterId : q.characterId);
    await settle(() => outside.entered() !== undefined, 'the second try');
    await until(() => inside.closed() !== undefined, 3000, 'the first closed');
    expect(inside.closed()).toBe('one_per_device');
    a.client.close();
    b.client.close();
  });

  it('ends the first session after it saves when the character logs in on a second device', async () => {
    const p = await player('ana@example.com', 'Anika');
    const first = await connect(await p.ticket());
    first.send(p.characterId);
    await settle(() => first.entered() !== undefined, 'first in');
    moveApi.teleport(first.entered()!.entity, 200, 220);
    const second = await connect(await p.ticket());
    second.send(p.characterId);
    await settle(() => second.entered() !== undefined, 'second in');
    await until(() => first.closed() !== undefined, 3000, 'first closed');
    expect(first.closed()).toBe('logged_in_elsewhere');
    // The second device continues where the first left off.
    expect(second.entered()).toMatchObject({ x: 200, y: 220 });
    expect(events.map((e) => [e.name, (e.payload as { reason?: string }).reason])).toEqual([
      ['entered', undefined],
      ['left', 'logged_in_elsewhere'],
      ['entered', undefined],
    ]);
    second.client.close();
  });

  it('keeps a character in the world after a disconnect in combat, then saves it', async () => {
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 0.4 });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const entity = a.entered()!.entity;
    fighting.add(p.characterId);
    a.client.close();
    await settle(() => api.presence(p.characterId)?.connected === false, 'disconnected');
    // Still in the world, open to attack, for the combat logout time.
    expect(worldApi.spaceOf(entity)).toBeDefined();
    // Coming back in time takes over the same entity.
    const b = await connect(await p.ticket());
    b.send(p.characterId);
    await settle(() => b.entered() !== undefined, 'back');
    expect(b.entered()!.entity).toBe(entity);
    // Modules hear of the new connection, so they can send it what they sent the first.
    expect(events.at(-1)).toMatchObject({
      name: 'entered',
      payload: { characterId: p.characterId, resumed: true },
    });
    b.client.close();
    await settle(() => api.presence(p.characterId)?.connected === false, 'disconnected again');
    await left(p.characterId, 'combat_logout');
    expect(events.at(-1)).toEqual({
      name: 'left',
      payload: { characterId: p.characterId, reason: 'combat_logout' },
    });
    expect(worldApi.spaceOf(entity)).toBeUndefined();
  });

  it('disconnects players with no input for the idle timeout', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    api.checkIdle();
    expect(a.closed()).toBeUndefined();
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 0.001 }); // 60 ms
    await new Promise((r) => setTimeout(r, 100));
    api.checkIdle();
    await until(() => a.closed() !== undefined, 3000, 'idle close');
    expect(a.closed()).toBe('idle');
    await settle(() => api.presence(p.characterId) === undefined, 'left');
  });

  it('saves every character on shutdown', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    moveApi.teleport(a.entered()!.entity, 150, 170);
    await ts.server.stop();
    expect(await row(p.characterId)).toEqual({ map_id: 1, x: 150, y: 170 });
  });
});

describe('rejoining (B3.10b)', () => {
  it('says what draws the map and how long a dropped client may come back', async () => {
    await ts.server.settings.set('sessions', { reconnectGraceSeconds: 12.5 });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const route = await fetch(ts.server.url('/api/core-world/maps/1'));
    const { hash } = (await route.json()) as { hash: string };
    expect(a.entered()).toMatchObject({ mapId: 1, mapHash: hash, resumeMs: 12_500 });
    a.client.close();
  });

  it('takes over in place when the old connection still looks connected (a lost signal)', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const { entity, resumeToken } = a.entered()!;
    // The phone lost its signal: the server has not heard of it. A new connection resumes.
    const b = await connect(await p.ticket());
    b.resume(resumeToken);
    await settle(() => b.entered() !== undefined, 'back');
    expect(b.entered()!.entity).toBe(entity);
    await until(() => a.closed() !== undefined, 3000, 'the old one closed');
    expect(a.closed()).toBe('replaced');
    // The same character goes on: no leaving, and modules hear it came back.
    expect(events.map((e) => [e.name, (e.payload as { resumed?: boolean }).resumed])).toEqual([
      ['entered', undefined],
      ['entered', true],
    ]);
    expect(api.presence(p.characterId)).toEqual({ entity, connected: true });
    // The old connection's close later changes nothing.
    for (let i = 0; i < 3; i++) ts.server.runTick();
    await new Promise((r) => setTimeout(r, 50));
    expect(api.presence(p.characterId)).toEqual({ entity, connected: true });
    // The client comes back with the new token: that takes over too, and the first is spent.
    const c = await connect(await p.ticket());
    c.resume(b.entered()!.resumeToken);
    await settle(() => c.entered() !== undefined, 'back with the new token');
    await until(() => b.closed() === 'replaced', 3000, 'the second one closed');
    const d = await connect(await p.ticket());
    d.resume(resumeToken);
    await settle(() => d.refused() !== undefined, 'spent');
    expect(d.refused()).toMatchObject({ reason: 'bad_token' });
    c.client.close();
    d.client.close();
  });

  it('keeps the token it came back with until the client uses the new one (a lost reply)', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const first = a.entered()!.resumeToken;
    a.client.close();
    await left(p.characterId, 'disconnect');
    // Back in, but the link dies before the reply with the new token arrives: the client
    // holds only the first token. The server heard this link close.
    const b = await connect(await p.ticket());
    b.resume(first);
    await settle(() => b.entered() !== undefined, 'bound');
    const lost = b.entered()!.resumeToken;
    b.client.close();
    await left(p.characterId, 'disconnect', 2);
    expect(api.presence(p.characterId)).toBeUndefined();
    const c = await connect(await p.ticket());
    c.resume(first);
    await settle(() => c.entered() !== undefined, 'back with the first token');
    const entity = c.entered()!.entity;
    // Again the reply is lost, and this time the server has not heard the link go either.
    const d = await connect(await p.ticket());
    d.resume(first);
    await settle(() => d.entered() !== undefined, 'in place');
    expect(d.entered()!.entity).toBe(entity);
    await until(() => c.closed() === 'replaced', 3000, 'the dead link closed');
    // Only the tokens from lost replies are spent.
    for (const token of [lost, c.entered()!.resumeToken]) {
      const e = await connect(await p.ticket());
      e.resume(token);
      await settle(() => e.refused() !== undefined, 'spent');
      expect(e.refused()).toMatchObject({ reason: 'bad_token' });
      e.client.close();
    }
    d.client.close();
  });

  it('keeps the token through a refusal that passes, and spends it only once back in', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const token = a.entered()!.resumeToken;
    a.client.close();
    await left(p.characterId, 'disconnect');
    // For a moment the character is online in another process.
    await withClient((c) =>
      c.query(
        `INSERT INTO character_sessions (character_id, world_id, channel_id, process_id)
         VALUES ($1, 1, 1, 'another-process')`,
        [p.characterId],
      ),
    );
    const b = await connect(await p.ticket());
    b.resume(token);
    await settle(() => b.refused() !== undefined, 'refused');
    expect(b.refused()).toMatchObject({ reason: 'already_online' });
    await withClient((c) =>
      c.query('DELETE FROM character_sessions WHERE character_id = $1', [p.characterId]),
    );
    b.resume(token);
    await settle(() => b.entered() !== undefined, 'back');
    expect(b.entered()!.characterId).toBe(p.characterId);
    b.client.close();
  });

  it('measures the window from the drop, in a fight too (owner: "within 30 seconds")', async () => {
    // A short fight: it leaves after the combat logout time and still comes back.
    await ts.server.settings.set('sessions', {
      reconnectGraceSeconds: 3,
      combatLogoutSeconds: 0.2,
    });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    fighting.add(p.characterId);
    a.client.close();
    await left(p.characterId, 'combat_logout');
    const b = await connect(await p.ticket());
    b.resume(a.entered()!.resumeToken);
    await settle(() => b.entered() !== undefined, 'back after it left');

    // A combat logout time longer than the window: still in the world, but past the window
    // from the drop, so too late. Counted from leaving (as before), it would still be good;
    // a slower machine only makes it later, so the answer cannot change with the load.
    await ts.server.settings.set('sessions', {
      reconnectGraceSeconds: 0.5,
      combatLogoutSeconds: 5,
    });
    const token = b.entered()!.resumeToken;
    b.client.close();
    await settle(() => api.presence(p.characterId)?.connected === false, 'dropped');
    await new Promise((r) => setTimeout(r, 700));
    expect(api.presence(p.characterId)).toMatchObject({ connected: false });
    const c = await connect(await p.ticket());
    c.resume(token);
    await settle(() => c.refused() !== undefined, 'too late');
    expect(c.refused()).toMatchObject({ reason: 'bad_token' });
    c.client.close();
  });

  it('comes back with the token onto the character still in the world after a fight', async () => {
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 5 });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const entity = a.entered()!.entity;
    moveApi.teleport(entity, 260, 220);
    fighting.add(p.characterId);
    a.client.close();
    await settle(() => api.presence(p.characterId)?.connected === false, 'standing still');
    const b = await connect(await p.ticket());
    b.resume(a.entered()!.resumeToken);
    await settle(() => b.entered() !== undefined, 'back');
    // The same entity, where it stood, and it never left.
    expect(b.entered()).toMatchObject({ entity, x: 260, y: 220 });
    expect(events.filter((e) => e.name === 'left')).toEqual([]);
    expect(events.at(-1)).toMatchObject({ name: 'entered', payload: { resumed: true } });
    expect(api.presence(p.characterId)).toEqual({ entity, connected: true });
    fighting.clear();
    b.client.close();
    await left(p.characterId, 'disconnect');
  });

  it('counts the time the client was silent toward the combat logout time', async () => {
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 3 });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const entity = a.entered()!.entity;
    fighting.add(p.characterId);
    const [id] = (
      ts.server.transport as unknown as { connections: Map<string, unknown> }
    ).connections.keys();
    // A lost signal, heard of after 2.7 s of silence: it stood still that long already.
    await api.disconnected(id!, 2700);
    expect(worldApi.spaceOf(entity)).toBeDefined();
    const at = Date.now();
    await left(p.characterId, 'combat_logout');
    expect(Date.now() - at).toBeLessThan(2000);

    // Silent for longer than the combat logout time: it leaves at once.
    const b = await connect(await p.ticket());
    b.send(p.characterId);
    await settle(() => b.entered() !== undefined, 'in again');
    const ids = [
      ...(
        ts.server.transport as unknown as { connections: Map<string, unknown> }
      ).connections.keys(),
    ];
    events.length = 0;
    await api.disconnected(ids.at(-1)!, 5000);
    expect(events).toEqual([
      { name: 'left', payload: { characterId: p.characterId, reason: 'combat_logout' } },
    ]);
    a.client.close();
    b.client.close();
  });

  it('keeps counting idle time across a rejoin (owner: "disconnected after 30 minutes idle")', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const idleSince = Date.now() - 10 * 60_000;
    moveApi.mover(a.entered()!.entity)!.lastInputAt = idleSince;
    a.client.close();
    await left(p.characterId, 'disconnect');
    const b = await connect(await p.ticket());
    b.resume(a.entered()!.resumeToken);
    await settle(() => b.entered() !== undefined, 'back');
    // A new entity, with the old one's last input: ten minutes idle still.
    expect(moveApi.mover(b.entered()!.entity)!.lastInputAt).toBe(idleSince);
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 5 });
    api.checkIdle();
    await until(() => b.closed() === 'idle', 3000, 'idle close');
  });

  it('has no way back once the server restarted: its tokens went with it', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const token = a.entered()!.resumeToken;
    await ts.server.stop();
    ts = testServer([accounts, characters, world, movement, sessions, combat]);
    await ts.server.start();
    // The login lives on (it is in the database); the place in the world does not.
    const b = await connect(await p.ticket());
    b.resume(token);
    await settle(() => b.refused() !== undefined, 'refused');
    expect(b.refused()).toMatchObject({ reason: 'bad_token' });
    b.send(p.characterId);
    await settle(() => b.entered() !== undefined, 'in through character select');
    b.client.close();
  });

  it('gives no way back after an idle close or a login on another device', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 0.001 });
    await new Promise((r) => setTimeout(r, 100));
    api.checkIdle();
    await until(() => a.closed() === 'idle', 3000, 'idle close');
    await left(p.characterId, 'disconnect');
    expect(api.presence(p.characterId)).toBeUndefined();
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 30 });
    const b = await connect(await p.ticket());
    b.resume(a.entered()!.resumeToken);
    await settle(() => b.refused() !== undefined, 'idle token');
    expect(b.refused()).toMatchObject({ reason: 'bad_token' });

    // Played on elsewhere: the first device's token is over too.
    b.send(p.characterId);
    await settle(() => b.entered() !== undefined, 'in again');
    const elsewhere = await connect(await p.ticket());
    elsewhere.send(p.characterId);
    await settle(() => elsewhere.entered() !== undefined, 'second device');
    await until(() => b.closed() === 'logged_in_elsewhere', 3000, 'first ended');
    const c = await connect(await p.ticket());
    c.resume(b.entered()!.resumeToken);
    await settle(() => c.refused() !== undefined, 'elsewhere token');
    expect(c.refused()).toMatchObject({ reason: 'bad_token' });
    elsewhere.client.close();
    c.client.close();
  });

  it('refuses a resume while an idle close is on its way', async () => {
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 0.001 });
    await new Promise((r) => setTimeout(r, 100));
    api.checkIdle();
    // The close is sent; before the server hears the socket end, the token comes back.
    const sent: unknown[] = [];
    const { accountId } = await chars.stats.state(p.characterId);
    const conn = {
      id: 'early',
      session: { accountId, roles: [], characterId: null, deviceId: null },
      remoteAddress: '127.0.0.1',
      send: (_def: unknown, payload: unknown) => void sent.push(payload),
      close() {},
      reportViolation() {},
      flag() {},
      view: null,
      data: new Map(),
    };
    expect(await api.resume(conn as never, a.entered()!.resumeToken)).toBe(false);
    expect(sent).toEqual([{ reason: 'bad_token', messageKey: 'sessions.bad_token' }]);
    await until(() => a.closed() === 'idle', 3000, 'idle close');
  });

  it('starts afresh when the player enters again after an idle close in a fight', async () => {
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 5 });
    const p = await player('ana@example.com', 'Anika');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const entity = a.entered()!.entity;
    fighting.add(p.characterId);
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 0.001 });
    await new Promise((r) => setTimeout(r, 100));
    api.checkIdle();
    await until(() => a.closed() === 'idle', 3000, 'idle close');
    await settle(() => api.presence(p.characterId)?.connected === false, 'standing still');
    await ts.server.settings.set('sessions', { idleTimeoutMinutes: 30 });
    // Through character select, onto the character still in the fight.
    const b = await connect(await p.ticket());
    b.send(p.characterId);
    await settle(() => b.entered() !== undefined, 'in again');
    expect(b.entered()!.entity).toBe(entity);
    // This session can come back after a drop like any other.
    b.client.close();
    await settle(() => api.presence(p.characterId)?.connected === false, 'dropped');
    const c = await connect(await p.ticket());
    c.resume(b.entered()!.resumeToken);
    await settle(() => c.entered() !== undefined || c.refused() !== undefined, 'answered');
    expect(c.refused()).toBeUndefined();
    expect(c.entered()!.entity).toBe(entity);
    fighting.clear();
    c.client.close();
  });

  it("refuses another account's token, even on a connection signed in", async () => {
    const p = await player('ana@example.com', 'Anika');
    const q = await player('bo@example.com', 'Bowen');
    const a = await connect(await p.ticket());
    a.send(p.characterId);
    await settle(() => a.entered() !== undefined, 'entered');
    const b = await connect(await q.ticket());
    b.resume(a.entered()!.resumeToken);
    await settle(() => b.refused() !== undefined, 'refused');
    expect(b.refused()).toMatchObject({ reason: 'bad_token' });
    expect(a.closed()).toBeUndefined();
    a.client.close();
    b.client.close();
  });
});
