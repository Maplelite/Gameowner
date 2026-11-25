import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import type { SheetEntry } from './build.js';
import { buildMonsters, credit } from './run.js';
import { recipeSpecs, type MonsterRecipe } from './recipe.js';
import { ASSETS, sheetSpecs, VARIANTS } from './specs.js';

const root = resolve(import.meta.dirname, '../..');
const shipped = join(root, 'packages/client-web/public/assets/lpc-monsters');

/** A 4-column, 4-row sheet of 64 px cells from a credited pack. */
const RABBIT: MonsterRecipe = {
  key: 'test-hare',
  file: 'monster-packs/reorganised-lpc-rabbit/rabbit_2.png',
  pack: 'monster-packs/reorganised-lpc-rabbit',
  frame: [64, 64],
  rows: { up: 0, left: 1, down: 2, right: 3 },
  walk: { from: 0, count: 4 },
  variants: [{ key: 'test-hare-red', recolour: { hue: 20 } }],
};

describe('a monster recipe', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'monsters-'));
  const out = join(tmp, 'lpc-monsters');
  const recipes = join(tmp, 'game/monsters');
  mkdirSync(recipes, { recursive: true });
  cpSync(shipped, out, { recursive: true });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const build = () =>
    buildMonsters({
      assets: ASSETS,
      out,
      sheets: sheetSpecs(),
      variants: VARIANTS,
      recipes,
    });
  const json = () =>
    JSON.parse(readFileSync(join(out, 'monsters.json'), 'utf8')) as Record<string, SheetEntry>;

  it('is built into the sheets, credited, and kept by the next rebuild', () => {
    writeFileSync(join(recipes, 'hare.json'), JSON.stringify(RABBIT));
    build();
    const first = json();
    expect(first['test-hare']).toMatchObject({ image: 'test-hare.png', frame: 64 });
    expect(first['test-hare']!.animations.walk).toMatchObject({ start: 1, frames: 4 });
    expect(first['test-hare-red']!.image).toBe('test-hare-red.png');
    expect(first.slime).toBeDefined();
    expect(existsSync(join(out, 'test-hare.png'))).toBe(true);
    expect(existsSync(join(out, 'test-hare-red.png'))).toBe(true);
    const credits = readFileSync(join(out, 'CREDITS.md'), 'utf8');
    expect(credits).toContain('`test-hare.png`');
    expect(credits).toMatch(/`test-hare\.png`: \*\*[^*]+\*\*: .+/);
    // A rebuild keeps it, and gives the same sheet again.
    build();
    expect(json()['test-hare']).toEqual(first['test-hare']);
    expect(json()['test-hare-red']).toEqual(first['test-hare-red']);
  });

  it('is dropped only when its file is taken away', () => {
    rmSync(join(recipes, 'hare.json'));
    build();
    expect(json()['test-hare']).toBeUndefined();
  });

  it('refuses a name a built-in sheet has, and a missing row', () => {
    expect(() => recipeSpecs({ ...RABBIT, rows: { up: 0, left: 1, down: 2 } }, ASSETS)).toThrow(
      /right/,
    );
    writeFileSync(join(recipes, 'clash.json'), JSON.stringify({ ...RABBIT, key: 'rabbit' }));
    expect(build).toThrow(/already used/);
    rmSync(join(recipes, 'clash.json'));
  });

  it("refuses the name of a sheet kept whole, and of another sheet's death strip", () => {
    for (const key of ['slime', 'bat', 'eyeball', 'bat-death', 'bandit-death']) {
      writeFileSync(join(recipes, 'clash.json'), JSON.stringify({ ...RABBIT, key }));
      expect(build, key).toThrow(/already used/);
    }
    rmSync(join(recipes, 'clash.json'));
    expect(json().slime).toBeDefined();
  });

  it('refuses frames off the image, a pack without credit and a file outside the pack', () => {
    const bad = (r: Partial<MonsterRecipe>) => () => recipeSpecs({ ...RABBIT, ...r }, ASSETS);
    // The rabbit sheet is 256 px high: rows 10 to 13 are not on it.
    expect(bad({ rows: { up: 10, left: 11, down: 12, right: 13 } })).toThrow(/outside the/);
    expect(bad({ walk: { from: 2, count: 4 } })).toThrow(/outside the/);
    expect(bad({ pack: 'monster-packs/no-such-pack' })).toThrow(/no pack.json/);
    expect(bad({ file: 'lpc-packs/other/x.png' })).toThrow(/not inside the pack/);
    expect(bad({ file: 'monster-packs/reorganised-lpc-rabbit/../x.png' })).toThrow(/not inside/);
    expect(bad({ file: 'monster-packs/reorganised-lpc-rabbit/none.png' })).toThrow(
      /does not exist/,
    );
    expect(bad({ frame: [0, 64] })).toThrow(/frame/);
    expect(bad({ frame: [64.5, 64] })).toThrow(/frame/);
    expect(bad({ origin: [-1, 0] })).toThrow(/origin/);
    expect(bad({ rows: { up: -1, left: 1, down: 2, right: 3 } })).toThrow(/row/);
    expect(bad({ walk: [0, 1.5] })).toThrow(/walk/);
    expect(bad({ death: { file: RABBIT.file, frame: [64, 64], row: 9, columns: [0] } })).toThrow(
      /outside the/,
    );
    expect(bad({ variants: [{ key: 'x', pack: 'monster-packs/no-such-pack' }] })).toThrow(
      /no pack.json/,
    );
  });

  it('takes the frames of each facing as rectangles, like a wolf pack with uneven sides', () => {
    const r: MonsterRecipe = {
      key: 'test-wolfish',
      file: RABBIT.file,
      pack: RABBIT.pack,
      dirs: {
        up: {
          idle: [[0, 0, 32, 64]],
          walk: [
            [0, 0, 32, 64],
            [32, 0, 32, 64],
          ],
        },
        down: {
          idle: [[0, 128, 64, 32]],
          walk: [
            [0, 128, 64, 32],
            [64, 128, 64, 32],
          ],
        },
        left: { idle: [[0, 64, 64, 64]], walk: [[0, 64, 64, 64]] },
        right: { from: 'left', flip: true },
      },
      death: { file: RABBIT.file, frames: [[0, 192, 64, 64]] },
    };
    const { sheets } = recipeSpecs(r, ASSETS);
    expect(sheets[0]!.dirs.right).toEqual({ from: 'left', flip: true });
    expect(sheets[0]!.death!.frames).toEqual([[0, 192, 64, 64]]);
    const off = {
      ...r,
      dirs: { ...r.dirs!, up: { idle: [[0, 0, 32, 3000]], walk: [[0, 0, 32, 64]] } },
    };
    expect(() => recipeSpecs(off as MonsterRecipe, ASSETS)).toThrow(/outside the/);
    expect(() => recipeSpecs({ ...r, rows: { up: 0 } }, ASSETS)).toThrow(/use one/);
    writeFileSync(join(recipes, 'wolfish.json'), JSON.stringify(r));
    build();
    expect(json()['test-wolfish']!.frame).toBe(64);
    rmSync(join(recipes, 'wolfish.json'));
    build();
  });

  it('credits a pack with no title from the recipe note', () => {
    const dir = mkdtempSync(join(tmpdir(), 'credit-'));
    mkdirSync(join(dir, 'p'), { recursive: true });
    writeFileSync(join(dir, 'p/pack.json'), '{}');
    expect(credit(dir, 'p', 'Some Pack by Me')).toContain('**Some Pack by Me**');
    expect(credit(dir, 'p')).toContain('**p**');
    rmSync(dir, { recursive: true, force: true });
  });

  it('cuts attack, hurt and death runs and mirrors a side', () => {
    const { sheets } = recipeSpecs(
      {
        ...RABBIT,
        rows: { up: 0, left: 1, down: 2 },
        mirror: 'left',
        attack: { columns: [1, 2] },
        hurt: { columns: [0], rows: { down: 3 } },
        death: { file: RABBIT.file, frame: [64, 64], row: 3, columns: { from: 0, count: 3 } },
      },
      ASSETS,
    );
    const s = sheets[0]!;
    expect(s.dirs.right).toEqual({ from: 'left', flip: true });
    expect((s.dirs.down as { attack: unknown[] }).attack).toEqual([
      [64, 128, 64, 64],
      [128, 128, 64, 64],
    ]);
    expect((s.dirs.down as { hurt: unknown[] }).hurt).toEqual([[0, 192, 64, 64]]);
    expect(s.death!.frames).toHaveLength(3);
  });
});

