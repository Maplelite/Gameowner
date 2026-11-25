import { describe, expect, it } from 'vitest';
import { createPixelHeroesLibrary, PAPERDOLL_LAYERS } from '@mmorpg/render-core';
import { MONSTER_LAYERS } from '@mmorpg/shared';
import { readHeroes } from '../../../tests/support/heroes.js';
import { heroBodies, heroKeyOf, heroPartIds } from '../src/sprites/hero-art.js';
import {
  dress,
  layerRows,
  onBody,
  TEST_CHARACTERS,
  type TestCharacter,
} from '../src/sprites/test-looks.js';

/** The character rig the game ships, as committed; listing parts reads only the index. */
const heroes = readHeroes();
const library = createPixelHeroesLibrary(heroes, undefined, { baseUrl: '/assets/pixelheroes/' });
const character = (key: string) => TEST_CHARACTERS.find((c) => c.key === key)!;
const partsOn = (layer: string) =>
  layerRows(library, 'Human').find((r) => r.layer === layer)!.parts;

describe('sprite previewer on the character rig', () => {
  it('lists every layer, with the rig’s parts on the layers it draws', () => {
    const rows = layerRows(library, 'Human');
    expect(rows.map((r) => r.layer)).toEqual([...PAPERDOLL_LAYERS]);
    // The rig has no art for the monster layers, so they list nothing.
    for (const layer of MONSTER_LAYERS) expect(partsOn(layer), layer).toEqual([]);

    expect(partsOn('body')).toHaveLength(19);
    expect(partsOn('body')).toEqual(
      expect.arrayContaining(['heroes.body.Human', 'heroes.body.Elf']),
    );
    expect(partsOn('head')).toEqual(heroPartIds(heroes, 'head'));
    expect(library.part('heroes.hat.ArcherHood')).toBeDefined();
    expect(partsOn('hair_front')).toHaveLength(17);
    expect(partsOn('torso').length).toBeGreaterThan(50);
    expect(partsOn('weapon_main').length).toBeGreaterThan(100);
    // Parts are ids the library resolves, and a menu shows the pack's own name for each.
    for (const id of partsOn('hat')) {
      expect(partsOn('hat'), id).toContain(id);
      expect(heroKeyOf(id)).not.toContain('.');
    }
    expect(heroKeyOf('heroes.hat.ArcherHood')).toBe('ArcherHood');
    expect(heroKeyOf('lpc.male.hat_hood')).toBe('lpc.male.hat_hood');
  });

  it('offers every body the rig draws, the game’s races among them', () => {
    const bodies = heroBodies(heroes);
    expect(bodies).toHaveLength(19);
    expect(bodies).toEqual([...bodies].sort());
    expect(bodies).toEqual(expect.arrayContaining(['Human', 'Elf', 'Skeleton', 'Orc']));
    // Every body has a head of its own, so a character dresses on any of them.
    for (const body of bodies) expect(partsOn('head'), body).toContain(`heroes.head.${body}`);
  });

  it('dresses the test characters in parts the rig has, on the body they name', () => {
    expect(TEST_CHARACTERS.map((c) => c.key)).toEqual([
      'hero',
      'knight',
      'ranger',
      'wizard',
      'skeleton',
    ]);
    for (const c of TEST_CHARACTERS) {
      const body = c.body ?? 'Human';
      const look = dress(c, body, heroes);
      // Every layer the character names has a part, and it is a part of that body's rig.
      expect(Object.keys(look).sort(), c.key).toEqual(Object.keys(c.wear).sort());
      for (const [layer, worn] of Object.entries(look)) {
        expect(worn.part.startsWith(`heroes.${layer}.`), `${c.key} ${layer}`).toBe(true);
        expect(partsOn(layer), `${c.key} ${layer}`).toContain(worn.part);
      }
      expect(look.body?.part).toBe(`heroes.body.${body}`);
      expect(look.head?.part).toBe(`heroes.head.${body}`);
    }
    expect(dress(character('hero'), 'Human', heroes)).toEqual({
      body: { part: 'heroes.body.Human' },
      head: { part: 'heroes.head.Human' },
      hair_front: { part: 'heroes.hair_front.Hair1' },
      torso: { part: 'heroes.torso.ArcherTunic' },
      hands: { part: 'heroes.hands.ArcherTunic' },
      hat: { part: 'heroes.hat.BanditBandana' },
      weapon_main: { part: 'heroes.weapon_main.BastardSword' },
    });
    expect(dress(character('knight'), 'Human', heroes)).toMatchObject({
      torso: { part: 'heroes.torso.BlueKnight' },
      hat: { part: 'heroes.hat.BlueKnightHelmet' },
      shield: { part: 'heroes.shield.IronBuckler' },
      cape_back: { part: 'heroes.cape_back.Cape' },
    });
    const ranger = dress(character('ranger'), 'Elf', heroes);
    expect(ranger).toMatchObject({
      body: { part: 'heroes.body.Elf' },
      hair_front: { part: 'heroes.hair_front.Hair7' },
      weapon_main: { part: 'heroes.weapon_main.BattleBow' },
    });
    expect(dress(character('skeleton'), 'Skeleton', heroes)).toEqual({
      body: { part: 'heroes.body.Skeleton' },
      head: { part: 'heroes.head.Skeleton' },
      weapon_main: { part: 'heroes.weapon_main.BastardSword' },
    });
  });

  it('leaves out a part the rig does not draw, rather than dressing a hole', () => {
    const picky: TestCharacter = {
      key: 'picky',
      label: 'Picky',
      body: null,
      wear: { torso: { keys: ['NoSuchTunic', 'Angel'] }, hat: { keys: ['NoSuchHat'] } },
    };
    expect(dress(picky, 'Human', heroes)).toEqual({
      body: { part: 'heroes.body.Human' },
      head: { part: 'heroes.head.Human' },
      torso: { part: 'heroes.torso.Angel' },
    });
    // A body the rig does not draw leaves the body and head out.
    expect(dress(picky, 'Nobody', heroes)).toEqual({ torso: { part: 'heroes.torso.Angel' } });
  });

  it('moves a look to another body, keeping every other part', () => {
    const there = onBody(dress(character('ranger'), 'Elf', heroes), 'Elf', 'Human', heroes);
    expect(there).toMatchObject({
      body: { part: 'heroes.body.Human' },
      head: { part: 'heroes.head.Human' },
      hair_front: { part: 'heroes.hair_front.Hair7' },
      torso: { part: 'heroes.torso.ArcherTunic' },
      hat: { part: 'heroes.hat.ArcherHood' },
      weapon_main: { part: 'heroes.weapon_main.BattleBow' },
    });
    // A body the rig does not draw leaves the body it had.
    const elfish = dress(character('ranger'), 'Elf', heroes);
    expect(onBody(elfish, 'Elf', 'Nobody', heroes)).toEqual(elfish);
  });
});
