import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';

/**
 * Monster sheet builder (O2, O3). The client draws a monster from one square-framed sheet with
 * a row per direction (`up`, `left`, `down`, `right`) and its animations side by side
 * (`packages/client-web/public/assets/lpc-monsters/monsters.json`, B5.9b). The credited packs
 * in `assets/` come in many layouts, so this cuts the frames out of them, pads each to a square
 * (feet on the bottom edge), mirrors a facing the art lacks, keys out a plain background and
 * recolours. Nothing is drawn: every pixel comes from a credited pack.
 */

export type Dir = 'up' | 'left' | 'down' | 'right';
export const DIRS: Dir[] = ['up', 'left', 'down', 'right'];

/** A frame in a source image: x, y, width, height. */
export type Rect = [number, number, number, number];

/** What one direction shows: frame lists for each animation, and whether to mirror them. */
export interface DirFrames {
  idle: Rect[];
  walk: Rect[];
  /** Frames of its own attack; none replays the walk quickly. */
  attack?: Rect[];
  hurt?: Rect[];
  /** Take the frames from this file instead of the sheet's own (a separate attack sheet). */
  flip?: boolean;
}

export interface DeathSpec {
  /** A source file under `assets/`, and the frames of the fall in order. */
  file: string;
  frames: Rect[];
  frameMs?: number;
}

export interface SheetSpec {
  /** The name used in `sheet:<name>`. */
  key: string;
  /** The source file under `assets/`. */
  file: string;
  /** Per direction. A direction with `flip` is cut from the `from` direction's frames and mirrored. */
  dirs: Record<Dir, DirFrames | { from: Dir; flip: true }>;
  /** Extra source files for attack frames, keyed by the name a rect list is read from. */
  attackFile?: string;
  /** Pixels of this colour (and near it) become see-through. */
  keyOut?: [number, number, number];
  death?: DeathSpec;
  walkMs?: number;
  idleMs?: number;
  /** Drawn size as a multiple of the frame (art that is small in its pack). */
  scale?: number;
  /** Where the credit comes from: a folder under `assets/monster-packs` or `assets/lpc-packs`. */
  pack: string;
  /** Written as the credit line when the pack folder has no title. */
  note?: string;
}

export interface Recolour {
  /** Degrees to turn the hue. */
  hue?: number;
  sat?: number;
  val?: number;
  /** Mix this colour in by `amount` (0 to 1). */
  tint?: [number, number, number];
  amount?: number;
}

export interface VariantSpec {
  key: string;
  /** The sheet this one is made from. */
  from: string;
  /** Drawn size as a multiple of the frame (a boss drawn 2x). */
  scale?: number;
  recolour?: Recolour;
  /** Take the lower part of each frame from another sheet of the same layout (a tuxedo cat). */
  mix?: { with: string; below: number };
  pack?: string;
}

export interface SheetEntry {
  image: string;
  width: number;
  height: number;
  frame: number;
  foot: number;
  size?: number;
  rows: Record<Dir, number>;
  animations: Record<string, { start: number; frames: number; frameMs: number; loop: boolean }>;
  death?: {
    image: string;
    width: number;
    height: number;
    frame: number;
    columns: number;
    frames: number;
    frameMs: number;
    foot?: number;
    size?: number;
  };
}

export interface Built {
  entry: SheetEntry;
  /** The files to write, relative to the sheet folder. */
  files: Map<string, PNG>;
  /** Source pack folders to credit. */
  packs: string[];
}

const cache = new Map<string, PNG>();
export function readPng(path: string): PNG {
  let p = cache.get(path);
  if (!p) {
    const buf = readFileSync(path);
    // Some packs have bytes after the last chunk: cut them off.
    const end = buf.lastIndexOf('IEND');
    p = PNG.sync.read(end > 0 ? buf.subarray(0, end + 8) : buf);
    cache.set(path, p);
  }
  return p;
}

function blank(w: number, h: number): PNG {
  const p = new PNG({ width: w, height: h });
  p.data.fill(0);
  return p;
}

