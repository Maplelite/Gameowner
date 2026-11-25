import { useCallback, useEffect, useState } from 'react';
import { ApiError, editorApi, errorText } from './api.js';
import { KeptCopies, keptCopies } from './items/KeptCopies.js';
import type { CopiesEntry } from './items/copies.js';

interface Issue {
  severity: 'error' | 'warning';
  contentType?: string;
  key?: string;
  message: string;
}
interface Change {
  contentType: string;
  change: 'added' | 'changed' | 'removed';
}

/** Counts of changes per content type, as short lines. */
function counts(changes: Change[]): string[] {
  const by = new Map<string, number>();
  for (const c of changes) by.set(c.contentType, (by.get(c.contentType) ?? 0) + 1);
  return [...by.entries()].map(([type, n]) => `${type}: ${n}`);
}

/**
 * "Publish to live game" in the top bar: for quick fixes to a running game. Validates,
 * shows what changes, publishes, and offers to undo through the existing rollback.
 */
export function TopPublish({
  canPublish,
  refreshKey,
}: {
  canPublish: boolean;
  refreshKey: unknown;
}) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [open, setOpen] = useState<{ issues: Issue[]; unsaved: boolean } | null>(null);
  const [announce, setAnnounce] = useState('');
  /** Items whose held copies keep what this publish changes (E22a). */
  const [kept, setKept] = useState<CopiesEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    kind: 'ok' | 'error';
    text: string;
    undo?: number;
  } | null>(null);

  const refresh = useCallback(
    () =>
      editorApi
        .get<{ changes: Change[] }>('/diff')
        .then((d) => setChanges(d.changes))
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    void refresh();
    // Every 30 s: the server shares one answer for a minute (21 November).
    const t = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(t);
  }, [refresh, refreshKey]);

  const start = async () => {
    setResult(null);
    setBusy(true);
    try {
      await refresh();
      const [r, k] = await Promise.all([
        editorApi.post<{ issues: Issue[] }>('/validate'),
        keptCopies(),
      ]);
      setKept(k);
      setOpen({
        issues: r.issues,
        // The open screen (map editor, object creator) says when it has changes not yet saved.
        unsaved: document.querySelector('[data-unsaved="true"]') !== null,
      });
    } catch (err) {
      setResult({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const errors = open?.issues.filter((i) => i.severity === 'error') ?? [];

  const publish = async () => {
    setBusy(true);
    try {
      const before = await editorApi.get<{ active: number }>('/versions');
      const r = await editorApi.post<{ versionId: number }>('/publish', {
        note: 'Quick publish from the top bar',
        announce,
      });
      setOpen(null);
      setAnnounce('');
      setResult({
        kind: 'ok',
        text: `Published: players see it now (version ${r.versionId})`,
        undo: before.active > 0 ? before.active : undefined,
      });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_content') {
        setOpen({ issues: (err.body.issues as Issue[]) ?? [], unsaved: open?.unsaved ?? false });
      } else {
        setOpen(null);
        setResult({ kind: 'error', text: errorText(err) });
      }
    } finally {
      setBusy(false);
    }
  };

  const undoPublish = async (version: number) => {
    if (!window.confirm(`Undo this publish and go back to version ${version}?`)) return;
    setBusy(true);
    try {
      await editorApi.post('/rollback', { versionId: version });
      setResult({ kind: 'ok', text: `Undone: version ${version} is live again.` });
      await refresh();
    } catch (err) {
      setResult({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!canPublish) return null;
  const nothing = changes.length === 0;
  return (
    <>
      <button
        type="button"
        className="primary"
        disabled={busy || nothing}
        title={
          nothing
            ? 'Nothing to publish: the drafts match the live game.'
            : 'Publish to the live game'
        }
        onClick={() => void start()}
      >
        Publish to live game
      </button>
      {result && (
        <span role={result.kind === 'error' ? 'alert' : 'status'} className={result.kind}>
          {result.text}{' '}
          {result.undo !== undefined && (
            <button type="button" disabled={busy} onClick={() => void undoPublish(result.undo!)}>
              Undo this publish
            </button>
          )}
        </span>
      )}
      {open && (
        <div className="top-publish-confirm" role="dialog" aria-label="Publish to live game">
          <h3>Publish to the live game?</h3>
          {errors.length > 0 ? (
            <>
              <p className="error">Fix these first. Nothing was published.</p>
              <ul className="issues">
                {errors.slice(0, 10).map((i, n) => (
                  <li key={n} className="error">
                    {i.contentType ?? ''} {i.key ?? ''}: {i.message}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p>Players online see the change right away.</p>
              <ul>
                {counts(changes).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              {/* Five lines at most, in a box that scrolls past a third of the screen, so
                  Confirm and Cancel stay on a phone (E22a review). */}
              <div style={{ maxHeight: '30vh', overflowY: 'auto' }}>
                <KeptCopies entries={kept} limit={5} />
              </div>
              {open.unsaved && (
                <p className="notice">
                  This screen has changes you have not saved. They are not published.
                </p>
              )}
              <label>
                Message to players (optional)
                <input
                  value={announce}
                  maxLength={500}
                  placeholder="Quick fix: the bridge is open again"
                  onChange={(e) => setAnnounce(e.target.value)}
                />
              </label>
            </>
          )}
          <p>
            {errors.length === 0 && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void publish()}
              >
                Confirm publish
              </button>
            )}{' '}
            <button type="button" onClick={() => setOpen(null)}>
              {errors.length > 0 ? 'Close' : 'Cancel'}
            </button>
          </p>
        </div>
      )}
    </>
  );
}
