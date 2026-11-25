import { describe, expect, it } from 'vitest';
import {
  Backoff,
  Rejoin,
  REJOIN_REASONS,
  rejoinable,
  type Clock,
  type RejoinStep,
} from '../src/index.js';

/** A clock whose timers run when the test moves time on. */
class FakeClock implements Clock {
  at = 0;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private next = 1;
  now() {
    return this.at;
  }
  setTimeout(fn: () => void, ms: number) {
    const id = this.next++;
    this.timers.push({ at: this.at + ms, fn, id });
    return id;
  }
  clearTimeout(h: unknown) {
    this.timers = this.timers.filter((t) => t.id !== h);
  }
  get pending() {
    return this.timers.length;
  }
  /** Moves time on, running timers as they come due. */
  async advance(ms: number) {
    const end = this.at + ms;
    for (;;) {
      // A try that just ended schedules its wait from a promise callback.
      await flush();
      this.timers.sort((a, b) => a.at - b.at);
      const t = this.timers[0];
      if (!t || t.at > end) break;
      this.timers.shift();
      this.at = t.at;
      t.fn();
      await flush();
    }
    this.at = end;
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A rejoin whose tries answer from a list, recording when each ran. */
function harness(steps: RejoinStep[], windowMs = 30_000) {
  const clock = new FakeClock();
  const tries: number[] = [];
  let gaveUp: number | undefined;
  const rejoin = new Rejoin({
    windowMs,
    clock,
    backoff: new Backoff({ baseMs: 1000, maxMs: 8000, random: () => 1 }),
    attempt: async () => {
      tries.push(clock.at);
      return steps.shift() ?? 'retry';
    },
    onGiveUp: () => (gaveUp = clock.at),
  });
  return { clock, tries, rejoin, gaveUp: () => gaveUp !== undefined, gaveUpAt: () => gaveUp };
}

describe('coming back after a drop (B3.10b)', () => {
  it('comes back on its own only after a lost link, a restart or a busy server', () => {
    // A lost link, a silent server or a slow handshake; a restart or maintenance; a server
    // shedding load or not taking logins for a moment.
    expect([...REJOIN_REASONS].sort()).toEqual(
      [
        'closed',
        'timed_out',
        'handshake_timeout',
        'shutdown',
        'maintenance',
        'logins_closed',
        'server_busy',
      ].sort(),
    );
    for (const r of REJOIN_REASONS) expect(rejoinable(r)).toBe(true);
    // Idle, a second device, another character, taken over by a newer connection (two
    // would take turns), an old client, bad traffic, too many connections from the network
    // (each try counts against it), a kick: never.
    for (const r of [
      'idle',
      'logged_in_elsewhere',
      'one_per_device',
      'replaced',
      'client_outdated',
      'protocol_mismatch',
      'protocol_violation',
      'auth_failed',
      'too_many_connections',
      'kicked',
    ]) {
      expect(rejoinable(r)).toBe(false);
    }
  });

  it('waits longer after each failed try, up to a cap, with jitter', () => {
    const low = new Backoff({ baseMs: 1000, maxMs: 8000, random: () => 0 });
    const high = new Backoff({ baseMs: 1000, maxMs: 8000, random: () => 1 });
    expect([1, 2, 3, 4, 5].map(() => low.next())).toEqual([500, 1000, 2000, 4000, 4000]);
    expect([1, 2, 3, 4, 5].map(() => high.next())).toEqual([1000, 2000, 4000, 8000, 8000]);
    high.reset();
    expect(high.next()).toBe(1000);
  });

  it('tries at once, then after each wait, one try at a time, until one gets back in', async () => {
    const h = harness(['retry', 'retry', 'joined']);
    h.rejoin.now();
    // A second call while the try runs does nothing.
    h.rejoin.now();
    await h.clock.advance(10_000);
    expect(h.tries).toEqual([0, 1000, 3000]);
    expect(h.rejoin.done).toBe(true);
    expect(h.clock.pending).toBe(0);
    expect(h.gaveUp()).toBe(false);
  });

  it('stops at a try that says there is no point', async () => {
    const h = harness(['retry', 'stop']);
    h.rejoin.now();
    await h.clock.advance(20_000);
    expect(h.tries).toEqual([0, 1000]);
    expect(h.rejoin.done).toBe(true);
    expect(h.gaveUp()).toBe(false);
  });

  it('gives up when the window runs out, on time, not a whole wait later', async () => {
    const h = harness([], 5000);
    h.rejoin.now();
    await h.clock.advance(30_000);
    // Tries at 0, 1 s and 3 s; the next wait (4 s) would end past the window, so it gives
    // up just after the window ends instead.
    expect(h.tries).toEqual([0, 1000, 3000]);
    expect(h.gaveUpAt()).toBe(5001);
    expect(h.rejoin.done).toBe(true);
  });

  it('gives up at the end of the window while paused with the page in front (no network)', async () => {
    const h = harness([], 5000);
    h.rejoin.now();
    await h.clock.advance(500);
    h.rejoin.pause();
    await h.clock.advance(10_000);
    expect(h.tries).toEqual([0]);
    expect(h.gaveUpAt()).toBe(5001);
    expect(h.rejoin.done).toBe(true);
    expect(h.clock.pending).toBe(0);

    // Paused while a try is out: the window still ends once it is back.
    const out = harness([], 5000);
    out.rejoin.now();
    out.rejoin.pause();
    await out.clock.advance(10_000);
    expect(out.tries).toEqual([0]);
    expect(out.gaveUpAt()).toBe(5001);
  });

  it('runs no tries while paused, and on coming back tries at once or gives up by the clock', async () => {
    const h = harness(['retry', 'joined']);
    h.rejoin.pause();
    await h.clock.advance(5000);
    expect(h.tries).toEqual([]);
    // In front again: no timers ran in the background, the clock still says how long it was.
    h.rejoin.now();
    await flush();
    expect(h.tries).toEqual([5000]);
    await h.clock.advance(2000);
    expect(h.tries).toEqual([5000, 6000]);
    expect(h.rejoin.done).toBe(true);

    const late = harness([]);
    late.rejoin.pause();
    late.clock.at = 31_000;
    late.rejoin.now();
    expect(late.tries).toEqual([]);
    expect(late.gaveUp()).toBe(true);
  });

  it('goes on after a try that was running when the app went away and came back', async () => {
    const h = harness(['retry', 'joined']);
    h.rejoin.now();
    // Away and back while the first try is still out.
    h.rejoin.pause();
    h.rejoin.now();
    await h.clock.advance(5000);
    expect(h.tries).toEqual([0, 1000]);
    expect(h.rejoin.done).toBe(true);
  });

  it('treats a try that throws as one to repeat, and stops for good when cancelled', async () => {
    const clock = new FakeClock();
    let tries = 0;
    const rejoin = new Rejoin({
      windowMs: 30_000,
      clock,
      backoff: new Backoff({ random: () => 1 }),
      attempt: async () => {
        tries++;
        throw new Error('network');
      },
      onGiveUp: () => {},
    });
    rejoin.now();
    await clock.advance(1000);
    expect(tries).toBe(2);
    rejoin.cancel();
    await clock.advance(20_000);
    expect(tries).toBe(2);
    expect(clock.pending).toBe(0);
  });
});
