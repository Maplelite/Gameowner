import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectionClosedError, GameClient } from '@mmorpg/client-core';
import accounts, { base32Decode, totp } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';

let ts: TestServer;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts], { roles: { gm: ['gm.*'] } });
  await ts.server.start();
  // These tests are about confirming the email; mail is in log mode, where `auto` asks for
  // no confirmation (B3.1f, tested at the end).
  await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
});

afterEach(async () => {
  await ts.server.stop();
});

interface Reply {
  status: number;
  body: Record<string, unknown>;
  cookie?: string;
  headers: Headers;
}

async function call(method: string, path: string, body?: unknown, cookie?: string): Promise<Reply> {
  const res = await fetch(ts.server.url(`/api/accounts${path}`), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie') ?? undefined;
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
    cookie: setCookie?.split(';')[0],
    headers: res.headers,
  };
}

/** The development mailer logs mail; links carry the token. */
function lastLink(kind: 'verify' | 'reset' | 'second-password'): string {
  const mail = ts.logs.filter((l) => l.msg === 'mail').at(-1);
  const text = String(mail?.data?.text ?? '');
  const m = new RegExp(`/account/${kind}\\?token=([\\w-]+)`).exec(text);
  if (!m) throw new Error(`no ${kind} link in the last mail`);
  return m[1]!;
}

const PASSWORD = 'correct horse battery';

async function verifiedAccount(email = 'ana@example.com'): Promise<string> {
  expect((await call('POST', '/register', { email, password: PASSWORD, ...SIGN_UP })).status).toBe(
    201,
  );
  expect((await call('POST', '/verify', { token: lastLink('verify') })).status).toBe(200);
  const login = await call('POST', '/login', { email, password: PASSWORD });
  expect(login.status).toBe(200);
  return login.cookie!;
}

/** Another session of a verified account, as from a second browser. */
async function signIn(email = 'ana@example.com', cookie?: string): Promise<Reply> {
  const login = await call('POST', '/login', { email, password: PASSWORD }, cookie);
  expect(login.status).toBe(200);
  return login;
}

describe('registration and verification', () => {
  it('registers, signs in at once (play first), and confirms the email by a single-use link', async () => {
    expect(
      (
        await call('POST', '/register', {
          email: 'Ana@Example.com',
          password: PASSWORD,
          ...SIGN_UP,
        })
      ).status,
    ).toBe(201);
    // B3.1c: the player plays before confirming the email.
    const early = await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect(early.status).toBe(200);
    expect((await call('GET', '/me', undefined, early.cookie)).body).toMatchObject({
      verified: false,
    });
    const token = lastLink('verify');
    expect((await call('POST', '/verify', { token })).status).toBe(200);
    expect((await call('POST', '/verify', { token })).status).toBe(400); // single use
    const login = await call('POST', '/login', { email: 'ANA@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax; Max-Age=\d+/);
    const me = await call('GET', '/me', undefined, login.cookie);
    expect(me.body).toMatchObject({
      email: 'ana@example.com',
      verified: true,
      totp: false,
      roles: [],
    });
    expect((await call('GET', '/me')).status).toBe(401);
  });

  it('can still ask for a confirmed email before the first login', async () => {
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      requireVerifiedEmail: true,
    });
    await call('POST', '/register', { email: 'ana@example.com', password: PASSWORD, ...SIGN_UP });
    expect(
      await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD }),
    ).toMatchObject({
      status: 403,
      body: { error: 'unverified', messageKey: 'accounts.error.unverified' },
    });
    expect((await call('POST', '/verify', { token: lastLink('verify') })).status).toBe(200);
    expect(
      (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD })).status,
    ).toBe(200);
  });

  it('rejects bad input with reasons', async () => {
    const reg = (email: string, password = PASSWORD, acceptTerms = '1') =>
      call('POST', '/register', { email, password, ...SIGN_UP, acceptTerms });
    expect((await reg('not an email')).body.error).toBe('invalid_email');
    expect((await reg('b@example.com', 'short')).body.error).toBe('weak_password');
    expect((await reg('b@example.com', PASSWORD, '0')).body.error).toBe('terms_required');
    expect((await reg('b@example.com')).status).toBe(201);
    expect((await reg('B@EXAMPLE.COM')).status).toBe(409);
    expect((await call('POST', '/register', { email: 'x' })).body.error).toBe('bad_request');
  });
});

