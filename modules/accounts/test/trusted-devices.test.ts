import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import accounts, { base32Decode, totp } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { CookieJar } from '../../../tests/support/oidc.js';
import { SIGN_UP } from '../../../tests/support/accounts.js';

// Trusted devices (B3.1e): a browser that entered the authenticator code can be trusted.

let ts: TestServer;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts], { roles: { gm: ['gm.*'] } });
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const PASSWORD = 'correct horse battery';
const EMAIL = 'ana@example.com';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/** A JSON answer; the assertions check its shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

interface Reply {
  status: number;
  body: Json;
  headers: Headers;
}

/** One browser: its own cookies, and its own address and user agent. */
class Browser {
  readonly jar = new CookieJar();
  constructor(private readonly agent = CHROME) {}

  async call(method: string, path: string, body?: unknown): Promise<Reply> {
    const url = ts.server.url(`/api/accounts${path}`);
    const res = await fetch(url, {
      method,
      headers: {
        'user-agent': this.agent,
        ...(body ? { 'content-type': 'application/json' } : {}),
        cookie: this.jar.header(`/api/accounts${path}`),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    this.jar.take(res);
    return {
      status: res.status,
      body: (await res.json()) as Json,
      headers: res.headers,
    };
  }

  login(extra: Record<string, unknown> = {}, password = PASSWORD) {
    return this.call('POST', '/login', { email: EMAIL, password, ...extra });
  }
  me = async () => (await this.call('GET', '/me')).body;
}

/** The authenticator of the account, set up from one browser. */
let code: () => string;

/** The account, with an authenticator app. Mail is in log mode: no confirmation is asked for. */
async function account(role?: string): Promise<void> {
  const b = new Browser();
  await b.call('POST', '/register', { email: EMAIL, password: PASSWORD, ...SIGN_UP });
  if (role) await ts.server.executeCommand('accounts.role', { email: EMAIL, role });
  // Confirmed first: a password reset clears what was set up before the email was confirmed.
  await ts.server.executeCommand('accounts.verify', { email: EMAIL });
  await b.login();
  const { secret } = (await b.call('POST', '/totp/setup', {})).body as { secret: string };
  code = () => totp(base32Decode(secret), Date.now());
  expect((await b.call('POST', '/totp/enable', { code: code() })).status).toBe(200);
}

/** Signs in with the code and "Trust this device" ticked. */
async function trusted(b = new Browser()): Promise<Browser> {
  const r = await b.login({ totp: code(), trustDevice: true });
  expect(r.status).toBe(200);
  return b;
}

const trustRows = () =>
  ts.server.db.query<{ id: number; token_hash: string }>('SELECT * FROM accounts_trusted_devices');
const audit = async (action: string) =>
  (
    await ts.server.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM core_audit_log WHERE action = $1',
      [action],
    )
  )[0]!.n;

describe('trusting a device (B3.1e)', () => {
  it('signs in with no code on a browser that ticked "Trust this device"', async () => {
    await account();
    const first = new Browser();
    const asked = await first.login();
    expect(asked.body.error).toBe('totp_required');
    expect(asked.body.params).toMatchObject({ trustDays: 30 });
    // Without the tick, the code alone trusts nothing.
    expect((await first.login({ totp: code() })).status).toBe(200);
    expect(first.jar.get('mmorpg_trust')).toBeUndefined();
    await first.call('POST', '/logout', {});
    expect((await first.login()).body.error).toBe('totp_required');

    // With it: the trust cookie is set, HttpOnly, for the term, apart from the device cookie.
    const reply = await first.login({ totp: code(), trustDevice: true });
    const cookie = reply.headers.getSetCookie().find((c) => c.startsWith('mmorpg_trust='))!;
    expect(cookie).toMatch(/HttpOnly; SameSite=Lax; Max-Age=2592000/);
    expect(first.jar.get('mmorpg_trust')).toBeTruthy();
    expect((await trustRows()).length).toBe(1);

    // Signed out and in again on that browser: no code.
    await first.call('POST', '/logout', {});
    const again = await first.login();
    expect(again.status).toBe(200);
    expect(again.body.mfa).toBe(true);
    expect(await first.me()).toMatchObject({ email: EMAIL, mfa: true, trusted: true });
  });

  it('keeps only a hash of the trust token, and sets Secure where cookies are', async () => {
    await account();
    await ts.server.settings.set('accounts', { secureCookies: true });
    const b = new Browser();
    const reply = await b.login({ totp: code(), trustDevice: true });
    const cookie = reply.headers.getSetCookie().find((c) => c.startsWith('mmorpg_trust='))!;
    expect(cookie).toContain('; Secure');
    const token = b.jar.get('mmorpg_trust')!;
    const [row] = await trustRows();
    expect(row!.token_hash).not.toContain(token);
    expect(
      JSON.stringify(await ts.server.db.query('SELECT * FROM accounts_trusted_devices')),
    ).not.toContain(token);
  });

  it('still asks on another browser, and for a device cookie without the trust token or with a wrong one', async () => {
    await account();
    const mine = await trusted();
    // Another browser: nothing.
    expect((await new Browser().login()).body.error).toBe('totp_required');
    // A copied device cookie alone is not enough.
    const copied = new Browser();
    copied.jar.set('mmorpg_device', mine.jar.get('mmorpg_device')!);
    expect((await copied.login()).body.error).toBe('totp_required');
    // Nor with a wrong token.
    copied.jar.set('mmorpg_trust', 'x'.repeat(43));
    expect((await copied.login()).body.error).toBe('totp_required');
    // Nor the right token on another device.
    const elsewhere = new Browser();
    elsewhere.jar.set('mmorpg_trust', mine.jar.get('mmorpg_trust')!);
    expect((await elsewhere.login()).body.error).toBe('totp_required');
    // The trusted browser itself still gets in.
    expect((await mine.login()).status).toBe(200);
  });

  it('is not used when a wrong code is typed, and a code typed on a trusted browser counts as a code', async () => {
    await account();
    const mine = await trusted();
    expect((await mine.login({ totp: '000000' })).body.error).toBe('totp_invalid');
    expect(await mine.login({ totp: code() })).toMatchObject({ status: 200 });
    expect((await mine.me()).trusted).toBe(false);
  });

  it('ends at the term, and asks again after', async () => {
    await account();
    const mine = await trusted();
    expect((await mine.login()).status).toBe(200);
    await ts.server.db.query(
      "UPDATE accounts_trusted_devices SET expires_at = now() - interval '1 minute'",
    );
    expect((await mine.login()).body.error).toBe('totp_required');
    expect((await mine.call('GET', '/trusted-devices')).body.devices).toEqual([]);
  });

  it('lasts the number of days in the setting, and 0 turns it off', async () => {
    await account();
    await ts.server.settings.set('accounts', { trustedDeviceDays: 7 });
    const b = new Browser();
    const reply = await b.login({ totp: code(), trustDevice: true });
    expect(reply.headers.getSetCookie().find((c) => c.startsWith('mmorpg_trust='))).toMatch(
      /Max-Age=604800/,
    );
    const [row] = await ts.server.db.query<{ days: number }>(
      'SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM accounts_trusted_devices',
    );
    expect(row!.days).toBe(7);
    // Off: the tick is ignored and a trust from before is not honoured.
    await ts.server.settings.set('accounts', { trustedDeviceDays: 0 });
    expect((await b.login()).body.error).toBe('totp_required');
    const other = new Browser();
    const off = await other.login({ totp: code(), trustDevice: true });
    expect(off.status).toBe(200);
    expect(off.headers.getSetCookie().some((c) => c.startsWith('mmorpg_trust='))).toBe(false);
    expect((await other.call('GET', '/trusted-devices')).body.days).toBe(0);
  });

  it('ends when the password changes', async () => {
    await account();
    const mine = await trusted();
    await mine.call('POST', '/password/forgot', { email: EMAIL });
    const link = ts.logs.filter((l) => l.msg === 'mail').at(-1)!;
    const token = /reset\?token=([\w-]+)/.exec(String(link.data?.text))![1];
    const next = 'another long password';
    expect((await mine.call('POST', '/password/reset', { token, password: next })).status).toBe(
      200,
    );
    expect((await trustRows()).length).toBe(0);
    expect((await mine.login({}, next)).body.error).toBe('totp_required');
  });

  it('ends when two-step is set up again', async () => {
    await account();
    const mine = await trusted();
    expect((await mine.call('POST', '/totp/setup', {})).status).toBe(200);
    expect((await trustRows()).length).toBe(0);
  });

  it('is not ended by a stranger guessing passwords, and not signed out of an open session', async () => {
    await account();
    await ts.server.settings.set('accounts', { freeFailures: 2 });
    const mine = await trusted();
    await mine.call('POST', '/logout', {});
    expect((await mine.login()).status).toBe(200); // in by trust alone
    const attacker = new Browser();
    for (let i = 0; i < 4; i++) await attacker.login({}, 'wrong password');
    // The email is locked for new logins, but the owner's trust and open session stay.
    expect((await trustRows()).length).toBe(1);
    expect((await mine.call('GET', '/me')).status).toBe(200);
    await ts.server.db.query('DELETE FROM accounts_login_attempts');
    expect((await mine.login()).status).toBe(200);
  });

  it('ends when wrong codes lock the account, and signs out sessions that got in by trust', async () => {
    await account();
    await ts.server.settings.set('accounts', { freeFailures: 2 });
    const mine = await trusted();
    await mine.call('POST', '/logout', {});
    expect((await mine.login()).status).toBe(200);
    // Someone who has the password guesses the code.
    const attacker = new Browser();
    for (let i = 0; i < 4; i++) await attacker.login({ totp: '000000' });
    expect((await trustRows()).length).toBe(0);
    expect((await mine.call('GET', '/me')).status).toBe(401);
    await ts.server.db.query('DELETE FROM accounts_login_attempts');
    expect((await mine.login()).body.error).toBe('totp_required');
  });

  it('ends when the account is deleted', async () => {
    await account();
    const mine = await trusted();
    const r = await mine.call('POST', '/delete', { password: PASSWORD, totp: code() });
    expect(r.status).toBe(200);
    expect((await trustRows()).length).toBe(0);
    expect(await audit('accounts.trusted-device.removed')).toBeGreaterThan(0);
  });

  it('is removed device by device, and the browser removed is signed out', async () => {
    await account();
    const a = await trusted(new Browser());
    const b = await trusted(
      new Browser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko/20100101 Firefox/121.0'),
    );
    // Back in by trust alone: this session has no code of its own.
    await b.call('POST', '/logout', {});
    expect((await b.login()).status).toBe(200);
    const list = (await a.call('GET', '/trusted-devices')).body.devices as {
      id: number;
      browser: string;
      current: boolean;
      firstUsed: string;
      lastUsed: string;
    }[];
    expect(list.map((d) => d.browser).sort()).toEqual(['Chrome on Windows', 'Firefox on macOS']);
    expect(list.filter((d) => d.current).map((d) => d.browser)).toEqual(['Chrome on Windows']);
    const firefox = list.find((d) => d.browser.startsWith('Firefox'));
    expect(firefox!.firstUsed).toBeTruthy();
    expect(firefox!.lastUsed).toBeTruthy();
    // The place is rough: never a whole address.
    expect(JSON.stringify(list)).not.toMatch(/127\.0\.0\.1/);

    expect((await a.call('POST', '/trusted-devices/remove', { id: firefox!.id })).status).toBe(200);
    expect((await b.call('GET', '/me')).status).toBe(401);
    expect((await b.login()).body.error).toBe('totp_required');
    // The other is still trusted; someone else's id is not found.
    expect((await a.login()).status).toBe(200);
    expect((await a.call('POST', '/trusted-devices/remove', { id: firefox!.id })).status).toBe(404);
  });

  it('keeps the session that removes its own device, which asks for the code at its next login', async () => {
    await account();
    const a = await trusted();
    await a.call('POST', '/logout', {});
    expect((await a.login()).status).toBe(200); // in by trust alone
    const [mine] = (await a.call('GET', '/trusted-devices')).body.devices as { id: number }[];
    expect((await a.call('POST', '/trusted-devices/remove', { id: mine!.id })).status).toBe(200);
    expect((await a.call('GET', '/me')).status).toBe(200);
    expect(a.jar.get('mmorpg_trust')).toBeUndefined();
    await a.call('POST', '/logout', {});
    expect((await a.login()).body.error).toBe('totp_required');
  });

  it('Remove all sends every trusted browser back to asking', async () => {
    await account();
    const a = await trusted(new Browser());
    const b = await trusted(new Browser());
    expect(((await a.call('GET', '/trusted-devices')).body.devices as unknown[]).length).toBe(2);
    expect((await a.call('POST', '/trusted-devices/remove-all', {})).status).toBe(200);
    expect((await trustRows()).length).toBe(0);
    expect(a.jar.get('mmorpg_trust')).toBeUndefined();
    expect((await a.login()).body.error).toBe('totp_required');
    expect((await b.login()).body.error).toBe('totp_required');
  });

  it("lists only the account's own devices, and needs a session", async () => {
    await account();
    await trusted();
    expect((await new Browser().call('GET', '/trusted-devices')).status).toBe(401);
    expect((await new Browser().call('POST', '/trusted-devices/remove-all', {})).status).toBe(401);
    // Another account sees none of it.
    const other = new Browser();
    await other.call('POST', '/register', {
      email: 'bo@example.com',
      password: PASSWORD,
      ...SIGN_UP,
    });
    await other.call('POST', '/login', { email: 'bo@example.com', password: PASSWORD });
    expect((await other.call('GET', '/trusted-devices')).body.devices).toEqual([]);
    expect((await trustRows()).length).toBe(1);
    expect(
      (await other.call('POST', '/trusted-devices/remove', { id: (await trustRows())[0]!.id }))
        .status,
    ).toBe(404);
    expect((await trustRows()).length).toBe(1);
  });

  it('writes each trust, use and removal to the security log', async () => {
    await account();
    const mine = await trusted();
    expect(await audit('accounts.trusted-device.added')).toBe(1);
    await mine.login();
    expect(await audit('accounts.trusted-device.used')).toBe(1);
    const [row] = await trustRows();
    await mine.call('POST', '/trusted-devices/remove', { id: row!.id });
    expect(await audit('accounts.trusted-device.removed')).toBe(1);
    const text = JSON.stringify(await ts.server.db.query('SELECT * FROM core_audit_log'));
    expect(text).not.toContain(mine.jar.get('mmorpg_trust') ?? 'none-given');
  });

  it('is purged with the account', async () => {
    await account();
    await trusted();
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days'",
    );
    await ts.server.executeCommand('accounts.purge', {});
    expect((await trustRows()).length).toBe(0);
  });
});

describe('the code asked again in a session (B3.1e)', () => {
  it('lets a trusted session type its code, which counts as a code and can trust the browser', async () => {
    await account();
    const b = new Browser();
    await b.login({ totp: code() });
    expect((await b.call('POST', '/totp/verify', { code: '123456' })).body.error).toBe(
      'totp_invalid',
    );
    const ok = await b.call('POST', '/totp/verify', { code: code(), trustDevice: true });
    expect(ok.body).toMatchObject({ verified: true, trusted: true });
    expect(b.jar.get('mmorpg_trust')).toBeTruthy();
    await b.call('POST', '/logout', {});
    expect((await b.login()).status).toBe(200);
    expect((await b.me()).trusted).toBe(true);
    expect((await b.call('POST', '/totp/verify', { code: code() })).status).toBe(200);
    expect((await b.me()).trusted).toBe(false);
  });

  it('holds back the roles that always need the code on a trusted device', async () => {
    await account('gm');
    const b = await trusted();
    expect((await b.me()).roles).toEqual(['gm']); // none chosen: the role counts
    await ts.server.settings.set('accounts', { trustCodeRoles: ['gm'] });
    await b.call('POST', '/logout', {});
    await b.login();
    expect(await b.me()).toMatchObject({
      roles: [],
      trusted: true,
      heldBack: [{ role: 'gm', waitingFor: ['two-step'] }],
    });
    // A wrong code counts toward the delays and opens nothing.
    expect((await b.call('POST', '/totp/verify', { code: '000000' })).status).toBe(401);
    expect((await b.me()).roles).toEqual([]);
    expect((await b.call('POST', '/totp/verify', { code: code() })).status).toBe(200);
    expect(await b.me()).toMatchObject({ roles: ['gm'], trusted: false, heldBack: [] });
    // Typing the code at sign-in is the same.
    await b.call('POST', '/logout', {});
    await b.login({ totp: code() });
    expect((await b.me()).roles).toEqual(['gm']);
  });

  it('needs a session and an authenticator', async () => {
    await account();
    expect((await new Browser().call('POST', '/totp/verify', { code: code() })).status).toBe(401);
    const other = new Browser();
    await other.call('POST', '/register', {
      email: 'bo@example.com',
      password: PASSWORD,
      ...SIGN_UP,
    });
    await other.call('POST', '/login', { email: 'bo@example.com', password: PASSWORD });
    expect((await other.call('POST', '/totp/verify', { code: code() })).body.error).toBe(
      'totp_invalid',
    );
  });
});

/** A browser back in by trust alone: its session never typed a code. */
async function byTrust(b: Browser): Promise<Browser> {
  await b.call('POST', '/logout', {});
  expect((await b.login()).status).toBe(200);
  expect((await b.me()).trusted).toBe(true);
  return b;
}

describe('refusals (B3.1e review)', () => {
  it('trusts nothing without a correct code', async () => {
    await account();
    const none = async (b: Browser) => {
      expect(b.jar.get('mmorpg_trust')).toBeUndefined();
      expect((await trustRows()).length).toBe(0);
    };
    // A wrong code at the login.
    const wrong = new Browser();
    expect((await wrong.login({ totp: '000000', trustDevice: true })).body.error).toBe(
      'totp_invalid',
    );
    await none(wrong);
    // The tick without a code at all.
    const bare = new Browser();
    expect((await bare.login({ trustDevice: true })).body.error).toBe('totp_required');
    await none(bare);
    // A wrong code in a signed-in session.
    const signedIn = new Browser();
    await signedIn.login({ totp: code() });
    expect(
      (await signedIn.call('POST', '/totp/verify', { code: '000000', trustDevice: true })).status,
    ).toBe(401);
    await none(signedIn);
    // An account with no authenticator has no code to trust on.
    const other = new Browser();
    await other.call('POST', '/register', {
      email: 'bo@example.com',
      password: PASSWORD,
      ...SIGN_UP,
    });
    const plain = await other.call('POST', '/login', {
      email: 'bo@example.com',
      password: PASSWORD,
      trustDevice: true,
    });
    expect(plain.status).toBe(200);
    await none(other);
    expect(
      (await other.call('POST', '/totp/verify', { code: '123456', trustDevice: true })).status,
    ).toBe(401);
    await none(other);
  });

  it('trusts nothing while two-step is off for the server (no code was typed)', async () => {
    await account();
    process.env.TWO_STEP = 'off';
    try {
      const b = new Browser();
      expect((await b.login({ trustDevice: true })).status).toBe(200);
      await b.call('POST', '/logout', {});
      expect(b.jar.get('mmorpg_trust')).toBeUndefined();
      expect((await trustRows()).length).toBe(0);
    } finally {
      delete process.env.TWO_STEP;
    }
    expect((await new Browser().login()).body.error).toBe('totp_required');
  });

  it.each(['remove-all', 'totp-setup', 'password-reset'])(
    'ends a session that got in by trust alone: %s',
    async (how) => {
      await account();
      const mine = await trusted();
      const other = await byTrust(await trusted(new Browser()));
      if (how === 'remove-all') await mine.call('POST', '/trusted-devices/remove-all', {});
      else if (how === 'totp-setup') await mine.call('POST', '/totp/setup', {});
      else {
        await mine.call('POST', '/password/forgot', { email: EMAIL });
        const link = ts.logs.filter((l) => l.msg === 'mail').at(-1)!;
        const token = /reset\?token=([\w-]+)/.exec(String(link.data?.text))![1];
        await mine.call('POST', '/password/reset', { token, password: 'another long password' });
      }
      expect((await trustRows()).length).toBe(0);
      expect((await other.call('GET', '/me')).status).toBe(401);
    },
  );

  it('closes the game connection of a browser whose trust is removed', async () => {
    await account();
    const mine = await trusted();
    const friend = await byTrust(await trusted(new Browser()));
    const ticket = String((await friend.call('POST', '/ticket', {})).body.ticket);
    const client = new GameClient();
    const closed = new Promise<string>((done) => client.onClose(done));
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    const list = (await mine.call('GET', '/trusted-devices')).body.devices as {
      id: number;
      current: boolean;
    }[];
    const theirs = list.find((d) => !d.current)!;
    expect((await mine.call('POST', '/trusted-devices/remove', { id: theirs.id })).status).toBe(
      200,
    );
    expect(await closed).toBe('untrusted');
  });

  it('keeps both accounts of one browser trusted, and its cookie while one is', async () => {
    await account();
    const ana = new Browser();
    await ana.login({ totp: code(), trustDevice: true });
    const first = ana.jar.get('mmorpg_trust')!;
    // A second account of the same person, on the same browser.
    const bo = new Browser();
    await bo.call('POST', '/register', { email: 'bo@example.com', password: PASSWORD, ...SIGN_UP });
    await ts.server.executeCommand('accounts.verify', { email: 'bo@example.com' });
    await bo.call('POST', '/login', { email: 'bo@example.com', password: PASSWORD });
    const { secret } = (await bo.call('POST', '/totp/setup', {})).body as { secret: string };
    const boCode = () => totp(base32Decode(secret), Date.now());
    await bo.call('POST', '/totp/enable', { code: boCode() });
    await ana.call('POST', '/logout', {});
    const loginBo = (extra: Record<string, unknown> = {}) =>
      ana.call('POST', '/login', { email: 'bo@example.com', password: PASSWORD, ...extra });
    expect((await loginBo({ totp: boCode(), trustDevice: true })).status).toBe(200);
    expect(ana.jar.get('mmorpg_trust')).toBe(first);
    // Both are trusted on this browser.
    await ana.call('POST', '/logout', {});
    expect((await ana.login()).status).toBe(200);
    await ana.call('POST', '/logout', {});
    expect((await loginBo()).status).toBe(200);
    // Bo removes this browser: it keeps the cookie, as Ana still uses it.
    const [mine] = (await ana.call('GET', '/trusted-devices')).body.devices as { id: number }[];
    await ana.call('POST', '/trusted-devices/remove', { id: mine!.id });
    expect(ana.jar.get('mmorpg_trust')).toBe(first);
    await ana.call('POST', '/logout', {});
    expect((await loginBo()).body.error).toBe('totp_required');
    expect((await ana.login()).status).toBe(200);
  });
});

describe('the setting (B3.1e review)', () => {
  it('turning it off ends the trust for good, and fewer days shorten what is trusted', async () => {
    await account();
    const mine = await trusted();
    await ts.server.db.query(
      "UPDATE accounts_trusted_devices SET created_at = now() - interval '3 days'",
    );
    await ts.server.settings.set('accounts', { trustedDeviceDays: 2 });
    expect((await mine.login()).body.error).toBe('totp_required');
    await ts.server.settings.set('accounts', { trustedDeviceDays: 30 });
    expect((await mine.login()).status).toBe(200);
    await ts.server.settings.set('accounts', { trustedDeviceDays: 0 });
    await vi.waitFor(async () => expect((await trustRows()).length).toBe(0));
    await ts.server.settings.set('accounts', { trustedDeviceDays: 30 });
    expect((await mine.login()).body.error).toBe('totp_required');
  });
});
