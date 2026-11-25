import type { CharactersApi } from '@mmorpg/module-characters';
import { BASE_JOB_SPECS, EXP_TABLE, WEAPONS } from '../src/index.js';

/**
 * What a weapon's hit must be (B5.1e), worked out in the test from the design, not read
 * from the engine: the main and second stat are those of the base job that owns the weapon
 * (`src/jobs/`), the multiplier is the weapon's own `k` (`src/weapons.ts`).
 */

/** The main and second stat of a weapon type: its base job's. */
export function weaponStats(weapon: string): { primary: string; secondary: string } {
  const job = BASE_JOB_SPECS.find((j) => j.weapons.includes(weapon));
  if (!job) throw new Error(`no base job carries the ${weapon}`);
  return { primary: job.primary, secondary: job.secondary };
}

export interface HitBounds {
  /** The lowest and highest damage of a hit that is not critical, as shown (whole, 1 at least). */
  low: number;
  high: number;
  /** The highest critical hit. */
  critical: number;
}

/**
 * The damage one hit of a weapon type may show on a monster of this level and defense
 * (its magic defense for a magic weapon): Classic's formula at the top (physical,
 * `attack * (1 + (main * k + second) / 100)`; magic, `(floor(main / 2) + magic attack) * (1 +
 * main / 125)`),
 * half of it at the bottom (mastery 50), half as much again on a critical (crit damage
 * 50), then combat's defense and level gap rule.
 */
export function hitBounds(
  chars: CharactersApi,
  characterId: number,
  weapon: string,
  monster: { level: number; defense: number },
): HitBounds {
  const spec = WEAPONS.find((w) => w.key === weapon);
  if (!spec) throw new Error(`no weapon type ${weapon}`);
  const { primary, secondary } = weaponStats(weapon);
  const value = (stat: string) => chars.stats.value(characterId, stat);
  const attack = value(spec.kind === 'magic' ? 'magic_attack' : 'attack');
  const top =
    spec.kind === 'magic'
      ? (Math.floor(value(primary) / 2) + attack) * (1 + value(primary) / 125)
      : attack * (1 + (value(primary) * spec.k + value(secondary)) / 100);
  const level = chars.stats.ifLoaded(characterId)!.block.getLevel();
  const gap = Math.min(1, Math.max(0.1, 1 - Math.max(0, monster.level - level) * 0.04));
  const shown = (damage: number) =>
    Math.max(1, Math.round(Math.max(1, (damage * 100) / (100 + monster.defense)) * gap));
  return { low: shown(top / 2), high: shown(top), critical: shown(top * 1.5) };
}

/**
 * Takes a new Beginner to level 8 (the owner's character on 9 November), its AP spent as it
 * levels, three in four on the main stat of the weapon it holds and one on the second.
 */
export async function toLevelEight(
  chars: CharactersApi,
  characterId: number,
  weapon: string,
): Promise<void> {
  const { primary, secondary } = weaponStats(weapon);
  await chars.stats.setAutoAssign(characterId, { [primary]: 3, [secondary]: 1 }, 5);
  await chars.progress.give(
    characterId,
    EXP_TABLE.slice(0, 7).reduce((a, b) => a + b, 0),
  );
  const { level } = await chars.progress.progress(characterId);
  if (level !== 8) throw new Error(`the character is level ${level}, not 8`);
}
