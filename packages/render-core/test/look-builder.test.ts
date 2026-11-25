import { beforeAll, describe, expect, it } from 'vitest';
import {
  codeToLook,
  concretePart,
  drawable,
  lookToCode,
  misfitParts,
  misfits,
  neutralPart,
  PAPERDOLL_LAYERS,
  randomLayer,
  randomLook,
  seededRng,
  withBodyType,
  withoutMisfits,
  type BuilderLook,
  type LpcLibrary,
} from '../src/index.js';
import { lpcLibrary } from './lpc.js';

/** The look rules (B4.6b), on the game's own imported LPC art. */
let library: LpcLibrary;
const BODIES = ['male', 'female', 'muscular', 'teen', 'pregnant'];

beforeAll(async () => {
  library = lpcLibrary();
  for (const b of [...BODIES, 'child']) await library.loadParts(b);
}, 120_000);

const hero: BuilderLook = {
  bodyType: 'male',
  layers: {
    body: { part: 'lpc.{body}.body', palette: 'body.olive' },
    head: { part: 'lpc.{body}.heads_human_male', palette: 'body.olive' },
    hair_front: { part: 'lpc.{body}.hair_plain', palette: 'hair.chestnut' },
    legs: { part: 'lpc.{body}.legs_pants', palette: 'cloth.brown' },
    torso: { part: 'lpc.{body}.torso_clothes_longsleeve', palette: 'cloth.blue' },
  },
};

/** Every part of a look exists for its body type and every palette is one its part takes. */
function expectValid(look: BuilderLook) {
  expect(Object.keys(look.layers).length).toBeGreaterThan(1);
  expect(look.layers.body).toBeDefined();
  expect(look.layers.head).toBeDefined();
  for (const [layer, worn] of Object.entries(look.layers)) {
    expect(PAPERDOLL_LAYERS as readonly string[]).toContain(layer);
    const id = concretePart(worn.part, look.bodyType);
    const part = library.manifest.parts[id];
    expect(part, `${layer}: ${id}`).toBeDefined();
    expect(part!.slot).toBe(layer);
    expect(part!.bodyType).toBe(look.bodyType);
    expect(part!.use).toBeUndefined();
    if (worn.palette) expect(library.palettesFor(id)).toContain(worn.palette);
  }
  expect(misfits(look, library.has)).toEqual([]);
}

