import { useEffect, useState } from 'react';

/**
 * The editor's toolbar at every width (E21b): four bands, each holding more of the sections in
 * the bar; what does not fit sits in the toolbar's More menu. The widths are the CSS's own
 * (styles.css: the menu bar's 760, and the toolbar's 1000 and 1200), so the two never disagree.
 */
export type Band = 'phone' | 'tablet' | 'laptop' | 'wide';

const ORDER: readonly Band[] = ['phone', 'tablet', 'laptop', 'wide'];

/** Where each band starts, in CSS pixels. */
export const BAND_FROM = { tablet: 760, laptop: 1000, wide: 1200 } as const;

/** The band of a window `width` CSS pixels wide. */
export function bandOf(width: number): Band {
  if (width < BAND_FROM.tablet) return 'phone';
  if (width < BAND_FROM.laptop) return 'tablet';
  if (width < BAND_FROM.wide) return 'laptop';
  return 'wide';
}

/**
 * The narrowest band each control is in the bar from: Maps and the Database always; the
 * world's and the art's sections from a tablet; Warnings and Publish from a laptop; the
 * server's and the account's, and Open the game, on a wide screen only.
 */
export const SHOWN_FROM: Readonly<Record<string, Band>> = {
  maps: 'phone',
  database: 'phone',
  events: 'tablet',
  assets: 'tablet',
  objects: 'tablet',
  sprites: 'tablet',
  warnings: 'laptop',
  publish: 'laptop',
  transfer: 'wide',
  settings: 'wide',
  'two-step': 'wide',
  play: 'wide',
};

/** Whether a control is in the bar at a band (any id not listed: on a wide screen only). */
export function inBar(id: string, band: Band): boolean {
  return ORDER.indexOf(band) >= ORDER.indexOf(SHOWN_FROM[id] ?? 'wide');
}

/**
 * The toolbar's groups split at a band: `bar` the controls in the bar, `more` the others, each
 * the same groups in the same order, with the groups left empty dropped.
 */
export function splitGroups<T extends { id: string }>(
  groups: readonly (readonly T[])[],
  band: Band,
): { bar: T[][]; more: T[][] } {
  const keep = (want: boolean) =>
    groups.map((g) => g.filter((c) => inBar(c.id, band) === want)).filter((g) => g.length > 0);
  return { bar: keep(true), more: keep(false) };
}

/** The media queries of the bands, the CSS's numbers. */
const QUERIES = [BAND_FROM.tablet, BAND_FROM.laptop, BAND_FROM.wide].map(
  (w) => `(min-width: ${w}px)`,
);

/** The band from the window's media queries, at the first render and on every change. */
function bandNow(): Band {
  if (typeof window === 'undefined' || !window.matchMedia) return 'wide';
  const on = QUERIES.filter((q) => window.matchMedia(q).matches).length;
  return ORDER[on]!;
}

/** The band the window is in now, following it as the window changes width. */
export function useBand(): Band {
  const [band, setBand] = useState<Band>(bandNow);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const lists = QUERIES.map((q) => window.matchMedia(q));
    const update = () => setBand(bandNow());
    for (const l of lists) l.addEventListener('change', update);
    update();
    return () => {
      for (const l of lists) l.removeEventListener('change', update);
    };
  }, []);
  return band;
}
