import { beforeAll, describe, expect, it } from 'vitest';
import {
  blitFrame,
  composeFrame,
  DEFAULT_PRESET,
  DIRECTIONS,
  needsOversize,
  Raster,
  type Direction,
  type Look,
} from '../src/index.js';
import { lpcLibrary, prepared } from './lpc.js';

/**
 * Monsters built from the imported LPC monster parts (B2.20), as an NPC or a mob wears
 * them, each holding a weapon. Every frame is composed from the committed sheets.
 */
const SKELETON: Look = {
  body: { part: 'lpc.male.body_skeleton', palette: 'cloth.white' },
  head: { part: 'lpc.male.heads_skeleton', palette: 'cloth.white' },
  weapon_main: { part: 'lpc.male.weapon_sword_longsword.longsword' },
};
const ORC: Look = {
  body: { part: 'lpc.male.body', palette: 'body.green' },
  head: { part: 'lpc.male.heads_orc_male', palette: 'body.green' },
  legs: { part: 'lpc.male.legs_pants', palette: 'cloth.brown' },
  torso: { part: 'lpc.male.torso_armour_plate', palette: 'metal.iron' },
  weapon_main: { part: 'lpc.male.weapon_blunt_waraxe.waraxe' },
};
const MINOTAUR: Look = {
  body: { part: 'lpc.muscular.body', palette: 'body.fur_tan' },
  head: { part: 'lpc.muscular.heads_minotaur', palette: 'body.fur_tan' },
  legs: { part: 'lpc.muscular.legs_pants', palette: 'cloth.leather' },
  weapon_main: { part: 'lpc.muscular.weapon_polearm_spear.medium' },
};
/** A zombie: a pre-coloured body with no idle, run or combat stance art. */
const ZOMBIE: Look = {
  body: { part: 'lpc.male.body_zombie.zombie' },
  head: { part: 'lpc.male.heads_zombie', palette: 'body.zombie' },
};
/** A winged wolf-man: a tail and bat wings, which have front and back images. */
const WOLF: Look = {
  body: { part: 'lpc.male.body', palette: 'body.fur_brown' },
  head: { part: 'lpc.male.heads_wolf_male', palette: 'body.fur_brown' },
  ears: { part: 'lpc.male.head_ears_wolf', palette: 'hair.chestnut' },
  horns: { part: 'lpc.male.head_horns_curled', palette: 'body.fur_white' },
  tail: { part: 'lpc.male.tail_wolf.fur_brown' },
  wings: { part: 'lpc.male.wings_bat.black' },
};

const MONSTERS = [
  { name: 'skeleton', look: SKELETON, attack: 'slash', big: true },
  { name: 'orc', look: ORC, attack: 'slash', big: true },
  { name: 'minotaur', look: MINOTAUR, attack: 'thrust', big: false },
] as const;

const library = lpcLibrary();
const preset = DEFAULT_PRESET;

beforeAll(async () => {
  await prepared(library, SKELETON, ORC, MINOTAUR, ZOMBIE, WOLF);
}, 60_000);

/** A frame on the size the animation bakes on (the big frame for an oversize swing). */
function frame(look: Look, animation: string, direction: Direction, f: number, size: number) {
  return composeFrame(look, library, preset, animation, direction, f, size);
}

const sizeOf = (look: Look, animation: string, direction: Direction) =>
  needsOversize(look, library, preset, animation, direction)
    ? preset.oversizeFrame
    : preset.frameWidth;

/** Opaque pixels, their centre and the top row, in body-frame pixels. */
function stats(r: Raster) {
  const offset = (r.width - preset.frameWidth) / 2;
  let n = 0;
  let sy = 0;
  let top = Infinity;
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      if (r.alpha(x, y) === 0) continue;
      n++;
      sy += y - offset;
      top = Math.min(top, y - offset);
    }
  }
  return { n, y: n ? sy / n : NaN, top };
}

