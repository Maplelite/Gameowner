/**
 * Screen shake (B5.9b; design 18.5): a kick of some pixels that dies away, as an offset the
 * camera adds. Kicks add up to `maxPx`. The player's comfort switch (`comfort.shake`) scales
 * every kick: 1 as the game made it, 0 none at all.
 */
export class ScreenShake {
  /** The offset to add this frame, in map pixels. */
  readonly offset = { x: 0, y: 0 };
  private amplitude = 0;
  private time = 0;
  /** Kicks so far, and the biggest amplitude reached (tests, debugging). */
  kicks = 0;
  peak = 0;

  constructor(
    /** How much of each kick happens: the comfort switch. */
    public scale = 1,
    private readonly maxPx = 12,
    /** How fast it dies away, per second. */
    private readonly decay = 9,
  ) {}

  /** A kick of `px` pixels (a hit taken, a skill's `screen_shake`). */
  kick(px: number): void {
    const add = px * this.scale;
    if (add <= 0) return;
    this.amplitude = Math.min(this.maxPx, this.amplitude + add);
    this.kicks++;
    this.peak = Math.max(this.peak, this.amplitude);
  }

  get active(): boolean {
    return this.amplitude > 0.05;
  }

  update(dtMs: number): void {
    if (this.amplitude <= 0.05) {
      this.amplitude = 0;
      this.offset.x = 0;
      this.offset.y = 0;
      return;
    }
    this.time += dtMs;
    // Two unrelated wobbles, so it never swings along one line.
    this.offset.x = this.amplitude * Math.sin(this.time * 0.081);
    this.offset.y = this.amplitude * 0.7 * Math.sin(this.time * 0.067 + 1.3);
    this.amplitude *= Math.exp((-this.decay * dtMs) / 1000);
  }

  stop(): void {
    this.amplitude = 0;
    this.offset.x = 0;
    this.offset.y = 0;
  }
}
