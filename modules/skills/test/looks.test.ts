import { describe, expect, it } from 'vitest';
import type { ModuleContext, z } from '@mmorpg/sdk';
import { skillDefs } from '../src/index.js';
import { skillLooks } from '../src/looks.js';

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);

/** Published content holding these skills. */
const withSkills = (...rows: ReturnType<typeof skill>[]) =>
  ({
    content: { snapshot: () => ({ all: () => new Map(rows.map((r) => [r.id, r])) }) },
  }) as unknown as ModuleContext;

describe('how skills look to clients (B5.9b)', () => {
  it('lists each skill with an animation, effect sprites or a screen shake; the rest are left out', () => {
    const fireball = skill({
      id: 1,
      casting: { animation: 'spellcast' },
      presentation: {
        sprites: [
          { sprite: 'bolt', anchor: 'projectile' },
          { sprite: 'explosion', anchor: 'hit', at_ms: 0 },
        ],
        screen_shake: 4,
        hit_stop_ms: 60,
      },
    });
    const plain = skill({ id: 2 });
    const thrust = skill({ id: 3, casting: { animation: 'thrust' } });
    expect(skillLooks(withSkills(fireball, plain, thrust))).toEqual([
      {
        skill: 1,
        animation: 'spellcast',
        sprites: [
          { sprite: 'bolt', anchor: 'projectile', at_ms: 0 },
          { sprite: 'explosion', anchor: 'hit', at_ms: 0 },
        ],
        screenShake: 4,
        hitStopMs: 60,
      },
      { skill: 3, animation: 'thrust', sprites: [], screenShake: 0, hitStopMs: 0 },
    ]);
  });
});

describe('effect names in skills (B5.9b)', () => {
  /** The warnings publish gives for these skills. */
  function warnings(...rows: ReturnType<typeof skill>[]): string[] {
    const out: string[] = [];
    skillDefs.validate!(rows, {
      error: () => {},
      warning: (m) => void out.push(m),
      rows: () => [],
    });
    return out;
  }

  it('warns of art the client does not have, and of art that plays once named as a projectile', () => {
    expect(
      warnings(
        skill({
          id: 1,
          presentation: {
            sprites: [
              { sprite: 'burn', anchor: 'projectile' },
              { sprite: 'crit', anchor: 'hit' },
              { sprite: 'heal', anchor: 'cast' },
            ],
          },
        }),
      ),
    ).toEqual([]);
    expect(
      warnings(
        skill({
          id: 2,
          presentation: {
            sprites: [
              { sprite: 'freeze', anchor: 'hit' },
              { sprite: 'explosion', anchor: 'projectile' },
            ],
          },
        }),
      ),
    ).toEqual([
      'presentation: freeze is not effect art the client has',
      'presentation: explosion plays once, so it cannot fly as a projectile',
    ]);
  });
});
