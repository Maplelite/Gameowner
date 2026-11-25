import type { GradeDef, StatLine } from './content.js';

/** One stat as an item rolled it, kept by the item for good. */
export interface RolledStat {
  stat: string;
  value: number;
}

/**
 * Rolls one stat of an item (owner, 29 and 30 October): every value from base minus
 * variance to base plus variance is equally likely, never below 0, so attack 17 with
 * variance 5 gives 12 to 22 and variance 0 always gives the base. A range that would go
 * below 0 starts at 0 instead, so 0 is no likelier than any other value. Whole numbers,
 * or hundredths for a decimal stat. `random` gives numbers from 0 up to (not including) 1.
 */
export function rollStat(line: StatLine, random: () => number, decimal = false): number {
  const step = decimal ? 100 : 1;
  const lo = Math.max(0, Math.round((line.base - line.variance) * step));
  const hi = Math.max(lo, Math.round((line.base + line.variance) * step));
  const value = Math.min(hi, lo + Math.floor(random() * (hi - lo + 1)));
  return value / step;
}

/** Every stat of an item, rolled once each; `decimal` names the stats kept in hundredths. */
export function rollStats(
  lines: readonly StatLine[],
  random: () => number,
  decimal: ReadonlySet<string> = new Set(),
): RolledStat[] {
  return lines.map((l) => ({ stat: l.stat, value: rollStat(l, random, decimal.has(l.stat)) }));
}

/** The lowest grade by rank, the one items get when nothing says otherwise. */
export function lowestGrade(grades: readonly GradeDef[]): GradeDef | undefined {
  let lowest: GradeDef | undefined;
  for (const g of grades) if (!lowest || g.rank < lowest.rank) lowest = g;
  return lowest;
}

/**
 * A grade picked by drop weight (design 12: editable drop rates): each grade's chance is its
 * weight over the total. With no weight at all, the lowest grade.
 */
export function pickGrade(grades: readonly GradeDef[], random: () => number): GradeDef | undefined {
  const sorted = [...grades].sort((a, b) => a.rank - b.rank);
  const total = sorted.reduce((sum, g) => sum + g.drop_weight, 0);
  if (total <= 0) return sorted[0];
  let left = random() * total;
  for (const g of sorted) {
    if (g.drop_weight <= 0) continue;
    if (left < g.drop_weight) return g;
    left -= g.drop_weight;
  }
  return sorted.filter((g) => g.drop_weight > 0).at(-1);
}
