/**
 * The demo world's ids (B9.0). Map 1 stays core-world's starter field; the demo's maps come
 * after it. Monster skills belong to a job no character takes, so they never show in a
 * player's skill list.
 */
export const MAPS = { town: 2, meadow: 3, ruins: 4 } as const;

export const JOBS = { warrior: 0, monsters: 99 } as const;

export const SKILLS = {
  powerStrike: 1,
  slashBlast: 2,
  warCry: 3,
  charge: 4,
  boneSlam: 101,
  boneToss: 102,
} as const;

export const ITEMS = {
  shortSword: 1001,
  longsword: 1002,
  warAxe: 1003,
  hood: 1004,
  leatherArmor: 1005,
  chainmail: 1006,
  redPotion: 2001,
  bluePotion: 2002,
} as const;

export const MOBS = { slime: 1, watcher: 2, bat: 3, boneKing: 4 } as const;

/** The object set the demo's maps place their trees, lamps and stones from. */
export const OBJECT_SET = 'demo-objects';
