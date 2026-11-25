import { useEffect, useRef, useState } from 'react';
import { editorApi, errorText } from './api.js';
import { usePainterSaved } from './painter.js';
import { RowEditor, type TypeSchema } from './RowEditor.js';
import { TypeList } from './TypeList.js';
import { Split } from './ui/Split.js';
import { EDITOR_SIZE, NAV_SIZE } from './ui/sizes.js';

interface RowSummary {
  key: string;
  row: Record<string, unknown>;
  revision: number;
  status: 'added' | 'changed' | 'same';
}

/** A short label for a row: its name or title when it has one. */
function labelOf(row: Record<string, unknown>): string {
  for (const f of ['name', 'title', 'label']) {
    if (typeof row[f] === 'string' && row[f]) return row[f] as string;
  }
  return '';
}

/** Every content type, its draft rows, and the row being edited. */
/** A row to open on arrival (the warnings panel's Open); `n` makes a repeat open again. */
export interface OpenRow {
  type: string;
  key: string;
  n: number;
}

/** A kind shown in a Database tab of its own: the content type and its name for people. */
export interface Kind {
  id: string;
  label: string;
}

/**
 * The rows of content types: every type, or (with `kinds`) only a Database tab's own kinds,
 * listed by their names for people (owner, 19 November: every option where it should be).
 */
export function ContentBrowser({
  start,
  kinds,
}: { start?: OpenRow | null; kinds?: readonly Kind[] } = {}) {
  const [typeId, setTypeId] = useState<string | null>(null);
  const [schema, setSchema] = useState<TypeSchema | null>(null);
  const [rows, setRows] = useState<RowSummary[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  /** The row open in the form; '' is a new row. */
  const [open, setOpen] = useState<string | null>(null);
  /** Bumped when the designer picks a row, so the form reloads; a save keeps it. */
  const [pick, setPick] = useState(0);
  const choose = (key: string | null) => {
    setOpen(key);
    setPick((n) => n + 1);
  };
  const [error, setError] = useState<string | null>(null);

  /**
   * Each reading of the rows is numbered and only the latest is shown: a reload Painter's save
   * asked for, answered after another type was picked, never puts its rows under that type.
   */
  const reading = useRef(0);
  const loadRows = async (id: string) => {
    const n = ++reading.current;
    const r = await editorApi.get<{ rows: RowSummary[]; removed: string[] }>(
      `/content/${encodeURIComponent(id)}`,
    );
    if (n !== reading.current) return;
    setRows(r.rows);
    setRemoved(r.removed);
  };

  // A row Painter saved of the type shown appears at once (p34); an open row keeps what was typed.
  usePainterSaved('*', (saved) => {
    if (typeId && saved.contentType === typeId) {
      loadRows(typeId).catch((err: unknown) => setError(errorText(err)));
    }
  });

  const openType = async (id: string, row: string | null = null) => {
    setTypeId(id);
    choose(null);
    setSchema(null);
    setError(null);
    try {
      const [s] = await Promise.all([
        editorApi.get<TypeSchema>(`/types/${encodeURIComponent(id)}/schema`),
        loadRows(id),
      ]);
      setSchema(s);
      if (row !== null) choose(row);
    } catch (err) {
      setError(errorText(err));
    }
  };

  useEffect(() => {
    if (start) void openType(start.type, start.key);
  }, [start?.n]);

  return (
    <Split id="content.types" label="type list" className="browser" size={NAV_SIZE}>
      {kinds ? (
        <nav className="kind-list" aria-label="Kinds">
          {kinds.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-current={typeId === k.id}
              onClick={() => void openType(k.id)}
            >
              {k.label}
            </button>
          ))}
        </nav>
      ) : (
        <TypeList selected={typeId} onPick={(id) => void openType(id)} onError={setError} />
      )}
      <Split id="content.editor" label="row editor" side="end" size={EDITOR_SIZE}>
        <section className="rows" aria-label="Rows">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {!typeId && (
            <p className="muted">
              {kinds ? 'Choose a kind on the left.' : 'Choose a content type.'}
            </p>
          )}
          {typeId && schema && (
            <>
              <header className="rows-head">
                <h2>{kinds?.find((k) => k.id === typeId)?.label ?? typeId}</h2>
                <button type="button" className="primary" onClick={() => choose('')}>
                  New row
                </button>
              </header>
              <table>
                <thead>
                  <tr>
                    <th>{schema.key}</th>
                    <th>Name</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.key}
                      className={r.key === open ? 'selected' : ''}
                      data-key={r.key}
                      onClick={() => choose(r.key)}
                    >
                      <td>
                        <button type="button" className="link" onClick={() => choose(r.key)}>
                          {r.key}
                        </button>
                      </td>
                      <td>{labelOf(r.row)}</td>
                      <td>
                        {r.status !== 'same' && (
                          <span className={`status ${r.status}`}>{r.status}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {removed.map((key) => (
                    <tr key={`removed-${key}`} className="removed">
                      <td>{key}</td>
                      <td />
                      <td>
                        <span className="status removed">removed</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && removed.length === 0 && <p className="muted">No rows yet.</p>}
            </>
          )}
        </section>

        <section className="editor-pane" aria-label="Row">
          {schema && open !== null && (
            <RowEditor
              key={`${schema.id}:${pick}`}
              type={schema}
              rowKey={open === '' ? null : open}
              onChanged={(key) => {
                void loadRows(schema.id);
                setOpen(key);
              }}
              onOpen={(type, key) => void openType(type, key)}
            />
          )}
        </section>
      </Split>
    </Split>
  );
}
