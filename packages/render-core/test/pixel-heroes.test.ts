import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANIMATIONS,
  AtlasPool,
  composeFrame,
  createPixelHeroesLibrary,
  heroPartId,
  PACK_FRAMES,
  PIXEL_HEROES_PRESET,
  PaperdollBaker,
  type Raster,
  type AtlasUploader,
  type Look,
  type PixelHeroesManifest,
} from '../src/index.js';
import { rasterFromPng } from './lpc.js';

/**
 * The Pixel Heroes rig, drawn with the art the game ships: 64 px frames, layered parts, one
 * direction of art mirrored for the other. Nothing here makes art; every pixel comes from
 * the pack.
 */

const DIR = resolve(import.meta.dirname, '../../client-web/public/assets/pixelheroes');
const BASE = '/assets/pixelheroes/';
const manifest = JSON.parse(readFileSync(join(DIR, 'heroes.json'), 'utf8')) as PixelHeroesManifest;

const library = createPixelHeroesLibrary(manifest, PIXEL_HEROES_PRESET, {
  baseUrl: BASE,
  load: (url) => rasterFromPng(join(DIR, url.startsWith(BASE) ? url.slice(BASE.length) : url)),
});

/** The first part of a layer, worn as its id. */
const first = (layer: keyof PixelHeroesManifest['layers']): { part: string } => ({
  part: heroPartId(layer as never, manifest.layers[layer]![0]!.key),
});

const hero: Look = {
  body: first('body'),
  head: first('head'),
  hair_front: first('hair_front'),
  torso: first('torso'),
  hands: first('hands'),
  weapon_main: first('weapon_main'),
};

/** Keeps every composed frame, so its pixels can be looked at. */
class Frames implements AtlasUploader {
  readonly written: Raster[] = [];
  createPage(): void {}
  write(_page: number, _x: number, _y: number, frame: Raster): void {
    this.written.push(frame);
  }
}

function opened(): { frames: Frames; baker: PaperdollBaker } {
  const frames = new Frames();
  const pool = new AtlasPool({
    pageSize: 2048,
    cell: 64,
    budgetBytes: 96 * 2 ** 20,
    uploader: frames,
  });
  return { frames, baker: new PaperdollBaker(PIXEL_HEROES_PRESET, library, pool) };
}

/** How many pixels of a composed frame are drawn at all. */
function ink(frame: Raster): number {
  let n = 0;
  for (let i = 3; i < frame.pixels.length; i += 4) if (frame.pixels[i]! > 0) n++;
  return n;
}

describe('the pack', () => {
  it('names every part by its layer and draws 64 px frames, one side', () => {
    expect(manifest.frameSize).toBe(64);
    expect(PIXEL_HEROES_PRESET.frameWidth).toBe(64);
    expect(PIXEL_HEROES_PRESET.frameHeight).toBe(64);
    expect(PIXEL_HEROES_PRESET.mirror).toEqual({ left: 'right' });
    for (const id of library.partsFor('body')) {
      expect(id).toMatch(/^heroes\.body\./);
    }
  });

  it('holds every frame the animation plays, cut from the pack’s own rects', () => {
    for (const layer of Object.keys(manifest.layers)) {
      for (const part of manifest.layers[layer]!) {
        const run = part.frames.Run;
        expect(run, `${layer}/${part.key}`).toHaveLength(PACK_FRAMES.Run!);
        for (const [x, y, w, h] of run!) {
          expect([w, h], `${layer}/${part.key}`).toEqual([64, 64]);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('plays every engine animation from an animation the pack has', () => {
    for (const [name, played] of Object.entries(ANIMATIONS)) {
      expect(PACK_FRAMES[played.pack], name).toBeGreaterThan(0);
      expect(PIXEL_HEROES_PRESET.animations[name]!.frames).toBe(PACK_FRAMES[played.pack]);
      expect(PIXEL_HEROES_PRESET.animations[name]!.frameMs).toBeGreaterThan(0);
    }
  });
});

describe('drawing a hero', () => {
  it('loads the sheets its look wears and bakes every frame of a run', async () => {
    expect(library.ready(hero)).toBe(false);
    await library.prepare(hero);
    expect(library.ready(hero)).toBe(true);

    const { frames, baker } = opened();
    const bake = baker.bake(hero, 'run');
    expect(bake.ready).toBe(true);
    expect(frames.written).toHaveLength(4);
    // The baker composes into one reused raster, so the frames are read by composing them.
    for (let frame = 0; frame < 4; frame++) {
      const drawn = composeFrame(hero, library, PIXEL_HEROES_PRESET, 'run', 'right', frame);
      expect([drawn.width, drawn.height]).toEqual([64, 64]);
      expect(ink(drawn), `run frame ${frame}`).toBeGreaterThan(50);
    }
  });

  it('draws the layers it wears, in the preset’s order', async () => {
    await library.prepare(hero);
    const plain = composeFrame(
      { body: hero.body },
      library,
      PIXEL_HEROES_PRESET,
      'stand',
      'right',
      0,
    );
    const layered = composeFrame(hero, library, PIXEL_HEROES_PRESET, 'stand', 'right', 0);
    expect(ink(plain)).toBeGreaterThanOrEqual(50);
    expect(ink(layered)).toBeGreaterThan(ink(plain));
  });

  it('draws a facing the preset does not mirror as the art is, and the other backwards', async () => {
    await library.prepare(hero);
    const { baker } = opened();
    const bake = baker.bake(hero, 'stand');
    const right = bake.uv('right', 0);
    const left = bake.uv('left', 0);
    expect(left.u0).toBeGreaterThan(left.u1);
    expect([left.u0, left.u1]).toEqual([right.u1, right.u0]);
  });

  it('draws nothing for a part it does not have, and keeps going', async () => {
    await library.prepare(hero);
    const look: Look = { ...hero, hat: { part: 'heroes.hat.NotAThing' } };
    const drawn = composeFrame(look, library, PIXEL_HEROES_PRESET, 'stand', 'right', 0);
    expect(ink(drawn)).toBeGreaterThan(50);
  });
});
