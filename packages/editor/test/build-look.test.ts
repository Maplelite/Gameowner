import { describe, expect, it } from 'vitest';
import { createLpcLibrary, DEFAULT_PRESET, type BuilderLook } from '@mmorpg/render-core';
import { readLpcManifest } from '../../../tests/support/lpc.js';
import { itemStartLook, mergeItemLook, rowOfLook } from '../src/looks/BuildLook.js';
import { bareLook, fitForSave, loadedBareLook } from '../src/looks/LookBuilder.js';

/** The look builder's hand-offs (B4.6b): what the tabs read from it and write back. */

describe('a new look starts on a body and head', () => {
  it('waits for the art to load: the index lists no parts until loadParts', async () => {
    const full = readLpcManifest('all');
    const index = { ...full, parts: {} as typeof full.parts };
    const library = createLpcLibrary(index, DEFAULT_PRESET, { baseUrl: '/assets/lpc/' });
    // The real library fills its parts from a file; this one is given them on load.
    library.loadParts = async () => {
      Object.assign(index.parts, full.parts);
    };
    // Before the parts are in, a bare look has nothing to draw.
    expect(bareLook(library, 'male').layers).toEqual({});
    const look = await loadedBareLook(library, 'male');
    expect(Object.keys(look.layers)).toEqual(['body', 'head']);
    expect(look.layers.body?.part).toBe('lpc.{body}.body');
  });
});

describe('a part that does not fit is not written down', () => {
  it('leaves a male torso out of a muscular look in the saved row', async () => {
    const manifest = readLpcManifest('all');
    const library = createLpcLibrary(manifest, DEFAULT_PRESET, { baseUrl: '/assets/lpc/' });
    library.loadParts = async () => {};
    const look: BuilderLook = {
      bodyType: 'muscular',
      layers: {
        body: { part: 'lpc.{body}.body', palette: 'body.light' },
        torso: { part: 'lpc.male.torso_armour_leather' },
      },
    };
    expect(rowOfLook('x', '', look).layers.map((l) => l.layer)).toEqual(['body', 'torso']);
    const fit = await fitForSave(library, look);
    expect(rowOfLook('x', '', fit).layers.map((l) => l.layer)).toEqual(['body']);
  });
});

describe('an item round trip through the builder', () => {
  const original = [
    { layer: 'hat', part: 'lpc.{body}.hat_helmet_barbuta', palette: 'metal.iron' },
    { layer: 'hair_front', part: '', palette: '' },
    { layer: 'head', part: 'lpc.{body}.heads_pumpkin', palette: '' },
  ];

  it('keeps an empty part and a head the item had', () => {
    const base: BuilderLook = {
      bodyType: 'male',
      layers: {
        body: { part: 'lpc.{body}.body', palette: 'body.light' },
        head: { part: 'lpc.{body}.heads_human_male', palette: 'body.light' },
      },
    };
    const start = itemStartLook(base, original);
    // The builder shows the item's head and hat, and nothing for the empty hair.
    expect(start.layers.head?.part).toBe('lpc.{body}.heads_pumpkin');
    expect(start.layers.hat?.palette).toBe('metal.iron');
    expect(start.layers.hair_front).toBeUndefined();
    const merged = mergeItemLook(original, start);
    expect(merged).toContainEqual({ layer: 'hair_front', part: '', palette: '' });
    expect(merged).toContainEqual({
      layer: 'head',
      part: 'lpc.{body}.heads_pumpkin',
      palette: '',
    });
    expect(merged).toContainEqual({
      layer: 'hat',
      part: 'lpc.{body}.hat_helmet_barbuta',
      palette: 'metal.iron',
    });
    // The body only there to see the item on is not saved.
    expect(merged.map((l) => l.layer)).not.toContain('body');
  });

  it('drops the empty part when a part is chosen for that layer, and adds no head to an item with none', () => {
    const chosen: BuilderLook = {
      bodyType: 'male',
      layers: {
        body: { part: 'lpc.{body}.body' },
        head: { part: 'lpc.{body}.heads_human_male' },
        hair_front: { part: 'lpc.{body}.hair_plain', palette: 'hair.black' },
      },
    };
    const merged = mergeItemLook([{ layer: 'hair_front', part: '', palette: '' }], chosen);
    expect(merged).toEqual([
      { layer: 'hair_front', part: 'lpc.{body}.hair_plain', palette: 'hair.black' },
    ]);
  });
});
