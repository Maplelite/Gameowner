import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANIMATIONS,
  animationOf,
  animationsOf,
  categoryOf,
  keyOf,
  layerOf,
  originalPath,
  parseSpriteFrames,
} from './catalog.js';

const root = resolve(import.meta.dirname, '../..');

/** A part sheet's meta from the pack itself: 48 frames of 64 px, one animation per group. */
function realMeta(): string {
  return readFileSync(
    join(root, 'Pixel Hero Maker', '551e0900f7f1480791b83aa3a5c6f5c9', 'asset.meta'),
    'utf8',
  );
}

describe('originalPath', () => {
  it('reads the Unity path from the first line', () => {
    expect(originalPath('Assets/A/B.png\n00')).toBe('Assets/A/B.png');
  });

  it('drops a trailing carriage return', () => {
    expect(originalPath('Assets/A/B.png\r\n00\r\n')).toBe('Assets/A/B.png');
  });

  it('is empty for an empty file', () => {
    expect(originalPath('')).toBe('');
  });
});

describe('parseSpriteFrames', () => {
  it('reads every sprite rect from a real part sheet, in the sheet order', () => {
    const frames = parseSpriteFrames(realMeta());
    expect(frames).toHaveLength(48);
    expect(frames[0]).toEqual({ name: 'Idle_0', x: 0, y: 832, w: 64, h: 64 });
    expect(frames[1]).toEqual({ name: 'Idle_1', x: 64, y: 832, w: 64, h: 64 });
    expect(frames.at(-1)!.name).toBe('Icon');
  });

  it('keeps 64 px frames throughout a character sheet, but for the icon', () => {
    // The pack's last sprite is a 32 px inventory icon, not an animation frame.
    const odd = parseSpriteFrames(realMeta()).filter((f) => f.w !== 64 || f.h !== 64);
    expect(odd).toHaveLength(1);
    expect(odd[0]).toMatchObject({ name: 'Icon', x: 0, y: 896, w: 32, h: 32 });
  });

  it('finds nothing in a meta without a sprite sheet', () => {
    expect(parseSpriteFrames('fileFormatVersion: 2\nfolderAsset: yes\n')).toEqual([]);
  });
});

describe('animationOf', () => {
  it('splits a frame name into its animation and index', () => {
    expect(animationOf('Run_3')).toEqual({ animation: 'Run', index: 3 });
    expect(animationOf('Idle_0')).toEqual({ animation: 'Idle', index: 0 });
  });

  it('treats a name without a number as the only frame', () => {
    expect(animationOf('Icon')).toEqual({ animation: 'Icon', index: 0 });
  });
});

describe('animationsOf', () => {
  it('counts frames per animation of a real sheet', () => {
    const counts = animationsOf(parseSpriteFrames(realMeta()));
    expect(counts).toMatchObject({ Idle: 2, Run: 4, Jump: 3, Climb: 2, Slash: 4, Roll: 9 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(48);
  });

  it('uses the frame number, not the count, when frames are out of order', () => {
    const frames = ['Run_1', 'Run_0'].map((name) => ({ name, x: 0, y: 0, w: 64, h: 64 }));
    expect(animationsOf(frames)).toEqual({ Run: 2 });
  });
});

describe('layers', () => {
  it('maps a pack category to its paper-doll layer', () => {
    expect(layerOf('Assets/PixelFantasy/PixelHeroes/FantasyHeroes/Sprites/Hair/Rambo.png')).toBe(
      'hair_front',
    );
    expect(
      layerOf('Assets/PixelFantasy/PixelHeroes/FantasyHeroes/Sprites/Weapon/FireSword.png'),
    ).toBe('weapon_main');
    expect(layerOf('Assets/PixelFantasy/PixelHeroes/FantasyHeroes/Sprites/Armor/Spartan.png')).toBe(
      'torso',
    );
  });

  it('takes the category from the Sprites folder', () => {
    expect(categoryOf('Assets/X/Common/Sprites/Hair/Hair9.png')).toBe('Hair');
    expect(categoryOf('Assets/X/DemoTileset/Tiles/Grass.png')).toBeNull();
  });

  it('leaves art outside the paper-doll layers alone', () => {
    expect(layerOf('Assets/PixelFantasy/PixelHeroes/DemoTileset/Tiles/Grass.png')).toBeNull();
    expect(
      layerOf('Assets/PixelFantasy/PixelHeroes/FantasyHeroes/Sprites/Unknown/Thing.png'),
    ).toBeNull();
  });

  it('names a part by its file name', () => {
    expect(keyOf('Assets/.../Sprites/Hair/Rambo.png')).toBe('Rambo');
  });
});

describe('ANIMATIONS', () => {
  it('lists the pack order the client animates by', () => {
    expect(ANIMATIONS.slice(0, 5)).toEqual(['Idle', 'Ready', 'Run', 'Crawl', 'Climb']);
    expect(ANIMATIONS).toContain('Jump');
  });
});
