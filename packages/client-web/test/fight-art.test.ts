import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EFFECT_ART, effectArt } from '@mmorpg/shared';
import type * as THREE from 'three';
import { effectsFrom, type EffectsFile } from '../src/game/effect-art.js';
import { decodePng } from '../../../tests/support/png.js';

/**
 * The monster sheets and effect art the fight draws (B5.9b) are data: each file names an
 * image and where its frames are. Every frame must be inside its image, every image
 * credited, and the art must not be blank where a frame is read (LPC art only, never art
 * made in code).
 */

const ASSETS = resolve(import.meta.dirname, '../public/assets');
const read = (path: string) => readFileSync(resolve(ASSETS, path));
const json = <T>(path: string) => JSON.parse(read(path).toString('utf8')) as T;

/** How many pixels of a frame are not transparent. */
function inked(png: ReturnType<typeof decodePng>, x: number, y: number, w: number, h: number) {
  let n = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) if (png.rgba[(j * png.width + i) * 4 + 3]! > 0) n++;
  }
  return n;
}

interface Animation {
  start: number;
  frames: number;
  frameMs: number;
  loop: boolean;
}

interface Sheet {
  image: string;
  width: number;
  height: number;
  frame: number;
  rows: Record<'up' | 'left' | 'down' | 'right', number>;
  animations: Record<string, Animation>;
  death?: {
    image: string;
    width: number;
    height: number;
    frame: number;
    columns: number;
    frames: number;
  };
}

describe('monster sheets (B5.9b)', () => {
  const sheets = json<Record<string, Sheet>>('lpc-monsters/monsters.json');
  const credits = read('lpc-monsters/CREDITS.md').toString('utf8');

  it('every sheet idles and walks, and every frame of every row is inside its image and drawn', () => {
    expect(Object.keys(sheets).length).toBeGreaterThan(0);
    for (const [name, s] of Object.entries(sheets)) {
      const png = decodePng(read(`lpc-monsters/${s.image}`));
      expect([png.width, png.height], name).toEqual([s.width, s.height]);
      expect(Object.keys(s.animations), name).toEqual(expect.arrayContaining(['idle', 'walk']));
      expect(credits, name).toContain(s.image);
      for (const [anim, a] of Object.entries(s.animations)) {
        expect((a.start + a.frames) * s.frame, `${name} ${anim}`).toBeLessThanOrEqual(s.width);
        for (const row of Object.values(s.rows)) {
          expect((row + 1) * s.frame).toBeLessThanOrEqual(s.height);
          for (let f = a.start; f < a.start + a.frames; f++) {
            const ink = inked(png, f * s.frame, row * s.frame, s.frame, s.frame);
            expect(ink, `${name} ${anim} frame ${f} row ${row}`).toBeGreaterThan(20);
          }
        }
      }
      if (!s.death) continue;
      const d = s.death;
      const death = decodePng(read(`lpc-monsters/${d.image}`));
      expect([death.width, death.height], `${name} death`).toEqual([d.width, d.height]);
      expect(credits, name).toContain(d.image);
      expect(Math.ceil(d.frames / d.columns) * d.frame).toBeLessThanOrEqual(d.height);
      expect(d.columns * d.frame).toBeLessThanOrEqual(d.width);
    }
  });
});

describe('effect art (B5.9b)', () => {
  const file = json<{
    images: Record<string, { image: string; width: number; height: number }>;
    effects: Record<
      string,
      {
        image: string;
        cell: number;
        cells: [number, number][];
        frameMs: number;
        size: number;
        glow: number;
        light: string;
        loop: boolean;
      }
    >;
  }>('lpc-effects/effects.json');
  const credits = read('lpc-effects/CREDITS.md').toString('utf8');

  it('names the effects skills, statuses and hits use, each frame inside its image and drawn', () => {
    // What the fight plays by name: hits, projectiles, explosions and status looks.
    expect(Object.keys(file.effects)).toEqual(
      expect.arrayContaining([
        'hit',
        'crit',
        'block',
        'explosion',
        'bolt',
        'slime-ball',
        'poison',
        'burn',
        'stun',
        'sleep',
        'curse',
        'shield',
      ]),
    );
    // Publish checks names against shared's list, which is read from this file (E15): any
    // entry here is a name publish accepts, and a name not here is warned about.
    for (const [name, e] of Object.entries(file.effects)) {
      expect(effectArt(name), name).toEqual({ loop: e.loop });
      expect(Object.hasOwn(file.images, e.image), `${name} image`).toBe(true);
    }
    expect(Object.keys(EFFECT_ART).sort()).toEqual(Object.keys(file.effects).sort());
    expect(effectArt('no-such-effect')).toBeUndefined();
    expect(effectArt('toString')).toBeUndefined();
    const pngs = new Map(
      Object.entries(file.images).map(([key, img]) => {
        const png = decodePng(read(`lpc-effects/${img.image}`));
        expect([png.width, png.height], key).toEqual([img.width, img.height]);
        expect(credits, key).toContain(img.image);
        return [key, png];
      }),
    );
    for (const [name, e] of Object.entries(file.effects)) {
      const png = pngs.get(e.image)!;
      expect(png, name).toBeDefined();
      // A new entry gives every field the client plays it by (a missing one plays wrongly).
      expect(typeof e.loop, `${name} loop`).toBe('boolean');
      for (const f of ['frameMs', 'size', 'cell'] as const) {
        expect(Number.isFinite(e[f]) && e[f] > 0, `${name} ${f}`).toBe(true);
      }
      expect(Number.isInteger(e.cell), `${name} cell`).toBe(true);
      expect(Number.isFinite(e.glow) && e.glow >= 0, `${name} glow`).toBe(true);
      expect(e.cells.length, `${name} cells`).toBeGreaterThan(0);
      for (const c of e.cells) {
        expect(
          c.length === 2 && c.every((n) => Number.isInteger(n) && n >= 0),
          `${name} cell`,
        ).toBe(true);
      }
      expect(typeof e.light, `${name} light`).toBe('string');
      expect(e.light, name).toMatch(/^(#[0-9a-fA-F]{6})?$/);
      for (const [c, r] of e.cells) {
        expect((c + 1) * e.cell, name).toBeLessThanOrEqual(png.width);
        expect((r + 1) * e.cell, name).toBeLessThanOrEqual(png.height);
        expect(
          inked(png, c * e.cell, r * e.cell, e.cell, e.cell),
          `${name} ${c},${r}`,
        ).toBeGreaterThan(4);
      }
    }
  });

  it('plays any entry the file gains, by its name (E15)', () => {
    const more: EffectsFile = JSON.parse(JSON.stringify(file)) as EffectsFile;
    more.effects['test-spark'] = { ...more.effects.hit!, loop: true };
    const textures = new Map(
      Object.keys(more.images).map((k) => [k, {} as THREE.Texture] as const),
    );
    const played = effectsFrom(more, textures);
    expect(played.get('test-spark')?.art.loop).toBe(true);
    expect(played.get('test-spark')?.art.frames.length).toBe(more.effects.hit!.cells.length);
    expect(played.has('hit')).toBe(true);
  });
});
