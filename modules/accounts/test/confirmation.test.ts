import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import accounts, { base32Decode, totp } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';

// Email confirmation only when mail is set up (B3.1f).

let ts: TestServer;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const PASSWORD = 'correct horse battery';

async function call(method: string, path: string, body?: unknown, cookie?: string) {
  const res = await fetch(ts.server.url(`/api/accounts${path}`), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
    cookie: res.headers.get('set-cookie')?.split(';')[0],
  };
}

/** Mail goes out for real (smtp), at once, as a change in the settings screen does. */
async function mailMode(mode: 'log' | 'smtp'): Promise<void> {
  const saved = await ts.server.configAdmin.save(
    'server',
    { mail: { mode, host: 'smtp.example.invalid', from: 'game@example.com' } },
    { by: 'account:1', revision: mode === 'smtp' ? 0 : 1 },
  );
  expect(saved.ok).toBe(true);
}

/** A staff account that signed up and never used the confirmation link. */
async function staff(email = 'ana@example.com', role = 'gm') {
  await call('POST', '/register', { email, password: PASSWORD, ...SIGN_UP });
  await ts.server.executeCommand('accounts.role', { email, role });
  const login = await call('POST', '/login', { email, password: PASSWORD });
  expect(login.status).toBe(200);
  return login.cookie!;
}

const me = async (cookie: string) => (await call('GET', '/me', undefined, cookie)).body;

