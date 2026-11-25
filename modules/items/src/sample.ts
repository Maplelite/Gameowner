/**
 * What a new game starts with (design A.4, 2.16): the five sample grades with colours in
 * The World of Magic's way (owner, gear-random-stats), and the default ammo types, bullets
 * off. All are content the game edits.
 */
export const SAMPLE_GRADES = [
  { key: 'normal', color: '#ffffff', rank: 0, drop_weight: 70 },
  { key: 'magic', color: '#4f9dff', rank: 1, drop_weight: 20, bonus_lines_max: 1 },
  {
    key: 'rare',
    color: '#ffd23f',
    rank: 2,
    drop_weight: 8,
    bonus_lines_min: 1,
    bonus_lines_max: 2,
    bonus_percent_min: 100,
    bonus_percent_max: 120,
  },
  {
    key: 'epic',
    color: '#b25cff',
    rank: 3,
    drop_weight: 1.8,
    bonus_lines_min: 2,
    bonus_lines_max: 3,
    bonus_percent_min: 110,
    bonus_percent_max: 140,
  },
  {
    key: 'legendary',
    color: '#ff8c1a',
    rank: 4,
    drop_weight: 0.2,
    bonus_lines_min: 3,
    bonus_lines_max: 3,
    bonus_percent_min: 130,
    bonus_percent_max: 160,
  },
] as const;

export const SAMPLE_AMMO = [
  { key: 'arrow', enabled: true },
  { key: 'bolt', enabled: true },
  { key: 'throwing_star', enabled: true },
  // Guns and bullets can be added and are off by default (design 2.16).
  { key: 'bullet', enabled: false, rechargeable: true, recharge_gold: 1 },
] as const;

/** The default-locale text of the sample rows' names. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'items.grade.normal': 'Normal',
  'items.grade.magic': 'Magic',
  'items.grade.rare': 'Rare',
  'items.grade.epic': 'Epic',
  'items.grade.legendary': 'Legendary',
  'items.ammo.arrow': 'Arrow',
  'items.ammo.bolt': 'Bolt',
  'items.ammo.throwing_star': 'Throwing star',
  'items.ammo.bullet': 'Bullet',
};
