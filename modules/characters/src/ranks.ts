import type { ModuleContext } from '@mmorpg/sdk';

/** A board's places: a character and its score, best first. */
export interface RankRow {
  id: number;
  score: number;
}

/**
 * The characters' own boards (C5, owner, 18 November): level (EXP breaks a tie) and fame, for the
 * titles a board's top places earn. A job narrows level to one class. Deleted and test-play
 * characters never rank.
 */
export class CharacterRanks {
  constructor(private readonly ctx: ModuleContext) {}

  async top(board: 'level' | 'fame', limit: number, jobId?: number): Promise<RankRow[]> {
    const score = board === 'level' ? 'level * 1000000000::bigint + exp' : 'fame';
    const params: unknown[] = [this.ctx.gameId, Math.max(1, Math.min(1000, Math.floor(limit)))];
    let job = '';
    if (jobId !== undefined) {
      params.push(jobId);
      job = `AND job_id = $${params.length}`;
    }
    const rows = await this.ctx.db.query<{ id: number; score: string; level: number }>(
      `SELECT id, level, ${score} AS score FROM characters
       WHERE game_id = $1 AND deleted_at IS NULL AND NOT test_play ${job}
       ORDER BY ${score} DESC, id LIMIT $2`,
      params,
    );
    return rows.map((r) => ({ id: r.id, score: board === 'level' ? r.level : Number(r.score) }));
  }
}
