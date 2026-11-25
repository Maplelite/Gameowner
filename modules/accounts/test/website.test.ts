import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import accounts from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';

/**
 * The account routes the game's own website (packages/site) uses, with the website on: one account
 * for the website and the game (the same cookie), and the pages every account mail opens
 * (`/#/account/<kind>?token=...`, L16): confirm the e-mail, Forgot your password, a new password,
 * send the confirmation again, keep an account being deleted, delete by an e-mailed link.
 */

const PASSWORD = 'correct horse battery';

let ts: TestServer;
let root: string;

beforeAll(async () => {
  await resetDatabase();
  root = await mkdtemp(join(tmpdir(), 'website-accounts-'));
  await mkdir(join(root, 'client'), { recursive: true });
  await writeFile(join(root, 'client/index.html'), '<title>game</title>');
  ts = testServer([accounts], {
    clientDir: join(root, 'client'),
    website: true,
    // Many sign-ups and mails from one address in a few seconds.
    routeRateLimits: Object.fromEntries(
      [
        'register',
        'password/forgot',
        'delete/request',
        'login',
        'verify',
        'verify/resend',
        'password/reset',
        'delete/confirm',
      ].map((r) => [`POST /api/accounts/${r}`, { perSecond: 1000, burst: 1000 }]),
    ),
  });
  await ts.server.start();
  await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
});

afterAll(async () => {
  await ts?.server.stop();
  await rm(root, { recursive: true, force: true });
});

interface Reply {
  status: number;
  body: Record<string, unknown> & { error?: string };
}

/** A browser's cookie jar for one test. */
class Browser {
  jar = new Map<string, string>();
  async call(method: string, path: string, body?: unknown): Promise<Reply> {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(ts.server.url(path), {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, ...v] = pair!.split('=');
      if (/Max-Age=0/i.test(c) || v.join('') === '') this.jar.delete(k!);
      else if (!/Path=\/api\/accounts\/oauth/i.test(c)) this.jar.set(k!, v.join('='));
    }
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as Reply['body']) : {} };
  }
  post(path: string, body: unknown = {}) {
    return this.call('POST', `/api/accounts${path}`, body);
  }
}

/** The last mail's link of a kind: the development mailer logs mail. */
function lastLink(kind: 'verify' | 'reset' | 'delete'): { text: string; token: string } {
  const mail = ts.logs.filter((l) => l.msg === 'mail').at(-1);
  const text = String(mail?.data?.text ?? '');
  const m = new RegExp(`/#/account/${kind}\\?token=([\\w-]+)`).exec(text);
  if (!m) throw new Error(`no ${kind} link to the website in the last mail`);
  return { text, token: m[1]! };
}

const register = (b: Browser, email: string) =>
  b.post('/register', { email, password: PASSWORD, ...SIGN_UP });

async function confirmed(email: string): Promise<void> {
  const b = new Browser();
  expect((await register(b, email)).status).toBe(201);
  expect((await b.post('/verify', { token: lastLink('verify').token })).status).toBe(200);
}

describe('one account for the website and the game', () => {
  it('signs in on the website and is signed in for the game: the same cookie, the same /me', async () => {
    await confirmed('both@example.com');
    const web = new Browser();
    expect(
      (await web.post('/login', { email: 'both@example.com', password: PASSWORD })).status,
    ).toBe(200);
    const me = await web.call('GET', '/api/accounts/me');
    expect([me.status, me.body.email, me.body.confirmed]).toEqual([200, 'both@example.com', true]);
    // The game's ticket for its connection comes from the same session.
    expect((await web.post('/ticket')).status).toBe(200);
    // Signing out on the website signs out of the game too.
    expect((await web.post('/logout')).status).toBe(200);
    expect((await web.call('GET', '/api/accounts/me')).status).toBe(401);
  });

  it('the mail of a new account links to the website account page, not the game client', async () => {
    await register(new Browser(), 'mail@example.com');
    const { text } = lastLink('verify');
    expect(text).not.toContain('/client');
    expect(text).not.toContain('/play/account');
  });
});

