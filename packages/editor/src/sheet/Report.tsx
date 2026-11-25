import { when } from '../api.js';

/** POST /sheets/:type/check and /import, and the template routes, answer this (B4.2b). */
export interface BulkReport {
  ok: boolean;
  saved: boolean;
  errors: { message: string; column?: string; line?: number }[];
  rows: RowReport[];
  summary: { rows: number; new: number; changed: number; same: number; refused: number };
  elsewhere: {
    severity: 'error' | 'warning';
    contentType?: string;
    key?: string;
    message: string;
  }[];
}

export interface RowReport {
  line: number;
  type: string;
  key: string | null;
  status: 'new' | 'changed' | 'same' | 'invalid' | 'conflict' | 'leased' | 'lease_required';
  revision: number;
  issues: { path: string; message: string }[];
  checks: { severity: 'error' | 'warning'; message: string }[];
  theirs?: { revision: number; author: string | null; at: string | null };
  resource?: string;
  holder?: string;
  row?: Record<string, unknown>;
}

export const REFUSED = new Set(['invalid', 'conflict', 'leased', 'lease_required']);

/** One sentence for a refused row's status. */
export function statusText(r: RowReport): string {
  switch (r.status) {
    case 'conflict':
      return r.theirs?.author
        ? `${r.theirs.author} saved it ${when(r.theirs.at)} (revision ${r.theirs.revision}); read it again before saving over it.`
        : `It changed since it was read (now revision ${r.theirs?.revision ?? 0}).`;
    case 'leased':
      return `${r.holder ?? 'Someone'} is editing ${r.resource ?? 'it'}.`;
    case 'lease_required':
      return `Saving it needs the edit lock on ${r.resource ?? 'it'}.`;
    default:
      return '';
  }
}

export function summaryText(report: BulkReport): string {
  const s = report.summary;
  const parts = [`${s.new} new`, `${s.changed} changed`, `${s.same} unchanged`];
  if (s.refused > 0) parts.push(`${s.refused} refused`);
  return `${s.rows} ${s.rows === 1 ? 'row' : 'rows'}: ${parts.join(', ')}.`;
}

/**
 * A check's or save's report: problems with the whole sheet, each refused row with its field
 * errors, what publish's checks say about the rows, and new problems elsewhere.
 */
export function ReportView({ report, label }: { report: BulkReport; label?: string }) {
  const shown = report.rows.filter(
    (r) => REFUSED.has(r.status) || r.issues.length > 0 || r.checks.length > 0,
  );
  const manyTypes = new Set(report.rows.map((r) => r.type)).size > 1;
  return (
    <section className="report" aria-label={label ?? 'Report'}>
      <p className={report.ok ? 'ok' : 'error'} role="status">
        {report.saved ? 'Saved. ' : report.ok ? 'Ready to save. ' : 'Nothing was saved. '}
        {summaryText(report)}
      </p>
      {report.errors.length > 0 && (
        <ul className="issues">
          {report.errors.map((e, i) => (
            <li key={i}>
              {e.line !== undefined && <b>line {e.line}: </b>}
              {e.column && <b>{e.column}: </b>}
              {e.message}
            </li>
          ))}
        </ul>
      )}
      {shown.length > 0 && (
        <table className="report-rows">
          <thead>
            <tr>
              <th>Line</th>
              <th>Key</th>
              <th>Status</th>
              <th>Problems</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 500).map((r, i) => (
              <tr key={i} data-line={r.line} data-status={r.status}>
                <td>{r.line}</td>
                <td>
                  {manyTypes && `${r.type} `}
                  {r.key ?? ''}
                </td>
                <td>
                  <span className={`status ${REFUSED.has(r.status) ? 'removed' : r.status}`}>
                    {r.status.replace('_', ' ')}
                  </span>
                </td>
                <td>
                  <ul className="issues">
                    {statusText(r) && <li>{statusText(r)}</li>}
                    {r.issues.map((x, j) => (
                      <li key={`i${j}`}>
                        <b>{x.path || 'row'}</b>: {x.message}
                      </li>
                    ))}
                    {r.checks.map((x, j) => (
                      <li key={`c${j}`} className={x.severity}>
                        publish {x.severity}: {x.message}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {shown.length > 500 && <p className="muted">And {shown.length - 500} more rows.</p>}
      {report.elsewhere.length > 0 && (
        <>
          <p className="muted">Publish would also report, on rows not in this sheet:</p>
          <ul className="issues">
            {report.elsewhere.map((x, i) => (
              <li key={i} className={x.severity}>
                {x.contentType && <b>{x.contentType} </b>}
                {x.key && <b>{x.key}: </b>}
                {x.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
