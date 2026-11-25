/**
 * The first monsters a new game has. Each is drawn on the character rig from the game's own
 * parts (a paper-doll look, `layer=part`), so a monster is the same art the players are: a
 * skeleton with a sword, a goblin with an axe, an orc in plate with a hammer. A game writes
 * its own; these are here so a new game has something to fight on its starter map.
 */
export const SAMPLE_MOBS = [
  {
    id: 1,
    name: 'mobs.mob.1.name',
    description: 'mobs.mob.1.description',
    sprite:
      'body=heroes.body.Skeleton head=heroes.head.Skeleton weapon_main=heroes.weapon_main.BastardSword',
    level: 1,
    hp: 40,
    radius: 12,
    aggro: 'passive',
    wander_radius: 24,
    speed: 30,
    exp: 6,
    loot_table: 'starter',
  },
  {
    id: 2,
    name: 'mobs.mob.2.name',
    description: 'mobs.mob.2.description',
    sprite:
      'body=heroes.body.Goblin head=heroes.head.Goblin hat=heroes.hat.BanditBandana weapon_main=heroes.weapon_main.BattleAxe',
    level: 2,
    hp: 60,
    radius: 12,
    aggro: 'aggressive',
    aggro_radius: 140,
    wander_radius: 32,
    speed: 40,
    exp: 10,
    loot_table: 'starter',
  },
  {
    id: 3,
    name: 'mobs.mob.3.name',
    description: 'mobs.mob.3.description',
    sprite:
      'body=heroes.body.Orc head=heroes.head.Orc torso=heroes.torso.BlueKnight hands=heroes.hands.BlueKnight hat=heroes.hat.BlueKnightHelmet weapon_main=heroes.weapon_main.BattleHammer',
    level: 3,
    hp: 100,
    radius: 14,
    aggro: 'passive',
    wander_radius: 16,
    speed: 34,
    exp: 18,
    loot_table: 'starter_orc',
  },
] as const;

/**
 * Where those monsters stand on the starter map: the west ground, the middle of the lane, the
 * slope east of the ladder, and the high ground past it, so a player who walks the field
 * meets something all the way along it.
 */
export const SAMPLE_SPAWNERS = [
  { id: 1, map: 1, mob: 1, x: 360, y: 32, width: 120, count: 2, respawn_ms: 9000 },
  { id: 2, map: 1, mob: 2, x: 560, y: 32, width: 96, count: 2, respawn_ms: 11000 },
  { id: 3, map: 1, mob: 3, x: 900, y: 32, width: 80, count: 1, respawn_ms: 15000 },
  { id: 4, map: 1, mob: 1, x: 1320, y: 32, width: 140, count: 2, respawn_ms: 9000 },
  { id: 5, map: 1, mob: 2, x: 1560, y: 32, width: 160, count: 2, respawn_ms: 11000 },
  { id: 6, map: 1, mob: 3, x: 1860, y: 32, width: 140, count: 1, respawn_ms: 15000 },
] as const;

/** The default-locale text of the sample monsters' names. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'mobs.mob.1.name': 'Skeleton',
  'mobs.mob.1.description': 'Bones that still remember how to hold a sword.',
  'mobs.mob.2.name': 'Goblin',
  'mobs.mob.2.description': 'Quick to anger, and quicker to swing.',
  'mobs.mob.3.name': 'Orc Guard',
  'mobs.mob.3.description': 'Patient, armoured, and not to be hurried.',
};
