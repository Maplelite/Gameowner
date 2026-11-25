import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPng, type Dir, type Rect } from './build.js';
import { ASSETS, sheetSpecs } from './specs.js';

/**
 * Monster sheets cut from the rows their art really has (worker block s1; the requests in
 * docs/game/requests.md, "Animal sheets"): the gray mouse, the eagle and the white and black
 * cats once read the wrong rows (a walk facing the other way, a magenta cell, two birds in a
 * frame). Each facing's frames are named here by the source cell they must come from.
 */

const OUT = join(import.meta.dirname, '../../packages/client-web/public/assets/lpc-monsters');
const ANIMALS =
  'lpc-packs/lpc-animals-2022/lpc animals 2022 v1.1/individual creature spritesheets/';
const DIRS: Dir[] = ['up', 'left', 'down', 'right'];
const MP = 'monster-packs/';
const MUSCLE = `${MP}muscleman-ogre-minotaur-reemax/`;
const MINOTAUR_AXE = (c: string) =>
  `${MP}minotaur-with-axe/minotaur_spritesheets_1/minotaurus_spritesheet_${c}.png`;
const ANIMAL = { up: 0, left: 1, right: 2, down: 3 };
const BEAR = { up: 0, right: 1, left: 2, down: 3 };
const NESW = { up: 0, right: 1, down: 2, left: 3 };
const SWEN = { down: 0, left: 1, right: 2, up: 3 };
/** The 3 by 4 sheets walked 0, 1, 2, 1 with the middle frame at rest. */
const STD = { x0: 0, walk: [0, 1, 2, 1], idle: [1] };
const GOBLIN = {
  x0: 0,
  w: 64,
  h: 64,
  cols: 8,
  rows: { down: 0, right: 1, up: 2, left: 3 },
  attack: [8, 9, 10],
};
const AXE_MINOTAUR = {
  x0: 0,
  w: 96,
  h: 96,
  cols: 4,
  idle: [0, 1],
  idleRow: 0,
  rows: { down: 1, right: 1 },
  mirror: { up: 'right', left: 'right' } as Partial<Record<Dir, Dir>>,
};
const FROGMAN = { x0: 0, w: 80, h: 96, cols: 6, rows: { up: 4, left: 5, down: 6, right: 7 } };
/** Six cells of a five-across strip, from cell `from`. */
const strip = (from: number): [number, number][] =>
  Array.from({ length: 6 }, (_, i) => [Math.floor((from + i) / 5), (from + i) % 5]);

/**
 * The source row of each facing; `mirror` facings are another facing flipped. Each facing's
 * walk is the `walk` columns of its row (default the first `cols`, default 3), its idle the
 * `idle` columns (default the first walk column) of `idleRow` (default its own row); `cells`
 * names a facing's walk cells one by one where they run across rows.
 */
