import { describe, expect, it } from 'vitest';
import { DEFAULT_SPRITE_DEF, layerOrderFor, PAPERDOLL_LAYERS } from '@mmorpg/shared';
import { DEFAULT_PRESET, presetFromData } from '../src/index.js';

describe('sprite definitions as data (B4.6)', () => {
  it('builds the default preset from the default definition', () => {
    expect(DEFAULT_PRESET.animations.slash).toEqual({
      row: 12,
      frames: 6,
      frameMs: 80,
      loop: false,
      directions: 4,
      armed: true,
    });
    expect(DEFAULT_PRESET.animations.idle).toMatchObject({ cycle: [0, 0, 1], fallback: 'stand' });
    expect(DEFAULT_PRESET.layerOrder('walk', 'down')).toEqual([...PAPERDOLL_LAYERS]);
    // Facing up the weapons are drawn first, behind the body.
    expect(DEFAULT_PRESET.layerOrder('slash', 'up')[0]).toBe('weapon_main');
  });

  it('picks the most specific draw-order rule, and drops unknown layers', () => {
    const rules = [
      { animation: '*', direction: '*' as const, layers: ['body', 'head'] },
      { animation: '*', direction: 'left' as const, layers: ['head', 'body'] },
      { animation: 'slash', direction: '*' as const, layers: ['weapon_main', 'body'] },
      { animation: 'slash', direction: 'left' as const, layers: ['body', 'weapon_main', 'cape'] },
    ];
    expect(layerOrderFor(rules, 'walk', 'down')).toEqual(['body', 'head']);
    expect(layerOrderFor(rules, 'walk', 'left')).toEqual(['head', 'body']);
    expect(layerOrderFor(rules, 'slash', 'up')).toEqual(['weapon_main', 'body']);
    expect(layerOrderFor(rules, 'slash', 'left')).toEqual(['body', 'weapon_main', 'cape']);
    expect(layerOrderFor([], 'walk', 'down')).toEqual(PAPERDOLL_LAYERS);
    const preset = presetFromData({ ...DEFAULT_SPRITE_DEF, layer_order: rules });
    expect(preset.layerOrder('slash', 'left')).toEqual(['body', 'weapon_main']);
  });
});
