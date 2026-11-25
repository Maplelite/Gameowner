import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import accounts, { base32Decode, totp, type AccountsApi } from '../src/index.js';
import { hashToken } from '../src/crypto.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';
import { CookieJar, FakeProvider, providerTrip } from '../../../tests/support/oidc.js';

let ts: TestServer;
let fake: FakeProvider;
let probe: ModuleContext;
const signedIn: { accountId: number; deviceId: string | null }[] = [];
const confirmedEvents: number[] = [];
/** The server's key for secrets (B4.2c), where the providers' client secrets are kept. */
const KEY = randomBytes(32).toString('base64');
const PASSWORD = 'correct horse battery';

/**
 * Trades, as B7.6 will: before an account acts it asks accounts whether its email is
 * confirmed, and its game messages ask the `accounts.verified` condition.
 */
const trade = defineModule({
  manifest: {
    id: 'trade-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { accounts: '^0.1.0' },
  },
  register(ctx) {
    probe = ctx;
    ctx.events.on(standardEvents.accountSignedIn, (e) => void signedIn.push(e));
    ctx.events.on(
      standardEvents.accountEmailConfirmed,
      (e) => void confirmedEvents.push(e.accountId),
    );
    ctx.http.route({
      method: 'POST',
      path: '/offer',
      access: 'signed-in',
      rateLimit: { perSecond: 10, burst: 50 },
      handler: async (req) => {
        const api = ctx.modules.api<AccountsApi>('accounts')!;
        if (!(await api.isVerified(req.session!.accountId))) {
          return {
            status: 403,
            body: { error: 'email_unconfirmed', messageKey: 'accounts.error.email_unconfirmed' },
          };
        }
        return { status: 200, body: { traded: true } };
      },
    });
  },
});

const base = () => ts.server.url('');

/** The accounts settings with the fake provider in a slot, and its secret entered. */
async function useProvider(
  slots: Record<string, unknown> = { other: fake.settings() },
  more: Record<string, unknown> = {},
): Promise<void> {
  await ts.server.settings.set('accounts', {
    emailConfirmation: 'always',
    publicUrl: base(),
    signIn: slots,
    ...more,
  });
  for (const slot of Object.keys(slots)) {
    const r = await ts.server.configAdmin.setSecret(
      'accounts',
      `signIn.${slot}.clientSecret`,
      fake.clientSecret,
      'test',
    );
    expect(r.ok).toBe(true);
  }
}

beforeEach(async () => {
  await resetDatabase();
  signedIn.length = 0;
  confirmedEvents.length = 0;
  fake = await FakeProvider.start();
  ts = testServer([accounts, trade], { secretsKey: KEY });
  await ts.server.start();
  await useProvider();
});

afterEach(async () => {
  await ts.server.stop();
  await fake.close();
});

