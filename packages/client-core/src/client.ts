import {
  CoreMessageId,
  coreCodecs,
  decodeFrame,
  decodeValue,
  encodeFrame,
  encodeValue,
  PROTOCOL_VERSION,
  type RawMessage,
  type UpdatedPayload,
  type WelcomePayload,
} from '@mmorpg/shared';
import type { MessageDef } from '@mmorpg/sdk';
import { systemClock, WebSocketTransport, type Clock, type Transport } from './platform.js';

export interface ConnectOptions {
  url: string;
  clientBuild: number;
  token?: string;
  contentVersion?: number;
  /** Supplies a transport; defaults to the standard WebSocket. */
  transport?: (url: string) => Transport;
  clock?: Clock;
  timeoutMs?: number;
  /**
   * Pings after this long with nothing sent (default 4000; 0 never), so the server, which
   * drops a silent connection (`connectionTimeoutMs`), knows the client is there.
   */
  keepAliveMs?: number;
  /**
   * Closes the connection when nothing arrived for this long (0, the default: never). A
   * phone that lost its signal gets no close; this finds out, and the close listeners hear
   * `timed_out`.
   */
  silenceMs?: number;
}

export class ConnectionClosedError extends Error {
  constructor(
    readonly reason: string,
    readonly messageKey: string,
  ) {
    super(`disconnected: ${reason}`);
  }
}

type Handler = (payload: unknown) => void;

/**
 * Protocol client shared by every platform and the headless bot (design 2.8). It owns
 * the handshake, message ids from core.welcome, batching and ping. Game state and
 * prediction live in client-side module code on top of it.
 */
export class GameClient {
  welcome: WelcomePayload | undefined;
  disconnectReason: { reason: string; messageKey: string } | undefined;
  rttMs: number | undefined;
  /** When the last frame arrived, on the connect clock. */
  heardAt = 0;
  /** The client closed the connection itself because the server went silent. */
  silent = false;
  private transport: Transport | undefined;
  private clock: Clock = systemClock;
  private sentAt = 0;
  private keepAlive: unknown;
  /** The close listeners have heard; they hear once. */
  private ended = false;
  private readonly updateListeners = new Set<(u: UpdatedPayload) => void>();
  private readonly ids = new Map<string, number>();
  private readonly names = new Map<number, string>();
  private readonly handlers = new Map<string, Set<Handler>>();
  private readonly codecs = new Map<string, MessageDef<unknown>>();
  private readonly outbox: RawMessage[] = [];
  private closeListeners: ((reason: string) => void)[] = [];

  /** Messages must be known to decode them, so register before connecting. */
  register(...defs: MessageDef<unknown>[]): this {
    for (const d of defs) this.codecs.set(d.name, d);
    return this;
  }

  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void {
    this.register(def as MessageDef<unknown>);
    const set = this.handlers.get(def.name) ?? new Set();
    set.add(handler as Handler);
    this.handlers.set(def.name, set);
    return () => set.delete(handler as Handler);
  }

  /** Hears the connection close, with the server's reason or `closed`; returns a remover. */
  onClose(listener: (reason: string) => void): () => void {
    this.closeListeners.push(listener);
    return () => {
      this.closeListeners = this.closeListeners.filter((l) => l !== listener);
    };
  }

