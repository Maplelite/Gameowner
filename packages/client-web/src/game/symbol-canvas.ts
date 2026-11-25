/** Drawing on a guild symbol (B7.7, b77i): 16x16 RGBA, no page needed. */

/** The canvas: 16 by 16 pixels of RGBA. */
const SIZE = 16;
const BYTES = SIZE * SIZE * 4;

/** The 32 colours to start from (the DawnBringer 32 palette, a common pixel-art set). */
export const SYMBOL_PALETTE = [
  '#000000', '#222034', '#45283c', '#663931', '#8f563b', '#df7126', '#d9a066', '#eec39a',
  '#fbf236', '#99e550', '#6abe30', '#37946e', '#4b692f', '#524b24', '#323c39', '#3f3f74',
  '#306082', '#5b6ee1', '#639bff', '#5fcde4', '#cbdbfc', '#ffffff', '#9badb7', '#847e87',
  '#696a6a', '#595652', '#76428a', '#ac3232', '#d95763', '#d77bba', '#8f974a', '#8a6f30',
]; // prettier-ignore

export const TOOLS = [
  'pencil',
  'eraser',
  'fill',
  'picker',
  'line',
  'rect',
  'rectFill',
  'ellipse',
] as const;
export type Tool = (typeof TOOLS)[number];

export type Rgb = [number, number, number];
export const rgbOf = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
export const hexOf = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Pure drawing on 16x16 RGBA (tested on its own): every plot is mirrored as asked. */
export class SymbolCanvas {
  constructor(
    public px: Uint8Array = new Uint8Array(BYTES),
    public mirrorX = false,
    public mirrorY = false,
  ) {}

  private set(x: number, y: number, c: Rgb | null): void {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    if (c) this.px.set([c[0], c[1], c[2], 255], i);
    else this.px.fill(0, i, i + 4);
  }

  /** One pixel (null: clear), with its mirrors. */
  plot(x: number, y: number, c: Rgb | null): void {
    const xs = this.mirrorX ? [x, SIZE - 1 - x] : [x];
    const ys = this.mirrorY ? [y, SIZE - 1 - y] : [y];
    for (const a of xs) for (const b of ys) this.set(a, b, c);
  }

  /** The colour at a pixel, or null when clear. */
  at(x: number, y: number): Rgb | null {
    const i = (y * SIZE + x) * 4;
    return this.px[i + 3] === 0 ? null : [this.px[i]!, this.px[i + 1]!, this.px[i + 2]!];
  }

  line(x0: number, y0: number, x1: number, y1: number, c: Rgb | null): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.plot(x0, y0, c);
      if (x0 === x1 && y0 === y1) return;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }

  rect(x0: number, y0: number, x1: number, y1: number, c: Rgb | null, filled: boolean): void {
    const [l, r] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
    for (let y = t; y <= b; y++) {
      for (let x = l; x <= r; x++) {
        if (filled || x === l || x === r || y === t || y === b) this.plot(x, y, c);
      }
    }
  }

  /** An ellipse outline inside the box from (x0, y0) to (x1, y1). */
  ellipse(x0: number, y0: number, x1: number, y1: number, c: Rgb | null): void {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.abs(x1 - x0) / 2 + 0.5;
    const ry = Math.abs(y1 - y0) / 2 + 0.5;
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (d > 1) continue;
        // On the edge: a neighbour outside the ellipse.
        const out = (a: number, b: number) => ((a - cx) / rx) ** 2 + ((b - cy) / ry) ** 2 > 1;
        if (out(x + 1, y) || out(x - 1, y) || out(x, y + 1) || out(x, y - 1)) this.plot(x, y, c);
      }
    }
  }

  /** Fills the area of one colour (four-way) from a pixel. */
  fill(x: number, y: number, c: Rgb | null): void {
    const was = this.at(x, y);
    const same = (p: Rgb | null) =>
      p === null ? was === null : was !== null && p.every((v, i) => v === was[i]);
    if (c && was && c.every((v, i) => v === was[i])) return;
    if (!c && !was) return;
    const todo: [number, number][] = [[x, y]];
    const seen = new Set<number>();
    while (todo.length) {
      const [a, b] = todo.pop()!;
      if (a < 0 || b < 0 || a >= SIZE || b >= SIZE || seen.has(b * SIZE + a)) continue;
      seen.add(b * SIZE + a);
      if (!same(this.at(a, b))) continue;
      this.set(a, b, c);
      todo.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]);
    }
  }

  clear(): void {
    this.px.fill(0);
  }
}
