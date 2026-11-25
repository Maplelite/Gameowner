import { useEffect, useMemo, useState } from 'react';
import {
  createLpcLibrary,
  DEFAULT_PRESET,
  type LpcLibrary,
  type SpritePreset,
} from '@mmorpg/render-core';
import type { LpcManifest } from '@mmorpg/shared';

let manifest: Promise<LpcManifest | null> | undefined;
/**
 * The game's LPC art (`pnpm lpc:import`), the only art the engine draws (owner, 30 October):
 * the index, with the parts of a body type added as libraries load them (B2.16b). Null when
 * the art is missing.
 */
export function loadManifest(): Promise<LpcManifest | null> {
  manifest ??= fetch('/assets/lpc/manifest.json')
    .then((r) => (r.ok ? (r.json() as Promise<LpcManifest>) : null))
    .catch(() => null);
  return manifest;
}

/** The body types the art has, from the index (before any parts are loaded). */
export const bodyTypesOfIndex = (lpc: LpcManifest): string[] =>
  lpc.bodyTypes ? Object.keys(lpc.bodyTypes).sort() : [];

/**
 * A library over the game's LPC art for a sprite preset: undefined while the index loads,
 * null when the art is missing.
 */
export function useLpcLibrary(
  preset: SpritePreset = DEFAULT_PRESET,
): LpcLibrary | null | undefined {
  const [lpc, setLpc] = useState<LpcManifest | null | undefined>(undefined);
  useEffect(() => {
    void loadManifest().then(setLpc);
  }, []);
  return useMemo(() => {
    if (lpc === undefined) return undefined;
    return lpc ? createLpcLibrary(lpc, preset, { baseUrl: '/assets/lpc/' }) : null;
  }, [lpc, preset]);
}

/**
 * An item's look names its art for whoever wears it: `lpc.{body}.X`, which the server fits
 * to the wearer's body type. A part picked for one body type (`lpc.male.X`) becomes that.
 */
export const bodyNeutralPart = (part: string): string =>
  part.replace(/^lpc\.[^.{]+\./, 'lpc.{body}.');

/** The body types creation offers (the index lists the NPC-only ones as such). */
export const creationBodyTypes = (lpc: LpcManifest): string[] =>
  bodyTypesOfIndex(lpc).filter((b) => !lpc.bodyTypes?.[b]?.npcOnly);

/**
 * A look written as text (`layer=part@palette`, separated by spaces: NPC and monster looks)
 * with one layer put in, replacing that layer's word if it has one.
 */
export function putInLookCode(code: string, layer: string, part: string, palette: string): string {
  const word = `${layer}=${part}${palette ? `@${palette}` : ''}`;
  const words = code.split(/\s+/).filter(Boolean);
  const at = words.findIndex((w) => w.startsWith(`${layer}=`));
  if (at >= 0) words[at] = word;
  else words.push(word);
  return words.join(' ');
}
