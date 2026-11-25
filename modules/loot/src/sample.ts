/**
 * What the first monsters a new game has drop: a healing potion now and then, gold on most
 * kills, and the axe the armoured orc carries. The rows use the item ids the items module
 * seeds (7 a potion, 2 an axe); a game writes its own tables and points its monsters at them.
 */
export const SAMPLE_TABLES = [
  {
    key: 'starter',
    gold_chance: 75,
    gold_min: 2,
    gold_max: 8,
    entries: [{ item: 7, chance: 35 }],
  },
  {
    // The orc's own table, richer than the small monsters': more gold, and its axe.
    key: 'starter_orc',
    gold_chance: 90,
    gold_min: 6,
    gold_max: 14,
    entries: [
      { item: 7, chance: 35 },
      { item: 2, chance: 8 },
    ],
  },
];
