import { describe, expect, it } from 'vitest';
import { bytesPerCall } from '../../../tests/support/alloc.js';
import { FramePacer, type FrameRate } from '../src/render/pacing.js';
import { FrameProbe, type FrameSummary } from '../src/render/probe.js';

/**
 * Drives a pacer with a fake screen: refreshes every 1000/hz ms (plus any jitter), as
 * requestAnimationFrame would. Returns the times of the refreshes that drew, and what
 * each drawn frame moved the world by.
 */
function run(
  rate: FrameRate,
  hz: number,
  ms: number,
  jitter: (i: number) => number = () => 0,
  pacer = new FramePacer(),
  /** How the browser rounds its timestamps. */
  round: (t: number) => number = (t) => t,
): { drawn: number[]; moved: number[]; pacer: FramePacer } {
  pacer.rate = rate;
  const drawn: number[] = [];
  const moved: number[] = [];
  const period = 1000 / hz;
  for (let i = 0; i * period <= ms; i++) {
    const now = round(1000 + i * period + jitter(i));
    const dt = pacer.tick(now);
    if (dt < 0) continue;
    drawn.push(now);
    moved.push(dt);
  }
  return { drawn, moved, pacer };
}

const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]!);
const drawnAfter = (times: number[], t: number) => times.filter((x) => x > t);

/**
 * A phone whose drawn frames cost `cost(random)` ms: the browser calls back on the first
 * refresh after the frame's work is done, so a slow frame stretches its gap to two or three
 * refreshes. Runs from `from` for `ms` at `rate`; returns the times of the drawn frames.
 */
function slowPhone(
  pacer: FramePacer,
  rate: FrameRate,
  hz: number,
  from: number,
  ms: number,
  cost: (random: number) => number,
): number[] {
  pacer.rate = rate;
  const period = 1000 / hz;
  let seed = 7;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const drawn: number[] = [];
  for (let i = Math.round(from / period); i * period < from + ms;) {
    const now = i * period;
    const busy = pacer.tick(now) >= 0 ? (drawn.push(now), cost(random())) : 0.05;
    i += Math.max(1, Math.ceil(busy / period));
  }
  return drawn;
}

/** Past the first refreshes, which draw while the screen's rate is measured. */
const settled = (times: number[]) => times.filter((t) => t > 1200);

