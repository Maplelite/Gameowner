/**
 * The one odds function (B7.11f, B7.11g): the server rolls with it, and the shop, the editor and
 * the public odds page show what it says, so a shown chance is always the chance rolled.
 *
 * A random-colour costume or a box (owner, 18 November): each prize the same weight, a marked
 * rare one half.
 * A random styler (TWOM's New Mood odds): the marked one 10%, the others share the rest equally.
 */
export interface Prize {
  key: string;
  rare: boolean;
}

export interface Chance {
  key: string;
  rare: boolean;
  /** 0 to 1. */
  chance: number;
}

export function boxOdds(prizes: readonly Prize[]): Chance[] {
  const weight = (p: Prize) => (p.rare ? 1 : 2);
  const total = prizes.reduce((n, p) => n + weight(p), 0);
  return prizes.map((p) => ({ key: p.key, rare: p.rare, chance: total ? weight(p) / total : 0 }));
}

/** A styler's looks; `skip` (the look the character has now) is never given, the rest scaled. */
export function stylerOdds(looks: readonly Prize[], skip?: string): Chance[] {
  const open = looks.filter((l) => l.key !== skip);
  const rare = open.filter((l) => l.rare).length;
  const rest = open.length - rare;
  const rareShare = rest === 0 ? 1 : rare > 0 ? 0.1 : 0;
  return open.map((l) => ({
    key: l.key,
    rare: l.rare,
    chance: l.rare ? rareShare / rare : (1 - rareShare) / rest,
  }));
}

/** Picks one by its chance; `random` is 0 to 1 (Math.random by default). */
export function pick(chances: readonly Chance[], random: () => number = Math.random): Chance {
  let r = random();
  for (const c of chances) {
    r -= c.chance;
    if (r < 0) return c;
  }
  return chances[chances.length - 1]!;
}

/** "1 in N" for a chance, as the shop shows it beside the percent. */
export function oneIn(chance: number): string {
  if (chance <= 0) return '-';
  const n = 1 / chance;
  return Number.isInteger(Math.round(n * 10) / 10) ? String(Math.round(n)) : n.toFixed(1);
}
