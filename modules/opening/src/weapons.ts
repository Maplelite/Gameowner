import type { Base } from './ids.js';

/**
 * Weapon types (docs/game/weapons-and-stats.md section 4, opening.md C2). One type for each
 * weapon the five bases carry, each with its reach, speed, shape and the animations its
 * LPC art really has. Damage is the class's main stat times k, plus its second stat, times
 * the weapon's attack, over 100 (physical) or magic attack (magic). `primary` and
 * `secondary` are the weapon type's own Main stat and Second stat (B5.1e), those of the
 * base job that carries it, so any job's hits with it do damage.
 */
export interface WeaponSpec {
  key: string;
  base: Base;
  /** Basic attack time in milliseconds, reach in pixels, arc degrees or width in pixels. */
  attack_ms: number;
  range: number;
  width: number;
  shape: 'arc' | 'rectangle' | 'line';
  hands: 1 | 2;
  /**
   * MapleStory Classic's weapon multiplier of the main stat (plans/stats-from-maplestory.md,
   * one value a type: its swing and stab mixed 60 to 40, owner: one attack animation each).
   */
  k: number;
  kind: 'physical' | 'magic';
  ammo?: string;
  /** The animation a basic attack plays, and every animation the art has. */
  animation: string;
  animations: string[];
}

const w = (spec: WeaponSpec): WeaponSpec => spec;

export const WEAPONS: WeaponSpec[] = [
  // Blade: steady cuts, fast stabs, heavy chops.
  w({
    key: 'sword',
    base: 'blade',
    attack_ms: 600,
    range: 52,
    width: 120,
    shape: 'arc',
    hands: 1,
    k: 1.8,
    kind: 'physical',
    animation: 'slash',
    animations: ['slash', 'thrust'],
  }),
  w({
    key: 'dagger',
    base: 'blade',
    attack_ms: 450,
    range: 40,
    width: 100,
    shape: 'arc',
    hands: 1,
    k: 1.4,
    kind: 'physical',
    animation: 'thrust',
    animations: ['slash', 'thrust'],
  }),
  w({
    key: 'axe',
    base: 'blade',
    attack_ms: 900,
    range: 56,
    width: 140,
    shape: 'arc',
    hands: 2,
    k: 2.6,
    kind: 'physical',
    animation: 'slash',
    animations: ['slash'],
  }),
  // Heavy: slow, wide, staggering.
  w({
    key: 'mace',
    base: 'heavy',
    attack_ms: 800,
    range: 52,
    width: 130,
    shape: 'arc',
    hands: 1,
    k: 1.9,
    kind: 'physical',
    animation: 'slash',
    animations: ['slash', 'thrust'],
  }),
  w({
    key: 'flail',
    base: 'heavy',
    attack_ms: 850,
    range: 64,
    width: 150,
    shape: 'arc',
    hands: 1,
    k: 2.6,
    kind: 'physical',
    animation: 'slash',
    animations: ['slash'],
  }),
  w({
    key: 'club',
    base: 'heavy',
    attack_ms: 700,
    range: 48,
    width: 120,
    shape: 'arc',
    hands: 1,
    k: 1.8,
    kind: 'physical',
    animation: 'slash',
    animations: ['slash'],
  }),
  // Reach: long lines and sweeps.
  w({
    key: 'spear',
    base: 'reach',
    attack_ms: 700,
    range: 64,
    width: 40,
    shape: 'rectangle',
    hands: 2,
    k: 2.3,
    kind: 'physical',
    animation: 'thrust',
    animations: ['thrust'],
  }),
  w({
    key: 'halberd',
    base: 'reach',
    attack_ms: 850,
    range: 72,
    width: 90,
    shape: 'arc',
    hands: 2,
    k: 2.7,
    kind: 'physical',
    animation: 'thrust',
    animations: ['thrust', 'slash'],
  }),
  w({
    key: 'scythe',
    base: 'reach',
    attack_ms: 900,
    range: 68,
    width: 160,
    shape: 'arc',
    hands: 2,
    k: 2.7,
    kind: 'physical',
    animation: 'slash',
    animations: ['slash'],
  }),
  w({
    key: 'trident',
    base: 'reach',
    attack_ms: 750,
    range: 68,
    width: 36,
    shape: 'rectangle',
    hands: 2,
    k: 2.3,
    kind: 'physical',
    animation: 'thrust',
    animations: ['thrust'],
  }),
  // Ranged: distance; arrows and bolts are spent, the sling is not.
  w({
    key: 'bow',
    base: 'ranged',
    attack_ms: 650,
    range: 280,
    width: 12,
    shape: 'line',
    hands: 2,
    k: 2.5,
    kind: 'physical',
    ammo: 'arrow',
    animation: 'shoot',
    animations: ['shoot'],
  }),
  w({
    key: 'crossbow',
    base: 'ranged',
    attack_ms: 900,
    range: 300,
    width: 12,
    shape: 'line',
    hands: 2,
    k: 2.5,
    kind: 'physical',
    ammo: 'bolt',
    animation: 'thrust',
    animations: ['thrust'],
  }),
  w({
    key: 'slingshot',
    base: 'ranged',
    attack_ms: 600,
    range: 240,
    width: 12,
    shape: 'line',
    hands: 1,
    k: 2.5,
    kind: 'physical',
    animation: 'shoot',
    animations: ['shoot'],
  }),
  // Arcane: spells from a staff, a wand, a crystal or a cane.
  w({
    key: 'staff',
    base: 'arcane',
    attack_ms: 800,
    range: 220,
    width: 14,
    shape: 'line',
    hands: 2,
    k: 1.8,
    kind: 'magic',
    animation: 'spellcast',
    animations: ['spellcast', 'thrust'],
  }),
  w({
    key: 'wand',
    base: 'arcane',
    attack_ms: 600,
    range: 200,
    width: 12,
    shape: 'line',
    hands: 1,
    k: 1.8,
    kind: 'magic',
    animation: 'slash',
    animations: ['slash'],
  }),
  w({
    key: 'crystal',
    base: 'arcane',
    attack_ms: 900,
    range: 160,
    width: 16,
    shape: 'line',
    hands: 1,
    k: 1.8,
    kind: 'magic',
    animation: 'thrust',
    animations: ['thrust'],
  }),
  w({
    key: 'cane',
    base: 'arcane',
    attack_ms: 750,
    range: 56,
    width: 90,
    shape: 'arc',
    hands: 1,
    k: 1.8,
    kind: 'magic',
    animation: 'thrust',
    animations: ['thrust'],
  }),
];

/**
 * The damage formula of a weapon type, MapleStory Classic's (plans/stats-from-maplestory.md,
 * imported 19 November): physical, weapon attack × (1 + (main × k + second) ÷ 100); magic,
 * (half the main stat + magic attack) × (1 + main ÷ 125). The club takes the best stat.
 */
export function damageFormula(s: WeaponSpec): string {
  if (s.kind === 'magic')
    return '(floor(a.stat(primary) / 2) + a.stat(magic_attack)) * (1 + a.stat(primary) / 125)';
  if (s.key === 'club') {
    const best = 'max(a.stat(might), a.stat(finesse), a.stat(arcana), a.stat(spirit))';
    return `a.stat(attack) * (1 + (${best} * ${s.k} + a.stat(vigor)) / 100)`;
  }
  return `a.stat(attack) * (1 + (a.stat(primary) * ${s.k} + a.stat(secondary)) / 100)`;
}