describe('frame pacing (B2.19)', () => {
  it('draws 30 on a 60 Hz screen every 33.3 ms, with no drift', () => {
    const { drawn, pacer } = run(30, 60, 20_000);
    const steady = settled(drawn);
    for (const g of gaps(steady)) expect(g).toBeCloseTo(1000 / 30, 6);
    // 20 seconds later the frames are still on the 30 Hz grid: none gained or lost.
    const first = steady[0]!;
    steady.forEach((t, k) => expect(t).toBeCloseTo(first + (k * 1000) / 30, 6));
    expect(steady.length).toBeGreaterThan(30 * 19.5);
    expect([pacer.refreshHz, pacer.maxRate, pacer.effectiveRate]).toEqual([
      expect.closeTo(60, 3),
      60,
      30,
    ]);
  });

  it('draws 60 on a 120 Hz screen every 16.7 ms, and offers 120 there', () => {
    const { drawn, pacer } = run(60, 120, 10_000);
    const steady = settled(drawn);
    for (const g of gaps(steady)) expect(g).toBeCloseTo(1000 / 60, 6);
    const first = steady[0]!;
    steady.forEach((t, k) => expect(t).toBeCloseTo(first + (k * 1000) / 60, 6));
    expect(pacer.maxRate).toBe(120);
    // 120 there draws every refresh.
    const fast = run(120, 120, 2000);
    for (const g of gaps(settled(fast.drawn))) expect(g).toBeCloseTo(1000 / 120, 6);
  });

  it('keeps the rhythm when the timestamps jitter: no doubled or skipped frames', () => {
    // Up to 2 ms either way on a 120 Hz screen (a quarter of a refresh).
    const jitter = (i: number) => Math.sin(i * 12.9898) * 2;
    const { drawn } = run(60, 120, 10_000, jitter);
    const g = gaps(settled(drawn));
    expect(Math.min(...g)).toBeGreaterThan(12);
    expect(Math.max(...g)).toBeLessThan(21);
    // On average exactly every other refresh.
    expect(g.reduce((a, b) => a + b, 0) / g.length).toBeCloseTo(1000 / 60, 1);
  });

  it('draws every refresh at 60 on a 60 Hz screen, and caps 120 to what the screen shows', () => {
    const { drawn, pacer } = run(120, 60, 3000);
    for (const g of gaps(settled(drawn))) expect(g).toBeCloseTo(1000 / 60, 6);
    // A 60 Hz (or 90 Hz) screen does not offer 120.
    expect([pacer.maxRate, pacer.effectiveRate]).toEqual([60, 60]);
    expect(run(60, 90, 1000).pacer.maxRate).toBe(60);
  });

  it('holds the rate on average on a screen that is not a multiple of it', () => {
    // 60 on 144 Hz: 2.4 refreshes a frame, so gaps of 2 and 3 refreshes.
    const { drawn } = run(60, 144, 10_000);
    const steady = settled(drawn);
    const g = gaps(steady);
    for (const gap of g) expect([2, 3]).toContain(Math.round(gap / (1000 / 144)));
    const fps = ((steady.length - 1) * 1000) / (steady.at(-1)! - steady[0]!);
    expect(fps).toBeCloseTo(60, 0);
  });

  it('holds every rate on 75, 90, 100, 144 and 165 Hz screens, with exact or rounded timestamps', () => {
    // A frame exactly half-way between two refreshes (60 on 90 Hz is 1.5 refreshes) once
    // made every frame late and lost half a refresh each time: 45 fps at 60 on 90 Hz.
    // Chrome rounds timestamps to 0.1 ms without cross-origin isolation, and to 5 us with it.
    for (const round of [0, 0.1, 0.005]) {
      const exact = round === 0 ? (t: number) => t : (t: number) => Math.floor(t / round) * round;
      for (const hz of [75, 90, 100, 144, 165]) {
        for (const rate of [30, 60, 120] as const) {
          const { drawn, pacer } = run(rate, hz, 20_000, undefined, undefined, exact);
          const steady = drawn.filter((t) => t > 3000);
          const fps = ((steady.length - 1) * 1000) / (steady.at(-1)! - steady[0]!);
          const want = pacer.effectiveRate;
          expect([hz, rate, round, fps]).toEqual([hz, rate, round, expect.closeTo(want, 1)]);
          // Each gap is one of the two nearest whole refreshes: never a doubled frame.
          const ratio = hz / want;
          for (const gap of gaps(steady)) {
            const refreshes = Math.round((gap * hz) / 1000);
            expect(refreshes).toBeGreaterThanOrEqual(Math.floor(ratio));
            expect(refreshes).toBeLessThanOrEqual(Math.ceil(ratio));
          }
        }
      }
    }
  });

  it('counts a screen as an even multiple only within 2% of the rate', () => {
    // 30 on 144 Hz is 4.8 refreshes: every 5th would be a steady 28.8 fps, not 30.
    const slow = run(30, 144, 20_000);
    const s = drawnAfter(slow.drawn, 3000);
    expect(((s.length - 1) * 1000) / (s.at(-1)! - s[0]!)).toBeCloseTo(30, 1);
    // A 120 Hz screen measured at 116 Hz: 30 and 60 on average, not 29 and 58.
    for (const rate of [30, 60] as const) {
      const t = drawnAfter(run(rate, 116, 20_000).drawn, 3000);
      expect(((t.length - 1) * 1000) / (t.at(-1)! - t[0]!)).toBeCloseTo(rate, 1);
    }
    // 60 on 118 Hz is 1.7% off 2 refreshes: even frames at 59 beat 60 with a hitch.
    const near = gaps(drawnAfter(run(60, 118, 5000).drawn, 2000));
    for (const g of near) expect(g).toBeCloseTo(2000 / 118, 6);
  });

  it('measures the real refresh on a phone too slow for 60, and then holds a steady 30', () => {
    // A 60 Hz phone where a drawn frame takes 14 to 22 ms: a frame that runs past the next
    // refresh makes the browser skip it, so most gaps at 60 are two refreshes (33.3 ms).
    // Taken for the screen's refresh, they let the 30 setting draw fast frames 16.7 ms apart.
    for (const cost of [(r: number) => 14 + r * 8, (r: number) => 10 + r * 20]) {
      const pacer = new FramePacer();
      const sixty = slowPhone(pacer, 60, 60, 1000, 5000, cost);
      // The screen's real refresh, though most gaps are two refreshes.
      expect(pacer.refreshHz).toBeCloseTo(60, 0);
      expect(sixty.length).toBeGreaterThan(100);
      const thirty = slowPhone(pacer, 30, 60, 6000, 6000, cost);
      // Past the switch: every frame 33.3 ms after the one before.
      const steady = gaps(drawnAfter(thirty, 6500));
      expect(steady.length).toBeGreaterThan(150);
      for (const g of steady) expect(g).toBeCloseTo(1000 / 30, 6);
    }
    // A 120 Hz phone where no frame fits in 8.3 ms: at 60 it looks like a 60 Hz screen (and
    // offers no 120, which it could not draw); at 30 the skipped refreshes show 120 Hz.
    const pacer = new FramePacer();
    slowPhone(pacer, 60, 120, 1000, 5000, (r) => 9 + r * 9);
    expect(pacer.maxRate).toBe(60);
    const thirty = slowPhone(pacer, 30, 120, 6000, 6000, (r) => 9 + r * 9);
    expect(pacer.refreshHz).toBeCloseTo(120, 0);
    for (const g of gaps(drawnAfter(thirty, 6500))) expect(g).toBeCloseTo(1000 / 30, 6);
  });

  it('never draws sooner than 3/4 of an interval, even with the refresh measured too long', () => {
    const pacer = new FramePacer();
    // Gaps of 33.3 ms only: the pacer takes the screen for 30 Hz.
    const { drawn } = run(30, 30, 1000, undefined, pacer);
    expect(pacer.refreshHz).toBeCloseTo(30, 3);
    // The real screen is 60 Hz: a callback 16.7 ms after a drawn frame is too soon at 30.
    const at = drawn.at(-1)! + 1000 / 30;
    expect(pacer.tick(at)).toBeCloseTo(1000 / 30, 6);
    expect(pacer.tick(at + 1000 / 60)).toBe(-1);
    expect(pacer.tick(at + 2000 / 60)).toBeCloseTo(1000 / 30, 6);
  });

  it('starts the rhythm again after a late frame instead of catching up', () => {
    const pacer = new FramePacer();
    pacer.rate = 30;
    const drawn: number[] = [];
    const period = 1000 / 60;
    for (let i = 0; i < 240; i++) {
      // A 70 ms stall at refresh 120: the browser skips four refreshes.
      if (i > 120 && i < 125) continue;
      const now = i * period;
      if (pacer.tick(now) >= 0) drawn.push(now);
    }
    const g = gaps(drawn.filter((t) => t > 200));
    // Never two frames closer than one frame's interval, however late one was.
    expect(Math.min(...g)).toBeCloseTo(1000 / 30, 6);
    // The longest gap is the stall itself (up to the frame drawn before it): no more.
    expect(Math.max(...g)).toBeLessThanOrEqual(6 * period + 1e-6);
    // The same on a screen that is not a multiple (60 on 144 Hz): after a stall, or a
    // refresh the browser dropped, gaps stay at two refreshes or more, with no burst.
    const uneven = new FramePacer();
    const frames: number[] = [];
    const refresh = 1000 / 144;
    for (let i = 0; i < 1440; i++) {
      if ((i > 700 && i < 711) || i % 97 === 0) continue;
      const now = i * refresh;
      if (uneven.tick(now) >= 0) frames.push(now);
    }
    const u = gaps(frames.filter((t) => t > 200));
    expect(Math.min(...u)).toBeCloseTo(2 * refresh, 6);
    expect(((frames.length - 1) * 1000) / (frames.at(-1)! - frames[0]!)).toBeCloseTo(60, 0);
  });

  it('moves the world by real time, and by one frame after a pause', () => {
    const pacer = new FramePacer();
    const { moved } = run(30, 60, 2000, undefined, pacer);
    for (const dt of moved.slice(20)) expect(dt).toBeCloseTo(1000 / 30, 6);
    // The tab was hidden for five seconds: the next frame moves by one frame, not five seconds.
    expect(pacer.tick(1000 + 2000 + 5000)).toBeCloseTo(1000 / 30, 6);
    expect(pacer.restarted).toBe(true);
    expect(pacer.tick(1000 + 2000 + 5000 + 1000 / 60)).toBe(-1);
    expect(pacer.tick(1000 + 2000 + 5000 + 2000 / 60)).toBeCloseTo(1000 / 30, 6);
    expect(pacer.restarted).toBe(false);
    // So does a reset (the page shown again).
    pacer.reset();
    expect(pacer.tick(1000 + 2000 + 5000 + 3000 / 60)).toBeCloseTo(1000 / 30, 6);
  });

  it('changes rate at once', () => {
    const pacer = new FramePacer();
    const first = run(60, 120, 1000, undefined, pacer);
    expect(gaps(settled(first.drawn)).every((g) => Math.abs(g - 1000 / 60) < 1e-6)).toBe(true);
    pacer.rate = 30;
    const drawn: number[] = [];
    for (let i = 1; i <= 240; i++) {
      const now = 2000 + (i * 1000) / 120;
      if (pacer.tick(now) >= 0) drawn.push(now);
    }
    for (const g of gaps(drawn.slice(1))) expect(g).toBeCloseTo(1000 / 30, 6);
  });

  it('makes no objects per frame: pacing, recording and the overlay numbers', async () => {
    const pacer = new FramePacer();
    const probe = new FrameProbe();
    const summary: FrameSummary = { fps: 0, low: 0, worstMs: 0, cpuMs: 0, cpuP95Ms: 0, frames: 0 };
    // The timestamp in an array: a number kept in a closure would be boxed by the test.
    const now = new Float64Array(1);
    const frame = () => {
      now[0] = now[0]! + 1000 / 144;
      const since = pacer.tick(now[0]!);
      if (since >= 0) probe.record(now[0]!, since, 2.3, 1.1);
    };
    // A closure is about 90 bytes, an array more: what is left (about 25 bytes a frame) is
    // the engine boxing a number or two passed between functions.
    expect(await bytesPerCall(frame, 3000)).toBeLessThan(48);
    expect(await bytesPerCall(() => void probe.summary(now[0]!, summary), 300)).toBeLessThan(48);
  });
});