interface Reply {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

/** A request from the browser holding `jar`'s cookies; its new cookies go into the jar. */
async function call(jar: CookieJar, method: string, path: string, body?: unknown): Promise<Reply> {
  const url = ts.server.url(path.startsWith('/api') ? path : `/api/accounts${path}`);
  const res = await fetch(url, {
    method,
    redirect: 'manual',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      cookie: jar.header(url),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  jar.take(res);
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    headers: res.headers,
  };
}

const mails = (to: string) => ts.logs.filter((l) => l.msg === 'mail' && l.data?.to === to);
/** The newest link of `kind` mailed to `to`. */
const link = (to: string, kind: string) => {
  const pattern = new RegExp(`/account/${kind}\\?token=([\\w-]+)`);
  for (const m of mails(to).reverse()) {
    const token = pattern.exec(String(m.data?.text ?? ''))?.[1];
    if (token) return token;
  }
  return undefined;
};

/** Registers with a password and signs in, without confirming the email. */
async function register(email: string, jar = new CookieJar()): Promise<CookieJar> {
  expect(
    (await call(jar, 'POST', '/register', { email, password: PASSWORD, ...SIGN_UP })).status,
  ).toBe(201);
  expect((await call(jar, 'POST', '/login', { email, password: PASSWORD })).status).toBe(200);
  return jar;
}

async function confirm(email: string): Promise<void> {
  const token = link(email, 'verify');
  expect(token).toBeTruthy();
  expect((await call(new CookieJar(), 'POST', '/verify', { token })).status).toBe(200);
}

const me = async (jar: CookieJar) => (await call(jar, 'GET', '/me')).body;

/** A provider sign-in that is a sign-up: the trip, then the sign-up questions. */
async function signUpWithProvider(
  provider = 'other',
  answers: Record<string, unknown> = SIGN_UP,
): Promise<CookieJar> {
  const jar = new CookieJar();
  const back = await providerTrip(ts.server, provider, jar);
  expect(Object.fromEntries(back.searchParams)).toEqual({ step: 'sign-up', provider });
  expect((await call(jar, 'POST', '/oauth/finish', answers)).status).toBe(200);
  return jar;
}

const verified = (accountId: number) =>
  probe.conditions.evaluate({ condition: 'accounts.verified' }, null, { data: { accountId } });

/** Two providers: the test one (`other`, ID tokens) and Discord's shape (a user page). */
const BOTH = () => ({
  other: fake.settings(),
  discord: fake.settings('oauth2', { label: 'Discord' }),
});

/** The browser plays: a ticket, and the game connection; `closed` says why it ended. */
async function inGame(jar: CookieJar): Promise<{ client: GameClient; closed: Promise<string> }> {
  const ticket = String((await call(jar, 'POST', '/ticket', {})).body.ticket);
  const client = new GameClient();
  const closed = new Promise<string>((done) => client.onClose(done));
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  return { client, closed };
}

/** Links a provider to the signed-in account of `jar`, as the account screen does. */
async function linkWith(jar: CookieJar, provider: string): Promise<URL> {
  const started = await call(jar, 'POST', `/oauth/${provider}/link`, {});
  expect(started.status).toBe(200);
  return providerTrip(ts.server, provider, jar, { url: String(started.body.url) });
}

/** Turns on the authenticator app of the signed-in account; returns its next code. */
async function authenticator(jar: CookieJar): Promise<() => string> {
  const secret = String((await call(jar, 'POST', '/totp/setup', {})).body.secret);
  const code = () => totp(base32Decode(secret), Date.now());
  expect((await call(jar, 'POST', '/totp/enable', { code: code() })).status).toBe(200);
  return code;
}

/** Where the callback sent the browser, as its query. */
const query = (url: URL) => Object.fromEntries(url.searchParams);

/** A trip's callback address, with its state and code, without following it. */
async function callbackOf(jar: CookieJar, provider = 'other'): Promise<string> {
  const begun = await call(jar, 'GET', `/oauth/${provider}/start`);
  const consent = await fetch(begun.headers.get('location')!, { redirect: 'manual' });
  const back = new URL(consent.headers.get('location')!);
  return back.pathname + back.search;
}

const errorOf = (reply: Reply) => new URL(reply.headers.get('location')!).searchParams.get('error');

describe('play first (B3.1c)', () => {
  it('lets a new player play at once, and confirm the email later', async () => {
    const jar = await register('ana@example.com');
    const { accountId } = await me(jar);
    expect(await me(jar)).toMatchObject({ verified: false, password: true, identities: [] });
    // Straight into the game: a ticket, and the game connection.
    const ticket = String((await call(jar, 'POST', '/ticket', {})).body.ticket);
    const client = new GameClient();
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });

    // An unconfirmed account cannot trade: the API and the condition both say no.
    expect(verified(accountId as number)).toBe(false);
    expect(await call(jar, 'POST', '/api/trade-probe/offer', {})).toMatchObject({
      status: 403,
      body: { error: 'email_unconfirmed', messageKey: 'accounts.error.email_unconfirmed' },
    });
    // The refusal's text is accounts' own string, the same for every module that refuses.
    expect(probe.strings.t('accounts.error.email_unconfirmed')).toMatch(
      /^Confirm your email first/,
    );
    // A lost link is sent again.
    const first = link('ana@example.com', 'verify');
    expect((await call(jar, 'POST', '/verify/resend', {})).status).toBe(202);
    expect(link('ana@example.com', 'verify')).not.toBe(first);

    await confirm('ana@example.com');
    expect(verified(accountId as number)).toBe(true);
    expect(confirmedEvents).toEqual([accountId]);
    expect((await call(jar, 'POST', '/api/trade-probe/offer', {})).status).toBe(200);
    expect(await me(jar)).toMatchObject({ verified: true });
    // Confirmed: no more links.
    const count = mails('ana@example.com').length;
    expect((await call(jar, 'POST', '/verify/resend', {})).status).toBe(202);
    expect(mails('ana@example.com')).toHaveLength(count);
    client.close();
  });

  it('still answers for players in the game after accounts is reloaded', async () => {
    const jar = await register('ana@example.com');
    await confirm('ana@example.com');
    const { accountId } = await me(jar);
    const ticket = String((await call(jar, 'POST', '/ticket', {})).body.ticket);
    const client = new GameClient();
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    expect(verified(accountId as number)).toBe(true);
    await ts.server.reloadModule('accounts', accounts);
    expect(verified(accountId as number)).toBe(true);
    client.close();
  });

  it('fails closed: an account it has not seen, or no account, is not confirmed', () => {
    expect(verified(12345)).toBe(false);
    expect(probe.conditions.evaluate({ condition: 'accounts.verified' }, null, {})).toBe(false);
  });

  it('sends no password or second-password reset, and sets up no authenticator, until the email is confirmed', async () => {
    const jar = await register('ana@example.com');
    expect((await call(jar, 'POST', '/second-password', { secondPassword: '135790' })).status).toBe(
      200,
    );
    // An authenticator app would lock the address's owner out of an account someone
    // else registered with it.
    for (const path of ['/totp/setup', '/totp/enable']) {
      expect(await call(jar, 'POST', path, { code: '000000' })).toMatchObject({
        status: 403,
        body: { error: 'email_unconfirmed' },
      });
    }
    // Nor does a reset link work, should one exist.
    const forged = 'a-reset-token-that-was-never-mailed-to-anyone';
    await ts.server.db.query(
      `INSERT INTO accounts_tokens (token_hash, account_id, kind, expires_at)
       VALUES ($1, $2, 'reset', now() + interval '1 hour')`,
      [hashToken(forged), (await me(jar)).accountId],
    );
    expect(
      (
        await call(new CookieJar(), 'POST', '/password/reset', {
          token: forged,
          password: PASSWORD,
        })
      ).body,
    ).toMatchObject({ error: 'invalid_token' });
    const before = mails('ana@example.com').length;
    // The same answer as for an unknown email: nothing is revealed. No reset link goes to an
    // unconfirmed address; a fresh confirmation link does (L16: play first never locks a player
    // out of an account that forgot its password before confirming).
    expect(
      (await call(new CookieJar(), 'POST', '/password/forgot', { email: 'ana@example.com' }))
        .status,
    ).toBe(202);
    expect(mails('ana@example.com')).toHaveLength(before + 1);
    expect(link('ana@example.com', 'reset')).toBeUndefined();
    expect(link('ana@example.com', 'verify')).toBeTruthy();
    expect(await call(jar, 'POST', '/second-password/forgot', {})).toMatchObject({
      status: 403,
      body: { error: 'email_unconfirmed' },
    });

    await confirm('ana@example.com');
    await call(new CookieJar(), 'POST', '/password/forgot', { email: 'ana@example.com' });
    expect(link('ana@example.com', 'reset')).toBeTruthy();
    expect((await call(jar, 'POST', '/second-password/forgot', {})).status).toBe(202);
    expect((await call(jar, 'POST', '/totp/setup', {})).status).toBe(200);
  });

  it('learns of a confirmation made by another process (the console) within a minute', async () => {
    const jar = await register('ana@example.com');
    const id = (await me(jar)).accountId as number;
    const playing = await inGame(jar);
    expect(verified(id)).toBe(false);
    // `pnpm console accounts.verify` runs a server of its own: the row changes under this one.
    await ts.server.db.query(
      'UPDATE accounts_accounts SET email_verified_at = now() WHERE id = $1',
      [id],
    );
    expect(verified(id)).toBe(false);
    await ts.server.jobs.run('accounts.refresh-verified'); // each minute
    expect(verified(id)).toBe(true);
    expect(confirmedEvents).toEqual([id]);
    await ts.server.jobs.run('accounts.refresh-verified');
    expect(confirmedEvents).toEqual([id]);
    playing.client.close();
  });

  it('counts staff roles only for a confirmed email', async () => {
    const jar = await register('gm@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'gm@example.com', role: 'admin' });
    await ts.server.executeCommand('accounts.role', { email: 'gm@example.com', role: 'tester' });
    expect((await me(jar)).roles).toEqual(['tester']);
    await confirm('gm@example.com');
    expect((await me(jar)).roles).toEqual(['admin', 'tester']);
  });

  it('asks no authenticator code with TWO_STEP=off (owner, 6 November: one person on their own computer)', async () => {
    await register('owner@example.com');
    await confirm('owner@example.com');
    await ts.server.db.query(
      `UPDATE accounts_accounts SET totp_secret = 'JBSWY3DPEHPK3PXP', totp_enabled_at = now()
       WHERE email = 'owner@example.com'`,
    );
    const login = (jar: CookieJar) =>
      call(jar, 'POST', '/login', { email: 'owner@example.com', password: PASSWORD });
    // Two-step on: the password alone is not enough.
    expect((await login(new CookieJar())).body).toMatchObject({ error: 'totp_required' });
    const before = process.env.TWO_STEP;
    process.env.TWO_STEP = 'off';
    try {
      const jar = new CookieJar();
      expect((await login(jar)).status).toBe(200);
      const rows = await ts.server.db.query<{ mfa: boolean }>(
        `SELECT s.mfa FROM accounts_sessions s JOIN accounts_accounts a ON a.id = s.account_id
         WHERE a.email = 'owner@example.com' ORDER BY s.id DESC LIMIT 1`,
      );
      // The session counts as checked, so the settings screen and staff roles work.
      expect(rows[0]?.mfa).toBe(true);
    } finally {
      if (before === undefined) delete process.env.TWO_STEP;
      else process.env.TWO_STEP = before;
    }
  });
});

describe('signing in with a provider (B3.1c)', () => {
  it('signs up through the age check and consent, and the next sign-in reaches the same account', async () => {
    const jar = new CookieJar();
    const back = await providerTrip(ts.server, 'other', jar);
    // Back on the client's page, with no code or token in its address.
    expect(back.origin + back.pathname).toBe(`${base()}/account/sign-in`);
    expect(Object.fromEntries(back.searchParams)).toEqual({ step: 'sign-up', provider: 'other' });
    // The client and secret went to the provider, with the PKCE verifier.
    expect(fake.exchanges.at(-1)).toMatchObject({
      client_id: 'game-web',
      client_secret: fake.clientSecret,
      redirect_uri: `${base()}/api/accounts/oauth/other/callback`,
    });
    expect(fake.exchanges.at(-1)!.code_verifier).toMatch(/^[\w-]{43}$/);
    expect((await call(jar, 'GET', '/oauth/pending')).body).toEqual({
      step: 'sign-up',
      provider: 'other',
      label: 'Test',
      email: 'ana@example.com',
      emailVerified: true,
      claims: false,
    });
    // No account until the questions are answered.
    expect(await ts.server.db.query('SELECT id FROM accounts_accounts')).toEqual([]);
    expect(
      (await call(jar, 'POST', '/oauth/finish', { ...SIGN_UP, acceptPrivacy: '0' })).body,
    ).toMatchObject({
      error: 'privacy_required',
    });
    // The terms too: an old version, or none.
    for (const acceptTerms of ['0', undefined]) {
      expect(
        (await call(jar, 'POST', '/oauth/finish', { ...SIGN_UP, acceptTerms })).body,
      ).toMatchObject({ error: 'terms_required' });
    }
    expect(await ts.server.db.query('SELECT id FROM accounts_accounts')).toEqual([]);
    const done = await call(jar, 'POST', '/oauth/finish', SIGN_UP);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ mfa: false });
    expect(jar.get('mmorpg_session')).toBeTruthy();
    expect(jar.get('mmorpg_device')).toBeTruthy();
    expect(jar.get('mmorpg_oauth')).toBeUndefined();
    const profile = await me(jar);
    expect(profile).toMatchObject({
      email: 'ana@example.com',
      // The provider vouched for the email: confirmed at once, so trading is open.
      verified: true,
      password: false,
      identities: [{ provider: 'other', label: 'Test', email: 'ana@example.com' }],
      consent: { needed: false },
    });
    const [row] = await ts.server.db.query<Record<string, unknown>>(
      'SELECT terms_version, privacy_version, age_checked_at FROM accounts_accounts',
    );
    expect(row).toMatchObject({ terms_version: '1', privacy_version: '1' });
    expect(row!.age_checked_at).toBeInstanceOf(Date);
    expect((await call(jar, 'POST', '/ticket', {})).status).toBe(200);
    expect((await call(jar, 'POST', '/api/trade-probe/offer', {})).status).toBe(200);
    // Signed in as a password login is: the event with its device, for security.
    expect(signedIn.at(-1)).toMatchObject({ accountId: profile.accountId });
    expect(signedIn.at(-1)!.deviceId).toMatch(/^[0-9a-f]{32}$/);

    // Another browser, the same person at the provider: the same account, no questions.
    const again = new CookieJar();
    const second = await providerTrip(ts.server, 'other', again);
    expect(Object.fromEntries(second.searchParams)).toEqual({ provider: 'other' });
    expect((await me(again)).accountId).toBe(profile.accountId);
    expect(await ts.server.db.query('SELECT id FROM accounts_accounts')).toHaveLength(1);
  });

