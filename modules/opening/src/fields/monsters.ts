import { lootTables } from '@mmorpg/module-loot';
import { mapRules, mobDefs, spawners } from '@mmorpg/module-mobs';
import { itemDefs } from '@mmorpg/module-items';
import { ITEMS, MAPS, MOBS } from '../ids.js';
import { monsterSkillId } from '../monster-kit.js';
import { rows, type Row } from '../write.js';
import { SPOTS } from './spots.js';

/**
 * The island's monsters (opening.md A2, A4): fifteen kinds in five fields and three
 * mini-bosses, all passive. Every number comes from the design's formulas
 * (`monsterNumbers`); a monster's own words (sturdy, swarm, fast, flees) only move them by
 * the multipliers of A2.
 */

/** A player walks 150 pixels a second; slow, normal and fast are 50, 75 and 110 percent. */
const PLAYER_SPEED = 150;
export const WALK = { slow: 0.5, normal: 0.75, fast: 1.1 } as const;

/** The shared drop tables: the island's, and the potions for the band. */
export const ISLAND_TABLE = 'isle_island';
export const POTION_TABLE = 'isle_potions';
/** Each monster's table is `isle_<key>`. */
export const lootKey = (key: string) => `isle_${key}`;

export type Walk = keyof typeof WALK;

export interface MobSpec {
  id: number;
  /** Table, string and sheet key (lowercase, `_`). */
  key: string;
  name: string;
  /** The LPC monster sheet the client draws (`monsters.json`). */
  sheet: string;
  level: number;
  walk: Walk;
  sturdy?: boolean;
  /** A swarm monster has half the HP, EXP and gold. */
  swarm?: boolean;
  /** Runs when its HP falls under this percent. */
  flees?: number;
  /** Pack size: same pack, assist radius 192. */
  pack?: number;
  /** A field mini-boss, or the island's party mini-boss. */
  mini?: 'field' | 'party';
  /** Skills of its pool: kind, damage tier, weight. */
  skills?: {
    kind: string;
    tier?: 'light' | 'normal' | 'heavy' | 'boss';
    weight?: number;
    /** Only while its HP is at or under this percent. */
    hpBelow?: number;
  }[];
  map: number;
  spot: string;
  count: number;
  /** The part it drops, and the item rows around it. */
  part: number;
  /** A second drop its quest wants, with its chance. */
  quest?: { item: number; chance: number };
  /** Hit radius, pixels. */
  radius?: number;
  /** Respawn of the mini-boss: minutes and the window. */
  respawn?: { minutes: number; window: number };
}

