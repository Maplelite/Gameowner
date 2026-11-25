import { useEffect, useState } from 'react';

/**
 * A form with edits that are not saved yet says so with this hook (B3.10c): the mark is
 * `data-unsaved="true"` on the page root, which the publish panel reads. (A newer build never
 * reloads an open editor by itself, marked or not: the bar asks, `pwa/updates.ts`.)
 */
const holders = new Set<symbol>();

function refresh(): void {
  const root = document.documentElement;
  if (holders.size > 0) root.setAttribute('data-unsaved', 'true');
  else root.removeAttribute('data-unsaved');
}

export function useUnsaved(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return undefined;
    const id = Symbol('unsaved');
    holders.add(id);
    refresh();
    return () => {
      holders.delete(id);
      refresh();
    };
  }, [dirty]);
}

/**
 * For a form that keeps its draft in its own state: the draft differing from the row as
 * loaded or last saved counts as unsaved. Returns the function to call with the saved row
 * when a save goes through. `extra` is draft state kept outside the row (typed text).
 */
export function useDraftUnsaved(row: unknown, extra: unknown = null): (saved: unknown) => void {
  const now = JSON.stringify([row, extra]);
  const [baseline, setBaseline] = useState(now);
  useUnsaved(now !== baseline);
  return (saved) => setBaseline(JSON.stringify([saved, extra]));
}
