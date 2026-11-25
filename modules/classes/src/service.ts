import { standardEvents, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { apGains, expTable, growth, jobs, type Job } from './content.js';
import { settingsSchema } from './settings.js';

export type AdvanceError =
  | 'not_found'
  | 'unknown_job'
  | 'not_next_tier'
  | 'level_too_low'
  | 'requirement_unmet'
  | 'stats_too_low';

export class AdvanceFailure extends Error {
  constructor(
    readonly code: AdvanceError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** A job the character could advance into next, and whether it can now. */
export interface AdvanceOption {
  jobId: number;
  name: string;
  tier: number;
  level: number;
  mode: Job['advance_mode'];
  /** The base stats the job needs (B3.3b). */
  statMinimums: Record<string, number>;
  /** Empty when the character can advance now. */
  blocked: ('level_too_low' | 'requirement_unmet' | 'stats_too_low')[];
}

/**
 * Job tiers, advancement, level-up growth and AP gains (design 6, 5.1, 5.2.3). classes
 * writes characters only through the characters API, and never calls skills: skills hears
 * `class.advanced` itself.
 */
export class ClassesService {
  /** One level-up or advancement at a time per character, in order. */
  private readonly queues = new Map<number, Promise<unknown>>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly random: () => number = Math.random,
  ) {}

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  job(id: number): Job | undefined {
    return this.ctx.content.snapshot().get(jobs, id);
  }

  /** The job and its ancestors, nearest first. */
  private lineage(id: number): Job[] {
    const out: Job[] = [];
    for (
      let j = this.job(id);
      j && out.length < 64;
      j = j.parent === null ? undefined : this.job(j.parent)
    ) {
      out.push(j);
    }
    return out;
  }

  /** The ids of a job and its ancestors, for the class bars a job inherits (characters, B5.12). */
  lineageIds(id: number): number[] {
    return this.lineage(id).map((j) => j.id);
  }

  private children(id: number): Job[] {
    return [...this.ctx.content.snapshot().all(jobs).values()]
      .filter((j) => j.parent === id)
      .sort((a, b) => a.id - b.id);
  }

  /** The level a job is taken at: its own, else the default for its tier. */
  async advanceLevel(job: Job): Promise<number> {
    if (job.advance_level > 0) return job.advance_level;
    const levels = (await this.ctx.settings.get(settingsSchema)).tierLevels;
    return levels[job.tier - 1] ?? levels.at(-1) ?? 1;
  }

  /** EXP from a level to the next from the EXP table, or undefined to use the formula. */
  expToNext(level: number): number | undefined {
    return this.ctx.content.snapshot().get(expTable, level)?.exp;
  }

  /** What one AP adds to a stat for a character's job: its own row, else its ancestors'. */
  apGain(characterId: number, stat: string): { min: number; max: number } | undefined {
    const c = this.characters().stats.ifLoaded(characterId);
    if (!c) return undefined;
    const rows = [...this.ctx.content.snapshot().all(apGains).values()];
    for (const j of this.lineage(c.jobId)) {
      const row = rows.find((r) => r.job === j.id && r.stat === stat);
      if (row) return { min: row.min, max: row.max };
    }
    return undefined;
  }

  private roll(min: number, max: number): number {
    if (Number.isInteger(min) && Number.isInteger(max)) {
      return min + Math.floor(this.random() * (max - min + 1));
    }
    return min + this.random() * (max - min);
  }

  private serial<T>(characterId: number, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(characterId) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.queues.set(characterId, settled);
    void settled.then(() => {
      if (this.queues.get(characterId) === settled) this.queues.delete(characterId);
    });
    return next;
  }

  /**
   * A level gained (design 5.2.3): rolls the job's growth for each stat, grants the job's AP
   * per level, then advances automatically when exactly one next job is automatic and due.
   */
  onLeveled(characterId: number, level: number): Promise<void> {
    return this.serial(characterId, async () => {
      const chars = this.characters();
      const c = await chars.stats.state(characterId);
      const job = this.job(c.jobId);
      for (const g of [...this.ctx.content.snapshot().all(growth).values()]) {
        if (g.job === c.jobId)
          await chars.stats.raiseBase(characterId, g.stat, this.roll(g.min, g.max));
      }
      const ap = job?.ap_per_level ?? 0;
      if (ap > 0) await chars.progress.grantAp(characterId, ap);
      const due: Job[] = [];
      for (const next of this.children(c.jobId)) {
        if (
          next.advance_mode === 'auto' &&
          level >= (await this.advanceLevel(next)) &&
          !this.statShort(c.block, next)
        )
          due.push(next);
      }
      if (due.length === 1 && this.children(c.jobId).length === 1) {
        await this.change(characterId, due[0]!);
      }
    });
  }

  /** The jobs a character can advance into next, and what still blocks each. */
  async options(characterId: number): Promise<AdvanceOption[]> {
    const c = await this.characters().stats.state(characterId);
    const level = c.block.getLevel();
    const out: AdvanceOption[] = [];
    for (const j of this.children(c.jobId)) {
      const at = await this.advanceLevel(j);
      const blocked: AdvanceOption['blocked'] = [];
      if (level < at) blocked.push('level_too_low');
      if (!this.requirementMet(characterId, j)) blocked.push('requirement_unmet');
      if (this.statShort(c.block, j)) blocked.push('stats_too_low');
      out.push({
        jobId: j.id,
        name: j.name,
        tier: j.tier,
        level: at,
        mode: j.advance_mode,
        statMinimums: j.stat_minimums,
        blocked,
      });
    }
    return out;
  }

  /** The first base stat below the job's minimum, or undefined when every one is met. */
  private statShort(
    block: { getBase(key: string): number },
    job: Job,
  ): { stat: string; min: number } | undefined {
    for (const [stat, min] of Object.entries(job.stat_minimums).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      if (block.getBase(stat) < min) return { stat, min };
    }
    return undefined;
  }

  private requirementMet(characterId: number, job: Job): boolean {
    if (job.advance_mode === 'auto' || job.requirement === null) return true;
    return this.ctx.conditions.evaluate(job.requirement, null, { data: { characterId } });
  }

  /**
   * Advances a character into `jobId` (design 6): the job must branch from the current one,
   * the level must be reached, a quest or trial job's requirement must be met, and its base
   * stat minimums (B3.3b). The job teacher NPC (B6.6, B7.1) calls this; the choice is
   * permanent, as only the next tier is ever offered.
   */
  advance(characterId: number, jobId: number): Promise<Job> {
    return this.serial(characterId, async () => {
      const c = await this.characters().stats.state(characterId);
      const job = this.job(jobId);
      if (!job) throw new AdvanceFailure('unknown_job', { jobId });
      if (job.parent !== c.jobId) throw new AdvanceFailure('not_next_tier', { jobId });
      const at = await this.advanceLevel(job);
      if (c.block.getLevel() < at) throw new AdvanceFailure('level_too_low', { level: at });
      if (!this.requirementMet(characterId, job)) throw new AdvanceFailure('requirement_unmet');
      const short = this.statShort(c.block, job);
      if (short) throw new AdvanceFailure('stats_too_low', short);
      await this.change(characterId, job);
      return job;
    });
  }

  /**
   * Puts a character in a job by decree (B7.1: a quest's reward, an event's command), with
   * none of the advancement checks: the content that names it decides. Doing it twice for
   * the same job changes nothing and tells nobody twice.
   */
  setJob(characterId: number, jobId: number): Promise<Job> {
    return this.serial(characterId, async () => {
      const job = this.job(jobId);
      if (!job) throw new AdvanceFailure('unknown_job', { jobId });
      const c = await this.characters().stats.state(characterId);
      if (c.jobId !== jobId) await this.change(characterId, job);
      return job;
    });
  }

  private async change(characterId: number, job: Job): Promise<void> {
    await this.characters().progress.setJob(characterId, job.id);
    // The job's one-time stats (HP and MP on advancing).
    for (const s of job.advance_stats ?? [])
      await this.characters().stats.raiseBase(characterId, s.stat, s.amount);
    this.ctx.log.info('class advanced', { characterId, jobId: job.id, tier: job.tier });
    this.ctx.events.emit(standardEvents.classAdvanced, {
      characterId,
      jobId: job.id,
      tier: job.tier,
    });
  }
}
