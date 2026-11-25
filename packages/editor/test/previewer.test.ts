import { describe, expect, it } from 'vitest';
import { createLpcLibrary, DEFAULT_PRESET, PAPERDOLL_LAYERS } from '@mmorpg/render-core';
import { MONSTER_LAYERS } from '@mmorpg/shared';
import { readLpcManifest } from '../../../tests/support/lpc.js';
import {
  bodyTypesOf,
  dress,
  layerRows,
  onBody,
  palettesOf,
  TEST_CHARACTERS,
} from '../src/sprites/test-looks.js';

/** The LPC art the game ships, as committed; listing parts reads only the manifest. */
const lpc = readLpcManifest(['male', 'female', 'muscular']);
const library = createLpcLibrary(lpc, DEFAULT_PRESET, { baseUrl: '/assets/lpc/' });
const character = (key: string) => TEST_CHARACTERS.find((c) => c.key === key)!;
const partsOn = (body: string, layer: string) =>
  layerRows(library, body).find((r) => r.layer === layer)!.parts;

describe('sprite previewer (B2.20 monster parts)', () => {
  it('lists every layer, the monster layers marked, with the LPC monster parts on them', () => {
    const rows = layerRows(library, 'male');
    expect(rows.map((r) => r.layer)).toEqual([...PAPERDOLL_LAYERS]);
    expect(rows.filter((r) => r.monster).map((r) => r.layer)).toEqual([...MONSTER_LAYERS]);
    for (const r of rows.filter((x) => x.monster))
      expect(r.parts.length, r.layer).toBeGreaterThan(0);

    expect(partsOn('male', 'head')).toEqual(
      expect.arrayContaining([
        'lpc.male.heads_human_male',
        'lpc.male.heads_orc_male',
        'lpc.male.heads_minotaur',
        'lpc.male.heads_skeleton',
        'lpc.male.heads_wolf_male',
        'lpc.male.heads_lizard_female',
        'lpc.male.heads_jack.jack',
        'lpc.male.heads_zombie',
        'lpc.male.heads_rat',
      ]),
    );
    expect(partsOn('female', 'body')).toEqual([
      'lpc.female.body',
      'lpc.female.body_skeleton',
      'lpc.female.body_zombie.zombie',
    ]);
    expect(partsOn('male', 'tail')).toEqual(
      expect.arrayContaining(['lpc.male.tail_lizard', 'lpc.male.tail_wolf.fur_grey']),
    );
    expect(partsOn('male', 'wings')).toEqual(
      expect.arrayContaining(['lpc.male.wings_bat.black', 'lpc.male.wings_feathered.white']),
    );
    expect(partsOn('male', 'horns')).toEqual([
      'lpc.male.head_horns_backwards',
      'lpc.male.head_horns_curled',
    ]);
    expect(partsOn('male', 'fins')).toEqual([
      'lpc.male.head_fins_fin',
      'lpc.male.head_fins_fin_short',
    ]);
    expect(partsOn('male', 'ears')).toContain('lpc.male.head_ears_wolf');
    expect(partsOn('male', 'ears_skin')).toContain('lpc.male.head_ears_wolf_skin');
    // Human layers list no monster parts.
    expect(partsOn('male', 'hair_front').some((p) => p.includes('ears'))).toBe(false);
  });

  it('offers the muscular body with only the parts LPC draws for it', () => {
    // Every body type the generator draws, from the index (children for NPC looks).
    expect(bodyTypesOf(lpc)).toEqual(['child', 'female', 'male', 'muscular', 'pregnant', 'teen']);
    expect(partsOn('muscular', 'body')).toEqual(['lpc.muscular.body']);
    expect(partsOn('muscular', 'head')).toContain('lpc.muscular.heads_minotaur');
    expect(partsOn('muscular', 'torso')).toEqual([]);
    expect(partsOn('muscular', 'weapon_main')).toContain(
      'lpc.muscular.weapon_polearm_spear.medium',
    );
    // The muscular body has no shoot art, so it is offered no bow; the male body is.
    expect(partsOn('muscular', 'weapon_main').some((p) => p.includes('_bow_'))).toBe(false);
    expect(partsOn('male', 'weapon_main')).toContain('lpc.male.weapon_ranged_bow_normal.light');
  });

  it('dresses a skeleton, an orc and a minotaur holding weapons, in parts LPC has', () => {
    expect(TEST_CHARACTERS.map((c) => c.key)).toEqual([
      'human',
      'skeleton',
      'orc',
      'minotaur',
      'wolf',
    ]);
    for (const c of TEST_CHARACTERS) {
      const body = c.body ?? 'male';
      const look = dress(c, body, lpc);
      // Every part the character wears exists for its body type, in a palette it takes.
      expect(Object.keys(look).sort(), c.key).toEqual(Object.keys(c.wear).sort());
      for (const [layer, worn] of Object.entries(look)) {
        expect(lpc.parts[worn.part]?.bodyType, `${c.key} ${layer}`).toBe(body);
        expect(lpc.parts[worn.part]?.slot, `${c.key} ${layer}`).toBe(layer);
        if (worn.palette)
          expect(palettesOf(lpc, worn.part), `${c.key} ${layer}`).toContain(worn.palette);
        else expect(palettesOf(lpc, worn.part), `${c.key} ${layer}`).toEqual([]);
      }
    }
    expect(dress(character('skeleton'), 'male', lpc)).toMatchObject({
      body: { part: 'lpc.male.body_skeleton', palette: 'cloth.white' },
      head: { part: 'lpc.male.heads_skeleton' },
      weapon_main: { part: 'lpc.male.weapon_sword_longsword.longsword' },
    });
    expect(dress(character('orc'), 'male', lpc)).toMatchObject({
      body: { palette: 'body.green' },
      head: { part: 'lpc.male.heads_orc_male', palette: 'body.green' },
      torso: { part: 'lpc.male.torso_armour_plate' },
      weapon_main: { part: 'lpc.male.weapon_blunt_waraxe.waraxe' },
    });
    expect(dress(character('minotaur'), 'muscular', lpc)).toMatchObject({
      body: { part: 'lpc.muscular.body', palette: 'body.fur_tan' },
      head: { part: 'lpc.muscular.heads_minotaur' },
      weapon_main: { part: 'lpc.muscular.weapon_polearm_spear.medium' },
    });
    // The winged wolf wears a part on every monster layer but fins and ear skin.
    expect(Object.keys(dress(character('wolf'), 'male', lpc)).sort()).toEqual([
      'body',
      'ears',
      'head',
      'horns',
      'tail',
      'wings',
    ]);
  });

  it('dresses the human on a muscular body with the male head, and no shirt LPC lacks', () => {
    const look = dress(character('human'), 'muscular', lpc);
    expect(look.head).toEqual({ part: 'lpc.muscular.heads_human_male', palette: 'body.light' });
    expect(look.torso).toBeUndefined();
    // Before the manifest loads, the first choice is taken: the starting look is as before.
    expect(dress(character('human'), 'male')).toEqual({
      body: { part: 'lpc.male.body', palette: 'body.light' },
      head: { part: 'lpc.male.heads_human_male', palette: 'body.light' },
      hair_front: { part: 'lpc.male.hair_plain', palette: 'hair.chestnut' },
      legs: { part: 'lpc.male.legs_pants', palette: 'cloth.brown' },
      feet: { part: 'lpc.male.feet_shoes_basic', palette: 'cloth.leather' },
      torso: { part: 'lpc.male.torso_clothes_longsleeve', palette: 'cloth.blue' },
      weapon_main: { part: 'lpc.male.weapon_sword_dagger.dagger' },
      shield: { part: 'lpc.male.shield_round.brown' },
    });
  });

  it('moves a look to another body type, keeping a body and a head', () => {
    // The orc on a muscular body keeps its head, skin and axe; LPC has no muscular armour.
    const orc = onBody(dress(character('orc'), 'male', lpc), 'male', 'muscular', lpc);
    expect(orc).toEqual({
      body: { part: 'lpc.muscular.body', palette: 'body.green' },
      head: { part: 'lpc.muscular.heads_orc_male', palette: 'body.green' },
      legs: { part: 'lpc.muscular.legs_pants', palette: 'cloth.brown' },
      weapon_main: { part: 'lpc.muscular.weapon_blunt_waraxe.waraxe' },
    });
    // LPC has no muscular skeleton: it gets the muscular body and head, in a skin palette
    // (the bones' cloth palette does not fit skin).
    const skeleton = onBody(dress(character('skeleton'), 'male', lpc), 'male', 'muscular', lpc);
    expect(skeleton.body).toEqual({ part: 'lpc.muscular.body', palette: 'body.light' });
    expect(skeleton.head).toEqual({ part: 'lpc.muscular.heads_skeleton', palette: 'cloth.white' });
    // A female human head on a muscular body, and back.
    const human = dress(character('human'), 'female', lpc);
    const there = onBody(human, 'female', 'muscular', lpc);
    expect(there.head?.part).toBe('lpc.muscular.heads_human_female');
    expect(onBody(there, 'muscular', 'female', lpc).head?.part).toBe(
      'lpc.female.heads_human_female',
    );
  });
});
