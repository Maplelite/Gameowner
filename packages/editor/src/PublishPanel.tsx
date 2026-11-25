import { useEffect, useState } from 'react';
import { ApiError, editorApi, errorText, updateNotice, updateRows, when } from './api.js';
import { SaveToGitHub } from './transfer/SaveToGitHub.js';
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
  key: string;
  change: 'added' | 'changed' | 'removed';
  author: string | null;
  at: string | null;
}

interface Version {
  id: number;
  createdAt: string;
  author: string;
  note: string;
}

/** Validate, see what changes, publish, and roll back (design 21: the publish panel). */
export function PublishPanel({ canSave = false }: { canSave?: boolean }) {
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [active, setActive] = useState(0);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Raised by each publish, so the save panel after it starts fresh. */
  const [published, setPublished] = useState(0);
  /** Items whose held copies keep what this publish changes (E22a). */
  const [kept, setKept] = useState<CopiesEntry[] | null>(null);

  const refresh = async () => {
    const [d, v, k] = await Promise.all([
      editorApi.get<{ changes: Change[] }>('/diff'),
      editorApi.get<{ active: number; versions: Version[] }>('/versions'),
      keptCopies(),
    ]);
    setChanges(d.changes);
    setKept(k);
    setVersions(v.versions);
    setActive(v.active);
  };

  useEffect(() => {
    refresh().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_content') {
        setIssues((err.body.issues as Issue[]) ?? []);
      }
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="publish">
      <section>
        <header className="rows-head">
          <h2>Changes since the live version</h2>
          <button type="button" disabled={busy} onClick={() => void run(async () => {})}>
            Refresh
          </button>
        </header>
        {changes.length === 0 ? (
          <p className="muted">Nothing to publish: the drafts match the live version.</p>
        ) : (
          <table className="changes">
            <thead>
              <tr>
                <th>Type</th>
                <th>Key</th>
                <th>Change</th>
                <th>By</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((c) => (
                <tr key={`${c.contentType}:${c.key}`}>
                  <td>{c.contentType}</td>
                  <td>{c.key}</td>
                  <td>
                    <span className={`status ${c.change}`}>{c.change}</span>
                  </td>
                  <td>{c.author ?? ''}</td>
                  <td>{when(c.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <KeptCopies entries={kept} />
      </section>

      <section>
        <header className="rows-head">
          <h2>Validation</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await editorApi.post<{ ok: boolean; issues: Issue[] }>('/validate');
                setIssues(r.issues);
              })
            }
          >
            Validate
          </button>
        </header>
        {issues === null ? (
          <p className="muted">Validate to check every reference, formula and rule.</p>
        ) : issues.length === 0 ? (
          <p className="ok">No problems found.</p>
        ) : (
          <ul className="issues">
            {issues.map((i, n) => (
              <li key={n} className={i.severity}>
                <b>{i.severity}</b> {i.contentType ?? ''} {i.key ?? ''}: {i.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Publish</h2>
        <div className="publish-form">
          <input
            aria-label="Publish note"
            placeholder="What changed (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await editorApi.post<{ versionId: number; issues: Issue[] }>('/publish', {
                  note,
                });
                setIssues(r.issues);
                setNote('');
                setPublished((n) => n + 1);
                setMessage({
                  kind: 'ok',
                  text: `Published version ${r.versionId}. Published: players see it now.`,
                });
              })
            }
          >
            Publish
          </button>
        </div>
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
            {message.text}
          </p>
        )}
      </section>

      {canSave && (
        <SaveToGitHub
          refreshKey={published}
          {...(published > 0 && {
            after: 'Published. Save the game to GitHub so the admin can review what changed.',
          })}
        />
      )}

      <section>
        <h2>Versions</h2>
        <table className="versions">
          <thead>
            <tr>
              <th>Version</th>
              <th>By</th>
              <th>Note</th>
              <th>When</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.id} data-version={v.id}>
                <td>{v.id}</td>
                <td>{v.author}</td>
                <td>
                  {v.note}
                  {updateRows(v) !== undefined && (
                    <span className="muted" data-update-rows={updateRows(v)}>
                      {' '}
                      — {updateNotice(updateRows(v)!)}
                    </span>
                  )}
                </td>
                <td>{when(v.createdAt)}</td>
                <td>
                  {v.id === active ? (
                    <span className="status live">live</span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await editorApi.post('/rollback', { versionId: v.id });
                          setMessage({ kind: 'ok', text: `Version ${v.id} is live again.` });
                        })
                      }
                    >
                      Roll back to this
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
