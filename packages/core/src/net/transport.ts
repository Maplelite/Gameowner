import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  CoreMessageId,
  coreCodecs,
  decodeFrame,
  decodeValue,
  encodeFrame,
  encodeValue,
  FrameError,
  PROTOCOL_VERSION,
  type RawMessage,
} from '@mmorpg/shared';
import {
  coreEvents,
  TokenBucket,
  type Connection,
  type ConnectionFlag,
  type Connections,
  type MessageDef,
  type Protocol,
  type RateLimit,
  type Session,
} from '@mmorpg/sdk';
import type { CoreEventBus } from '../events.js';
import type { CoreLogger } from '../logger.js';
import type { MetricsRegistry } from '../metrics.js';
import type { Ownership } from '../owner.js';
import type { CoreAuth } from './auth.js';
import { MessageRegistry, type MessageEntry } from './messages.js';

export interface TransportOptions {
  tickRate: number;
  worldId: number;
  channelId: number;
  minClientBuild: number;
  handshakeTimeoutMs: number;
  /**
   * A connection that sends nothing for this long is dropped (B3.10b): a phone that lost its
   * signal sends no close, and its character would otherwise stay connected. Clients ping
   * when they have nothing else to send. 0 never drops one.
   */
  connectionTimeoutMs: number;
  maxViolations: number;
  /** The violation score at which a connection is flagged for staff. */
  flagViolations: number;
  violationDecayPerSecond: number;
  defaultRateLimit: RateLimit;
  /** One budget over every module message type of a connection. */
  connectionRateLimit: RateLimit;
  /** New connections per remote address. */
  connectRateLimit: RateLimit;
  /** Open connections per remote address; 0 is no cap. */
  maxConnectionsPerAddress: number;
  /** Trusted proxy hops for X-Forwarded-For (0: the socket address is the client). */
  trustProxy: number;
  maxPayloadBytes: number;
  contentVersion: () => number;
  /** The gateway's clock, for tests. */
  now?: () => number;
}

const PING_LIMIT: RateLimit = { perSecond: 2, burst: 4 };
/** Distinct violation texts kept per connection for its flag. */
const MAX_VIOLATION_KINDS = 16;
/** Account scores and per-address entries are swept past this many. */
const SWEEP_AT = 4096;

/**
 * The client's address: the socket peer, or with `hops` trusted proxies the address that
 * many hops back in X-Forwarded-For (Fastify's trustProxy counts the same way).
 */
export function clientAddress(
  socketAddress: string,
  forwarded: string | string[] | undefined,
  hops: number,
): string {
  const peer = socketAddress.replace(/^::ffff:/, '');
  if (hops <= 0) return peer;
  const list = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? ''))
    .split(',')
    .map((a) => a.trim().replace(/^::ffff:/, ''))
    .filter(Boolean);
  const chain = [peer, ...list.reverse()];
  return chain[Math.min(hops, chain.length - 1)]!;
}

/**
 * A decaying violation score (B3.1b): a connection's own until its handshake, then its
 * account's, shared by every connection of the account and kept after they close.
 */
interface Score {
  value: number;
  /** When `value` was last brought up to date. */
  at: number;
  /** Open connections of the account that share it. */
  open: number;
}

class CoreConnection implements Connection {
  readonly id = randomUUID();
  readonly data = new Map<string, unknown>();
  view: Connection['view'] = null;
  session!: Session;
  ready = false;
  /** Every violation so far, for the log. */
  violations = 0;
  score: Score;
  /** Flagged at the flag score, until the score falls below half of it again. */
  flaggedHigh = false;
  /** How many of each violation, for the flag. */
  readonly counts = new Map<string, number>();
  readonly buckets = new Map<number, TokenBucket>();
  /** The budget over all module message types. */
  readonly total: TokenBucket;
  readonly outbox: RawMessage[] = [];
  closed = false;
  closeReason = 'closed';
  /** When the client last sent anything, for the connection timeout. */
  heardAt: number;
  /** Frames are handled one at a time, in arrival order, even across an async handshake. */
  receiving: Promise<void> = Promise.resolve();

  constructor(
    readonly socket: WebSocket,
    readonly remoteAddress: string,
    private readonly transport: CoreTransport,
    total: RateLimit,
    now: number,
  ) {
    this.total = new TokenBucket(total, now);
    this.score = { value: 0, at: now, open: 1 };
    this.heardAt = now;
  }