describe('email confirmation (B3.1f)', () => {
  it('asks for none while mail is in log mode: staff roles count and players get every feature', async () => {
    const cookie = await staff();
    expect(await me(cookie)).toMatchObject({
      roles: ['gm'],
      heldBack: [],
      verified: true,
      confirmed: false,
      confirmationRequired: false,
      mailSetUp: false,
    });
    // An authenticator app can be set up, a forgotten password gets its link.
    expect((await call('POST', '/totp/setup', {}, cookie)).status).toBe(200);
    ts.logs.length = 0;
    await call('POST', '/password/forgot', { email: 'ana@example.com' });
    expect(ts.logs.some((l) => l.msg === 'mail' && /reset/.test(String(l.data?.text)))).toBe(true);
  });

  it('turns confirmation back on by itself when mail is set up, and off again when it is not', async () => {
    const cookie = await staff();
    expect((await me(cookie)).roles).toEqual(['gm']);
    await mailMode('smtp');
    expect(await me(cookie)).toMatchObject({
      roles: [],
      heldBack: [{ role: 'gm', waitingFor: ['email'] }],
      verified: false,
      confirmationRequired: true,
      mailSetUp: true,
    });
    expect((await call('POST', '/totp/setup', {}, cookie)).body.error).toBe('email_unconfirmed');
    // Mail not set up any more: the same account counts again.
    await mailMode('log');
    expect((await me(cookie)).roles).toEqual(['gm']);
  });

  it('needs the link with mail set up, then the role counts', async () => {
    // The link is logged while mail is in log mode; mail is set up before it is opened.
    await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
    const cookie = await staff();
    await mailMode('smtp');
    await ts.server.settings.set('accounts', { emailConfirmation: 'auto' });
    expect((await me(cookie)).heldBack).toEqual([{ role: 'gm', waitingFor: ['email'] }]);
    const token = /token=([\w-]+)/.exec(
      String(ts.logs.filter((l) => l.msg === 'mail').at(-1)?.data?.text ?? ''),
    )?.[1];
    expect(token).toBeTruthy();
    expect((await call('POST', '/verify', { token })).status).toBe(200);
    expect(await me(cookie)).toMatchObject({ roles: ['gm'], heldBack: [], verified: true });
  });

  it('always asks for it, even in log mode', async () => {
    await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
    const cookie = await staff();
    expect(await me(cookie)).toMatchObject({
      roles: [],
      heldBack: [{ role: 'gm', waitingFor: ['email'] }],
      verified: false,
    });
    const token = /token=([\w-]+)/.exec(
      String(ts.logs.filter((l) => l.msg === 'mail').at(-1)?.data?.text ?? ''),
    )![1];
    expect((await call('POST', '/verify', { token })).status).toBe(200);
    expect((await me(cookie)).roles).toEqual(['gm']);
  });

  it('off lifts the player features but never the gate on a staff role while mail is set up', async () => {
    await mailMode('smtp');
    await ts.server.settings.set('accounts', { emailConfirmation: 'off' });
    const cookie = await staff();
    expect(await me(cookie)).toMatchObject({
      roles: [],
      heldBack: [{ role: 'gm', waitingFor: ['email'] }],
      verified: true,
      confirmationRequired: false,
    });
    // With mail not set up, off lets the role count.
    await mailMode('log');
    expect(await me(cookie)).toMatchObject({ roles: ['gm'], heldBack: [] });
  });

  it('gives STAFF_EMAIL its role only once the email counts, so nothing is parked on a squatter', async () => {
    await mailMode('smtp');
    await call('POST', '/register', { email: 'sam@example.com', password: PASSWORD, ...SIGN_UP });
    const refused = await ts.server.executeCommand('accounts.role', {
      email: 'sam@example.com',
      role: 'admin',
      whenConfirmed: true,
    });
    expect(refused.ok).toBe(false);
    expect(await ts.server.db.query('SELECT 1 FROM accounts_roles')).toEqual([]);
    // Mail not set up any more: the squatter would count, so the role is given then.
    await mailMode('log');
    const granted = await ts.server.executeCommand('accounts.role', {
      email: 'sam@example.com',
      role: 'admin',
      whenConfirmed: true,
    });
    expect(granted.ok).toBe(true);
  });

  it('a password reset confirms the email and clears what an unconfirmed squatter set up', async () => {
    // Log mode, auto: the squatter can turn on an authenticator on an unconfirmed account.
    await call('POST', '/register', {
      email: 'ana@example.com',
      password: 'squatter password',
      ...SIGN_UP,
    });
    const squatter = (
      await call('POST', '/login', { email: 'ana@example.com', password: 'squatter password' })
    ).cookie!;
    const { secret } = (await call('POST', '/totp/setup', {}, squatter)).body as {
      secret: string;
    };
    expect(
      (
        await call(
          'POST',
          '/totp/enable',
          { code: totp(base32Decode(secret), Date.now()) },
          squatter,
        )
      ).status,
    ).toBe(200);
    // The address's owner resets the password from the link.
    ts.logs.length = 0;
    await call('POST', '/password/forgot', { email: 'ana@example.com' });
    const token = /token=([\w-]+)/.exec(
      String(ts.logs.filter((l) => l.msg === 'mail').at(-1)?.data?.text ?? ''),
    )![1];
    const reset = await call('POST', '/password/reset', { token, password: PASSWORD });
    expect(reset.body).toMatchObject({ removed: { authenticator: true } });
    const login = await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    expect((await me(login.cookie!)).confirmed).toBe(true);
  });

  it('keeps the first-login rule only where confirmation is asked for', async () => {
    await ts.server.settings.set('accounts', { requireVerifiedEmail: true });
    await call('POST', '/register', { email: 'bo@example.com', password: PASSWORD, ...SIGN_UP });
    // Log mode, auto: nothing to wait for, or no one could sign in.
    expect(
      (await call('POST', '/login', { email: 'bo@example.com', password: PASSWORD })).status,
    ).toBe(200);
    await mailMode('smtp');
    expect(
      (await call('POST', '/login', { email: 'bo@example.com', password: PASSWORD })).body.error,
    ).toBe('unverified');
  });

  it('says what a held-back role waits for: the email, the authenticator code, or both', async () => {
    await ts.server.settings.set('accounts', { emailConfirmation: 'always', totpRequired: true });
    const cookie = await staff();
    expect((await me(cookie)).heldBack).toEqual([
      { role: 'gm', waitingFor: ['email', 'two-step'] },
    ]);
    await call('POST', '/verify', {
      token: /token=([\w-]+)/.exec(
        String(ts.logs.filter((l) => l.msg === 'mail').at(-1)?.data?.text ?? ''),
      )![1],
    });
    // The email is done: only the code is left, and the editor can set it up from here.
    expect((await me(cookie)).heldBack).toEqual([{ role: 'gm', waitingFor: ['two-step'] }]);
    const { secret } = (await call('POST', '/totp/setup', {}, cookie)).body as { secret: string };
    const code = () => totp(base32Decode(secret), Date.now());
    expect((await call('POST', '/totp/enable', { code: code() }, cookie)).status).toBe(200);
    const login = await call('POST', '/login', {
      email: 'ana@example.com',
      password: PASSWORD,
      totp: code(),
    });
    expect(await me(login.cookie!)).toMatchObject({ roles: ['gm'], heldBack: [], mfa: true });
  });

  it('holds back only staff roles, and nothing without a role', async () => {
    await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
    await call('POST', '/register', { email: 'cy@example.com', password: PASSWORD, ...SIGN_UP });
    const login = await call('POST', '/login', { email: 'cy@example.com', password: PASSWORD });
    expect(await me(login.cookie!)).toMatchObject({ roles: [], heldBack: [] });
  });

  it('reads the mail mode at the moment it matters: a new session sees the change at once', async () => {
    await staff();
    await mailMode('smtp');
    const login = await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect(await me(login.cookie!)).toMatchObject({
      roles: [],
      heldBack: [{ role: 'gm', waitingFor: ['email'] }],
    });
    await mailMode('log');
    expect((await me(login.cookie!)).roles).toEqual(['gm']);
  });
});
