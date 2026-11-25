import { describe, expect, it } from 'vitest';
import { atmosphereSchema } from '@mmorpg/module-core-world';
import {
  atmosphereFromData,
  DEFAULT_ATMOSPHERE,
  DEFAULT_PARTICLE,
} from '../../packages/render-core/src/atmosphere/settings.js';

/**
 * The map atmosphere (B2.17) is stored by core-world and drawn by render-core, which keeps
 * its own copy of the defaults: they must agree, or a map would draw differently from what
 * the editor shows.
 */
describe('map atmosphere defaults', () => {
  it('match between the content schema and the renderer', () => {
    expect(atmosphereSchema.parse({})).toEqual(DEFAULT_ATMOSPHERE);
    const particle = atmosphereSchema.parse({ particles: [{ kind: 'motes' }] }).particles[0];
    expect(particle).toEqual({ kind: 'motes', ...DEFAULT_PARTICLE });
    const row = { fog: { density: 0.5 }, sun: { shadows: 0.3 }, particles: [{ kind: 'petals' }] };
    expect(atmosphereFromData(row as never)).toEqual(atmosphereSchema.parse(row));
  });
});
