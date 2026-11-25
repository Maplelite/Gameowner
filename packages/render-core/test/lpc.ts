import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { LpcManifest } from '@mmorpg/shared';
import {
  createLpcLibrary,
  DEFAULT_PRESET,
  Raster,
  type Look,
  type LpcLibrary,
  type RasterLoader,
  type SpritePreset,
} from '../src/index.js';
import { readLpcManifest } from '../../../tests/support/lpc.js';
import { decodePng } from '../../../tests/support/png.js';

/** The imported LPC art the game ships (B2.10): the only art tests draw with. */
export const LPC_DIR = resolve(import.meta.dirname, '../../client-web/public/assets/lpc');

let manifest: LpcManifest | undefined;
/** The manifest with the male, female and muscular parts in it. */
export function lpcManifest(): LpcManifest {
  manifest ??= readLpcManifest();
  return manifest;
}

/** Decodes a PNG file into a raster, as the browser loader does through a canvas. */
export async function rasterFromPng(path: string): Promise<Raster> {
  const png = decodePng(await readFile(path));
  const r = new Raster(png.width, png.height);
  r.pixels.set(png.rgba);
  return r;
}

const BASE = '/assets/lpc/';

/** Reads the parts files from disk instead of fetching them. */
export const diskJsonLoader = async (url: string): Promise<unknown> =>
  JSON.parse(
    await readFile(resolve(LPC_DIR, url.startsWith(BASE) ? url.slice(BASE.length) : url), 'utf8'),
  );

/** Reads LPC sheets from disk instead of fetching them. */
export const diskLoader: RasterLoader = (url) =>
  rasterFromPng(resolve(LPC_DIR, url.startsWith(BASE) ? url.slice(BASE.length) : url));

export function lpcLibrary(preset: SpritePreset = DEFAULT_PRESET): LpcLibrary {
  return createLpcLibrary(lpcManifest(), preset, {
    baseUrl: BASE,
    load: diskLoader,
    loadJson: diskJsonLoader,
  });
}

/** Loads every sheet the looks need, so composing and baking can run at once. */
export async function prepared(library: LpcLibrary, ...looks: Look[]): Promise<LpcLibrary> {
  for (const look of looks) await library.prepare?.(look);
  return library;
}

/** A plain character in LPC parts: a body, a head, a shirt in a cloth colour. */
export function lpcLook(cloth = 'cloth.blue', body: 'male' | 'female' = 'male'): Look {
  return {
    body: { part: `lpc.${body}.body`, palette: 'body.light' },
    head: { part: `lpc.${body}.heads_human_${body}`, palette: 'body.light' },
    legs: { part: `lpc.${body}.legs_pants`, palette: 'cloth.brown' },
    torso: { part: `lpc.${body}.torso_clothes_longsleeve`, palette: cloth },
  };
}
