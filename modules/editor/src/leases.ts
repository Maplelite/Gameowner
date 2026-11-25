import type { ModuleContext } from '@mmorpg/sdk';

export interface Lease {
  resource: string;
  holderId: number;
  holderName: string;
  expiresAt: Date;
}

type LeaseRow = { resource: string; holder_id: number; holder_name: string; expires_at: Date };

const toLease = (r: LeaseRow): Lease => ({
  resource: r.resource,
  holderId: r.holder_id,
  holderName: r.holder_name,
  expiresAt: r.expires_at,
});

/**
 * Edit leases (design 2.26.8): one person edits a map at a time, and everyone sees who.
 * A lease lasts `leaseSeconds` and is renewed by acquiring it again while the map is open;
 * once it expires anyone may take it. Kept in the database, so every server process agrees.
 */
export class Leases {
  constructor(private readonly ctx: ModuleContext) {}

  /** Takes or renews a lease. Returns the lease that holds now: yours, or someone else's. */
  async acquire(
    resource: string,
    holder: { id: number; name: string },
    seconds: number,
  ): Promise<{ ok: boolean; lease: Lease }> {
    const taken = await this.ctx.db.query<LeaseRow>(
      `INSERT INTO editor_leases (game_id, resource, holder_id, holder_name, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
       ON CONFLICT (game_id, resource) DO UPDATE SET
         holder_id = EXCLUDED.holder_id, holder_name = EXCLUDED.holder_name,
         expires_at = EXCLUDED.expires_at
       WHERE editor_leases.holder_id = EXCLUDED.holder_id OR editor_leases.expires_at <= now()
       RETURNING resource, holder_id, holder_name, expires_at`,
      [this.ctx.gameId, resource, holder.id, holder.name, seconds],
    );
    if (taken[0]) return { ok: true, lease: toLease(taken[0]) };
    const held = await this.current(resource);
    // Freed between the two statements: try once more.
    if (!held) return this.acquire(resource, holder, seconds);
    return { ok: false, lease: held };
  }

  /** The lease on a resource while it lasts. */
  async current(resource: string): Promise<Lease | undefined> {
    const rows = await this.ctx.db.query<LeaseRow>(
      `SELECT resource, holder_id, holder_name, expires_at FROM editor_leases
       WHERE game_id = $1 AND resource = $2 AND expires_at > now()`,
      [this.ctx.gameId, resource],
    );
    return rows[0] && toLease(rows[0]);
  }

  /** A purged account (B3.2b): its leases end, and with them its name on them. */
  async forget(accountId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM editor_leases WHERE game_id = $1 AND holder_id = $2', [
      this.ctx.gameId,
      accountId,
    ]);
  }

  async release(resource: string, holderId: number): Promise<boolean> {
    const rows = await this.ctx.db.query(
      `DELETE FROM editor_leases WHERE game_id = $1 AND resource = $2 AND holder_id = $3
       RETURNING resource`,
      [this.ctx.gameId, resource, holderId],
    );
    return rows.length > 0;
  }

  /** Every lease still running, for the editor's "who is editing what" view. */
  async list(): Promise<Lease[]> {
    const rows = await this.ctx.db.query<LeaseRow>(
      `SELECT resource, holder_id, holder_name, expires_at FROM editor_leases
       WHERE game_id = $1 AND expires_at > now() ORDER BY resource`,
      [this.ctx.gameId],
    );
    return rows.map(toLease);
  }

  /** Drops expired leases (a job; expired ones are already free to take). */
  async purge(): Promise<void> {
    await this.ctx.db.query(
      'DELETE FROM editor_leases WHERE game_id = $1 AND expires_at <= now()',
      [this.ctx.gameId],
    );
  }
}