describe('login protection', () => {
  it('locks an email after repeated failures with a growing delay', async () => {
    await verifiedAccount();
    const wrong = () =>
      call('POST', '/login', { email: 'ana@example.com', password: 'wrong password!' });
    // Five free failures; the sixth is still checked and starts the lock.
    for (let i = 0; i < 6; i++) expect((await wrong()).status).toBe(401);
    const locked = await wrong();
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    // Even the right password waits out the lock.
    expect(
      (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD })).status,
    ).toBe(429);
  });

  it('resets a password by single-use link and signs out every session', async () => {
    const cookie = await verifiedAccount();
    expect((await call('POST', '/password/forgot', { email: 'nobody@example.com' })).status).toBe(
      202,
    );
    expect(ts.logs.filter((l) => l.msg === 'mail')).toHaveLength(1); // no mail for unknown emails
    await call('POST', '/password/forgot', { email: 'ana@example.com' });
    const token = lastLink('reset');
    expect(
      (await call('POST', '/password/reset', { token, password: 'a brand new password' })).status,
    ).toBe(200);
    expect(
      (await call('POST', '/password/reset', { token, password: 'another new password' })).status,
    ).toBe(400);
    expect((await call('GET', '/me', undefined, cookie)).status).toBe(401);
    expect(
      (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (await call('POST', '/login', { email: 'ana@example.com', password: 'a brand new password' }))
        .status,
    ).toBe(200);
  });

  it('rotates an old session token and retires the old one', async () => {
    const cookie = await verifiedAccount();
    expect((await call('POST', '/rotate', {}, cookie)).body).toEqual({ rotated: false });
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      rotateAfterMinutes: 0.00001,
    });
    await new Promise((r) => setTimeout(r, 20));
    const rotated = await call('POST', '/rotate', {}, cookie);
    expect(rotated.body).toEqual({ rotated: true });
    expect((await call('GET', '/me', undefined, cookie)).status).toBe(401);
    expect((await call('GET', '/me', undefined, rotated.cookie)).status).toBe(200);
  });
});

describe('game tickets', () => {
  it('lets the game client connect once per ticket', async () => {
    const cookie = await verifiedAccount();
    const ticket = String((await call('POST', '/ticket', {}, cookie)).body.ticket);
    const client = new GameClient();
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    const conn = ts.server.transport.connectionsApi().list()[0]!;
    expect(conn.session.accountId).toBe(1);
    client.close();
    const err = await new GameClient()
      .connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectionClosedError);
    expect((err as ConnectionClosedError).messageKey).toBe('accounts.error.invalid_ticket');
  });
});

describe('two-factor and roles', () => {
  it('requires the authenticator code once enabled, and gates privileged roles on it', async () => {
    const cookie = await verifiedAccount();
    await ts.server.executeCommand('accounts.role', { email: 'ana@example.com', role: 'gm' });
    await ts.server.settings.set('accounts', { emailConfirmation: 'always', totpRequired: true });
    expect((await call('GET', '/me', undefined, cookie)).body.roles).toEqual([]); // gm needs two-factor
    const { secret } = (await call('POST', '/totp/setup', {}, cookie)).body as { secret: string };
    const code = () => totp(base32Decode(secret), Date.now());
    expect((await call('POST', '/totp/enable', { code: '000000' }, cookie)).status).toBe(401);
    expect((await call('POST', '/totp/enable', { code: code() }, cookie)).status).toBe(200);
    const noCode = await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect(noCode.body.error).toBe('totp_required');
    const login = await call('POST', '/login', {
      email: 'ana@example.com',
      password: PASSWORD,
      totp: code(),
    });
    expect(login.body).toMatchObject({ mfa: true });
    expect((await call('GET', '/me', undefined, login.cookie)).body.roles).toEqual(['gm']);
  });

  it('matches the RFC 6238 test vector', () => {
    const secret = Buffer.from('12345678901234567890');
    expect(totp(secret, 59_000, 8)).toBe('94287082');
    expect(totp(secret, 1_111_111_109_000, 8)).toBe('07081804');
  });
});