  it('makes no account when the age check fails, and keeps turning that browser away', async () => {
    const jar = new CookieJar();
    await providerTrip(ts.server, 'other', jar);
    const young = `${new Date().getUTCFullYear() - 10}-01-01`;
    const refused = await call(jar, 'POST', '/oauth/finish', { ...SIGN_UP, birthDate: young });
    expect(refused.body).toMatchObject({ error: 'age_refused' });
    expect(jar.get('mmorpg_signup')).toBe('refused');
    expect(await ts.server.db.query('SELECT id FROM accounts_accounts')).toEqual([]);
    // The step is used up, and a new trip from this browser is refused whatever the date.
    expect((await call(jar, 'POST', '/oauth/finish', SIGN_UP)).body).toMatchObject({
      error: 'sign_in_expired',
    });
    await providerTrip(ts.server, 'other', jar);
    expect((await call(jar, 'POST', '/oauth/finish', SIGN_UP)).body).toMatchObject({
      error: 'age_refused',
    });
    expect(await ts.server.db.query('SELECT id FROM accounts_accounts')).toEqual([]);
  });

  it('links a provider to a password account; either way in reaches the one account', async () => {
    const jar = await register('ana@example.com');
    await confirm('ana@example.com');
    const id = (await me(jar)).accountId;
    // Another provider id with another email: linking does not need the same email.
    fake.user = { sub: 'person-9', email: 'ana.other@example.com', email_verified: true };
    const started = await call(jar, 'POST', '/oauth/other/link', {});
    expect(started.status).toBe(200);
    const back = await providerTrip(ts.server, 'other', jar, { url: String(started.body.url) });
    expect(Object.fromEntries(back.searchParams)).toEqual({ linked: 'other' });
    expect(String(mails('ana@example.com').at(-1)?.data?.subject)).toContain('A sign-in was added');
    expect((await me(jar)).identities).toMatchObject([
      { provider: 'other', email: 'ana.other@example.com' },
    ]);

    const byProvider = new CookieJar();
    await providerTrip(ts.server, 'other', byProvider);
    expect((await me(byProvider)).accountId).toBe(id);
    const byPassword = new CookieJar();
    await call(byPassword, 'POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect((await me(byPassword)).accountId).toBe(id);
  });

  it('links by email only when both the provider and the account confirmed it', async () => {
    const jar = await register('bo@example.com');
    await confirm('bo@example.com');
    fake.user = { sub: 'bo-at-provider', email: 'BO@example.com', email_verified: true };
    const signed = new CookieJar();
    const back = await providerTrip(ts.server, 'other', signed);
    expect(Object.fromEntries(back.searchParams)).toEqual({ provider: 'other' });
    expect((await me(signed)).accountId).toBe((await me(jar)).accountId);

    // A provider that does not vouch for the email gets no account by it.
    await register('cy@example.com');
    await confirm('cy@example.com');
    fake.user = { sub: 'not-cy', email: 'cy@example.com', email_verified: false };
    const other = new CookieJar();
    expect(
      Object.fromEntries((await providerTrip(ts.server, 'other', other)).searchParams),
    ).toEqual({ step: 'sign-up', provider: 'other' });
    expect((await call(other, 'POST', '/oauth/finish', SIGN_UP)).body).toMatchObject({
      error: 'email_taken',
    });
    // It signs up with another email, unconfirmed until its link (play first).
    const made = await call(other, 'POST', '/oauth/finish', {
      ...SIGN_UP,
      email: 'dee@example.com',
    });
    expect(made.status).toBe(200);
    expect(await me(other)).toMatchObject({ email: 'dee@example.com', verified: false });
    expect(link('dee@example.com', 'verify')).toBeTruthy();
  });

  it('asks for an email when the provider gives none', async () => {
    fake.user = { sub: 'no-mail' };
    const jar = new CookieJar();
    await providerTrip(ts.server, 'other', jar);
    expect((await call(jar, 'GET', '/oauth/pending')).body).toMatchObject({
      email: null,
      emailVerified: false,
    });
    expect((await call(jar, 'POST', '/oauth/finish', SIGN_UP)).body).toMatchObject({
      error: 'invalid_email',
    });
    expect(
      (await call(jar, 'POST', '/oauth/finish', { ...SIGN_UP, email: 'eve@example.com' })).status,
    ).toBe(200);
    expect(await me(jar)).toMatchObject({ email: 'eve@example.com', verified: false });
  });

  it('takes over an account that never confirmed the email the provider vouches for', async () => {
    await useProvider(BOTH());
    // Someone registered Ana's address first, set a second password, linked their own
    // Discord, and plays. (An authenticator app waits for a confirmed email now; one from
    // before that rule is in the row too.)
    const squatter = await register('ana@example.com');
    const squatted = (await me(squatter)).accountId as number;
    const squatterLink = link('ana@example.com', 'verify')!;
    await call(squatter, 'POST', '/second-password', { secondPassword: '135790' });
    fake.user = { sub: 'squatter-at-discord' };
    expect(query(await linkWith(squatter, 'discord'))).toEqual({ linked: 'discord' });
    await ts.server.db.query(
      `UPDATE accounts_accounts SET totp_secret = 'JBSWY3DPEHPK3PXP', totp_enabled_at = now()
       WHERE id = $1`,
      [squatted],
    );
    const playing = await inGame(squatter);

    fake.user = { sub: 'person-1', email: 'ana@example.com', email_verified: true };
    const jar = new CookieJar();
    // No authenticator code is asked: the account becomes Ana's as it is claimed.
    expect(query(await providerTrip(ts.server, 'other', jar))).toEqual({
      step: 'sign-up',
      provider: 'other',
    });
    expect((await call(jar, 'GET', '/oauth/pending')).body).toMatchObject({ claims: true });
    expect((await call(jar, 'POST', '/oauth/finish', SIGN_UP)).status).toBe(200);
    expect(await me(jar)).toMatchObject({
      accountId: squatted,
      verified: true,
      password: false,
      totp: false,
      secondPassword: { set: false },
      identities: [{ provider: 'other' }],
    });
    // The squatter is out of the game, signed out, and has no way back in: no password,
    // no Discord sign-in, no confirmation link.
    expect(await playing.closed).toBe('account_claimed');
    expect((await call(squatter, 'GET', '/me')).status).toBe(401);
    expect(
      (
        await call(new CookieJar(), 'POST', '/login', {
          email: 'ana@example.com',
          password: PASSWORD,
        })
      ).status,
    ).toBe(401);
    fake.user = { sub: 'squatter-at-discord' };
    expect(query(await providerTrip(ts.server, 'discord', new CookieJar()))).toEqual({
      step: 'sign-up',
      provider: 'discord',
    });
    expect(
      (await call(new CookieJar(), 'POST', '/verify', { token: squatterLink })).body,
    ).toMatchObject({ error: 'invalid_token' });
    // Ana's own next sign-in goes straight in.
    fake.user = { sub: 'person-1', email: 'ana@example.com', email_verified: true };
    const again = new CookieJar();
    expect(query(await providerTrip(ts.server, 'other', again))).toEqual({ provider: 'other' });
    expect((await me(again)).accountId).toBe(squatted);
  });

  it('refuses a missing, replayed or foreign state, and counts it like a failed login', async () => {
    const jar = new CookieJar();
    const begun = await call(jar, 'GET', '/oauth/other/start');
    expect(begun.status).toBe(302);
    expect(begun.headers.get('cache-control')).toBe('no-store');
    const consent = await fetch(begun.headers.get('location')!, { redirect: 'manual' });
    const callback = new URL(consent.headers.get('location')!);
    const path = callback.pathname + callback.search;

    // From another browser (no sign-in cookie): refused, and the state is gone.
    const thief = await call(new CookieJar(), 'GET', path);
    expect(thief.status).toBe(302);
    expect(new URL(thief.headers.get('location')!).searchParams.get('error')).toBe(
      'sign_in_failed',
    );
    const replay = await call(jar, 'GET', path);
    expect(new URL(replay.headers.get('location')!).searchParams.get('error')).toBe(
      'sign_in_failed',
    );
    const none = await call(jar, 'GET', '/oauth/other/callback?code=abc');
    expect(new URL(none.headers.get('location')!).searchParams.get('error')).toBe('sign_in_failed');
    const [attempts] = await ts.server.db.query<{ failures: number }>(
      "SELECT failures FROM accounts_login_attempts WHERE key = 'ip:127.0.0.1'",
    );
    expect(attempts!.failures).toBe(3);

    // A player who turns the provider down is told so.
    fake.deny = true;
    const denied = await providerTrip(ts.server, 'other', new CookieJar());
    expect(denied.searchParams.get('error')).toBe('sign_in_cancelled');
  });

  it("refuses someone else's callback in a browser that has a sign-in of its own on the way", async () => {
    // The attacker signs in at the provider, and stops before the game's callback.
    fake.user = { sub: 'attacker', email: 'mal@example.com', email_verified: true };
    const forged = await callbackOf(new CookieJar());
    const forgedLink = await callbackOf(new CookieJar());

    // Login forgery: the victim's browser started a sign-in, so it holds a binding cookie,
    // but not the one this state was made for.
    const victim = new CookieJar();
    await call(victim, 'GET', '/oauth/other/start');
    expect(victim.get('mmorpg_oauth')).toBeTruthy();
    expect(errorOf(await call(victim, 'GET', forged))).toBe('sign_in_failed');
    expect(victim.get('mmorpg_session')).toBeUndefined();
    expect(await ts.server.db.query('SELECT 1 FROM accounts_oauth_pending')).toEqual([]);

    // Link forgery: the signed-in victim started linking, and gets the attacker's callback.
    const ana = await register('ana@example.com');
    await confirm('ana@example.com');
    expect((await call(ana, 'POST', '/oauth/other/link', {})).status).toBe(200);
    expect(errorOf(await call(ana, 'GET', forgedLink))).toBe('sign_in_failed');
    expect((await me(ana)).identities).toEqual([]);
    expect(await ts.server.db.query('SELECT 1 FROM accounts_identities')).toEqual([]);
  });

  it('refuses a state that is ten minutes old, or made for another provider', async () => {
    await useProvider(BOTH());
    const jar = new CookieJar();
    const old = await callbackOf(jar);
    await ts.server.db.query(
      "UPDATE accounts_oauth_states SET expires_at = now() - interval '1 second'",
    );
    expect(errorOf(await call(jar, 'GET', old))).toBe('sign_in_failed');
    const discord = new CookieJar();
    const made = new URL(await callbackOf(discord, 'discord'), base());
    expect(errorOf(await call(discord, 'GET', `/oauth/other/callback${made.search}`))).toBe(
      'sign_in_failed',
    );
    // That state is still Discord's, for its own callback.
    expect(
      await ts.server.db.query(
        'SELECT provider FROM accounts_oauth_states WHERE expires_at > now()',
      ),
    ).toEqual([{ provider: 'discord' }]);
  });

  it('refuses provider sign-ins from a locked address, at every step', async () => {
    const code = await authenticator(await signUpWithProvider());
    const waiting = new CookieJar();
    expect(query(await providerTrip(ts.server, 'other', waiting))).toMatchObject({
      step: 'two-step',
    });
    const nonce = String(
      (await call(new CookieJar(), 'POST', '/oauth/other/nonce', {})).body.nonce,
    );
    await ts.server.db.query(
      `INSERT INTO accounts_login_attempts (key, failures, locked_until)
       VALUES ('ip:127.0.0.1', 9, now() + interval '5 minutes')`,
    );
    expect(
      (await providerTrip(ts.server, 'other', new CookieJar())).searchParams.get('error'),
    ).toBe('locked');
    const token = await call(new CookieJar(), 'POST', '/oauth/other/token', {
      idToken: fake.idToken({ nonce }),
    });
    expect(token).toMatchObject({ status: 429, body: { error: 'locked' } });
    expect(Number(token.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await call(waiting, 'POST', '/oauth/finish', { totp: code() })).toMatchObject({
      status: 429,
      body: { error: 'locked' },
    });
    expect(waiting.get('mmorpg_session')).toBeUndefined();
  });

  it('does not count a provider that is down, or a refused app secret, against the address', async () => {
    const trip = async () =>
      (await providerTrip(ts.server, 'other', new CookieJar())).searchParams.get('error');
    // More than the free failures in a row: none of them is the player's.
    fake.broken.token = 503;
    for (let i = 0; i < 7; i++) expect(await trip()).toBe('provider_unavailable');
    delete fake.broken.token;
    fake.broken.jwks = 500;
    expect(await trip()).toBe('provider_unavailable');
    delete fake.broken.jwks;
    const settings = fake.settings();
    await useProvider({
      other: {
        ...settings,
        endpoints: { ...settings.endpoints, tokenUrl: 'http://127.0.0.1:9/t' },
      },
    });
    expect(await trip()).toBe('provider_unavailable');
    await useProvider();
    await ts.server.configAdmin.setSecret('accounts', 'signIn.other.clientSecret', 'wrong', 'test');
    expect(await trip()).toBe('provider_unavailable');
    expect(await ts.server.db.query('SELECT key FROM accounts_login_attempts')).toEqual([]);
    expect(ts.logs.some((l) => l.msg.includes('did not answer, or refused the game'))).toBe(true);

    // A refusal counts; a provider sign-in that works clears it, as a login does.
    await useProvider();
    await call(new CookieJar(), 'GET', '/oauth/other/callback?code=abc');
    expect(await ts.server.db.query('SELECT key FROM accounts_login_attempts')).toEqual([
      { key: 'ip:127.0.0.1' },
    ]);
    await signUpWithProvider();
    expect(await ts.server.db.query('SELECT key FROM accounts_login_attempts')).toEqual([]);
  });

  it('refuses an ID token whose nonce is not the one it sent', async () => {
    fake.tamper = (claims) => ({ ...claims, nonce: 'someone-elses' });
    const back = await providerTrip(ts.server, 'other', new CookieJar());
    expect(back.searchParams.get('error')).toBe('sign_in_failed');
    fake.tamper = (claims) => ({ ...claims, aud: 'another-game' });
    expect(
      (await providerTrip(ts.server, 'other', new CookieJar())).searchParams.get('error'),
    ).toBe('sign_in_failed');
    fake.tamper = null;
    expect((await providerTrip(ts.server, 'other', new CookieJar())).searchParams.get('step')).toBe(
      'sign-up',
    );
  });

  it('signs in through the user page of a provider without ID tokens (Discord)', async () => {
    await useProvider({ discord: fake.settings('oauth2', { label: 'Discord' }) });
    expect((await call(new CookieJar(), 'GET', '/oauth/providers')).body).toEqual({
      providers: [{ id: 'discord', label: 'Discord' }],
    });
    fake.user = { sub: '80351110224678912', email: 'nelly@example.com', email_verified: true };
    const jar = await signUpWithProvider('discord');
    expect(await me(jar)).toMatchObject({
      email: 'nelly@example.com',
      verified: true,
      identities: [{ provider: 'discord', label: 'Discord' }],
    });
    expect((await call(new CookieJar(), 'GET', '/oauth/other/start')).status).toBe(404);
  });

  it('asks an account with an authenticator app for its code after the provider', async () => {
    const jar = await signUpWithProvider();
    const setup = await call(jar, 'POST', '/totp/setup', {});
    const secret = String(setup.body.secret);
    const code = () => totp(base32Decode(secret), Date.now());
    expect((await call(jar, 'POST', '/totp/enable', { code: code() })).status).toBe(200);

    const next = new CookieJar();
    const back = await providerTrip(ts.server, 'other', next);
    expect(Object.fromEntries(back.searchParams)).toEqual({ step: 'two-step', provider: 'other' });
    expect(next.get('mmorpg_session')).toBeUndefined();
    expect((await call(next, 'POST', '/oauth/finish', {})).body).toMatchObject({
      error: 'totp_required',
    });
    expect((await call(next, 'POST', '/oauth/finish', { totp: '000000' })).body).toMatchObject({
      error: 'totp_invalid',
    });
    const done = await call(next, 'POST', '/oauth/finish', { totp: code() });
    expect(done.body).toMatchObject({ mfa: true });
    expect((await me(next)).accountId).toBe((await me(jar)).accountId);
  });

  it('does not ask a trusted device for the code after the provider, and another browser still is asked', async () => {
    const jar = await signUpWithProvider();
    const setup = await call(jar, 'POST', '/totp/setup', {});
    const code = () => totp(base32Decode(String(setup.body.secret)), Date.now());
    expect((await call(jar, 'POST', '/totp/enable', { code: code() })).status).toBe(200);

    // The code with "Trust this device" ticked, at the provider's last step.
    const mine = new CookieJar();
    await providerTrip(ts.server, 'other', mine);
    const done = await call(mine, 'POST', '/oauth/finish', { totp: code(), trustDevice: true });
    expect(done.status).toBe(200);
    expect(mine.get('mmorpg_trust')).toBeTruthy();

    // Back through the provider on that browser: straight in, with no code.
    await call(mine, 'POST', '/logout', {});
    const back = await providerTrip(ts.server, 'other', mine);
    expect(back.searchParams.get('step')).toBeNull();
    expect(await me(mine)).toMatchObject({ mfa: true, trusted: true });

    // Another browser is asked; so is one with the device cookie but no trust token.
    const other = new CookieJar();
    expect((await providerTrip(ts.server, 'other', other)).searchParams.get('step')).toBe(
      'two-step',
    );
    const copied = new CookieJar();
    copied.set('mmorpg_device', mine.get('mmorpg_device')!);
    expect((await providerTrip(ts.server, 'other', copied)).searchParams.get('step')).toBe(
      'two-step',
    );
  });

  it('keeps the second password and consent gates for a provider sign-in', async () => {
    const jar = await signUpWithProvider();
    await call(jar, 'POST', '/second-password', { secondPassword: '135790' });
    const next = new CookieJar();
    await providerTrip(ts.server, 'other', next);
    expect((await call(next, 'POST', '/ticket', {})).body).toMatchObject({
      error: 'second_password_required',
    });
    await call(next, 'POST', '/second-password/verify', { secondPassword: '135790' });
    expect((await call(next, 'POST', '/ticket', {})).status).toBe(200);
    await useProvider({ other: fake.settings() }, { termsVersion: '2' });
    expect((await call(next, 'POST', '/ticket', {})).body).toMatchObject({
      error: 'consent_required',
    });
  });

  it('unlinks a sign-in, but never the last way in, and keeps one provider id to one account', async () => {
    await useProvider({
      other: fake.settings(),
      discord: fake.settings('oauth2', { label: 'Discord' }),
    });
    const jar = await signUpWithProvider();
    expect((await call(jar, 'POST', '/oauth/other/unlink', {})).body).toMatchObject({
      error: 'last_sign_in',
    });
    expect((await call(jar, 'POST', '/oauth/discord/unlink', {})).body).toMatchObject({
      error: 'not_linked',
    });
    fake.user = { sub: 'discord-ana', email: 'ana@example.com', email_verified: true };
    const started = await call(jar, 'POST', '/oauth/discord/link', {});
    await providerTrip(ts.server, 'discord', jar, { url: String(started.body.url) });
    expect((await call(jar, 'POST', '/oauth/other/unlink', {})).status).toBe(200);
    expect((await me(jar)).identities).toMatchObject([{ provider: 'discord' }]);

    // Bo cannot link the provider id that is Ana's.
    const bo = await register('bo@example.com');
    const linking = await call(bo, 'POST', '/oauth/discord/link', {});
    const back = await providerTrip(ts.server, 'discord', bo, { url: String(linking.body.url) });
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: 'identity_taken' });
    expect((await me(bo)).identities).toEqual([]);
  });

