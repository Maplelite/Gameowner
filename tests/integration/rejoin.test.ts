import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Backoff,
  ConnectionClosedError,
  GameClient,
  Rejoin,
  rejoinable,
  WebSocketTransport,
  type RejoinStep,
  type Transport,
} from '@mmorpg/client-core';
import { MapGrid, standardEvents, defineModule } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits } from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps } from '@mmorpg/module-core-world';
import movement, { moveSnapshot, type MovementApi } from '../../modules/movement/src/index.js';
import sessions, {
  enteredWorld,
  enterRefused,
  enterWorld,
  resumeWorld,
  type SessionsApi,
} from '../../modules/sessions/src/index.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, SIGN_UP, TEST_PASSWORD } from '../support/accounts.js';
import { CookieJar, FakeProvider, providerTrip } from '../support/oidc.js';
import { until } from '../support/wait.js';

let ts: TestServer;
let fake: FakeProvider;
let api: SessionsApi;
let moves: MovementApi;
const events: { name: string; characterId: number; resumed?: boolean; reason?: string }[] = [];
const KEY = randomBytes(32).toString('base64');

/** Hears entering and leaving, and reaches the sessions and movement APIs. */
const probe = defineModule({
  manifest: {
    id: 'rejoin-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { sessions: '^0.1.0', movement: '^0.1.0' },
  },
  register(ctx) {
    ctx.events.on(
      standardEvents.characterEnteredWorld,
      (p) => void events.push({ name: 'entered', characterId: p.characterId, resumed: p.resumed }),
    );
    ctx.events.on(
      standardEvents.characterLeftWorld,
      (p) => void events.push({ name: 'left', characterId: p.characterId, reason: p.reason }),
    );
  },
  start(ctx) {
    api = ctx.modules.api<SessionsApi>('sessions')!;
    moves = ctx.modules.api<MovementApi>('movement')!;
  },
});

/** Moves the character away from where it entered, so coming back in place shows. */
function moveAway(entity: number): { x: number; y: number } {
  moves.teleport(entity, 300, 260);
  return { x: 300, y: 260 };
}

beforeEach(async () => {
  await resetDatabase();
  events.length = 0;
  fake = await FakeProvider.start();
  ts = testServer([accounts, characters, world, movement, sessions, probe], {
    autoTick: true,
    secretsKey: KEY,
  });
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 120, y: 140 }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
  await fake.close();
});

/**
 * A link that can go dead as a phone's does when its signal goes: from then on nothing
 * arrives and nothing leaves, a close included, so the server still sees it connected.
 */
class PhoneLink implements Transport {
  dead = false;
  onOpen?: () => void;
  onMessage?: (data: Uint8Array) => void;
  onClose?: (code: number, reason: string) => void;
  constructor(readonly inner: Transport) {
    inner.onOpen = () => this.onOpen?.();
    inner.onMessage = (data) => {
      if (!this.dead) this.onMessage?.(data);
    };
    inner.onClose = (code, reason) => this.onClose?.(code, reason);
  }
  /** Still open as far as the client can tell: a dead link says nothing. */
  get state() {
    return this.inner.state;
  }
  send(data: Uint8Array) {
    if (!this.dead) this.inner.send(data);
  }
  close(code?: number, reason?: string) {
    if (!this.dead) this.inner.close(code, reason);
  }
}

type Entered = { entity: number; x: number; y: number; resumeToken: string; resumeMs: number };

/**
 * A headless player the way the browser plays (B3.10b): a cookie session from signing in
 * (a password or a provider), a ticket for each connection, and on a drop the same loop
 * as client-web: a new ticket on the same cookie, a new connection, the resume token.
 */
class Player {
  /** Every HTTP request it made, by path. */
  readonly requests: string[] = [];
  link: PhoneLink | undefined;
  client: GameClient | undefined;
  entered: Entered | undefined;
  /** Where play ended without coming back, if it did. */
  ended: string | undefined;
  you: number | undefined;

  /** The Cookie header the browser sends to a URL. */
  constructor(private readonly cookie: (url: string) => string) {}

