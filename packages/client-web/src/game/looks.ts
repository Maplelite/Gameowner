import {
  DEFAULT_PRESET,
  presetFromData,
  type Look,
  type PaperdollLayer,
  type PaperdollLibrary,
  type SpritePreset,
} from '@mmorpg/render-core';
import type { SpriteDefData } from '@mmorpg/shared';
import type { LookData } from '@mmorpg/module-paperdoll/client';

/**
 * A synced look as the LPC art can draw it: parts and palettes the art lacks are left off.
 * A part whose parts file is not loaded yet is kept (the library loads it when the look is
 * prepared, and then draws it or nothing). A look with no body is not drawable: null.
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

/** The published sprite definition (B4.6), or the engine default when paperdoll is off. */
export async function loadPreset(): Promise<SpritePreset> {
  try {
    const res = await fetch('/api/paperdoll/sprites/default');
    return res.ok ? presetFromData((await res.json()) as SpriteDefData) : DEFAULT_PRESET;
  } catch {
    return DEFAULT_PRESET;
  }
}
