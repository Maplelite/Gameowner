import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { expTable, jobs } from '@mmorpg/module-classes';
import { weaponTypes } from '@mmorpg/module-combat';
import { ammoTypes, grades, itemDefs } from '@mmorpg/module-items';
import { slotDefs } from '@mmorpg/module-inventory';
import { skillDefs } from '@mmorpg/module-skills';
import { statusDefs } from '@mmorpg/module-status-effects';
import { EXP_TABLE } from '../exp.js';
import { FIVE_STATS, ITEMS, JOBS, SKILLS } from '../ids.js';
import { BASE_JOB_SPECS } from '../jobs/index.js';
import { apply, HIT, skill } from '../jobs/kit.js';
import { kitSkills, kitStatuses } from '../monster-kit.js';
import { rows, type Part, type Row, type Writer } from '../write.js';
import { damageFormula, WEAPONS } from '../weapons.js';

/**
 * G1, the foundations: the five stats and what comes from them, the Beginner, the EXP
 * table, weapon types, grades, ammo and equip types, the monster kit and a new character's
 * start. Everything here is shared by every later part.
 */

/** The floor of a stat: the dice never roll below it and an AP reset never goes under it. */
export const STAT_MINIMUM = 4;
/** What the dice add up to (characters `rollTotal`): five stats around five each. */
export const ROLL_TOTAL = 25;

const stat = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  label: `opening.stat.${key}`,
  description: `opening.stat.${key}.about`,
  ...extra,
});

/**
 * Might, Finesse, Arcana, Spirit and Vigor (owner, 5 November), five base stats a player
 * spends AP on (one AP, one point), rolled 4 to 9 at creation. The rest come from them,
 * from the level and from gear: the gear stats are base stats that items add to.
 */
export const STATS: Row[] = rows(statDefs, [
  ...FIVE_STATS.map((key) =>
    stat(key, {
      kind: 'base',
      default_value: 5,
      min: STAT_MINIMUM,
      ap_cost: 1,
      roll_min: STAT_MINIMUM,
      roll_max: 9,
      display_group: 'main',
    }),
  ),
  // Gear and buff stats.
  stat('attack', { kind: 'base', display_group: 'gear' }),
  stat('magic_attack', { kind: 'base', display_group: 'gear' }),
  stat('boss_damage', { kind: 'base', display_group: 'gear' }),
  stat('knockback_resist', { kind: 'base', max: 100, display_group: 'gear' }),
  // Derived (the five stats, level and gear on top).
  // The class's HP and MP above the Beginner's, a level at a time (plans/hp-mp-and-advancement.md:
  // each base's growth is the Beginner's +12 HP and +9 MP plus these, by its job's growth rows).
  // No label: the Stats window leaves them out (they are part of Max HP and Max MP).
  stat('hp_growth', { kind: 'base', label: '', description: '' }),
  stat('mp_growth', { kind: 'base', label: '', description: '' }),
  // Max HP = 50 + class growth + Vigor × 12 + Might × 2 (+ gear); Max MP = 20 + class growth +
  // Arcana × 6 + Spirit × 4 (the Project's HP and MP plan, imported 19 November).
  stat('max_hp', {
    kind: 'derived',
    formula: '50 + level * 12 + stat(hp_growth) + stat(vigor) * 12 + stat(might) * 2',
  }),
  stat('max_mp', {
    kind: 'derived',
    formula: '20 + level * 9 + stat(mp_growth) + stat(arcana) * 6 + stat(spirit) * 4',
  }),
  stat('hp_regen', { kind: 'derived', formula: 'round(2 + level + stat(vigor) * 0.4)' }),
  stat('mp_regen', { kind: 'derived', formula: 'round(2 + level * 0.5 + stat(spirit) * 0.5)' }),
  stat('defense', { kind: 'derived', formula: 'round(stat(vigor) * 0.5 + level * 0.3)' }),
  stat('magic_defense', {
    kind: 'derived',
    formula: 'round(stat(spirit) * 0.5 + stat(vigor) * 0.25 + level * 0.2)',
  }),
  stat('accuracy', { kind: 'derived', formula: 'round(5 + level * 1.5 + stat(finesse) * 0.5)' }),
  stat('avoid', { kind: 'derived', formula: 'round(level * 0.4 + stat(finesse) * 0.4)' }),
  stat('crit_rate', { kind: 'derived', formula: 'round(stat(finesse) * 0.15)' }),
  stat('block_rate', { kind: 'derived', formula: 'round(stat(vigor) * 0.1)' }),
]);

export const RESOURCES: Row[] = rows(resourceDefs, [
  {
    key: 'hp',
    label: 'opening.stat.hp',
    max_stat: 'max_hp',
    regen_stat: 'hp_regen',
    color: '#e5484d',
  },
  {
    key: 'mp',
    label: 'opening.stat.mp',
    max_stat: 'max_mp',
    regen_stat: 'mp_regen',
    color: '#3e63dd',
    hud_slot: 1,
  },
]);

