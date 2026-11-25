import { useEffect, useMemo, useState } from 'react';
import {
  createPixelHeroesLibrary,
  heroPartId,
  PIXEL_HEROES_PRESET,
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