/** Copies a rect into `dst` at (dx, dy), optionally mirrored. */
function blit(src: PNG, r: Rect, dst: PNG, dx: number, dy: number, flip: boolean, key?: number[]) {
  const [rx, ry, rw, rh] = r;
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const sx = rx + x;
      const sy = ry + y;
      if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
      const si = (sy * src.width + sx) * 4;
      let a = src.data[si + 3]!;
      if (a === 0) continue;
      const red = src.data[si]!;
      const green = src.data[si + 1]!;
      const blue = src.data[si + 2]!;
      if (
        key &&
        Math.abs(red - key[0]!) + Math.abs(green - key[1]!) + Math.abs(blue - key[2]!) < 30
      )
        a = 0;
      if (a === 0) continue;
      const tx = dx + (flip ? rw - 1 - x : x);
      const ty = dy + y;
      if (tx < 0 || ty < 0 || tx >= dst.width || ty >= dst.height) continue;
      const di = (ty * dst.width + tx) * 4;
      dst.data[di] = red;
      dst.data[di + 1] = green;
      dst.data[di + 2] = blue;
      dst.data[di + 3] = a;
    }
  }
}

/** The rows of a frame with ink, so the feet and the unused margins can be found. */
function inkBounds(p: PNG, x0: number, y0: number, w: number, h: number) {
  let top = h;
  let bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (p.data[((y0 + y) * p.width + x0 + x) * 4 + 3]! > 0) {
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  return { top, bottom };
}

function evenUp(n: number): number {
  return n % 2 ? n + 1 : n;
}

export function buildSheet(spec: SheetSpec, assets: string): Built {
  const src = readPng(join(assets, spec.file));
  const key = spec.keyOut ? [...spec.keyOut] : undefined;
  const resolved = {} as Record<Dir, DirFrames>;
  for (const d of DIRS) {
    const v = spec.dirs[d];
    if ('from' in v) {
      const base = spec.dirs[v.from] as DirFrames;
      resolved[d] = { ...base, flip: true };
    } else resolved[d] = v;
  }
  const rects = (f: DirFrames) => [f.idle, f.walk, f.attack ?? [], f.hurt ?? []];
  let side = 0;
  let columns = 0;
  for (const d of DIRS) {
    const f = resolved[d];
    const all = rects(f).flat();
    for (const r of all) side = Math.max(side, r[2], r[3]);
    columns = Math.max(columns, all.length);
  }
  side = evenUp(side);
  const idleN = resolved.down.idle.length;
  const walkN = resolved.down.walk.length;
  const attackN = resolved.down.attack?.length ?? 0;
  const hurtN = resolved.down.hurt?.length ?? 0;
  const out = blank(columns * side, 4 * side);
  const rows = { up: 0, left: 1, down: 2, right: 3 } as Record<Dir, number>;
  const atkSrc = spec.attackFile ? readPng(join(assets, spec.attackFile)) : src;
  for (const d of DIRS) {
    const f = resolved[d];
    // Frames are put on a common floor: the lowest ink row of the direction's frames.
    const lists: [Rect[], PNG][] = [
      [f.idle, src],
      [f.walk, src],
      [f.attack ?? [], atkSrc],
      [f.hurt ?? [], src],
    ];
    let col = 0;
    for (const [list, img] of lists) {
      for (const r of list) {
        const ox = Math.floor((side - r[2]) / 2);
        const oy = side - r[3];
        blit(img, r, out, col * side + ox, rows[d] * side + oy, f.flip === true, key);
        col++;
      }
    }
  }
  // The feet: the least empty space under the ink over every frame.
  let foot = side;
  for (let row = 0; row < 4; row++) {
    for (let c = 0; c < columns; c++) {
      const b = inkBounds(out, c * side, row * side, side, side);
      if (b.bottom >= 0) foot = Math.min(foot, side - 1 - b.bottom);
    }
  }
  const files = new Map<string, PNG>();
  files.set(`${spec.key}.png`, out);
  const animations: SheetEntry['animations'] = {
    idle: { start: 0, frames: idleN, frameMs: spec.idleMs ?? 220, loop: true },
    walk: { start: idleN, frames: walkN, frameMs: spec.walkMs ?? 130, loop: true },
  };
  animations.attack =
    attackN > 0
      ? { start: idleN + walkN, frames: attackN, frameMs: 110, loop: false }
      : { start: idleN, frames: Math.min(3, walkN), frameMs: 110, loop: false };
  animations.hurt =
    hurtN > 0
      ? { start: idleN + walkN + attackN, frames: hurtN, frameMs: 300, loop: false }
      : { start: 0, frames: 1, frameMs: 300, loop: false };
  const entry: SheetEntry = {
    image: `${spec.key}.png`,
    width: out.width,
    height: out.height,
    frame: side,
    foot,
    rows,
    animations,
  };
  if (spec.death) {
    const dsrc = readPng(join(assets, spec.death.file));
    const frames = spec.death.frames;
    let dside = 0;
    for (const r of frames) dside = Math.max(dside, r[2], r[3]);
    dside = evenUp(dside);
    const strip = blank(frames.length * dside, dside);
    frames.forEach((r, i) =>
      blit(dsrc, r, strip, i * dside + Math.floor((dside - r[2]) / 2), dside - r[3], false, key),
    );
    let dfoot = dside;
    for (let i = 0; i < frames.length; i++) {
      const b = inkBounds(strip, i * dside, 0, dside, dside);
      if (b.bottom >= 0) dfoot = Math.min(dfoot, dside - 1 - b.bottom);
    }
    files.set(`${spec.key}-death.png`, strip);
    entry.death = {
      image: `${spec.key}-death.png`,
      width: strip.width,
      height: strip.height,
      frame: dside,
      columns: frames.length,
      frames: frames.length,
      frameMs: spec.death.frameMs ?? 90,
      foot: dfoot,
    };
  }
  if (spec.scale) {
    entry.size = side * spec.scale;
    if (entry.death) entry.death.size = entry.death.frame * spec.scale;
  }
  return { entry, files, packs: [spec.pack] };
}

function toHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
}

