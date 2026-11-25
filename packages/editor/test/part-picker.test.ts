import { describe, expect, it } from 'vitest';
import { EFFECT_LAYERS, NPC_ONLY_LAYERS, parseMobLook } from '@mmorpg/shared';
import { createLpcLibrary, DEFAULT_PRESET } from '@mmorpg/render-core';
import { readLpcManifest } from '../../../tests/support/lpc.js';
import { bodyNeutralPart, creationBodyTypes, putInLookCode } from '../src/sprites/lpc-art.js';
import {
  baseLook,
  coloursFor,
  defaultPalette,
  findParts,
  PAGE_SIZE,
} from '../src/sprites/PartPicker.js';

/** Searching the whole LPC set (B2.16b), on the parts as committed. */
const manifest = readLpcManifest('all');
const library = createLpcLibrary(manifest, DEFAULT_PRESET, { baseUrl: '/assets/lpc/' });
const find = (f: Partial<Parameters<typeof findParts>[1]>) =>
  findParts(library, { layer: '', bodyType: 'male', colour: '', query: '', ...f });

describe('the part finder', () => {
  it('searches by kind, name, body type and colour', () => {
    const everything = find({});
    expect(everything.length).toBeGreaterThan(3000);
    expect(everything.every((id) => id.startsWith('lpc.male.'))).toBe(true);
    // Sorted, so pages are stable.
    expect(everything).toEqual([...everything].sort());

    const hair = find({ layer: 'hair_front' });
    expect(hair.length).toBeGreaterThan(50);
    expect(hair.every((id) => manifest.parts[id]!.slot === 'hair_front')).toBe(true);

    // By name: every word must be in the name, id or kind, in any case.
    const backpacks = find({ query: 'BACKPACK' });
    expect(backpacks.length).toBeGreaterThan(0);
    expect(backpacks.every((id) => /backpack/i.test(`${manifest.parts[id]!.name} ${id}`))).toBe(
      true,
    );
    expect(find({ query: 'backpack nonsenseword' })).toEqual([]);
    expect(find({ layer: 'nose', query: 'big' }).map((id) => manifest.parts[id]!.name)).toEqual(
      expect.arrayContaining([expect.stringMatching(/big/i)]),
    );

    // By body type.
    const child = find({ bodyType: 'child' });
    expect(child.length).toBeGreaterThan(50);
    expect(child.length).toBeLessThan(everything.length);
    expect(child.every((id) => id.startsWith('lpc.child.'))).toBe(true);

    // By colour: a pre-coloured part has its variant, a recolourable one its palettes.
    const blonde = find({ layer: 'hair_front', colour: 'blonde' });
    expect(blonde.length).toBeGreaterThan(50);
    expect(blonde.length).toBeLessThanOrEqual(hair.length);
    const coloured = find({ layer: 'weapon_main', colour: 'steel' });
    expect(coloured.length).toBeGreaterThan(0);
    for (const id of coloured) {
      const part = manifest.parts[id]!;
      expect(
        part.variant === 'steel' || library.palettesFor(id).some((p) => p.endsWith('.steel')),
      ).toBe(true);
    }
    expect(coloursFor(library, 'male', 'hair_front')).toContain('blonde');
    expect(coloursFor(library, 'male', 'hair_front')).not.toContain('steel');
  });

  it('is fast over the whole set, and a page is a few dozen', () => {
    const started = performance.now();
    for (let i = 0; i < 10; i++) {
      find({ query: 'robe' });
      find({ colour: 'red' });
    }
    expect((performance.now() - started) / 20).toBeLessThan(150);
    expect(PAGE_SIZE).toBeLessThanOrEqual(50);
  });

  it('marks parts a player does not pick, but lists them', () => {
    const marked = Object.values(manifest.parts).filter((p) => p.use);
    expect(marked.length).toBeGreaterThan(0);
    for (const p of marked) {
      expect(['npc', 'effect']).toContain(p.use);
      expect((p.use === 'npc' ? NPC_ONLY_LAYERS : EFFECT_LAYERS) as readonly string[]).toContain(
        p.slot,
      );
    }
    expect(find({ layer: 'shadow' })).not.toEqual([]);
  });

  it('shows a part on a bare character of its body type', () => {
    expect(baseLook(library, 'male')).toEqual({
      body: { part: 'lpc.male.body', palette: 'body.light' },
      head: { part: 'lpc.male.heads_human_male', palette: 'body.light' },
    });
    // A child has its own head; a body type with none gets the body only.
    expect(baseLook(library, 'child').head?.part).toBe('lpc.child.heads_human_child');
    expect(baseLook(library, 'nobody')).toEqual({});
  });
});

describe('art picked for an item', () => {
  it('names the art for whoever wears it, and offers the creation body types', () => {
    expect(bodyNeutralPart('lpc.male.backpack_basket')).toBe('lpc.{body}.backpack_basket');
    expect(bodyNeutralPart('lpc.muscular.weapon_sword.long.steel')).toBe(
      'lpc.{body}.weapon_sword.long.steel',
    );
    expect(bodyNeutralPart('lpc.{body}.body')).toBe('lpc.{body}.body');
    expect(bodyNeutralPart('item.potion')).toBe('item.potion');
    expect(creationBodyTypes(manifest)).not.toContain('child');
    expect(creationBodyTypes(manifest)).toEqual(
      expect.arrayContaining(['male', 'female', 'muscular']),
    );
  });
});

describe('faces in the finder', () => {
  const faces = () => find({ layer: 'expression', query: 'shock' });
  it("finds a face by either of its two colours, and starts it in the look's skin", () => {
    const [face] = faces();
    expect(face).toBeDefined();
    expect(find({ layer: 'expression', colour: 'green' }).length).toBeGreaterThan(0);
    const names = coloursFor(library, 'male', 'expression');
    expect(names).toContain('green');
    expect(names.some((n) => n.includes('+'))).toBe(false);
    const palettes = library.palettesFor(face!);
    expect(defaultPalette(palettes, 'body.olive')).toMatch(/^body\.olive\+eye\./);
    expect(defaultPalette(palettes)).toBe(palettes[0]);
    expect(defaultPalette(['body.light'], 'body.olive')).toBe('body.light');
    expect(defaultPalette([])).toBe('');
  });
});

describe('a look written as text', () => {
  it('puts a part in, replacing the same layer and keeping the rest', () => {
    expect(putInLookCode('', 'hat', 'lpc.{body}.hat_hood', 'cloth.red')).toBe(
      'hat=lpc.{body}.hat_hood@cloth.red',
    );
    expect(
      putInLookCode(
        'body=lpc.{body}.body@body.light hat=lpc.{body}.hat_a',
        'hat',
        'lpc.{body}.hat_b',
        '',
      ),
    ).toBe('body=lpc.{body}.body@body.light hat=lpc.{body}.hat_b');
    // A face's two-colour palette is a valid look word.
    const word = putInLookCode(
      '',
      'expression',
      'lpc.{body}.face_shock.male',
      'body.light+eye.blue',
    );
    expect(parseMobLook(word)).toEqual({
      look: {
        kind: 'paperdoll',
        layers: {
          expression: { part: 'lpc.{body}.face_shock.male', palette: 'body.light+eye.blue' },
        },
      },
    });
  });
});
