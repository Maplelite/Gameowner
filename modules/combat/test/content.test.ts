import { describe, expect, it } from 'vitest';
import { weaponTypes } from '../src/index.js';

describe('weapon type content', () => {
  it('a version 1 weapon type gets no swing animation: clients choose one (B5.9b)', () => {
    const v1 = weaponTypes.migrations![1]!({ key: 'spear', damage_max: '10', animation: null });
    expect(weaponTypes.schema.parse(v1).animation).toBe('');
    expect(
      weaponTypes.schema.parse({ key: 'spear', damage_max: '10', animation: 'thrust' }),
    ).toMatchObject({ animation: 'thrust' });
  });
});
