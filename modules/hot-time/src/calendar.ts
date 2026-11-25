/**
 * The hot time calendar's arithmetic, with no server code, for the server, the client and the
 * editor alike (owner, 18 November).
 */

/** The boosts a hot time can give, each a percent added on top (owner, 18 November). */
export const BOOSTS = ['exp', 'drops', 'craft', 'gold'] as const;
export type Boost = (typeof BOOSTS)[number];

/** Minutes in a week, the calendar's length. */
export const WEEK = 7 * 24 * 60;

/** One hot time's times and boosts (the content row's fields). */
export interface Slot {
  id: number;
  day: number;
  start: number;
  minutes: number;
  exp: number;
  drops: number;
  craft: number;
  gold: number;
}

/** Where a slot starts in the week, in minutes from Sunday 00:00 UTC. */
export const weekStart = (s: Pick<Slot, 'day' | 'start'>): number => s.day * 1440 + s.start;

/** The minute of the week, UTC, of a moment. */
export const weekMinute = (at: number): number => {
  const d = new Date(at);
  return d.getUTCDay() * 1440 + d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** Whether two slots' times meet, the week wrapping round. */
export function overlaps(
  a: Pick<Slot, 'day' | 'start' | 'minutes'>,
  b: Pick<Slot, 'day' | 'start' | 'minutes'>,
): boolean {
  const as = weekStart(a);
  const bs = weekStart(b);
  const d = (((bs - as) % WEEK) + WEEK) % WEEK;
  return d < a.minutes || WEEK - d < b.minutes;
}

/** The slots that share a boost and whose times meet (owner: the same boost may not overlap). */
export function clashes(slots: readonly Slot[]): [Slot, Slot, Boost][] {
  const out: [Slot, Slot, Boost][] = [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      const shared = BOOSTS.find((k) => a[k] > 0 && b[k] > 0);
      if (shared && overlaps(a, b)) out.push([a, b, shared]);
    }
  }
  return out;
}

/**
 * The owner's default week (18 November): four a day at 00:00, 06:00, 12:00 and 18:00 UTC, an hour
 * each, so every part of the world gets them. Sunday, Tuesday, Thursday and Saturday give EXP and
 * gold; Monday, Wednesday and Friday give drops and crafting EXP.
 */
export function defaultWeek(percentEach = 50): Slot[] {
  const out: Slot[] = [];
  for (let day = 0; day < 7; day++) {
    const expGold = day % 2 === 0;
    for (const hour of [0, 6, 12, 18]) {
      out.push({
        id: out.length + 1,
        day,
        start: hour * 60,
        minutes: 60,
        exp: expGold ? percentEach : 0,
        gold: expGold ? percentEach : 0,
        drops: expGold ? 0 : percentEach,
        craft: expGold ? 0 : percentEach,
      });
    }
  }
  return out;
}
