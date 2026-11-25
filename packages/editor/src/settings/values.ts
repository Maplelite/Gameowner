/** The settings screen's handling of values and restart marks (B4.2c), apart from React. */

type Values = Record<string, unknown>;

/** JSON with sorted keys, so equal records compare equal. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Values;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return v === undefined ? 'undefined' : JSON.stringify(v);
}

/**
 * The form's values as sent: a field switched to "none" holds undefined, which JSON would
 * leave out (so it would keep its value); null tells the server to clear it.
 */
export function forSaving(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(forSaving);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Values).map(([k, x]) => [k, x === undefined ? null : forSaving(x)]),
    );
  }
  return v;
}

/** Whether a change at `path` touches the field `field` (one holds the other). */
export const touches = (path: string, field: string): boolean =>
  path === field || path.startsWith(`${field}.`) || field.startsWith(`${path}.`);

/**
 * The marks of one top-level field: whether it (or a field inside it, named) applies after
 * a restart, and whether a saved value is not in use yet. Paths are dotted.
 */
export function fieldMarks(
  name: string,
  restart: readonly string[],
  pending: readonly string[],
): { restart: string | null; pending: string | null } {
  const mine = restart.filter((r) => touches(name, r));
  const inside = mine.filter((r) => r !== name && r.startsWith(`${name}.`));
  const whole = mine.length > inside.length;
  const waiting = pending.filter((p) => touches(name, p));
  return {
    restart:
      mine.length === 0
        ? null
        : whole
          ? 'applies after a restart'
          : `applies after a restart: ${inside.map((r) => r.slice(name.length + 1)).join(', ')}`,
    pending:
      waiting.length === 0
        ? null
        : waiting.some((p) => restart.some((r) => touches(p, r)))
          ? 'saved, waits for a restart'
          : 'saved, the server applies it within a minute',
  };
}

/** What the screen says after a save. */
export function savedMessage(
  changed: readonly string[],
  restart: readonly string[],
  clearedSecrets: readonly string[],
): string {
  const text =
    changed.length === 0
      ? 'Nothing changed.'
      : changed.some((p) => restart.some((r) => touches(p, r)))
        ? 'Saved. Some changes apply after a restart.'
        : 'Saved. In effect now.';
  return clearedSecrets.length === 0
    ? text
    : `${text} Cleared, enter again: ${clearedSecrets.join(', ')}.`;
}
