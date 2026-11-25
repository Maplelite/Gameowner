import { base32Decode, totp } from '@mmorpg/module-accounts';
import type { TestServer } from './server.js';

export const TEST_PASSWORD = 'correct horse battery';

/** The rest of the sign-up form (B3.2b): the default versions and an adult's birth date. */
export const SIGN_UP = {
  acceptTerms: '1',
  acceptPrivacy: '1',
  birthDate: '1990-04-12',
  country: 'US',
};

/**
 * Registers, verifies through the logged mail and signs in. Returns the session cookie.
 * With `device`, it signs in from the browser holding that device cookie (accounts, B3.1b).
 */
export async function signUp(
  ts: TestServer,
  email: string,
  options: { device?: string } = {},
): Promise<string> {
  const post = (path: string, body: unknown) =>
    fetch(ts.server.url(`/api/accounts${path}`), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(options.device && { cookie: `mmorpg_device=${options.device}` }),
      },
      body: JSON.stringify(body),
    });
  const registered = await post('/register', { email, password: TEST_PASSWORD, ...SIGN_UP });
  if (registered.status !== 201) throw new Error(`register ${email}: ${registered.status}`);
  const mail = ts.logs.filter((l) => l.msg === 'mail' && l.data?.to === email).at(-1);
  const token = /\/account\/verify\?token=([\w-]+)/.exec(String(mail?.data?.text ?? ''))?.[1];
  if (!token) throw new Error(`no verification mail for ${email}`);
  await post('/verify', { token });
  const login = await post('/login', { email, password: TEST_PASSWORD });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (login.status !== 200 || !cookie) throw new Error(`login ${email}: ${login.status}`);
  return cookie;
}

/**
 * Signs up and turns on two-step sign-in (an authenticator app), then logs in with a code,
 * so the session passed it (the settings screen needs that, B4.2c). Returns the cookie and
 * a way to make the next code, for logging in again.
 */
export async function signUpWithTwoStep(
  ts: TestServer,
  email: string,
): Promise<{ cookie: string; code(offsetMs?: number): string }> {
  const first = await signUp(ts, email);
  const post = (path: string, body: unknown, cookie?: string) =>
    fetch(ts.server.url(`/api/accounts${path}`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
      body: JSON.stringify(body),
    });
  const setup = await post('/totp/setup', {}, first);
  const { secret } = (await setup.json()) as { secret: string };
  const code = (offsetMs = 0) => totp(base32Decode(secret), Date.now() + offsetMs);
  const step = () => Math.floor(Date.now() / 30_000);
  const enabledAt = step();
  const enabled = await post('/totp/enable', { code: code() }, first);
  if (enabled.status !== 200) throw new Error(`two-step for ${email}: ${enabled.status}`);
  // On the hub a code is good once, the one that turned two-step on included: the sign-in takes the
  // step before (still good), or this one when the time moved on to a new step.
  const login = await post('/login', {
    email,
    password: TEST_PASSWORD,
    totp: step() === enabledAt ? code(-30_000) : code(),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (login.status !== 200 || !cookie) throw new Error(`login ${email}: ${login.status}`);
  return { cookie, code };
}
