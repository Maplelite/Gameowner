/**
 * Name colours (the owner's rules of 16 November, docs/issues-own-game.md item 9): a name is
 * white (no PK), pink (recently in combat) or red (killed someone who was not fighting). Pink
 * lasts 10 minutes from the last attack that counts; red lasts 1 hour of time online from the
 * kill. A colour and its timer go with the player onto every map. These are the rules alone,
 * with no clock or database: the module keeps the marks and calls them.
 */

export const PINK_MS = 10 * 60_000;
export const RED_MS = 60 * 60_000;

export type Colour = 'white' | 'pink' | 'red';

/** One character's marks: pink until a time, and red for an amount of online time left. */
export interface Marks {
  /** Until when the name is pink (ms since the epoch); 0: not pink. */
  pinkUntil: number;
  /** Online time left as red (ms); 0: not red. */
  redLeft: number;
}

export const NONE: Marks = { pinkUntil: 0, redLeft: 0 };

export function colourOf(m: Marks, now: number): Colour {
  if (m.redLeft > 0) return 'red';
  if (m.pinkUntil > now) return 'pink';
  return 'white';
}

/**
 * An attack that counts (in a zone where colours apply). White attacks white or pink: pink.
 * White attacks red: stays white. Pink attacks white: stays pink, the timer restarts. Pink
 * attacks red: stays pink, the timer does not restart. Red: nothing changes.
 */
export function afterAttack(attacker: Marks, target: Marks, now: number): Marks {
  const mine = colourOf(attacker, now);
  const theirs = colourOf(target, now);
  if (mine === 'red' || theirs === 'red') return attacker;
  return { ...attacker, pinkUntil: now + PINK_MS };
}

/**
 * A kill that counts. Killing a white player (who was not fighting) turns the killer red for an
 * hour of online time; killing a pink one is mutual combat: the killer stays (or turns) pink with
 * the timer restarted, never red; killing a red one changes nothing. A red killer stays red and
 * its hour does not restart.
 */
export function afterKill(killer: Marks, victim: Marks, now: number): Marks {
  const mine = colourOf(killer, now);
  const theirs = colourOf(victim, now);
  if (mine === 'red' || theirs === 'red') return killer;
  if (theirs === 'pink') return { ...killer, pinkUntil: now + PINK_MS };
  return { pinkUntil: 0, redLeft: RED_MS };
}

/** Online time passing: a red name's hour runs down while the player is in the world. */
export function afterOnline(m: Marks, ms: number): Marks {
  if (m.redLeft <= 0) return m;
  return { ...m, redLeft: Math.max(0, m.redLeft - ms) };
}
