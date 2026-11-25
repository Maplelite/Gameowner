/**
 * The level table's columns (E19): what each level of a skill can change, for the editor's
 * Levels table and the game's skill window. Plain names are strings (`skills.column.<key>`
 * in strings.ts), so a game can rename or translate them. No imports: the editor and the
 * game client bundle this file.
 */

/** The columns a cast reads at each level (`castValues`), in the order the editor offers them. */
export const CAST_COLUMNS = [
  'damage_percent',
  'hits',
  'max_targets',
  'range',
  'mp_cost',
  'cooldown_ms',
  'windup_ms',
  'recovery_ms',
  'width',
  'left',
  'top',
  'right',
  'bottom',
  'falloff',
  'pierce',
  'ignore_defense',
  'mp_percent',
  'hp_cost',
  'hp_percent',
  'ammo_cost',
  'charges',
  'recharge_ms',
  'duration_ms',
  'distance',
  'jumps',
  'jump_range',
  'jump_falloff',
  'charge_ms',
  'charge_bonus',
  'pulse_ms',
  'channel_ms',
  'transform_ms',
  'tip_from',
  'tip_percent',
  'bar_percent',
  'trigger_chance',
  'trigger_cooldown_ms',
  'hp_below',
  'revive_percent',
] as const;

export type CastColumn = (typeof CAST_COLUMNS)[number];

/** The columns the editor's Levels table shows for every skill. */
export const ALWAYS_SHOWN: readonly CastColumn[] = [
  'damage_percent',
  'hits',
  'max_targets',
  'range',
  'mp_cost',
  'cooldown_ms',
  'windup_ms',
];

/**
 * Where each cast column's value comes from when a level leaves it out: the skill's own field
 * (a path in the row), as `castValues` reads it. `ammo_cost` has no field (0); an unset
 * `damage.percent` is 100, or 0 for ally and party skills.
 */
export const COLUMN_FIELDS: Readonly<Record<CastColumn, string | null>> = {
  damage_percent: 'damage.percent',
  hits: 'damage.hits',
  max_targets: 'targeting.max_targets',
  range: 'targeting.range',
  mp_cost: 'cost.mp',
  cooldown_ms: 'timing.cooldown_ms',
  windup_ms: 'casting.windup_ms',
  recovery_ms: 'casting.recovery_ms',
  width: 'targeting.width',
  left: 'targeting.box.left',
  top: 'targeting.box.top',
  right: 'targeting.box.right',
  bottom: 'targeting.box.bottom',
  falloff: 'targeting.falloff',
  pierce: 'targeting.pierce',
  ignore_defense: 'damage.ignore_defense',
  mp_percent: 'cost.mp_percent',
  hp_cost: 'cost.hp',
  hp_percent: 'cost.hp_percent',
  ammo_cost: null,
  charges: 'timing.charges',
  recharge_ms: 'timing.recharge_ms',
  duration_ms: 'spawn.duration_ms',
  distance: 'movement.distance',
  jumps: 'chain.jumps',
  jump_range: 'chain.range',
  jump_falloff: 'chain.falloff',
  charge_ms: 'charge.max_ms',
  charge_bonus: 'charge.bonus_percent',
  pulse_ms: 'channel.pulse_ms',
  channel_ms: 'channel.max_ms',
  transform_ms: 'transform.duration_ms',
  tip_from: 'damage.tip.from',
  tip_percent: 'damage.tip.percent',
  bar_percent: 'damage.bar.percent_per_point',
  trigger_chance: 'trigger.chance',
  trigger_cooldown_ms: 'trigger.cooldown_ms',
  hp_below: 'trigger.hp_below',
  revive_percent: 'revive.hp_percent',
};

/** Columns the cast rounds down to whole numbers. */
export const WHOLE_COLUMNS: ReadonlySet<string> = new Set([
  'hits',
  'max_targets',
  'pierce',
  'charges',
  'jumps',
]);

/** A column kept in milliseconds, which people read and type in seconds. */
export const inSeconds = (key: string): boolean => key.endsWith('_ms');

/**
 * What the editor binds to a level column for a skill's effects (E19): a status's length
 * (`status-effects.apply` `duration_ms`) and amount (its `potency`, the percent of the
 * status's stat bonuses), and a heal's or a shield's amount.
 */
export type EffectColumnKind = 'buff' | 'debuff' | 'heal' | 'shield';
export type EffectColumnPart = 'ms' | 'percent' | 'amount';

/**
 * The column the editor makes for the `n`th effect of a kind (counting from 1): `buff_ms`,
 * `buff_percent`, `debuff_ms`, `heal_amount`; from the second on, `buff2_ms` and so on.
 */
export function effectColumn(kind: EffectColumnKind, n: number, part: EffectColumnPart): string {
  return `${kind}${n > 1 ? n : ''}_${part}`;
}

const NUMBERED = /^(buff|debuff|heal|shield)([2-9]|[1-9][0-9]+)_(ms|percent|amount)$/;

/**
 * The string key of a column's plain name and its parameters: `skills.column.<key>`, and for
 * the editor's numbered effect columns (`buff2_ms`) `skills.column.buff_n_ms` with `{n}`.
 */
export function columnNameKey(key: string): { key: string; params?: { n: number } } {
  const m = NUMBERED.exec(key);
  if (m) return { key: `skills.column.${m[1]}_n_${m[3]}`, params: { n: Number(m[2]) } };
  return { key: `skills.column.${key}` };
}

/** A number as a person reads it: at most two decimals, no trailing zeros. */
export function plainNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}
