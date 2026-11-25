import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addLpcParts, type LpcManifest, type LpcPartsFile } from '@mmorpg/shared';

/** The imported LPC art the game ships (B2.10). */
export const LPC_ASSETS = resolve(
  import.meta.dirname,
  '../../packages/client-web/public/assets/lpc',
);

/**
 * The art's manifest with the parts of some body types in it (B2.16b): the index
 * (`manifest.json`) and the parts files it lists for those body types, all layers or just
 * the ones named. Without body types, the three the game was made with; 'all' for every one.
 */
export function readLpcManifest(
  bodyTypes: readonly string[] | 'all' = ['male', 'female', 'muscular'],
  layers?: readonly string[],
  dir = LPC_ASSETS,
): LpcManifest {
  const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as LpcManifest;
  for (const body of bodyTypes === 'all' ? Object.keys(manifest.bodyTypes ?? {}) : bodyTypes) {
    for (const [slot, entry] of Object.entries(manifest.bodyTypes?.[body]?.slots ?? {})) {
      if (layers && !layers.includes(slot)) continue;
      addLpcParts(
        manifest,
        JSON.parse(readFileSync(resolve(dir, entry.file), 'utf8')) as LpcPartsFile,
      );
    }
  }
  return manifest;
}