describe('monsters.json', () => {
  const sheets = JSON.parse(readFileSync(join(shipped, 'monsters.json'), 'utf8')) as Record<
    string,
    SheetEntry
  >;
  const credits = readFileSync(join(shipped, 'CREDITS.md'), 'utf8');

  it.each(Object.entries(sheets))('%s has its image, frames inside it and a credit', (key, e) => {
    const img = PNG.sync.read(readFileSync(join(shipped, e.image)));
    expect(img.width, `${key} width`).toBe(e.width);
    expect(img.height, `${key} height`).toBe(e.height);
    for (const row of Object.values(e.rows)) {
      expect((row + 1) * e.frame, `${key} row ${row}`).toBeLessThanOrEqual(e.height);
    }
    for (const [name, a] of Object.entries(e.animations)) {
      expect((a.start + a.frames) * e.frame, `${key} ${name}`).toBeLessThanOrEqual(e.width);
    }
    expect(credits).toContain(`\`${e.image}\``);
    if (e.death) {
      const d = PNG.sync.read(readFileSync(join(shipped, e.death.image)));
      expect(d.width, `${key} death width`).toBe(e.death.width);
      expect(e.death.columns * e.death.frame, `${key} death`).toBeLessThanOrEqual(d.width);
      expect(credits).toContain(`\`${e.death.image}\``);
    }
  });
});