  /** Hears `core.updated`: new content, or a new oldest client build (design 2.26.4). */
  onUpdate(listener: (u: UpdatedPayload) => void): () => void {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  get connected(): boolean {
    return this.welcome !== undefined && this.transport?.state === 'open';
  }

  connect(options: ConnectOptions): Promise<WelcomePayload> {
    const clock = options.clock ?? systemClock;
    this.clock = clock;
    const transport = (options.transport ?? ((u) => new WebSocketTransport(u)))(options.url);
    this.transport = transport;
    const keepAliveMs = options.keepAliveMs ?? 4000;
    const silenceMs = options.silenceMs ?? 0;
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = clock.setTimeout(
        () => fail(new Error('connect timed out')),
        options.timeoutMs ?? 10_000,
      );
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clock.clearTimeout(timer);
        transport.close();
        reject(err);
      };
      transport.onOpen = () => {
        const hello = encodeValue(coreCodecs.hello, {
          protocolVersion: PROTOCOL_VERSION,
          clientBuild: options.clientBuild,
          contentVersion: options.contentVersion ?? 0,
          token: options.token ?? '',
        });
        transport.send(encodeFrame([{ typeId: CoreMessageId.hello, payload: hello }]));
        this.sentAt = this.heardAt = clock.now();
      };
      transport.onMessage = (data) => {
        this.heardAt = clock.now();
        // Pinging on arrival too: a tab in the background runs timers rarely, frames not.
        if (keepAliveMs > 0 && this.welcome && this.heardAt - this.sentAt >= keepAliveMs) {
          this.ping();
        }
        for (const m of decodeFrame(data)) {
          if (m.typeId === CoreMessageId.welcome) {
            this.welcome = decodeValue(coreCodecs.welcome, m.payload);
            for (const { id, name } of this.welcome.messages) {
              this.ids.set(name, id);
              this.names.set(id, name);
            }
            if (!settled) {
              settled = true;
              clock.clearTimeout(timer);
              this.watch(keepAliveMs, silenceMs);
              resolve(this.welcome);
            }
          } else if (m.typeId === CoreMessageId.disconnect) {
            this.disconnectReason = decodeValue(coreCodecs.disconnect, m.payload);
            const { reason, messageKey } = this.disconnectReason;
            fail(new ConnectionClosedError(reason, messageKey));
          } else if (m.typeId === CoreMessageId.pong) {
            const { t } = decodeValue(coreCodecs.pong, m.payload);
            this.rttMs = Date.now() - t;
          } else if (m.typeId === CoreMessageId.updated) {
            const update = decodeValue(coreCodecs.updated, m.payload);
            for (const l of this.updateListeners) l(update);
          } else {
            this.dispatch(m);
          }
        }
      };
      transport.onClose = (_code, reason) => {
        fail(new Error(`connection closed before welcome: ${reason || 'no reason'}`));
        this.end(this.disconnectReason?.reason ?? (reason || 'closed'));
      };
    });
  }

  /** Tells the close listeners, once. */
  private end(why: string): void {
    this.stopWatching();
    if (this.ended) return;
    this.ended = true;
    for (const l of [...this.closeListeners]) l(why);
  }

  /** Pings when nothing was sent for a while, and gives up on a server gone silent. */
  private watch(keepAliveMs: number, silenceMs: number): void {
    const every = Math.min(...[keepAliveMs, silenceMs / 2].filter((ms) => ms > 0));
    if (!Number.isFinite(every)) return;
    const check = () => {
      this.keepAlive = undefined;
      if (!this.connected) return;
      const now = this.clock.now();
      if (silenceMs > 0 && now - this.heardAt > silenceMs) {
        // A dead link may take long to report its close: the listeners hear now.
        this.silent = true;
        this.transport?.close(4001, 'timed_out');
        this.end('timed_out');
        return;
      }
      if (keepAliveMs > 0 && now - this.sentAt >= keepAliveMs) this.ping();
      this.keepAlive = this.clock.setTimeout(check, every);
    };
    this.keepAlive = this.clock.setTimeout(check, every);
  }

  private stopWatching(): void {
    if (this.keepAlive === undefined) return;
    this.clock.clearTimeout(this.keepAlive);
    this.keepAlive = undefined;
  }

  private dispatch(m: RawMessage): void {
    const name = this.names.get(m.typeId);
    if (!name) return;
    const def = this.codecs.get(name);
    const handlers = this.handlers.get(name);
    if (!def || !handlers) return;
    const payload = decodeValue(def.codec, m.payload);
    for (const h of handlers) h(payload);
  }

  /** Queues a message; flush sends everything queued as one frame. */
  send<T>(def: MessageDef<T>, payload: T): void {
    const id = this.ids.get(def.name);
    if (id === undefined) throw new Error(`server does not know message ${def.name}`);
    this.outbox.push({ typeId: id, payload: encodeValue(def.codec, payload) });
  }

  flush(): void {
    if (!this.transport || this.outbox.length === 0) return;
    this.transport.send(encodeFrame(this.outbox.splice(0, this.outbox.length)));
    this.sentAt = this.clock.now();
  }

  ping(): void {
    this.transport?.send(
      encodeFrame([
        { typeId: CoreMessageId.ping, payload: encodeValue(coreCodecs.ping, { t: Date.now() }) },
      ]),
    );
    this.sentAt = this.clock.now();
  }

  close(): void {
    this.stopWatching();
    this.transport?.close(1000, 'client closed');
  }
}