  send<T>(message: MessageDef<T>, payload: T): void {
    if (this.closed || !this.ready) return;
    const entry = this.transport.messages.byMessage(message as MessageDef<unknown>);
    if (entry.def.direction === 'client') {
      throw new Error(`${message.name} is a client-to-server message`);
    }
    this.outbox.push({ typeId: entry.id, payload: encodeValue(message.codec, payload) });
  }

  sendRaw(typeId: number, payload: Uint8Array, flush = false): void {
    if (this.closed) return;
    this.outbox.push({ typeId, payload });
    if (flush) this.flush();
  }

  flush(): void {
    if (this.closed || this.outbox.length === 0) return;
    const batch = this.outbox.splice(0, this.outbox.length);
    this.socket.send(encodeFrame(batch));
  }

  reportViolation(what: string): void {
    this.transport.violation(this, what);
  }

  flag(kind: string, detail: Record<string, unknown> = {}): void {
    this.transport.flag(this, kind, detail);
  }

  close(reason: string, messageKey = `core.disconnect.${reason}`): void {
    if (this.closed) return;
    this.sendRaw(
      CoreMessageId.disconnect,
      encodeValue(coreCodecs.disconnect, { reason, messageKey }),
      true,
    );
    this.closed = true;
    this.closeReason = reason;
    this.socket.close(4000, reason.slice(0, 100));
  }

  /**
   * Ends a connection whose client stopped answering: the reason goes out in case it is
   * still there, and the socket ends at once rather than waiting for a closing handshake
   * that never comes, so the session layer hears of the drop now.
   */
  drop(reason: string): void {
    if (this.closed) return;
    this.sendRaw(
      CoreMessageId.disconnect,
      encodeValue(coreCodecs.disconnect, { reason, messageKey: `core.disconnect.${reason}` }),
      true,
    );
    this.closed = true;
    this.closeReason = reason;
    this.socket.terminate();
  }
}

interface Pending {
  conn: CoreConnection;
  entry: MessageEntry;
  payload: unknown;
}

/**
 * WebSocket transport with framing, versioning, the message registry, per-type rate
 * limits and batching (design 2.6, 2.9.1). Module messages received during a tick are
 * dispatched in the input phase; outgoing messages are batched and flushed after the
 * replicate phase.
 */
export class CoreTransport {
  readonly messages: MessageRegistry;
  private readonly connections = new Map<string, CoreConnection>();
  private readonly inbox: Pending[] = [];
  /**
   * Violation scores per account, shared by its open connections and kept after the last
   * closes until they fade, so neither a reconnect nor a second connection starts clean.
   */
  private readonly scores = new Map<number, Score>();
  /** Open connections and the connect budget per remote address. */
  private readonly addresses = new Map<string, { open: number; bucket: TokenBucket }>();
  private readonly now: () => number;
  private wss: WebSocketServer | undefined;
  private sweeper: ReturnType<typeof setInterval> | undefined;
  private acceptingLogins = true;
  /** Logins pause while the server is overloaded (design 2.26.3). */
  busy = false;
  /** Maintenance mode: only these roles may log in; null when off. */
  maintenanceRoles: readonly string[] | null = null;

  constructor(
    private readonly options: TransportOptions,
    private readonly events: CoreEventBus,
    private readonly log: CoreLogger,
    private readonly metrics: MetricsRegistry,
    private readonly ownership: Ownership,
    private readonly auth: CoreAuth,
  ) {
    this.messages = new MessageRegistry(ownership);
    this.now = options.now ?? Date.now;
  }

  /**
   * Config changed in the settings screen (B4.2c). The minimum build, the handshake time,
   * the violation scores and the open-connection cap apply at once; the rate limits apply
   * to connections, message types and addresses seen after the change.
   */
  updateOptions(next: Partial<Omit<TransportOptions, 'trustProxy' | 'maxPayloadBytes'>>): void {
    Object.assign(this.options, next);
  }

  get connectionCount(): number {
    return this.connections.size;
  }

  /** Connections whose player stands in the world now (the website's players online). */
  get playersInWorld(): number {
    let n = 0;
    for (const c of this.connections.values()) if (c.view) n++;
    return n;
  }

  stopAcceptingLogins(): void {
    this.acceptingLogins = false;
  }

  forOwner(owner: string): Protocol {
    return {
      register: (def) => {
        this.messages.register(owner, def as MessageDef<unknown>);
      },
      on: (def, handler) => {
        const entry = this.messages.byMessage(def as MessageDef<unknown>);
        if (entry.def.direction === 'server')
          throw new Error(`${def.name} is a server-to-client message`);
        const h = handler as (conn: Connection, payload: unknown) => void;
        entry.handlers.add(h);
        return this.ownership.add(owner, () => entry.handlers.delete(h));
      },
      broadcast: (def, payload, filter) => {
        for (const conn of this.connections.values()) {
          if (conn.ready && (!filter || filter(conn))) conn.send(def, payload);
        }
      },
    };
  }