describe('the look builder rules (B4.6b)', () => {
  it('writes a look as the typed code and reads it back the same', () => {
    const code = lookToCode(hero);
    expect(code).toBe(
      [
        'body=lpc.male.body@body.olive',
        'head=lpc.male.heads_human_male@body.olive',
        'legs=lpc.male.legs_pants@cloth.brown',
        'torso=lpc.male.torso_clothes_longsleeve@cloth.blue',
        'hair_front=lpc.male.hair_plain@hair.chestnut',
      ].join(' '),
    );
    const back = codeToLook(code);
    expect('look' in back && back.look).toEqual(hero);
    expect(lookToCode((back as { look: BuilderLook }).look)).toBe(code);
  });

  it('keeps the code exactly through a round trip, odd parts included', () => {
    const code =
      'body=lpc.female.body@body.light cape_back=lpc.{body}.cape_solid@cloth.red wings=lpc.male.wings_bat.black';
    const read = codeToLook(code) as { look: BuilderLook };
    expect(read.look.bodyType).toBe('female');
    // A part made for another body stays as written; the rest become body-neutral.
    expect(read.look.layers.wings!.part).toBe('lpc.male.wings_bat.black');
    expect(read.look.layers.body!.part).toBe('lpc.{body}.body');
    expect(lookToCode(read.look)).toBe(
      'cape_back=lpc.female.cape_solid@cloth.red body=lpc.female.body@body.light wings=lpc.male.wings_bat.black',
    );
    expect(codeToLook('sheet:slime')).toEqual({ error: 'a sheet is not a built look' });
    expect('error' in codeToLook('snout=lpc.x')).toBe(true);
    expect(codeToLook('')).toEqual({ look: { bodyType: 'male', layers: {} } });
  });

  it('marks a part that does not fit the body type, leaves it out, and lists it', () => {
    // A part the art has for one body type and not for another.
    const only = misfitParts(library, 'torso', 'male', BODIES);
    expect(only.length).toBeGreaterThan(0);
    const odd = only[0]!;
    const other = library.manifest.parts[odd.id]!.bodyType;
    expect(odd.bodyTypes).toContain(other);
    expect(library.manifest.parts[concretePart(neutralPart(odd.id), 'male')]).toBeUndefined();

    const look: BuilderLook = {
      bodyType: 'male',
      layers: { ...hero.layers, torso: { part: neutralPart(odd.id), palette: undefined } },
    };
    expect(misfits(look, library.has)).toEqual(['torso']);
    // Left out of what is drawn, and the rest stays.
    const drawn = drawable(look, library.has);
    expect(drawn.torso).toBeUndefined();
    expect(drawn.body?.part).toBe('lpc.male.body');
    // On the body it was made for, it fits.
    const fitted = { ...look, bodyType: other };
    expect(misfits(fitted, library.has)).not.toContain('torso');
    // What is written down (the saved row, the typed code) leaves it out too.
    const written = withoutMisfits(look, library.has);
    expect(written.layers.torso).toBeUndefined();
    expect(lookToCode(written)).not.toContain('torso=');
    expect(lookToCode(look)).toContain('torso=');
    expect(written.layers.body).toEqual(look.layers.body);
    // A male torso written for a muscular look is a misfit by name alone.
    const male = misfitParts(library, 'torso', 'muscular', BODIES).find((m) =>
      m.bodyTypes.includes('male'),
    )!;
    const mixed: BuilderLook = {
      bodyType: 'muscular',
      layers: { ...hero.layers, torso: { part: male.id } },
    };
    expect(Object.keys(withoutMisfits(mixed, library.has).layers)).not.toContain('torso');
  });

  it('changes body type: parts that fit move over, the rest are left out and listed', () => {
    const odd = misfitParts(library, 'torso', 'male', BODIES)[0]!;
    const other = odd.bodyTypes[0]!;
    const onOther: BuilderLook = {
      bodyType: other,
      layers: { ...hero.layers, torso: { part: neutralPart(odd.id) } },
    };
    const moved = withBodyType(onOther, 'male', library);
    expect(moved.left).toEqual(['torso']);
    expect(moved.look.bodyType).toBe('male');
    expect(moved.look.layers.torso).toBeUndefined();
    expect(moved.look.layers.hair_front).toEqual(hero.layers.hair_front);
    expectValid(moved.look);
    // The skin colour is kept when the head has to be replaced.
    expect(moved.look.layers.body!.palette).toBe('body.olive');
  });

  it('gives a body and head even when the old head has no version for the new body', () => {
    const skeleton: BuilderLook = {
      bodyType: 'male',
      layers: {
        body: { part: 'lpc.{body}.body_skeleton', palette: 'cloth.white' },
        head: { part: 'lpc.{body}.heads_skeleton' },
      },
    };
    const moved = withBodyType(skeleton, 'muscular', library);
    expect(moved.look.layers.body).toBeDefined();
    expect(moved.look.layers.head).toBeDefined();
    expect(misfits(moved.look, library.has)).toEqual([]);
  });

  it('randomises a valid look, for every body type, over many seeds', () => {
    for (const bodyType of BODIES) {
      for (let seed = 1; seed <= 25; seed++) {
        const look = randomLook(library, seededRng(seed), { bodyType });
        expect(look.bodyType).toBe(bodyType);
        expectValid(look);
        // The typed code of a random look reads back to the same look.
        const back = codeToLook(lookToCode(look)) as { look: BuilderLook };
        expect(lookToCode(back.look)).toBe(lookToCode(look));
      }
    }
  });

  it('randomises with variety, and the same seed gives the same look', () => {
    const a = lookToCode(randomLook(library, seededRng(7), { bodyTypes: ['male', 'female'] }));
    expect(lookToCode(randomLook(library, seededRng(7), { bodyTypes: ['male', 'female'] }))).toBe(
      a,
    );
    const codes = new Set<string>();
    const layersSeen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const look = randomLook(library, seededRng(seed), { bodyType: 'male' });
      codes.add(lookToCode(look));
      for (const l of Object.keys(look.layers)) layersSeen.add(l);
    }
    expect(codes.size).toBeGreaterThan(55);
    // Eyes, eyebrows, hair, clothes and worn extras all turn up.
    for (const l of [
      'expression',
      'eyebrows',
      'hair_front',
      'torso',
      'legs',
      'feet',
      'hat',
      'belt',
    ]) {
      expect(layersSeen, l).toContain(l);
    }
  });

  it('keeps tails and wings off a random look unless monster parts are asked for', () => {
    const monsterLayers = ['tail', 'wings', 'horns', 'fins', 'ears', 'ears_skin'];
    for (let seed = 1; seed <= 40; seed++) {
      const plain = randomLook(library, seededRng(seed), { bodyType: 'male' });
      for (const l of monsterLayers) expect(plain.layers).not.toHaveProperty(l);
    }
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const look = randomLook(library, seededRng(seed), { bodyType: 'male', monster: true });
      expectValid(look);
      for (const l of monsterLayers) if (look.layers[l as 'tail']) seen.add(l);
    }
    expect(seen.has('tail') || seen.has('wings')).toBe(true);
  });

  it('randomises one layer to a part that fits, and leaves the others alone', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const next = randomLayer(library, seededRng(seed), hero, 'hair_front');
      expect(next.layers.hair_front).toBeDefined();
      expect(next.layers.torso).toEqual(hero.layers.torso);
      expect(next.layers.legs).toEqual(hero.layers.legs);
      expectValid(next);
    }
    // One layer's random head is a human one, as for a whole random look.
    for (let seed = 1; seed <= 30; seed++) {
      const head = randomLayer(library, seededRng(seed), hero, 'head').layers.head!;
      expect(head.part).toContain('.heads_human_');
    }
    // A layer none of the body type's parts are on leaves the look as it was.
    expect(randomLayer(library, seededRng(1), hero, 'wheelchair')).toBe(hero);
  });
});
