import { useEffect, useState } from 'react';
import { editorApi, errorText } from './api.js';

export interface Use {
  type: string;
  key: string;
  path: string;
  label: string;
}

export interface Usage {
  uses: Use[];
  live: Use[];
}

export const usageOf = (type: string, key: string) =>
  editorApi.get<Usage>(`/usage/${encodeURIComponent(type)}/${encodeURIComponent(key)}`);

/** Uses grouped by type, so a map's many layers read as one line. */
function byType(uses: Use[]): [string, Use[]][] {
  const out = new Map<string, Use[]>();
  for (const u of uses) out.set(u.type, [...(out.get(u.type) ?? []), u]);
  return [...out.entries()];
}

function UseList({ uses, onOpen }: { uses: Use[]; onOpen?(type: string, key: string): void }) {
  return (
    <ul className="uses">
      {byType(uses).map(([type, list]) => (
        <li key={type}>
          <b>{type}</b> ({list.length}):{' '}
          {list.slice(0, 50).map((u, i) => (
            <span key={`${u.key}|${u.path}`}>
              {i > 0 && ', '}
              {onOpen ? (
                <button type="button" className="link" onClick={() => onOpen(u.type, u.key)}>
                  {u.key}
                </button>
              ) : (
                u.key
              )}{' '}
              <span className="muted">
                {u.label && `${u.label} · `}
                {u.path}
              </span>
            </span>
          ))}
          {list.length > 50 && <span className="muted"> and {list.length - 50} more</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Where is this used" (B4.2b): every row that names this one, by the fields that name it,
 * from the drafts; rows that name it only in the live version are listed apart.
 */
export function UsedBy({
  type,
  rowKey,
  onOpen,
}: {
  type: string;
  rowKey: string;
  onOpen?(type: string, key: string): void;
}) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    usageOf(type, rowKey)
      .then(setUsage)
      .catch((err: unknown) => setError(errorText(err)));
  }, [type, rowKey]);

  if (error) return <p className="error">{error}</p>;
  if (!usage) return <p className="muted">Looking for uses…</p>;
  return (
    <section className="used-by" aria-label="Used by">
      <h3>Used by</h3>
      {usage.uses.length === 0 ? (
        <p className="muted">No row names this one.</p>
      ) : (
        <UseList uses={usage.uses} onOpen={onOpen} />
      )}
      {usage.live.length > 0 && (
        <>
          <p className="muted">Only in the live version (until the next publish):</p>
          <UseList uses={usage.live} />
        </>
      )}
    </section>
  );
}
