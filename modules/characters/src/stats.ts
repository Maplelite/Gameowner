import {
  standardEvents,
  type EffectTransaction,
  type ModuleContext,
  type Queryable,
} from '@mmorpg/sdk';
import { resourceDefs, statDefs, type ResourceDefRow, type StatDefRow } from './stat-content.js';
import { compileStats, StatBlock, type Modifier, type StatSheet } from './stat-engine.js';
import { CharacterFailure } from './service.js';

/** HP and MP live in the characters table; other resources in character_resources. */
const COLUMN_RESOURCES = new Set(['hp', 'mp']);

/**
 * A source of modifiers kept outside characters (passive skills, B5.4c) putting its own back
 * on a character that has just loaded. It must not load the character again (it would wait
 * for itself): the character is loaded, so `ifLoaded` and the modifier calls work.
 */
export type StatsLoader = (characterId: number) => void | Promise<void>;

/** A class's override of what one AP adds to a stat (classes_ap_gains, design 5.2.3). */
export type ApGainProvider = (
  characterId: number,
  stat: string,
) => { min: number; max: number } | undefined;

/** A character in memory while it plays: stats, points, EXP and resources. */
export interface LoadedCharacter {
  accountId: number;
  /** Holds the level too. */
  block: StatBlock;
  ap: number;
  exp: number;
  fame: number;
  /** The character's job (classes content); only classes changes it. */
  jobId: number;
  /** Current resource values; null means full. */
  resources: Map<string, number | null>;
}

type Loaded = LoadedCharacter;

/** One line of the stats window, with its breakdown for the tooltip (design 5.1). */
export interface StatLine {
  key: string;
  label: string;
  abbreviation: string;
  group: string;
  order: number;
  kind: StatDefRow['kind'];
  value: number;
  /** The stored base value, or the formula's result. */
  base: number;
  apCost: number;
  /** What one AP adds: the stat's own gain, or the class's range (B6.12). */
  apGain: { min: number; max: number };
  modifiers: { source: string; stage: Modifier['stage']; value: number }[];
}

export interface ResourceLine {
  key: string;
  label: string;
  value: number;
  max: number;
  color: string;
  hudSlot: number;
  /** The bar's icon (a content asset hash) and whether it shows as pips (B5.12). */
  icon: string;
  pips: boolean;
}

/** A restore spread over time: its whole amount in `parts`, one every SPREAD_MS. */
interface Spread {
  key: string;
  amount: number;
  parts: number;
  given: number;
  nextAt: number;
}

/** The time between the parts of a spread restore. */
const SPREAD_MS = 1000;

export interface StatsView {
  level: number;
  ap: number;
  stats: StatLine[];
  resources: ResourceLine[];
}

/**
 * Character stats at runtime (design 5.2.3 and 5.2.4): loads base values, keeps modifiers
 * and resource values in memory, allocates AP, and saves resources write-behind. Only
 * this module writes character_stats and character_resources.
 */
/** A module's additions to stats on screen (B5.1f): the stat, a string key naming why, and how much. */
export type ShownBonusProvider = () => readonly { stat: string; source: string; value: number }[];

export class CharacterStats {
  private compiled: { version: number; sheet: StatSheet } | undefined;
  private readonly loaded = new Map<number, Loaded>();
  private apGain: ApGainProvider | undefined;
  private lineage: ((jobId: number) => readonly number[]) | undefined;
  private readonly loaders: StatsLoader[] = [];
  /** What other modules' settings add to a stat on screen only (B5.1f), see addShownBonuses. */
  private readonly shownBonuses: ShownBonusProvider[] = [];
  /** Characters whose loaders are still running; a load waits for them. */
  private readonly settling = new Map<number, Promise<void>>();
  /** Restores spread over time (B6.3: MP over time), per character. */
  private readonly spreads = new Map<number, Spread[]>();
  /**
   * Told after a resource other than HP changes (the HUD, B5.9). HP is combat's, which
   * tells the client itself (`combat.health`).
   */
  resourceChanged: (characterId: number) => void = () => {};

