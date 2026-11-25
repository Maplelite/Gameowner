/**
 * Honor from a PvP kill (B8.1b; owner, 16 November): full honor when the victim is up to 10
 * levels lower than the killer; 50% at 11 levels lower, then 40%, 30%, 20%, 10% at 15 lower,
 * and none at 16 or more lower. A victim at the killer's level or above gives full honor.
 */
export function honorShare(killerLevel: number, victimLevel: number): number {
  const lower = killerLevel - victimLevel;
  if (lower <= 10) return 1;
  if (lower >= 16) return 0;
  return (60 - (lower - 10) * 10) / 100;
}

/** What one kill moves: the honor the killer gains and the honor the victim loses. */
export function honorOfKill(
  base: number,
  killerLevel: number,
  victimLevel: number,
  lossPercent: number,
): { gain: number; loss: number } {
  const gain = Math.round(base * honorShare(killerLevel, victimLevel));
  return { gain, loss: Math.round((gain * lossPercent) / 100) };
}

/** A rank of the honor table, as the module reads it. */
export interface Rank {
  id: number;
  faction: number | null;
  honor: number;
}

/**
 * A character's rank: the rank needing the most honor that it has, among its side's ranks and
 * the ranks for every side (no faction). Ranks are lost when honor falls below them.
 */
export function rankOf<R extends Rank>(
  ranks: readonly R[],
  side: number | null,
  honor: number,
): R | undefined {
  let best: R | undefined;
  for (const r of ranks) {
    if (r.faction !== null && r.faction !== side) continue;
    if (honor < r.honor) continue;
    if (!best || r.honor > best.honor) best = r;
  }
  return best;
}
