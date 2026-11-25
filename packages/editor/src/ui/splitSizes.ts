/**
 * Saved panel sizes (E11). A size is a width in pixels, kept per editor account in this
 * browser. Every read and write is clamped to the panel's own minimum and maximum, so a
 * stale or hand-edited value never leaves a panel too thin to use or wider than the window.
 */

/** What a panel may be: its first size, and the smallest and largest it can be dragged to. */
export interface SizeRange {
  default: number;
  min: number;
  max: number;
}

/** What is saved for one panel: its width, and whether it is folded away. */
export interface SavedSize {
  size: number;
  folded: boolean;
}

const PREFIX = 'kichi.panels';

/** The account whose sizes are read and saved; set once the editor knows who is signed in. */
let user = '';

export function setSizeUser(email: string): void {
  user = email;
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** The key one panel is saved under for one account. */
export function sizeKey(account: string, id: string): string {
  return `${PREFIX}.${encodeURIComponent(account)}.${id}`;
}

export function clampSize(size: number, range: SizeRange): number {
  if (!Number.isFinite(size)) return range.default;
  return Math.min(range.max, Math.max(range.min, Math.round(size)));
}

export function readSize(
  id: string,
  range: SizeRange,
  account = user,
  from = storage(),
): SavedSize {
  const fresh = { size: clampSize(range.default, range), folded: false };
  if (!from) return fresh;
  try {
    const raw: unknown = JSON.parse(from.getItem(sizeKey(account, id)) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return fresh;
    const { size, folded } = raw as Partial<SavedSize>;
    return {
      size: typeof size === 'number' ? clampSize(size, range) : fresh.size,
      folded: folded === true,
    };
  } catch {
    return fresh;
  }
}

export function writeSize(
  id: string,
  saved: SavedSize,
  range: SizeRange,
  account = user,
  to = storage(),
): void {
  try {
    to?.setItem(
      sizeKey(account, id),
      JSON.stringify({ size: clampSize(saved.size, range), folded: saved.folded }),
    );
  } catch {
    // Private window or blocked storage: the size just is not remembered.
  }
}

/** Forgets one panel's saved size, so it goes back to its first size, unfolded. */
export function resetSize(id: string, account = user, from = storage()): void {
  try {
    from?.removeItem(sizeKey(account, id));
  } catch {
    // Nothing saved that could be removed.
  }
}

/** Whether one panel has a size saved for this account (a first-time panel may pick its own). */
export function hasSize(id: string, account = user, from = storage()): boolean {
  try {
    return from?.getItem(sizeKey(account, id)) != null;
  } catch {
    return false;
  }
}