  constructor(
    private readonly ctx: ModuleContext,
    private readonly random: () => number = Math.random,
  ) {}

  /** The active version's stat definitions, compiled once per content version. */
  sheet(): StatSheet {
    const version = this.ctx.content.activeVersion;
    if (this.compiled?.version !== version) {
      const rows = [...this.ctx.content.snapshot().all(statDefs).values()];
      const { sheet, problems } = compileStats(rows, this.ctx.expressions);
      if (!sheet) {
        // Publish validation refuses these; an old version can still carry them.
        throw new Error(`stat definitions do not compile: ${problems.map((p) => p.message)}`);
      }
      this.compiled = { version, sheet };
      for (const l of this.loaded.values()) l.block.rebind(sheet);
    }
    return this.compiled.sheet;
  }

  private defs(): Map<string, StatDefRow> {
    return new Map([...this.ctx.content.snapshot().all(statDefs).values()].map((d) => [d.key, d]));
  }

  private resourceDefs(): ResourceDefRow[] {
    return [...this.ctx.content.snapshot().all(resourceDefs).values()].sort(
      (a, b) => a.hud_slot - b.hud_slot || a.key.localeCompare(b.key),
    );
  }

  /**
   * A stat block for any entity (monsters, summons, pets) with the same definitions.
   * `fixed` names derived stats whose value is the one in `base`, not their formula (a
   * monster's written values, mobs B5.6); stats that read them see that value.
   */
  createBlock(
    base: Readonly<Record<string, number>> = {},
    level = 1,
    fixed: Iterable<string> = [],
  ): StatBlock {
    return new StatBlock(this.sheet(), base, level, fixed);
  }

  /** The base values a new character starts with: every base stat at its default. */
  startingBase(): Record<string, number> {
    const base: Record<string, number> = {};
    for (const d of this.defs().values()) if (d.kind === 'base') base[d.key] = d.default_value;
    return base;
  }

  /**
   * Classes tell which jobs a job grew from (B5.12): a class bar of a job is also the bar of
   * every job that grew from it. Without classes a job is only itself.
   */
  overrideLineage(provider: ((jobId: number) => readonly number[]) | undefined): void {
    this.lineage = provider;
  }

  /** Whether a character has a resource: every one for all, a class bar for its jobs only. */
  has(characterId: number, key: string): boolean {
    const entry = this.loaded.get(characterId);
    const def = this.ctx.content.snapshot().get(resourceDefs, key);
    return !!entry && !!def && this.visible(entry, def);
  }

  private visible(entry: Loaded, def: ResourceDefRow): boolean {
    if (def.jobs.length === 0) return true;
    const jobs = this.lineage?.(entry.jobId) ?? [entry.jobId];
    return jobs.some((j) => def.jobs.includes(j));
  }

  /** The resource definitions a loaded character has (B5.12), in HUD order. */
  defsOf(characterId: number): ResourceDefRow[] {
    const entry = this.loaded.get(characterId);
    if (!entry) return [];
    return this.resourceDefs().filter((d) => this.visible(entry, d));
  }

  /** Classes override AP gains through this (it may not read characters tables). */
  overrideApGain(provider: ApGainProvider | undefined): void {
    this.apGain = provider;
  }

  /**
   * Sources of modifiers kept outside characters (passive skills) put theirs back on every
   * load, and the load waits for them: nothing reads a maximum (combat takes HP as the
   * character spawns, capped at max HP) before they are on. A loader that fails is logged
   * and the load goes on. Returns its removal, for the registering module's stop().
   */
  onLoad(loader: StatsLoader): () => void {
    this.loaders.push(loader);
    return () => {
      const i = this.loaders.indexOf(loader);
      if (i >= 0) this.loaders.splice(i, 1);
    };
  }