  async http(method: string, path: string, body?: unknown): Promise<Response> {
    this.requests.push(path);
    const url = ts.server.url(path);
    return fetch(url, {
      method,
      headers: { 'content-type': 'application/json', cookie: this.cookie(url) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async character(name: string): Promise<number> {
    const res = await this.http('POST', '/api/characters', { name });
    return ((await res.json()) as { character: { id: number } }).character.id;
  }

  /** Connects with a fresh ticket and sends `first` once in. */
  private async connect(first: (c: GameClient) => void): Promise<Entered> {
    const res = await this.http('POST', '/api/accounts/ticket', {});
    if (res.status !== 200) throw Object.assign(new Error('ticket'), { status: res.status });
    const { ticket } = (await res.json()) as { ticket: string };
    const client = new GameClient();
    const entered = new Promise<Entered>((resolve, reject) => {
      client.on(enteredWorld, resolve);
      client.on(enterRefused, (m) =>
        reject(Object.assign(new Error(m.reason), { refused: m.reason })),
      );
    });
    client.on(moveSnapshot, (s) => (this.you = s.you));
    client.register(enterWorld, resumeWorld);
    await client.connect({
      url: ts.server.wsUrl(),
      clientBuild: 1,
      token: ticket,
      transport: (url) => (this.link = new PhoneLink(new WebSocketTransport(url))),
      keepAliveMs: 100,
      silenceMs: 400,
    });
    first(client);
    client.flush();
    const e = await entered;
    this.client = client;
    this.entered = e;
    client.onClose((reason) => {
      if (this.client === client) this.dropped(reason);
    });
    return e;
  }

  play(characterId: number): Promise<Entered> {
    return this.connect((c) => c.send(enterWorld, { characterId }));
  }

  /** The client-web loop, in short. */
  rejoin: Rejoin | undefined;
  private dropped(reason: string, paused = false): void {
    if (!rejoinable(reason)) {
      this.ended = reason;
      return;
    }
    const token = this.entered!.resumeToken;
    const rejoin: Rejoin = new Rejoin({
      windowMs: this.entered!.resumeMs,
      backoff: new Backoff({ baseMs: 100, maxMs: 400 }),
      attempt: async (): Promise<RejoinStep> => {
        try {
          await this.connect((c) => c.send(resumeWorld, { token }));
          this.rejoin = undefined;
          return 'joined';
        } catch (err) {
          const e = err as { status?: number; refused?: string };
          if (e.status === 401) return this.stop('login');
          if (e.refused && !['device_busy', 'already_online'].includes(e.refused)) {
            return this.stop(`characters: ${e.refused}`);
          }
          if (err instanceof ConnectionClosedError && !rejoinable(err.reason)) {
            return this.stop(err.reason);
          }
          return 'retry';
        }
      },
      onGiveUp: () => void this.stop('characters: too late'),
    });
    this.rejoin = rejoin;
    if (paused) rejoin.pause();
    else rejoin.now();
  }

  private stop(where: string): RejoinStep {
    this.ended = where;
    this.rejoin = undefined;
    return 'stop';
  }

  /** The signal goes: nothing more arrives, nothing leaves, not even a close. */
  loseSignal(): void {
    this.link!.dead = true;
  }

  /**
   * The app goes to the background: the client closes the connection itself, and its way
   * back waits (the window runs from now) until the app is in front again.
   */
  async background(): Promise<void> {
    const client = this.client!;
    this.client = undefined;
    this.dropped('closed', true);
    client.close();
  }

  async foreground(): Promise<void> {
    this.rejoin?.now();
  }
}

async function passwordPlayer(email: string): Promise<Player> {
  const cookie = await signUp(ts, email);
  return new Player(() => cookie);
}

const logins = (p: Player) => p.requests.filter((r) => r.startsWith('/api/accounts/login'));

describe('rejoining without a new login (B3.10b)', () => {
  it('comes back in place after the signal goes, on the same login, with a new ticket', async () => {
    const p = await passwordPlayer('ana@example.com');
    const id = await p.character('Anika');
    const first = await p.play(id);
    await until(() => p.you === first.entity, 3000, 'first snapshot');
    const spot = moveAway(first.entity);
    const before = p.requests.length;

    p.loseSignal();
    // The client hears nothing, gives up on the link, and comes back over a new one; the
    // server never saw the old one close, so the new one takes the character over in place.
    await until(() => p.entered !== first && p.rejoin === undefined, 5000, 'back');
    expect(p.ended).toBeUndefined();
    expect(p.entered!.entity).toBe(first.entity);
    expect(p.entered).toMatchObject(spot);
    expect(p.requests.slice(before)).toEqual(['/api/accounts/ticket']);
    expect(logins(p)).toEqual([]);
    expect(events.filter((e) => e.name === 'left')).toEqual([]);
    expect(events.at(-1)).toEqual({ name: 'entered', characterId: id, resumed: true });
    await until(() => p.you === first.entity, 3000, 'snapshots again');
    expect(api.presence(id)).toEqual({ entity: first.entity, connected: true });
    p.client!.close();
  });

  it('comes back after the app was in the background, where it left off', async () => {
    const p = await passwordPlayer('ana@example.com');
    const id = await p.character('Anika');
    const first = await p.play(id);
    const spot = moveAway(first.entity);
    await p.background();
    // Not in a fight: it saved and left at once, where it stood.
    await until(() => events.some((e) => e.name === 'left'), 3000, 'left');
    await p.foreground();
    await until(() => p.entered !== first, 5000, 'back');
    expect(p.entered).toMatchObject(spot);
    expect(p.ended).toBeUndefined();
    expect(logins(p)).toEqual([]);
    p.client!.close();
  });

  it('works the same for a player who signed in with a provider (B3.1c)', async () => {
    await ts.server.settings.set('accounts', {
      publicUrl: ts.server.url(''),
      signIn: { other: fake.settings() },
    });
    const secret = await ts.server.configAdmin.setSecret(
      'accounts',
      'signIn.other.clientSecret',
      fake.clientSecret,
      'test',
    );
    expect(secret.ok).toBe(true);
    const jar = new CookieJar();
    const back = await providerTrip(ts.server, 'other', jar);
    expect(back.searchParams.get('step')).toBe('sign-up');
    const finishUrl = ts.server.url('/api/accounts/oauth/finish');
    const finish = await fetch(finishUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: jar.header(finishUrl) },
      body: JSON.stringify(SIGN_UP),
    });
    jar.take(finish);
    expect(finish.status).toBe(200);
    const p = new Player((url) => jar.header(url));
    const id = await p.character('Prov');
    const first = await p.play(id);
    await until(() => p.you === first.entity, 3000, 'first snapshot');
    p.loseSignal();
    await until(() => p.entered !== first && p.rejoin === undefined, 5000, 'back');
    expect(p.ended).toBeUndefined();
    expect(p.entered!.entity).toBe(first.entity);
    expect(logins(p)).toEqual([]);
    p.client!.close();
  });

  it('does not ask the second password again: the login already passed it', async () => {
    const cookie = await signUp(ts, 'ana@example.com');
    const post = (path: string, body: unknown, sent: string) =>
      fetch(ts.server.url(`/api/accounts${path}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: sent },
        body: JSON.stringify(body),
      });
    expect((await post('/second-password', { secondPassword: '246810' }, cookie)).status).toBe(200);
    // A new login: character select asks the second password once.
    const login = await post('/login', { email: 'ana@example.com', password: TEST_PASSWORD }, '');
    const session = login.headers.get('set-cookie')!.split(';')[0]!;
    const p = new Player(() => session);
    expect((await p.http('POST', '/api/accounts/ticket', {})).status).toBe(403);
    expect(
      (await post('/second-password/verify', { secondPassword: '246810' }, session)).status,
    ).toBe(200);
    const id = await p.character('Anika');
    const first = await p.play(id);
    await until(() => p.you === first.entity, 3000, 'first snapshot');
    const before = p.requests.length;
    p.loseSignal();
    await until(() => p.entered !== first && p.rejoin === undefined, 5000, 'back');
    expect(p.ended).toBeUndefined();
    expect(p.requests.slice(before)).toEqual(['/api/accounts/ticket']);
    p.client!.close();
  });

  it('goes to character select when the server restarted meanwhile, without trying on', async () => {
    const p = await passwordPlayer('ana@example.com');
    const id = await p.character('Anika');
    await p.play(id);
    await p.background();
    await until(() => events.some((e) => e.name === 'left'), 3000, 'left');
    await ts.server.stop();
    ts = testServer([accounts, characters, world, movement, sessions, probe], { autoTick: true });
    await ts.server.start();
    const before = p.requests.length;
    await p.foreground();
    await until(() => p.ended !== undefined, 5000, 'ended');
    // The login lives on (a ticket, no login); the token went with the old process.
    expect(p.ended).toBe('characters: bad_token');
    expect(p.requests.slice(before)).toEqual(['/api/accounts/ticket']);
  });

  it('goes to character select once the window is over, and to the login once the login is', async () => {
    await ts.server.settings.set('sessions', { reconnectGraceSeconds: 0.3 });
    const p = await passwordPlayer('ana@example.com');
    const id = await p.character('Anika');
    await p.play(id);
    await p.background();
    await until(() => events.some((e) => e.name === 'left'), 3000, 'left');
    await new Promise((r) => setTimeout(r, 500));
    await p.foreground();
    await until(() => p.ended !== undefined, 5000, 'ended');
    expect(p.ended).toBe('characters: too late');

    // Signed out elsewhere (the cookie session is gone): the ticket is refused, log in again.
    await ts.server.settings.set('sessions', { reconnectGraceSeconds: 30 });
    const q = await passwordPlayer('bo@example.com');
    const other = await q.character('Bowen');
    await q.play(other);
    expect((await q.http('POST', '/api/accounts/logout', {})).status).toBe(200);
    await q.background();
    await q.foreground();
    await until(() => q.ended !== undefined, 5000, 'ended');
    expect(q.ended).toBe('login');
  });
});
