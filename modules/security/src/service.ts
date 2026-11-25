import type { Connection, ConnectionFlag, ModuleContext } from '@mmorpg/sdk';
import type { SecuritySettings } from './settings.js';

export type FlagStatus = 'open' | 'reviewed' | 'dismissed';

/** One stored flag: a suspicion for staff, with how often it was seen. */
export interface Flag {
  id: number;
  kind: string;
  /** `account:<id>`, or `address:<ip>` for a connection without an account. */
  subject: string;
  accountId: number | null;
  characterId: number | null;
  address: string | null;
  deviceId: string | null;
  count: number;
  detail: Record<string, unknown>;
  firstAt: Date;
  lastAt: Date;
  status: FlagStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  note: string | null;
}

/** A device or network address that several accounts connected from. */
export interface SharedLogin {
  kind: 'device' | 'network';
  value: string;
  accounts: number[];
  firstAt: Date;
  lastAt: Date;
}

interface FlagRow extends Record<string, unknown> {
  id: number;
  kind: string;
  subject: string;
  account_id: number | null;
  character_id: number | null;
  address: string | null;
  device_id: string | null;
  count: number;
  detail: Record<string, unknown>;
  first_at: Date;
  last_at: Date;
  status: FlagStatus;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  note: string | null;
}

const toFlag = (r: FlagRow): Flag => ({
  id: Number(r.id),
  kind: r.kind,
  subject: r.subject,
  accountId: r.account_id === null ? null : Number(r.account_id),
  characterId: r.character_id === null ? null : Number(r.character_id),
  address: r.address,
  deviceId: r.device_id,
  count: r.count,
  detail: r.detail,
  firstAt: r.first_at,
  lastAt: r.last_at,
  status: r.status,
  reviewedBy: r.reviewed_by,
  reviewedAt: r.reviewed_at,
  note: r.note,
});

/** A connection the module follows: when it opened, and what it has flagged lately. */
interface Followed {
  openedAt: number;
  longFlagged: boolean;
}

/** Writes held back for one connection and kind (flagEverySeconds). */
interface Held {
  at: number;
  extra: number;
  last: ConnectionFlag;
}

/**
 * Flags for staff to review (design 2.6, B3.1b). The gateway and modules flag connections
 * (`Connection.flag`, the `core.connection.flagged` event); this keeps one open flag per kind
 * and subject with a rising count, lists accounts that share a device or network, and
 * flags long unbroken sessions. It never kicks, mutes or bans: that is staff's call (B8.9).
 */
