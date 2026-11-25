import { useEffect, useRef } from 'react';

/** Painter, the art tool, is served by the game's server at this address (W0x). */
export const PAINTER_URL = '/painter/';

/** The menu bar's Painter button: shown when the server says Painter is open to this account. */
export function showPainterButton(access: { painter?: boolean }): boolean {
  return access.painter === true;
}

/** The rows Painter opens from its address (its `?open=`, kichi.js `openFromAddress`). */
export type PainterRowType = 'core-world.tileset' | 'core-world.object-set';

/** Painter's address opened on one row: /painter/?open=core-world.tileset:meadow (p34). */
export function painterOpenUrl(type: PainterRowType, key: string): string {
  return `${PAINTER_URL}?open=${type}:${encodeURIComponent(key)}`;
}

/** Edit in Painter: the row in Painter, in a new tab (as the menu bar's Painter button). */
export function openInPainter(type: PainterRowType, key: string): void {
  window.open(painterOpenUrl(type, key), '_blank', 'noopener');
}

/** What Painter saved, as it tells the editor's tabs. */
export interface PainterSaved {
  contentType: string;
  key: string;
  revision: number;
}

/** Painter's own "content-saved" message, read; anything else is null. */
export function painterSaved(data: unknown): PainterSaved | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'content-saved' || d.from !== 'painter') return null;
  if (typeof d.contentType !== 'string' || d.contentType === '') return null;
  if (typeof d.key !== 'string' || typeof d.revision !== 'number') return null;
  return { contentType: d.contentType, key: d.key, revision: d.revision };
}

/**
 * Hears Painter's tab (R3): its saves arrive on the `kichicreator` channel. The listener is
 * called for each save of the types asked (`'*'`: every type). Returns the function that stops
 * listening. Where the browser has no BroadcastChannel it hears nothing, and never throws.
 */
export function onPainterSaved(
  types: readonly string[] | '*',
  listener: (saved: PainterSaved) => void,
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel('kichicreator');
  channel.onmessage = (e: MessageEvent) => {
    const saved = painterSaved(e.data);
    if (saved && (types === '*' || types.includes(saved.contentType))) listener(saved);
  };
  return () => channel.close();
}

/**
 * A list that reads its rows again when Painter saves one of `types` (R3): listening from when
 * the component mounts until it unmounts, always calling the newest `reload`.
 */
export function usePainterSaved(
  types: readonly string[] | '*',
  reload: (saved: PainterSaved) => void,
): void {
  const latest = useRef(reload);
  latest.current = reload;
  const key = types === '*' ? '*' : types.join(',');
  useEffect(
    () => onPainterSaved(types, (saved) => latest.current(saved)),
    // The types are listed by value: a new array of the same types keeps the channel.
    [key],
  );
}
