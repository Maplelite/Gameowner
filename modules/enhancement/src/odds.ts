import type { ScrollDef, SlotTable, SupportDef } from './content.js';

/** What a scroll would do to one piece of gear: the numbers the server rolls on. */
export interface Odds {
  /** Chance of success, in percent. */
  success: number;
  /** Chance of failing, in percent (100 minus success). */
  fail: number;
  /** Chance that a failure destroys the gear, in percent (0 with a safeguard). */
  destroy: number;
  /** Chance of ending with the gear destroyed: fail times destroy, in percent. */
  lose: number;
  /** What a success adds. */
  gain: number;
  /** Whether a failure uses a slot. */
  usesSlot: boolean;
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));
/** Percent values are shown and rolled to 4 places, so 0.1 + 0.2 is not 0.30000000000000004. */
const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** The entry of the highest tier at or below `tier`; undefined when every entry is above it. */
export function byTier<T extends { tier: number }>(list: readonly T[], tier: number) {
  let best: T | undefined;
  for (const e of list) if (e.tier <= tier && (!best || e.tier > best.tier)) best = e;
  return best;
}

/** The scroll slots a piece of gear starts with: 0 when its kind and tier have none. */
export function slotsOf(tables: readonly SlotTable[], equipType: string, tier: number): number {
  const table = tables.find((t) => t.equip_types.includes(equipType));
  return table ? (byTier(table.by_tier, tier)?.slots ?? 0) : 0;
}

/**
 * The odds of a scroll on gear of a tier and level (the scrolls that worked on it), with the
 * support items used with it. Pure, so the editor shows the same numbers the server rolls.
 */
export function oddsOf(
  scroll: ScrollDef,
  tier: number,
  level: number,
  supports: readonly SupportDef[] = [],
): Odds {
  const luck = supports.filter((s) => s.kind === 'luck').reduce((n, s) => n + s.amount, 0);
  const success = round(clamp(scroll.success - scroll.success_step * level + luck));
  const safe = supports.some((s) => s.kind === 'safeguard');
  const destroy = safe ? 0 : round(clamp(scroll.destroy + scroll.destroy_step * level));
  const fail = round(100 - success);
  return {
    success,
    fail,
    destroy,
    lose: round((fail * destroy) / 100),
    gain: byTier(scroll.gains, tier)?.gain ?? 0,
    usesSlot: scroll.on_fail === 'lose_slot' && !supports.some((s) => s.kind === 'protect'),
  };
}
