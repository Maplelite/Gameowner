import { disconnectAccount } from './disconnect.js';
import { hashToken, newToken, type ModuleContext } from '@mmorpg/sdk';
import { settingsSchema } from './settings.js';

/** The browser's trust token: a second HttpOnly cookie beside the device cookie (B3.1e). */
export const TRUST_COOKIE = 'mmorpg_trust';

const TOKEN_VALUE = /^[\w-]{20,64}$/;

/** The cookie's value when it looks like a token this module made; else nothing. */
export const trustTokenOf = (raw: string | undefined): string | undefined =>
  raw && TOKEN_VALUE.test(raw) ? raw : undefined;

/** One trusted browser, as the account settings list it. */
export interface TrustedDevice {
  id: number;
  browser: string;
  /** The network it came from, rough: the first two parts of its address. */
  place: string;
  firstUsed: string;
  lastUsed: string;
  expiresAt: string;
  /** The browser asking is this one. */
  current: boolean;
}

/** What ending trust did: the devices that lost it, and where a trusted session was signed out. */
export interface EndedTrust {
  devices: string[];
  signedOut: string[];
}

/** What the trust cookie needs: the token and how long it lives. */
export interface Trusted {
  token: string;
  days: number;
}

/** Why trust ended, for the security log. */
export type TrustEnd =
  | 'password-changed'
  | 'two-step-changed'
  | 'locked'
  | 'deleted'
  | 'removed'
  | 'removed-all'
  | 'turned-off'
  | 'claimed';

/** Who asked for an end of trust: their own session and browser stay as they are. */
export interface KeepAsker {
  session?: number;
  device?: string;
}

/** Something that runs queries: the module's database, or a transaction of it. */
type Db = Pick<ModuleContext['db'], 'query'>;

type Row = {
  id: number;
  user_agent: string | null;
  ip: string | null;
  created_at: Date;
  last_used_at: Date;
  expires_at: Date;
  device_id: string;
};

/** "Chrome on Windows", from the browser's user agent; "A browser" when it is not one we know. */
export function browserName(agent: string | null | undefined): string {
  const ua = agent ?? '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|Chromium\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : '';
  const system = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iOS/.test(ua)
        ? 'iOS'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  if (!browser) return system ? `A browser on ${system}` : 'A browser';
  return system ? `${browser} on ${system}` : browser;
}

/**
 * A rough place from an address (the security log keeps no country): its network, such as
 * `203.0.x.x` or `2001:db8:x`. Never the whole address.
 */
export function placeOf(ip: string | null | undefined): string {
  if (!ip) return '';
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  const groups = ip.split(':');
  return groups.length > 2 ? `${groups[0]}:${groups[1]}:x` : '';
}

/**
 * Trusted devices (B3.1e; owner, 7 November: "allow devices to become trusted for users").
 * A player or staff member who enters their authenticator code can trust the browser: it is
 * then not asked for the code again for a number of days. The trust is bound to the account
 * and to the device cookie, and needs a separate random trust token in its own cookie (only
 * its hash is kept here), so a copied device id alone is not enough. It ends when the
 * password changes, two-step is turned off or reset, the account is locked or deleted, or
 * the device is removed. Every trust, use and removal goes in the security log.
 */
export class TrustService {
  constructor(private readonly ctx: ModuleContext) {}

  /** Days a trusted browser stays trusted; 0 turns the feature off. */
  async days(): Promise<number> {
    return (await this.ctx.settings.get(settingsSchema)).trustedDeviceDays;
  }

  private log(accountId: number, action: string, data?: Record<string, string | number>) {
    return this.ctx.audit.write({
      actor: `account:${accountId}`,
      action: `trusted-device.${action}`,
      target: `account:${accountId}`,
      ...(data && { data }),
    });
  }

