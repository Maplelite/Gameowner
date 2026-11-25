import { useState } from 'react';
import { call, errorText } from '../api.js';

/**
 * Two-step sign-in (design 2.26.7): an authenticator app's code at login. The settings
 * screen needs it. This sets it up: the key to type into the app, then a code from it.
 * Once it is on, it is never set up again from here: a new setup would turn it off.
 */
export function TwoStep({
  enabled,
  onEnabled,
  onLogOut,
  intro = 'The settings need two-step sign-in: a code from an authenticator app each time you log in.',
}: {
  enabled: boolean;
  /** What the screen says before the setup. */
  intro?: string;
  /** It was turned on: the app reloads who is signed in, so it knows. */
  onEnabled(): void;
  onLogOut(): void;
}) {
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [turnedOn, setTurnedOn] = useState(false);
  const done = enabled || turnedOn;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (done) {
    return (
      <section className="two-step" aria-label="Two-step sign-in">
        <h2>Two-step sign-in</h2>
        <p>
          Two-step sign-in is on for your account, but this session did not use it. Log out and log
          in again with a code from your authenticator app.
        </p>
        <button type="button" className="primary" onClick={onLogOut}>
          Log out
        </button>
      </section>
    );
  }
  return (
    <section className="two-step" aria-label="Two-step sign-in">
      <h2>Two-step sign-in</h2>
      <p>{intro}</p>
      {!setup ? (
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            call<{ secret: string; uri: string }>('POST', '/accounts/totp/setup', {})
              .then(setSetup)
              .catch((err: unknown) => setError(errorText(err)))
              .finally(() => setBusy(false));
          }}
        >
          Set up two-step sign-in
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            call('POST', '/accounts/totp/enable', { code: code.trim() })
              .then(() => {
                setTurnedOn(true);
                onEnabled();
              })
              .catch((err: unknown) => setError(errorText(err)))
              .finally(() => setBusy(false));
          }}
        >
          <p>Add this key to your authenticator app (or open the link on the phone that has it):</p>
          <p>
            <code aria-label="Authenticator key">{setup.secret}</code>
          </p>
          <p className="muted">
            <a href={setup.uri}>{setup.uri}</a>
          </p>
          <label>
            Code from the app
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <button type="submit" className="primary" disabled={busy || code.trim() === ''}>
            Turn on
          </button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
