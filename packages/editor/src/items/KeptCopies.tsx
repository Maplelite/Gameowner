import { fetchChangedCopies, publishLine, type CopiesEntry } from './copies.js';

/**
 * At publish (E22a): the items whose copies players hold keep what this publish changes (their
 * stats, grade, expiry time or binding), one line each. Nothing when there are none, or when
 * they could not be counted.
 */
export function KeptCopies({
  entries,
  limit,
}: {
  entries: CopiesEntry[] | null;
  /** At most this many lines (the top bar's dialog, which must fit a phone); the rest are counted. */
  limit?: number;
}) {
  if (!entries || entries.length === 0) return null;
  const shown = limit === undefined ? entries : entries.slice(0, limit);
  const more = entries.length - shown.length;
  return (
    <div className="notice">
      <p>Copies players already hold keep what they were made with:</p>
      <ul aria-label="Copies players hold">
        {shown.map((e) => (
          <li key={e.item}>{publishLine(e)}</li>
        ))}
      </ul>
      {more > 0 && <p>and {more} more (see the Publish section)</p>}
    </div>
  );
}

/** The list for KeptCopies; empty when it cannot be had (no inventory module, or no right). */
export async function keptCopies(): Promise<CopiesEntry[]> {
  return fetchChangedCopies().catch(() => []);
}
