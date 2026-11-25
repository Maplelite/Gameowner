import { sideStrings } from './story/side.js';
import { CAT_FOLK_STRINGS } from './parts/cat-folk.js';
import { JOB_STRINGS } from './jobs/index.js';
import { capitalStrings } from './capitals/strings.js';
import { lineStrings } from './line/strings.js';
import { KIT_STRINGS } from './monster-kit.js';
import { FACTION_NAME_STRINGS } from './parts/factions.js';
import { fieldStrings } from './parts/island-fields.js';
import { itemStrings } from './parts/island-items.js';
import { peopleStrings } from './parts/tidewick.js';
import { storyStrings } from './story/strings.js';
import { b0Strings } from './story/quests.js';
import { trialStrings } from './trials/strings.js';
import { materialStrings } from './parts/materials.js';
import { worldStrings } from './parts/world.js';
import { gearStrings } from './parts/gear.js';
import { mainStrings } from './story/main.js';
import { travelStrings } from './parts/travel.js';
import { cashStrings } from './parts/cash-shop.js';
import { petStrings } from './parts/pets.js';
import { shoreStrings } from './parts/shore.js';

/** Game text of the opening (plain, short English), by string key. */
export const OPENING_STRINGS: Record<string, string> = {
  ...KIT_STRINGS,
  ...itemStrings(),
  ...peopleStrings(),
  ...JOB_STRINGS,
  ...fieldStrings(),
  ...storyStrings(),
  ...b0Strings(),
  ...sideStrings(),
  ...CAT_FOLK_STRINGS,
  ...FACTION_NAME_STRINGS,
  ...trialStrings(),
  ...lineStrings(),
  ...capitalStrings(),
  ...materialStrings(),
  ...worldStrings(),
  ...gearStrings(),
  ...mainStrings(),
  ...travelStrings(),
  ...cashStrings(),
  ...petStrings(),
  ...shoreStrings(),

  'opening.stat.might': 'Might',
  'opening.stat.might.about': 'Heavy weapon damage, knockback and stagger.',
  'opening.stat.finesse': 'Finesse',
  'opening.stat.finesse.about': 'Light and ranged damage, accuracy, crits, attack speed and dodge.',
  'opening.stat.arcana': 'Arcana',
  'opening.stat.arcana.about': 'Spell damage, MP, spell range and area.',
  'opening.stat.spirit': 'Spirit',
  'opening.stat.spirit.about': 'Healing and shields, buffs, MP regen and status resist.',
  'opening.stat.vigor': 'Vigor',
  'opening.stat.vigor.about': 'Max HP, defense, HP regen, block and knockback resist.',
  'opening.stat.attack': 'Attack',
  'opening.stat.attack.about': 'The damage of your weapon.',
  'opening.stat.magic_attack': 'Magic attack',
  'opening.stat.magic_attack.about': 'The spell damage of your weapon.',
  'opening.stat.boss_damage': 'Boss damage',
  'opening.stat.boss_damage.about': 'Extra damage against bosses, in percent.',
  'opening.stat.knockback_resist': 'Steadiness',
  'opening.stat.knockback_resist.about': 'Chance to stand your ground when hit, in percent.',
  'opening.stat.move_speed': 'Move speed',
  'opening.stat.move_speed.about': 'How fast you walk, in pixels a second.',
  'opening.stat.damage_reduction': 'Damage reduction',
  'opening.stat.damage_reduction.about': 'Percent less damage taken.',
  'opening.stat.attack_range': 'Reach',
  'opening.stat.attack_range.about': 'Pixels added to your basic attack.',
  'opening.stat.max_hp': 'Max HP',
  'opening.stat.max_hp.about': 'How much damage you can take.',
  'opening.stat.max_mp': 'Max MP',
  'opening.stat.max_mp.about': 'The energy your skills cost.',
  'opening.stat.hp_regen': 'HP regen',
  'opening.stat.hp_regen.about': 'HP you get back every few seconds.',
  'opening.stat.mp_regen': 'MP regen',
  'opening.stat.mp_regen.about': 'MP you get back every few seconds.',
  'opening.stat.defense': 'Defense',
  'opening.stat.defense.about': 'Takes away damage from physical hits.',
  'opening.stat.magic_defense': 'Magic defense',
  'opening.stat.magic_defense.about': 'Takes away damage from spells.',
  'opening.stat.accuracy': 'Accuracy',
  'opening.stat.accuracy.about': 'How often your hits land.',
  'opening.stat.avoid': 'Avoid',
  'opening.stat.avoid.about': 'How often hits on you miss.',
  'opening.stat.crit_rate': 'Crit rate',
  'opening.stat.crit_rate.about': 'Chance for a hit to do extra damage, in percent.',
  'opening.stat.block_rate': 'Block rate',
  'opening.stat.block_rate.about': 'Chance to block a hit, in percent.',
  'opening.stat.hp': 'HP',
  'opening.stat.mp': 'MP',

  'opening.job.beginner': 'Beginner',
  'opening.job.beginner.about':
    'You wash up with a spark of talent. Spend your points as you like; at level 10 you pick a path.',
  'opening.job.monsters': 'Monsters',

  'opening.skill.heavy_blow': 'Heavy Blow',
  'opening.skill.heavy_blow.about': 'A hard hit with whatever you hold.',
  'opening.skill.second_wind': 'Second Wind',
  'opening.skill.second_wind.about': 'Always on: you get more HP back every few seconds.',
  'opening.skill.quick_feet': 'Quick Feet',
  'opening.skill.quick_feet.about': 'For a while you run faster.',
  'opening.status.quick_feet': 'Quick Feet',
  'opening.status.quick_feet.about': 'Runs faster.',

  'opening.weapon.sword': 'Sword',
  'opening.weapon.dagger': 'Dagger',
  'opening.weapon.axe': 'Axe',
  'opening.weapon.mace': 'Mace',
  'opening.weapon.flail': 'Flail',
  'opening.weapon.club': 'Club',
  'opening.weapon.spear': 'Spear',
  'opening.weapon.halberd': 'Halberd',
  'opening.weapon.scythe': 'Scythe',
  'opening.weapon.trident': 'Trident',
  'opening.weapon.bow': 'Bow',
  'opening.weapon.crossbow': 'Crossbow',
  'opening.weapon.slingshot': 'Slingshot',
  'opening.weapon.staff': 'Staff',
  'opening.weapon.wand': 'Wand',
  'opening.weapon.crystal': 'Crystal',
  'opening.weapon.cane': 'Cane',

  'opening.grade.normal': 'Normal',
  'opening.grade.magic': 'Magic',
  'opening.grade.rare': 'Rare',
  'opening.grade.epic': 'Epic',
  'opening.grade.legendary': 'Legendary',

  'opening.ammo.arrow': 'Arrows',
  'opening.ammo.bolt': 'Bolts',
  'opening.ammo.throwing_star': 'Throwing stars',
  'opening.ammo.engine_part': 'Engine parts',
  'opening.ammo.bullet': 'Bullets',

  'opening.item.driftwood_club': 'Driftwood Club',
  'opening.item.driftwood_club.about': 'A smooth bit of driftwood. It hits harder than it looks.',

  'opening.map.tidewick': 'Tidewick',
  'opening.map.guardhouse': 'Pier Guardhouse',
  'opening.map.loft': 'Star-gazer’s Loft',
  'opening.map.hut': 'Dune Hut',
  'opening.map.tavern': 'The Bent Anchor',
  'opening.map.cellar': 'Tavern Cellar',
  'opening.map.store': 'General Store',
  'opening.map.inn': 'Inn',
  'opening.map.post': 'Post Office',
};
