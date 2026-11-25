import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * The character rig's index as `pnpm heroes:build` writes it (the same shape
 * `PixelHeroesManifest` has in the renderer). Declared here rather than imported so the
 * repo's own TypeScript project, which leaves the renderer out, can still read it.
 */
export interface HeroesIndex {
  version: 1;
  source: string;
  frameSize: number;
  directions: string[];
  animations: Record<string, number>;
  layers: Record<
    string,
    { key: string; file: string; frames: Record<string, [number, number, number, number][]> }[]
  >;
}

/** The character rig's index the game ships. */
export const HEROES_INDEX = resolve(
  import.meta.dirname,
  '../../packages/client-web/public/assets/pixelheroes/heroes.json',
);

/** The rig's index, as committed: every layer's parts and the frames each animation uses. */
export function readHeroes(dir = dirname(HEROES_INDEX)): HeroesIndex {
  return JSON.parse(readFileSync(resolve(dir, 'heroes.json'), 'utf8')) as HeroesIndex;
}
