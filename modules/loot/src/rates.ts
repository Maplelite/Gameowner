import type { EffectTransaction, ModuleContext } from '@mmorpg/sdk';
import { Registry } from './registry.js';

export const RATE_KINDS = ['exp', 'drop', 'gold'] as const;
export type RateKind = (typeof RATE_KINDS)[number];

/**
 * A rate another module gives (an event's double EXP, a premium pass): a multiplier for a
 * character and a kind, or undefined for none. They multiply together.
 */
export type RateSource = (characterId: number, kind: RateKind) => number | undefined;

/** A personal rate a character holds now. */
export interface HeldRate {
  kind: RateKind;
  source: string;
  multiplier: number;
  endsAt: number;
}

/**
 * Personal rates (B5.7b): a 2x EXP coupon, a drop or gold coupon, or a GM's rate, for one
 * character until it ends (wall-clock time, so it ends while the character is away too).
 * Saved in `loot_rates`; the highest of a kind applies (two EXP coupons do not stack), and
 * the rates other modules register multiply it. Kept in memory once read.
 */
export class Rates {
  /** Other modules' rates; a hot reload hands it to the next version. */
  sources = new Registry<RateSource>();
  private readonly held = new Map<number, HeldRate[]>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * Gives a character a rate for `ms` milliseconds from now, under `source` (one coupon
   * kind replaces its own earlier one). A multiplier of 1, or no time, takes it away. With
   * `transaction` (a coupon used from the bag, B6.3) it is written in that transaction and
   * read back once it commits.
   */
  async set(
    characterId: number,
    kind: RateKind,
    multiplier: number,
    ms: number,
    source = 'gm',
    transaction?: EffectTransaction,
  ): Promise<void> {
    if (!Number.isFinite(multiplier) || multiplier < 0) throw new Error('bad rate');
    const db = transaction?.tx ?? this.ctx.db;
    if (multiplier === 1 || ms <= 0) {
      await db.query(
        'DELETE FROM loot_rates WHERE character_id = $1 AND kind = $2 AND source = $3',
        [characterId, kind, source],
      );
    } else {
      await db.query(
        `INSERT INTO loot_rates (character_id, kind, source, multiplier, ends_at)
         VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0))
         ON CONFLICT (character_id, kind, source)
         DO UPDATE SET multiplier = EXCLUDED.multiplier, ends_at = EXCLUDED.ends_at`,
        [characterId, kind, source, multiplier, this.now() + ms],
      );
    }
    const reload = async () => {
      this.held.delete(characterId);
      await this.load(characterId);
    };
    if (transaction) transaction.afterCommit(reload);
    else await reload();
  }

  /** A character's rates that have not ended, read from the database once. */
  async load(characterId: number): Promise<HeldRate[]> {
    const known = this.held.get(characterId);
    if (known) return this.active(known);
    const rows = await this.ctx.db.query<{
      kind: RateKind;
      source: string;
      multiplier: number;
      ends_ms: string;
    }>(
      `SELECT kind, source, multiplier, (extract(epoch FROM ends_at) * 1000)::bigint AS ends_ms
       FROM loot_rates WHERE character_id = $1`,
      [characterId],
    );
    const list = rows.map((r) => ({
      kind: r.kind,
      source: r.source,
      multiplier: Number(r.multiplier),
      endsAt: Number(r.ends_ms),
    }));
    this.held.set(characterId, list);
    return this.active(list);
  }

  private active(list: HeldRate[]): HeldRate[] {
    const now = this.now();
    return list.filter((r) => r.endsAt > now);
  }

  /** The rate that applies to a character now: its highest personal one times the others. */
  async of(characterId: number, kind: RateKind): Promise<number> {
    const mine = (await this.load(characterId)).filter((r) => r.kind === kind);
    let rate = mine.length === 0 ? 1 : Math.max(...mine.map((r) => r.multiplier));
    for (const source of this.sources.values()) rate *= source(characterId, kind) ?? 1;
    return rate;
  }

  /** The character left the world: read again next time. */
  forget(characterId: number): void {
    this.held.delete(characterId);
  }

  /** Purges a character's rates (character.purged). */
  async purge(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM loot_rates WHERE character_id = $1', [characterId]);
    this.held.delete(characterId);
  }

  /** Ended rates leave the table (a job, now and then). */
  async sweep(): Promise<void> {
    await this.ctx.db.query('DELETE FROM loot_rates WHERE ends_at < now()');
  }
}
