import type { MapBounds } from '../../shared/protocol';

const GAIN = 12;
const DEADZONE = 5;

/**
 * Follow camera.
 *
 * The camera eases toward the target point only once it drifts more than five
 * pixels from the centre of the viewport, using a gain proportional to the
 * viewport size, then clamps the result to the map's bounds. A map narrower or
 * shorter than the viewport is centred instead of clamped.
 */
export class Camera {
  x = 0;
  y = 0;

  private vw = 800;
  private vh = 600;
  private bounds: MapBounds = { left: 0, top: 0, right: 0, bottom: 0 };

  setViewport(w: number, h: number): void {
    this.vw = Math.max(1, w);
    this.vh = Math.max(1, h);
  }

  setBounds(bounds: MapBounds): void {
    this.bounds = bounds;
  }

  /** Jump straight to the clamped position that centres the target. */
  snap(targetX: number, targetY: number): void {
    this.x = this.clampX(targetX - this.vw / 2);
    this.y = this.clampY(targetY - this.vh / 2);
  }

  /** Eases so that `(targetX, targetY)` lands in the middle of the viewport. */
  update(targetX: number, targetY: number, dt: number): void {
    const frames = Math.max(0, Math.min(dt, 0.05)) * 60;

    let nextX = this.x;
    const hdelta = targetX - this.vw / 2 - nextX;
    if (Math.abs(hdelta) >= DEADZONE) nextX += hdelta * Math.min(1, (GAIN / this.vw) * frames);

    let nextY = this.y;
    const vdelta = targetY - this.vh / 2 - nextY;
    if (Math.abs(vdelta) >= DEADZONE) nextY += vdelta * Math.min(1, (GAIN / this.vh) * frames);

    this.x = this.clampX(nextX);
    this.y = this.clampY(nextY);
  }

  private clampX(x: number): number {
    const { left, right } = this.bounds;
    if (right - left <= this.vw) return left + (right - left - this.vw) / 2;
    return Math.min(Math.max(x, left), right - this.vw);
  }

  private clampY(y: number): number {
    const { top, bottom } = this.bounds;
    if (bottom - top <= this.vh) return top + (bottom - top - this.vh) / 2;
    return Math.min(Math.max(y, top), bottom - this.vh);
  }
}
