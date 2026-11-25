import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MONSTER_ART, monsterSheets, parseMobLook } from '@mmorpg/shared';
import { decodePng } from '../../../tests/support/png.js';
import { readLpcManifest } from '../../../tests/support/lpc.js';

/**
 * The art of every monster of the opening (O2, O3): each design monster has an entry, and
 * every entry's sheet and frames load: the image is there, each frame of each direction is
 * inside it and drawn, the sheet is credited, and a paper-doll monster uses parts and
 * palettes the paper-doll library has. All art comes from the credited packs.
 */

const ASSETS = resolve(import.meta.dirname, '../public/assets');
const read = (path: string) => readFileSync(resolve(ASSETS, path));
const json = <T>(path: string) => JSON.parse(read(path).toString('utf8')) as T;

interface Anim {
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
  foot: number;
  size?: number;
  rows: Record<'up' | 'left' | 'down' | 'right', number>;
  animations: Record<string, Anim>;
  death?: {
    image: string;
    width: number;
    height: number;
    frame: number;
    columns: number;
    frames: number;
    frameMs: number;
    size?: number;
  };
}

const sheets = json<Record<string, Sheet>>('lpc-monsters/monsters.json');
const credits = read('lpc-monsters/CREDITS.md').toString('utf8');
const manifest = readLpcManifest();

function ink(png: ReturnType<typeof decodePng>, x: number, y: number, w: number, h: number) {
  let n = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) if (png.rgba[(j * png.width + i) * 4 + 3]! > 0) n++;
  }
  return n;
}

