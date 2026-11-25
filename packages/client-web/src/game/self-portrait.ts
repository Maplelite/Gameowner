/**
 * The player's own character drawn on a canvas (the equipment window's paper doll): the
 * world sets the painter while it runs, and it draws the same layers the world draws.
 */
import type { LookData } from '@mmorpg/module-paperdoll/client';

let painter: ((canvas: HTMLCanvasElement) => boolean) | undefined;

export function setSelfPainter(fn: typeof painter): void {
  painter = fn;
}

/** False while the art is not in or out of the world. */
export function paintSelf(canvas: HTMLCanvasElement): boolean {
  return painter?.(canvas) ?? false;
}

let lookPainter: ((canvas: HTMLCanvasElement, look: LookData) => boolean) | undefined;

export function setLookPainter(fn: typeof lookPainter): void {
  lookPainter = fn;
}

/** Draws a look a profile carries (another player's); false while the art is not in. */
export function paintLook(canvas: HTMLCanvasElement, look: LookData): boolean {
  return lookPainter?.(canvas, look) ?? false;
}

let headPainter: ((canvas: HTMLCanvasElement) => boolean) | undefined;

export function setSelfHeadPainter(fn: typeof headPainter): void {
  headPainter = fn;
}

/**
 * The player's own character's face, cropped from the same drawing, on a canvas (the phone
 * HUD's Menu button, B5.9d). False until the art is in.
 */
export function paintSelfHead(canvas: HTMLCanvasElement): boolean {
  return headPainter?.(canvas) ?? false;
}

let tryOnPainter:
  | ((
      canvas: HTMLCanvasElement,
      patch: { layer: string; part: string; palette: string }[],
    ) => boolean)
  | undefined;

export function setTryOnPainter(fn: typeof tryOnPainter): void {
  tryOnPainter = fn;
}

/**
 * Draws the player's own character wearing an item's look on top (the auction house's
 * preview, B7.10): `{body}` in a part becomes the character's own body. False while the art
 * is not in.
 */
export function paintTryOn(
  canvas: HTMLCanvasElement,
  patch: { layer: string; part: string; palette: string }[],
): boolean {
  return tryOnPainter?.(canvas, patch) ?? false;
}