  /**
   * Trusts this browser for the account, after it entered the code. The browser keeps one
   * trust cookie: when it already carries a token that is trusted on this device (for
   * another account of the same person) that token is kept, so trusting a second account
   * does not un-trust the first; else a new token is made. A browser trusted before gets a
   * new term. Null when the feature is off or the browser has no device id.
   */
  async add(
    accountId: number,
    from: { deviceId?: string; ip?: string; userAgent?: string; trust?: string },
  ): Promise<Trusted | null> {
    const days = await this.days();
    if (days <= 0 || !from.deviceId) return null;
    let token = newToken();
    if (from.trust) {
      const held = await this.ctx.db.query(
        'SELECT 1 FROM accounts_trusted_devices WHERE device_id = $1 AND token_hash = $2 LIMIT 1',
        [from.deviceId, hashToken(from.trust)],
      );
      if (held.length > 0) token = from.trust;
    }
    await this.ctx.db.query(
      `INSERT INTO accounts_trusted_devices
         (account_id, device_id, token_hash, user_agent, ip, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))
       ON CONFLICT (account_id, device_id) DO UPDATE SET token_hash = EXCLUDED.token_hash,
         user_agent = EXCLUDED.user_agent, ip = EXCLUDED.ip, created_at = now(),
         last_used_at = now(), expires_at = EXCLUDED.expires_at`,
      [
        accountId,
        from.deviceId,
        hashToken(token),
        from.userAgent?.slice(0, 300) ?? null,
        from.ip ?? null,
        days,
      ],
    );
    await this.log(accountId, 'added', { browser: browserName(from.userAgent) });
    return { token, days };
  }

  /**
   * Whether this browser is trusted for the account: the device id and the trust token
   * both match, and the term has not ended. A use is noted in the log.
   */
  async check(
    accountId: number,
    deviceId: string | undefined,
    token: string | undefined,
  ): Promise<boolean> {
    if (!deviceId || !token || (await this.days()) <= 0) return false;
    const rows = await this.ctx.db.query<{ user_agent: string | null }>(
      `UPDATE accounts_trusted_devices SET last_used_at = now()
       WHERE account_id = $1 AND device_id = $2 AND token_hash = $3 AND expires_at > now()
         AND created_at + make_interval(days => $4) > now()
       RETURNING user_agent`,
      [accountId, deviceId, hashToken(token), await this.days()],
    );
    if (rows.length === 0) return false;
    await this.log(accountId, 'used', { browser: browserName(rows[0]!.user_agent) });
    return true;
  }

