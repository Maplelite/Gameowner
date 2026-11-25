import type { RateLimit } from './protocol.js';

/**
 * A token bucket: refills `perSecond` tokens a second up to `burst` (default `perSecond`).
 * Each action takes one token; with none left the action waits or is refused.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;
  private readonly capacity: number;

  constructor(
    private readonly limit: RateLimit,
    now: number,
  ) {
    this.capacity = limit.burst ?? limit.perSecond;
    this.tokens = this.capacity;
    this.last = now;
  }

  private refill(now: number): void {
    this.tokens = Math.min(
      this.capacity,
      this.tokens + (Math.max(0, now - this.last) / 1000) * this.limit.perSecond,
    );
    this.last = Math.max(this.last, now);
  }

  take(now: number): boolean {
    this.refill(now);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  /** Milliseconds until a token is free; 0 when one is free now. */
  waitMs(now: number): number {
    this.refill(now);
    return this.tokens >= 1 ? 0 : Math.ceil(((1 - this.tokens) / this.limit.perSecond) * 1000);
  }

  /** True once the bucket has refilled: nothing would be lost by forgetting it. */
  full(now: number): boolean {
    this.refill(now);
    return this.tokens >= this.capacity;
  }
}

/**
 * "At most N per T" for many keys at once (characters, accounts, addresses): one token
 * bucket per key, made on first use. For actions a module paces beyond its message's rate
 * limit, such as trade requests, mail or uploads (design 2.6, 2.21.1). Keys whose bucket
 * has refilled are dropped by `sweep`, so the map stays small.
 */
export class Limiter {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly limit: RateLimit | (() => RateLimit),
    private readonly now: () => number = Date.now,
  ) {}

  private bucket(key: string | number): TokenBucket {
    const k = String(key);
    let b = this.buckets.get(k);
    if (!b) {
      if (this.buckets.size > 0 && this.buckets.size % 1024 === 0) this.sweep();
      const limit = typeof this.limit === 'function' ? this.limit() : this.limit;
      this.buckets.set(k, (b = new TokenBucket(limit, this.now())));
    }
    return b;
  }

  /** Spends one token for the key; false when none is left. */
  take(key: string | number): boolean {
    return this.bucket(key).take(this.now());
  }

  /** Milliseconds until the key may act again. */
  waitMs(key: string | number): number {
    const b = this.buckets.get(String(key));
    return b ? b.waitMs(this.now()) : 0;
  }

  forget(key: string | number): void {
    this.buckets.delete(String(key));
  }

  /** Drops the keys whose bucket has refilled. */
  sweep(): void {
    const now = this.now();
    for (const [k, b] of this.buckets) if (b.full(now)) this.buckets.delete(k);
  }

  get size(): number {
    return this.buckets.size;
  }
}
