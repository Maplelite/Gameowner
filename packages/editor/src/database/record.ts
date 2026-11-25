/**
 * The shared form's pure parts (P5, block p5a): what counts as a change, what the form says,
 * and the leave guard that asks before a form with changes not applied is replaced or closed.
 */

/** Deep equality: an object's key order does not matter, an array's does, `undefined` is missing. */
export function sameRecord(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((x, i) => sameRecord(x, other[i]));
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined);
  const kx = keys(x);
  const ky = keys(y);
  return kx.length === ky.length && kx.every((k) => sameRecord(x[k], y[k]));
}

/** A conflict: someone else saved (or deleted) the row since this form opened it. */
export function conflictText(noun: string, theirs: { row: unknown; revision: number } | null) {
  return theirs === null
    ? `Someone else deleted this ${noun} since you opened it.`
    : `Someone else saved this ${noun} since you opened it.`;
}

/** What a delete leaves behind: the rows that still name the one deleted. */
export function usesText(n: number): string {
  if (n === 0) return 'No other row names it.';
  if (n === 1) {
    return '1 row still names it: after the delete it names a row that is not there, and Publish lists it.';
  }
  return `${n} rows still name it: after the delete they name a row that is not there, and Publish lists them.`;
}

/** The leave question's sentence. */
export function discardText(name: string, isNew: boolean, noun: string): string {
  return isNew
    ? `This new ${noun} is not made yet.`
    : `Your changes to ${name} are not applied yet.`;
}

export const savedText = () => 'Saved. Publish to put it in the game.';
export const closedText = (name: string) => `Saved ${name}. Publish to put it in the game.`;
export const deletedText = (name: string) => `Deleted ${name}. Publish to take it out of the game.`;

/** Asks the person what to do before `then` replaces or closes a form with changes. */
export type LeaveAsker = (then: () => void) => void;

/** The one form that holds the guard (one form is open at a time). */
let holder: LeaveAsker | null = null;

/** A form holds the guard while it has changes not applied; `null` lets go. */
export function holdLeaving(ask: LeaveAsker | null): void {
  holder = ask;
}

/**
 * Runs `then` (picking another row, New, closing) at once when no form holds the guard;
 * otherwise hands it to the form's asker, which runs it only on Apply changes (after a
 * successful apply) or Discard changes.
 */
export function whenLeaving(then: () => void): void {
  if (holder) holder(then);
  else then();
}
