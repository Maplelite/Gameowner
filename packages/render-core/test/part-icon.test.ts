import { describe, expect, it } from 'vitest';
import { Raster } from '../src/sprites/raster.js';
import { cropRaster, lookIcon } from '../src/paperdoll/part-icon.js';
import { createPixelHeroesLibrary, partLayer, PIXEL_HEROES_PRESET } from '../src/index.js';
import { readHeroes } from '../../../tests/support/heroes.js';

describe('a picture of what an item wears', () => {
  it('cuts a frame to the pixels it draws', () => {
    const raster = new Raster(8, 8);
    raster.rect(2, 3, 3, 2, [255, 0, 0, 255]);
    const icon = cropRaster(raster)!;
    expect([icon.width, icon.height]).toEqual([3, 2]);
    // Every pixel of the crop is the drawn block, rows in order.
    expect(icon.pixels.length).toBe(3 * 2 * 4);
    for (let i = 0; i < icon.pixels.length; i += 4) {
      expect([...icon.pixels.slice(i, i + 4)]).toEqual([255, 0, 0, 255]);
    }
  });

  it('is nothing at all for a frame that draws nothing', () => {
    expect(cropRaster(new Raster(8, 8))).toBeUndefined();
    // A pixel too faint to see is not the item.
    const faint = new Raster(4, 4);
    faint.set(1, 1, [255, 255, 255, 4]);
    expect(cropRaster(faint)).toBeUndefined();
  });

  it('composes a part of the rig and keeps only that part', async () => {
    // The pack's own sheets, as an opaque block the size of the sheet: whatever rect a
    // frame names comes back, cropped to it.
    const library = createPixelHeroesLibrary(readHeroes(), PIXEL_HEROES_PRESET, {
      baseUrl: '/assets/pixelheroes/',
      load: async () => {
        const raster = new Raster(512, 512);
        raster.rect(0, 0, 512, 512, [10, 20, 30, 255]);
        return raster;
      },
    });
    const sword = 'heroes.weapon_main.BastardSword';
    expect(partLayer(sword, library)).toBe('weapon_main');
    const look = { weapon_main: { part: sword } };
    await library.prepare(look);
    const icon = lookIcon(look, library, PIXEL_HEROES_PRESET)!;
    expect(icon.width).toBeGreaterThan(0);
    expect(icon.height).toBeGreaterThan(0);
    expect(icon.width).toBeLessThan(512);
    expect([...icon.pixels.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });

  it('reads a part named the old way as the layer the rig draws it on', () => {
    const library = createPixelHeroesLibrary(readHeroes(), PIXEL_HEROES_PRESET, {
      baseUrl: '/assets/pixelheroes/',
      load: async () => new Raster(512, 512),
    });
    expect(partLayer('lpc.male.weapon_sword_longsword.longsword', library)).toBe('weapon_main');
    expect(partLayer('lpc.male.hair_plain', library)).toBe('hair_front');
    expect(partLayer('lpc.male.legs_pants', library)).toBeUndefined();
    expect(partLayer('heroes.hat.NoSuchHat', library)).toBeUndefined();
    expect(partLayer('', library)).toBeUndefined();
  });
});
