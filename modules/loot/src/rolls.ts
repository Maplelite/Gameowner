import type { LootTable } from './content.js';

/** What a kill is, for choosing its tables. */
export interface TableKey {
  /** The table the monster names; empty for none. */
  table: string;
  /** The monster's family (mobs' `pack`); empty for none. */
  family: string;
  level: number;
}

/** One line that came up: `quantity` of an item, with a grade or '' for a rolled one. */
export interface Drop {
  item: number;
  quantity: number;
  grade: string;
}

const inBand = (level: number, min: number, max: number) =>
  level >= min && (max === 0 || level <= max);

/**
 * The tables a kill rolls, each once: the one it names and what that includes (however
 * deep, a loop stops), then every shared table that fits its family and level, by key
 * (unless `shared` is false: a chest or a GM's drop rolls only its own table). A table it
 * names that does not exist adds nothing.
 */
export function tablesFor(
  all: ReadonlyMap<string, LootTable>,
  kill: TableKey,
  options: { shared?: boolean } = {},
): LootTable[] {
  const out: LootTable[] = [];
  const seen = new Set<string>();
  const add = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const t = all.get(key);
    if (!t) return;
    out.push(t);
    for (const inc of t.includes) add(inc);
  };
  if (kill.table) add(kill.table);
  if (options.shared === false) return out;
  const shared = [...all.values()]
    .filter(
      (t) =>
        t.shared &&
        (t.families.length === 0 || t.families.includes(kill.family)) &&
        inBand(kill.level, t.min_level, t.max_level),
    )
    .sort((a, b) => a.key.localeCompare(b.key));
  for (const t of shared) add(t.key);
  return out;
}

/** A whole number from `min` to `max`, each equally likely. */
export function between(min: number, max: number, random: () => number): number {
  const hi = Math.max(min, max);
  return Math.min(hi, min + Math.floor(random() * (hi - min + 1)));
}

/**
 * Rolls tables for a monster of `level`: each line on its own (its chance times `dropRate`,
 * at most 100 percent), then its quantity; and each table's gold (its chance, then the
 * amount times `goldRate`, rounded). `random` gives numbers from 0 up to 1.
 */
export function rollTables(
  tables: readonly LootTable[],
  level: number,
  rates: { drop: number; gold: number },
  random: () => number,
): { drops: Drop[]; gold: number } {
  const drops: Drop[] = [];
  let gold = 0;
  for (const t of tables) {
    for (const e of t.entries) {
      if (!inBand(level, e.min_level, e.max_level)) continue;
      const chance = Math.min(100, e.chance * rates.drop);
      if (chance <= 0 || random() * 100 >= chance) continue;
      drops.push({ item: e.item, quantity: between(e.min, e.max, random), grade: e.grade });
    }
    if (t.gold_max > 0 && t.gold_chance > 0 && random() * 100 < t.gold_chance) {
      gold += between(t.gold_min, t.gold_max, random) * rates.gold;
    }
  }
  return { drops, gold: Math.round(gold) };
}

/**
 * The level-gap rule (B5.7b): the share of a kill's EXP a character of `level` gets from a
 * monster of `monster`, in percent.
 */
export function levelGapPercent(
  level: number,
  monster: number,
  rule: { enabled: boolean; free: number; percentPerLevel: number; floorPercent: number },
): number {
  if (!rule.enabled) return 100;
  const past = Math.abs(level - monster) - rule.free;
  if (past <= 0) return 100;
  return Math.max(rule.floorPercent, 100 - past * rule.percentPerLevel);
}

/**
 * Splits a kill's EXP by damage dealt (B5.7b): each character's share of all the damage
 * (monsters and others who hit it count in the total, and get nothing). No damage, no EXP.
 */
export function splitByDamage(
  exp: number,
  shares: readonly { characterId: number; damage: number }[],
  total: number,
): { characterId: number; amount: number }[] {
  if (total <= 0 || exp <= 0) return [];
  return shares.map((s) => ({ characterId: s.characterId, amount: (exp * s.damage) / total }));
}
