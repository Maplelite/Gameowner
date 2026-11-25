/**
 * An item's icon (owner, 7 November: an item creator where you pick the art): an image in
 * the asset library (its 64-hex hash) or one the game ships (`assets/...`), whole or one
 * cell of it, written `<image>#<x>,<y>,<size>` (pixels, a square cell).
 */
export interface IconRef {
  /** `asset`: an uploaded image (`/assets/<hash>`); `path`: one the game ships. */
  kind: 'asset' | 'path';
  ref: string;
  cell?: { x: number; y: number; size: number };
}

const HASH = /^[0-9a-f]{64}$/;

/** The icon's image and cell; null for none (an empty icon, or text that is not one). */
export function parseIcon(icon: string): IconRef | null {
  const at = icon.indexOf('#');
  const ref = at < 0 ? icon : icon.slice(0, at);
  const frag = at < 0 ? '' : icon.slice(at + 1);
  const m = /^(\d+),(\d+),(\d+)$/.exec(frag);
  const cell = m ? { x: Number(m[1]), y: Number(m[2]), size: Number(m[3]) } : undefined;
  if (HASH.test(ref)) return { kind: 'asset', ref, ...(cell && { cell }) };
  if (ref.startsWith('assets/')) return { kind: 'path', ref, ...(cell && { cell }) };
  return null;
}

/** The icon written back: the image, and its cell when there is one. */
export function formatIcon(ref: string, cell?: { x: number; y: number; size: number }): string {
  return cell ? `${ref}#${cell.x},${cell.y},${cell.size}` : ref;
}

/** The image's address: under `/assets/` for an upload, under `base` for a shipped one. */
export function iconUrl(icon: IconRef, base = '/'): string {
  return icon.kind === 'asset' ? `/assets/${icon.ref}` : `${base}${icon.ref}`;
}
