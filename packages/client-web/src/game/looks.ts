import {
  PIXEL_HEROES_PRESET,
  type Look,
  type PaperdollLayer,
  type PaperdollLibrary,
  type SpritePreset,
} from '@mmorpg/render-core';
import type { LookData } from '@mmorpg/module-paperdoll/client';

/**
 * A synced look as the character art can draw it: parts the art lacks are left off.
 * A look with no body is not drawable: null.
 */
export function fitLook(look: LookData, library: PaperdollLibrary): Look | null {
  const out: Look = {};
  for (const [layer, worn] of Object.entries(look) as [
    PaperdollLayer,
    LookData[PaperdollLayer],
  ][]) {
    if (!worn) continue;
    const known = library.has
      ? library.has(layer, worn.part)
      : library.part(worn.part) !== undefined;
    if (known === false) continue;
    out[layer] =
      worn.palette && library.palette(worn.palette)
        ? { part: worn.part, palette: worn.palette }
        : { part: worn.part };
  }
  return out.body ? out : null;
}

/**
 * The sprite definition the game draws with: the Pixel Heroes rig's own. The rig is the only
 * character art, so the definition the server publishes (an LPC sheet layout) is not read.
 */
export function loadPreset(): Promise<SpritePreset> {
  return Promise.resolve(PIXEL_HEROES_PRESET);
}
