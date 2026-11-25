import { randomUUID } from 'node:crypto';
import type { ClaimResult, SessionRegistry } from '@mmorpg/sdk';
import type { CorePersistence } from '../db/persistence.js';
import type { CoreLogger } from '../logger.js';

/**
 * One live session per character across all processes (design 2.26.1), enforced by
 * the primary key on character_sessions. A row whose heartbeat is older than the stale
 * window belongs to a crashed process and may be taken over.
 */
export class CoreSessionRegistry implements SessionRegistry {
  readonly processId = randomUUID();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: CorePersistence,
    private readonly worldId: number,
    private readonly channelId: number,
    private readonly log: CoreLogger,
    private readonly heartbeatMs = 10_000,
    private readonly staleMs = 30_000,
  ) {}

  async claim(characterId: number): Promise<ClaimResult> {
    const rows = await this.db.query<{ process_id: string }>(
      `INSERT INTO character_sessions (character_id, world_id, channel_id, process_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (character_id) DO UPDATE
         SET world_id = EXCLUDED.world_id, channel_id = EXCLUDED.channel_id,
             process_id = EXCLUDED.process_id, heartbeat = now(), created_at = now()
         WHERE character_sessions.heartbeat < now() - make_interval(secs => $5)
       RETURNING process_id`,
      [characterId, this.worldId, this.channelId, this.processId, this.staleMs / 1000],
    );
    if (rows.length > 0) return { ok: true };
    const owner = await this.db.query<{ process_id: string }>(
      'SELECT process_id FROM character_sessions WHERE character_id = $1',
      [characterId],
    );
    return { ok: false, reason: 'already_online', processId: owner[0]?.process_id ?? 'unknown' };
  }

  async release(characterId: number): Promise<void> {
    await this.db.query(
      'DELETE FROM character_sessions WHERE character_id = $1 AND process_id = $2',
      [characterId, this.processId],
    );
  }

  async isLive(characterId: number): Promise<boolean> {
    const rows = await this.db.query(
      `SELECT 1 FROM character_sessions
       WHERE character_id = $1 AND heartbeat >= now() - make_interval(secs => $2)`,
      [characterId, this.staleMs / 1000],
    );
    return rows.length > 0;
  }

  async start(): Promise<void> {
    // Crash recovery: clear sessions left behind by dead processes.
    await this.db.query(
      'DELETE FROM character_sessions WHERE heartbeat < now() - make_interval(secs => $1)',
      [this.staleMs / 1000],
    );
    this.timer = setInterval(() => {
      this.db
        .query('UPDATE character_sessions SET heartbeat = now() WHERE process_id = $1', [
          this.processId,
        ])
        .catch((err: unknown) => this.log.error('session heartbeat failed', { err: String(err) }));
    }, this.heartbeatMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.db.query('DELETE FROM character_sessions WHERE process_id = $1', [this.processId]);
  }
}