  async list(accountId: number, currentDeviceId?: string): Promise<TrustedDevice[]> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT id, device_id, user_agent, ip, created_at, last_used_at, expires_at
       FROM accounts_trusted_devices WHERE account_id = $1 AND expires_at > now()
       ORDER BY last_used_at DESC`,
      [accountId],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      browser: browserName(r.user_agent),
      place: placeOf(r.ip),
      firstUsed: r.created_at.toISOString(),
      lastUsed: r.last_used_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
      current: currentDeviceId !== undefined && r.device_id === currentDeviceId,
    }));
  }

  /** Whether any account still trusts this device (its trust cookie then stays). */
  async deviceStillTrusted(deviceId: string): Promise<boolean> {
    const rows = await this.ctx.db.query(
      'SELECT 1 FROM accounts_trusted_devices WHERE device_id = $1 LIMIT 1',
      [deviceId],
    );
    return rows.length > 0;
  }

  /**
   * Removes one trusted device of the account. Returns its device id, or null if not found.
   * Sessions and game connections on that device that got in by trust end, except the
   * asker's own.
   */
  async remove(accountId: number, id: number, keep?: KeepAsker): Promise<string | null> {
    const rows = await this.ctx.db.query<{ device_id: string; user_agent: string | null }>(
      'DELETE FROM accounts_trusted_devices WHERE account_id = $1 AND id = $2 RETURNING device_id, user_agent',
      [accountId, id],
    );
    const gone = rows[0];
    if (!gone) return null;
    const out = await this.signOut(this.ctx.db, accountId, [gone.device_id], keep?.session);
    this.closeConnections(accountId, { devices: [gone.device_id], signedOut: out }, keep?.device);
    await this.log(accountId, 'removed', { browser: browserName(gone.user_agent) });
    return gone.device_id;
  }

  /** Removes every trusted device of the account: each asks for the code again. */
  async removeAll(accountId: number, keep?: KeepAsker): Promise<number> {
    return this.endAll(accountId, 'removed-all', keep);
  }

  /**
   * Ends all trust of the account, for the reason. Sessions and game connections that got
   * in by trust end too, so no browser keeps going on a trust that is gone, except the
   * asker's own. Returns how many devices were trusted.
   */
  async endAll(accountId: number, why: TrustEnd, keep?: KeepAsker): Promise<number> {
    const ended = await this.endIn(this.ctx.db, accountId, keep?.session);
    await this.ended(accountId, why, ended, keep?.device);
    return ended.devices.length;
  }

  /**
   * The database part of ending all trust, for a caller that runs it inside its own
   * transaction (a password reset, a new authenticator). Follow it, after the commit, with
   * `ended`.
   */
  async endIn(db: Db, accountId: number, keepSession?: number): Promise<EndedTrust> {
    const rows = await db.query<{ device_id: string }>(
      'DELETE FROM accounts_trusted_devices WHERE account_id = $1 RETURNING device_id',
      [accountId],
    );
    const devices = rows.map((r) => r.device_id);
    return { devices, signedOut: await this.signOut(db, accountId, devices, keepSession) };
  }

  /** After the commit: closes the game connections that trust let in, and logs the end. */
  async ended(accountId: number, why: TrustEnd, ended: EndedTrust, keepDevice?: string) {
    this.closeConnections(accountId, ended, keepDevice);
    if (ended.devices.length > 0) {
      await this.log(accountId, 'removed', { why, devices: ended.devices.length });
    }
  }

  /** Signs out the sessions that passed two-step only by trust, on these devices. */
  private async signOut(
    db: Db,
    accountId: number,
    deviceIds: string[],
    keep?: number,
  ): Promise<EndedTrust['signedOut']> {
    if (deviceIds.length === 0) return [];
    const rows = await db.query<{ device_id: string }>(
      `UPDATE accounts_sessions SET revoked_at = now()
       WHERE account_id = $1 AND device_id = ANY($2) AND mfa_trusted AND revoked_at IS NULL
         AND id <> $3
       RETURNING device_id`,
      [accountId, deviceIds, keep ?? 0],
    );
    return [...new Set(rows.map((r) => r.device_id))];
  }

  /** A game connection on a device whose trusted session ended is closed (not the asker's). */
  private closeConnections(accountId: number, ended: EndedTrust, keepDevice?: string): void {
    const devices = new Set(ended.signedOut);
    if (keepDevice) devices.delete(keepDevice);
    if (devices.size === 0) return;
    disconnectAccount(this.ctx, accountId, 'untrusted', 'accounts.disconnect.untrusted', devices);
  }

  /**
   * Expired trust is deleted by the hourly job; with the feature turned off (0 days) all of
   * it is, so it does not come back when the setting is raised again.
   */
  async purgeExpired(): Promise<void> {
    if ((await this.days()) <= 0) {
      await this.dropAllIfOff();
      return;
    }
    await this.ctx.db.query('DELETE FROM accounts_trusted_devices WHERE expires_at < now()');
  }

  /** Called when the settings change: turning the feature off ends all trust at once. */
  async dropAllIfOff(): Promise<void> {
    if ((await this.days()) > 0) return;
    const accounts = await this.ctx.db.query<{ account_id: number }>(
      'SELECT DISTINCT account_id FROM accounts_trusted_devices',
    );
    for (const a of accounts) await this.endAll(Number(a.account_id), 'turned-off');
  }
}