describe('monster art entries (O2, O3)', () => {
  it('covers the design: every area band, the bosses and the dungeons', () => {
    const count = (s: string) => MONSTER_ART.filter((m) => m.section === s).length;
    expect(count('A4')).toBe(16);
    expect(count('A5')).toBeGreaterThanOrEqual(33);
    expect(count('A6')).toBeGreaterThanOrEqual(33);
    expect(count('A7')).toBeGreaterThanOrEqual(15);
    expect(count('A9')).toBeGreaterThanOrEqual(6);
    expect(count('A10')).toBeGreaterThanOrEqual(40);
    const names = MONSTER_ART.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(
      expect.arrayContaining([
        'Ash Slime',
        'Hollowbough',
        'The Wartotaur',
        'The Twinhead Wyrm',
        'Grotto Smuggler',
        'The Ash-Crowned King',
        'The Webmother',
      ]),
    );
  });

  it('every sprite reads as a mob look', () => {
    for (const m of MONSTER_ART) {
      const look = parseMobLook(m.sprite);
      expect('look' in look, `${m.name}: ${m.sprite}`).toBe(true);
      if ('look' in look) expect(look.look.kind, m.name).not.toBe('none');
    }
  });

  it("every entry's sheet exists and its frames load: inside the image, drawn, credited", () => {
    const names = monsterSheets();
    expect(names.length).toBeGreaterThan(80);
    const seen = new Map<string, ReturnType<typeof decodePng>>();
    const load = (file: string) => {
      let png = seen.get(file);
      if (!png) {
        png = decodePng(read(`lpc-monsters/${file}`));
        seen.set(file, png);
      }
      return png;
    };
    for (const name of names) {
      const s = sheets[name];
      expect(s, `sheet ${name}`).toBeDefined();
      if (!s) continue;
      const png = load(s.image);
      expect([png.width, png.height], name).toEqual([s.width, s.height]);
      expect(credits, name).toContain(s.image);
      expect(s.size ?? s.frame, name).toBeGreaterThanOrEqual(s.frame * 0.5);
      expect(s.foot, name).toBeGreaterThanOrEqual(0);
      expect(s.foot, name).toBeLessThan(s.frame);
      expect(Object.keys(s.animations), name).toEqual(
        expect.arrayContaining(['idle', 'walk', 'attack', 'hurt']),
      );
      for (const [anim, a] of Object.entries(s.animations)) {
        expect((a.start + a.frames) * s.frame, `${name} ${anim}`).toBeLessThanOrEqual(s.width);
        for (const row of Object.values(s.rows)) {
          expect((row + 1) * s.frame).toBeLessThanOrEqual(s.height);
          for (let f = a.start; f < a.start + a.frames; f++) {
            expect(
              ink(png, f * s.frame, row * s.frame, s.frame, s.frame),
              `${name} ${anim} frame ${f} row ${row}`,
            ).toBeGreaterThan(10);
          }
        }
      }
      if (!s.death) continue;
      const d = s.death;
      const death = load(d.image);
      expect([death.width, death.height], `${name} death`).toEqual([d.width, d.height]);
      expect(credits, name).toContain(d.image);
      expect(Math.ceil(d.frames / d.columns) * d.frame).toBeLessThanOrEqual(d.height);
      expect(d.columns * d.frame).toBeLessThanOrEqual(d.width);
      for (let f = 0; f < d.frames; f++) {
        const col = f % d.columns;
        const row = Math.floor(f / d.columns);
        expect(
          ink(death, col * d.frame, row * d.frame, d.frame, d.frame),
          `${name} death frame ${f}`,
        ).toBeGreaterThan(10);
      }
    }
  });

  it('a bigger boss is drawn bigger than its source, and a recolour differs from it', () => {
    const size = (k: string) => sheets[k]!.size ?? sheets[k]!.frame;
    expect(size('goat-old')).toBe(size('goat') * 1.5);
    expect(size('crocodile-scute')).toBeCloseTo(size('crocodile') * 2.2, 5);
    expect(size('treant-hollowbough')).toBe(size('treant') * 2);
    // The Ash Slime is the blue slime recoloured: its own image, same frames.
    expect(sheets['slime-grey']!.image).not.toBe(sheets['slime-blue']!.image);
    expect(sheets['slime-grey']!.animations).toEqual(sheets['slime-blue']!.animations);
    expect(sheets['kichi-tuxedo']!.image).not.toBe(sheets['cat-black']!.image);
    // A bigger drawing shares its source's image.
    expect(sheets['goat-old']!.image).toBe(sheets['goat']!.image);
  });

  it('a paper-doll monster uses parts and palettes the library has', () => {
    const dolls = MONSTER_ART.filter((m) => m.sprite.includes('='));
    expect(dolls.map((d) => d.name)).toEqual(
      expect.arrayContaining(['Grotto Smuggler', 'Phantom Fencer', 'The Ash-Crowned King']),
    );
    for (const m of dolls) {
      const look = parseMobLook(m.sprite);
      if (!('look' in look) || look.look.kind !== 'paperdoll') throw new Error(m.name);
      expect(look.look.layers.body, m.name).toBeDefined();
      for (const [layer, worn] of Object.entries(look.look.layers)) {
        expect(manifest.parts[worn.part], `${m.name} ${layer}: ${worn.part}`).toBeDefined();
        if (worn.palette)
          expect(manifest.palettes[worn.palette], `${m.name} ${worn.palette}`).toBeDefined();
      }
    }
  });

  it('modules/opening/README.md lists the art key of every design monster', () => {
    const readme = readFileSync(
      resolve(import.meta.dirname, '../../../modules/opening/README.md'),
      'utf8',
    );
    for (const m of MONSTER_ART) {
      const row = readme.split('\n').find((l) => l.startsWith(`| ${m.name} `));
      expect(row, m.name).toBeDefined();
      expect(row, m.name).toContain(m.sprite);
    }
  });

  it('some sheets have no death frames (they fade and sink), and the rest play a strip', () => {
    const used = monsterSheets().map((n) => sheets[n]!);
    expect(used.some((s) => !s.death)).toBe(true);
    expect(used.some((s) => s.death)).toBe(true);
  });
});
