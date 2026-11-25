import { call } from '../api.js';

/**
 * Copies that keep what they were made with (E22a): each copy of an item keeps the stats,
 * grade, expiry time (after a time) and binding it was made with, so an edit to those reaches
 * only copies made after a publish. The inventory module counts the copies players hold.
 */

export type KeptGroup = 'stats' | 'grade' | 'expiry' | 'binding';

export interface CopiesEntry {
  item: number;
  name: string;
  copies: number;
  holders: number;
  changed: KeptGroup[];
}

/** The copies of the items asked, in that order (the routes are inventory's, not the editor's). */
export async function fetchCopies(items: number[]): Promise<CopiesEntry[]> {
  const res = await call<{ items: CopiesEntry[] }>(
    'GET',
    `/inventory/copies?items=${items.join(',')}`,
  );
  return res.items;
}

/** Every item whose draft changes what the copies held keep, with copies held. */
export async function fetchChangedCopies(): Promise<CopiesEntry[]> {
  return (await call<{ items: CopiesEntry[] }>('GET', '/inventory/copies/changed')).items;
}

/** "1 copy", "3 copies". */
export function copiesText(n: number): string {
  return n === 1 ? '1 copy' : `${n} copies`;
}

const WORDS: Record<KeptGroup, string> = {
  stats: 'stats',
  grade: 'grade',
  expiry: 'expiry time',
  binding: 'binding',
};

/** "stats", "stats and grade", "stats, grade, expiry time and binding". */
export function keptWords(groups: KeptGroup[]): string {
  const words = groups.map((g) => WORDS[g]);
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** After a save: what the copies held keep, or nothing when none are held or nothing kept changed. */
export function savedNotice(entry: CopiesEntry): string {
  if (entry.copies === 0 || entry.changed.length === 0) return '';
  const keep = entry.copies === 1 ? 'which keeps its' : 'which keep their';
  return `Players hold ${copiesText(entry.copies)} of this item, ${keep} ${keptWords(entry.changed)}: only copies made after you publish get the new ones.`;
}

/** At publish: "Short Sword (#12): 2 copies keep their stats and grade." */
export function publishLine(entry: CopiesEntry): string {
  const keep = entry.copies === 1 ? 'keeps its' : 'keep their';
  return `${entry.name} (#${entry.item}): ${copiesText(entry.copies)} ${keep} ${keptWords(entry.changed)}.`;
}