  /**
   * A stat a game setting adds to outside the stat itself (B5.1f: combat's base crit chance,
   * added only when a hit is rolled) is shown with that addition in the stats window, as a line
   * of its breakdown, so the window shows the chance a hit really has. Only the window's number:
   * the stat the formulas read is unchanged. The provider is read each time the window is built,
   * so a changed setting shows at once. Returns its removal, for the registering module's stop().
   */
  addShownBonuses(provider: ShownBonusProvider): () => void {
    this.shownBonuses.push(provider);
    return () => {
      const i = this.shownBonuses.indexOf(provider);
      if (i >= 0) this.shownBonuses.splice(i, 1);
    };
  }

  /** Loads a character's stats and resources, once; later calls return the same block. */
  async load(characterId: number): Promise<StatBlock> {
    return (await this.entry(characterId)).block;
  }

  /** The character if it is loaded, without loading it. */
  ifLoaded(characterId: number): LoadedCharacter | undefined {
    return this.loaded.get(characterId);
  }

  /** The loaded character, loading it first; for the module's own services. */
  state(characterId: number): Promise<LoadedCharacter> {
    return this.entry(characterId);
  }

  private async entry(characterId: number): Promise<Loaded> {
    const cached = this.loaded.get(characterId);
    if (cached) {
      // Its loaders are still putting their modifiers back: wait for them.
      const settling = this.settling.get(characterId);
      if (settling) await settling;
      return cached;
    }
    const [c] = await this.ctx.db.query<{
      account_id: number;
      level: number;
      exp: string;
      fame: number;
      job_id: number;
      ap: number;
      hp: number | null;
      mp: number | null;
    }>(
      `SELECT account_id, level, exp, fame, job_id, ap, hp, mp FROM characters
       WHERE id = $1 AND game_id = $2 AND deleted_at IS NULL`,
      [characterId, this.ctx.gameId],
    );
    if (!c) throw new CharacterFailure('not_found');
    const stats = await this.ctx.db.query<{ stat_key: string; base_value: number }>(
      'SELECT stat_key, base_value FROM character_stats WHERE character_id = $1',
      [characterId],
    );
    const others = await this.ctx.db.query<{ resource_key: string; value: number }>(
      'SELECT resource_key, value FROM character_resources WHERE character_id = $1',
      [characterId],
    );
    // A load raced by another: keep the first.
    const raced = this.loaded.get(characterId);
    if (raced) {
      const settling = this.settling.get(characterId);
      if (settling) await settling;
      return raced;
    }
    const base = Object.fromEntries(stats.map((s) => [s.stat_key, s.base_value]));
    const entry: Loaded = {
      accountId: Number(c.account_id),
      block: new StatBlock(this.sheet(), base, c.level),
      ap: c.ap,
      exp: Number(c.exp),
      fame: c.fame,
      jobId: c.job_id,
      resources: new Map<string, number | null>([
        ['hp', c.hp],
        ['mp', c.mp],
        ...others.map((r) => [r.resource_key, r.value] as const),
      ]),
    };
    this.loaded.set(characterId, entry);
    if (this.loaders.length > 0) {
      const settling = this.runLoaders(characterId);
      this.settling.set(characterId, settling);
      await settling;
      if (this.settling.get(characterId) === settling) this.settling.delete(characterId);
    }
    return entry;
  }

  private async runLoaders(characterId: number): Promise<void> {
    for (const loader of [...this.loaders]) {
      try {
        await loader(characterId);
      } catch (err) {
        this.ctx.log.error('a stats loader failed', { characterId, err: String(err) });
      }
    }
  }

  /** Saves the character's resources, level and EXP, and forgets it (logout). */
  async unload(characterId: number): Promise<void> {
    this.spreads.delete(characterId);
    if (!this.loaded.has(characterId)) return;
    await this.ctx.db.writeBehind.flushNow(this.saveKey(characterId));
    await this.ctx.db.writeBehind.flushNow(`characters.progress:${characterId}`);
    this.loaded.delete(characterId);
  }

