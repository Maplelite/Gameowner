import {
  standardEvents,
  type CompiledExpression,
  type EntityKilled,
  type ModuleContext,
} from '@mmorpg/sdk';
import { OrderedRegistry } from './registries.js';
import { CharacterFailure } from './service.js';
import { EXP_CONTEXT, settingsSchema, type CharacterSettings } from './settings.js';
import type { CharacterStats } from './stats.js';

export { EXP_CONTEXT };

/**
 * EXP from `level` to the next; classes provides its EXP table through this. Undefined for
 * a level the table does not cover, which then uses the settings formula.
 */
export type ExpCurve = (level: number) => number | undefined;

/** EXP for a kill or another source, before it is shared. */
export interface ExpAward {
  characterId: number;
  amount: number;
  /** What it was for: `mob:12`, `quest:7`. */
  source: string;
  /**
   * Each receiver's own multiplier (loot's EXP coupons), applied to every share after the
   * distributor shared it: a coupon is its holder's alone, never the party's.
   */
  rate?: (characterId: number) => number | Promise<number>;
}

export interface ExpShare {
  characterId: number;
  amount: number;
}

/**
 * Shares a kill's EXP (design 2.14.4): parties splits it among members on the same map
 * within a level range. Returns undefined to pass; the first share returned is used.
 */
export type ExpDistributor = (award: ExpAward) => ExpShare[] | undefined;

/**
 * Scales the EXP a player loses on death (design 5.2.4): 0 for none (pvp in PvP zones,
 * inventory's protection item), or any factor. Undefined passes. It may wait (inventory uses
 * the charm up first); once one says 0 the rest are not asked, so no charm goes for nothing.
 */
export type DeathPenalty = (
  death: EntityKilled,
) => number | undefined | Promise<number | undefined>;

/** A level gained, as `character.leveled` says it. */
export interface LevelGained {
  characterId: number;
  level: number;
  previousLevel: number;
}

/**
 * Something a level-up gives (owner, level-up-rewards): the refill of HP, MP and the rest
 * (characters' own, `characters.refill`), and the gift boxes at milestone levels
 * (inventory's `levelGifts`, B6.3). Runs after every `character.leveled` listener has finished, so a class's
 * growth is in the maximums it reads.
 */
export type LevelReward = (gained: LevelGained) => void | Promise<void>;

export interface Progress {
  level: number;
  exp: number;
  /** EXP needed to reach the next level; 0 at the cap. */
  expToNext: number;
}

/**
 * Level and EXP (design 5 and 5.2.3): EXP awards through the distributor registry,
 * level-ups up to the cap with `character.leveled` for each level and the level rewards
 * after it, the EXP lost on death after the penalty registry, and AP grants. Level and EXP
 * save write-behind; a level-up saves at once.
 */