/**
 * The Beginner (levels 1 to 9): job 0, no main stat yet, a club and its own swing. It earns
 * 5 AP a level and spends them where it likes; the class pick at 10 asks for the stat
 * minimums (`BASE_MINIMUMS`, G2). Monster skills sit under a job nobody takes.
 */
export const CLASSES: Row[] = rows(jobs, [
  {
    id: JOBS.beginner,
    name: 'opening.job.beginner',
    description: 'opening.job.beginner.about',
    tier: 0,
    weapons: ['club', 'sword', 'mace', 'spear', 'bow', 'wand'],
    ap_per_level: 5,
    // A point a level: Heavy Blow, Second Wind and Quick Feet, five levels each.
    sp_per_level: 1,
    sp_on_advance: 0,
  },
  {
    id: JOBS.monsters,
    name: 'opening.job.monsters',
    tier: 0,
    ap_per_level: 0,
    sp_per_level: 0,
    sp_on_advance: 0,
  },
]);

export const EXP: Row[] = rows(
  expTable,
  EXP_TABLE.map((exp, i) => ({ level: i + 1, exp })),
);

/**
 * The main and second stat of a weapon type: those of the base job that carries it (B5.1e,
 * "a weapon's damage comes from the weapon"), read from the job files, never copied.
 */
function statsOfWeapon(key: string): { primary_stat: string; secondary_stat: string } {
  const job = BASE_JOB_SPECS.find((j) => j.weapons.includes(key));
  if (!job) throw new Error(`no base job carries the weapon type ${key}`);
  return { primary_stat: job.primary, secondary_stat: job.secondary };
}

/** The weapon types of the five bases, and the hands and monsters' own attacks. */
export const WEAPON_TYPES: Row[] = rows(weaponTypes, [
  {
    key: 'bare_hands',
    hands: 0,
    attack_ms: 600,
    range: 40,
    damage_max: 'a.stat(might) * 0.5 + level',
  },
  ...WEAPONS.map((s) => ({
    key: s.key,
    name: `opening.weapon.${s.key}`,
    hands: s.hands,
    kind: s.kind,
    ammo: s.ammo ?? '',
    attack_ms: s.attack_ms,
    range: s.range,
    shape: s.shape,
    width: s.width,
    ...statsOfWeapon(s.key),
    damage_max: damageFormula(s),
    animation: s.animation,
    animations: s.animations,
  })),
  // Monsters hit for their attack stat (opening.md A2: 2 + 1.9 per level).
  {
    key: 'monster_melee',
    hands: 0,
    attack_ms: 1500,
    range: 40,
    width: 100,
    damage_max: 'a.stat(attack)',
  },
  {
    key: 'monster_ranged',
    hands: 0,
    attack_ms: 1800,
    range: 200,
    shape: 'line',
    width: 14,
    damage_max: 'a.stat(attack)',
  },
  {
    key: 'monster_magic',
    hands: 0,
    kind: 'magic',
    attack_ms: 1800,
    range: 220,
    shape: 'line',
    width: 14,
    damage_max: 'a.stat(attack)',
  },
]);

/**
 * Grades by colour (owner: The World of Magic's stat colours, with rolled stats). Better
 * grades drop less and carry more bonus lines (B6.5b).
 */
export const GRADES: Row[] = rows(grades, [
  { key: 'normal', name: 'opening.grade.normal', color: '#ffffff', rank: 0, drop_weight: 70 },
  {
    key: 'magic',
    name: 'opening.grade.magic',
    color: '#4f9dff',
    rank: 1,
    drop_weight: 20,
    bonus_lines_max: 1,
  },
  {
    key: 'rare',
    name: 'opening.grade.rare',
    color: '#ffd23f',
    rank: 2,
    drop_weight: 8,
    bonus_lines_min: 1,
    bonus_lines_max: 2,
    bonus_percent_min: 100,
    bonus_percent_max: 120,
  },
  {
    key: 'epic',
    name: 'opening.grade.epic',
    color: '#b25cff',
    rank: 3,
    drop_weight: 1.8,
    bonus_lines_min: 2,
    bonus_lines_max: 3,
    bonus_percent_min: 110,
    bonus_percent_max: 140,
  },
  {
    key: 'legendary',
    name: 'opening.grade.legendary',
    color: '#ff8c1a',
    rank: 4,
    drop_weight: 0.2,
    bonus_lines_min: 3,
    bonus_lines_max: 3,
    bonus_percent_min: 130,
    bonus_percent_max: 160,
  },
]);

/**
 * Arrows, bolts and throwing stars as in the items sample, and `engine_part`, the ammo of
 * engines (the Siegewright's); the gun style bullets stay off.
 */
export const AMMO: Row[] = rows(ammoTypes, [
  { key: 'arrow', name: 'opening.ammo.arrow' },
  { key: 'bolt', name: 'opening.ammo.bolt' },
  { key: 'throwing_star', name: 'opening.ammo.throwing_star' },
  { key: 'engine_part', name: 'opening.ammo.engine_part' },
  { key: 'bullet', name: 'opening.ammo.bullet', enabled: false },
]);