export const MOB_SPECS: readonly MobSpec[] = [
  {
    id: MOBS.snail,
    key: 'snail',
    name: 'Driftshell Snail',
    sheet: 'snail',
    level: 1,
    walk: 'slow',
    map: MAPS.beach,
    spot: 'crate_cove',
    count: 14,
    part: ITEMS.snailShell,
    quest: { item: ITEMS.shinyPebble, chance: 25 },
  },
  {
    id: MOBS.hen,
    key: 'hen',
    name: 'Runaway Hen',
    sheet: 'hen',
    level: 2,
    walk: 'normal',
    flees: 40,
    map: MAPS.beach,
    spot: 'tide_pools',
    count: 8,
    part: ITEMS.henFeather,
  },
  {
    id: MOBS.tideSlime,
    key: 'tide_slime',
    name: 'Tide Slime',
    sheet: 'slime-blue',
    level: 3,
    walk: 'normal',
    map: MAPS.beach,
    spot: 'wreck_point',
    count: 12,
    part: ITEMS.slimeJelly,
  },
  {
    id: MOBS.bunny,
    key: 'bunny',
    name: 'Meadow Bunny',
    sheet: 'rabbit',
    level: 3,
    walk: 'fast',
    flees: 30,
    map: MAPS.meadow,
    spot: 'blossom_path',
    count: 14,
    part: ITEMS.bunnyTail,
  },
  {
    id: MOBS.petalSlime,
    key: 'petal_slime',
    name: 'Petal Slime',
    sheet: 'slime-green',
    level: 4,
    walk: 'normal',
    map: MAPS.meadow,
    spot: 'clover_hill',
    count: 14,
    part: ITEMS.slimeJelly,
  },
  {
    id: MOBS.beetle,
    key: 'beetle',
    name: 'Dew Beetle',
    sheet: 'beetle',
    level: 5,
    walk: 'normal',
    sturdy: true,
    map: MAPS.meadow,
    spot: 'old_windbreak',
    count: 12,
    part: ITEMS.beetleCarapace,
  },
  {
    id: MOBS.bigBun,
    key: 'big_bun',
    name: 'Big Bun',
    sheet: 'rabbit-big',
    level: 7,
    walk: 'normal',
    mini: 'field',
    skills: [{ kind: 'slam', weight: 2 }],
    map: MAPS.meadow,
    spot: 'old_windbreak',
    count: 1,
    part: ITEMS.softBunPelt,
    radius: 22,
  },
  {
    id: MOBS.mouse,
    key: 'mouse',
    name: 'Reed Mouse',
    sheet: 'mouse',
    level: 5,
    walk: 'fast',
    flees: 30,
    map: MAPS.marsh,
    spot: 'reedbeds',
    count: 14,
    part: ITEMS.mouseWhisker,
  },
  {
    id: MOBS.bee,
    key: 'bee',
    name: 'Reed Bee',
    sheet: 'bee',
    level: 6,
    walk: 'normal',
    swarm: true,
    pack: 3,
    map: MAPS.marsh,
    spot: 'boardwalk',
    count: 12,
    part: ITEMS.honeycomb,
  },
  {
    id: MOBS.capling,
    key: 'capling',
    name: 'Capling',
    sheet: 'capling',
    level: 7,
    walk: 'slow',
    sturdy: true,
    map: MAPS.marsh,
    spot: 'watchtower_pools',
    count: 12,
    part: ITEMS.caplingCap,
  },
  {
    id: MOBS.oldCapling,
    key: 'old_capling',
    name: 'Old Capling',
    sheet: 'capling-old',
    level: 9,
    walk: 'slow',
    mini: 'field',
    skills: [{ kind: 'ring_sleep', weight: 2 }],
    map: MAPS.marsh,
    spot: 'watchtower_pools',
    count: 1,
    part: ITEMS.sporeSack,
    radius: 24,
  },
  {
    id: MOBS.caveRat,
    key: 'cave_rat',
    name: 'Cave Rat',
    sheet: 'rat',
    level: 5,
    walk: 'normal',
    pack: 3,
    map: MAPS.cave,
    spot: 'the_mouth',
    count: 16,
    part: ITEMS.ratTail,
  },
  {
    id: MOBS.caveBat,
    key: 'cave_bat',
    name: 'Cave Bat',
    sheet: 'bat',
    level: 7,
    walk: 'fast',
    pack: 3,
    map: MAPS.cave,
    spot: 'glowpool',
    count: 14,
    part: ITEMS.batWing,
  },
  {
    id: MOBS.gnawtooth,
    key: 'gnawtooth',
    name: 'Old Gnawtooth',
    sheet: 'giant-rat-old',
    level: 9,
    walk: 'normal',
    mini: 'party',
    skills: [
      { kind: 'lunge', weight: 2 },
      { kind: 'charge', weight: 1 },
      { kind: 'call', weight: 1, hpBelow: 50 },
    ],
    map: MAPS.cave,
    spot: 'gnawers_den',
    count: 1,
    part: ITEMS.gnawtoothFang,
    radius: 26,
    respawn: { minutes: 15, window: 5 },
  },
  {
    id: MOBS.ashSlime,
    key: 'ash_slime',
    name: 'Ash Slime',
    sheet: 'slime-grey',
    level: 8,
    walk: 'normal',
    map: MAPS.orchard,
    spot: 'grey_furrows',
    count: 16,
    part: ITEMS.slimeJelly,
    quest: { item: ITEMS.greyAsh, chance: 30 },
  },
  {
    id: MOBS.ashcapWalker,
    key: 'ashcap_walker',
    name: 'Ashcap Walker',
    sheet: 'mushroom-walker-grey',
    level: 9,
    walk: 'normal',
    pack: 3,
    map: MAPS.orchard,
    spot: 'the_hollow',
    count: 14,
    part: ITEMS.ashcapSpore,
  },
  // The expanded island (opening.md A4b, owner, 15 November).
  {
    id: MOBS.cliffGull,
    key: 'cliff_gull',
    name: 'Cliff Gull',
    sheet: 'gull',
    level: 2,
    walk: 'fast',
    flees: 30,
    map: MAPS.cliffs,
    spot: 'gull_rookery',
    count: 12,
    part: ITEMS.gullFeather,
  },
  {
    id: MOBS.jellyDrifter,
    key: 'jelly_drifter',
    name: 'Jelly Drifter',
    sheet: 'jellyfish',
    level: 3,
    walk: 'slow',
    map: MAPS.cliffs,
    spot: 'tide_shelf',
    count: 12,
    part: ITEMS.jellyGoo,
  },
  {
    id: MOBS.piglet,
    key: 'piglet',
    name: 'Runaway Piglet',
    sheet: 'piglet',
    level: 4,
    walk: 'fast',
    flees: 40,
    map: MAPS.farm,
    spot: 'cabbage_rows',
    count: 14,
    part: ITEMS.pigletSnout,
  },
  {
    id: MOBS.fieldMouse,
    key: 'field_mouse',
    name: 'Field Mouse',
    sheet: 'mouse-white',
    level: 4,
    walk: 'fast',
    map: MAPS.farm,
    spot: 'cabbage_rows',
    count: 8,
    part: ITEMS.mouseWhisker,
  },
  {
    id: MOBS.crow,
    key: 'crow',
    name: 'Black Crow',
    sheet: 'bird-2-black',
    level: 5,
    walk: 'normal',
    pack: 3,
    map: MAPS.farm,
    spot: 'corn_patch',
    count: 15,
    part: ITEMS.crowFeather,
  },
  {
    id: MOBS.bigSow,
    key: 'big_sow',
    name: 'Big Sow',
    sheet: 'pig',
    level: 6,
    walk: 'normal',
    mini: 'field',
    skills: [{ kind: 'charge', weight: 2 }],
    map: MAPS.farm,
    spot: 'barn_yard',
    count: 1,
    part: ITEMS.sowBristle,
    radius: 20,
  },
  {
    id: MOBS.coveRat,
    key: 'cove_rat',
    name: 'Cove Rat',
    sheet: 'rat',
    level: 5,
    walk: 'normal',
    pack: 3,
    map: MAPS.cove,
    spot: 'cove_sand',
    count: 9,
    part: ITEMS.ratTail,
  },
  {
    id: MOBS.glimmerSnail,
    key: 'glimmer_snail',
    name: 'Glimmer Snail',
    sheet: 'snail',
    level: 5,
    walk: 'slow',
    sturdy: true,
    map: MAPS.cove,
    spot: 'cove_sand',
    count: 2,
    part: ITEMS.glimmerShell,
  },
  {
    id: MOBS.grottoBat,
    key: 'grotto_bat',
    name: 'Grotto Bat',
    sheet: 'bat-blue',
    level: 8,
    walk: 'fast',
    pack: 3,
    map: MAPS.grotto,
    spot: 'glow_floor',
    count: 9,
    part: ITEMS.batWing,
  },
  {
    id: MOBS.glowcap,
    key: 'glowcap',
    name: 'Glowcap',
    sheet: 'mushroom-walker',
    level: 8,
    walk: 'slow',
    sturdy: true,
    map: MAPS.grotto,
    spot: 'glow_floor',
    count: 8,
    part: ITEMS.glowcapSpore,
  },
  {
    id: MOBS.lichenSentinel,
    key: 'lichen_sentinel',
    name: 'Lichen Sentinel',
    sheet: 'statue-mossy',
    level: 9,
    walk: 'slow',
    sturdy: true,
    map: MAPS.ruins,
    spot: 'broken_columns',
    count: 12,
    part: ITEMS.lichenChip,
  },
  {
    id: MOBS.ashImp,
    key: 'ash_imp',
    name: 'Ash Imp',
    sheet: 'imp-red',
    level: 10,
    walk: 'fast',
    map: MAPS.ruins,
    spot: 'ash_field',
    count: 16,
    part: ITEMS.ashEmber,
    quest: { item: ITEMS.greyAsh, chance: 30 },
  },
  {
    id: MOBS.greyWatcher,
    key: 'grey_watcher',
    name: 'Grey Watcher',
    sheet: 'statue',
    level: 10,
    walk: 'slow',
    mini: 'field',
    skills: [{ kind: 'slam', weight: 2 }],
    map: MAPS.ruins,
    spot: 'the_altar',
    count: 1,
    part: ITEMS.watchersEye,
    radius: 22,
  },
];