  async unloadAll(): Promise<void> {
    for (const id of [...this.loaded.keys()]) await this.unload(id);
  }

  private block(characterId: number): StatBlock {
    const l = this.loaded.get(characterId);
    if (!l) throw new Error(`character ${characterId} is not loaded`);
    this.sheet(); // picks up a newer content version
    return l.block;
  }

  /**
   * Gear, buffs, passives, set bonuses and pets all add modifiers here (design 5.2.3).
   * Each change emits `character.stats-changed`, so walking speed follows (sessions).
   */
  addModifier(characterId: number, modifier: Modifier): void {
    this.block(characterId).addModifier(modifier);
    this.ctx.events.emit(standardEvents.characterStatsChanged, { characterId });
  }

  removeBySource(characterId: number, source: string): number {
    const removed = this.block(characterId).removeBySource(source);
    if (removed > 0) this.ctx.events.emit(standardEvents.characterStatsChanged, { characterId });
    return removed;
  }

  value(characterId: number, stat: string): number {
    return this.block(characterId).value(stat);
  }

  /**
   * Spends `points` AP on a base stat (design 5.2.3). Each point costs the stat's AP cost and
   * adds its AP gain, or a roll in the class's range. Refused without enough AP, or when the
   * stat would pass its maximum. What it paid and added is recorded, so a reset gives back
   * exactly that (B3.3b).
   */
  async allocate(
    characterId: number,
    stat: string,
    points: number,
  ): Promise<{ ap: number; base: number }> {
    const def = this.defs().get(stat);
    if (
      !def ||
      def.kind !== 'base' ||
      def.ap_cost <= 0 ||
      !Number.isInteger(points) ||
      points < 1
    ) {
      throw new CharacterFailure('not_allocatable', undefined, { stat });
    }
    const entry = await this.entry(characterId);
    const range = this.apGain?.(characterId, stat);
    let gain = 0;
    for (let i = 0; i < points; i++) {
      gain += range
        ? range.min + Math.floor(this.random() * (range.max - range.min + 1))
        : def.ap_gain;
    }
    const cost = points * def.ap_cost;
    const result = await this.ctx.db.transaction(async (tx) => {
      // The character row first, as a reset takes it, so the two never wait on each other.
      await tx.query('SELECT 1 FROM characters WHERE id = $1 FOR UPDATE', [characterId]);
      const [current] = await tx.query<{ base_value: number }>(
        `SELECT base_value FROM character_stats WHERE character_id = $1 AND stat_key = $2 FOR UPDATE`,
        [characterId, stat],
      );
      const base = (current?.base_value ?? def.default_value) + gain;
      if (def.max !== null && base > def.max) {
        throw new CharacterFailure('stat_capped', undefined, { stat, max: def.max });
      }
      const [paid] = await tx.query<{ ap: number }>(
        `UPDATE characters SET ap = ap - $2
         WHERE id = $1 AND ap >= $2 AND deleted_at IS NULL RETURNING ap`,
        [characterId, cost],
      );
      if (!paid) throw new CharacterFailure('not_enough_ap', undefined, { cost });
      await tx.query(
        `INSERT INTO character_stats (character_id, stat_key, base_value) VALUES ($1, $2, $3)
         ON CONFLICT (character_id, stat_key) DO UPDATE SET base_value = EXCLUDED.base_value`,
        [characterId, stat, base],
      );
      await tx.query(
        `INSERT INTO character_ap_spent (character_id, stat_key, ap, gained) VALUES ($1, $2, $3, $4)
         ON CONFLICT (character_id, stat_key) DO UPDATE
         SET ap = character_ap_spent.ap + EXCLUDED.ap,
             gained = character_ap_spent.gained + EXCLUDED.gained`,
        [characterId, stat, cost, gain],
      );
      return { ap: paid.ap, base };
    });
    entry.ap = result.ap;
    entry.block.setBase(stat, result.base);
    return result;
  }

