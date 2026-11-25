import { useEffect, useMemo, useState } from 'react';
import { Split } from '../ui/Split.js';
import { NAV_SIZE } from '../ui/sizes.js';
import { editorApi, errorText } from '../api.js';
import { TypeList, type TypeInfo } from '../TypeList.js';
import { UsedBy, usageOf, type Usage } from '../UsedBy.js';
import {
  blankRow,
  fillDown,
  fromAbove,
  gridOf,
  isDirty,
  isWide,
  matches,
  placeholderOf,
  setCell,
  sheetOf,
  type GridRow,
  type SheetView,
} from './grid.js';
import { ImportPanel, reportOf, takeLocks } from './ImportPanel.js';
import { REFUSED, ReportView, statusText, type BulkReport, type RowReport } from './Report.js';
import { TemplatePanel } from './TemplatePanel.js';
import { useUnsaved } from '../ui/unsaved.js';

/** Rows shown at once; more come with "Show more", so a big type stays quick. */
const PAGE = 200;

/** Whether an issue's path is this column's field or inside it. */
const hits = (issuePath: string, column: string) =>
  issuePath === column || issuePath.startsWith(`${column}.`);

/**
 * One type as a spreadsheet (B4.2b): a column per field, a row per draft row, cells edited as
 * text and saved together. Saving checks every changed row first and writes them all as
 * drafts, or none; the Publish tab makes them live.
 */