  it('deletes an account without a password by a mailed link, and the purge frees its sign-in', async () => {
    const jar = await signUpWithProvider();
    const { accountId } = await me(jar);
    expect(await call(jar, 'POST', '/delete', {})).toMatchObject({
      status: 202,
      body: { mailed: true },
    });
    const token = link('ana@example.com', 'delete');
    expect((await call(new CookieJar(), 'POST', '/delete/confirm', { token })).status).toBe(200);
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days' WHERE id = $1",
      [accountId],
    );
    expect(await ts.server.executeCommand('accounts.purge', {})).toEqual({
      ok: true,
      output: 'purged 1',
    });
    expect(await ts.server.db.query('SELECT * FROM accounts_identities')).toEqual([]);
    expect(verified(accountId as number)).toBe(false);
    // The same person signing in again starts over.
    const back = await providerTrip(ts.server, 'other', new CookieJar());
    expect(back.searchParams.get('step')).toBe('sign-up');
  });

  it('shows only providers that are turned on, by id and label; others do not exist', async () => {
    const list = await call(new CookieJar(), 'GET', '/oauth/providers');
    expect(list.body).toEqual({ providers: [{ id: 'other', label: 'Test' }] });
    expect(JSON.stringify(list.body)).not.toContain(fake.clientSecret);
    expect((await call(new CookieJar(), 'GET', '/oauth/google/start')).status).toBe(404);
    expect(
      (await call(new CookieJar(), 'GET', '/oauth/nowhere/callback?code=x&state=y')).status,
    ).toBe(404);
    await useProvider({ other: { ...fake.settings(), enabled: false } });
    expect((await call(new CookieJar(), 'GET', '/oauth/providers')).body).toEqual({
      providers: [],
    });
    expect((await call(new CookieJar(), 'GET', '/oauth/other/start')).status).toBe(404);
  });
});

