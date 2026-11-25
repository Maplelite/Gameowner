import { useEffect, useRef, useState } from 'react';
import { call, errorText, setCodePrompt } from '../api.js';

/**
 * The editor's two-step prompt (B3.1e): a window that asks for the authenticator code when
 * the server wants it again, as for a publish from a trusted device. "Trust this device" is
 * offered when the server has the feature on. It answers the call that was waiting.
 */
export function CodePrompt({ trustDays }: { trustDays: number }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    setCodePrompt(
      () =>
        new Promise<boolean>((resolve) => {
          done.current = resolve;
          setCode('');
          setError(null);
          setOpen(true);
        }),
    );
    return () => setCodePrompt(null);
  }, []);

  if (!open) return null;
  const close = (ok: boolean) => {
    setOpen(false);
    done.current?.(ok);
    done.current = null;
  };
  return (
    <div className="dialog-backdrop">
      <form
        className="dialog"
        role="dialog"
        aria-label="Authenticator code"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          call('POST', '/accounts/totp/verify', { code: code.trim(), trustDevice: trust })
            .then(() => close(true))
            .catch((err: unknown) => setError(errorText(err)))
            .finally(() => setBusy(false));
        }}
      >
        <h2>Enter your code</h2>
        <p>This needs the code from your authenticator app.</p>
        <label>
          Authenticator code
          <input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {trustDays > 0 && <TrustBox checked={trust} onChange={setTrust} days={trustDays} />}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={() => close(false)}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || code.trim() === ''}>
            Continue
          </button>
        </div>
      </form>
    </div>
  );
}

/** The "Trust this device" tick under a code field. */
export function TrustBox({
  checked,
  onChange,
  days,
}: {
  checked: boolean;
  onChange(on: boolean): void;
  days: number;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      Trust this device for {days} {days === 1 ? 'day' : 'days'}
    </label>
  );
}
