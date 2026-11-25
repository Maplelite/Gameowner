/**
 * EXP from each level to the next, levels 1 to 199 (the Project's plans/exp-and-monster-stats.md,
 * imported 19 November): MapleStory Classic's table for levels 1 to 50, then each level 1.0548
 * times the one before (rounded down), which matches Classic through 89 and, with our cap of
 * 200, carries on past Classic's wall at 90.
 */
const CLASSIC_1_TO_50 = [
  15, 34, 57, 92, 135, 372, 560, 840, 1242, 1716, 2360, 3216, 4200, 5460, 7050, 8840, 11_040,
  13_716, 16_680, 20_216, 24_402, 28_980, 34_320, 40_512, 47_216, 54_900, 63_666, 73_080, 83_720,
  95_700, 108_480, 122_760, 138_666, 155_540, 174_216, 194_832, 216_600, 240_500, 266_682, 294_216,
  324_240, 356_916, 391_160, 428_280, 468_450, 510_420, 555_680, 604_416, 655_200, 709_716,
];

export const EXP_TABLE: readonly number[] = (() => {
  const t = [...CLASSIC_1_TO_50];
  while (t.length < 199) t.push(Math.trunc(t[t.length - 1]! * 1.0548));
  return t;
})();

/** EXP in all to reach level 40: the first 39 numbers added up. */
export const EXP_TO_40 = EXP_TABLE.slice(0, 39).reduce((a, b) => a + b, 0);

/**
 * Levels past the table (none below the cap of 200) would follow this curve; it is the
 * `expFormula` of the characters settings and carries the same 1.0548 growth from level 199.
 */
export const EXP_FORMULA = `round(${EXP_TABLE[198]} * pow(1.0548, level - 199))`;
