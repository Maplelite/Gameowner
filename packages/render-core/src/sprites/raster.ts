/** A small RGBA pixel buffer for generating and compositing sprites without a canvas. */
export class Raster {
  readonly pixels: Uint8ClampedArray;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.pixels = new Uint8ClampedArray(width * height * 4);
  }

  set(x: number, y: number, c: readonly [number, number, number, number]): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.pixels[i] = c[0];
    this.pixels[i + 1] = c[1];
    this.pixels[i + 2] = c[2];
    this.pixels[i + 3] = c[3];
  }

  alpha(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return this.pixels[(y * this.width + x) * 4 + 3]!;
  }

  rect(
    x: number,
    y: number,
    w: number,
    h: number,
    c: readonly [number, number, number, number],
  ): void {
    for (let yy = Math.round(y); yy < Math.round(y + h); yy++) {
      for (let xx = Math.round(x); xx < Math.round(x + w); xx++) this.set(xx, yy, c);
    }
  }

  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    c: readonly [number, number, number, number],
  ): void {
    for (let yy = Math.floor(cy - ry); yy <= Math.ceil(cy + ry); yy++) {
      for (let xx = Math.floor(cx - rx); xx <= Math.ceil(cx + rx); xx++) {
        if (((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2 <= 1) this.set(xx, yy, c);
      }
    }
  }

  line(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    thickness: number,
    c: readonly [number, number, number, number],
  ): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
    const r = thickness / 2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.ellipse(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, r, c);
    }
  }

  /** Copies another raster in at (x, y), skipping transparent pixels. */
  draw(src: Raster, x: number, y: number): void {
    for (let sy = 0; sy < src.height; sy++) {
      for (let sx = 0; sx < src.width; sx++) {
        const i = (sy * src.width + sx) * 4;
        if (src.pixels[i + 3] === 0) continue;
        this.set(x + sx, y + sy, [
          src.pixels[i]!,
          src.pixels[i + 1]!,
          src.pixels[i + 2]!,
          src.pixels[i + 3]!,
        ]);
      }
    }
  }
}