export class SecurityService {
  private readonly followed = new Map<string, Followed>();
  /** Per connection, per kind. Stored and dropped on close, or once its window has passed. */
  private readonly held = new Map<string, Map<string, Held>>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => SecuritySettings,
    private readonly now: () => number = Date.now,
  ) {}

  /** A flag from the gateway or a module; repeats inside flagEverySeconds only count. */
  async flagged(flag: ConnectionFlag): Promise<void> {
    const now = this.now();
    let kinds = this.held.get(flag.connectionId);
    const held = kinds?.get(flag.kind);
    if (held && now - held.at < this.settings().flagEverySeconds * 1000) {
      held.extra++;
      held.last = flag;
      return;
    }
    if (!kinds) this.held.set(flag.connectionId, (kinds = new Map()));
    kinds.set(flag.kind, { at: now, extra: 0, last: flag });
    await this.record(flag, 1 + (held?.extra ?? 0));
  }

  /**
   * Stores the repeats held back once their window has passed, and forgets the window. A
   * connection that never finished its handshake has no closed event, so this is what
   * keeps its last flag and keeps the map small (run every second).
   */
  async flushHeld(): Promise<void> {
    const now = this.now();
    const every = this.settings().flagEverySeconds * 1000;
    const due: Held[] = [];
    for (const [connectionId, kinds] of this.held) {
      for (const [kind, held] of kinds) {
        if (now - held.at < every) continue;
        kinds.delete(kind);
        if (held.extra > 0) due.push(held);
      }
      if (kinds.size === 0) this.held.delete(connectionId);
    }
    for (const held of due) await this.record(held.last, held.extra);
  }

  /** Stores a flag, or adds to the open one of its kind and subject. */
  async record(flag: Omit<ConnectionFlag, 'connectionId'>, count = 1): Promise<Flag> {
    const subject =
      flag.accountId === null ? `address:${flag.remoteAddress}` : `account:${flag.accountId}`;
    const rows = await this.ctx.db.query<FlagRow & { created: boolean }>(
      `INSERT INTO security_flags
         (game_id, kind, subject, account_id, character_id, address, device_id, count, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (game_id, kind, subject) WHERE status = 'open'
       DO UPDATE SET count = security_flags.count + EXCLUDED.count, last_at = now(),
         detail = EXCLUDED.detail, address = EXCLUDED.address,
         character_id = coalesce(EXCLUDED.character_id, security_flags.character_id),
         device_id = coalesce(EXCLUDED.device_id, security_flags.device_id)
       RETURNING *, (xmax = 0) AS created`,
      [
        this.ctx.gameId,
        flag.kind,
        subject,
        flag.accountId,
        flag.characterId,
        flag.remoteAddress,
        flag.deviceId,
        count,
        JSON.stringify(flag.detail),
      ],
    );
    const row = rows[0]!;
    if (row.created) {
      await this.ctx.audit.write({
        actor: 'system',
        action: 'flag',
        target: subject,
        data: { id: Number(row.id), kind: flag.kind },
      });
    }
    return toFlag(row);
  }

  /** A connection is ready: remember where its account connected from. */
  async opened(conn: Connection): Promise<void> {
    this.followed.set(conn.id, { openedAt: this.now(), longFlagged: false });
    const accountId = conn.session.accountId;
    if (accountId === null) return;
    await this.seen(accountId, conn.remoteAddress, conn.session.deviceId ?? null);
  }

  /**
   * An account signed in or connected from an address and device: remembers it, and flags
   * the account when enough accounts used the same device or network in the window.
   */
  async seen(accountId: number, remoteAddress: string, deviceId: string | null): Promise<void> {
    const s = this.settings();
    const seen: [kind: 'device' | 'network', value: string | null, limit: number][] = [
      ['device', deviceId, s.deviceAccounts],
      ['network', remoteAddress, s.networkAccounts],
    ];
    for (const [kind, value, limit] of seen) {
      if (!value) continue;
      await this.ctx.db.query(
        `INSERT INTO security_logins (game_id, kind, value, account_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (game_id, kind, value, account_id)
         DO UPDATE SET count = security_logins.count + 1, last_at = now()`,
        [this.ctx.gameId, kind, value, accountId],
      );
      const rows = await this.ctx.db.query<{ accounts: string[] }>(
        `SELECT array_agg(account_id ORDER BY account_id) AS accounts FROM security_logins
         WHERE game_id = $1 AND kind = $2 AND value = $3
           AND last_at > now() - make_interval(days => $4)`,
        [this.ctx.gameId, kind, value, s.sharedWindowDays],
      );
      const accounts = (rows[0]?.accounts ?? []).map(Number);
      if (accounts.length < limit) continue;
      await this.record({
        accountId,
        characterId: null,
        remoteAddress,
        deviceId,
        kind: kind === 'device' ? 'security.shared-device' : 'security.shared-network',
        detail: { accounts, [kind === 'device' ? 'device' : 'address']: value },
      });
    }
  }

  /** A connection closed: writes still held back are stored. */
  async closed(connectionId: string): Promise<void> {
    this.followed.delete(connectionId);
    const kinds = this.held.get(connectionId);
    this.held.delete(connectionId);
    for (const held of kinds?.values() ?? []) {
      if (held.extra > 0) await this.record(held.last, held.extra);
    }
  }

  /** Connections in play for longSessionHours without a break are flagged once. */
  checkLongSessions(): void {
    const limit = this.settings().longSessionHours * 3_600_000;
    const now = this.now();
    for (const [id, f] of this.followed) {
      if (f.longFlagged || now - f.openedAt < limit) continue;
      const conn = this.ctx.connections.get(id);
      if (!conn || conn.session.characterId === null) continue;
      f.longFlagged = true;
      conn.flag('security.long-session', {
        hours: Math.floor((now - f.openedAt) / 3_600_000),
        characterId: conn.session.characterId,
      });
    }
  }

  async flags(
    query: {
      status?: FlagStatus | 'all';
      kind?: string;
      accountId?: number;
      limit?: number;
    } = {},
  ): Promise<Flag[]> {
    const rows = await this.ctx.db.query<FlagRow>(
      `SELECT * FROM security_flags
       WHERE game_id = $1 AND ($2::text = 'all' OR status = $2)
         AND ($3::text IS NULL OR kind = $3) AND ($4::bigint IS NULL OR account_id = $4)
       ORDER BY last_at DESC, id DESC LIMIT $5`,
      [
        this.ctx.gameId,
        query.status ?? 'open',
        query.kind ?? null,
        query.accountId ?? null,
        query.limit ?? 50,
      ],
    );
    return rows.map(toFlag);
  }

  /** Staff closed a flag: a later flag of that kind opens a new one. */
  async review(
    id: number,
    status: Exclude<FlagStatus, 'open'>,
    by: string,
    note?: string,
  ): Promise<Flag | undefined> {
    const rows = await this.ctx.db.query<FlagRow>(
      `UPDATE security_flags SET status = $3, reviewed_by = $4, reviewed_at = now(), note = $5
       WHERE game_id = $1 AND id = $2 RETURNING *`,
      [this.ctx.gameId, id, status, by, note ?? null],
    );
    if (!rows[0]) return undefined;
    await this.ctx.audit.write({
      actor: by,
      action: 'review',
      target: rows[0].subject,
      data: { id, status, kind: rows[0].kind },
    });
    return toFlag(rows[0]);
  }

  /** Devices and addresses that two or more accounts used in the window. */
  async shared(query: { accountId?: number; limit?: number } = {}): Promise<SharedLogin[]> {
    const rows = await this.ctx.db.query<{
      kind: 'device' | 'network';
      value: string;
      accounts: string[];
      first_at: Date;
      last_at: Date;
    }>(
      `SELECT kind, value, array_agg(account_id ORDER BY account_id) AS accounts,
         min(first_at) AS first_at, max(last_at) AS last_at
       FROM security_logins
       WHERE game_id = $1 AND last_at > now() - make_interval(days => $2)
         AND ($3::bigint IS NULL OR (kind, value) IN (
           SELECT kind, value FROM security_logins WHERE game_id = $1 AND account_id = $3))
       GROUP BY kind, value HAVING count(*) >= 2
       ORDER BY max(last_at) DESC LIMIT $4`,
      [
        this.ctx.gameId,
        this.settings().sharedWindowDays,
        query.accountId ?? null,
        query.limit ?? 50,
      ],
    );
    return rows.map((r) => ({
      kind: r.kind,
      value: r.value,
      accounts: r.accounts.map(Number),
      firstAt: r.first_at,
      lastAt: r.last_at,
    }));
  }

  /**
   * The account is gone for good (account.purged, B3.2b): its logins and every flag about
   * it go too, with the addresses and devices they hold.
   */
  async forget(accountId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM security_logins WHERE game_id = $1 AND account_id = $2', [
      this.ctx.gameId,
      accountId,
    ]);
    await this.ctx.db.query('DELETE FROM security_flags WHERE game_id = $1 AND account_id = $2', [
      this.ctx.gameId,
      accountId,
    ]);
  }

  /** Deletes old logins and closed flags (privacy, design 2.26.7). */
  async purge(): Promise<void> {
    const days = this.settings().retentionDays;
    await this.ctx.db.query(
      `DELETE FROM security_logins WHERE game_id = $1 AND last_at < now() - make_interval(days => $2)`,
      [this.ctx.gameId, days],
    );
    await this.ctx.db.query(
      `DELETE FROM security_flags WHERE game_id = $1 AND status <> 'open'
         AND last_at < now() - make_interval(days => $2)`,
      [this.ctx.gameId, days],
    );
  }
}