/** How much of `part`, drawn alone, shows unchanged in `full`: 0 hidden, 1 all on top. */
function shown(full: Raster, part: Raster): number {
  let n = 0;
  let same = 0;
  for (let i = 0; i < part.pixels.length; i += 4) {
    if (part.pixels[i + 3] === 0) continue;
    n++;
    if (
      full.pixels[i] === part.pixels[i] &&
      full.pixels[i + 1] === part.pixels[i + 1] &&
      full.pixels[i + 2] === part.pixels[i + 2] &&
      full.pixels[i + 3] === part.pixels[i + 3]
    ) {
      same++;
    }
  }
  return n ? same / n : 0;
}

const same = (a: Raster, b: Raster) => a.pixels.every((v, i) => v === b.pixels[i]);

/** Packed RGB of every opaque pixel. */
const colours = (r: Raster) => {
  const out: number[] = [];
  for (let i = 0; i < r.pixels.length; i += 4) {
    if (r.pixels[i + 3])
      out.push((r.pixels[i]! << 16) | (r.pixels[i + 1]! << 8) | r.pixels[i + 2]!);
  }
  return out;
};
const paletteColours = (id: string) =>
  new Set(library.palette(id)!.map(([r, g, b]) => (r << 16) | (g << 8) | b));

describe('monsters from LPC parts (B2.20)', () => {
  for (const { name, look, attack } of MONSTERS) {
    it(`a ${name} walks, ${attack}es and dies holding its weapon, facing every way`, () => {
      const layers = Object.entries(look) as [keyof Look, Look[keyof Look]][];
      for (const animation of ['walk', attack, 'hurt']) {
        const frames = preset.animations[animation]!.frames;
        for (const direction of DIRECTIONS) {
          const size = sizeOf(look, animation, direction);
          const standing = stats(frame({ head: look.head }, 'walk', direction, 0, size));
          for (let f = 0; f < frames; f++) {
            const full = frame(look, animation, direction, f, size);
            const where = `${animation} ${direction} ${f}`;
            expect(stats(full).n, where).toBeGreaterThan(600);
            // Every part (body, head, armour, pants, weapon) has art in every frame and
            // shows: nothing is lost behind the body. LPC pants have no fifth hurt frame.
            for (const [layer, part] of layers) {
              const alone = frame({ [layer]: part }, animation, direction, f, size);
              if (layer === 'legs' && animation === 'hurt' && f === 4) continue;
              expect(stats(alone).n, `${layer} ${where}`).toBeGreaterThan(0);
              expect(shown(full, alone), `${layer} ${where}`).toBeGreaterThan(0.1);
            }
            const head = frame({ head: look.head }, animation, direction, f, size);
            expect(shown(full, head), `head ${where}`).toBeGreaterThan(0.75);
            // The head sits at the top of the frame on its feet; the last hurt frame is the
            // LPC death fall, with the head down on the ground.
            const h = stats(head);
            if (animation === 'hurt' && f === frames - 1) {
              expect(h.y, where).toBeGreaterThan(standing.y + 8);
              expect(stats(full).top, where).toBeGreaterThan(
                stats(frame(look, 'walk', direction, 0, size)).top + 4,
              );
            } else if (animation !== 'hurt') {
              expect(h.y, where).toBeLessThan(32);
              expect(
                stats(frame({ body: look.body }, animation, direction, f, size)).y,
              ).toBeGreaterThan(h.y);
            }
          }
        }
      }
    });
  }

  it('turns: each facing draws differently; hurt is one row for every facing', () => {
    for (const { look } of MONSTERS) {
      const walk = DIRECTIONS.map((d) => frame(look, 'walk', d, 2, 64));
      for (let i = 0; i < walk.length; i++) {
        for (let j = i + 1; j < walk.length; j++) expect(same(walk[i]!, walk[j]!)).toBe(false);
      }
      const hurt = DIRECTIONS.map((d) => frame(look, 'hurt', d, 3, 64));
      for (const h of hurt) expect(same(h, hurt[0]!)).toBe(true);
    }
  });

  it('swings big weapons on the big frame, the spear on the body frame', () => {
    for (const { look, attack, big } of MONSTERS) {
      for (const direction of DIRECTIONS) {
        expect(needsOversize(look, library, preset, attack, direction)).toBe(big);
        expect(needsOversize(look, library, preset, 'walk', direction)).toBe(false);
      }
    }
    // The orc's war axe reaches outside the body frame mid-swing.
    const swing = frame(ORC, 'slash', 'left', 3, preset.oversizeFrame);
    let outside = 0;
    for (let y = 0; y < swing.height; y++) {
      for (let x = 0; x < swing.width; x++) {
        const inBody = x >= 64 && x < 128 && y >= 64 && y < 128;
        if (!inBody && swing.alpha(x, y) > 0) outside++;
      }
    }
    expect(outside).toBeGreaterThan(20);
  });

  it('colours monsters with skin palettes: a green orc, a tan minotaur, no human skin', () => {
    const light = paletteColours('body.light');
    const count = (look: Look, palette: string) => {
      const c = colours(frame(look, 'walk', 'down', 0, 64));
      const p = paletteColours(palette);
      return {
        skin: c.filter((x) => p.has(x)).length,
        human: c.filter((x) => light.has(x)).length,
      };
    };
    expect(count(ORC, 'body.green').skin).toBeGreaterThan(150);
    expect(count(ORC, 'body.green').human).toBe(0);
    expect(count(MINOTAUR, 'body.fur_tan').skin).toBeGreaterThan(300);
    expect(count(MINOTAUR, 'body.fur_tan').human).toBe(0);
    expect(count(SKELETON, 'cloth.white').skin).toBeGreaterThan(400);
    expect(count(SKELETON, 'cloth.white').human).toBe(0);
    // The same orc head in a zombie palette is another colour.
    const zombie = frame({ head: { ...ORC.head!, palette: 'body.zombie' } }, 'walk', 'down', 0, 64);
    expect(same(zombie, frame({ head: ORC.head }, 'walk', 'down', 0, 64))).toBe(false);
  });

  it('puts tails and wings behind the body or in front of it by facing, as LPC depth says', () => {
    const body = WOLF.body!;
    // Where the part and the body overlap, which one shows.
    const onTop = (part: keyof Look, direction: Direction) => {
      const full = frame({ body, [part]: WOLF[part] }, 'walk', direction, 0, 64);
      const p = frame({ [part]: WOLF[part] }, 'walk', direction, 0, 64);
      const b = frame({ body }, 'walk', direction, 0, 64);
      let partWins = 0;
      let bodyWins = 0;
      for (let i = 3; i < full.pixels.length; i += 4) {
        if (p.pixels[i] !== 255 || b.pixels[i] !== 255) continue;
        const rgb = (r: Raster) => r.pixels.slice(i - 3, i + 1).join();
        if (rgb(p) === rgb(b)) continue; // brown fur on a brown body: either could be on top
        if (rgb(full) === rgb(p)) partWins++;
        else if (rgb(full) === rgb(b)) bodyWins++;
      }
      return { partWins, bodyWins };
    };
    // Seen from behind (facing up), tail and wings cover the body; from the front, the body
    // covers them.
    for (const part of ['tail', 'wings'] as const) {
      const back = onTop(part, 'up');
      expect(back.partWins, part).toBeGreaterThan(0);
      expect(back.bodyWins, part).toBe(0);
      const front = onTop(part, 'down');
      expect(front.bodyWins, part).toBeGreaterThan(0);
      expect(front.partWins, part).toBe(0);
    }
    // Every part of the winged wolf shows somewhere when it walks.
    for (const direction of DIRECTIONS) {
      const full = frame(WOLF, 'walk', direction, 2, 64);
      for (const [layer, part] of Object.entries(WOLF)) {
        const alone = frame({ [layer]: part }, 'walk', direction, 2, 64);
        if (stats(alone).n === 0) continue; // ears and horns face away from some sides
        expect(shown(full, alone), `${layer} ${direction}`).toBeGreaterThan(0);
      }
    }
  });

  it('draws each tail and wing image at its LPC depth facing every way, the sides too', () => {
    const body = WOLF.body!;
    const bodyZ = library.part(body.part)!.layers![0]!.z;
    for (const part of ['tail', 'wings'] as const) {
      const images = library.part(WOLF[part]!.part)!.layers!;
      // LPC gives each a back image (under the body) and a front one (over it).
      expect(images.some((l) => l.z < bodyZ) && images.some((l) => l.z > bodyZ), part).toBe(true);
      for (const direction of DIRECTIONS) {
        // Pixels where the image and the body overlap in another colour, and where the
        // image is drawn at all.
        const behind = { overlap: 0, wrong: 0 };
        const front = { overlap: 0, drawn: 0, wrong: 0 };
        for (const f of [0, 2, 5]) {
          const full = frame({ body, [part]: WOLF[part] }, 'walk', direction, f, 64);
          const b = frame({ body }, 'walk', direction, f, 64);
          for (const layer of images) {
            const px = layer.frame('walk', direction, f);
            if (!px) continue;
            const image = new Raster(64, 64);
            blitFrame(image, px.image, px.x, px.y, px.w, px.h, undefined, undefined);
            for (let i = 3; i < image.pixels.length; i += 4) {
              if (image.pixels[i] !== 255) continue;
              const rgb = (r: Raster) => r.pixels.slice(i - 3, i + 1).join();
              const overlap = b.pixels[i] === 255 && rgb(b) !== rgb(image);
              if (layer.z < bodyZ) {
                if (!overlap) continue;
                behind.overlap++;
                if (rgb(full) !== rgb(b)) behind.wrong++;
              } else {
                front.drawn++;
                if (overlap) front.overlap++;
                if (rgb(full) !== rgb(image)) front.wrong++;
              }
            }
          }
        }
        const where = `${part} ${direction}`;
        // The body always covers the back image and never the front one.
        expect(behind.wrong, where).toBe(0);
        expect(front.wrong, where).toBe(0);
        if (direction === 'up') {
          expect(front.overlap, where).toBeGreaterThan(0);
        } else {
          // Facing down, left or right, the part hangs behind the body.
          expect(behind.overlap, where).toBeGreaterThan(0);
        }
      }
    }
    // From the side the near wing is the front image, beside the body.
    for (const direction of ['left', 'right'] as const) {
      const near = library
        .part(WOLF.wings!.part)!
        .layers!.filter((l) => l.z > bodyZ)
        .some((l) => l.frame('walk', direction, 0));
      expect(near, direction).toBe(true);
    }
  });

  it('moves the head with the body when the body has no art for an animation', () => {
    // The skeleton body has no run or combat stance, the muscular one no combat stance, the
    // zombie body no idle, run or combat stance; their heads have all of them. The whole
    // look plays what the body plays instead, so the head stays on it.
    const cases: [Look, string, string][] = [
      [SKELETON, 'run', 'walk'],
      [SKELETON, 'combat_idle', 'idle'],
      [MINOTAUR, 'combat_idle', 'idle'],
      [ZOMBIE, 'idle', 'stand'],
      [ZOMBIE, 'run', 'walk'],
      [ZOMBIE, 'combat_idle', 'stand'],
    ];
    for (const [look, animation, played] of cases) {
      expect(
        library.part(look.head!.part)!.layers!.some((l) => l.frame(animation, 'down', 0)),
      ).toBe(true);
      const frames = preset.animations[animation]!.frames;
      const own = preset.animations[played]!.frames;
      for (const direction of DIRECTIONS) {
        for (let f = 0; f < frames; f++) {
          const where = `${look.body!.part} ${animation} ${direction} ${f}`;
          expect(
            same(
              frame(look, animation, direction, f, 64),
              frame(look, played, direction, f % own, 64),
            ),
            where,
          ).toBe(true);
        }
      }
    }
    // A head alone, or on a body with the art, plays its own run.
    const head = { head: SKELETON.head };
    expect(same(frame(head, 'run', 'left', 2, 64), frame(head, 'walk', 'left', 2, 64))).toBe(false);
    expect(same(frame(ORC, 'run', 'left', 2, 64), frame(ORC, 'walk', 'left', 2, 64))).toBe(false);
  });
});
