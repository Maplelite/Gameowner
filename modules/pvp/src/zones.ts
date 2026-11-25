import type { Relation } from '@mmorpg/module-characters';
import type { ZoneRule } from './content.js';

/** A map's rule as the provider reads it: no row is safe. */
export interface Zone {
  rule: ZoneRule;
}

/** A map with no rule. */
export const SAFE: Zone = { rule: 'safe' };

/**
 * Who may attack whom on a map (B8.2; owner, 24 November): a map is a PvP map or it is not.
 * `a` and `b` are the two characters. Safe: friendly, nobody fights. PvP: any two different
 * players are enemies, and a player is never its own enemy.
 */
export function relationIn(zone: Zone, a: number, b: number): Relation {
  if (zone.rule !== 'pvp' || a === b) return 'friendly';
  return 'enemy';
}

/** Whether a hit or a kill in this zone changes the attacker's name colour: only on PvP maps. */
export function coloursApply(zone: Zone): boolean {
  return zone.rule === 'pvp';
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

/** A region's own rule (kind pvp, data rule), or undefined for any other region. */
export function regionZone(
  region: { kind: string; data: Record<string, string | number | boolean> } | undefined,
  rules: readonly string[],
): Zone | undefined {
  if (!region || region.kind !== 'pvp') return undefined;
  const rule = region.data.rule;
  if (typeof rule !== 'string' || !rules.includes(rule)) return undefined;
  return { rule: rule as ZoneRule };
}