function SheetPane({
  type,
  types,
  canEdit,
  pick,
  onOpen,
  onPublish,
}: {
  type: string;
  types: string[];
  canEdit: boolean;
  /** A row to show alone, opened from another sheet's "used by" list. */
  pick: string | null;
  onOpen(type: string, key: string): void;
  onPublish(): void;
}) {
  const [view, setView] = useState<SheetView | null>(null);
  const [rows, setRows] = useState<GridRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [search, setSearch] = useState('');
  const [only, setOnly] = useState<string | null>(pick);
  const [limit, setLimit] = useState(PAGE);
  const [focus, setFocus] = useState<{ id: string; column: number } | null>(null);
  /** The last check or save, by grid row. */
  const [results, setResults] = useState<Map<string, RowReport>>(new Map());
  const [report, setReport] = useState<BulkReport | null>(null);
  const [panel, setPanel] = useState<'none' | 'import' | 'template'>('none');
  const [usedFor, setUsedFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; usage: Usage | null } | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [v, c] = await Promise.all([
      editorApi.get<SheetView>(`/sheets/${encodeURIComponent(type)}`),
      editorApi.get<{ counts: Record<string, number> }>(`/usage/${encodeURIComponent(type)}`),
    ]);
    setView(v);
    setRows(gridOf(v));
    setCounts(c.counts);
    setResults(new Map());
  };

  useEffect(() => {
    load().catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, []);

  const shown = useMemo(
    () => rows.filter((r) => (only !== null ? r.key === only : matches(r, search))),
    [rows, search, only],
  );
  const dirty = rows.filter(isDirty).length;
  useUnsaved(dirty > 0);

  if (!view) {
    return <p className={message?.kind ?? 'muted'}>{message?.text ?? 'Loading…'}</p>;
  }
  const keyAt = view.columns.findIndex((c) => c.path === view.key);

  const send = async (action: 'check' | 'import') => {
    const sheet = sheetOf(view.columns, rows);
    if (sheet.rows.length === 0) return;
    setBusy(true);
    setMessage(null);
    let answer: BulkReport | null = null;
    try {
      answer = await editorApi.post<BulkReport>(`/sheets/${encodeURIComponent(type)}/${action}`, {
        header: sheet.header,
        rows: sheet.rows,
      });
    } catch (err) {
      answer = reportOf(err);
      if (!answer) setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
    if (!answer) return;
    setReport(answer);
    if (answer.saved) {
      await load();
      setMessage({
        kind: 'ok',
        text: `Saved ${answer.summary.new + answer.summary.changed} rows as drafts.`,
      });
      return;
    }
    // The report's rows are in the order they were sent.
    setResults(new Map(answer.rows.map((r, i) => [sheet.ids[i]!, r])));
  };

  const remove = async (row: GridRow) => {
    if (row.key === null) {
      setRows(rows.filter((r) => r.id !== row.id));
      setDeleting(null);
      return;
    }
    try {
      await editorApi.del(
        `/content/${encodeURIComponent(type)}/${encodeURIComponent(row.key)}?revision=${row.revision}`,
      );
      setDeleting(null);
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    }
  };

  const ids = shown.map((r) => r.id);
  const lockNeeded = [...results.values()].some((r) => r.status === 'lease_required');

  return (
    <section className="sheet-pane" aria-label="Sheet">
      <header className="rows-head">
        <h2>{type}</h2>
        <input
          type="search"
          aria-label="Search rows"
          placeholder="Search rows"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOnly(null);
            setLimit(PAGE);
          }}
        />
        <a
          className="button"
          href={`/api/editor/sheets/${encodeURIComponent(type)}/csv`}
          download={`${type}.csv`}
        >
          Export CSV
        </a>
        <button
          type="button"
          aria-pressed={panel === 'import'}
          onClick={() => setPanel(panel === 'import' ? 'none' : 'import')}
        >
          Import
        </button>
        <button
          type="button"
          aria-pressed={panel === 'template'}
          onClick={() => setPanel(panel === 'template' ? 'none' : 'template')}
        >
          Template
        </button>
      </header>

      {panel === 'import' && (
        <ImportPanel type={type} canEdit={canEdit} onSaved={() => void load()} />
      )}
      {panel === 'template' && (
        <TemplatePanel type={type} types={types} canEdit={canEdit} onSaved={() => void load()} />
      )}

      <div className="actions sheet-actions">
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => setRows([...rows, blankRow(view.columns)])}
        >
          Add row
        </button>
        <button
          type="button"
          disabled={!focus || !canEdit}
          title="Copies the chosen cell into every row shown below it"
          onClick={() => focus && setRows(fillDown(rows, ids, focus.id, focus.column, keyAt))}
        >
          Fill down
        </button>
        <button type="button" disabled={busy || dirty === 0} onClick={() => void send('check')}>
          Check
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || dirty === 0 || !canEdit}
          onClick={() => void send('import')}
        >
          Save {dirty === 1 ? '1 row' : `${dirty} rows`}
        </button>
        <button
          type="button"
          disabled={busy || dirty === 0}
          onClick={() => {
            setRows(gridOf(view));
            setResults(new Map());
            setReport(null);
          }}
        >
          Discard changes
        </button>
        {lockNeeded && canEdit && report && (
          <button
            type="button"
            onClick={() =>
              void takeLocks(report)
                .then(() => send('check'))
                .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }))
            }
          >
            Take the edit locks
          </button>
        )}
        <button type="button" className="link" onClick={onPublish}>
          Go to Publish
        </button>
      </div>
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
          {message.text}
        </p>
      )}
      {report && !report.saved && <ReportView report={report} label="Check report" />}
      {only !== null && (
        <p className="muted">
          Showing row {only} only.{' '}
          <button type="button" className="link" onClick={() => setOnly(null)}>
            Show all rows
          </button>
        </p>
      )}

      <datalist id="sheet-booleans">
        <option value="true" />
        <option value="false" />
      </datalist>
      {view.columns.map((c, i) =>
        c.spec.kind === 'enum' ? (
          <datalist key={i} id={`sheet-enum-${i}`}>
            {c.spec.values.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        ) : null,
      )}

      <div className="sheet-scroll">
        <table className="sheet-grid" aria-label={`${type} rows`}>
          <thead>
            <tr>
              <th>Status</th>
              <th title="Rows that name this one">Used by</th>
              {view.columns.map((c) => (
                <th key={c.path} title={c.spec.description ?? c.spec.kind}>
                  {c.path}
                  {c.spec.ref && <span className="muted"> → {c.spec.ref}</span>}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, limit).map((r) => {
              const result = results.get(r.id);
              const status = result?.status ?? (isDirty(r) ? 'edited' : r.status);
              const problems = result
                ? [
                    ...(statusText(result) ? [statusText(result)] : []),
                    ...result.issues.map((x) => `${x.path || 'row'}: ${x.message}`),
                    ...result.checks.map((x) => `publish ${x.severity}: ${x.message}`),
                  ]
                : [];
              return [
                <tr key={r.id} data-key={r.key ?? ''} className={isDirty(r) ? 'dirty' : ''}>
                  <td>
                    {status !== 'same' && (
                      <span
                        className={`status ${REFUSED.has(status) ? 'removed' : status === 'edited' ? 'changed' : status}`}
                      >
                        {status.replace('_', ' ')}
                      </span>
                    )}
                  </td>
                  <td>
                    {r.key !== null && (counts[r.key] ?? 0) > 0 && (
                      <button
                        type="button"
                        className="link"
                        aria-label={`Used by of ${r.key}`}
                        onClick={() => setUsedFor(usedFor === r.key ? null : r.key)}
                      >
                        {counts[r.key]}
                      </button>
                    )}
                  </td>
                  {view.columns.map((c, i) => {
                    const bad = result?.issues.some((x) => hits(x.path, c.path)) ?? false;
                    return (
                      <td key={c.path} className={isWide(c) ? 'wide' : ''}>
                        <input
                          aria-label={`${c.path} of ${r.key ?? 'new row'}`}
                          aria-invalid={bad || undefined}
                          className={r.saved && r.cells[i] !== r.saved[i] ? 'edited' : ''}
                          value={r.cells[i] ?? ''}
                          placeholder={placeholderOf(c.spec)}
                          // A saved row's key is its identity; a new key is a new row.
                          readOnly={!canEdit || (i === keyAt && r.saved !== null)}
                          list={
                            c.spec.kind === 'boolean'
                              ? 'sheet-booleans'
                              : c.spec.kind === 'enum'
                                ? `sheet-enum-${i}`
                                : undefined
                          }
                          onFocus={() => setFocus({ id: r.id, column: i })}
                          onChange={(e) => setRows(setCell(rows, r.id, i, e.target.value))}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
                              e.preventDefault();
                              setRows(fromAbove(rows, ids, r.id, i, keyAt));
                            }
                          }}
                        />
                      </td>
                    );
                  })}
                  <td>
                    {canEdit &&
                      (deleting?.id === r.id ? (
                        <button
                          type="button"
                          className="danger small"
                          onClick={() => void remove(r)}
                        >
                          Confirm delete
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="small"
                          aria-label={`Delete ${r.key ?? 'new row'}`}
                          onClick={() => {
                            setDeleting({ id: r.id, usage: null });
                            if (r.key !== null) {
                              void usageOf(type, r.key).then((usage) =>
                                setDeleting((d) => (d?.id === r.id ? { ...d, usage } : d)),
                              );
                            }
                          }}
                        >
                          Delete
                        </button>
                      ))}
                  </td>
                </tr>,
                problems.length > 0 ||
                (deleting?.id === r.id && (deleting.usage?.uses.length ?? 0) > 0) ? (
                  <tr key={`${r.id}-problems`} className="row-problems">
                    <td colSpan={view.columns.length + 3}>
                      <ul className="issues">
                        {deleting?.id === r.id && (deleting.usage?.uses.length ?? 0) > 0 && (
                          <li className="warning">
                            {deleting.usage!.uses.length === 1
                              ? '1 row still names'
                              : `${deleting.usage!.uses.length} rows still name`}{' '}
                            this row; deleting it leaves them naming nothing.
                          </li>
                        )}
                        {problems.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)}>
          Show more ({shown.length - limit} left)
        </button>
      )}
      {view.removed.length > 0 && (
        <p className="muted">
          Removed since the last publish: {view.removed.slice(0, 20).join(', ')}
          {view.removed.length > 20 ? ', …' : ''}
        </p>
      )}
      {usedFor !== null && <UsedBy key={usedFor} type={type} rowKey={usedFor} onOpen={onOpen} />}
    </section>
  );
}