/** What the formulas of A2 give a monster. */
export interface MobNumbers {
  hp: number;
  exp: number;
  /** The gold pile before the 80 to 120 percent spread. */
  gold: number;
  attack: number;
  defense: number;
  magicDefense: number;
  accuracy: number;
  avoid: number;
  speed: number;
}

/** The multipliers a monster's words and rank apply: HP, EXP, gold. */
function multipliers(m: MobSpec): [number, number, number] {
  let hp = 1;
  let exp = 1;
  let gold = 1;
  if (m.swarm) [hp, exp, gold] = [hp * 0.5, exp * 0.5, gold * 0.5];
  if (m.sturdy) [hp, exp, gold] = [hp * 1.8, exp * 1.5, gold * 1.3];
  if (m.mini === 'field') [hp, exp, gold] = [hp * 10, exp * 10, gold * 10];
  if (m.mini === 'party') [hp, exp, gold] = [hp * 20, exp * 15, gold * 10];
  return [hp, exp, gold];
}

/** The island numbers: HP 12 + 4 x level, EXP 5 + 1.6 x level^1.6, gold 1.2 x level^1.3. */
export function monsterNumbers(m: MobSpec): MobNumbers {
  const L = m.level;
  const [hp, exp, gold] = multipliers(m);
  const rank = m.mini ? 1.5 : 1;
  return {
    hp: Math.round((12 + 4 * L) * hp),
    exp: Math.round((5 + 1.6 * Math.pow(L, 1.6)) * exp),
    gold: 1.2 * Math.pow(L, 1.3) * gold,
    attack: Math.round((2 + 1.9 * L) * rank),
    defense: Math.round(0.8 * L),
    magicDefense: Math.round(0.6 * L),
    accuracy: Math.round(1.5 * L + 5),
    avoid: Math.round(0.8 * L),
    speed: Math.round(PLAYER_SPEED * WALK[m.walk]),
  };
}

