import type { ModuleContext } from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { expTable, growth, jobs, type Job } from './content.js';
import type { ClassesService } from './service.js';

/** A stat's base value after the growth rolled so far: the lowest, the expected, the highest. */
export interface StatSpread {
  min: number;
  avg: number;
  max: number;
}

export interface PreviewLevel {
  level: number;
  job: number;
  /** EXP from this level to the next (0 at the cap). */
  expToNext: number;
  /** EXP gathered since level 1. */
  totalExp: number;
  /** AP granted by the jobs since level 1. */
  ap: number;
  stats: Record<string, StatSpread>;
}

export interface JobPreview {
  /** The jobs from the base class to the one previewed, with the level each is taken at. */
  lineage: { id: number; name: string; tier: number; at: number }[];
  stats: string[];
  levels: PreviewLevel[];
}

/**
 * A job as a character would live it, level by level, from the drafts (the editor's class
 * panel, B4.7b): it starts as the base class with each stat at its default, rolls its job's
 * growth each level (as min, average and max) and gets the job's AP, and advances along
 * the lineage at each job's level, as onLeveled does.
 */
export async function previewJob(
  ctx: ModuleContext,
  service: ClassesService,
  jobId: number,
  toLevel: number,
): Promise<JobPreview | undefined> {
  const draftJobs = new Map((await ctx.content.drafts(jobs)).map((d) => [d.row.id, d.row]));
  const lineage: Job[] = [];
  for (
    let j = draftJobs.get(jobId);
    j;
    j = j.parent === null ? undefined : draftJobs.get(j.parent)
  ) {
    if (lineage.includes(j)) break;
    lineage.unshift(j);
  }
  if (lineage.length === 0) return undefined;
  const at = [1];
  for (const j of lineage.slice(1)) at.push(Math.max(at.at(-1)!, await service.advanceLevel(j)));

  const rows = (await ctx.content.drafts(growth)).map((d) => d.row);
  const defaults = new Map((await ctx.content.drafts(statDefs)).map((d) => [d.row.key, d.row]));
  const table = new Map((await ctx.content.drafts(expTable)).map((d) => [d.row.level, d.row.exp]));
  const progress = ctx.modules.api<CharactersApi>('characters')!.progress;
  const statKeys = [
    ...new Set(rows.filter((r) => lineage.some((j) => j.id === r.job)).map((r) => r.stat)),
  ].sort();
  const stats: Record<string, StatSpread> = {};
  for (const k of statKeys) {
    const base = defaults.get(k)?.default_value ?? 0;
    stats[k] = { min: base, avg: base, max: base };
  }

  const levels: PreviewLevel[] = [];
  let step = 0;
  let totalExp = 0;
  let ap = 0;
  for (let level = 1; level <= toLevel; level++) {
    while (step + 1 < lineage.length && level >= at[step + 1]!) step++;
    const job = lineage[step]!;
    const expToNext = await progress.expToNext(level, (l) => table.get(l));
    levels.push({
      level,
      job: job.id,
      expToNext,
      totalExp,
      ap,
      stats: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, { ...v }])),
    });
    if (expToNext === 0) break;
    // Leveling up rolls the current job's growth and grants its AP, then advances.
    totalExp += expToNext;
    ap += job.ap_per_level;
    for (const g of rows) {
      if (g.job !== job.id || !stats[g.stat]) continue;
      stats[g.stat]!.min += g.min;
      stats[g.stat]!.max += g.max;
      stats[g.stat]!.avg += (g.min + g.max) / 2;
    }
  }
  return {
    lineage: lineage.map((j, i) => ({ id: j.id, name: j.name, tier: j.tier, at: at[i]! })),
    stats: statKeys,
    levels,
  };
}
