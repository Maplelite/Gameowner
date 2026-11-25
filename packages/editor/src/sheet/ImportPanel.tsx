import { useState } from 'react';
import { ApiError, editorApi, errorText } from '../api.js';
import { REFUSED, ReportView, type BulkReport } from './Report.js';

const path = (type: string, action: string) => `/sheets/${encodeURIComponent(type)}/${action}`;

/** A refused save answers with the report (422 not_saved, 409 conflict). */
export function reportOf(err: unknown): BulkReport | null {
  return err instanceof ApiError && Array.isArray(err.body.rows)
    ? (err.body as unknown as BulkReport)
    : null;
}

/** Takes the edit locks a report says the rows need (maps), so the check can pass. */
export async function takeLocks(report: BulkReport): Promise<void> {
  const resources = new Set(
    report.rows.filter((r) => r.status === 'lease_required').map((r) => r.resource!),
  );
  for (const resource of resources) await editorApi.post('/leases', { resource });
}

/**
 * Import (B4.2b): a CSV file or rows pasted from a spreadsheet. Every row is checked first,
 * and the report shows each refused row with its field errors; saving writes all the rows
 * as drafts in one go, or none. Publish then makes them live.
 */
export function ImportPanel({
  type,
  canEdit,
  onSaved,
}: {
  type: string;
  canEdit: boolean;
  onSaved(report: BulkReport): void;
}) {
  const [text, setText] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [report, setReport] = useState<BulkReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async (csv: string) => {
    setBusy(true);
    setError(null);
    try {
      setReport(await editorApi.post<BulkReport>(path(type, 'check'), { csv }));
    } catch (err) {
      setReport(null);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await editorApi.post<BulkReport>(path(type, 'import'), {
        csv: text,
        ...(name && { name }),
      });
      setReport(saved);
      onSaved(saved);
    } catch (err) {
      const refused = reportOf(err);
      if (refused) setReport(refused);
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const needsLocks = report?.rows.some((r) => r.status === 'lease_required') ?? false;

  return (
    <section className="import-panel" aria-label="Import">
      <h3>Import a spreadsheet</h3>
      <p className="hint">
        A CSV file (from Excel, LibreOffice or Google Sheets), or rows pasted from one. The first
        line names the columns, as an export does; columns left out keep their values, and a blank
        cell takes the field&apos;s default. Rows with <code>#revision</code> must not have changed
        since they were exported.
      </p>
      <label className="inline">
        CSV file
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          aria-label="CSV file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setName(file.name);
            void file.text().then((t) => {
              setText(t);
              void check(t);
            });
          }}
        />
      </label>
      <textarea
        className="json"
        rows={4}
        aria-label="Rows to import"
        placeholder="Or paste rows here, with the header line first"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setName(null);
          setReport(null);
        }}
      />
      <div className="actions">
        <button
          type="button"
          disabled={busy || text.trim() === ''}
          onClick={() => void check(text)}
        >
          Check
        </button>
        {needsLocks && canEdit && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void takeLocks(report!)
                .then(() => check(text))
                .catch((err: unknown) => setError(errorText(err)))
            }
          >
            Take the edit locks
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy || !canEdit || !report?.ok || report.saved}
          onClick={() => void save()}
        >
          Save {report ? report.summary.new + report.summary.changed : ''} rows
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {report && <ReportView report={report} label="Import report" />}
      {report && !report.ok && report.rows.some((r) => REFUSED.has(r.status)) && (
        <p className="muted">Fix the rows above in the file and check it again.</p>
      )}
    </section>
  );
}
