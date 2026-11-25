import * as THREE from 'three';
import type { EffectArt } from '@mmorpg/render-core';

/** An effect as `effects.json` writes it: cells of a named image, and its light. */
interface EffectData {
  image: string;
  cell: number;
  cells: [number, number][];
  frameMs: number;
  loop: boolean;
  size: number;
  glow: number;
  /** The colour of its particles and light (`#rrggbb`); empty for none. */
  light: string;
}

/** `effects.json`: the images, and each effect's cells in one of them. */
export interface EffectsFile {
  images: Record<string, { image: string; width: number; height: number }>;
  effects: Record<string, EffectData>;
}

/** An effect ready to play: its art, and the colour of its particles and light (or null). */
export interface Effect {
  art: EffectArt;
  light: number | null;
}

const EFFECTS = `${import.meta.env.BASE_URL}assets/lpc-effects/`;

/**
 * The game's effect art (B5.9b): LPC spell, hit and status effects (owner, effect-style:
 * artist art for the main shape), named in `effects.json`. Skills and statuses name these
 * keys (`presentation.sprites`, a status's `look.effect`). An image that does not load
 * leaves its effects out; nothing else changes.
 */
export async function loadEffects(): Promise<Map<string, Effect>> {
  const out = new Map<string, Effect>();
  let file: EffectsFile;
  try {
    const res = await fetch(`${EFFECTS}effects.json`);
    if (!res.ok) return out;
    file = (await res.json()) as EffectsFile;
  } catch {
    return out;
  }
  const loader = new THREE.TextureLoader();
  const textures = new Map<string, THREE.Texture>();
  await Promise.all(
    Object.entries(file.images).map(async ([key, img]) => {
      try {
        textures.set(key, await loader.loadAsync(`${EFFECTS}${img.image}`));
      } catch {
        // Its effects are left out.
      }
    }),
  );
  return effectsFrom(file, textures);
}

/** The effects of `effects.json` whose image has loaded, ready to play. */
export function effectsFrom(
  file: EffectsFile,
  textures: ReadonlyMap<string, THREE.Texture>,
): Map<string, Effect> {
  const out = new Map<string, Effect>();
  for (const [key, e] of Object.entries(file.effects)) {
    const img = file.images[e.image];
    const texture = textures.get(e.image);
    if (!img || !texture) continue;
    out.set(key, {
      art: {
        texture,
        width: img.width,
        height: img.height,
        frames: e.cells.map(([c, r]) => ({ x: c * e.cell, y: r * e.cell, w: e.cell, h: e.cell })),
        frameMs: e.frameMs,
        loop: e.loop,
        size: e.size,
        glow: e.glow,
      },
      light: /^#[0-9a-fA-F]{6}$/.test(e.light) ? parseInt(e.light.slice(1), 16) : null,
    });
  }
  return out;
}
