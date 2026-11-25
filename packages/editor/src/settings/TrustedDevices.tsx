import { useEffect, useState } from 'react';
import { call, errorText, when } from '../api.js';

interface Device {
  id: number;
  browser: string;
  place: string;
  firstUsed: string;
  lastUsed: string;
  expiresAt: string;
  current: boolean;
}

/**
 * The account panel's list of trusted devices (B3.1e): the browsers that need no
 * authenticator code, with Remove and Remove all.
 */
export function TrustedDevices() {
  const [list, setList] = useState<{ days: number; devices: Device[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    call<{ days: number; devices: Device[] }>('GET', '/accounts/trusted-devices')
      .then(setList)
      .catch((err: unknown) => setError(errorText(err)));
  useEffect(() => {
    void load();
  }, []);
  const act = (path: string, body: unknown) =>
    call('POST', `/accounts/trusted-devices/${path}`, body)
      .then(() => load())
      .catch((err: unknown) => setError(errorText(err)));

  return (
    <section className="trusted-devices" aria-label="Trusted devices">
      <h2>Trusted devices</h2>
      {list && list.days === 0 && (
        <p className="muted">Trusting a device is turned off on this server.</p>
      )}
      <p className="muted">
        A trusted browser is not asked for the authenticator code. Tick “Trust this device” when you
        enter the code.
      </p>
      {list && list.devices.length === 0 && <p>No trusted devices.</p>}
      {list && list.devices.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Browser</th>
              <th>Network</th>
              <th>First used</th>
              <th>Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.devices.map((d) => (
              <tr key={d.id} data-device={d.id}>
                <td>
                  {d.browser}
                  {d.current && <span className="muted"> (this browser)</span>}
                </td>
                <td>{d.place}</td>
                <td>{when(d.firstUsed)}</td>
                <td>{when(d.lastUsed)}</td>
                <td>
                  <button
                    type="button"
                    className="small"
                    aria-label={`Remove ${d.browser}`}
                    onClick={() => void act('remove', { id: d.id })}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list && list.devices.length > 0 && (
        <button type="button" onClick={() => void act('remove-all', {})}>
          Remove all
        </button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
