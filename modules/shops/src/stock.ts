import type { ItemDef } from '@mmorpg/module-items';

/**
 * What a shop pays for one of an item: a share of its value, whole gold, at least 1 for
 * anything worth something. 0: the item is worth nothing, or the share is nothing.
 */
export function sellUnit(value: number, percent: number): number {
  if (value <= 0 || percent <= 0) return 0;
  return Math.max(1, Math.floor((value * percent) / 100));
}

/**
 * Whether a shop takes an item at all: `sellable` decides, and `auto` refuses quest items
 * and items that cannot be traded.
 */
export function shopTakes(def: Pick<ItemDef, 'sellable' | 'kind' | 'tradable'>): boolean {
  if (def.sellable === 'no') return false;
  if (def.sellable === 'yes') return true;
  return def.kind !== 'quest' && def.tradable;
}

/**
 * Bundles left of shared stock: all of them once its refill time came, else what is
 * stored (never more than the limit, which content may have lowered).
 */
export function sharedLeft(
  limit: number,
  row: { remaining: number; refill_at: Date | null } | undefined,
  now: Date,
): number {
  if (!row) return limit;
  if (row.refill_at !== null && row.refill_at.getTime() <= now.getTime()) return limit;
  return Math.min(row.remaining, limit);
}

/** Bundles a player may still buy today: the whole limit once the reset passed. */
export function playerLeft(
  limit: number,
  row: { bought: number; reset_at: Date } | undefined,
  now: Date,
): number {
  if (!row || row.reset_at.getTime() <= now.getTime()) return limit;
  return Math.max(0, limit - row.bought);
}