describe("an app's own sign-in with an ID token (B11.1 will use it)", () => {
  const nonce = async () =>
    String((await call(new CookieJar(), 'POST', '/oauth/other/nonce', {})).body.nonce);
  const post = (idToken: string, jar = new CookieJar()) =>
    call(jar, 'POST', '/oauth/other/token', { idToken });

  it('signs up and in with a token for the app, carrying a nonce from the server', async () => {
    const jar = new CookieJar();
    // Google's Android sign-in names the app's client id as the audience.
    const first = await post(fake.idToken({ nonce: await nonce(), aud: 'game-android' }), jar);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({
      step: 'sign-up',
      email: 'ana@example.com',
      emailVerified: true,
    });
    const done = await call(new CookieJar(), 'POST', '/oauth/finish', {
      ...SIGN_UP,
      pending: first.body.pending,
    });
    expect(done.status).toBe(200);
    const again = new CookieJar();
    expect((await post(fake.idToken({ nonce: await nonce() }), again)).status).toBe(200);
    expect((await me(again)).identities).toMatchObject([{ provider: 'other' }]);

    // The provider changed its key: the new one is fetched.
    fake.rotate();
    expect((await post(fake.idToken({ nonce: await nonce() }))).status).toBe(200);
  });

  it('refuses forged, foreign, expired and replayed tokens', async () => {
    // Each refusal counts against the address; here it may refuse many in a row.
    await useProvider({ other: fake.settings() }, { freeFailures: 100 });
    const now = Math.floor(Date.now() / 1000);
    const forger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const used = await nonce();
    expect((await post(fake.idToken({ nonce: used }))).status).toBe(202);
    const refused = [
      fake.idToken({ nonce: used }), // replayed nonce
      fake.idToken({}), // no nonce
      fake.idToken({ nonce: 'made-up' }),
      fake.idToken({ nonce: await nonce(), aud: 'another-game' }),
      fake.idToken({ nonce: await nonce(), iss: 'https://evil.example.com' }),
      fake.idToken({ nonce: await nonce(), exp: now - 3600 }),
      fake.idToken({ nonce: await nonce() }, { key: forger }),
      fake.idToken({ nonce: await nonce() }, { header: { alg: 'none' }, unsigned: true }),
      fake.idToken({ nonce: await nonce() }, { header: { alg: 'HS256' } }),
      fake.idToken({ nonce: await nonce() }, { header: { kid: 'unknown' } }),
      'not.a.token',
    ];
    for (const token of refused) {
      expect((await post(token)).body).toMatchObject({
        error: 'sign_in_failed',
        messageKey: 'accounts.error.sign_in_failed',
        params: { provider: 'Test' },
      });
    }
  });
});