/** What a part sells for: 0.6 x level^1.3 + 1; the item's value is four times that. */
export const partValue = (level: number) => 4 * Math.round(0.6 * Math.pow(level, 1.3) + 1);

const BAND = 1;

/** The mob rows. */
export function mobRows(): Row[] {
  return rows(
    mobDefs,
    MOB_SPECS.map((m) => {
      const n = monsterNumbers(m);
      return {
        id: m.id,
        name: `opening.mob.${m.key}`,
        sprite: `sheet:${m.sheet}`,
        level: m.level,
        hp: n.hp,
        radius: m.radius ?? 12,
        type: m.swarm ? 'swarm' : 'melee',
        aggro: 'passive',
        pack: m.pack ? m.key : '',
        assist_radius: m.pack ? 192 : 0,
        leash: m.mini ? 640 : 480,
        reset_ms: m.mini === 'field' ? 5000 : 0,
        wander_radius: 96,
        speed: n.speed,
        flee_hp_percent: m.flees ?? 0,
        exp: n.exp,
        loot_table: lootKey(m.key),
        mini_boss: m.mini !== undefined,
        weapon: 'monster_melee',
        touch_damage: 0,
        stats: [
          { stat: 'attack', value: n.attack },
          { stat: 'defense', value: n.defense },
          { stat: 'magic_defense', value: n.magicDefense },
          { stat: 'accuracy', value: n.accuracy },
          { stat: 'avoid', value: n.avoid },
          ...(m.mini ? [{ stat: 'knockback_resist', value: 50 }] : []),
        ],
        skills: (m.skills ?? []).map((s) => ({
          skill: monsterSkillId(s.kind, BAND, s.tier ?? 'normal'),
          weight: s.weight ?? 1,
          hp_below: s.hpBelow ?? 100,
        })),
      };
    }),
  );
}

