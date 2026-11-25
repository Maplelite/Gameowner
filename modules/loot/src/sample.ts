/**
 * What the first monsters a new game has drop: a healing potion now and then, gold on most
 * kills, and, from the armoured orc, the gear it carries. The rows use the item ids the
 * items module seeds (4 a bandana, 6 a buckler, 7 a potion, 2 an axe); a game writes its own
 * tables and points its monsters at them.
 */
export const SAMPLE_TABLES = [
  {
    key: 'starter',
    gold_chance: 75,
    gold_min: 2,
    gold_max: 8,
    includes: [] as string[],
    entries: [
      { item: 7, chance: 35 },
      { item: 4, chance: 4 },
    ],
  },
  {
    // The orc's own table: everything the starter table drops, and the gear it wears.
    key: 'starter_orc',
    gold_chance: 90,
    gold_min: 6,
    gold_max: 14,
    includes: ['starter'],
    entries: [
      { item: 2, chance: 3 },
      { item: 6, chance: 5 },
    ],
  },
];
