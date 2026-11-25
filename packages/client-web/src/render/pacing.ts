/**
 * Frame pacing (B2.19). The player picks a frame rate (owner, 30 October: effects are never
 * cut to buy frames); the browser calls back on every screen refresh, and the pacer says
 * which refreshes draw, so frames come at the chosen rate, evenly.
 *
 * - **Even multiples** (60 on a 120 Hz screen, 30 on 60 Hz): every Nth refresh draws. Each
 *   decision counts from the last drawn refresh, so jitter in the timestamps never doubles
 *   or skips a frame, and there is nothing to drift. A screen within 2% of a multiple counts
 *   as one (59 on a 118 Hz screen): even frames a hair slow beat the exact rate with a hitch.
 * - **Other screens** (60 on 75, 90 or 144 Hz; 30 on 144 Hz): a time accumulator keeps the
 *   chosen rate on average; the gaps alternate between the two nearest whole refreshes
 *   (13.9 and 20.8 ms for 60 on 144 Hz), as they must.
 * - **Late frames** (a long frame, a stall) bring no burst of frames to catch up: the next
 *   frame comes at least an interval less a refresh after the late one.
 * - **A pause** (a hidden tab, where the browser stops calling back) longer than a second
 *   restarts as if the page had just opened: the first frame back moves the world by one
 *   frame, not by the whole pause.
 * - **The screen's refresh** is measured from the callbacks themselves. A frame that runs
 *   past a refresh (a phone too slow for 60) makes the browser skip one, so its gap is two
 *   refreshes: the refresh is the shortest common gap, not the median, and a frame is never
 *   drawn sooner than three quarters of its interval after the last.
 *
 * Pure (timestamps in, decisions out), so tests drive it with a fake clock.
 */

/** The rates a player can pick; 120 only where the screen refreshes that fast. */
export const FRAME_RATES = [30, 60, 120] as const;
export type FrameRate = (typeof FRAME_RATES)[number];
export const DEFAULT_FRAME_RATE: FrameRate = 60;

/** A screen this fast or faster can show 120 (a 120 Hz phone, measured with some slack). */
const MIN_HZ_FOR_120 = 105;
/** Refresh gaps measured, and how often the measure is updated (refreshes). */
const REFRESH_SAMPLES = 120;
const REMEASURE_EVERY = 30;
/** Until this many gaps are measured, every refresh draws. */
const MIN_SAMPLES = 8;
/** A gap longer than this is a pause, not a slow frame. */
const PAUSE_MS = 1000;
/** Whole refreshes within 2% of the frame interval count as an even multiple. */
const EVEN = 0.02;
/** A gap this close to a guess (a quarter either way) belongs to it. */
const NEAR = 0.25;
/** A shorter refresh than the median is believed when at least this share of gaps has it. */
const SHARE = 0.1;
/** Never draw sooner than this share of the frame interval after the last drawn frame. */
const EARLIEST = 0.75;

export class FramePacer {
  private target: FrameRate = DEFAULT_FRAME_RATE;
  /** The last refresh seen and the last one drawn. */
  private lastRefresh = NaN;
  private lastDrawn = NaN;
  /** When the next frame is due (the accumulator, for screens that are not a multiple). */
  private due = NaN;
  /** Gaps not measured yet are NaN, which sorts last. */
  private readonly gaps = new Float32Array(REFRESH_SAMPLES).fill(NaN);
  private readonly sorted = new Float32Array(REFRESH_SAMPLES);
  private gapCount = 0;
  private sinceMeasure = 0;
  /** Time between the screen's refreshes; until measured, every refresh draws. */
  refreshMs = NaN;
  /** The last drawn frame restarted the rhythm (first frame, or back from a pause). */
  restarted = true;

  /** The rate asked for. */
  get rate(): FrameRate {
    return this.target;
  }

  set rate(rate: FrameRate) {
    if (rate === this.target) return;
    this.target = rate;
    this.due = NaN;
  }

  /** The screen's refresh rate, once measured (Hz). */
  get refreshHz(): number {
    return 1000 / this.refreshMs;
  }

