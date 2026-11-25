import type { Relation } from '@mmorpg/module-characters';
import type { ZoneRule } from './content.js';

/** A map's rule as the provider reads it: no row is safe. */
export interface Zone {
  rule: ZoneRule;
  /** For home: the side whose home the map is. */
  side: number | null;
}

/** A map with no rule. */
export const SAFE: Zone = { rule: 'safe', side: null };

/**
 * Who may attack whom on a map (B8.2), the whole rule in one place: `a` is the attacker's side
 * and `b` the target's (null: none).
 *
 * - safe: friendly.
 * - normal, contested, lawless: neutral when either has no side (no fight, no heal: design
 *   11.1); else enemy when the sides differ and friendly when they are the same (your own side
 *   is safe, owner 16 November).
 * - home (side H): neutral when either has no side; friendly when both have the same; enemy when
 *   `a` is H; neutral when `b` is H (the intruder cannot hit back); enemy for two outsiders.
 */
export function relationIn(zone: Zone, a: number | null, b: number | null): Relation {
  switch (zone.rule) {
    case 'safe':
      return 'friendly';
    case 'normal':
    case 'contested':
    case 'lawless':
      if (a === null || b === null) return 'neutral';
      return a !== b ? 'enemy' : 'friendly';
    case 'home':
      if (a === null || b === null) return 'neutral';
      if (a === b) return 'friendly';
      if (a === zone.side) return 'enemy';
      if (b === zone.side) return 'neutral';
      return 'enemy';
  }
}

/**
 * Whether a hit or a kill in this zone changes the attacker's name colour (the owner's rules of
 * 16 November): in normal zones, and in contested ones for the side that does not control it;
 * never in safe, home or lawless zones.
 */
export function coloursApply(
  zone: Zone,
  attackerSide: number | null,
  controller: number | null,
): boolean {
  if (zone.rule === 'normal') return true;
  if (zone.rule === 'contested') return attackerSide === null || attackerSide !== controller;
  return false;
}

/**
 * Two answers for one pair, when the attacker and the target stand under different rules (a
 * PvP region of a map, b82f): the stricter wins, so a target in safe land is never hit from
 * outside it and nobody in safe land hits out. friendly before neutral before enemy.
 */
export function strictest(a: Relation, b: Relation): Relation {
  if (a === 'friendly' || b === 'friendly') return 'friendly';
  if (a === 'neutral' || b === 'neutral') return 'neutral';
  return 'enemy';
}

/** A region's own rule (kind pvp, data rule and side), or undefined for any other region. */
export function regionZone(
  region: { kind: string; data: Record<string, string | number | boolean> } | undefined,
  rules: readonly string[],
): Zone | undefined {
  if (!region || region.kind !== 'pvp') return undefined;
  const rule = region.data.rule;
  if (typeof rule !== 'string' || !rules.includes(rule)) return undefined;
  const side = region.data.side;
  return { rule: rule as ZoneRule, side: typeof side === 'number' ? side : null };
}
