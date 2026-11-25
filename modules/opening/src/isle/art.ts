import { readFile } from 'node:fs/promises';
import { readTiledTerrains, type Terrain } from '@mmorpg/sdk';

/**
 * The island's own art (opening.md A4b): the LPC Terrains sheet as the tileset `isle-terrain`,
 * with the terrains its Tiled file names (grass, dirt, sand, water, mud, rock, ...), and the
 * object set `isle-objects` cut from the credited packs by `game/objects/isle-objects.json`
 * (`pnpm lpc:objects`). Both are read from the client's assets, where the release carries them.
 */

export const ISLE_TILESET = 'isle-terrain';
export const ISLE_OBJECTS = 'isle-objects';

// Written out in full: the release build copies these folders, and a test reads them here
// (tools/server-app/server-art.test.ts).
const TILES = new URL(
  '../../../../packages/client-web/public/assets/opening-tiles/terrain-v7/',
  import.meta.url,
);
const OBJECTS = new URL(
  '../../../../packages/client-web/public/assets/opening-objects/isle/',
  import.meta.url,
);

/** Cells across and down the terrain sheet, 32 px each. */
export const ISLE_COLUMNS = 32;
export const ISLE_ROWS = 64;

export interface IsleTiles {
  image: Uint8Array;
  credits: string;
  terrains: Terrain[];
}

/** The terrain sheet, its credits and its terrains. */
export async function readIsleTiles(): Promise<IsleTiles> {
  const [image, tsx, credits] = await Promise.all([
    readFile(new URL('terrain-v7.png', TILES)),
    readFile(new URL('terrain-v7.tsx', TILES), 'utf8'),
    readFile(new URL('CREDITS.md', TILES), 'utf8'),
  ]);
  const { terrains } = readTiledTerrains(tsx);
  return { image: new Uint8Array(image), credits, terrains };
}

export interface IsleAtlasObject {
  label?: string;
  kind?: string;
  sprite: { x: number; y: number; w: number; h: number };
  foot: { x: number; y: number };
  shadow?: { x: number; y: number; w: number; h: number } | null;
  flat?: boolean;
  glow?: unknown;
  light?: unknown;
  shaft?: unknown;
}

export interface IsleAtlas {
  width: number;
  height: number;
  objects: Record<string, IsleAtlasObject>;
}

/** The island object atlas, its image and its credits. */
export async function readIsleObjects(): Promise<{
  atlas: IsleAtlas;
  image: Uint8Array;
  credits: string;
}> {
  const [json, image, credits] = await Promise.all([
    readFile(new URL('isle-objects.json', OBJECTS), 'utf8'),
    readFile(new URL('isle-objects.png', OBJECTS)),
    readFile(new URL('CREDITS.md', OBJECTS), 'utf8'),
  ]);
  return { atlas: JSON.parse(json) as IsleAtlas, image: new Uint8Array(image), credits };
}