/** The spawners (id = monster id + 100) and the maps' rules (aggro as each monster's own). */
export function spawnerRows(): Row[] {
  const list = MOB_SPECS.map((m) => {
    const [x0, y0, x1, y1] = SPOTS[m.map]![m.spot]!;
    const minutes = m.respawn?.minutes ?? 20;
    return {
      id: m.id + 100,
      map: m.map,
      mob: m.id,
      x: x0 * 32,
      y: y0 * 32,
      width: (x1 - x0 + 1) * 32,
      height: (y1 - y0 + 1) * 32,
      count: m.count,
      respawn_ms: m.mini ? minutes * 60_000 : 8000,
      respawn_window_ms: m.mini ? (m.respawn?.window ?? 5) * 60_000 : 0,
      marker: m.mini !== undefined,
    };
  });
  const maps = [
    MAPS.beach,
    MAPS.meadow,
    MAPS.marsh,
    MAPS.cave,
    MAPS.orchard,
    MAPS.cliffs,
    MAPS.farm,
    MAPS.ruins,
    MAPS.cove,
    MAPS.grotto,
  ];
  return [
    ...rows(spawners, list),
    ...rows(
      mapRules,
      maps.map((map) => ({ map, aggro: 'monster' })),
    ),
  ];
}

// ------------------------------------------------------------------ parts and drops

/** A part or material the island's monsters leave: id, key, English name, level for its value. */
export interface PartSpec {
  id: number;
  key: string;
  name: string;
  about: string;
  level: number;
  kind?: 'misc' | 'quest';
}