/**
 * The weapon slot takes `weapon`, `two_handed` and `magic_weapon`: wands, staves, crystals
 * and canes are magic weapons, so a Weapon Magic Attack scroll fits them and a Weapon Attack
 * scroll does not (opening.md 3.2 gap 9). The look slot takes the same.
 */
export const SLOTS: Row[] = rows(slotDefs, [
  {
    key: 'weapon',
    name: 'inventory.slot.weapon',
    sort_order: 0,
    accepts: ['weapon', 'two_handed', 'magic_weapon'],
    blocks: [{ equip_types: ['two_handed'], slots: ['shield'] }],
  },
  {
    key: 'costume_weapon',
    name: 'inventory.slot.costume_weapon',
    sort_order: 25,
    kind: 'costume',
    accepts: ['weapon', 'two_handed', 'magic_weapon'],
  },
  // The label ring and the chat ring (B6.13): looks only, worn in their own costume slots.
  {
    key: 'label_ring',
    name: 'opening.slot.label_ring',
    sort_order: 26,
    kind: 'costume',
    accepts: ['label_ring'],
  },
  {
    key: 'chat_ring',
    name: 'opening.slot.chat_ring',
    sort_order: 27,
    kind: 'costume',
    accepts: ['chat_ring'],
  },
]);

export const STATUSES: Row[] = rows(statusDefs, [
  ...kitStatuses(),
  {
    key: 'quick_feet',
    name: 'opening.status.quick_feet',
    description: 'opening.status.quick_feet.about',
    category: 'buff',
    duration_ms: 30000,
    modifiers: [{ stat: 'move_speed', stage: 'percent', value: 15 }],
    look: { tint: '#bfe8a0' },
  },
]);

/**
 * The Beginner's skills (owner, 15 November: "a couple small things that could be useful -
 * regeneration boost, movement boost"); it attacks with the basic attack, any weapon.
 */
export const PLAYER_SKILLS: Row[] = rows(skillDefs, [
  skill(JOBS.beginner, 'beginner', {
    id: SKILLS.heavyBlow,
    key: 'heavy_blow',
    name: 'Heavy Blow',
    about: 'A hard hit with whatever you hold.',
    max: 5,
    required_level: 1,
    category: 'active',
    casting: { windup_ms: 100, active_ms: [0], recovery_ms: 350, animation: 'slash' },
    cost: { mp: 3 },
    timing: { cooldown_ms: 3000 },
    targeting: { shape: 'arc', range: 56, width: 110, max_targets: 1 },
    damage: { percent: 140 },
    presentation: { sprites: [HIT] },
    cols: { mp_cost: [3, 6], damage_percent: [140, 220] },
  }).row,
  skill(JOBS.beginner, 'beginner', {
    id: SKILLS.secondWind,
    key: 'second_wind',
    name: 'Second Wind',
    about: 'Always on: you get more HP back every few seconds.',
    max: 5,
    required_level: 1,
    category: 'passive',
    passive: { modifiers: [{ stat: 'hp_regen', stage: 'flat', value: '@regen' }] },
    cols: { regen: [2, 10] },
  }).row,
  skill(JOBS.beginner, 'beginner', {
    id: SKILLS.quickFeet,
    key: 'quick_feet',
    name: 'Quick Feet',
    about: 'For a while you run faster.',
    max: 5,
    required_level: 1,
    category: 'buff',
    casting: { windup_ms: 0, recovery_ms: 200 },
    cost: { mp: 5 },
    timing: { cooldown_ms: 60000 },
    targeting: { filter: 'self' },
    effects: [apply('quick_feet', { duration_ms: '@dur' })],
    presentation: { sprites: [{ sprite: 'heal', anchor: 'cast' }] },
    cols: { mp_cost: [5, 10], dur: [20000, 60000] },
  }).row,
]);

export const MONSTER_SKILLS: Row[] = rows(skillDefs, kitSkills());

/** The Beginner's club: a driftwood club, drawn with the mace art (LPC has no club sheet). */
export const ITEM_ROWS: Row[] = rows(itemDefs, [
  {
    id: ITEMS.driftwoodClub,
    name: 'opening.item.driftwood_club',
    description: 'opening.item.driftwood_club.about',
    kind: 'equipment',
    equip_type: 'weapon',
    weapon_type: 'club',
    grade: 'normal',
    stats: [{ stat: 'attack', base: 8, variance: 2 }],
    look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_blunt_mace.mace' }],
  },
]);

export const foundations: Part = {
  id: 'foundations',
  async write(w: Writer) {
    await w.saveAll([
      ...STATS,
      ...RESOURCES,
      ...CLASSES,
      ...EXP,
      ...WEAPON_TYPES,
      ...GRADES,
      ...AMMO,
      ...SLOTS,
      ...STATUSES,
      ...PLAYER_SKILLS,
      ...MONSTER_SKILLS,
      ...ITEM_ROWS,
    ]);
  },
};