describe('second password at character select (B3.1b)', () => {
  const ticket = (cookie: string) => call('POST', '/ticket', {}, cookie);
  const state = async (cookie: string) =>
    (await call('GET', '/me', undefined, cookie)).body.secondPassword;

  it('is asked once per session before play, once the player sets one', async () => {
    const first = await verifiedAccount();
    // Optional (the development default): nothing is asked until the player sets one.
    expect(await state(first)).toEqual({ mode: 'optional', set: false, passed: true });
    expect((await ticket(first)).status).toBe(200);
    expect(await call('POST', '/second-password', { secondPassword: 'abc' }, first)).toMatchObject({
      status: 400,
      body: {
        error: 'second_password_weak',
        messageKey: 'accounts.error.second_password_weak',
        params: { min: 6, max: 16 },
      },
    });
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      secondPasswordMaxLength: 64,
    });
    expect(
      (await call('POST', '/second-password', { secondPassword: PASSWORD }, first)).body.error,
    ).toBe('second_password_same');
    expect(
      (await call('POST', '/second-password', { secondPassword: '246810' }, first)).status,
    ).toBe(200);
    // The session that set it has typed it; a new session has not.
    expect(await state(first)).toEqual({ mode: 'optional', set: true, passed: true });
    expect((await ticket(first)).status).toBe(200);
    const second = (await signIn()).cookie!;
    expect(await state(second)).toEqual({ mode: 'optional', set: true, passed: false });
    expect(await ticket(second)).toMatchObject({
      status: 403,
      body: {
        error: 'second_password_required',
        messageKey: 'accounts.error.second_password_required',
      },
    });
    const verify = (secondPassword: string, cookie = second) =>
      call('POST', '/second-password/verify', { secondPassword }, cookie);
    expect((await verify('135791')).body.error).toBe('second_password_invalid');
    expect((await verify('246810')).status).toBe(200);
    expect((await ticket(second)).status).toBe(200);

    // Changing it needs the current one, and every other session types the new one.
    const change = (body: unknown) => call('POST', '/second-password', body, second);
    expect((await change({ secondPassword: '112233' })).body.error).toBe('second_password_invalid');
    expect((await change({ secondPassword: '112233', current: '246810' })).status).toBe(200);
    expect((await ticket(second)).status).toBe(200);
    expect((await ticket(first)).body.error).toBe('second_password_required');
    expect((await verify('246810', first)).body.error).toBe('second_password_invalid');
    expect((await verify('112233', first)).status).toBe(200);

    // Optional: it can be removed with the current one.
    const remove = (current: string) =>
      call('POST', '/second-password/remove', { current }, second);
    expect((await remove('246810')).body.error).toBe('second_password_invalid');
    expect((await remove('112233')).body).toEqual({ set: false });
    expect((await ticket((await signIn()).cookie!)).status).toBe(200);
  });

  it('locks wrong guesses with the growing delays of the login', async () => {
    await call('POST', '/second-password', { secondPassword: '246810' }, await verifiedAccount());
    const other = (await signIn()).cookie!;
    const guess = () =>
      call('POST', '/second-password/verify', { secondPassword: '000000' }, other);
    for (let i = 0; i < 6; i++) expect((await guess()).status).toBe(401);
    const locked = await guess();
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    // Even the right one waits out the lock.
    expect(
      (await call('POST', '/second-password/verify', { secondPassword: '246810' }, other)).status,
    ).toBe(429);
  });

  it('must be set before play where the game requires it, and cannot be removed; off asks nothing', async () => {
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      secondPassword: 'required',
    });
    const cookie = await verifiedAccount();
    expect(await state(cookie)).toEqual({ mode: 'required', set: false, passed: false });
    expect(await ticket(cookie)).toMatchObject({
      status: 403,
      body: { error: 'second_password_unset' },
    });
    await call('POST', '/second-password', { secondPassword: '246810' }, cookie);
    expect((await ticket(cookie)).status).toBe(200);
    expect(
      await call('POST', '/second-password/remove', { current: '246810' }, cookie),
    ).toMatchObject({ status: 409, body: { error: 'second_password_kept' } });

    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      secondPassword: 'off',
    });
    const later = (await signIn()).cookie!;
    expect(await state(later)).toEqual({ mode: 'off', set: true, passed: true });
    expect((await ticket(later)).status).toBe(200);
    expect(
      (await call('POST', '/second-password', { secondPassword: '999999' }, later)).body.error,
    ).toBe('second_password_off');
  });

  it('is replaced by a single-use link sent to the account email, which sets the new one', async () => {
    // Long enough to try the account password as one.
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      secondPasswordMaxLength: 64,
    });
    const cookie = await verifiedAccount();
    await call('POST', '/second-password', { secondPassword: '246810' }, cookie);
    // Someone who knows only the account password signs in, and asks for the link.
    const thief = (await signIn()).cookie!;
    expect((await ticket(thief)).status).toBe(403);
    expect((await call('POST', '/second-password/forgot', {}, thief)).status).toBe(202);
    const mail = ts.logs.filter((l) => l.msg === 'mail').at(-1)!;
    expect(mail.data).toMatchObject({
      to: 'ana@example.com',
      subject: 'Reset your Sample Realm second password',
    });
    const token = lastLink('second-password');
    // The link takes the new one itself; a refused value leaves it usable.
    const reset = (secondPassword: string) =>
      call('POST', '/second-password/reset', { token, secondPassword });
    expect((await reset('12')).body.error).toBe('second_password_weak');
    expect((await reset(PASSWORD)).body.error).toBe('second_password_same');
    expect((await reset('135790')).body).toEqual({ set: true });
    expect((await reset('135791')).status).toBe(400);
    // There was never a moment without one: the thief is still stopped, and every
    // session, the owner's too, types the new one.
    expect(await state(thief)).toEqual({ mode: 'optional', set: true, passed: false });
    expect((await ticket(thief)).status).toBe(403);
    expect(await state(cookie)).toEqual({ mode: 'optional', set: true, passed: false });
    expect(
      (await call('POST', '/second-password/verify', { secondPassword: '246810' }, cookie)).status,
    ).toBe(401);
    await call('POST', '/second-password/verify', { secondPassword: '135790' }, cookie);
    expect((await ticket(cookie)).status).toBe(200);
  });

  it('survives a token rotation: same session, same device, still passed', async () => {
    const cookie = await verifiedAccount();
    await call('POST', '/second-password', { secondPassword: '246810' }, cookie);
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      rotateAfterMinutes: 0.00001,
    });
    await new Promise((r) => setTimeout(r, 20));
    const rotated = await call('POST', '/rotate', {}, cookie);
    expect(rotated.body).toEqual({ rotated: true });
    expect((await ticket(rotated.cookie!)).status).toBe(200);
  });
});