  /**
   * The AP reset scroll (B3.3b, owner skill-stat-resets: one scroll resets all stat
   * points): every AP the character spent comes back, and each stat goes down by exactly
   * what its allocations added, at the cost they were paid at then. The creation roll,
   * level-up growth and scrolls stay; so does the job. Refused with nothing_to_reset when
   * nothing was spent, so a scroll is not used up for nothing.
   */
  async resetAp(
    characterId: number,
    options: { transaction?: EffectTransaction } = {},
  ): Promise<{ ap: number; refunded: number }> {
    const entry = await this.entry(characterId);
    const joined = options.transaction;
    // In the caller's transaction (an item use, B6.3: the scroll and the refund commit
    // together), else in one of its own.
    const run = async (tx: Queryable) => {
      const [c] = await tx.query<{ ap: number }>(
        'SELECT ap FROM characters WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [characterId],
      );
      if (!c) throw new CharacterFailure('not_found');
      const spent = await tx.query<{ stat_key: string; ap: number; gained: number }>(
        'DELETE FROM character_ap_spent WHERE character_id = $1 RETURNING stat_key, ap, gained',
        [characterId],
      );
      const refunded = spent.reduce((n, r) => n + r.ap, 0);
      if (refunded <= 0) throw new CharacterFailure('nothing_to_reset');
      const base: Record<string, number> = {};
      for (const r of spent) {
        // Rounded to nine places, so decimal gains leave no rounding dust behind.
        const [row] = await tx.query<{ base_value: number }>(
          `UPDATE character_stats SET base_value = round((base_value - $3::float8)::numeric, 9)::float8
           WHERE character_id = $1 AND stat_key = $2 RETURNING base_value`,
          [characterId, r.stat_key, r.gained],
        );
        if (row) base[r.stat_key] = row.base_value;
      }
      const [paid] = await tx.query<{ ap: number }>(
        'UPDATE characters SET ap = ap + $2 WHERE id = $1 RETURNING ap',
        [characterId, refunded],
      );
      return { ap: paid!.ap, refunded, base };
    };
    const result = joined ? await run(joined.tx) : await this.ctx.db.transaction(run);
    const apply = () => {
      entry.ap = result.ap;
      for (const [stat, value] of Object.entries(result.base)) entry.block.setBase(stat, value);
      this.ctx.events.emit(standardEvents.characterStatsReset, {
        characterId,
        ap: result.refunded,
      });
    };
    if (joined) joined.afterCommit(apply);
    else apply();
    return { ap: result.ap, refunded: result.refunded };
  }

  // ---------------------------------------------------------------- AP auto-assign (B3.3b)

  /** Where the character's new AP goes by itself, by weight; empty when it stays free. */
  async autoAssign(characterId: number): Promise<Record<string, number>> {
    const rows = await this.ctx.db.query<{ stat_key: string; weight: number }>(
      'SELECT stat_key, weight FROM character_ap_auto WHERE character_id = $1 ORDER BY stat_key',
      [characterId],
    );
    return Object.fromEntries(rows.map((r) => [r.stat_key, r.weight]));
  }

