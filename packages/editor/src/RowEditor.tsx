import { useEffect, useState } from 'react';
import type { FieldSpec } from '@mmorpg/module-editor';
import { ApiError, editorApi, errorText, when } from './api.js';
import { Field, initialValue } from './SchemaForm.js';
import { useUnsaved } from './ui/unsaved.js';
import { UsedBy, usageOf, type Usage } from './UsedBy.js';

export interface TypeSchema {
  id: string;
  key: string;
  leased: boolean;
  schema: Extract<FieldSpec, { kind: 'object' }>;
}

type Row = Record<string, unknown>;

interface Conflict {
  yours: unknown;
  theirs: { row: Row; revision: number } | null;
  changedBy: { author: string; action: string; at: string } | null;
}

interface AuditEntry {
  id: number;
  action: string;
  author: string;
  revision: number | null;
  at: string;
}

const path = (type: string, key: string) =>
  `/content/${encodeURIComponent(type)}/${encodeURIComponent(key)}`;

/**
 * One row in a form generated from its type's schema (design 21). Saves name the revision
 * the row was read at; a conflict shows both versions. Leased rows (maps) offer to take the
 * edit lock.
 */
export function RowEditor({
  type,
  rowKey,
  onChanged,
  onOpen,
}: {
  type: TypeSchema;
  /** null for a new row. */
  rowKey: string | null;
  onChanged(key: string | null): void;
  /** Opens another row, from the "used by" list. */
  onOpen?(type: string, key: string): void;
}) {
  const [initial] = useState(() => initialValue(type.schema) as Row);
  const [value, setValue] = useState<Row>(initial);
  const [revision, setRevision] = useState(0);
  /** The row as loaded or last saved: a form that differs from it has unsaved edits. */
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  useUnsaved(JSON.stringify(value) !== baseline);
  const [loaded, setLoaded] = useState(rowKey === null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [issues, setIssues] = useState<{ path: string; message: string }[]>([]);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [lockNeeded, setLockNeeded] = useState<string | null>(null);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Rows that still name this one, shown before a delete. */
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);

  const loadHistory = async (key: string) => {
    const q = new URLSearchParams({ type: type.id, key, limit: '10' });
    const res = await editorApi.get<{ entries: AuditEntry[] }>(`/audit?${q}`);
    setHistory(res.entries);
  };

  useEffect(() => {
    if (rowKey === null) return;
    let live = true;
    void (async () => {
      try {
        const res = await editorApi.get<{ row: Row | null; revision: number }>(
          path(type.id, rowKey),
        );
        if (!live) return;
        if (res.row) {
          setValue(res.row);
          setBaseline(JSON.stringify(res.row));
        }
        setRevision(res.revision);
        setLoaded(true);
        await loadHistory(rowKey);
      } catch (err) {
        if (live) setMessage({ kind: 'error', text: errorText(err) });
      }
    })();
    return () => {
      live = false;
    };
    // The editor is keyed by type and row, so these never change while mounted.
  }, []);

  const key = String(value[type.key] ?? '');

  const save = async (atRevision = revision) => {
    setBusy(true);
    setMessage(null);
    setIssues([]);
    setConflict(null);
    setLockNeeded(null);
    try {
      const saved = await editorApi.put<{ row: Row; revision: number }>(path(type.id, key), {
        row: value,
        revision: atRevision,
      });
      setValue(saved.row);
      setBaseline(JSON.stringify(saved.row));
      setRevision(saved.revision);
      setMessage({ kind: 'ok', text: `Saved (revision ${saved.revision}).` });
      await loadHistory(key);
      onChanged(key);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict')
        setConflict(err.body as unknown as Conflict);
      else if (err instanceof ApiError && err.code === 'lease_required') {
        setLockNeeded(String(err.body.resource));
      } else if (err instanceof ApiError && err.code === 'leased') {
        const lease = (err.body.lease ?? {}) as {
          holderName?: string;
          resource?: string;
          expiresAt?: string;
        };
        setMessage({
          kind: 'error',
          text: `${lease.holderName ?? 'Someone'} is editing ${String(err.body.resource ?? lease.resource ?? 'this')} until ${when(lease.expiresAt)}.`,
        });
      } else if (err instanceof ApiError && err.code === 'invalid') {
        setIssues((err.body.issues as { path: string; message: string }[]) ?? []);
        setMessage({ kind: 'error', text: err.message });
      } else setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const takeLock = async () => {
    if (!lockNeeded) return;
    try {
      await editorApi.post('/leases', { resource: lockNeeded });
      await save();
    } catch (err) {
      const lease =
        err instanceof ApiError
          ? (err.body.lease as { holderName?: string } | undefined)
          : undefined;
      setMessage({
        kind: 'error',
        text: lease?.holderName ? `${lease.holderName} is editing this.` : errorText(err),
      });
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await editorApi.del(`${path(type.id, key)}?revision=${revision}`);
      onChanged(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict')
        setConflict(err.body as unknown as Conflict);
      else setMessage({ kind: 'error', text: errorText(err) });
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <p className="muted">{message?.text ?? 'Loading…'}</p>;

  return (
    <form
      className="row-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <header className="row-head">
        <h2>{rowKey === null ? `New ${type.id}` : `${type.id} ${rowKey}`}</h2>
        <span className="muted">{revision ? `revision ${revision}` : 'not saved yet'}</span>
      </header>

      {Object.entries(type.schema.fields).map(([name, spec]) => (
        <Field
          key={name}
          name={name}
          path={name}
          spec={spec}
          value={value[name]}
          // A saved row's key is its identity; a new key is a new row.
          readOnly={rowKey !== null && name === type.key}
          onChange={(v) => setValue({ ...value, [name]: v })}
        />
      ))}

      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i, n) => (
            <li key={n}>
              <b>{i.path || 'row'}</b>: {i.message}
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
          {message.text}
        </p>
      )}
      {lockNeeded && (
        <p className="notice" role="alert">
          Editing this needs the edit lock on <code>{lockNeeded}</code>.{' '}
          <button type="button" onClick={() => void takeLock()}>
            Take the lock and save
          </button>
        </p>
      )}
      {conflict && (
        <ConflictView
          conflict={conflict}
          onUseTheirs={() => {
            if (conflict.theirs) {
              setValue(conflict.theirs.row);
              setBaseline(JSON.stringify(conflict.theirs.row));
              setRevision(conflict.theirs.revision);
            }
            setConflict(null);
          }}
          onKeepMine={() => void save(conflict.theirs?.revision ?? 0)}
        />
      )}

      <div className="actions">
        <button type="submit" className="primary" disabled={busy || !key}>
          Save
        </button>
        {rowKey !== null &&
          (confirmDelete ? (
            <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
              Confirm delete
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(true);
                usageOf(type.id, key)
                  .then(setUsage)
                  .catch(() => setUsage(null));
              }}
            >
              Delete
            </button>
          ))}
      </div>
      {confirmDelete && usage && usage.uses.length > 0 && (
        <p className="notice" role="alert">
          {usage.uses.length === 1 ? '1 row still names' : `${usage.uses.length} rows still name`}{' '}
          this row. Deleting it leaves them naming a row that is not there; publish reports the ones
          its checks know.
        </p>
      )}

      {rowKey !== null && (
        <UsedBy key={`${rowKey}:${revision}`} type={type.id} rowKey={rowKey} onOpen={onOpen} />
      )}

      {history.length > 0 && (
        <section className="history">
          <h3>History</h3>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                {h.action}
                {h.revision ? ` r${h.revision}` : ''} by {h.author}, {when(h.at)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>
  );
}

/** Both versions of a row side by side (design 2.26.8). */
function ConflictView({
  conflict,
  onUseTheirs,
  onKeepMine,
}: {
  conflict: Conflict;
  onUseTheirs(): void;
  onKeepMine(): void;
}) {
  const by = conflict.changedBy;
  return (
    <section className="conflict" role="alert">
      <h3>Changed by someone else</h3>
      <p>
        {by
          ? `${by.author} ${by.action === 'delete' ? 'deleted' : 'saved'} this row ${when(by.at)}.`
          : ''}{' '}
        Choose which version to keep.
      </p>
      <div className="sides">
        <div>
          <h4>
            Theirs{conflict.theirs ? ` (revision ${conflict.theirs.revision})` : ' (deleted)'}
          </h4>
          <pre>{JSON.stringify(conflict.theirs?.row ?? null, null, 2)}</pre>
          <button type="button" onClick={onUseTheirs}>
            Load theirs
          </button>
        </div>
        <div>
          <h4>Yours</h4>
          <pre>{JSON.stringify(conflict.yours, null, 2)}</pre>
          <button type="button" onClick={onKeepMine}>
            Save mine over theirs
          </button>
        </div>
      </div>
    </section>
  );
}
