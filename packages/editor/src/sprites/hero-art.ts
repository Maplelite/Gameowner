import { useEffect, useMemo, useState } from 'react';
import {
  createPixelHeroesLibrary,
  heroPartId,
  lookIcon,
  partLayer,
  PIXEL_HEROES_PRESET,
  type Look,
  type PaperdollLayer,
  type PixelHeroesLibrary,
  type PixelHeroesManifest,
  type SpritePreset,
} from '@mmorpg/render-core';

/** Where the rig's sheets and its index live, under the client's assets. */
export const HEROES_BASE = '/assets/pixelheroes/';

let index: Promise<PixelHeroesManifest | null> | undefined;

/**
 * The character rig's index (`pnpm heroes:build`), the art the game draws (owner, November):
 * every part, layer by layer, with the frames each of the pack's animations uses. Null when
 * the art is missing.
 */
export function loadHeroes(): Promise<PixelHeroesManifest | null> {
  index ??= fetch(`${HEROES_BASE}heroes.json`)
    .then((r) => (r.ok ? (r.json() as Promise<PixelHeroesManifest>) : null))
    .catch(() => null);
  return index;
}

/**
 * A library over the rig's sheets: undefined while the index loads, null when the art is
 * missing. The preset says which animations to play; the rig's own preset by default.
 */
export function useHeroesLibrary(
  preset: SpritePreset = PIXEL_HEROES_PRESET,
): PixelHeroesLibrary | null | undefined {
  const [heroes, setHeroes] = useState<PixelHeroesManifest | null | undefined>(undefined);
  useEffect(() => {
    void loadHeroes().then(setHeroes);
  }, []);
  return useMemo(() => {
    if (heroes === undefined) return undefined;
    return heroes ? createPixelHeroesLibrary(heroes, preset, { baseUrl: HEROES_BASE }) : null;
  }, [heroes, preset]);
}

/** The bodies (races) the rig draws, sorted: the pack names the head for each the same. */
export const heroBodies = (heroes: PixelHeroesManifest): string[] =>
  (heroes.layers.body ?? []).map((part) => part.key).sort();

/** The keys a layer has, in the pack's order. */
export const heroKeys = (heroes: PixelHeroesManifest, layer: string): string[] =>
  (heroes.layers[layer] ?? []).map((part) => part.key);

/** Every part id on a layer, as a look wears it (`heroes.hair_front.Hair1`). */
export const heroPartIds = (heroes: PixelHeroesManifest, layer: PaperdollLayer): string[] =>
  heroKeys(heroes, layer).map((key) => heroPartId(layer, key));

/** The key a part id names (`heroes.hat.ArcherHood` → `ArcherHood`). */
export function heroKeyOf(id: string): string {
  const [source, layer, ...rest] = id.split('.');
  return source === 'heroes' && layer !== undefined ? rest.join('.') : id;
}

/**
 * The facings this rig draws. The pack draws a character facing right and the engine mirrors
 * it for the other way, so the editor shows both by drawing the one sheet and flipping it.
 */
export const HERO_FACINGS = ['right', 'left'] as const;

/**
 * A picture of one part of the rig, as an item draws it: the part composed on a character
 * and cut to the pixels it draws, squared and scaled up crisp. Undefined for a part the rig
 * has no art for.
 */
export async function partPicture(
  library: PixelHeroesLibrary,
  part: string,
  side = 64,
): Promise<string | undefined> {
  const layer = partLayer(part, library);
  if (!layer) return undefined;
  const look: Look = { [layer]: { part } };
  await library.prepare(look);
  const icon = lookIcon(look, library, PIXEL_HEROES_PRESET);
  if (!icon) return undefined;
  const art = document.createElement('canvas');
  art.width = icon.width;
  art.height = icon.height;
  const artCtx = art.getContext('2d');
  if (!artCtx) return undefined;
  const image = artCtx.createImageData(icon.width, icon.height);
  image.data.set(icon.pixels);
  artCtx.putImageData(image, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.imageSmoothingEnabled = false;
  const scale = Math.min(side / icon.width, side / icon.height);
  const w = Math.max(1, Math.round(icon.width * scale));
  const h = Math.max(1, Math.round(icon.height * scale));
  ctx.drawImage(art, Math.round((side - w) / 2), Math.round((side - h) / 2), w, h);
  return canvas.toDataURL();
}
