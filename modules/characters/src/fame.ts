import type { ModuleContext, Queryable } from '@mmorpg/sdk';
import { CharacterFailure } from './service.js';
import type { CharacterStats } from './stats.js';

/**
 * Fame (design 5, review D14): a popularity stat other players raise or lower by 1, once
 * per day per target on the reset clock. Quest rewards add fame with no limit. Every
 * change is in character_fame_log.
 */
export class CharacterFame {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly stats: CharacterStats,
  ) {}

  /** A player raises (+1) or lowers (-1) another's fame. Returns the target's new fame. */
  async adjust(actorId: number, targetId: number, delta: 1 | -1): Promise<number> {
    if (delta !== 1 && delta !== -1) throw new Error('fame changes by 1 or -1');
    if (actorId === targetId) throw new CharacterFailure('fame_self');
    const since = this.ctx.resetClock.lastDaily();
    const fame = await this.ctx.db.transaction(async (tx) => {
      // One adjustment per actor and target per day; the lock keeps a double click to one.
      await tx.query('SELECT id FROM characters WHERE id = $1 FOR UPDATE', [actorId]);
      const [used] = await tx.query(
        `SELECT 1 FROM character_fame_log
         WHERE actor_id = $1 AND target_id = $2 AND created_at >= $3`,
        [actorId, targetId, since],
      );
      if (used) throw new CharacterFailure('fame_used');
      return this.write(tx, targetId, delta, actorId, 'player');
    });
    return this.loadedFame(targetId, fame);
  }

  /** Adds fame without the daily limit (quest rewards, GM tools). */
  async add(targetId: number, delta: number, reason: string): Promise<number> {
    if (!Number.isSafeInteger(delta)) throw new Error(`bad fame amount ${delta}`);
    const fame = await this.ctx.db.transaction((tx) =>
      this.write(tx, targetId, delta, null, reason),
    );
    return this.loadedFame(targetId, fame);
  }

  /** Keeps a loaded character's fame in step, once the change is committed. */
  private loadedFame(targetId: number, fame: number): number {
    const loaded = this.stats.ifLoaded(targetId);
    if (loaded) loaded.fame = fame;
    return fame;
  }

  private async write(
    tx: Queryable,
    targetId: number,
    delta: number,
    actorId: number | null,
    reason: string,
  ): Promise<number> {
    const [row] = await tx.query<{ fame: number }>(
      'UPDATE characters SET fame = fame + $2 WHERE id = $1 AND deleted_at IS NULL RETURNING fame',
      [targetId, delta],
    );
    if (!row) throw new CharacterFailure('not_found');
    await tx.query(
      `INSERT INTO character_fame_log (actor_id, target_id, delta, reason) VALUES ($1, $2, $3, $4)`,
      [actorId, targetId, delta, reason],
    );
    return row.fame;
  }
}
