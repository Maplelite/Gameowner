import { parseMobLook, type MobLook } from '@mmorpg/shared';

/**
 * The saved looks of the paperdoll module (B4.6b): key to the typed code each stands for.
 * An NPC's, event's or monster's look text `look:<key>` is resolved here by the client, so
 * the server sends the text as written (npcs and mobs never ask paperdoll) and the client
 * draws it exactly as the code typed in. Loaded when a world loads, and again whenever the
 * server says it is on new content (a look published while a player is signed in shows at
 * once); a test play loads the drafts, as the test play runs on them.
 */
let codes = new Map<string, string>();
/** The content version the looks are of (0 when not known). */
let loadedOn = 0;
/** Counts every change of the looks, so what was parsed from the old ones is parsed again. */
let generation = 0;

function replace(looks: Record<string, string>, version: number): void {
  codes = new Map(Object.entries(looks));
  loadedOn = version;
  generation++;
}

/**
 * Loads the saved looks (the drafts, for a test play). True when they were read, so what was
 * parsed with the old ones should be read again.
 */
export async function loadSavedLooks(drafts = false): Promise<boolean> {
  try {
    const res = await fetch(`/api/paperdoll/looks${drafts ? '?drafts=1' : ''}`);
    if (!res.ok) return false;
    const body = (await res.json()) as { looks?: Record<string, string>; version?: number };
    replace(body.looks ?? {}, body.version ?? 0);
    return true;
  } catch {
    // Without paperdoll or the network, saved looks draw a stand-in.
    return false;
  }
}

/** The content version the saved looks on hand are of (0: not known). */
export const savedLooksVersion = (): number => loadedOn;

/** Changes whenever the saved looks do. */
export const savedLooksGeneration = (): number => generation;

/** Replaces the saved looks (tests). */
export function setSavedLooks(looks: Record<string, string>, version = 0): void {
  replace(looks, version);
}

/** Reads a look text, resolving `look:<key>`; a look nothing can read is `none`. */
export function readLook(text: string): MobLook {
  const parsed = parseMobLook(text, (key) => codes.get(key));
  return 'look' in parsed ? parsed.look : { kind: 'none' };
}

/** Whether a look text names a saved look. */
export const namesSavedLook = (text: string): boolean => text.startsWith('look:');