  connectionsApi(): Connections {
    return {
      get: (id) => {
        const c = this.connections.get(id);
        return c?.ready ? c : undefined;
      },
      list: () => [...this.connections.values()].filter((c) => c.ready),
    };
  }

  viewOf(id: string): Connection['view'] {
    return this.connections.get(id)?.view ?? null;
  }

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: this.options.maxPayloadBytes,
    });
    this.wss.on('connection', (socket, req) => this.accept(socket, req));
    // Silent connections are looked for every second.
    this.sweeper = setInterval(() => this.dropSilent(), 1000);
    this.sweeper.unref();
  }

  /** Drops connections that sent nothing for the connection timeout (B3.10b). */
  dropSilent(now = this.now()): void {
    const limit = this.options.connectionTimeoutMs;
    if (limit <= 0) return;
    for (const conn of this.connections.values()) {
      if (!conn.ready || conn.closed || now - conn.heardAt <= limit) continue;
      this.metrics.inc('core_connections_timed_out');
      this.log.info('connection timed out', { conn: conn.id, address: conn.remoteAddress });
      conn.drop('timed_out');
    }
  }

  /**
   * Tells every client what changed (design 2.26.4): the content version after a publish or
   * a rollback, and the oldest client build allowed.
   */
  broadcastUpdated(): void {
    const payload = encodeValue(coreCodecs.updated, {
      contentVersion: this.options.contentVersion(),
      minClientBuild: this.options.minClientBuild,
    });
    for (const conn of this.connections.values()) {
      if (conn.ready) conn.sendRaw(CoreMessageId.updated, payload, true);
    }
  }

  private accept(socket: WebSocket, req: IncomingMessage): void {
    const now = this.now();
    const address = clientAddress(
      req.socket.remoteAddress ?? 'unknown',
      req.headers['x-forwarded-for'],
      this.options.trustProxy,
    );
    const conn = new CoreConnection(socket, address, this, this.options.connectionRateLimit, now);
    // Too many new or open connections from one address are turned away before the handshake.
    if (this.addresses.size > SWEEP_AT) this.sweepAddresses(now);
    let place = this.addresses.get(address);
    if (!place) {
      place = { open: 0, bucket: new TokenBucket(this.options.connectRateLimit, now) };
      this.addresses.set(address, place);
    }
    const cap = this.options.maxConnectionsPerAddress;
    if (!place.bucket.take(now) || (cap > 0 && place.open >= cap)) {
      this.metrics.inc('core_connections_refused');
      this.log.debug('too many connections from one address', { address });
      socket.on('error', () => {});
      conn.close('too_many_connections');
      return;
    }
    place.open++;
    this.connections.set(conn.id, conn);
    this.metrics.inc('core_connections_accepted');
    const timeout = setTimeout(() => {
      if (!conn.ready) conn.close('handshake_timeout');
    }, this.options.handshakeTimeoutMs);
    socket.binaryType = 'nodebuffer';
    socket.on('message', (data, isBinary) => {
      conn.heardAt = this.now();
      if (!isBinary) return this.violation(conn, 'text frame');
      const buf = data as Buffer;
      const frame = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      conn.receiving = conn.receiving
        .then(() => this.receive(conn, frame))
        .catch((err: unknown) => {
          this.log.error('connection handler failed', { conn: conn.id, err: String(err) });
        });
    });
    socket.on('close', () => {
      clearTimeout(timeout);
      conn.closed = true;
      this.connections.delete(conn.id);
      place.open--;
      if (place.open <= 0 && place.bucket.full(this.now())) this.addresses.delete(address);
      if (conn.ready && conn.session.accountId !== null) {
        this.unshareScore(conn.session.accountId, conn.score);
      }
      if (conn.ready) {
        this.events.emit(coreEvents.connectionClosed.name, {
          connectionId: conn.id,
          reason: conn.closeReason,
          silentMs: Math.max(0, this.now() - conn.heardAt),
        });
      }
    });
    socket.on('error', (err) => this.log.warn('socket error', { conn: conn.id, err: String(err) }));
  }

  private sweepAddresses(now: number): void {
    for (const [a, p] of this.addresses) {
      if (p.open <= 0 && p.bucket.full(now)) this.addresses.delete(a);
    }
  }

  /** The score after decay since it was last updated. */
  private decayed(score: number, at: number, now: number): number {
    return Math.max(0, score - ((now - at) / 1000) * this.options.violationDecayPerSecond);
  }

  /**
   * The account's score, which the connection shares from now on. What the connection
   * scored before its handshake is added to it.
   */
  private shareScore(conn: CoreConnection, accountId: number, now: number): void {
    let shared = this.scores.get(accountId);
    if (!shared) {
      if (this.scores.size > SWEEP_AT) {
        for (const [id, s] of this.scores) {
          if (s.open <= 0 && this.decayed(s.value, s.at, now) <= 0) this.scores.delete(id);
        }
      }
      shared = { value: 0, at: now, open: 0 };
      this.scores.set(accountId, shared);
    }
    shared.value =
      this.decayed(shared.value, shared.at, now) +
      this.decayed(conn.score.value, conn.score.at, now);
    shared.at = now;
    shared.open++;
    conn.score = shared;
  }

  /** A connection of the account closed; with none left, a faded score is forgotten. */
  private unshareScore(accountId: number, score: Score): void {
    score.open--;
    if (score.open > 0 || this.decayed(score.value, score.at, this.now()) > 0) return;
    if (this.scores.get(accountId) === score) this.scores.delete(accountId);
  }

  /**
   * One violation (design 2.6): the score rises by one and decays over time. Reaching the
   * flag score flags the connection for staff, once until the score has fallen below half
   * of it (so a score hovering at the line is not flagged on every violation); reaching
   * the maximum flags it again and closes it.
   */
  violation(conn: CoreConnection, what: string, now = this.now()): void {
    if (conn.closed) return;
    const score = conn.score;
    const before = this.decayed(score.value, score.at, now);
    score.value = before + 1;
    score.at = now;
    conn.violations++;
    if (conn.counts.has(what) || conn.counts.size < MAX_VIOLATION_KINDS) {
      conn.counts.set(what, (conn.counts.get(what) ?? 0) + 1);
    }
    this.metrics.inc('core_protocol_violations');
    if (score.value >= this.options.maxViolations) {
      this.log.warn('disconnecting for protocol violations', {
        conn: conn.id,
        address: conn.remoteAddress,
        last: what,
      });
      this.flagViolations(conn, true);
      conn.close('protocol_violation');
      return;
    }
    const flagAt = this.options.flagViolations;
    if (conn.flaggedHigh && before < flagAt / 2) conn.flaggedHigh = false;
    if (!conn.flaggedHigh && score.value >= flagAt) {
      conn.flaggedHigh = true;
      this.flagViolations(conn, false);
    }
  }

  /** `core.flood` when most violations are rate limits, else `core.violations`. */
  private flagViolations(conn: CoreConnection, disconnected: boolean): void {
    let total = 0;
    let limited = 0;
    for (const [what, n] of conn.counts) {
      total += n;
      if (what.startsWith('rate limit')) limited += n;
    }
    this.flag(conn, limited * 2 >= total ? 'core.flood' : 'core.violations', {
      score: Math.round(conn.score.value),
      violations: conn.violations,
      counts: Object.fromEntries(conn.counts),
      ...(disconnected ? { disconnected: true } : {}),
    });
  }

  /** Tells listeners (the security module) about a suspicion; never acts on it. */
  flag(conn: CoreConnection, kind: string, detail: Record<string, unknown>): void {
    const session = conn.ready ? conn.session : undefined;
    const flag: ConnectionFlag = {
      connectionId: conn.id,
      accountId: session?.accountId ?? null,
      characterId: session?.characterId ?? null,
      remoteAddress: conn.remoteAddress,
      deviceId: session?.deviceId ?? null,
      kind,
      detail,
    };
    this.metrics.inc('core_flags');
    this.log.info('connection flagged', {
      conn: conn.id,
      kind,
      accountId: flag.accountId,
      address: conn.remoteAddress,
    });
    this.events.emit(coreEvents.connectionFlagged.name, flag);
  }

  private async receive(conn: CoreConnection, data: Uint8Array): Promise<void> {
    const now = this.now();
    let messages: RawMessage[];
    try {
      messages = decodeFrame(data);
    } catch (err) {
      return this.violation(conn, err instanceof FrameError ? err.message : 'bad frame', now);
    }
    for (const m of messages) {
      if (conn.closed) return;
      if (!conn.ready) {
        if (m.typeId !== CoreMessageId.hello) return conn.close('handshake_required');
        await this.handshake(conn, m.payload);
        continue;
      }
      if (m.typeId === CoreMessageId.ping) {
        if (!this.allow(conn, m.typeId, PING_LIMIT, now)) continue;
        try {
          const { t } = decodeValue(coreCodecs.ping, m.payload);
          conn.sendRaw(
            CoreMessageId.pong,
            encodeValue(coreCodecs.pong, { t, serverTime: Date.now() }),
            true,
          );
        } catch {
          this.violation(conn, 'bad ping', now);
        }
        continue;
      }
      const entry = this.messages.get(m.typeId);
      if (!entry || entry.def.direction === 'server') {
        this.violation(conn, `unexpected message type ${m.typeId}`, now);
        continue;
      }
      if (!this.allow(conn, m.typeId, entry.def.rateLimit ?? this.options.defaultRateLimit, now)) {
        this.metrics.inc('core_rate_limited');
        this.violation(conn, `rate limit on ${entry.def.name}`, now);
        continue;
      }
      if (!conn.total.take(now)) {
        this.metrics.inc('core_rate_limited');
        this.violation(conn, 'rate limit on the connection', now);
        continue;
      }
      let payload: unknown;
      try {
        payload = decodeValue(entry.def.codec, m.payload);
      } catch {
        this.violation(conn, `malformed ${entry.def.name}`, now);
        continue;
      }
      this.inbox.push({ conn, entry, payload });
    }
  }

  private allow(conn: CoreConnection, typeId: number, limit: RateLimit, now: number): boolean {
    let bucket = conn.buckets.get(typeId);
    if (!bucket) {
      bucket = new TokenBucket(limit, now);
      conn.buckets.set(typeId, bucket);
    }
    return bucket.take(now);
  }

  private async handshake(conn: CoreConnection, payload: Uint8Array): Promise<void> {
    let hello;
    try {
      hello = decodeValue(coreCodecs.hello, payload);
    } catch {
      return conn.close('bad_handshake');
    }
    if (hello.protocolVersion !== PROTOCOL_VERSION) return conn.close('protocol_mismatch');
    if (hello.clientBuild < this.options.minClientBuild) return conn.close('client_outdated');
    if (!this.acceptingLogins) return conn.close('logins_closed');
    let accountId: number | null = null;
    let roles: string[] = [];
    let deviceId: string | null = null;
    const hook = this.auth.hook;
    if (hook) {
      const result = await hook.authenticate(hello.token, {
        remoteAddress: conn.remoteAddress,
      });
      if (!result.ok) return conn.close('auth_failed', result.messageKey);
      accountId = result.accountId ?? null;
      roles = result.roles ?? [];
      deviceId = result.deviceId ?? null;
    }
    const allowed = this.maintenanceRoles;
    if (allowed && !roles.some((r) => allowed.includes(r))) return conn.close('maintenance');
    if (this.busy && !(allowed ?? []).some((r) => roles.includes(r))) {
      return conn.close('server_busy');
    }
    if (conn.closed) return;
    conn.session = {
      id: randomUUID(),
      accountId,
      characterId: null,
      roles,
      worldId: this.options.worldId,
      channelId: this.options.channelId,
      deviceId,
    };
    // The account's connections share one score: a reconnect or a second connection
    // starts where the account is.
    if (accountId !== null) this.shareScore(conn, accountId, this.now());
    conn.ready = true;
    conn.sendRaw(
      CoreMessageId.welcome,
      encodeValue(coreCodecs.welcome, {
        sessionId: conn.session.id,
        contentVersion: this.options.contentVersion(),
        tickRate: this.options.tickRate,
        worldId: this.options.worldId,
        channelId: this.options.channelId,
        messages: this.messages.table(),
      }),
      true,
    );
    this.metrics.inc('core_connections_ready');
    this.events.emit(coreEvents.connectionOpened.name, { connectionId: conn.id });
  }

  /** Input phase: hands queued module messages to their handlers. */
  dispatchInbox(): void {
    const batch = this.inbox.splice(0, this.inbox.length);
    for (const { conn, entry, payload } of batch) {
      if (conn.closed) continue;
      for (const h of entry.handlers) {
        try {
          h(conn, payload);
        } catch (err) {
          this.log.error('message handler failed', { message: entry.def.name, err: String(err) });
        }
      }
    }
  }

  /** After the replicate phase: one frame per connection per tick. */
  flushAll(): void {
    for (const conn of this.connections.values()) conn.flush();
  }

  async close(reason: string): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    for (const conn of this.connections.values()) conn.close(reason);
    await new Promise<void>((resolve) => {
      if (!this.wss) return resolve();
      this.wss.close(() => resolve());
    });
  }
}
