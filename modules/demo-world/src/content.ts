import type { ContentTypeDef } from '@mmorpg/sdk';
import { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import { apGains, expTable, growth, jobs } from '@mmorpg/module-classes';
import { weaponTypes } from '@mmorpg/module-combat';
import { loadingTips, portals } from '@mmorpg/module-core-world';
import { hintDefs } from '@mmorpg/module-hints';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { lootTables } from '@mmorpg/module-loot';
import { mapRules, mobDefs, spawners } from '@mmorpg/module-mobs';
import { skillDefs } from '@mmorpg/module-skills';
import { statusDefs } from '@mmorpg/module-status-effects';
import { ITEMS, JOBS, MAPS, MOBS, SKILLS } from './ids.js';
import {
  BAT_CHAMBER,
  KING_HOME,
  MEADOW_FROM_RUINS,
  MEADOW_FROM_TOWN,
  MEADOW_RUINS_GATE,
  MEADOW_TOWN_GATE,
  RUINS_ARRIVAL,
  RUINS_GATE,
  SLIME_FIELD,
  TOWN_ARRIVAL,
  TOWN_GATE,
  TOWN_SPAWN,
  WATCHER_FIELD,
} from './maps.js';

/** A content row the seed writes: its type and its fields (the schema fills the rest). */
export type Row = readonly [ContentTypeDef, Record<string, unknown>];

const rows = (def: ContentTypeDef, list: Record<string, unknown>[]): Row[] =>
  list.map((r) => [def, r] as const);

/**
 * Stats (MapleStory's way, small numbers): STR and DEX go up each level; attack and defense
 * come from gear and buffs; HP, MP and their regeneration follow the level and STR.
 */
export const STATS: Row[] = rows(statDefs, [
  { key: 'str', label: 'demo-world.stat.str', kind: 'base', default_value: 12, ap_cost: 1 },
  { key: 'dex', label: 'demo-world.stat.dex', kind: 'base', default_value: 8, ap_cost: 1 },
  { key: 'attack', label: 'demo-world.stat.attack', kind: 'base' },
  { key: 'defense', label: 'demo-world.stat.defense', kind: 'base' },
  { key: 'knockback_resist', label: 'demo-world.stat.knockback_resist', kind: 'base', max: 100 },
  {
    key: 'max_hp',
    label: 'demo-world.stat.max_hp',
    kind: 'derived',
    formula: '60 + level * 16 + stat(str) * 2',
  },
  { key: 'max_mp', label: 'demo-world.stat.max_mp', kind: 'derived', formula: '20 + level * 10' },
  { key: 'hp_regen', label: 'demo-world.stat.hp_regen', kind: 'derived', formula: '3 + level * 2' },
  { key: 'mp_regen', label: 'demo-world.stat.mp_regen', kind: 'derived', formula: '3 + level * 2' },
]);

export const RESOURCES: Row[] = rows(resourceDefs, [
  {
    key: 'hp',
    label: 'demo-world.stat.hp',
    max_stat: 'max_hp',
    regen_stat: 'hp_regen',
    color: '#e5484d',
  },
  {
    key: 'mp',
    label: 'demo-world.stat.mp',
    max_stat: 'max_mp',
    regen_stat: 'mp_regen',
    color: '#3e63dd',
    hud_slot: 1,
  },
]);

/**
 * The one class: every new character is a Warrior (job 0), with a sword or an axe. Monster
 * skills sit under a job of their own that nobody takes.
 */
export const CLASSES: Row[] = [
  ...rows(jobs, [
    {
      id: JOBS.warrior,
      name: 'demo-world.job.warrior',
      description: 'demo-world.job.warrior.about',
      tier: 0,
      primary_stat: 'str',
      secondary_stat: 'dex',
      weapons: ['sword', 'axe'],
      ap_per_level: 0,
      sp_per_level: 0,
      sp_on_advance: 0,
    },
    {
      id: JOBS.monsters,
      name: 'demo-world.job.monsters',
      tier: 0,
      ap_per_level: 0,
      sp_per_level: 0,
      sp_on_advance: 0,
    },
  ]),
  ...rows(growth, [
    { key: 'warrior-str', job: JOBS.warrior, stat: 'str', min: 2, max: 3 },
    { key: 'warrior-dex', job: JOBS.warrior, stat: 'dex', min: 1, max: 2 },
  ]),
  ...rows(apGains, [
    { key: 'warrior-str', job: JOBS.warrior, stat: 'str', min: 1, max: 1 },
    { key: 'warrior-dex', job: JOBS.warrior, stat: 'dex', min: 1, max: 1 },
  ]),
];

/**
 * EXP from each level to the next: a new player reaches level 3 in the meadow and 4 or 5
 * by the end of the ruins, in about ten minutes (`test/demo-world.test.ts` adds it up).
 */
export const EXP_TABLE: readonly number[] = [30, 70, 130, 210, 320, 450, 600, 800, 1050];

export const EXP: Row[] = rows(
  expTable,
  EXP_TABLE.map((exp, i) => ({ level: i + 1, exp })),
);

/** Weapon types: the players' and each monster's own attack. */
export const WEAPON_TYPES: Row[] = rows(weaponTypes, [
  {
    key: 'bare_hands',
    hands: 0,
    attack_ms: 600,
    range: 40,
    damage_max: 'a.stat(str) * 0.5 + level',
  },
  {
    key: 'sword',
    name: 'demo-world.weapon.sword',
    attack_ms: 600,
    range: 52,
    width: 120,
    damage_max: '(a.stat(attack) + a.stat(str)) * 1.2',
    animation: 'slash',
  },
  {
    key: 'axe',
    name: 'demo-world.weapon.axe',
    attack_ms: 800,
    range: 56,
    width: 140,
    damage_max: '(a.stat(attack) + a.stat(str)) * 1.4',
    animation: 'slash',
  },
  { key: 'slime_body', hands: 0, attack_ms: 1600, range: 26, damage_max: 'a.stat(attack)' },
  {
    key: 'eye_beam',
    hands: 0,
    attack_ms: 2000,
    range: 150,
    shape: 'line',
    width: 14,
    kind: 'magic',
    damage_max: 'a.stat(attack)',
  },
  { key: 'bat_bite', hands: 0, attack_ms: 1100, range: 28, damage_max: 'a.stat(attack)' },
  {
    key: 'bone_mace',
    attack_ms: 1700,
    range: 56,
    width: 140,
    damage_max: 'a.stat(attack) + 3',
    animation: 'slash',
  },
]);

/** War Cry's buff: harder hits and a little armour for half a minute. */
export const STATUSES: Row[] = rows(statusDefs, [
  {
    key: 'war_cry',
    name: 'demo-world.status.war_cry',
    category: 'buff',
    duration_ms: 30_000,
    modifiers: [
      { stat: 'attack', stage: 'percent', value: 30 },
      { stat: 'defense', stage: 'flat', value: 5 },
    ],
    look: { tint: '#ffb347', effect: '' },
  },
]);

const job = JOBS.warrior;

/**
 * The Warrior's four skills, one of each kind the demo shows (owner, combat-fight-rhythm:
 * the main attack costs MP and has no cooldown; few cooldowns): a strong hit, an area
 * attack, a buff and a dash. The basic attack is the weapon's own (J).
 */
export const PLAYER_SKILLS: Row[] = rows(skillDefs, [
  {
    id: SKILLS.powerStrike,
    name: 'demo-world.skill.power_strike',
    description: 'demo-world.skill.power_strike.about',
    job,
    sp_per_level: 0,
    casting: { windup_ms: 120, active_ms: [0], recovery_ms: 380, animation: 'slash' },
    cost: { mp: 3 },
    targeting: { shape: 'arc', range: 60, width: 100, max_targets: 1 },
    damage: { percent: 210 },
    presentation: { sprites: [{ sprite: 'hit', anchor: 'hit' }], screen_shake: 2 },
  },
  {
    id: SKILLS.slashBlast,
    name: 'demo-world.skill.slash_blast',
    description: 'demo-world.skill.slash_blast.about',
    job,
    sp_per_level: 0,
    casting: { windup_ms: 150, active_ms: [0], recovery_ms: 550, animation: 'slash' },
    cost: { mp: 6 },
    targeting: { shape: 'circle', range: 84, max_targets: 6 },
    damage: { percent: 130 },
    presentation: {
      sprites: [
        { sprite: 'crit', anchor: 'cast' },
        { sprite: 'hit', anchor: 'hit' },
      ],
      screen_shake: 3,
    },
  },
  {
    id: SKILLS.warCry,
    name: 'demo-world.skill.war_cry',
    description: 'demo-world.skill.war_cry.about',
    job,
    category: 'buff',
    sp_per_level: 0,
    casting: { windup_ms: 200, active_ms: [0], recovery_ms: 300, animation: 'spellcast' },
    cost: { mp: 8 },
    timing: { cooldown_ms: 20_000 },
    targeting: { filter: 'self' },
    damage: { percent: 0 },
    effects: [{ type: 'status-effects.apply', params: { status: 'war_cry' } }],
    presentation: { sprites: [{ sprite: 'heal', anchor: 'cast' }] },
  },
  {
    id: SKILLS.charge,
    name: 'demo-world.skill.charge',
    description: 'demo-world.skill.charge.about',
    job,
    sp_per_level: 0,
    casting: { active_ms: [0], recovery_ms: 400, animation: 'thrust' },
    cost: { mp: 5 },
    timing: { cooldown_ms: 3000 },
    targeting: { shape: 'rectangle', range: 40, width: 44, max_targets: 3 },
    damage: { percent: 150 },
    movement: { kind: 'dash', distance: 128 },
    presentation: { sprites: [{ sprite: 'hit', anchor: 'hit' }], screen_shake: 2 },
  },
]);

/**
 * The Bone King's attacks besides his mace: a slam whose circle glows on the ground for
 * most of a second before it lands (the telegraph: step out of it), and a thrown bone.
 */
export const MONSTER_SKILLS: Row[] = rows(skillDefs, [
  {
    id: SKILLS.boneSlam,
    name: 'demo-world.skill.bone_slam',
    job: JOBS.monsters,
    sp_per_level: 0,
    casting: { active_ms: [0], recovery_ms: 1100, animation: 'slash' },
    targeting: { shape: 'circle', range: 92, max_targets: 5 },
    damage: { percent: 150 },
    spawn: { kind: 'zone', delay_ms: 900, duration_ms: 0 },
    presentation: { sprites: [{ sprite: 'explosion', anchor: 'ground', at_ms: 900 }] },
  },
  {
    id: SKILLS.boneToss,
    name: 'demo-world.skill.bone_toss',
    job: JOBS.monsters,
    sp_per_level: 0,
    casting: { windup_ms: 300, active_ms: [0], recovery_ms: 700, animation: 'shoot' },
    targeting: { shape: 'line', range: 260, width: 16, max_targets: 1 },
    damage: { percent: 110 },
    spawn: { kind: 'projectile', speed: 280, radius: 8 },
    presentation: { sprites: [{ sprite: 'bolt', anchor: 'projectile' }] },
  },
]);

/** A part on every body type, as the paper doll fills `{body}`. */
const part = (layer: string, id: string) => ({ layer, part: `lpc.{body}.${id}` });

/**
 * Gear and potions (owner, gear-random-stats and equip-stat-requirements): every piece rolls
 * its stats and its grade when it drops, and better gear asks for a level, the Warrior, or
 * STR. Armour shows on the character (LPC art).
 */
export const ITEM_ROWS: Row[] = [
  ...rows(useDefs, [
    // Potions work at once, with a short shared wait so a held key cannot spam them (owner,
    // combat-potions, and 5 November: "Add a small cd like .15 seconds").
    {
      key: 'demo_red_potion',
      cooldown_group: 'potion',
      cooldown_ms: 150,
      effects: [{ type: 'combat.heal', params: { amount: 50 } }],
    },
    {
      key: 'demo_blue_potion',
      cooldown_group: 'potion',
      cooldown_ms: 150,
      effects: [{ type: 'characters.restore', params: { resource: 'mp', amount: 30 } }],
    },
  ]),
  ...rows(itemDefs, [
    {
      id: ITEMS.shortSword,
      name: 'demo-world.item.short_sword',
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      grade: 'normal',
      stats: [{ stat: 'attack', base: 9, variance: 2 }],
      look: [part('weapon_main', 'weapon_sword_dagger.dagger')],
    },
    {
      id: ITEMS.longsword,
      name: 'demo-world.item.longsword',
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      tier: 1,
      level: 3,
      jobs: [JOBS.warrior],
      stats: [{ stat: 'attack', base: 15, variance: 3 }],
      look: [part('weapon_main', 'weapon_sword_longsword.longsword')],
    },
    {
      id: ITEMS.warAxe,
      name: 'demo-world.item.war_axe',
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'axe',
      tier: 1,
      level: 5,
      jobs: [JOBS.warrior],
      stat_minimums: [{ stat: 'str', min: 20 }],
      stats: [{ stat: 'attack', base: 22, variance: 4 }],
      look: [part('weapon_main', 'weapon_blunt_waraxe.waraxe')],
    },
    {
      id: ITEMS.hood,
      name: 'demo-world.item.hood',
      kind: 'equipment',
      equip_type: 'hat',
      level: 1,
      stats: [{ stat: 'defense', base: 2, variance: 1 }],
      look: [part('hat', 'hat_hood_cloth')],
    },
    {
      id: ITEMS.leatherArmor,
      name: 'demo-world.item.leather_armor',
      kind: 'equipment',
      equip_type: 'top',
      level: 2,
      stats: [{ stat: 'defense', base: 5, variance: 2 }],
      look: [part('torso', 'torso_armour_leather')],
    },
    {
      id: ITEMS.chainmail,
      name: 'demo-world.item.chainmail',
      kind: 'equipment',
      equip_type: 'top',
      tier: 1,
      level: 4,
      jobs: [JOBS.warrior],
      stats: [
        { stat: 'defense', base: 9, variance: 2 },
        { stat: 'max_hp', base: 20, variance: 5 },
      ],
      look: [part('torso', 'torso_chainmail')],
    },
    {
      id: ITEMS.redPotion,
      name: 'demo-world.item.red_potion',
      description: 'demo-world.item.red_potion.about',
      kind: 'consumable',
      max_stack: 100,
      use: 'demo_red_potion',
    },
    {
      id: ITEMS.bluePotion,
      name: 'demo-world.item.blue_potion',
      description: 'demo-world.item.blue_potion.about',
      kind: 'consumable',
      max_stack: 100,
      use: 'demo_blue_potion',
    },
  ]),
];

/** Each monster's drops and gold (loot, B5.7). */
export const LOOT: Row[] = rows(lootTables, [
  {
    key: 'demo-world.slime',
    name: 'demo-world.mob.slime',
    gold_chance: 70,
    gold_min: 3,
    gold_max: 8,
    entries: [
      { item: ITEMS.hood, chance: 15 },
      { item: ITEMS.leatherArmor, chance: 5 },
      { item: ITEMS.redPotion, chance: 20 },
    ],
  },
  {
    key: 'demo-world.watcher',
    name: 'demo-world.mob.watcher',
    gold_chance: 75,
    gold_min: 6,
    gold_max: 14,
    entries: [
      { item: ITEMS.leatherArmor, chance: 12 },
      { item: ITEMS.longsword, chance: 6 },
      { item: ITEMS.redPotion, chance: 20 },
      { item: ITEMS.bluePotion, chance: 15 },
    ],
  },
  {
    key: 'demo-world.bat',
    name: 'demo-world.mob.bat',
    gold_chance: 80,
    gold_min: 8,
    gold_max: 18,
    entries: [
      { item: ITEMS.chainmail, chance: 6 },
      { item: ITEMS.longsword, chance: 6 },
      { item: ITEMS.redPotion, chance: 15 },
      { item: ITEMS.bluePotion, chance: 15 },
    ],
  },
  {
    key: 'demo-world.bone_king',
    name: 'demo-world.mob.bone_king',
    gold_chance: 100,
    gold_min: 80,
    gold_max: 150,
    entries: [
      { item: ITEMS.warAxe, chance: 60 },
      { item: ITEMS.chainmail, chance: 50 },
      { item: ITEMS.redPotion, chance: 100, min: 3, max: 5 },
    ],
  },
]);

/**
 * The monsters (B5.6), drawn with the LPC monster sheets (B5.9b): slimes and watchers in the
 * meadow, bats and the Bone King in the ruins. EXP and HP are set for the ten-minute path.
 */
export const MONSTERS: Row[] = rows(mobDefs, [
  {
    id: MOBS.slime,
    name: 'demo-world.mob.slime',
    sprite: 'sheet:slime',
    level: 1,
    hp: 40,
    radius: 12,
    speed: 50,
    wander_radius: 64,
    movement: 'wander',
    exp: 6,
    loot_table: 'demo-world.slime',
    weapon: 'slime_body',
    touch_damage: 60,
    touch_ms: 1500,
    stats: [{ stat: 'attack', value: 5 }],
  },
  {
    id: MOBS.watcher,
    name: 'demo-world.mob.watcher',
    sprite: 'sheet:eyeball',
    level: 3,
    hp: 90,
    radius: 12,
    type: 'ranged',
    speed: 60,
    wander_radius: 96,
    movement: 'wander',
    assist_radius: 120,
    exp: 18,
    loot_table: 'demo-world.watcher',
    weapon: 'eye_beam',
    touch_damage: 0,
    stats: [
      { stat: 'attack', value: 8 },
      { stat: 'defense', value: 2 },
    ],
  },
  {
    id: MOBS.bat,
    name: 'demo-world.mob.bat',
    sprite: 'sheet:bat',
    level: 3,
    hp: 80,
    radius: 10,
    aggro: 'aggressive',
    aggro_radius: 130,
    assist_radius: 96,
    speed: 105,
    wander_radius: 64,
    movement: 'wander',
    exp: 20,
    loot_table: 'demo-world.bat',
    weapon: 'bat_bite',
    touch_damage: 0,
    stats: [{ stat: 'attack', value: 8 }],
  },
  {
    id: MOBS.boneKing,
    name: 'demo-world.mob.bone_king',
    sprite: [
      'body=lpc.male.body_skeleton@cloth.white',
      'head=lpc.male.heads_skeleton@cloth.white',
      'hat=lpc.male.hat_helmet_nasal',
      'weapon_main=lpc.male.weapon_blunt_waraxe.waraxe',
    ].join(' '),
    level: 6,
    hp: 700,
    radius: 16,
    aggro: 'aggressive',
    aggro_radius: 200,
    leash: 640,
    reset_ms: 8000,
    speed: 70,
    wander_radius: 0,
    exp: 220,
    loot_table: 'demo-world.bone_king',
    boss: true,
    weapon: 'bone_mace',
    touch_damage: 0,
    basic_weight: 2,
    stats: [
      { stat: 'attack', value: 7 },
      { stat: 'defense', value: 8 },
      { stat: 'knockback_resist', value: 100 },
    ],
    skills: [
      { skill: SKILLS.boneSlam, weight: 2, max_range: 100, cooldown_ms: 6000 },
      { skill: SKILLS.boneToss, weight: 1, min_range: 90, max_range: 260, cooldown_ms: 4000 },
    ],
  },
]);

export const SPAWNERS: Row[] = [
  ...rows(spawners, [
    { id: 301, map: MAPS.meadow, mob: MOBS.slime, ...SLIME_FIELD, count: 7, respawn_ms: 6000 },
    { id: 302, map: MAPS.meadow, mob: MOBS.watcher, ...WATCHER_FIELD, count: 5, respawn_ms: 9000 },
    { id: 401, map: MAPS.ruins, mob: MOBS.bat, ...BAT_CHAMBER, count: 4, respawn_ms: 12_000 },
    {
      id: 402,
      map: MAPS.ruins,
      mob: MOBS.boneKing,
      ...KING_HOME,
      count: 1,
      respawn_ms: 90_000,
      marker: true,
    },
  ]),
  // The meadow keeps each monster's own aggression; in the ruins everything attacks.
  ...rows(mapRules, [
    { map: MAPS.meadow, aggro: 'monster' },
    { map: MAPS.ruins, aggro: 'aggressive' },
  ]),
];

/** The portals between the three maps, each with where it puts the player. */
export const PORTALS: Row[] = rows(portals, [
  {
    id: 201,
    map: MAPS.town,
    ...TOWN_GATE,
    target_map: MAPS.meadow,
    target_x: MEADOW_FROM_TOWN.x,
    target_y: MEADOW_FROM_TOWN.y,
    label: 'demo-world.portal.to_meadow',
  },
  {
    id: 301,
    map: MAPS.meadow,
    ...MEADOW_TOWN_GATE,
    target_map: MAPS.town,
    target_x: TOWN_ARRIVAL.x,
    target_y: TOWN_ARRIVAL.y,
    label: 'demo-world.portal.to_town',
  },
  {
    id: 302,
    map: MAPS.meadow,
    ...MEADOW_RUINS_GATE,
    target_map: MAPS.ruins,
    target_x: RUINS_ARRIVAL.x,
    target_y: RUINS_ARRIVAL.y,
    label: 'demo-world.portal.to_ruins',
  },
  {
    id: 401,
    map: MAPS.ruins,
    ...RUINS_GATE,
    target_map: MAPS.meadow,
    target_x: MEADOW_FROM_RUINS.x,
    target_y: MEADOW_FROM_RUINS.y,
    label: 'demo-world.portal.to_meadow',
  },
]);

/** A new Warrior starts in town with a sword in hand and a few potions (B9.0). */
export const KIT: Row[] = rows(startingKits, [
  {
    key: 'default',
    map_id: MAPS.town,
    ...TOWN_SPAWN,
    gold: 30,
    items: [
      { item: String(ITEMS.shortSword), quantity: 1, equip: true },
      { item: String(ITEMS.redPotion), quantity: 5 },
      { item: String(ITEMS.bluePotion), quantity: 3 },
    ],
  },
]);

/** Loading-screen tips for the demo's maps. */
export const TIPS: Row[] = rows(loadingTips, [
  { id: 201, text: 'demo-world.tip.town', map: MAPS.town },
  { id: 301, text: 'demo-world.tip.meadow', map: MAPS.meadow },
  { id: 401, text: 'demo-world.tip.ruins', map: MAPS.ruins },
]);

/**
 * First-time hints (the hints module): the keys, once each, when they are first needed.
 * The keys are the default ones: move, E for portals, J and 1 to 4, Z, I and U.
 */
export const HINTS: Row[] = rows(hintDefs, [
  { id: 1, text: 'demo-world.hint.move', shows_on: 'map', map: MAPS.town, sort_order: 1 },
  { id: 2, text: 'demo-world.hint.portal', shows_on: 'map', map: MAPS.town, sort_order: 2 },
  { id: 3, text: 'demo-world.hint.attack', shows_on: 'map', map: MAPS.meadow, sort_order: 1 },
  { id: 4, text: 'demo-world.hint.skills', shows_on: 'map', map: MAPS.meadow, sort_order: 2 },
  { id: 5, text: 'demo-world.hint.pickup', shows_on: 'map', map: MAPS.meadow, sort_order: 3 },
  { id: 6, text: 'demo-world.hint.bag', shows_on: 'pickup', sort_order: 1 },
  { id: 7, text: 'demo-world.hint.equipped', shows_on: 'equip', sort_order: 1 },
  { id: 8, text: 'demo-world.hint.level', shows_on: 'level', sort_order: 1 },
  { id: 9, text: 'demo-world.hint.ruins', shows_on: 'map', map: MAPS.ruins, sort_order: 1 },
]);