describe('the settings screen (B4.2c) for sign-in providers', () => {
  it('shows each redirect address, checks a provider before it is on, and binds the secret', async () => {
    const group = (await ts.server.configAdmin.group('accounts'))!;
    expect(group.notes['signIn.google']).toEqual({
      text: "Redirect address to enter in the provider's console:",
      value: `${base()}/api/accounts/oauth/google/callback`,
    });
    expect(JSON.stringify(group.value)).not.toContain(fake.clientSecret);
    expect(group.secrets.find((s) => s.path === 'signIn.other.clientSecret')).toMatchObject({
      set: true,
    });
    const saved = await ts.server.configAdmin.save(
      'accounts',
      { signIn: { google: { enabled: true } } },
      { by: 'test', revision: group.revision },
    );
    expect(saved).toMatchObject({
      ok: false,
      error: 'invalid',
      issues: [{ path: 'signIn.google.clientId', message: 'Needed to turn it on.' }],
    });
    // Pointing the token address elsewhere clears the secret, so it cannot be sent there.
    const moved = await ts.server.configAdmin.save(
      'accounts',
      { signIn: { other: { endpoints: { tokenUrl: 'https://elsewhere.example.com/token' } } } },
      { by: 'test', revision: group.revision },
    );
    expect(moved).toMatchObject({ ok: true, clearedSecrets: ['signIn.other.clientSecret'] });
  });
});

describe('whoever registered an address first (B3.1c, play first)', () => {
  it("loses what it set up once the address's owner confirms it and resets the password", async () => {
    await useProvider(BOTH());
    // Someone registers Ana's address, sets a second password, links their Discord, and
    // plays. (An authenticator from before it waited for a confirmed email, too.)
    const squatter = await register('ana@example.com');
    const id = (await me(squatter)).accountId as number;
    await call(squatter, 'POST', '/second-password', { secondPassword: '135790' });
    fake.user = { sub: 'squatter-at-discord' };
    expect(query(await linkWith(squatter, 'discord'))).toEqual({ linked: 'discord' });
    await ts.server.db.query(
      `UPDATE accounts_accounts SET totp_secret = 'JBSWY3DPEHPK3PXP', totp_enabled_at = now()
       WHERE id = $1`,
      [id],
    );
    const playing = await inGame(squatter);

    // Ana cannot sign up with it; her mail says how to make the account hers.
    const own = { email: 'ana@example.com', password: 'anas own password' };
    expect(
      (await call(new CookieJar(), 'POST', '/register', { ...own, ...SIGN_UP })).body,
    ).toMatchObject({ error: 'email_taken' });
    const welcome = mails('ana@example.com').find((m) =>
      String(m.data?.subject).startsWith('Confirm your email'),
    );
    expect(String(welcome?.data?.text)).toContain('then choose Forgot your password');
    await confirm('ana@example.com');
    await call(new CookieJar(), 'POST', '/password/forgot', { email: own.email });
    const reset = await call(new CookieJar(), 'POST', '/password/reset', {
      token: link('ana@example.com', 'reset'),
      password: own.password,
    });
    expect(reset).toMatchObject({
      status: 200,
      body: { removed: { signIns: ['Discord'], secondPassword: true, authenticator: true } },
    });

    // The squatter is out: of the game, signed out, and its Discord sign-in is gone.
    expect(await playing.closed).toBe('password_reset');
    expect((await call(squatter, 'GET', '/me')).status).toBe(401);
    expect(query(await providerTrip(ts.server, 'discord', new CookieJar()))).toEqual({
      step: 'sign-up',
      provider: 'discord',
    });
    // Ana logs in with no code asked, and sets things up herself.
    const ana = new CookieJar();
    expect((await call(ana, 'POST', '/login', own)).status).toBe(200);
    expect(await me(ana)).toMatchObject({
      accountId: id,
      totp: false,
      identities: [],
      secondPassword: { set: false },
    });
  });

  it('keeps what the player set up after the email was confirmed', async () => {
    await useProvider(BOTH());
    const jar = await register('ana@example.com');
    await confirm('ana@example.com');
    await call(jar, 'POST', '/second-password', { secondPassword: '135790' });
    fake.user = { sub: 'ana-at-discord' };
    await linkWith(jar, 'discord');
    const code = await authenticator(jar);
    await call(new CookieJar(), 'POST', '/password/forgot', { email: 'ana@example.com' });
    const reset = await call(new CookieJar(), 'POST', '/password/reset', {
      token: link('ana@example.com', 'reset'),
      password: 'a brand new password',
    });
    expect(reset.body).toMatchObject({
      removed: { signIns: [], secondPassword: false, authenticator: false },
    });
    const fresh = new CookieJar();
    expect(
      (
        await call(fresh, 'POST', '/login', {
          email: 'ana@example.com',
          password: 'a brand new password',
          totp: code(),
        })
      ).status,
    ).toBe(200);
    expect(await me(fresh)).toMatchObject({
      totp: true,
      identities: [{ provider: 'discord' }],
      secondPassword: { set: true },
    });
  });

  it('lets an account made with a provider set a password once its email is confirmed', async () => {
    // The provider vouched for the email: its sign-in came with the confirmed address.
    await signUpWithProvider();
    await call(new CookieJar(), 'POST', '/password/forgot', { email: 'ana@example.com' });
    const first = await call(new CookieJar(), 'POST', '/password/reset', {
      token: link('ana@example.com', 'reset'),
      password: PASSWORD,
    });
    expect(first.body).toMatchObject({ removed: { signIns: [] } });
    const byPassword = new CookieJar();
    await call(byPassword, 'POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect(await me(byPassword)).toMatchObject({
      password: true,
      identities: [{ provider: 'other' }],
    });
    // With a password, its last provider can go.
    expect((await call(byPassword, 'POST', '/oauth/other/unlink', {})).status).toBe(200);

    // A typed email: no reset until its link is opened; then the provider, linked before
    // the address was confirmed, goes with the reset (it may have been someone else's).
    fake.user = { sub: 'no-mail' };
    const typed = new CookieJar();
    await providerTrip(ts.server, 'other', typed);
    await call(typed, 'POST', '/oauth/finish', { ...SIGN_UP, email: 'eve@example.com' });
    await call(new CookieJar(), 'POST', '/password/forgot', { email: 'eve@example.com' });
    expect(link('eve@example.com', 'reset')).toBeUndefined();
    await confirm('eve@example.com');
    await call(new CookieJar(), 'POST', '/password/forgot', { email: 'eve@example.com' });
    const reset = await call(new CookieJar(), 'POST', '/password/reset', {
      token: link('eve@example.com', 'reset'),
      password: PASSWORD,
    });
    expect(reset.body).toMatchObject({ removed: { signIns: ['Test'] } });
    const eve = new CookieJar();
    expect(
      (await call(eve, 'POST', '/login', { email: 'eve@example.com', password: PASSWORD })).status,
    ).toBe(200);
    // Linked again, now that the address is hers, it stays.
    expect(query(await linkWith(eve, 'other'))).toEqual({ linked: 'other' });
  });
});