export const PARTS: readonly PartSpec[] = [
  {
    id: ITEMS.snailShell,
    key: 'snail_shell',
    name: 'Snail Shell',
    about: 'A small, hard spiral.',
    level: 1,
  },
  {
    id: ITEMS.shinyPebble,
    key: 'shiny_pebble',
    name: 'Shiny Pebble',
    about: 'Pim says Kichi will want it.',
    level: 1,
    kind: 'quest',
  },
  {
    id: ITEMS.henFeather,
    key: 'hen_feather',
    name: 'Hen Feather',
    about: 'Soft and brown.',
    level: 2,
  },
  {
    id: ITEMS.slimeJelly,
    key: 'slime_jelly',
    name: 'Slime Jelly',
    about: 'Cool, wobbly and sweet-smelling.',
    level: 3,
  },
  {
    id: ITEMS.bunnyTail,
    key: 'bunny_tail',
    name: 'Bunny Tail',
    about: 'A tuft of white fluff.',
    level: 3,
  },
  {
    id: ITEMS.beetleCarapace,
    key: 'beetle_carapace',
    name: 'Beetle Carapace',
    about: 'A glossy shell plate.',
    level: 5,
  },
  {
    id: ITEMS.softBunPelt,
    key: 'soft_bun_pelt',
    name: 'Soft Bun Pelt',
    about: 'The softest thing on the island.',
    level: 7,
  },
  {
    id: ITEMS.mouseWhisker,
    key: 'mouse_whisker',
    name: 'Mouse Whisker',
    about: 'Thin and stiff.',
    level: 5,
  },
  {
    id: ITEMS.honeycomb,
    key: 'honeycomb',
    name: 'Honeycomb',
    about: 'A sticky wedge of wax and honey.',
    level: 6,
  },
  {
    id: ITEMS.caplingCap,
    key: 'capling_cap',
    name: 'Capling Cap',
    about: 'A speckled mushroom cap.',
    level: 7,
  },
  {
    id: ITEMS.sporeSack,
    key: 'spore_sack',
    name: 'Spore Sack',
    about: 'It puffs when squeezed.',
    level: 9,
  },
  { id: ITEMS.ratTail, key: 'rat_tail', name: 'Rat Tail', about: 'Long and bare.', level: 5 },
  { id: ITEMS.batWing, key: 'bat_wing', name: 'Bat Wing', about: 'Thin leathery skin.', level: 7 },
  {
    id: ITEMS.gnawtoothFang,
    key: 'gnawtooth_fang',
    name: 'Gnawtooth Fang',
    about: 'A huge yellow tooth.',
    level: 9,
  },
  {
    id: ITEMS.greyAsh,
    key: 'grey_ash',
    name: 'Grey Ash',
    about: 'It smells like a candle just blown out.',
    level: 8,
    kind: 'quest',
  },
  {
    id: ITEMS.ashcapSpore,
    key: 'ashcap_spore',
    name: 'Ashcap Spore',
    about: 'Grey dust that makes you sneeze.',
    level: 9,
  },
  {
    id: ITEMS.tideCopper,
    key: 'tide_copper',
    name: 'Tide Copper',
    about: 'Green-crusted copper from the cave.',
    level: 5,
  },
  // The expanded island (opening.md A4b).
  {
    id: ITEMS.gullFeather,
    key: 'gull_feather',
    name: 'Gull Feather',
    about: 'Long, white and stiff: good for fletching.',
    level: 2,
  },
  {
    id: ITEMS.jellyGoo,
    key: 'jelly_goo',
    name: 'Jelly Goo',
    about: 'Clear, cold and faintly stinging.',
    level: 3,
  },
  {
    id: ITEMS.pigletSnout,
    key: 'piglet_snout',
    name: 'Piglet Snout Ring',
    about: 'The brass ring Odo puts on his piglets. They lose them.',
    level: 4,
  },
  {
    id: ITEMS.crowFeather,
    key: 'crow_feather',
    name: 'Crow Feather',
    about: 'Black as a moonless night.',
    level: 5,
  },
  {
    id: ITEMS.sowBristle,
    key: 'sow_bristle',
    name: "Sow's Bristle",
    about: 'Thick enough to brush a boot clean.',
    level: 6,
  },
  {
    id: ITEMS.glimmerShell,
    key: 'glimmer_shell',
    name: 'Glimmer Shell',
    about: 'It shines blue in the dark, like the cove at night.',
    level: 8,
  },
  {
    id: ITEMS.glowcapSpore,
    key: 'glowcap_spore',
    name: 'Glowcap Spore',
    about: 'A soft glow in a dusty puff.',
    level: 8,
  },
  {
    id: ITEMS.lichenChip,
    key: 'lichen_chip',
    name: 'Lichen Chip',
    about: 'Old stone, green with lichen.',
    level: 9,
  },
  {
    id: ITEMS.ashEmber,
    key: 'ash_ember',
    name: 'Ash Ember',
    about: 'A grey coal that should be warm, and is not.',
    level: 10,
  },
  {
    id: ITEMS.watchersEye,
    key: 'watchers_eye',
    name: "Watcher's Eye",
    about: 'A round grey stone. It seems to look back.',
    level: 10,
    kind: 'quest',
  },
  {
    id: ITEMS.messageBottle,
    key: 'message_bottle',
    name: 'Message in a Bottle',
    about: 'A corked bottle with a rolled note inside.',
    level: 1,
    kind: 'quest',
  },
  {
    id: ITEMS.marshReed,
    key: 'marsh_reed',
    name: 'Marsh Reed',
    about: 'A hollow reed. Saro says it sings.',
    level: 5,
  },
];

