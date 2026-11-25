/**
 * The note of the version an update of the opening publishes (E12), written by the opening
 * module and read by the editor, so the two cannot drift apart. The version is signed by the
 * author 'seed'.
 */
export const UPDATE_AUTHOR = 'seed';

/** "Update: published 3 rows of the opening (new parts: tidewick)". */
export function updateNote(rows: number, newParts: readonly string[] = []): string {
  const detail = newParts.length > 0 ? ` (new parts: ${newParts.join(', ')})` : '';
  return `Update: published ${rows} ${rows === 1 ? 'row' : 'rows'} of the opening${detail}`;
}

/** The note of a game's first publish by the seed: all of its drafts went live. */
export function firstPublishNote(parts: readonly string[]): string {
  return `Starter content plus the opening (${parts.join(', ')})`;
}

/** How many rows an update published, or undefined for any other version. */
export function parseUpdateNote(v: { author: string; note: string }): number | undefined {
  if (v.author !== UPDATE_AUTHOR) return undefined;
  const found = /^Update: published (\d+) rows? of the opening/.exec(v.note);
  return found ? Number(found[1]) : undefined;
}
