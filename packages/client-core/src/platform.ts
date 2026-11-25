/**
 * Platform layers behind interfaces (design 2.8). The browser, PC (Tauri) and Android
 * (Capacitor) builds supply implementations; headless bots use the null ones.
 */

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface Storage {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Action-based input with rebindable mappings; devices feed actions, never game code. */
export interface Input {
  /** Movement action as a vector with length at most 1. */
  move(): { x: number; y: number };
  isDown(action: string): boolean;
  /**
   * Runs `fn` each time the action starts (the first of its keys goes down). Gives the
   * function that stops it.
   */
  onPress(action: string, fn: () => void): () => void;
  /**
   * Runs `fn` each time the action ends: the last of its keys goes up, the page loses the
   * keyboard, or the key is given to another action. Every start has one (a charged skill
   * lets go).
   */
  onRelease(action: string, fn: () => void): () => void;
}

export interface Renderer {
  resize(width: number, height: number): void;
  render(alpha: number): void;
  dispose(): void;
}

/** Mixer categories with their own volume (design 2.25); master scales them all. */
export type AudioCategory = 'master' | 'music' | 'effects' | 'ambient' | 'voice' | 'interface';

export interface Audio {
  /** A sound effect, ambient loop or voice line by asset URL. */
  play(
    src: string,
    options?: { volume?: number; loop?: boolean; category?: AudioCategory; rate?: number },
  ): void;
  /**
   * Crossfades to a playlist; the same list again keeps playing. An empty list fades the
   * music out. Tracks play in order (or shuffled) and the list repeats.
   */
  music(
    tracks: readonly { src: string; volume?: number }[],
    options: { crossfadeMs: number; shuffle: boolean },
  ): void;
  setVolume(category: AudioCategory, volume: number): void;
  stopAll(): void;
}

export type TransportState = 'connecting' | 'open' | 'closed';

export interface Transport {
  readonly state: TransportState;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  onOpen?: () => void;
  onMessage?: (data: Uint8Array) => void;
  onClose?: (code: number, reason: string) => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class MemoryStorage implements Storage {
  private readonly data = new Map<string, string>();
  get(key: string) {
    return this.data.get(key);
  }
  set(key: string, value: string) {
    this.data.set(key, value);
  }
  remove(key: string) {
    this.data.delete(key);
  }
}

/** Input driven by code, for bots and tests. */
export class ScriptedInput implements Input {
  vector = { x: 0, y: 0 };
  readonly down = new Set<string>();
  private readonly presses = new Map<string, Set<() => void>>();
  private readonly releases = new Map<string, Set<() => void>>();
  move() {
    return this.vector;
  }
  isDown(action: string) {
    return this.down.has(action);
  }
  onPress(action: string, fn: () => void) {
    return listen(this.presses, action, fn);
  }
  onRelease(action: string, fn: () => void) {
    return listen(this.releases, action, fn);
  }
  /** The action starts, as a key bound to it would. */
  press(action: string) {
    this.down.add(action);
    for (const fn of [...(this.presses.get(action) ?? [])]) fn();
  }
  /** The action ends. */
  release(action: string) {
    this.down.delete(action);
    for (const fn of [...(this.releases.get(action) ?? [])]) fn();
  }
}

function listen(map: Map<string, Set<() => void>>, action: string, fn: () => void) {
  const set = map.get(action) ?? new Set();
  set.add(fn);
  map.set(action, set);
  return () => void set.delete(fn);
}

export const nullRenderer: Renderer = { resize() {}, render() {}, dispose() {} };
export const nullAudio: Audio = { play() {}, music() {}, setVolume() {}, stopAll() {} };

/** Minimal shape of the standard WebSocket class (browser and Node 22). */
interface WebSocketLike {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

type WebSocketCtor = new (url: string) => WebSocketLike;

export class WebSocketTransport implements Transport {
  state: TransportState = 'connecting';
  onOpen?: () => void;
  onMessage?: (data: Uint8Array) => void;
  onClose?: (code: number, reason: string) => void;
  private readonly ws: WebSocketLike;

  constructor(url: string, ctor?: WebSocketCtor) {
    const Ctor = ctor ?? (globalThis as unknown as { WebSocket?: WebSocketCtor }).WebSocket;
    if (!Ctor) throw new Error('no WebSocket implementation available');
    this.ws = new Ctor(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () => {
      this.state = 'open';
      this.onOpen?.();
    };
    this.ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) this.onMessage?.(new Uint8Array(ev.data));
    };
    this.ws.onclose = (ev) => {
      this.state = 'closed';
      this.onClose?.(ev.code, ev.reason);
    };
    this.ws.onerror = () => {};
  }

  send(data: Uint8Array): void {
    if (this.state === 'open') this.ws.send(data);
  }

  close(code?: number, reason?: string): void {
    this.ws.close(code, reason);
  }
}

export interface NetworkConditions {
  /** One-way delay added to every frame, in milliseconds (RTT is twice this). */
  latencyMs: number;
  /** Share of frames dropped each way after the handshake, 0 to 1. */
  loss: number;
  /** Deterministic loss for tests; defaults to Math.random. */
  random?: () => number;
}

/**
 * A transport that delays and drops frames (design 2.6 acceptance, and for trying the
 * game on a bad connection). The handshake is never dropped; after it, each frame in
 * either direction is lost with the given chance and the rest arrive late, in order.
 */
export class SimulatedTransport implements Transport {
  onOpen?: () => void;
  onMessage?: (data: Uint8Array) => void;
  onClose?: (code: number, reason: string) => void;
  /** Frames dropped each way, for tests. */
  readonly dropped = { sent: 0, received: 0 };
  private armed = false;

  constructor(
    private readonly inner: Transport,
    private readonly conditions: NetworkConditions,
    private readonly clock: Clock = systemClock,
  ) {
    inner.onOpen = () => this.onOpen?.();
    inner.onMessage = (data) => {
      const drop = this.armed && this.roll();
      this.armed = true; // the first frame is the welcome
      if (drop) {
        this.dropped.received++;
        return;
      }
      this.clock.setTimeout(() => this.onMessage?.(data), this.conditions.latencyMs);
    };
    inner.onClose = (code, reason) => this.onClose?.(code, reason);
  }

  private roll(): boolean {
    return (this.conditions.random ?? Math.random)() < this.conditions.loss;
  }

  get state(): TransportState {
    return this.inner.state;
  }

  send(data: Uint8Array): void {
    if (this.armed && this.roll()) {
      this.dropped.sent++;
      return;
    }
    this.clock.setTimeout(() => this.inner.send(data), this.conditions.latencyMs);
  }

  close(code?: number, reason?: string): void {
    this.inner.close(code, reason);
  }
}