describe('provider sign-in, more cases (B3.1c)', () => {
  it('asks for an email when the provider vouches for one it does not give, or one that is not valid', async () => {
    await useProvider({ discord: fake.settings('oauth2', { label: 'Discord' }) });
    fake.user = { sub: 'phone-only', email_verified: true };
    const jar = new CookieJar();
    await providerTrip(ts.server, 'discord', jar);
    expect((await call(jar, 'GET', '/oauth/pending')).body).toMatchObject({
      email: null,
      emailVerified: false,
    });
    const typed = { ...SIGN_UP, email: 'fay@example.com' };
    expect((await call(jar, 'POST', '/oauth/finish', typed)).status).toBe(200);
    expect(await me(jar)).toMatchObject({ email: 'fay@example.com', verified: false });

    fake.user = { sub: 'odd-mail', email: 'not an email', email_verified: true };
    const odd = new CookieJar();
    await providerTrip(ts.server, 'discord', odd);
    expect((await call(odd, 'GET', '/oauth/pending')).body).toMatchObject({
      email: 'not an email',
      emailVerified: false,
    });
    const fixed = { ...SIGN_UP, email: 'gus@example.com' };
    expect((await call(odd, 'POST', '/oauth/finish', fixed)).status).toBe(200);
    expect(await me(odd)).toMatchObject({ email: 'gus@example.com', verified: false });
  });

  it('reads the email fields of the settings for ID tokens too, so the owner can distrust one', async () => {
    await register('bo@example.com');
    await confirm('bo@example.com');
    const slot = fake.settings();
    await useProvider({ other: { ...slot, endpoints: { ...slot.endpoints, emailVerified: '' } } });
    fake.user = { sub: 'not-bo', email: 'bo@example.com', email_verified: true };
    const jar = new CookieJar();
    expect(query(await providerTrip(ts.server, 'other', jar))).toEqual({
      step: 'sign-up',
      provider: 'other',
    });
    expect((await call(jar, 'GET', '/oauth/pending')).body).toMatchObject({
      email: 'bo@example.com',
      emailVerified: false,
      claims: false,
    });
    // A claim of another name, when the settings say so.
    await useProvider({
      other: { ...slot, endpoints: { ...slot.endpoints, emailVerified: 'checked' } },
    });
    fake.user = { sub: 'bo-at-provider', email: 'bo@example.com' };
    fake.tamper = (claims) => ({ ...claims, checked: true });
    const signed = new CookieJar();
    expect(query(await providerTrip(ts.server, 'other', signed))).toEqual({ provider: 'other' });
    expect((await me(signed)).email).toBe('bo@example.com');
  });

  it('counts only sign-ins that work as a way in, and lists the ones turned off', async () => {
    await useProvider(BOTH());
    const jar = await signUpWithProvider();
    fake.user = { sub: 'ana-at-discord' };
    await linkWith(jar, 'discord');
    // The owner turns Discord off.
    const both = BOTH();
    await useProvider({ ...both, discord: { ...both.discord, enabled: false } });
    expect((await me(jar)).identities).toMatchObject([
      { provider: 'other', available: true },
      { provider: 'discord', available: false },
    ]);
    expect((await call(jar, 'POST', '/oauth/other/unlink', {})).body).toMatchObject({
      error: 'last_sign_in',
    });
    // The one turned off can go: it was no way in.
    expect((await call(jar, 'POST', '/oauth/discord/unlink', {})).status).toBe(200);
    expect((await me(jar)).identities).toMatchObject([{ provider: 'other' }]);
  });

  it('keeps one sign-in per provider: another person there with the same email is told so', async () => {
    await signUpWithProvider();
    fake.user = { sub: 'person-2', email: 'ana@example.com', email_verified: true };
    expect(query(await providerTrip(ts.server, 'other', new CookieJar()))).toMatchObject({
      error: 'provider_linked',
    });
  });

  it('makes the account but waits for the link where the game asks for a confirmed email first', async () => {
    await useProvider({ other: fake.settings() }, { requireVerifiedEmail: true });
    fake.user = { sub: 'no-mail' };
    const jar = new CookieJar();
    await providerTrip(ts.server, 'other', jar);
    expect(
      await call(jar, 'POST', '/oauth/finish', { ...SIGN_UP, email: 'hal@example.com' }),
    ).toMatchObject({ status: 403, body: { error: 'unverified' } });
    expect(jar.get('mmorpg_session')).toBeUndefined();
    expect(await ts.server.db.query('SELECT provider FROM accounts_identities')).toEqual([
      { provider: 'other' },
    ]);
    expect(
      (await providerTrip(ts.server, 'other', new CookieJar())).searchParams.get('error'),
    ).toBe('unverified');
    await confirm('hal@example.com');
    const after = new CookieJar();
    expect(query(await providerTrip(ts.server, 'other', after))).toEqual({ provider: 'other' });
    expect(await me(after)).toMatchObject({ email: 'hal@example.com', verified: true });
  });

  it('does not hold a sign-in for the link where confirmation is not asked for (B3.1f)', async () => {
    await useProvider(
      { other: fake.settings() },
      { requireVerifiedEmail: true, emailConfirmation: 'auto' },
    );
    fake.user = { sub: 'no-mail' };
    const jar = new CookieJar();
    await providerTrip(ts.server, 'other', jar);
    expect(
      await call(jar, 'POST', '/oauth/finish', { ...SIGN_UP, email: 'ivy@example.com' }),
    ).toMatchObject({ status: 200 });
    expect(jar.get('mmorpg_session')).toBeDefined();
    // Every later sign-in with it works too, with the link only in the log.
    const again = new CookieJar();
    expect(query(await providerTrip(ts.server, 'other', again))).toEqual({ provider: 'other' });
  });

  it('lets the last step wait fifteen minutes and work once; the job clears what is spent', async () => {
    const late = new CookieJar();
    await providerTrip(ts.server, 'other', late);
    await ts.server.db.query(
      "UPDATE accounts_oauth_pending SET expires_at = now() - interval '1 second'",
    );
    expect(await call(late, 'GET', '/oauth/pending')).toMatchObject({
      status: 400,
      body: { error: 'sign_in_expired' },
    });
    expect((await call(late, 'POST', '/oauth/finish', SIGN_UP)).body).toMatchObject({
      error: 'sign_in_expired',
    });

    const nonce = String(
      (await call(new CookieJar(), 'POST', '/oauth/other/nonce', {})).body.nonce,
    );
    const first = await call(new CookieJar(), 'POST', '/oauth/other/token', {
      idToken: fake.idToken({ nonce }),
    });
    const answers = { ...SIGN_UP, pending: first.body.pending };
    expect((await call(new CookieJar(), 'POST', '/oauth/finish', answers)).status).toBe(200);
    expect((await call(new CookieJar(), 'POST', '/oauth/finish', answers)).body).toMatchObject({
      error: 'sign_in_expired',
    });

    await call(new CookieJar(), 'GET', '/oauth/other/start');
    await ts.server.db.query(
      "UPDATE accounts_oauth_states SET expires_at = now() - interval '1 second'",
    );
    await ts.server.jobs.run('accounts.purge-expired');
    expect(await ts.server.db.query('SELECT 1 FROM accounts_oauth_pending')).toEqual([]);
    expect(await ts.server.db.query('SELECT 1 FROM accounts_oauth_states')).toEqual([]);
  });

  it('gives no nonce or token sign-in for a provider without ID tokens', async () => {
    await useProvider({ discord: fake.settings('oauth2', { label: 'Discord' }) });
    expect(await call(new CookieJar(), 'POST', '/oauth/discord/nonce', {})).toMatchObject({
      status: 404,
      body: { error: 'provider_unknown' },
    });
    expect(
      await call(new CookieJar(), 'POST', '/oauth/discord/token', { idToken: fake.idToken() }),
    ).toMatchObject({ status: 404, body: { error: 'provider_unknown' } });
  });
});

