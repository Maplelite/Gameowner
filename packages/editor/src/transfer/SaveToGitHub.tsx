import { useEffect, useState } from 'react';
import { ApiError, editorApi, errorText, when } from '../api.js';

interface Status {
  world: string;
  repo: string;
  branch: string;
  tokenSet: boolean;
  secretsAvailable: boolean;
  last: {
    at: string;
    repo: string;
    branch: string;
    commit: string;
    url: string;
    message: string;
    files: { added: number; changed: number; removed: number };
  } | null;
}

type Result =
  | { changed: false; branch: string }
  | {
      changed: true;
      branch: string;
      created: boolean;
      url: string;
      files: { added: number; changed: number; removed: number };
    };

/**
 * Save to GitHub (H4b): writes the published game as readable files and commits what changed
 * to the content branch, with a message the owner can type. The repository, branch and the
 * Save token are set in Settings (Editor, Save to GitHub); the token is never shown here.
 * Only admins with two-step sign-in see it. `after` is a line for after a publish.
 */
export function SaveToGitHub({ after, refreshKey }: { after?: string; refreshKey?: number }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const load = () =>
    editorApi
      .get<Status>('/github')
      .then(setStatus)
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
    setResult(null);
  }, [refreshKey]);

  const save = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await editorApi.post<Result>('/github/save', { message }));
      setMessage('');
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/editor/github/zip', { method: 'POST' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new ApiError(res.status, body);
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'game.zip';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const ready = status && status.repo !== '' && status.tokenSet;
  return (
    <section className="save-github" data-save-github>
      <h2>Save to GitHub</h2>
      <p className="muted">
        {after ??
          'Writes the game as it is published (maps, items, text, pictures) as readable files and commits what changed, so the admin can review it.'}
      </p>
      {status && (
        <p data-save-target>
          {status.repo ? (
            <>
              Goes to <b>{status.repo}</b>, branch <b>{status.branch}</b>, in{' '}
              <code>game/{status.world}</code>.
            </>
          ) : (
            'No repository is set yet.'
          )}{' '}
          {!status.tokenSet && 'No Save token is set. '}
          {!ready && 'Set them in Settings, under Editor, Save to GitHub. '}
          {status.tokenSet && !status.secretsAvailable && 'This server has no SECRETS_KEY. '}
        </p>
      )}
      <div className="publish-form">
        <input
          aria-label="Save message"
          placeholder="Message (empty: Game edits from this server on today’s date)"
          value={message}
          maxLength={500}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button
          type="button"
          className="primary"
          disabled={busy || !ready}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save to GitHub'}
        </button>
        <button type="button" disabled={busy} onClick={() => void download()}>
          Download as a zip
        </button>
      </div>
      {result && !result.changed && (
        <p role="status" className="ok" data-save-result="unchanged">
          Nothing has changed since the last save, so nothing was saved.
        </p>
      )}
      {result && result.changed && (
        <p role="status" className="ok" data-save-result="saved">
          Saved to <b>{result.branch}</b>: {result.files.added} new, {result.files.changed} changed,{' '}
          {result.files.removed} removed.{' '}
          <a href={result.url} target="_blank" rel="noopener noreferrer">
            See the commit
          </a>
        </p>
      )}
      {error && (
        <p role="alert" className="error" data-save-error>
          {error}
        </p>
      )}
      {status?.last && (
        <p className="muted" data-save-last>
          Last save: {when(status.last.at)} on {status.last.branch} —{' '}
          <a href={status.last.url} target="_blank" rel="noopener noreferrer">
            {status.last.message}
          </a>
        </p>
      )}
    </section>
  );
}
