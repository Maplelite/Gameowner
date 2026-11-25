import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, standardEvents } from '@mmorpg/sdk';
import accounts, { base32Decode, LEGAL_PAGES, totp, type AccountsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let api: AccountsApi;
const events: { name: string; accountId: number }[] = [];
/** How many `account.purged` the listener refuses next, as a module whose purge fails. */
const failing = { purges: 0 };

/** Hears the account events, as characters and security do, and has a signed-in route. */
const listener = defineModule({
  manifest: {
    id: 'listener',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { accounts: '^0.1.0' },
  },
  register(ctx) {
    for (const e of [
      standardEvents.accountDeletionRequested,
      standardEvents.accountDeletionCancelled,
      standardEvents.accountPurged,
    ]) {
      ctx.events.on(e, (p) => void events.push({ name: e.name, accountId: p.accountId }));
    }
    ctx.events.on(standardEvents.accountPurged, () => {
      if (failing.purges > 0 && failing.purges--) throw new Error('disk full');
    });
    // As any other module's route for signed-in players or staff.
    ctx.http.route({
      method: 'GET',
      path: '/whoami',
      access: 'signed-in',
      handler: async (req) => ({ status: 200, body: { roles: req.session!.roles } }),
    });
  },
  start(ctx) {
    api = ctx.modules.api<AccountsApi>('accounts')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  events.length = 0;
  failing.purges = 0;
  ts = testServer([accounts, listener]);
  await ts.server.start();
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

async function call(
  method: string,
  path: string,
  body?: unknown,
  cookie?: string,
): Promise<Reply & { text: string }> {
  const res = await fetch(ts.server.url(`/api/accounts${path}`), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // An HTML page.
  }
  return {
    status: res.status,
    body: parsed,
    text,
    cookie: res.headers.get('set-cookie')?.split(';')[0],
    headers: res.headers,
  };
}

const PASSWORD = 'correct horse battery';
const mails = (to: string) => ts.logs.filter((l) => l.msg === 'mail' && l.data?.to === to);
const link = (to: string, kind: string) => {
  const text = String(mails(to).at(-1)?.data?.text ?? '');
  return new RegExp(`/account/${kind}\\?token=([\\w-]+)`).exec(text)?.[1];
};

async function account(email = 'ana@example.com'): Promise<string> {
  expect((await call('POST', '/register', { email, password: PASSWORD, ...SIGN_UP })).status).toBe(
    201,
  );
  await call('POST', '/verify', { token: link(email, 'verify') });
  const login = await call('POST', '/login', { email, password: PASSWORD });
  expect(login.status).toBe(200);
  return login.cookie!;
}

/**
 * A birth date `years` years before `today` (UTC), plus `days`. 29 February in a year that
 * has none is the 28th, so `born(13)` is a 13th birthday on any day.
 */
function born(years: number, days = 0, today = new Date()): string {
  const y = today.getUTCFullYear() - years;
  const m = today.getUTCMonth();
  const day = Math.min(today.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate());
  return new Date(Date.UTC(y, m, day + days)).toISOString().slice(0, 10);
}

describe('privacy policy and terms pages (B3.2b)', () => {
  it('serves each page to anyone, filled in from the settings', async () => {
    await ts.server.settings.set('accounts', {
      legal: {
        gameName: 'Lantern Vale',
        operatorName: 'Alex <Doe>',
        contactEmail: 'help@lantern.example',
        effectiveDate: '1 November 2026',
      },
      privacyVersion: '3',
    });
    for (const page of Object.keys(LEGAL_PAGES)) {
      const r = await call('GET', `/legal/${page}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toMatch(/^text\/html/);
      expect(r.text).toContain('Lantern Vale');
      // Owner game-name: nothing names a game the settings do not.
      expect(r.text).not.toMatch(/Sample Realm|MMORPG Maker|KichiCreator/);
    }
    const privacy = (await call('GET', '/legal/privacy')).text;
    expect(privacy).toContain('<title>Lantern Vale privacy policy</title>');
    expect(privacy).toContain('Version 3. In effect from 1 November 2026.');
    // Settings are text, never markup.
    expect(privacy).toContain('Alex &#60;Doe&#62;');
    expect(privacy).not.toContain('<Doe>');
    expect(privacy).toContain('<a href="mailto:help@lantern.example">');
    expect(privacy).toContain('<a href="/api/accounts/legal/delete">');
    // What the engine keeps and for how long, from the settings.
    expect(privacy).toContain('within 60 days');
    expect(privacy).toMatch(/no ads, use no tracking/);
    const terms = (await call('GET', '/legal/terms')).text;
    expect(terms).toContain('Google Play only');
    expect(terms).toContain('even if your balance goes below zero');
    expect((await call('GET', '/legal/delete')).text).toContain(
      'http://localhost:5173/account/delete',
    );
    expect((await call('GET', '/legal/cookies')).status).toBe(404);
  });

  it('says when the operator has not filled in their name and contact yet', async () => {
    const page = (await call('GET', '/legal/privacy')).text;
    expect(page).toContain('Sample Realm is run by (not filled in yet)');
  });

  it('gives the sign-up form its versions, links and countries, and no ages', async () => {
    const r = await call('GET', '/sign-up');
    expect(r.body).toMatchObject({
      game: 'Sample Realm',
      terms: { version: '1', url: '/api/accounts/legal/terms' },
      privacy: { version: '1', url: '/api/accounts/legal/privacy' },
    });
    expect(r.body.countries).toContain('DE');
    expect(r.body.countries).toHaveLength(250);
    expect(JSON.stringify(r.body)).not.toMatch(/1[3-6]/);
  });
});

describe('the age check at sign-up (B3.2b)', () => {
  const register = (email: string, over: Record<string, string>, cookie?: string) =>
    call('POST', '/register', { email, password: PASSWORD, ...SIGN_UP, ...over }, cookie);
  const accountsCount = async () =>
    (
      await ts.server.db.query<{ n: number }>('SELECT count(*)::int AS n FROM accounts_accounts')
    )[0]!.n;

  it('turns away players under 13, or under their country age, and keeps no birth date', async () => {
    // Two days short, so a run across midnight (UTC) still asks a 12-year-old.
    expect(await register('a@example.com', { birthDate: born(13, 2) })).toMatchObject({
      status: 403,
      body: { error: 'age_refused', messageKey: 'accounts.error.age_refused' },
    });
    expect(await accountsCount()).toBe(0);
    // Thirteen today is old enough; fifteen is not, in Germany, and is in France.
    expect((await register('b@example.com', { birthDate: born(13) })).status).toBe(201);
    expect((await register('c@example.com', { birthDate: born(15), country: 'DE' })).status).toBe(
      403,
    );
    expect((await register('d@example.com', { birthDate: born(15), country: 'FR' })).status).toBe(
      201,
    );
    expect((await register('e@example.com', { birthDate: born(16), country: 'DE' })).status).toBe(
      201,
    );
    const [row] = await ts.server.db.query<Record<string, unknown>>(
      "SELECT * FROM accounts_accounts WHERE email = 'd@example.com'",
    );
    expect(row!.age_checked_at).toBeInstanceOf(Date);
    // Only that the check passed is kept: no birth date, no country. The password hashes
    // are random text that may hold "FR", so every other value is checked, as a whole.
    const kept = Object.fromEntries(Object.entries(row!).filter(([k]) => !k.endsWith('_hash')));
    expect(JSON.stringify(kept)).not.toMatch(/"FR"|"\d{4}-\d\d-\d\d"/);
    expect(Object.keys(row!).filter((k) => /birth|country/.test(k))).toEqual([]);
  });

  it('counts birthdays on the UTC date, and a country only ever raises the age', async () => {
    const s = await api.service.settings();
    const age = (birthDate: string, today: string, country = 'US', over = {}) => {
      try {
        api.service.checkAge(birthDate, country, { ...s, ...over }, new Date(`${today}Z`));
        return 'ok';
      } catch (err) {
        return (err as { code: string }).code;
      }
    };
    // Thirteen on the day, not the day before; late on the eve is still the day before.
    expect(age('2013-06-15', '2026-06-15T00:00:00')).toBe('ok');
    expect(age('2013-06-15', '2026-06-14T23:59:59')).toBe('age_refused');
    // 29 February: a 13th birthday on the 28th the year before is reached, the 1st is not.
    expect(age('2015-02-28', '2028-02-29T12:00:00')).toBe('ok');
    expect(age('2015-03-01', '2028-02-29T12:00:00')).toBe('age_refused');
    expect(born(13, 0, new Date('2028-02-29T12:00:00Z'))).toBe('2015-02-28');
    // Born on 29 February: 13 on 1 March in a year without one.
    expect(age('2012-02-29', '2025-02-28T12:00:00')).toBe('age_refused');
    expect(age('2012-02-29', '2025-03-01T00:00:00')).toBe('ok');
    // A higher general age wins over a lower country one (Austria's 14).
    expect(age('2011-01-01', '2026-01-02T00:00:00', 'AT')).toBe('ok');
    expect(age('2011-01-01', '2026-01-02T00:00:00', 'AT', { minimumAge: 16 })).toBe('age_refused');
    expect(age('2010-01-01', '2026-01-02T00:00:00', 'AT', { minimumAge: 16 })).toBe('ok');
  });

  it('keeps turning away a browser it refused, whatever date it tries next', async () => {
    const refused = await register('a@example.com', { birthDate: born(10) });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('set-cookie')).toMatch(
      /^mmorpg_signup=refused; Path=\/api; HttpOnly; SameSite=Lax; Max-Age=86400/,
    );
    expect(await register('a@example.com', { birthDate: born(30) }, refused.cookie)).toMatchObject({
      status: 403,
      body: { error: 'age_refused' },
    });
    expect(await accountsCount()).toBe(0);
    // Another browser is asked afresh.
    expect((await register('a@example.com', { birthDate: born(30) })).status).toBe(201);
  });

  it('needs a real date, a known country and both documents accepted', async () => {
    const error = async (over: Record<string, string>) =>
      (await register('a@example.com', over)).body.error;
    expect(await error({ birthDate: '2001-02-30' })).toBe('invalid_birth_date');
    expect(await error({ birthDate: '12/04/1990' })).toBe('invalid_birth_date');
    expect(await error({ birthDate: born(-1) })).toBe('invalid_birth_date');
    expect(await error({ birthDate: '1850-01-01' })).toBe('invalid_birth_date');
    expect(await error({ country: 'ZZ' })).toBe('invalid_country');
    expect(await error({ acceptPrivacy: '0' })).toBe('privacy_required');
    expect(
      (
        await call('POST', '/register', {
          email: 'a@example.com',
          password: PASSWORD,
          acceptTerms: '1',
        })
      ).body.error,
    ).toBe('bad_request');
    expect(await accountsCount()).toBe(0);
  });
});

describe('consent after a new version (B3.2b)', () => {
  it('asks to accept the new terms or policy before playing again', async () => {
    const cookie = await account();
    expect((await call('POST', '/ticket', {}, cookie)).status).toBe(200);
    await ts.server.settings.set('accounts', { privacyVersion: '2' });
    expect((await call('GET', '/me', undefined, cookie)).body.consent).toEqual({
      terms: '1',
      privacy: '2',
      needed: true,
    });
    expect(await call('POST', '/ticket', {}, cookie)).toMatchObject({
      status: 403,
      body: { error: 'consent_required', params: { terms: '1', privacy: '2' } },
    });
    expect((await call('POST', '/consent', { terms: '1', privacy: '1' }, cookie)).body.error).toBe(
      'privacy_required',
    );
    expect((await call('POST', '/consent', { terms: '1', privacy: '2' }, cookie)).status).toBe(200);
    expect((await call('GET', '/me', undefined, cookie)).body.consent).toMatchObject({
      needed: false,
    });
    expect((await call('POST', '/ticket', {}, cookie)).status).toBe(200);
  });
});

describe('deleting an account (B3.2b)', () => {
  it('deletes in the game, signs out everywhere and purges after the recovery window', async () => {
    let cookie = await account();
    // A staff account: its roles count until it asks to be deleted.
    await ts.server.executeCommand('accounts.role', { email: 'ana@example.com', role: 'admin' });
    cookie = (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD }))
      .cookie!;
    const whoami = (c?: string) =>
      fetch(ts.server.url('/api/listener/whoami'), { headers: c ? { cookie: c } : {} });
    expect(await (await whoami(cookie)).json()).toEqual({ roles: ['admin'] });
    const other = (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD }))
      .cookie!;
    // A game connection of the account, open while it is deleted.
    const client = new GameClient();
    const closed: string[] = [];
    client.onClose((reason) => closed.push(reason));
    await client.connect({
      url: ts.server.wsUrl(),
      clientBuild: 1,
      token: String((await call('POST', '/ticket', {}, cookie)).body.ticket),
    });

    expect(await call('POST', '/delete', { password: 'not the password' }, cookie)).toMatchObject({
      status: 401,
      body: { error: 'invalid_credentials' },
    });
    const deleted = await call('POST', '/delete', { password: PASSWORD }, cookie);
    expect(deleted.status).toBe(200);
    const purgeAfter = new Date(String(deleted.body.purgeAfter)).getTime();
    expect(purgeAfter - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    expect(purgeAfter - Date.now()).toBeLessThan(30.1 * 86_400_000);
    expect(deleted.headers.get('set-cookie')).toMatch(/^mmorpg_session=; .*Max-Age=0/);
    // Signed out everywhere, the game connection closed, mailed, and heard by other modules.
    expect((await call('GET', '/me', undefined, cookie)).status).toBe(401);
    expect((await call('GET', '/me', undefined, other)).status).toBe(401);
    await until(() => closed.length > 0, 5000, 'the game connection to close');
    expect(String(mails('ana@example.com').at(-1)?.data?.subject)).toBe(
      'Your Sample Realm account will be deleted',
    );
    expect(events).toEqual([{ name: 'account.deletion-requested', accountId: 1 }]);

    // Signing in inside the window says so, and the account cannot play.
    const back = await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD });
    expect(back.status).toBe(200);
    expect(back.body.purgeAfter).toBe(deleted.body.purgeAfter);
    expect((await call('GET', '/me', undefined, back.cookie)).body.purgeAfter).toBe(
      deleted.body.purgeAfter,
    );
    // It may only see itself and keep the account: nothing else, staff powers included.
    expect((await call('POST', '/ticket', {}, back.cookie)).status).toBe(401);
    expect((await whoami(back.cookie)).status).toBe(401);
    expect((await call('POST', '/totp/setup', {}, back.cookie)).status).toBe(401);
    expect((await call('POST', '/delete', { password: PASSWORD }, back.cookie)).status).toBe(401);
    expect(
      (await call('POST', '/second-password', { secondPassword: '135790' }, back.cookie)).status,
    ).toBe(401);
    // The email stays taken while the account can still be kept.
    expect(
      (
        await call('POST', '/register', {
          email: 'ana@example.com',
          password: PASSWORD,
          ...SIGN_UP,
        })
      ).body.error,
    ).toBe('email_taken');

    // Nothing goes before the window ends; after it, everything does.
    expect(await ts.server.executeCommand('accounts.purge', {})).toEqual({
      ok: true,
      output: 'purged 0',
    });
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days'",
    );
    // The hourly job does it (the console command runs the same purge).
    await ts.server.jobs.run('accounts.purge-deleted');
    for (const table of [
      'accounts_accounts',
      'accounts_sessions',
      'accounts_tickets',
      'accounts_tokens',
      'accounts_roles',
    ]) {
      const [n] = await ts.server.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table}`,
      );
      expect(n!.n, table).toBe(0);
    }
    expect(
      await ts.server.db.query("SELECT key FROM accounts_login_attempts WHERE key LIKE 'email:%'"),
    ).toEqual([]);
    expect(events.at(-1)).toEqual({ name: 'account.purged', accountId: 1 });
    expect(
      (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD })).body.error,
    ).toBe('invalid_credentials');
    // The email is free for a new account.
    expect(
      (
        await call('POST', '/register', {
          email: 'ana@example.com',
          password: PASSWORD,
          ...SIGN_UP,
        })
      ).status,
    ).toBe(201);
  });

  it('is kept by signing in and choosing to keep it inside the window', async () => {
    const cookie = await account();
    await call('POST', '/delete', { password: PASSWORD }, cookie);
    const back = (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD }))
      .cookie!;
    expect((await call('POST', '/delete/cancel', {}, back)).status).toBe(200);
    expect((await call('POST', '/delete/cancel', {}, back)).body.error).toBe('not_deleting');
    expect((await call('GET', '/me', undefined, back)).body.purgeAfter).toBeNull();
    expect((await call('POST', '/ticket', {}, back)).status).toBe(200);
    await ts.server.db.query(
      "UPDATE accounts_accounts SET created_at = now() - interval '60 days'",
    );
    expect(await ts.server.executeCommand('accounts.purge', {})).toEqual({
      ok: true,
      output: 'purged 0',
    });
    expect(events.map((e) => e.name)).toEqual([
      'account.deletion-requested',
      'account.deletion-cancelled',
    ]);
  });

  it('asks for the second password and the two-factor code the account has', async () => {
    const cookie = await account();
    await call('POST', '/second-password', { secondPassword: '135790' }, cookie);
    const fresh = (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD }))
      .cookie!;
    expect((await call('POST', '/delete', { password: PASSWORD }, fresh)).body.error).toBe(
      'second_password_required',
    );
    await call('POST', '/second-password/verify', { secondPassword: '135790' }, fresh);
    const { secret } = (await call('POST', '/totp/setup', {}, fresh)).body as { secret: string };
    const code = () => totp(base32Decode(secret), Date.now());
    await call('POST', '/totp/enable', { code: code() }, fresh);
    expect((await call('POST', '/delete', { password: PASSWORD }, fresh)).body.error).toBe(
      'totp_required',
    );
    expect(
      (await call('POST', '/delete', { password: PASSWORD, totp: '000000' }, fresh)).body.error,
    ).toBe('totp_invalid');
    expect(
      (await call('POST', '/delete', { password: PASSWORD, totp: code() }, fresh)).status,
    ).toBe(200);
  });

  it('deletes from the web page through an emailed link, revealing no accounts', async () => {
    await account();
    expect((await call('POST', '/delete/request', { email: 'nobody@example.com' })).status).toBe(
      202,
    );
    expect(mails('nobody@example.com')).toEqual([]);
    expect((await call('POST', '/delete/request', { email: 'ANA@example.com' })).status).toBe(202);
    const token = link('ana@example.com', 'delete');
    expect(token).toBeDefined();
    const confirmed = await call('POST', '/delete/confirm', { token });
    expect(confirmed.status).toBe(200);
    expect(events).toEqual([{ name: 'account.deletion-requested', accountId: 1 }]);
    expect((await call('POST', '/delete/confirm', { token })).body.error).toBe('invalid_token');
  });

  it('keeps the account, unable to sign in, until every module purged it, then tries again', async () => {
    const cookie = await account();
    await call('POST', '/delete', { password: PASSWORD }, cookie);
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days'",
    );
    failing.purges = 1;
    expect(await ts.server.executeCommand('accounts.purge', {})).toEqual({
      ok: true,
      output: 'purged 0',
    });
    expect(ts.logs.some((l) => l.msg.startsWith('purging an account failed'))).toBe(true);
    // Marked: no sign-in, no keeping it, and the next purge picks it up again.
    const [row] = await ts.server.db.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM accounts_accounts',
    );
    expect(row!.deleted_at).toBeInstanceOf(Date);
    expect(
      (await call('POST', '/login', { email: 'ana@example.com', password: PASSWORD })).body.error,
    ).toBe('invalid_credentials');
    await expect(api.service.cancelDeletion(1)).rejects.toMatchObject({ code: 'not_deleting' });
    await ts.server.jobs.run('accounts.purge-deleted');
    expect(await ts.server.db.query('SELECT 1 FROM accounts_accounts')).toEqual([]);
    expect(events.filter((e) => e.name === 'account.purged')).toHaveLength(2);
  });

  it('removes the email from the audit log at the purge', async () => {
    const cookie = await account();
    // A GM's command about the account, and others about emails that hold this one.
    for (const email of [
      'Ana@Example.com',
      'banana@example.com',
      'jo.ana@example.com',
      'ana@example.com.au',
    ]) {
      await ts.server.audit.write({
        actor: 'gm-1',
        action: 'command',
        target: 'accounts.role',
        data: { params: { email, role: 'tester' } },
      });
    }
    await call('POST', '/delete', { password: PASSWORD }, cookie);
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days'",
    );
    await ts.server.executeCommand('accounts.purge', {});
    const log = await ts.server.db.query<{ text: string }>(
      "SELECT concat_ws(' ', actor, action, target, data::text) AS text FROM core_audit_log",
    );
    const text = log.map((l) => l.text).join('\n');
    expect(text).not.toMatch(/"ana@example\.com"/i);
    expect(text).toContain('{"params": {"role": "tester", "email": "[deleted]"}}');
    for (const email of ['banana@example.com', 'jo.ana@example.com', 'ana@example.com.au']) {
      expect(text).toContain(`"email": "${email}"`);
    }
  });
});