describe('deleting an account that has no password (B3.1c)', () => {
  it('confirms by signing in again with its provider; another person there confirms nothing', async () => {
    const jar = await signUpWithProvider();
    const { accountId } = await me(jar);
    const deleting = async () =>
      (
        await ts.server.db.query<{ at: Date | null }>(
          'SELECT deletion_requested_at AS at FROM accounts_accounts WHERE id = $1',
          [accountId],
        )
      )[0]!.at;
    fake.user = { sub: 'someone-else', email: 'zed@example.com', email_verified: true };
    const wrong = await call(jar, 'POST', '/oauth/other/delete', {});
    expect(wrong.status).toBe(200);
    expect(
      query(await providerTrip(ts.server, 'other', jar, { url: String(wrong.body.url) })),
    ).toMatchObject({ error: 'not_linked' });
    expect(await deleting()).toBeNull();

    fake.user = { sub: 'person-1', email: 'ana@example.com', email_verified: true };
    const started = await call(jar, 'POST', '/oauth/other/delete', {});
    const back = await providerTrip(ts.server, 'other', jar, { url: String(started.body.url) });
    expect(back.searchParams.get('deleted')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(jar.get('mmorpg_session')).toBeUndefined();
    expect(await deleting()).toBeInstanceOf(Date);
    expect(String(mails('ana@example.com').at(-1)?.data?.subject)).toContain('will be deleted');
  });

  it('asks the code first, and a provider sign-in in the window only keeps it or signs out', async () => {
    const jar = await signUpWithProvider();
    const code = await authenticator(jar);
    expect(await call(jar, 'POST', '/oauth/other/delete', {})).toMatchObject({
      status: 401,
      body: { error: 'totp_required' },
    });
    const started = await call(jar, 'POST', '/oauth/other/delete', { totp: code() });
    await providerTrip(ts.server, 'other', jar, { url: String(started.body.url) });

    // The app's sign-in, to an account with an authenticator: the code, then a session
    // that knows when the account goes.
    const nonce = String(
      (await call(new CookieJar(), 'POST', '/oauth/other/nonce', {})).body.nonce,
    );
    const app = new CookieJar();
    const first = await call(app, 'POST', '/oauth/other/token', {
      idToken: fake.idToken({ nonce }),
    });
    expect(first).toMatchObject({ status: 202, body: { step: 'two-step' } });
    const done = await call(app, 'POST', '/oauth/finish', {
      pending: first.body.pending,
      totp: code(),
    });
    expect(done.body).toMatchObject({ mfa: true, purgeAfter: expect.any(String) });
    expect((await call(app, 'POST', '/ticket', {})).status).toBe(401);
    expect((await me(app)).purgeAfter).toBe(done.body.purgeAfter);
    expect((await call(app, 'POST', '/delete/cancel', {})).status).toBe(200);
    expect((await call(app, 'POST', '/ticket', {})).status).toBe(200);
  });

  it('mails a deletion link at most every few minutes, however often it is asked', async () => {
    const jar = await signUpWithProvider();
    for (let i = 0; i < 3; i++) {
      expect(await call(jar, 'POST', '/delete', {})).toMatchObject({
        status: 202,
        body: { mailed: true },
      });
    }
    await call(new CookieJar(), 'POST', '/delete/request', { email: 'ana@example.com' });
    const sent = mails('ana@example.com').filter((m) =>
      String(m.data?.subject).startsWith('Delete your'),
    );
    expect(sent).toHaveLength(1);
  });

  it("takes provider emails out of the account's own log entries only", async () => {
    await useProvider(BOTH());
    // Bo's address is in the log.
    const bo = await register('bo@example.com');
    await confirm('bo@example.com');
    await probe.audit.write({
      actor: `account:${(await me(bo)).accountId}`,
      action: 'note',
      data: { email: 'bo@example.com' },
    });
    // Cy signs in with a provider that gives Bo's address, unvouched, and links another
    // that gives Cy's own.
    fake.user = { sub: 'not-bo', email: 'bo@example.com', email_verified: false };
    const cy = new CookieJar();
    await providerTrip(ts.server, 'other', cy);
    await call(cy, 'POST', '/oauth/finish', { ...SIGN_UP, email: 'cy@example.com' });
    fake.user = { sub: 'cy-at-discord', email: 'cy.games@example.com' };
    await linkWith(cy, 'discord');
    const { accountId } = await me(cy);
    await probe.audit.write({
      actor: `account:${accountId}`,
      action: 'note',
      data: { seen: 'cy.games@example.com', also: 'bo@example.com' },
    });
    const log = async () =>
      JSON.stringify(await ts.server.db.query('SELECT actor, target, data FROM core_audit_log'));
    expect((await log()).match(/bo@example\.com/g)).toHaveLength(2);
    await call(cy, 'POST', '/delete', {});
    await call(new CookieJar(), 'POST', '/delete/confirm', {
      token: link('cy@example.com', 'delete'),
    });
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days' WHERE id = $1",
      [accountId],
    );
    expect(await ts.server.executeCommand('accounts.purge', {})).toEqual({
      ok: true,
      output: 'purged 1',
    });
    const after = await log();
    expect(after).not.toContain('cy.games@example.com');
    expect(after).not.toContain('cy@example.com');
    // Bo's address is Bo's: it stays, in Bo's entries and in Cy's.
    expect(after.match(/bo@example\.com/g)).toHaveLength(2);
  });
});

describe("Sign in with Apple's signed client secret (B3.1c)", () => {
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = key.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const apple = (ids: { teamId: string; keyId: string }) => ({
    ...fake.settings(),
    label: 'Apple',
    ...ids,
  });

  async function useApple(ids: { teamId: string; keyId: string }): Promise<void> {
    await ts.server.settings.set('accounts', {
      emailConfirmation: 'always',
      publicUrl: base(),
      signIn: { apple: apple(ids) },
    });
    const saved = await ts.server.configAdmin.setSecret(
      'accounts',
      'signIn.apple.clientSecret',
      pem,
      'test',
    );
    expect(saved.ok).toBe(true);
  }

  it('signs the client secret with the key, never sends the key, and checks ES256 ID tokens', async () => {
    fake.apple = { teamId: 'TEAM123', keyId: 'KEY456', publicKey: key.publicKey };
    fake.alg = 'ES256';
    await useApple({ teamId: 'TEAM123', keyId: 'KEY456' });
    const jar = await signUpWithProvider('apple');
    const sent = fake.exchanges.at(-1)!.client_secret!;
    expect(sent).not.toContain('PRIVATE KEY');
    const [header, body] = sent
      .split('.')
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown);
    expect(header).toEqual({ alg: 'ES256', kid: 'KEY456' });
    expect(body).toMatchObject({ iss: 'TEAM123', sub: 'game-web', aud: fake.issuer });
    expect(await me(jar)).toMatchObject({ identities: [{ provider: 'apple', label: 'Apple' }] });
  });

  it('stops on the server without its key id, and the settings screen will not turn it on so', async () => {
    fake.apple = { teamId: 'TEAM123', keyId: 'KEY456', publicKey: key.publicKey };
    await useApple({ teamId: 'TEAM123', keyId: '' });
    const before = fake.exchanges.length;
    expect(
      (await providerTrip(ts.server, 'apple', new CookieJar())).searchParams.get('error'),
    ).toBe('provider_unavailable');
    expect(fake.exchanges).toHaveLength(before);
    const group = (await ts.server.configAdmin.group('accounts'))!;
    const saved = await ts.server.configAdmin.save(
      'accounts',
      { signIn: { apple: { teamId: '' } } },
      { by: 'test', revision: group.revision },
    );
    expect(saved).toMatchObject({
      ok: false,
      error: 'invalid',
      issues: [
        { path: 'signIn.apple.teamId', message: 'Needed to turn it on.' },
        { path: 'signIn.apple.keyId', message: 'Needed to turn it on.' },
      ],
    });
  });
});
