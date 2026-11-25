import { useState } from 'react';
import { call, errorText } from '../api.js';
import { TrustBox } from './CodePrompt.js';
import { TwoStep } from './TwoStep.js';

/** A staff role that does not count yet, and what it waits for (accounts, B3.1f). */
export interface HeldBackRole {
  role: string;
  waitingFor: ('email' | 'two-step')[];
}

const WAITING: Record<HeldBackRole['waitingFor'][number], string> = {
  email: 'your email confirmation',
  'two-step': 'an authenticator code at sign-in',
};

const LABELS: Record<string, string> = { gm: 'GM' };
const name = (role: string) => LABELS[role] ?? role.charAt(0).toUpperCase() + role.slice(1);

/** "Admin is waiting for: your email confirmation / an authenticator code at sign-in". */
export function heldBackText(held: HeldBackRole): string {
  return `${name(held.role)} is waiting for: ${held.waitingFor.map((w) => WAITING[w]).join(' / ')}`;
}

/**
 * Shown instead of the editor when every staff role of the account is held back: it says
 * which role waits and why, with the button that fixes it, never just "no editor role".
 * The authenticator is set up from here, too.
 */
export function HeldBack({
  held,
  totp,
  mailSetUp,
  trustDays,
  onChange,
  onLogOut,
}: {
  held: HeldBackRole[];
  /** Two-step sign-in is set up, but this session did not use it. */
  totp: boolean;
  /** Mail is sent for real; else the confirmation mail is only in the server app's log. */
  mailSetUp: boolean;
  /** Days a device can be trusted for; 0: off (B3.1e). */
  trustDays: number;
  /** Asks the app to read who is signed in again. */
  onChange(): void;
  onLogOut(): void;
}) {
  const email = held.some((h) => h.waitingFor.includes('email'));
  const twoStep = held.some((h) => h.waitingFor.includes('two-step'));
  // Began without an authenticator: the setup stays up while it turns on, to say what is next.
  const [setupHere] = useState(!totp);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="settings-tab single held-back" data-testid="held-back">
      <section aria-label="Waiting roles">
        <h2>Your staff role is not active yet</h2>
        <ul>
          {held.map((h) => (
            <li key={h.role}>{heldBackText(h)}</li>
          ))}
        </ul>
        {email && (
          <>
            <p>
              {mailSetUp
                ? 'We mailed a link to your address. Open it, then check again.'
                : "Mail is not set up on this server, so the confirmation mail is in the server app's live log: open the link there, then check again."}
            </p>
            <div className="actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setError(null);
                  call('POST', '/accounts/verify/resend', {})
                    .then(() => setSent(true))
                    .catch((err: unknown) => setError(errorText(err)))
                    .finally(() => setBusy(false));
                }}
              >
                Send the confirmation again
              </button>
              <button type="button" className="primary" onClick={onChange}>
                Check again
              </button>
            </div>
            {sent && <p className="muted">A new link was sent.</p>}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </section>
      {/* The authenticator needs the confirmed email first, where that is asked for. */}
      {twoStep && !email && setupHere && (
        <TwoStep
          enabled={totp}
          onEnabled={onChange}
          onLogOut={onLogOut}
          intro="Your staff role needs two-step sign-in: a code from an authenticator app each time you log in."
        />
      )}
      {/* The authenticator is on already: type the code here, no need to log in again. */}
      {twoStep && !email && !setupHere && <CodeForm trustDays={trustDays} onDone={onChange} />}
      {twoStep && email && !totp && (
        <p className="muted">After you confirm your email you can set up the authenticator here.</p>
      )}
      <div className="actions">
        <button type="button" className="small" onClick={onLogOut}>
          Log out
        </button>
      </div>
    </div>
  );
}

/** The code of the authenticator app, typed in this session (accounts `/totp/verify`, B3.1e). */
function CodeForm({ trustDays, onDone }: { trustDays: number; onDone(): void }) {
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="two-step"
      aria-label="Authenticator code"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        call('POST', '/accounts/totp/verify', { code: code.trim(), trustDevice: trust })
          .then(onDone)
          .catch((err: unknown) => setError(errorText(err)))
          .finally(() => setBusy(false));
      }}
    >
      <label>
        Authenticator code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {trustDays > 0 && <TrustBox checked={trust} onChange={setTrust} days={trustDays} />}
      <button type="submit" className="primary" disabled={busy || code.trim() === ''}>
        Continue
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
