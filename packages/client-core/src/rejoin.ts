import { systemClock, type Clock } from './platform.js';

/**
 * Disconnects the client comes back from on its own (design 2.26.2, B3.10b): the socket
 * ended with no reason given (`closed`: the signal went, the app went to the background),
 * the server heard nothing for too long, or it is restarting, in maintenance, shedding
 * load or turning logins away for a moment. Any other reason (idle, logged in elsewhere,
 * another character on the device, taken over by a newer connection, an outdated client,
 * too many bad messages or connections from the network, a GM's kick) ends play: the
 * player sees why and chooses what to do. Too many connections is not tried again on its
 * own: the gateway counts every try from the address, so trying again keeps it refused.
 */
export const REJOIN_REASONS: ReadonlySet<string> = new Set([
  'closed',
  'timed_out',
  'handshake_timeout',
  'shutdown',
  'maintenance',
  'logins_closed',
  'server_busy',
]);

export function rejoinable(reason: string): boolean {
  return REJOIN_REASONS.has(reason);
}

export interface BackoffOptions {
  /** The first wait's upper end, in milliseconds. */
  baseMs?: number;
  /** The longest wait. */
  maxMs?: number;
  random?: () => number;
}

/**
 * Waits between tries that double up to a cap, each a random time between half of it and
 * all of it (design 2.26.2: "Reconnecting clients back off with jitter"), so clients that
 * lost the server together do not all come back in the same instant.
 */
export class Backoff {
  private tries = 0;
  private readonly opts: Required<BackoffOptions>;

  constructor(options: BackoffOptions = {}) {
    this.opts = { baseMs: 1000, maxMs: 8000, random: Math.random, ...options };
  }

  next(): number {
    const cap = Math.min(this.opts.maxMs, this.opts.baseMs * 2 ** this.tries);
    this.tries = Math.min(this.tries + 1, 30);
    return cap / 2 + (this.opts.random() * cap) / 2;
  }

  reset(): void {
    this.tries = 0;
  }
}

/** How one try ended: back in, try again later, or no point trying again. */
export type RejoinStep = 'joined' | 'retry' | 'stop';

export interface RejoinOptions {
  /** One try to come back (in the browser: a new ticket, a new connection, the token). */
  attempt(): Promise<RejoinStep>;
  /** How long the server keeps the player's place after the drop (sessions' `resumeMs`). */
  windowMs: number;
  /** The window ran out before a try got back in. */
  onGiveUp(): void;
  /** A try starts; `n` counts from 1. */
  onTry?(n: number): void;
  clock?: Clock;
  backoff?: Backoff;
}

/**
 * Coming back after a drop (B3.10b): one try at a time, with backoff, until a try gets back
 * in, one says there is no point, or the window runs out. The window is read from the clock
 * before each try, not from timers having fired: a phone in the background runs none, and
 * when it comes back `now()` tries at once or gives up. While paused (no network) it still
 * gives up when the window ends, if timers run.
 */
export class Rejoin {
  readonly startedAt: number;
  tries = 0;
  private readonly clock: Clock;
  private readonly backoff: Backoff;
  private timer: unknown;
  private running = false;
  private finished = false;
  private paused = false;

  constructor(private readonly opts: RejoinOptions) {
    this.clock = opts.clock ?? systemClock;
    this.backoff = opts.backoff ?? new Backoff();
    this.startedAt = this.clock.now();
  }

  /** Back in, given up or cancelled. */
  get done(): boolean {
    return this.finished;
  }

  /** Waiting for the next try (not running one, not paused). */
  get waiting(): boolean {
    return !this.finished && !this.running && !this.paused;
  }

  /**
   * Tries now (the network is back, the app is in front again), skipping the wait. During a
   * try it only lifts a pause, so the waits go on after that try.
   */
  now(): void {
    if (this.finished) return;
    this.paused = false;
    if (this.running) return;
    this.clearTimer();
    if (this.clock.now() - this.startedAt > this.opts.windowMs) {
      this.finished = true;
      this.opts.onGiveUp();
      return;
    }
    this.running = true;
    this.tries++;
    this.opts.onTry?.(this.tries);
    this.opts.attempt().then(
      (step) => this.after(step),
      () => this.after('retry'),
    );
  }

  /** No tries until `now()` (the app went to the background, the network is gone). */
  pause(): void {
    if (this.finished) return;
    this.paused = true;
    this.clearTimer();
    if (!this.running) this.giveUpAtEnd();
  }

  cancel(): void {
    this.finished = true;
    this.clearTimer();
  }

  private after(step: RejoinStep): void {
    this.running = false;
    if (this.finished) return;
    if (step !== 'retry') {
      this.finished = true;
      return;
    }
    if (this.paused) {
      this.giveUpAtEnd();
      return;
    }
    const left = this.startedAt + this.opts.windowMs - this.clock.now();
    // Past the window's end the next call gives up, so it is not left waiting a full backoff.
    const wait = Math.max(0, Math.min(this.backoff.next(), left + 1));
    this.timer = this.clock.setTimeout(() => {
      this.timer = undefined;
      this.now();
    }, wait);
  }

  /** Paused: no tries, but the window still ends (owner: "otherwise ... character select"). */
  private giveUpAtEnd(): void {
    const left = this.startedAt + this.opts.windowMs - this.clock.now();
    this.timer = this.clock.setTimeout(
      () => {
        this.timer = undefined;
        if (this.finished || this.running) return;
        if (this.clock.now() - this.startedAt > this.opts.windowMs) {
          this.finished = true;
          this.opts.onGiveUp();
        } else this.giveUpAtEnd();
      },
      Math.max(0, left + 1),
    );
  }

  private clearTimer(): void {
    if (this.timer === undefined) return;
    this.clock.clearTimeout(this.timer);
    this.timer = undefined;
  }
}