interface Cut {
  file: string;
  x0: number;
  cols?: number;
  walk?: number[];
  idle?: number[];
  idleRow?: number;
  /** The cell's width and height (default 32). */
  w?: number;
  h?: number;
  rows: Partial<Record<Dir, number>>;
  cells?: Partial<Record<Dir, [row: number, col: number][]>>;
  mirror?: Partial<Record<Dir, Dir>>;
  /** Attack columns, on the facing's own row. */
  attack?: number[];
}
const CUTS: Record<string, Cut> = {
  // Row 0 rest poses, row 1 the walk to the right (a magenta filler in column 3), 2 back, 3 front.
  mouse: {
    file: `${ANIMALS}mouse, gray.png`,
    x0: 0,
    rows: { right: 1, up: 2, down: 3 },
    mirror: { left: 'right' },
  },
  // Every bird of the pack: flying left, up, down, right, then perched in the same order.
  eagle: {
    file: 'lpc-packs/lpc-birds/bird_2_eagle.png',
    x0: 0,
    rows: { left: 0, up: 1, down: 2, right: 3 },
  },
  // Row 0 faces right, 1 the back, 2 the walk towards the viewer, 3 faces left, 4 sits down.
  'cat-white': {
    file: 'lpc-packs/lpc-cats-and-dogs/cat_0.png',
    x0: 0,
    rows: { right: 0, up: 1, down: 2, left: 3 },
  },
  'cat-black': {
    file: 'lpc-packs/lpc-cats-and-dogs/cat_0.png',
    x0: 384,
    rows: { right: 0, up: 1, down: 2, left: 3 },
  },
  // Row 0 the front (its eyes), 1 faces left, 2 faces right, 3 the back; four walk frames.
  'mushroom-walker': {
    file: `${ANIMALS}mushroom walker (Sevarihk).png`,
    x0: 0,
    cols: 4,
    rows: { down: 0, left: 1, right: 2, up: 3 },
  },
  // Row 0 the front (its face, the tail curled up behind), 1 faces left, 2 faces right, 3 the
  // back (the tail towards the viewer); 80x64 cells, six walk frames.
  'giant-rat': {
    file: `${ANIMALS}giant rat (Sevarihk).png`,
    x0: 0,
    w: 80,
    h: 64,
    cols: 6,
    rows: { down: 0, left: 1, right: 2, up: 3 },
  },
  // s1c, the admin's review of s1. Back, left, right, front; the back and front rows have four
  // frames and the pack's magenta filler in column 4.
  lion: { file: `${ANIMALS}lion.png`, x0: 0, w: 64, h: 64, cols: 4, rows: ANIMAL },
  lioness: { file: `${ANIMALS}lioness.png`, x0: 0, w: 64, h: 64, cols: 4, rows: ANIMAL },
  // Back, faces right, faces left, front.
  'bear-black': { file: `${ANIMALS}bear, black.png`, x0: 0, w: 64, h: 64, cols: 4, rows: BEAR },
  'bear-grizzly': {
    file: `${ANIMALS}bear, grizzly.png`,
    x0: 0,
    w: 64,
    h: 64,
    cols: 4,
    rows: BEAR,
  },
  'bear-polar': { file: `${ANIMALS}bear, polar.png`, x0: 0, w: 64, h: 64, cols: 4, rows: BEAR },
  // Back, faces right, front, faces left; three frames walked 0, 1, 2, 1.
  hen: { ...STD, file: `${MP}lpc-chicken-rework/chicken_6.png`, rows: NESW },
  rat: { ...STD, file: `${MP}rodents-rat-rework/rat_1.png`, rows: NESW },
  fox: { ...STD, file: `${MP}fox-wolf-pack-rework/fox_3.png`, w: 48, h: 64, rows: NESW },
  'fox-bright': {
    ...STD,
    file: `${MP}fox-wolf-pack-rework/fox-bright.png`,
    w: 48,
    h: 64,
    rows: NESW,
  },
  // Front, faces left, faces right, back.
  treant: { file: `${MP}treant-monster-reemax/treant.png`, x0: 0, h: 64, rows: SWEN },
  raven: { file: `${MP}lpc-raven-and-seagull/birds_0.png`, x0: 96, h: 64, rows: SWEN },
  gull: { file: `${MP}lpc-raven-and-seagull/birds_0.png`, x0: 0, h: 64, rows: SWEN },
  spiderling: { file: `${MP}giant-spider-32x32/spider_3.png`, x0: 0, cols: 6, rows: SWEN },
  ectoplasm: { ...STD, file: `${MP}animated-filthy-ectoplasm/ghost_3.png`, h: 64, rows: SWEN },
  // The tail points up (it swims down), trails right (left), trails left (right), points down.
  ray: {
    file: `${MP}stingray-sprite-animated-4-directional/rochen.png`,
    x0: 0,
    w: 98,
    h: 94,
    cols: 4,
    rows: SWEN,
  },
  // Front, faces right, back, faces left (row 4 the death); eight walk frames, then the thrust.
  goblin: { ...GOBLIN, file: `${MP}lpc-goblin/goblinsword.png` },
  'goblin-slinger': { ...GOBLIN, file: `${MP}lpc-goblin/goblin_0.png` },
  // Back, faces left, front, faces right.
  centaur: {
    file: `${MP}lpc-centaur-walk-cycle/Centaur.png`,
    x0: 0,
    w: 128,
    h: 128,
    cols: 7,
    rows: { up: 0, left: 1, down: 2, right: 3 },
  },
  // Drawn from the side facing right: rest poses in row 0, the walk in row 1.
  'minotaur-frost': { ...AXE_MINOTAUR, file: MINOTAUR_AXE('frost') },
  'minotaur-lava': { ...AXE_MINOTAUR, file: MINOTAUR_AXE('lava') },
  // 80x96 cells; rows 4-7 the walk: back, faces left, front, faces right.
  frogman: { ...FROGMAN, file: `${MP}lpc-frogman/frogman_1.png` },
  'frogman-crown': { ...FROGMAN, file: `${MP}lpc-frogman/frogman_crown.png` },
  // Row 0 faces right, 1 the front, 2 the back; no row faces left.
  wartotaur: {
    file: `${MP}wartotaur-4-directions/taur_walk_1.png`,
    x0: 0,
    w: 128,
    h: 128,
    cols: 4,
    rows: { right: 0, down: 1, up: 2 },
    mirror: { left: 'right' },
  },
  // Three 32 px frames a row, then a 48 px portrait; front, faces left, faces right, back.
  viking: { ...STD, file: `${MUSCLE}viking_0.png`, h: 64, rows: SWEN },
  hulk: { ...STD, file: `${MUSCLE}bigzombie.png`, h: 64, rows: SWEN },
  ogre: { ...STD, file: `${MUSCLE}minotaur.png`, h: 64, rows: SWEN },
  // The zombie in columns 0-2 (the skeleton after it); front, faces left, faces right, back.
  'zombie-old': {
    file: `${MP}zombie-and-skeleton-32x48-reemax/zombie_n_skeleton2.png`,
    x0: 0,
    h: 64,
    rows: SWEN,
  },
  // 128 px cells, five a row, read as one strip of six frames a facing: down, up, left, right.
  centipede: {
    file: `${MP}lpc-centipede/lpc_centipede/_LPC_ Centipede/png/lpc_centipede.png`,
    x0: 0,
    w: 128,
    h: 128,
    rows: {},
    cells: { down: strip(0), up: strip(6), left: strip(12), right: strip(18) },
  },
};
const cell = (c: Cut, row: number, col: number): Rect => {
  const w = c.w ?? 32;
  const h = c.h ?? 32;
  return [c.x0 + col * w, row * h, w, h];
};
/** A bigger drawing, and the sheet whose image (and cut) it shares. */
const SHARED: Record<string, string> = { 'giant-rat-old': 'giant-rat' };