describe('the account pages of the website (L16)', () => {
  it('confirms an e-mail by its link, once: the second use says the link is used', async () => {
    await register(new Browser(), 'conf@example.com');
    const { token } = lastLink('verify');
    const page = new Browser();
    const ok = await page.post('/verify', { token });
    expect([ok.status, ok.body]).toEqual([200, { verified: true }]);
    const again = await page.post('/verify', { token });
    expect([again.status, again.body.error]).toEqual([400, 'invalid_token']);
    expect((await page.post('/verify', { token: 'nonsense' })).body.error).toBe('invalid_token');
  });

  it('Forgot your password answers the same for an account and for none, and a mail goes only to the account', async () => {
    await confirmed('forgot@example.com');
    const page = new Browser();
    ts.logs.length = 0;
    const known = await page.post('/password/forgot', { email: 'forgot@example.com' });
    const mailsAfterKnown = ts.logs.filter((l) => l.msg === 'mail').length;
    const unknown = await page.post('/password/forgot', { email: 'nobody@example.com' });
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    expect(known.status).toBe(202);
    expect(mailsAfterKnown).toBe(1);
    expect(ts.logs.filter((l) => l.msg === 'mail').length).toBe(1);
  });

  it('the reset link sets a new password under the account rules, signs the other sessions out, and the new password signs in', async () => {
    await confirmed('reset@example.com');
    const other = new Browser();
    expect(
      (await other.post('/login', { email: 'reset@example.com', password: PASSWORD })).status,
    ).toBe(200);
    expect((await other.call('GET', '/api/accounts/me')).status).toBe(200);
    const page = new Browser();
    await page.post('/password/forgot', { email: 'reset@example.com' });
    const { token } = lastLink('reset');
    const short = await page.post('/password/reset', { token, password: 'short' });
    expect([short.status, short.body.error]).toEqual([400, 'weak_password']);
    const fresh = 'a brand new password 77';
    const done = await page.post('/password/reset', { token, password: fresh });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect((await page.post('/password/reset', { token, password: fresh })).body.error).toBe(
      'invalid_token',
    );
    expect((await other.call('GET', '/api/accounts/me')).status).toBe(401);
    const again = new Browser();
    expect(
      (await again.post('/login', { email: 'reset@example.com', password: PASSWORD })).body.error,
    ).toBe('invalid_credentials');
    expect(
      (await again.post('/login', { email: 'reset@example.com', password: fresh })).status,
    ).toBe(200);
  });

  it('an unconfirmed account can send the confirmation again, signed in only', async () => {
    const web = new Browser();
    await register(web, 'resend@example.com');
    expect(
      (await web.post('/login', { email: 'resend@example.com', password: PASSWORD })).status,
    ).toBe(200);
    const me = await web.call('GET', '/api/accounts/me');
    expect(me.body.confirmed).toBe(false);
    ts.logs.length = 0;
    expect((await new Browser().post('/verify/resend')).status).toBe(401);
    const sent = await web.post('/verify/resend');
    expect([sent.status, sent.body]).toEqual([202, { ok: true }]);
    expect(ts.logs.filter((l) => l.msg === 'mail')).toHaveLength(1);
    expect(lastLink('verify').token).toBeTruthy();
  });

  it('sending the confirmation again for an account that is already confirmed says so and mails nothing', async () => {
    await confirmed('already@example.com');
    const web = new Browser();
    await web.post('/login', { email: 'already@example.com', password: PASSWORD });
    ts.logs.length = 0;
    const r = await web.post('/verify/resend');
    expect([r.status, r.body.alreadyConfirmed]).toEqual([202, true]);
    expect(ts.logs.filter((l) => l.msg === 'mail')).toHaveLength(0);
  });

  it('Forgot your password for an account that never confirmed mails a fresh confirmation link, not a reset, and answers as for any other', async () => {
    await register(new Browser(), 'lost@example.com');
    const page = new Browser();
    ts.logs.length = 0;
    const known = await page.post('/password/forgot', { email: 'lost@example.com' });
    const unknown = await page.post('/password/forgot', { email: 'nobody-at-all@example.com' });
    expect(known.body).toEqual(unknown.body);
    const mails = ts.logs.filter((l) => l.msg === 'mail');
    expect(mails).toHaveLength(1);
    const text = String(mails[0]!.data?.text ?? '');
    expect(text).toMatch(/\/#\/account\/verify\?token=/);
    expect(text).not.toMatch(/account\/reset/);
    // It says a new password was asked for, not "Welcome".
    expect(text).toMatch(/new password was asked/);
    expect(text).not.toMatch(/Welcome/);
    // Confirmed with that link, Forgot works as for everyone.
    await page.post('/verify', { token: lastLink('verify').token });
    ts.logs.length = 0;
    await page.post('/password/forgot', { email: 'lost@example.com' });
    expect(lastLink('reset').token).toBeTruthy();
  });

  it('an account being deleted can keep it from the website: /me says so and Keep ends the deletion', async () => {
    await confirmed('keep@example.com');
    const web = new Browser();
    await web.post('/login', { email: 'keep@example.com', password: PASSWORD });
    const del = await web.post('/delete', { password: PASSWORD });
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    const again = new Browser();
    expect(
      (await again.post('/login', { email: 'keep@example.com', password: PASSWORD })).status,
    ).toBe(200);
    const me = await again.call('GET', '/api/accounts/me');
    expect(typeof me.body.purgeAfter).toBe('string');
    const keep = await again.post('/delete/cancel');
    expect([keep.status, keep.body.kept]).toEqual([200, true]);
    expect((await again.call('GET', '/api/accounts/me')).body.purgeAfter).toBeNull();
  });

  it('the deletion page of the policy points at the website page that asks for the link, not at /client', async () => {
    const html = await (await fetch(ts.server.url('/api/accounts/legal/delete'))).text();
    expect(html).toContain('/#/account/delete');
    expect(html).not.toMatch(/\/client\/account\/delete/);
  });

  it('a link to delete the account confirms the deletion once', async () => {
    await confirmed('gone@example.com');
    const page = new Browser();
    expect((await page.post('/delete/request', { email: 'gone@example.com' })).status).toBe(202);
    const { token } = lastLink('delete');
    const done = await page.post('/delete/confirm', { token });
    expect(done.status).toBe(200);
    expect(typeof done.body.purgeAfter).toBe('string');
    expect((await page.post('/delete/confirm', { token })).body.error).toBe('invalid_token');
  });
});