  /**
   * Sets where new AP goes: allocatable stats and whole-number weights (5 AP a level with
   * { str: 4, dex: 1 } puts 4 in STR and 1 in DEX). Empty turns it off.
   */
  async setAutoAssign(
    characterId: number,
    weights: Record<string, number>,
    max: number,
  ): Promise<Record<string, number>> {
    const defs = this.defs();
    const entries = Object.entries(weights);
    if (entries.length > max) {
      throw new CharacterFailure('auto_assign_invalid', undefined, { max });
    }
    for (const [stat, weight] of entries) {
      const def = defs.get(stat);
      if (!def || def.kind !== 'base' || def.ap_cost <= 0) {
        throw new CharacterFailure('not_allocatable', undefined, { stat });
      }
      if (!Number.isInteger(weight) || weight < 1 || weight > 100) {
        throw new CharacterFailure('auto_assign_invalid', undefined, { max });
      }
    }
    await this.entry(characterId); // the character exists and is live
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM character_ap_auto WHERE character_id = $1', [characterId]);
      for (const [stat, weight] of entries) {
        await tx.query(
          'INSERT INTO character_ap_auto (character_id, stat_key, weight) VALUES ($1, $2, $3)',
          [characterId, stat, weight],
        );
      }
    });
    return this.autoAssign(characterId);
  }

  /**
   * Spends `points` newly granted AP as the character's weights say, through `allocate`, so
   * a reset gives it back too. Shares go by weight, the remainders to the heaviest stats
   * first; what a stat's AP cost or maximum leaves over stays free.
   */
  async spendGranted(characterId: number, points: number): Promise<void> {
    const weights = Object.entries(await this.autoAssign(characterId)).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const total = weights.reduce((n, [, w]) => n + w, 0);
    if (total === 0 || points <= 0) return;
    const shares = weights.map(([stat, w]) => ({ stat, ap: Math.floor((points * w) / total) }));
    let left = points - shares.reduce((n, s) => n + s.ap, 0);
    for (let i = 0; left > 0; i = (i + 1) % shares.length, left--) shares[i]!.ap++;
    const defs = this.defs();
    for (const { stat, ap } of shares) {
      const cost = defs.get(stat)?.ap_cost ?? 0;
      if (cost <= 0) continue;
      // One point at a time, so a stat near its maximum takes what fits.
      for (let n = Math.floor(ap / cost); n > 0; n--) {
        try {
          await this.allocate(characterId, stat, 1);
        } catch (err) {
          if (
            err instanceof CharacterFailure &&
            ['stat_capped', 'not_enough_ap', 'not_allocatable'].includes(err.code)
          )
            break;
          throw err;
        }
      }
    }
  }

  /**
   * Adds to a base stat's stored value (classes' level-up growth, scrolls that raise stats).
   * Returns the new base value.
   */
  async raiseBase(characterId: number, stat: string, delta: number): Promise<number> {
    const def = this.defs().get(stat);
    if (!def || def.kind !== 'base') throw new Error(`${stat} is not a base stat`);
    const [row] = await this.ctx.db.query<{ base_value: number }>(
      `INSERT INTO character_stats (character_id, stat_key, base_value) VALUES ($1, $2, $3::float8 + $4::float8)
       ON CONFLICT (character_id, stat_key)
       DO UPDATE SET base_value = character_stats.base_value + $4::float8
       RETURNING base_value`,
      [characterId, stat, def.default_value, delta],
    );
    this.loaded.get(characterId)?.block.setBase(stat, row!.base_value);
    return row!.base_value;
  }

  // ---------------------------------------------------------------- resources (5.2.4)

  private resourceDef(key: string): ResourceDefRow {
    const def = this.ctx.content.snapshot().get(resourceDefs, key);
    if (!def) throw new Error(`unknown resource ${key}`);
    return def;
  }

  private current(entry: Loaded, def: ResourceDefRow): { value: number; max: number } {
    const max = entry.block.value(def.max_stat);
    const stored = entry.resources.get(def.key);
    // A bar nobody has changed yet stands where its definition says (B5.12).
    const fresh = stored === undefined && def.start === 'empty' ? 0 : undefined;
    return { value: Math.min(stored ?? fresh ?? max, max), max };
  }

  /** A resource's current value and maximum. */
  resource(characterId: number, key: string): { value: number; max: number } {
    this.block(characterId);
    return this.current(this.loaded.get(characterId)!, this.resourceDef(key));
  }

  /**
   * Spends MP or another resource (skills, items). Returns false and spends nothing when
   * there is not enough. HP is combat's: combat.spendHp.
   */
  spend(characterId: number, key: string, amount: number): boolean {
    if (key === 'hp') throw new Error('HP is written by combat (combat.spendHp)');
    const { value } = this.resource(characterId, key);
    // Another job's class bar is not there to spend (B5.12).
    if (value < amount || !this.has(characterId, key)) return false;
    this.setResource(characterId, key, value - amount);
    return true;
  }

  /** Sets a resource to a value between 0 and its maximum (class bars, B5.12); returns the new value. */
  set(characterId: number, key: string, value: number): number {
    if (key === 'hp') throw new Error('HP is written by combat');
    const { max } = this.resource(characterId, key);
    if (!this.has(characterId, key)) return 0;
    const next = Math.max(0, Math.min(max, value));
    this.setResource(characterId, key, next);
    return next;
  }

  /** Restores a resource up to its maximum; returns the new value. */
  restore(characterId: number, key: string, amount: number): number {
    if (key === 'hp') throw new Error('HP is written by combat');
    const { value, max } = this.resource(characterId, key);
    if (!this.has(characterId, key)) return 0;
    const next = Math.min(max, value + amount);
    this.setResource(characterId, key, next);
    return next;
  }

  /**
   * Restores `amount` of a resource spread over `overMs` (B6.3, design 5.1: over-time
   * potions and food), one part a second, the first a second from now, the parts adding up
   * to the whole. They stop when the character unloads or dies.
   */
  restoreOver(characterId: number, key: string, amount: number, overMs: number): void {
    if (key === 'hp') throw new Error('HP is written by combat');
    this.resource(characterId, key);
    if (!(amount > 0)) return;
    const parts = Math.max(1, Math.round(overMs / SPREAD_MS));
    let list = this.spreads.get(characterId);
    if (!list) this.spreads.set(characterId, (list = []));
    list.push({ key, amount, parts, given: 0, nextAt: Date.now() + SPREAD_MS });
  }

  /** Gives the parts of spread restores that came due (a tick system); the dead lose theirs. */
  stepSpreads(dead: (characterId: number) => boolean, now = Date.now()): void {
    for (const [id, list] of this.spreads) {
      if (!this.loaded.has(id) || dead(id)) {
        this.spreads.delete(id);
        continue;
      }
      for (let i = list.length - 1; i >= 0; i--) {
        const s = list[i]!;
        while (s.given < s.parts && s.nextAt <= now) {
          s.given++;
          const part =
            Math.round((s.amount * s.given) / s.parts) -
            Math.round((s.amount * (s.given - 1)) / s.parts);
          if (part > 0) this.restore(id, s.key, part);
          s.nextAt += SPREAD_MS;
        }
        if (s.given >= s.parts) list.splice(i, 1);
      }
      if (list.length === 0) this.spreads.delete(id);
    }
  }

  /** Saves the HP combat reports (Review D13); combat owns HP while the character plays. */
  saveHp(characterId: number, hp: number): void {
    this.block(characterId);
    this.setResource(characterId, 'hp', hp);
  }

  /**
   * Fills every resource but HP (combat's) to its maximum: the refill of a level-up (owner,
   * level-up-rewards). Only for a loaded character; returns whether it was.
   */
  refill(characterId: number): boolean {
    const entry = this.loaded.get(characterId);
    if (!entry) return false;
    this.sheet();
    for (const def of this.resourceDefs()) {
      if (def.key === 'hp' || !def.level_refill || !this.visible(entry, def)) continue;
      this.setResource(characterId, def.key, entry.block.value(def.max_stat));
    }
    return true;
  }

  /**
   * MP and the other resources regenerate (design 5.2.4): each loaded character's resources
   * but HP (combat's) gain their regeneration stat times `bonus(characterId)` (0 for none:
   * the dead), up to the maximum.
   */
  regenerate(bonus: (characterId: number) => number): void {
    const defs = this.resourceDefs().filter((d) => d.key !== 'hp' && d.regen_stat !== '');
    if (defs.length === 0) return;
    this.sheet();
    for (const [id, entry] of this.loaded) {
      const times = bonus(id);
      if (!(times > 0)) continue;
      for (const def of defs) {
        if (!this.visible(entry, def)) continue;
        const { value, max } = this.current(entry, def);
        const amount = entry.block.value(def.regen_stat) * times;
        if (value < max && amount > 0) this.setResource(id, def.key, Math.min(max, value + amount));
      }
    }
  }

  /**
   * Every resource of a loaded character, in HUD order (`hud_slot`), for the HUD's bars
   * (B5.9); empty when it is not loaded.
   */
  lines(characterId: number): ResourceLine[] {
    const entry = this.loaded.get(characterId);
    if (!entry) return [];
    this.sheet();
    return this.resourceDefs()
      .filter((d) => this.visible(entry, d))
      .map((d) => {
        const { value, max } = this.current(entry, d);
        return {
          key: d.key,
          label: d.label,
          value,
          max,
          color: d.color,
          hudSlot: d.hud_slot,
          icon: d.icon,
          pips: d.display === 'pips',
        };
      });
  }

  private setResource(characterId: number, key: string, value: number): void {
    const entry = this.loaded.get(characterId)!;
    entry.resources.set(key, value);
    this.ctx.db.writeBehind.markDirty(this.saveKey(characterId), () =>
      this.saveResources(characterId, entry),
    );
    if (key !== 'hp') this.resourceChanged(characterId);
  }

  private saveKey(characterId: number): string {
    return `characters.resources:${characterId}`;
  }

  private async saveResources(characterId: number, entry: Loaded): Promise<void> {
    const round = (v: number | null | undefined) =>
      v === null || v === undefined ? null : Math.round(v);
    await this.ctx.db.query('UPDATE characters SET hp = $2, mp = $3 WHERE id = $1', [
      characterId,
      round(entry.resources.get('hp')),
      round(entry.resources.get('mp')),
    ]);
    for (const [key, value] of entry.resources) {
      if (COLUMN_RESOURCES.has(key) || value === null) continue;
      await this.ctx.db.query(
        `INSERT INTO character_resources (character_id, resource_key, value) VALUES ($1, $2, $3)
         ON CONFLICT (character_id, resource_key) DO UPDATE SET value = EXCLUDED.value`,
        [characterId, key, value],
      );
    }
  }

  /** Everything the stats window shows (design 5.1), for the character's own account. */
  async view(characterId: number, accountId?: number): Promise<StatsView> {
    const entry = await this.entry(characterId);
    if (accountId !== undefined && entry.accountId !== accountId) {
      throw new CharacterFailure('not_found');
    }
    this.sheet();
    const bonuses = this.shownBonuses.flatMap((provider) => provider());
    const stats = [...this.defs().values()]
      .sort(
        (a, b) =>
          a.display_group.localeCompare(b.display_group) ||
          a.tooltip_order - b.tooltip_order ||
          a.key.localeCompare(b.key),
      )
      .map((d): StatLine => {
        const b = entry.block.breakdown(d.key);
        const shown = bonuses.filter((x) => x.stat === d.key && x.value !== 0);
        return {
          key: d.key,
          label: d.label,
          abbreviation: d.abbreviation,
          group: d.display_group,
          order: d.tooltip_order,
          kind: d.kind,
          value: shown.reduce((sum, x) => sum + x.value, b.value),
          base: b.base,
          apCost: d.ap_cost,
          apGain: this.apGain?.(characterId, d.key) ?? { min: d.ap_gain, max: d.ap_gain },
          modifiers: [
            ...b.modifiers,
            ...shown.map((x) => ({ source: x.source, stage: 'flat' as const, value: x.value })),
          ],
        };
      });
    const resources = this.resourceDefs()
      .filter((d) => this.visible(entry, d))
      .map((d): ResourceLine => {
        const { value, max } = this.current(entry, d);
        return {
          key: d.key,
          label: d.label,
          value,
          max,
          color: d.color,
          hudSlot: d.hud_slot,
          icon: d.icon,
          pips: d.display === 'pips',
        };
      });
    return { level: entry.block.getLevel(), ap: entry.ap, stats, resources };
  }
}