describe('devices (B3.1b)', () => {
  /** The device cookie a login set, if any. */
  const deviceCookie = (r: Reply) =>
    /mmorpg_device=([\w-]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];

  it('gives each browser a long-lived device cookie and the game its hashed id', async () => {
    const ana = await verifiedAccount();
    await verifiedAccount('bo@example.com');
    const first = await signIn();
    const device = deviceCookie(first);
    expect(device).toMatch(/^[\w-]{40,}$/);
    expect(first.headers.get('set-cookie')).toMatch(/mmorpg_device=[\w-]+; Path=\/; HttpOnly/);
    // The same browser keeps its cookie, whichever account signs in.
    const bo = await signIn('bo@example.com', `mmorpg_device=${device}`);
    expect(deviceCookie(bo)).toBeUndefined();

    const deviceOf = async (cookie: string) => {
      const t = String((await call('POST', '/ticket', {}, cookie)).body.ticket);
      const client = new GameClient();
      await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: t });
      const conn = ts.server.transport
        .connectionsApi()
        .list()
        .find((c) => c.session.id === client.welcome!.sessionId)!;
      client.close();
      return conn.session.deviceId;
    };
    const one = await deviceOf(first.cookie!);
    expect(one).toMatch(/^[0-9a-f]{32}$/);
    expect(one).not.toContain(device);
    expect(await deviceOf(bo.cookie!)).toBe(one);
    // Another browser is another device; the first login of all had no cookie either.
    expect(await deviceOf((await signIn()).cookie!)).not.toBe(one);
    expect(await deviceOf(ana)).not.toBe(one);
  });

  it('limits sign-ups per address', async () => {
    const reg = (i: number) =>
      call('POST', '/register', {
        email: `p${i}@example.com`,
        password: PASSWORD,
        ...SIGN_UP,
      });
    for (let i = 0; i < 10; i++) expect((await reg(i)).status).toBe(201);
    expect(await reg(10)).toMatchObject({ status: 429, body: { error: 'rate_limited' } });
  });
});
