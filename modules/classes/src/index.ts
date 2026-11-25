import {
  defineModule,
  standardEvents,
  z,
  type HttpReply,
  type HttpRequest,
  type ModuleContext,
} from '@mmorpg/sdk';
import { characterIdOf, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { apGains, expTable, growth, jobs } from './content.js';
import { migrations, TABLES } from './migrations.js';
import { previewJob } from './preview.js';
import { AdvanceFailure, ClassesService } from './service.js';
import { settingsSchema } from './settings.js';

export { apGains, expTable, growth, jobs } from './content.js';
export type { ApGainRow, GrowthRow, Job } from './content.js';
export { AdvanceFailure, ClassesService } from './service.js';
export { previewJob, type JobPreview, type PreviewLevel, type StatSpread } from './preview.js';
export type { AdvanceError, AdvanceOption } from './service.js';
export { settingsSchema as classesSettingsSchema } from './settings.js';

export interface ClassesApi {
  service: ClassesService;
}

const services = new WeakMap<ModuleContext, ClassesService>();
const serviceOf = (ctx: ModuleContext): ClassesService => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = new ClassesService(ctx)));
  return s;
};

const STATUS: Record<AdvanceFailure['code'], number> = {
  not_found: 404,
  unknown_job: 400,
  not_next_tier: 409,
  level_too_low: 409,
  requirement_unmet: 409,
  stats_too_low: 409,
};

const STRINGS: Record<string, string> = {
  'classes.error.not_found': 'That character does not exist.',
  'classes.error.unknown_job': 'That job does not exist.',
  'classes.error.not_next_tier': 'That job is not the next step from your current job.',
  'classes.error.level_too_low': 'You can take that job at level {level}.',
  'classes.error.requirement_unmet': 'Complete the advancement quest or trial first.',
  'classes.error.stats_too_low': 'That job needs {min} {stat}.',
};

function failure(err: unknown): HttpReply {
  if (err instanceof AdvanceFailure) {
    return {
      status: STATUS[err.code],
      body: { error: err.code, messageKey: `classes.error.${err.code}`, params: err.params },
    };
  }
  const code = (err as { code?: string }).code;
  if (code === 'not_found') return failure(new AdvanceFailure('not_found'));
  throw err;
}