/** A facing's walk, idle and attack cells in the source. */
function cellsOf(c: Cut, d: Dir): { walk: Rect[]; idle: Rect[]; attack: Rect[] } {
  const listed = c.cells?.[d];
  if (listed) {
    const walk = listed.map(([r, col]) => cell(c, r, col));
    return { walk, idle: [walk[0]!], attack: [] };
  }
  const row = c.rows[d]!;
  const cols = c.walk ?? Array.from({ length: c.cols ?? 3 }, (_, i) => i);
  const walk = cols.map((col) => cell(c, row, col));
  const idle = c.idle ? c.idle.map((col) => cell(c, c.idleRow ?? row, col)) : [walk[0]!];
  return { walk, idle, attack: (c.attack ?? []).map((col) => cell(c, row, col)) };
}

describe('the cuts', () => {
  const specs = new Map(sheetSpecs().map((s) => [s.key, s]));
  for (const [key, c] of Object.entries(CUTS)) {
    it(`${key}: each facing reads its own row and walk columns`, () => {
      const spec = specs.get(key)!;
      for (const d of DIRS) {
        const from = c.mirror?.[d];
        if (from) {
          expect(spec.dirs[d], `${key} ${d}`).toEqual({ from, flip: true });
          continue;
        }
        const { walk, idle, attack } = cellsOf(c, d);
        expect(spec.dirs[d], `${key} ${d}`).toMatchObject({ walk, idle });
        if (attack.length) expect(spec.dirs[d], `${key} ${d}`).toMatchObject({ attack });
      }
    });
  }
});

interface Entry {
  image: string;
  frame: number;
  rows: Record<Dir, number>;
  animations: Record<string, { start: number; frames: number }>;
}
const entries = () =>
  JSON.parse(readFileSync(join(OUT, 'monsters.json'), 'utf8')) as Record<string, Entry>;