  /** The highest rate this screen can show: 120 on a screen of about 120 Hz or faster. */
  get maxRate(): FrameRate {
    return this.refreshHz >= MIN_HZ_FOR_120 ? 120 : 60;
  }

  /** The rate frames come at: the one asked for, or the highest this screen can show. */
  get effectiveRate(): FrameRate {
    return Math.min(this.target, this.maxRate) as FrameRate;
  }

  /** Starts again on the next refresh (the page was hidden: the browser stopped calling). */
  reset(): void {
    this.lastRefresh = NaN;
    this.lastDrawn = NaN;
    this.due = NaN;
  }

  /**
   * One screen refresh at `now` (the requestAnimationFrame timestamp, ms). Returns the time
   * since the last drawn frame when this refresh draws (the time the world moves by), or
   * -1 when it is skipped.
   */
  tick(now: number): number {
    this.measure(now);
    const since = now - this.lastDrawn;
    if (!(since <= PAUSE_MS)) {
      // The first frame, or back from a pause: draw, and move by one frame.
      this.restarted = true;
      this.lastDrawn = now;
      this.due = NaN;
      return 1000 / this.effectiveRate;
    }
    if (!this.draws(now, since)) return -1;
    this.restarted = false;
    this.lastDrawn = now;
    return since;
  }

  private draws(now: number, since: number): boolean {
    const refresh = this.refreshMs;
    if (Number.isNaN(refresh)) return true;
    const interval = 1000 / this.effectiveRate;
    const n = Math.max(1, Math.round(interval / refresh));
    if (interval < refresh || Math.abs(n * refresh - interval) <= EVEN * interval) {
      // Every nth refresh: at least n - 1/2 refreshes since the last drawn one. Every
      // refresh (or a screen slower than the rate): every callback draws, but none sooner
      // than 3/4 of an interval, in case the refresh was measured too long.
      if (since < (n === 1 ? EARLIEST * interval : (n - 0.5) * refresh)) return false;
      // Where the accumulator carries on from, should a new measure of the screen need it.
      this.due = now + interval;
      return true;
    }
    if (Number.isNaN(this.due)) this.due = now;
    // Due within half a refresh: this refresh is the closest one.
    if (now < this.due - refresh / 2) return false;
    // The next one is due an interval on: on time, the rhythm holds (a refresh exactly
    // half-way counts either side); late, it comes at least an interval less a refresh
    // after this one, so there is no burst to catch up.
    this.due = Math.max(this.due + interval, now + interval - refresh / 2);
    return true;
  }

  /** Measures the screen's refresh from the gaps between the last 120 refreshes. */
  private measure(now: number): void {
    const gap = now - this.lastRefresh;
    this.lastRefresh = now;
    // Pauses and stalls are not the screen's rate.
    if (!(gap > 0 && gap < 50)) return;
    this.gaps[this.gapCount++ % REFRESH_SAMPLES] = gap;
    const n = Math.min(this.gapCount, REFRESH_SAMPLES);
    if (n < MIN_SAMPLES || (++this.sinceMeasure < REMEASURE_EVERY && n > MIN_SAMPLES)) return;
    this.sinceMeasure = 0;
    this.sorted.set(this.gaps);
    this.sorted.sort();
    // The median gap may be two or three refreshes (a slow frame makes the browser skip
    // one): a third or a half of it is the refresh when enough gaps are that short.
    const median = this.sorted[n >> 1]!;
    const least = Math.max(2, Math.ceil(n * SHARE));
    this.refreshMs =
      this.near(n, median / 3, least) ??
      this.near(n, median / 2, least) ??
      this.near(n, median, 1)!;
  }

  /**
   * The mean of the measured gaps near `guess` (within a quarter of it), when at least
   * `least` of them are; a mean, not a median, so timestamps the browser rounds (to 0.1 ms
   * without cross-origin isolation) still give the exact refresh.
   */
  private near(n: number, guess: number, least: number): number | undefined {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const g = this.sorted[i]!;
      if (Math.abs(g - guess) <= NEAR * guess) {
        sum += g;
        count++;
      }
    }
    return count >= least ? sum / count : undefined;
  }
}
