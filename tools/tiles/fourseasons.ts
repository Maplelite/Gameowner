import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';

/**
 * The fourSeasonsPlatformer tileset pack, brought into the engine's grid.
 *
 * The pack's tiles are 16 px; the engine draws 32 px tiles, so every tile is doubled with
 * nearest-neighbour sampling, which keeps the pixel art crisp. The pack's terrain sheet is
 * the tileset: its cells become tile ids 1..n, left to right and top to bottom, as the
 * renderer's `Tileset` reads them.
 */

/** Where the pack sits in the repository (as it shipped: two nested folders). */
export const PACK_DIR = join(
  'fourSeasonsPlatformer_ [tileset, version 2.0]',
  'fourSeasonsPlatformer_ [tileset, version 2.0]',
);

/** Pixels per tile in the pack, and in the engine. */
export const PACK_TILE = 16;
export const CELL_PX = 32;
export const SCALE = CELL_PX / PACK_TILE;

/** The sheet the tileset is built from, and the other sheets and what they are for. */
export const SHEETS = {
  terrain: 'background_/terrain_.png',
  sky: 'background_/sky_.png',
  midground: [
    'midground_/spring_.png',
    'midground_/summer_.png',
    'midground_/autumn_.png',
    'midground_/winter_.png',
    'midground_/dungeon_.png',
    'midground_/desertDungeon_.png',
    'midground_/blackout_.png',
  ],
  foreground: 'foreground_/foreground_.png',
  objects: [
    'objects_/staticObjects_.png',
    'objects_/beehives_.png',
    'objects_/coin_.png',
    'objects_/items_.png',
    'objects_/eventBlock_.png',
  ],
} as const;

/** The animations the pack's read-me promises, in cells: a frame is one 16 px cell. */
export const ANIMATIONS = [
  { sheet: SHEETS.objects[2], frames: 12, animations: 1, name: 'coin' },
  { sheet: SHEETS.objects[4], frames: 14, animations: 6, name: 'eventBlock' },
  { sheet: SHEETS.foreground, frames: 8, animations: 8, name: 'foreground' },
] as const;

/** A tileset as the client and the editor read it. */
export interface TilesetData {
  name: string;
  columns: number;
  rows: number;
  cellPx: number;
  wallTile: number;
  animated: Record<number, { frames: number; frameMs: number }>;
  names: Record<number, string>;
  used: number;
}

export interface BuiltTileset {
  tileset: TilesetData;
  png: Buffer;
  /** The sheet's size in pack tiles, which the tileset's grid multiplies out of. */
  cells: { columns: number; rows: number };
}

const pixel = (img: PNG, x: number, y: number, to: PNG, atX: number, atY: number): void => {
  const from = (y * img.width + x) << 2;
  const to4 = (atY * to.width + atX) << 2;
  to.data[to4] = img.data[from]!;
  to.data[to4 + 1] = img.data[from + 1]!;
  to.data[to4 + 2] = img.data[from + 2]!;
  to.data[to4 + 3] = img.data[from + 3]!;
};

/** Doubles a sheet, tile for tile, with no filtering: every pack pixel becomes 2 x 2. */
export function upscale(img: PNG): PNG {
  const out = new PNG({ width: img.width * SCALE, height: img.height * SCALE });
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      pixel(img, x, y, out, x * SCALE, y * SCALE);
      pixel(img, x, y, out, x * SCALE + 1, y * SCALE);
      pixel(img, x, y, out, x * SCALE, y * SCALE + 1);
      pixel(img, x, y, out, x * SCALE + 1, y * SCALE + 1);
    }
  }
  return out;
}

/**
 * The pack's PNGs carry stray bytes after their end marker, which a decoder refuses. The
 * image is everything up to and including IEND's chunk (its name and its four CRC bytes).
 */
export function trimPng(bytes: Buffer): Buffer {
  const end = bytes.lastIndexOf('IEND');
  return end < 0 ? bytes : bytes.subarray(0, end + 8);
}

/** Reads a sheet of the pack, checking it lands on whole tiles. */
export async function readSheet(root: string, file: string): Promise<PNG> {
  const img = PNG.sync.read(trimPng(await readFile(join(root, file))));
  if (img.width % PACK_TILE !== 0 || img.height % PACK_TILE !== 0) {
    throw new Error(
      `${file} is ${img.width}x${img.height}, not a whole number of ${PACK_TILE} px tiles`,
    );
  }
  return img;
}

/** Builds the tileset: the terrain sheet doubled, and its ids named by where they sit. */
export async function buildFourSeasons(root: string): Promise<BuiltTileset> {
  const sheet = await readSheet(root, SHEETS.terrain);
  const columns = sheet.width / PACK_TILE;
  const rows = sheet.height / PACK_TILE;
  const png = upscale(sheet);
  const names: Record<number, string> = {};
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      names[row * columns + col + 1] = `terrain r${row} c${col}`;
    }
  }
  return {
    tileset: {
      name: 'fourseasons',
      columns,
      rows,
      cellPx: CELL_PX,
      // The pack has no separate wall face: a wall repeats its top tile.
      wallTile: 0,
      animated: {},
      names,
      used: columns * rows,
    },
    png: PNG.sync.write(png),
    cells: { columns, rows },
  };
}

/** The credits the folder needs: where the art came from and what was done to it. */
export const CREDITS = `# fourSeasonsPlatformer tileset

Art: **fourSeasonsPlatformer_ [tileset, version 2.0]**, by Analog Studios (analogstudios.inc@gmail.com),
part of the fourSeasonsPlatformer series on itch.io.

Brought into the engine by \`pnpm tiles:build\`: the terrain sheet's ${PACK_TILE} px tiles are
doubled with nearest-neighbour sampling to the engine's ${CELL_PX} px tiles. Nothing else is changed.
`;

const main = async (): Promise<void> => {
  const root = process.cwd();
  const out = join(root, 'packages/client-web/public/assets/tiles');
  const built = await buildFourSeasons(join(root, PACK_DIR));
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'fourseasons.png'), built.png);
  await writeFile(join(out, 'fourseasons.json'), `${JSON.stringify(built.tileset, null, 2)}\n`);
  await writeFile(join(out, 'CREDITS.md'), CREDITS);
  process.stdout.write(
    `fourseasons: ${built.cells.columns} x ${built.cells.rows} tiles at ${CELL_PX} px -> ${out}\n`,
  );
};

// `pnpm tiles:build` runs this file directly; imported from a test, it only offers the API.
if (process.argv[1]?.endsWith('fourseasons.ts')) await main();