export class CharacterProgress {
  readonly distributors = new OrderedRegistry<ExpDistributor>();
  /**
   * The hook that keeps a death from costing EXP (design 5.2.4): inventory's protection
   * charm (B6.3) and pvp's PvP zones (B8) register here; 0 is no loss.
   */
  readonly deathPenalties = new OrderedRegistry<DeathPenalty>();
  /**
   * Told of every EXP gain as it is given (pvp's contested maps count who earned the most).
   * Listeners must be quick and must not throw; add returns the undo.
   */
  readonly expListeners = new Set<(characterId: number, amount: number) => void>();
  onExp(fn: (characterId: number, amount: number) => void): () => void {
    this.expListeners.add(fn);
    return () => void this.expListeners.delete(fn);
  }
  /** What each level gained gives, in order (B5.9): the refill, inventory's gifts (B6.3). */
  readonly levelRewards = new OrderedRegistry<LevelReward>();
  /** Told after a character's level or EXP changes: the HUD's EXP bar (B5.9). */
  changed: (characterId: number) => void = () => {};
  private curve: ExpCurve | undefined;
  private formula: { source: string; compiled: CompiledExpression } | undefined;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly stats: CharacterStats,
  ) {}

  private settings(): Promise<CharacterSettings> {
    return this.ctx.settings.get(settingsSchema);
  }

  /** classes sets its EXP table; undefined goes back to the settings formula. */
  setCurve(curve: ExpCurve | undefined): void {
    this.curve = curve;
  }

  /**
   * EXP from `level` to the next; 0 at or past the cap. `curve` replaces the EXP table
   * classes set, for previewing a draft table.
   */
  async expToNext(level: number, curve: ExpCurve | undefined = this.curve): Promise<number> {
    const s = await this.settings();
    if (level >= s.levelCap) return 0;
    const fromTable = curve?.(level);
    if (fromTable !== undefined) return Math.max(1, Math.round(fromTable));
    if (this.formula?.source !== s.expFormula) {
      this.formula = {
        source: s.expFormula,
        compiled: this.ctx.expressions.compile(s.expFormula, EXP_CONTEXT),
      };
    }
    return Math.max(1, Math.round(this.formula.compiled.evaluateNumber({ variables: { level } })));
  }

  async progress(characterId: number): Promise<Progress> {
    const c = await this.stats.state(characterId);
    const level = c.block.getLevel();
    return { level, exp: c.exp, expToNext: await this.expToNext(level) };
  }

  /**
   * Adds EXP and raises the level as far as it reaches, up to the cap. Emits
   * `character.leveled` once per level gained, after the new level is saved, and waits for
   * its listeners (a class's growth, skill points); then the level's rewards run.
   */
  async give(characterId: number, amount: number): Promise<Progress & { levelsGained: number }> {
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`bad EXP amount ${amount}`);
    for (const fn of this.expListeners) {
      try {
        fn(characterId, Math.floor(amount));
      } catch (err) {
        this.ctx.log.warn('an EXP listener failed', { err: String(err) });
      }
    }
    const c = await this.stats.state(characterId);
    const start = c.block.getLevel();
    let level = start;
    let exp = c.exp + Math.floor(amount);
    for (let need = await this.expToNext(level); need > 0 && exp >= need;) {
      exp -= need;
      level++;
      need = await this.expToNext(level);
    }
    if ((await this.expToNext(level)) === 0) exp = 0; // at the cap EXP stops
    c.exp = exp;
    if (level !== start) c.block.setLevel(level);
    this.markDirty(characterId);
    if (level !== start) {
      await this.ctx.db.writeBehind.flushNow(this.saveKey(characterId));
      for (let l = start + 1; l <= level; l++) {
        const gained = { characterId, level: l, previousLevel: l - 1 };
        // The kernel logs a listener that fails; the level stays, and its rewards still come.
        await this.ctx.events
          .emitAndWait(standardEvents.characterLeveled, gained)
          .catch(() => undefined);
        await this.reward(gained);
      }
    }
    this.changed(characterId);
    return { level, exp, expToNext: await this.expToNext(level), levelsGained: level - start };
  }

  /** Runs a level's rewards in order; one that fails is logged and the rest still run. */
  private async reward(gained: LevelGained): Promise<void> {
    for (const name of this.levelRewards.names()) {
      try {
        await this.levelRewards.find(name)?.(gained);
      } catch (err) {
        this.ctx.log.error('a level reward failed', {
          characterId: gained.characterId,
          reward: name,
          err: String(err),
        });
      }
    }
  }

  /**
   * Awards EXP for a kill or another source: applies the server EXP rate, lets the first
   * distributor that answers share it, multiplies each share by its receiver's own `rate`,
   * and gives each share. Returns the shares given.
   */
  async award(award: ExpAward): Promise<ExpShare[]> {
    const rate = (await this.settings()).expRate;
    const scaled = { ...award, amount: Math.floor(award.amount * rate) };
    let shares: ExpShare[] | undefined;
    for (const name of this.distributors.names()) {
      shares = this.distributors.find(name)!(scaled);
      if (shares) break;
    }
    shares ??= [{ characterId: award.characterId, amount: scaled.amount }];
    const own = award.rate;
    if (own) {
      // Rounded to a millionth first, so 1.1 times 50 is 55, not 55.000000001 or 54.
      shares = await Promise.all(
        shares.map(async (s) => ({
          characterId: s.characterId,
          amount: Math.floor(Math.round(s.amount * (await own(s.characterId)) * 1e6) / 1e6),
        })),
      );
    }
    for (const s of shares) if (s.amount > 0) await this.give(s.characterId, s.amount);
    return shares;
  }

  /**
   * A player died (design 5.2.4): penalty modifiers scale the configured EXP loss, which
   * never takes a character below 0 EXP or down a level. Returns the EXP lost.
   */
  async onDeath(death: EntityKilled): Promise<number> {
    if (death.characterId === undefined) return 0;
    const s = await this.settings();
    let factor = 1;
    for (const name of this.deathPenalties.names()) {
      factor *= (await this.deathPenalties.find(name)?.(death)) ?? 1;
      if (factor === 0) break;
    }
    const c = await this.stats.state(death.characterId);
    const need = await this.expToNext(c.block.getLevel());
    const loss = Math.min(c.exp, Math.floor((need * s.deathExpLossPercent * factor) / 100));
    if (loss <= 0) return 0;
    c.exp -= loss;
    this.markDirty(death.characterId);
    this.changed(death.characterId);
    return loss;
  }

  /**
   * Adds ability points (classes on level-up, quest rewards), then spends them as the
   * character's auto-assign says (B3.3b). Returns the free AP after that.
   */
  async grantAp(characterId: number, points: number): Promise<number> {
    if (!Number.isInteger(points) || points < 0) throw new Error(`bad AP amount ${points}`);
    const [row] = await this.ctx.db.query<{ ap: number }>(
      'UPDATE characters SET ap = ap + $2 WHERE id = $1 AND deleted_at IS NULL RETURNING ap',
      [characterId, points],
    );
    if (!row) throw new CharacterFailure('not_found');
    const loaded = this.stats.ifLoaded(characterId);
    if (loaded) loaded.ap = row.ap;
    await this.stats.spendGranted(characterId, points);
    return this.stats.ifLoaded(characterId)?.ap ?? row.ap;
  }

  /** Sets the level (GM tools); EXP starts the level at 0. Emits no level-up events. */
  async setLevel(characterId: number, level: number): Promise<void> {
    const cap = (await this.settings()).levelCap;
    if (!Number.isInteger(level) || level < 1 || level > cap) {
      throw new CharacterFailure('level_invalid', undefined, { cap });
    }
    const c = await this.stats.state(characterId);
    c.block.setLevel(level);
    c.exp = 0;
    this.markDirty(characterId);
    await this.ctx.db.writeBehind.flushNow(this.saveKey(characterId));
    this.changed(characterId);
  }

  /**
   * Changes the character's job (classes, on advancement). Saved at once. Only classes
   * decides which job is allowed; characters only stores it.
   */
  async setJob(characterId: number, jobId: number): Promise<void> {
    const [row] = await this.ctx.db.query<{ id: number }>(
      'UPDATE characters SET job_id = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id',
      [characterId, jobId],
    );
    if (!row) throw new CharacterFailure('not_found');
    const loaded = this.stats.ifLoaded(characterId);
    if (loaded) loaded.jobId = jobId;
  }

  private saveKey(characterId: number): string {
    return `characters.progress:${characterId}`;
  }

  private markDirty(characterId: number): void {
    this.ctx.db.writeBehind.markDirty(this.saveKey(characterId), async () => {
      const c = await this.stats.state(characterId);
      await this.ctx.db.query('UPDATE characters SET level = $2, exp = $3 WHERE id = $1', [
        characterId,
        c.block.getLevel(),
        c.exp,
      ]);
    });
  }
}