export function partRows(): Row[] {
  return rows(
    itemDefs,
    PARTS.map((p) => ({
      id: p.id,
      name: `opening.item.${p.key}`,
      description: `opening.item.${p.key}.about`,
      kind: p.kind ?? 'misc',
      max_stack: 100,
      value: p.kind === 'quest' ? 1 : partValue(p.level),
      sellable: p.kind === 'quest' ? 'no' : 'auto',
      // Quest items are bound on pickup and stay with their character (C10).
      ...(p.kind === 'quest' ? { bound_on_pickup: true, tradable: false, auctionable: false } : {}),
    })),
  );
}

/** The island gear the smith sells: each drops from the island table at 0.5 percent. */
const ISLAND_GEAR = [
  ITEMS.fishersGaff,
  ITEMS.orchardCudgel,
  ITEMS.fishersCap,
  ITEMS.oilskinGloves,
  ITEMS.driftwoodBuckler,
  ITEMS.netmendersVest,
  ITEMS.netmendersTrousers,
];

/**
 * The drop tables (C9). Each monster: gold 70 percent (80 to 120 percent of its pile) and
 * its part 50 percent; a mini-boss always drops 3 to 5 parts. Shared tables for every
 * island kill: tonics 3 percent in all, island gear 0.5 percent each and Tide Copper 1
 * percent; the band's two potions 3 percent each.
 */
export function lootRows(): Row[] {
  const list: Record<string, unknown>[] = MOB_SPECS.map((m) => {
    const n = monsterNumbers(m);
    return {
      key: lootKey(m.key),
      name: `opening.mob.${m.key}`,
      gold_chance: 70,
      gold_min: Math.max(1, Math.round(n.gold * 0.8)),
      gold_max: Math.max(1, Math.round(n.gold * 1.2)),
      entries: [
        m.mini ? { item: m.part, chance: 100, min: 3, max: 5 } : { item: m.part, chance: 50 },
        ...(m.quest ? [{ item: m.quest.item, chance: m.quest.chance }] : []),
        ...(m.mini === 'party' ? [{ item: ITEMS.tideCopper, chance: 100, min: 3, max: 3 }] : []),
      ],
    };
  });
  list.push(
    {
      key: ISLAND_TABLE,
      name: 'opening.loot.island',
      shared: true,
      min_level: 1,
      max_level: 9,
      entries: [
        ...[0, 1, 2, 3, 4].map((i) => ({ item: ITEMS.tonicMight + i, chance: 0.6 })),
        ...ISLAND_GEAR.map((item) => ({ item, chance: 0.5 })),
        { item: ITEMS.tideCopper, chance: 1 },
      ],
    },
    {
      key: POTION_TABLE,
      name: 'opening.loot.potions',
      shared: true,
      min_level: 1,
      max_level: 9,
      entries: [
        { item: ITEMS.petalTonic, chance: 3 },
        { item: ITEMS.dewdropTonic, chance: 3 },
      ],
    },
  );
  return rows(lootTables, list);
}

/** Strings of the monsters, parts and tables. */
export function fieldMonsterStrings(): Record<string, string> {
  const s: Record<string, string> = {
    'opening.loot.island': 'Island drops',
    'opening.loot.potions': 'Island potions',
  };
  for (const m of MOB_SPECS) s[`opening.mob.${m.key}`] = m.name;
  for (const p of PARTS) {
    s[`opening.item.${p.key}`] = p.name;
    s[`opening.item.${p.key}.about`] = p.about;
  }
  return s;
}
