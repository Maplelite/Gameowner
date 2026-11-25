/**
 * The rules of an app icon (B9.3), with nothing from Node in them, so the editor's web app
 * (the Settings preview and its check of the picked picture) and the server read the same
 * ones. The server's `web-app.ts` makes the icons by them.
 */

/** The picture must be at least this many pixels on a side (the biggest icon is 512). */
export const MIN_ICON_SIDE = 512;
/** ... and at most this many (a bigger one costs the server too much to decode). */
export const MAX_ICON_SIDE = 2048;
/** A maskable icon keeps its picture inside the middle of the square (the safe zone). */
export const MASKABLE_SCALE = 0.56;

/** The UI theme's colours the apps follow when none are set (B4.10). */
export interface AppColours {
  themeColour: string;
  backgroundColour: string;
}

/** The look the game had before themes: Classic, dark. */
export const FALLBACK_COLOURS: AppColours = { themeColour: '#1b1f2a', backgroundColour: '#0e1016' };
/** Why a picture cannot be the app icon, or undefined when it can. */
export function iconProblem(
  width: number,
  height: number,
): 'not_square' | 'too_small' | 'too_large' | undefined {
  if (width !== height) return 'not_square';
  if (width < MIN_ICON_SIDE) return 'too_small';
  if (width > MAX_ICON_SIDE) return 'too_large';
  return undefined;
}

export const ICON_PROBLEMS = {
  not_square: 'The icon picture must be square.',
  too_small: `The icon picture must be at least ${MIN_ICON_SIDE} by ${MIN_ICON_SIDE} pixels.`,
  too_large: `The icon picture must be at most ${MAX_ICON_SIDE} by ${MAX_ICON_SIDE} pixels.`,
} as const;

const MAX_SHORT = 12;

/** A name as short as a home screen label may be: whole words first, then cut. */
export function shortNameOf(name: string): string {
  const words = name.trim().split(/\s+/);
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > MAX_SHORT) break;
    out = next;
  }
  return out || name.trim().slice(0, MAX_SHORT);
}