function fromHsv(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** A recoloured copy of an image (the credits of the source stand). */
export function recolour(img: PNG, how: Recolour): PNG {
  const out = blank(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3]!;
    if (a === 0) continue;
    let [h, s, v] = toHsv(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!);
    h = (h + (how.hue ?? 0) + 360) % 360;
    s = Math.min(1, s * (how.sat ?? 1));
    v = Math.min(1, v * (how.val ?? 1));
    let [r, g, b] = fromHsv(h, s, v);
    if (how.tint) {
      const k = how.amount ?? 0.4;
      r = r * (1 - k) + how.tint[0] * k;
      g = g * (1 - k) + how.tint[1] * k;
      b = b * (1 - k) + how.tint[2] * k;
    }
    out.data[i] = Math.round(r);
    out.data[i + 1] = Math.round(g);
    out.data[i + 2] = Math.round(b);
    out.data[i + 3] = a;
  }
  return out;
}

export function writePng(path: string, png: PNG): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, PNG.sync.write(png));
}

/** Turns a built sheet into a variant: recoloured, and drawn bigger. */
export function makeVariant(base: Built, v: VariantSpec, other?: Built): Built {
  const files = new Map<string, PNG>();
  const entry: SheetEntry = JSON.parse(JSON.stringify(base.entry)) as SheetEntry;
  const rename = (name: string) => `${v.key}${name.includes('-death') ? '-death' : ''}.png`;
  for (const [name, png] of base.files) {
    const next = rename(name);
    if (v.mix && other && name === entry.image) {
      files.set(next, mixBelow(png, other.files.get(other.entry.image)!, entry.frame, v.mix.below));
      entry.image = next;
      continue;
    }
    if (v.recolour) files.set(next, recolour(png, v.recolour));
    else files.set(name, png);
    if (name === entry.image) entry.image = v.recolour ? next : name;
    if (entry.death && name === entry.death.image) entry.death.image = v.recolour ? next : name;
  }
  if (v.scale) {
    entry.size = (entry.size ?? entry.frame) * v.scale;
    if (entry.death) entry.death.size = (entry.death.size ?? entry.death.frame) * v.scale;
  }
  return { entry, files, packs: v.pack ? [...base.packs, v.pack] : base.packs };
}

/** Frames of `top` with the part below `below` (0 to 1 of the ink's height) taken from `bottom`. */
function mixBelow(top: PNG, bottom: PNG, frame: number, below: number): PNG {
  const out = blank(top.width, top.height);
  top.data.copy(out.data);
  for (let fy = 0; fy < top.height; fy += frame) {
    for (let fx = 0; fx < top.width; fx += frame) {
      const b = inkBounds(top, fx, fy, frame, frame);
      if (b.bottom < 0) continue;
      const cut = Math.round(b.top + (b.bottom - b.top + 1) * below);
      for (let y = cut; y <= b.bottom; y++) {
        for (let x = 0; x < frame; x++) {
          const i = ((fy + y) * top.width + fx + x) * 4;
          if (top.data[i + 3]! > 0 && bottom.data[i + 3]! > 0) {
            for (let c = 0; c < 3; c++) out.data[i + c] = bottom.data[i + c]!;
          }
        }
      }
    }
  }
  return out;
}
