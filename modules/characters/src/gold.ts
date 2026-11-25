import type { ModuleContext, Queryable } from '@mmorpg/sdk';
import { CharacterFailure } from './service.js';

/**
 * The gold helper (design 5.2.1): gold changes only here, inside a database transaction,
 * and every change is logged with its reason. Shops, trades, mail and crafting pass
 * their own transaction so gold and items move together or not at all.
 */
export class CharacterGold {
  constructor(private readonly ctx: ModuleContext) {}

  /**
   * The game's gold tax on gold passing between players (B7.6c): the module that owns the rate
   * (trade) sets it here, so any module lower down (mail) takes the same tax, rounded the same.
   * None set: no tax.
   */
  private taxer: ((gold: number) => number) | undefined;

  setTax(fn: ((gold: number) => number) | undefined): () => void {
    this.taxer = fn;
    return () => {
      if (this.taxer === fn) this.taxer = undefined;
    };
  }

  /** The tax on `gold` given from one player to another (0 when there is none). */
  tax(gold: number): number {
    const t = this.taxer?.(gold) ?? 0;
    return Number.isSafeInteger(t) && t > 0 ? Math.min(t, gold) : 0;
  }

  async balance(characterId: number): Promise<number> {
    const [row] = await this.ctx.db.query<{ gold: string }>(
      'SELECT gold FROM characters WHERE id = $1 AND deleted_at IS NULL',
      [characterId],
    );
    if (!row) throw new CharacterFailure('not_found');
    return Number(row.gold);
  }

  /**
   * Adds `delta` gold (negative to take). Refused with not_enough_gold when the balance
   * would go below 0. Runs in `db` when given (the caller's transaction), else in its own.
   * Returns the new balance.
   */
  change(characterId: number, delta: number, reason: string, db?: Queryable): Promise<number> {
    if (!Number.isSafeInteger(delta)) throw new Error(`bad gold amount ${delta}`);
    if (!reason) throw new Error('gold changes need a reason');
    const run = async (q: Queryable) => {
      const [row] = await q.query<{ gold: string }>(
        `UPDATE characters SET gold = gold + $2
         WHERE id = $1 AND deleted_at IS NULL AND gold + $2 >= 0 RETURNING gold`,
        [characterId, delta],
      );
      if (!row) {
        const [exists] = await q.query(
          'SELECT 1 FROM characters WHERE id = $1 AND deleted_at IS NULL',
          [characterId],
        );
        throw new CharacterFailure(exists ? 'not_enough_gold' : 'not_found', undefined, {
          amount: -delta,
        });
      }
      const balance = Number(row.gold);
      await q.query(
        `INSERT INTO character_gold_log (character_id, delta, balance, reason) VALUES ($1, $2, $3, $4)`,
        [characterId, delta, balance, reason],
      );
      return balance;
    };
    return db ? run(db) : this.ctx.db.transaction(run);
  }

  /** Moves gold between two characters in one transaction (trades, mail). */
  transfer(
    from: number,
    to: number,
    amount: number,
    reason: string,
    db?: Queryable,
  ): Promise<{ from: number; to: number }> {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`bad gold amount ${amount}`);
    const run = async (q: Queryable) => {
      // Lock both rows in id order so two transfers the other way cannot deadlock.
      await q.query('SELECT id FROM characters WHERE id = ANY($1) ORDER BY id FOR UPDATE', [
        [from, to],
      ]);
      const fromBalance = await this.change(from, -amount, reason, q);
      const toBalance = await this.change(to, amount, reason, q);
      return { from: fromBalance, to: toBalance };
    };
    return db ? run(db) : this.ctx.db.transaction(run);
  }
}
