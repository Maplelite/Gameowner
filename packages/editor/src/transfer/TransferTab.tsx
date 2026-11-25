import { useEffect, useState } from 'react';
import { ApiError, editorApi, errorText, sendBytes } from '../api.js';
import { SaveToGitHub } from './SaveToGitHub.js';

/** The browser sends a game file in parts this big (the server takes up to 8 MB a part). */
const PART_BYTES = 4 * 1_048_576;

type Role = 'test' | 'live';

interface Summary {
  role: Role;
  contentVersion: number;
  types: number;
  rows: number;
  assets: number;
  assetBytes: number;
  locales: string[];
  modules: string[];
}

interface Issue {
  severity: 'error' | 'warning';
  message: string;
  contentType?: string;
  key?: string;
  module?: string;
}

/** What an import would do, or did (GameImportReport and the editor's additions). */
interface Report {
  ok: boolean;
  applied: boolean;
  versionId?: number;
  issues: Issue[];
  content: { type: string; added: number; changed: number; removed: number; same: number }[];
  kept: string[];
  unpublished: number;
  assets: { added: number; present: number };
  strings: { added: number; changed: number; removed: number };
  settings: { module: string; changed: string[]; kept: string[] }[];
  library: { added: number; changed: number; removed: number };
  from: { role: Role; contentVersion: number; exportedAt: string };
  to: { role: Role; contentVersion: number };
  file: { bytes: number; rows: number; assets: number };
}

const SERVER: Record<Role, string> = { test: 'test server', live: 'live server' };
const size = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/**
 * Moving the whole game between servers as one file (B4.8b): export what players have on
 * this server; import a file from another server, checked first with a report of what it
 * changes, then all of it or nothing. Admins with two-step sign-in only.
 */
export function TransferTab({ role }: { role: Role }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ id: string; name: string } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState('');

  const load = () =>
    editorApi
      .get<Summary>('/transfer')
      .then(setSummary)
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
  }, []);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const exportGame = () =>
    run('Exporting…', async () => {
      const res = await fetch('/api/editor/transfer/export', { method: 'POST' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new ApiError(res.status, body);
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
        'game.game.gz';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });

  const check = (file: File) =>
    run('Uploading…', async () => {
      setReport(null);
      setSure(false);
      const { id } = await editorApi.post<{ id: string }>('/transfer/uploads');
      for (let at = 0, part = 0; at < file.size; at += PART_BYTES, part++) {
        setBusy(`Uploading… ${Math.round((at / file.size) * 100)}%`);
        await sendBytes(
          'PUT',
          `/editor/transfer/uploads/${id}/parts/${part}`,
          file.slice(at, at + PART_BYTES),
        );
      }
      setBusy('Checking…');
      setUpload({ id, name: file.name });
      setReport(await editorApi.post<Report>(`/transfer/uploads/${id}/check`));
    });

  const importGame = () =>
    run('Importing…', async () => {
      if (!upload) return;
      setReport(await editorApi.post<Report>(`/transfer/uploads/${upload.id}/import`, { note }));
      setUpload(null);
      void load();
    });

  return (
    <div className="transfer-tab" data-role={role}>
      <section>
        <h2>Export this game</h2>
        <p className="muted">
          One file with what players have on this {SERVER[role]}: the published content, the files,
          the translations and the game’s settings. Never accounts, characters, logs, secrets or
          this server’s own addresses and security settings.
        </p>
        {summary && (
          <p data-summary>
            Version {summary.contentVersion}: {summary.types} content types, {summary.rows} rows,{' '}
            {summary.assets} files ({size(summary.assetBytes)})
            {summary.locales.length > 0 && `, text in ${summary.locales.join(', ')}`}.
          </p>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy !== null || !summary || summary.contentVersion <= 0}
          onClick={() => void exportGame()}
        >
          Export the game
        </button>
      </section>

      <SaveToGitHub />

      <section>
        <h2>Import a game</h2>
        <p className="muted">
          A file exported on another server replaces this server’s game: its content becomes a new
          published version (roll the content back in Publish), its files, text and settings come
          too (a rollback leaves those as imported). It is checked first and nothing changes until
          you import it.
        </p>
        <label>
          Game file
          <input
            type="file"
            accept=".gz,application/gzip"
            disabled={busy !== null}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void check(file);
              e.target.value = '';
            }}
          />
        </label>
      </section>

      {busy && <p role="status">{busy}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <ImportReport report={report}>
          {!report.applied && report.ok && upload && (
            <div className="import-actions">
              <label className="inline">
                <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
                Replace this {SERVER[report.to.role]}’s game with the file’s
              </label>
              <input
                aria-label="Import note"
                placeholder="Note for the version list"
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
              <button
                type="button"
                className="primary"
                disabled={!sure || busy !== null}
                onClick={() => void importGame()}
              >
                Import
              </button>
            </div>
          )}
        </ImportReport>
      )}
    </div>
  );
}

function ImportReport({ report: r, children }: { report: Report; children?: React.ReactNode }) {
  const errors = r.issues.filter((i) => i.severity === 'error');
  const warnings = r.issues.filter((i) => i.severity === 'warning');
  const where = (i: Issue) =>
    [i.contentType, i.key, i.module].filter((x) => x !== undefined && x !== '').join(' ');
  return (
    <section className="report" data-ok={r.ok} data-applied={r.applied}>
      <h2>
        {r.applied
          ? `Imported: version ${r.versionId} is live on this server.`
          : r.ok
            ? 'The file can be imported.'
            : 'The file cannot be imported.'}
      </h2>
      <p>
        From a {SERVER[r.from.role]} (version {r.from.contentVersion},{' '}
        {r.from.exportedAt ? new Date(r.from.exportedAt).toLocaleString() : 'no date'}) to this{' '}
        {SERVER[r.to.role]}. {r.file.rows} rows and {r.file.assets} files, {size(r.file.bytes)}.
      </p>
      {errors.length > 0 && (
        <ul className="issues" aria-label="Errors">
          {errors.map((i, n) => (
            <li key={n} className="error">
              {where(i) && <b>{where(i)}: </b>}
              {i.message}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="issues" aria-label="Warnings">
          {warnings.map((i, n) => (
            <li key={n} className="warning">
              {where(i) && <b>{where(i)}: </b>}
              {i.message}
            </li>
          ))}
        </ul>
      )}
      <table className="changes" aria-label="Content changes">
        <thead>
          <tr>
            <th>Content type</th>
            <th>Added</th>
            <th>Changed</th>
            <th>Removed</th>
            <th>Same</th>
          </tr>
        </thead>
        <tbody>
          {r.content.map((c) => (
            <tr key={c.type} data-type={c.type}>
              <td>{c.type}</td>
              <td>{c.added}</td>
              <td>{c.changed}</td>
              <td>{c.removed}</td>
              <td>{c.same}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul>
        <li>
          Files: {r.assets.added} new, {r.assets.present} already here. Library entries:{' '}
          {r.library.added} added, {r.library.changed} changed, {r.library.removed} removed.
        </li>
        <li>
          Text: {r.strings.added} added, {r.strings.changed} changed, {r.strings.removed} removed.
        </li>
        {r.settings.map((s) => (
          <li key={s.module}>
            Settings of {s.module}:{' '}
            {s.changed.length > 0 ? `${s.changed.join(', ')} change` : 'nothing changes'}
            {s.kept.length > 0 && `; ${s.kept.join(', ')} stay as on this server`}.
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
