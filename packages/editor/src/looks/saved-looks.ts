import { useEffect, useState } from 'react';
import { savedLookCode } from '@mmorpg/shared';
import { editorApi } from '../api.js';

/** A saved look (a `paperdoll.look` row) as the editor reads it. */
export interface SavedLook {
  key: string;
  name: string;
  body_type: string;
  layers: { layer: string; part: string; palette: string }[];
}

export const LOOK_TYPE = 'paperdoll.look';

/** The typed code a saved look stands for. */
export const codeOf = (look: Pick<SavedLook, 'body_type' | 'layers'>): string =>
  savedLookCode(look.body_type, look.layers);

let current: Map<string, SavedLook> = new Map();
let asked = false;
const listeners = new Set<() => void>();

/** Reads the saved looks (the editor sees drafts) and tells everything that shows one. */
export async function refreshSavedLooks(): Promise<void> {
  try {
    const res = await editorApi.get<{ rows: { key: string; row: SavedLook }[] }>(
      `/content/${LOOK_TYPE}`,
    );
    current = new Map(res.rows.map((r) => [r.key, r.row]));
  } catch {
    // The paperdoll module is off, or the editor is signed out: no saved looks.
  }
  asked = true;
  for (const l of listeners) l();
}

/** The saved looks, kept up to date as they change anywhere in the editor. */
export function useSavedLooks(): ReadonlyMap<string, SavedLook> {
  const [, setN] = useState(0);
  useEffect(() => {
    const l = () => setN((n) => n + 1);
    listeners.add(l);
    if (!asked) void refreshSavedLooks();
    return () => void listeners.delete(l);
  }, []);
  return current;
}

/** What a look text resolves through in pictures and previews: `look:<key>` to its code. */
export const resolverOf =
  (saved: ReadonlyMap<string, SavedLook>) =>
  (key: string): string | undefined => {
    const look = saved.get(key);
    return look ? codeOf(look) : undefined;
  };