export default defineModule<ClassesApi>({
  manifest: {
    id: 'classes',
    version: '0.1.0',
    layer: 'foundation',
    requires: { characters: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const service = serviceOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(jobs);
    ctx.content.register(growth);
    ctx.content.register(apGains);
    ctx.content.register(expTable);
    ctx.strings.register(STRINGS);

    // Growth and AP gain rows name known jobs and stats; AP gains only allocatable ones;
    // advancement requirements are valid condition trees.
    ctx.content.addValidator('classes.references', (v) => {
      const jobIds = new Set(v.rows(jobs).map((j) => j.id));
      const stats = new Map(v.rows(statDefs).map((s) => [s.key, s]));
      for (const r of v.rows(growth)) {
        if (!jobIds.has(r.job)) v.error(`unknown job ${r.job}`, r.key);
        if (stats.get(r.stat)?.kind !== 'base') v.error(`${r.stat} is not a base stat`, r.key);
      }
      for (const r of v.rows(apGains)) {
        if (!jobIds.has(r.job)) v.error(`unknown job ${r.job}`, r.key);
        if (!(stats.get(r.stat)?.ap_cost ?? 0)) v.error(`${r.stat} is not allocatable`, r.key);
      }
      for (const j of v.rows(jobs)) {
        for (const stat of [j.primary_stat, j.secondary_stat]) {
          if (stat && !stats.has(stat)) v.error(`unknown stat ${stat}`, String(j.id));
        }
        for (const stat of Object.keys(j.stat_minimums)) {
          if (stats.get(stat)?.kind !== 'base') {
            v.error(`stat minimum: ${stat} is not a base stat`, String(j.id));
          }
        }
        if (j.requirement !== null) {
          for (const issue of ctx.conditions.validate(j.requirement)) {
            v.error(`requirement: ${issue.message}`, String(j.id));
          }
        }
      }
    });

    // characters waits for the growth before the level's rewards (its refill, B5.9).
    ctx.events.on(standardEvents.characterLeveled, (e) =>
      service
        .onLeveled(e.characterId, e.level)
        .catch((err: unknown) =>
          ctx.log.error('level-up growth failed', { characterId: e.characterId, err: String(err) }),
        ),
    );

    // Conditions on a character's job (design 2.19.2).
    const jobOf = (entity: unknown, context: { data?: Record<string, unknown> }) => {
      const id = characterIdOf(entity, context);
      const chars = ctx.modules.api<CharactersApi>('characters')!;
      return id === undefined ? undefined : chars.stats.ifLoaded(id)?.jobId;
    };
    ctx.conditions.register({
      name: 'classes.job',
      description: 'The character is in one of these jobs, or a job that branches from one',
      params: z.object({ jobs: z.array(z.number().int()), descendants: z.boolean().default(true) }),
      check: (entity, p, context) => {
        const current = jobOf(entity, context);
        if (current === undefined) return false;
        for (
          let j = service.job(current);
          j;
          j = j.parent === null ? undefined : service.job(j.parent)
        ) {
          if (p.jobs.includes(j.id)) return true;
          if (!p.descendants) break;
        }
        return false;
      },
    });
    ctx.conditions.register({
      name: 'classes.tier',
      description: 'The character has reached at least this job tier',
      params: z.object({ min: z.number().int().nonnegative() }),
      check: (entity, p, context) => {
        const current = jobOf(entity, context);
        const job = current === undefined ? undefined : service.job(current);
        return (job?.tier ?? -1) >= p.min;
      },
    });

    // Setting the job is an effect (a quest reward names it) and an event command (B7.1,
    // opening.md 3.2 gap 3). Only the job's existence is checked: content decides who gets it.
    const jobParams = z.object({ job: z.number().int().nonnegative() });
    ctx.effects.registerEffect({
      type: 'classes.set-job',
      description: "Changes the character's job to `job`, whatever the current one is",
      params: jobParams,
      apply: async (c, p) => {
        const id = c.data?.characterId;
        if (typeof id !== 'number') throw new Error('classes.set-job needs data.characterId');
        await service.setJob(id, p.job);
      },
    });
    ctx.commands.register({
      name: 'classes.set-job',
      description: 'Sets a character’s job; in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.classes',
      params: jobParams.extend({ character: z.number().int().positive().optional() }),
      run: async ({ job, character }, caller) => {
        const id = character ?? caller.script?.characterId ?? undefined;
        if (id === undefined) throw new Error('character is required');
        try {
          const set = await service.setJob(id, job);
          return `character ${id} is now job ${set.id}`;
        } catch (err) {
          if (err instanceof AdvanceFailure) {
            throw new Error(ctx.strings.t(`classes.error.${err.code}`, err.params), { cause: err });
          }
          throw err;
        }
      },
    });

    const owned = async (req: HttpRequest) => {
      const id = Number(req.params.id);
      const c = await ctx.modules.api<CharactersApi>('characters')!.stats.state(id);
      if (c.accountId !== req.session!.accountId) throw new AdvanceFailure('not_found');
      return id;
    };
    ctx.http.route({
      method: 'GET',
      path: '/:id/advancement',
      access: 'signed-in',
      handler: async (req) => {
        try {
          const id = await owned(req);
          const state = await ctx.modules.api<CharactersApi>('characters')!.stats.state(id);
          return {
            status: 200,
            body: { options: await service.options(id), job: service.job(state.jobId)?.name ?? '' },
          };
        } catch (err) {
          return failure(err);
        }
      },
    });
    // The editor's class panel (B4.7b): a job level by level from the drafts.
    ctx.http.route({
      method: 'POST',
      path: '/preview',
      access: 'signed-in',
      permission: 'editor.view',
      handler: async (req) => {
        const body = z
          .object({
            job: z.number().int().nonnegative(),
            toLevel: z.number().int().min(1).max(1000).default(30),
          })
          .safeParse(req.body ?? {});
        if (!body.success) return { status: 400, body: { error: 'bad_request' } };
        const preview = await previewJob(ctx, service, body.data.job, body.data.toLevel);
        return preview
          ? { status: 200, body: preview }
          : { status: 404, body: { error: 'unknown_job' } };
      },
    });
    ctx.http.route({
      method: 'POST',
      path: '/:id/advance',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 5 },
      handler: async (req) => {
        const body = z.object({ jobId: z.number().int() }).safeParse(req.body ?? {});
        if (!body.success) return { status: 400, body: { error: 'bad_request' } };
        try {
          const job = await service.advance(await owned(req), body.data.jobId);
          return { status: 200, body: { jobId: job.id, tier: job.tier } };
        } catch (err) {
          return failure(err);
        }
      },
    });
  },

  api: (ctx) => ({ service: serviceOf(ctx) }),

  start(ctx) {
    const service = serviceOf(ctx);
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    chars.progress.setCurve((level) => service.expToNext(level));
    chars.stats.overrideApGain((characterId, stat) => service.apGain(characterId, stat));
    chars.stats.overrideLineage((jobId) => service.lineageIds(jobId));
  },

  stop(ctx) {
    const chars = ctx.modules.api<CharactersApi>('characters');
    chars?.progress.setCurve(undefined);
    chars?.stats.overrideApGain(undefined);
    chars?.stats.overrideLineage(undefined);
  },
});