/** The w x h pixels at (x, y) of an image, flipped across if asked. */
function pixels(
  png: ReturnType<typeof readPng>,
  x: number,
  y: number,
  w: number,
  h: number,
  flip = false,
): number[][] {
  const out: number[][] = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const sx = flip ? x + w - 1 - i : x + i;
      const o = ((y + j) * png.width + sx) * 4;
      const a = png.data[o + 3]!;
      // The colour only where something is drawn.
      out.push(a === 0 ? [0] : [png.data[o]!, png.data[o + 1]!, png.data[o + 2]!, a]);
    }
  }
  return out;
}

describe('the built sheets', () => {
  it('every idle and walk frame is its source cell, pixel for pixel', () => {
    const all = entries();
    const wrong: string[] = [];
    // A shared sheet is its sheet's entry drawn bigger, checked through its own entry.
    for (const [key, from] of Object.entries(SHARED)) {
      expect(all[key], key).toEqual({ ...all[from]!, size: 120 });
    }
    const checks: [string, Cut][] = [
      ...Object.entries(CUTS),
      ...Object.entries(SHARED).map(([key, from]): [string, Cut] => [key, CUTS[from]!]),
    ];
    for (const [key, c] of checks) {
      const e = all[key]!;
      const w = c.w ?? 32;
      const h = c.h ?? 32;
      // The built frame is the cell padded to a square: centred across, at the bottom.
      if (e.frame !== Math.max(w, h)) {
        wrong.push(`${key}: frame ${e.frame}, not ${Math.max(w, h)}`);
        continue;
      }
      const ox = Math.floor((e.frame - w) / 2);
      const oy = e.frame - h;
      const built = readPng(join(OUT, e.image));
      const source = readPng(join(ASSETS, c.file));
      for (const d of DIRS) {
        const from = c.mirror?.[d] ?? d;
        const flip = from !== d;
        const want = cellsOf(c, from);
        const at = (col: number) =>
          pixels(built, col * e.frame + ox, e.rows[d] * e.frame + oy, w, h);
        const src = ([x, y]: Rect) => pixels(source, x, y, w, h, flip);
        const same = (col: number, r: Rect) => JSON.stringify(at(col)) === JSON.stringify(src(r));
        const { idle, walk } = e.animations;
        if (idle!.frames !== want.idle.length || walk!.frames !== want.walk.length) {
          wrong.push(`${key} ${d}: ${idle!.frames} idle and ${walk!.frames} walk frames`);
          continue;
        }
        want.idle.forEach(
          (r, i) => same(idle!.start + i, r) || wrong.push(`${key} ${d} idle ${i}`),
        );
        want.walk.forEach(
          (r, i) => same(walk!.start + i, r) || wrong.push(`${key} ${d} walk ${i}`),
        );
      }
    }
    expect(wrong).toEqual([]);
  });

  it('has the silhouettes of the sheets cut by hand (mouse-white, cat-ginger)', () => {
    const all = entries();
    const pairs: [string, string][] = [
      ['mouse', 'mouse-white'],
      ['cat-white', 'cat-ginger'],
      ['cat-black', 'cat-ginger'],
      ['kichi-tuxedo', 'cat-ginger'],
    ];
    for (const [key, like] of pairs) {
      const { image: a, ...entry } = all[key]!;
      const { image: b, ...model } = all[like]!;
      expect(entry, `${key} like ${like}`).toEqual(model);
      const pa = readPng(join(OUT, a));
      const pb = readPng(join(OUT, b));
      expect([pa.width, pa.height], key).toEqual([pb.width, pb.height]);
      let differ = 0;
      for (let i = 3; i < pa.data.length; i += 4) {
        if ((pa.data[i] === 0) !== (pb.data[i] === 0)) differ++;
      }
      expect(differ, `${key}: pixels see-through in one and not the other`).toBe(0);
    }
  });

  it("has none of the packs' magenta filler (255, 0, 220) in any sheet", () => {
    const found: string[] = [];
    for (const name of readdirSync(OUT).filter((f) => f.endsWith('.png'))) {
      const png = readPng(join(OUT, name));
      let n = 0;
      for (let i = 0; i < png.data.length; i += 4) {
        const [r, g, b, a] = [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
        if (a !== 0 && r === 255 && g === 0 && b === 220) n++;
      }
      if (n) found.push(`${name}: ${n}`);
    }
    expect(found).toEqual([]);
  });
});