/** The Sheets tab (B4.2b): any content type as a spreadsheet, its files and templates. */
export function SheetTab({ canEdit, onPublish }: { canEdit: boolean; onPublish(): void }) {
  const [type, setType] = useState<string | null>(null);
  /** A row opened from a "used by" list; `n` opens the pane afresh each time. */
  const [pick, setPick] = useState<{ key: string; n: number } | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    editorApi
      .get<{ types: TypeInfo[] }>('/types')
      .then((r) => setTypes(r.types.map((t) => t.id)))
      .catch(() => setTypes([]));
  }, []);
  return (
    <Split id="db.sheets" label="sheet type list" size={NAV_SIZE} className="sheets-tab">
      <TypeList
        selected={type}
        onPick={(t) => {
          setType(t);
          setPick(null);
        }}
        onError={setError}
      />
      <div className="sheet-main">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {type === null ? (
          <p className="muted">
            Choose a content type to edit its rows as a spreadsheet, import or export it, or make
            rows from a template.
          </p>
        ) : (
          <SheetPane
            key={`${type}|${pick?.n ?? 0}`}
            type={type}
            types={types}
            canEdit={canEdit}
            pick={pick?.key ?? null}
            onOpen={(t, key) => {
              setType(t);
              setPick((p) => ({ key, n: (p?.n ?? 0) + 1 }));
            }}
            onPublish={onPublish}
          />
        )}
      </div>
    </Split>
  );
}
