/**
 * Times per frame in milliseconds: the middle frame, the 90th, 95th and 99th percentiles
 * (the slowest 1% starts there) and the worst.
 */
export interface FrameTimes {
  frames: number;
  median: number;
  p90: number;
  p95: number;
  p99: number;
  worst: number;
}

/** What the frame-rate overlay shows: the worst frames, not only the average. */
export interface FrameSummary {
  /** Frames drawn in the last second. */
  fps: number;
  /**
   * 1% low: the frame rate of the slowest 1% of frames in the window (the average of their
   * frame times, as frames per second). A steady 60 keeps it near 60; a stutter drops it.
   */
  low: number;
  /** The slowest frame in the window: the time from the frame before it, in ms. */
  worstMs: number;
  /** CPU time per frame in the window (the frame's work and draw calls): median and p95. */
  cpuMs: number;
  cpuP95Ms: number;
  /** Frames in the window. */
  frames: number;
}

/**
 * A rolling record of drawn frames (B2.19): the time between frames (the whole frame, as
 * the player sees it), the CPU time around the frame's work and drawing, and the drawing
 * part alone. Fixed rings and a scratch array, so recording and summing up allocate nothing.
 */
export class FrameProbe {
  private readonly at: Float64Array;
  private readonly frame: Float32Array;
  private readonly cpu: Float32Array;
  private readonly draw: Float32Array;
  private readonly scratch: Float32Array;
  /** Frames recorded since the last reset. */
  private count = 0;

  constructor(
    /** Frames kept: 10 seconds at 120 fps. */
    readonly capacity = 1200,
    /** The overlay's window, in ms. */
    readonly windowMs = 10_000,
  ) {
    this.at = new Float64Array(capacity);
    this.frame = new Float32Array(capacity);
    this.cpu = new Float32Array(capacity);
    this.draw = new Float32Array(capacity);
    this.scratch = new Float32Array(capacity);
  }

  /**
   * One drawn frame at `at` (its requestAnimationFrame time): `frameMs` since the frame
   * before (NaN after a pause or for the first frame), its CPU time and the drawing part.
   */
  record(at: number, frameMs: number, cpuMs: number, drawMs: number): void {
    const i = this.count++ % this.capacity;
    this.at[i] = at;
    this.frame[i] = frameMs;
    this.cpu[i] = cpuMs;
    this.draw[i] = drawMs;
  }

  /** Forgets the frames so far (a test measures from a settled scene). */
  reset(): void {
    this.count = 0;
  }

  /** Copies one ring's values (in the window from `since`, if given) into the scratch array, sorted. */
  private sorted(ring: Float32Array, since = -Infinity): number {
    const n = Math.min(this.count, this.capacity);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const v = ring[i]!;
      if (this.at[i]! >= since && !Number.isNaN(v)) this.scratch[k++] = v;
    }
    // Sort only the filled part: the rest is set to infinity, which sorts last.
    this.scratch.fill(Infinity, k);
    this.scratch.sort();
    return k;
  }

  private quantile(k: number, q: number): number {
    return k === 0 ? 0 : this.scratch[Math.min(k - 1, Math.floor(q * k))]!;
  }

  /** The overlay's numbers at time `now`, written into `out`. Allocates nothing. */
  summary(now: number, out: FrameSummary): FrameSummary {
    const n = Math.min(this.count, this.capacity);
    let fps = 0;
    for (let i = 0; i < n; i++) if (this.at[i]! > now - 1000) fps++;
    out.fps = fps;
    const since = now - this.windowMs;
    const k = this.sorted(this.frame, since);
    // The slowest 1% of frames (at least one), averaged.
    const slow = Math.max(1, Math.floor(k / 100));
    let sum = 0;
    for (let i = k - slow; i < k; i++) sum += this.scratch[i]!;
    out.low = k === 0 ? 0 : 1000 / (sum / slow);
    out.worstMs = k === 0 ? 0 : this.scratch[k - 1]!;
    out.frames = k;
    const c = this.sorted(this.cpu, since);
    out.cpuMs = this.quantile(c, 0.5);
    out.cpuP95Ms = this.quantile(c, 0.95);
    return out;
  }

  /**
   * Times of the frames since the last reset (at most `capacity`): the CPU time of the whole
   * frame (`all`), of its drawing (`draw`), or the time between frames (`frame`).
   */
  times(part: 'all' | 'draw' | 'frame' = 'all'): FrameTimes {
    const ring = part === 'all' ? this.cpu : part === 'draw' ? this.draw : this.frame;
    const k = this.sorted(ring);
    return {
      frames: k,
      median: this.quantile(k, 0.5),
      p90: this.quantile(k, 0.9),
      p95: this.quantile(k, 0.95),
      p99: this.quantile(k, 0.99),
      worst: k === 0 ? 0 : this.scratch[k - 1]!,
    };
  }
}
