/**
 * The scroll odds as the server rolls them (a copy of modules/enhancement/src/odds.ts: the
 * editor cannot import module code). The preview in the Enhancement tab uses these.
 */

export interface Scroll {
  key: string;
  family: string;
  item: number;
  stat: string;
  fits: string[];
  success: number;
  success_step: number;
  on_fail: 'lose_slot' | 'keep';
  destroy: number;
  destroy_step: number;
  gains: { tier: number; gain: number }[];
  max_level: number;
}

export interface SlotTable {
  key: string;
  name: string;
  equip_types: string[];
  by_tier: { tier: number; slots: number }[];
}

export type SupportKind = 'protect' | 'luck' | 'safeguard' | 'restore' | 'reset';

export interface Support {
  key: string;
  item: number;
  kind: SupportKind;
  amount: number;
  scrolls: string[];
}

export interface Odds {
  success: number;
  fail: number;
  destroy: number;
  /** The chance of ending with the gear destroyed. */
  lose: number;
  gain: number;
  usesSlot: boolean;
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));
const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** The entry of the highest tier at or below `tier`. */
export function byTier<T extends { tier: number }>(list: readonly T[], tier: number) {
  let best: T | undefined;
  for (const e of list) if (e.tier <= tier && (!best || e.tier > best.tier)) best = e;
  return best;
}

/** The scroll slots gear of a kind and tier starts with: 0 when it has none. */
export function slotsOf(tables: readonly SlotTable[], equipType: string, tier: number): number {
  const table = tables.find((t) => t.equip_types.includes(equipType));
  return table ? (byTier(table.by_tier, tier)?.slots ?? 0) : 0;
}

/** The odds of a scroll on gear of a tier and level, with the support items used with it. */
export function oddsOf(
  scroll: Scroll,
  tier: number,
  level: number,
  supports: readonly Support[] = [],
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
