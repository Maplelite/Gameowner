import { coreEvents, defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { ACTIONS, STATES, statusDefs, TICK_CONTEXT } from './content.js';
import { StatusSight } from './looks.js';
import { cancelStatus, statusesMessage, statusLooksMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { settingsSchema, type StatusSettings } from './settings.js';
import { StatusService } from './statuses.js';

export {
  ACTIONS,
  CATEGORIES,
  ENDS_ON,
  HARMFUL,
  STATES,
  statusDefs,
  TICK_CONTEXT,
  type Action,
  type State,
  type StatusDef,
} from './content.js';
export { cancelStatus, statusesMessage, statusLooksMessage } from './messages.js';
export { settingsSchema as statusSettingsSchema } from './settings.js';
export { modifierValue, StatusService, type ApplyOptions, type ApplyResult } from './statuses.js';

export type StatusEffectsApi = StatusService;

interface Runtime {
  service: StatusService;
  settings: StatusSettings;
  sight: StatusSight;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const service = new StatusService(ctx, () => created.settings);
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service,
      sight: new StatusSight(ctx, service),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const removal = z.object({
  /** Only statuses of this dispel category; any when omitted. */
  category: z.string().optional(),
  count: z.number().int().positive().optional(),
});

export default defineModule<StatusEffectsApi>({
  manifest: {
    id: 'status-effects',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    optional: { combat: '^0.1.0', movement: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service, sight } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(statusDefs);
    // Tick power (B5.13): the formulas of damage and heal ticks.
    ctx.expressions.defineContext({
      name: TICK_CONTEXT,
      returns: 'number',
      variables: { tick_power: 'number', skill_level: 'number', level: 'number' },
      functions: [
        { name: 'c.stat', params: ['key'], returns: 'number', keyType: 'characters.stat-def' },
      ],
    });
    ctx.content.addValidator('status-effects.ticks', (v) => {
      for (const r of v.rows(statusDefs)) {
        for (const field of ['tick_damage_formula', 'tick_heal_formula'] as const) {
          if (!r[field].trim()) continue;
          for (const e of ctx.expressions.check(r[field], TICK_CONTEXT)) {
            v.error(`${field}: ${e.message} at ${e.position}`, r.key);
          }
        }
      }
    });

    // Other modules ask before acting; without status-effects nothing is blocked.
    ctx.conditions.register({
      name: 'status-effects.blocked',
      description: 'A status stops the entity doing `action` (move, cast, attack, items)',
      params: z.object({ action: z.enum(ACTIONS) }),
      check: (entity, p) => entity !== null && service.blocked(entity, p.action),
    });
    // Special states (B5.4c): combat asks before it finds or hurts a target.
    ctx.conditions.register({
      name: 'status-effects.state',
      description:
        'A status puts the entity in the special state `state` (stealth, invincible, taunted, free_cast); with `source`, a status that entity gave',
      params: z.object({ state: z.enum(STATES), source: z.number().int().optional() }),
      check: (entity, p) => entity !== null && service.inState(entity, p.state, p.source),
    });
    ctx.conditions.register({
      name: 'status-effects.has',
      description: 'The entity has the status `status`',
      params: z.object({ status: z.string() }),
      check: (entity, p) => entity !== null && service.has(entity, p.status),
    });

    // The effects skills and items list (design 2.10.2 point 4).
    ctx.effects.registerEffect({
      type: 'status-effects.apply',
      description: 'Applies a status to the target',
      params: z.object({
        status: z.string(),
        /** A skill's level column (`@buff_ms`) makes it longer at higher levels (E19). */
        duration_ms: z.number().int().positive().optional(),
        stacks: z.number().int().positive().optional(),
        /**
         * Percent of the status's stat modifiers it gives (E19): 100 is its own numbers, 150
         * half again; a skill's level column (`@buff_percent`) makes it grow with the level.
         */
        potency: z.number().nonnegative().optional(),
        /** Kept on by something (a toggle skill): applying again only renews that copy. */
        holder: z.string().min(1).optional(),
      }),
      apply: (e, p) => {
        if (e.target === null) return;
        // A skill's level and tick stat reach the status's tick formulas (B5.13).
        const level = e.data?.skillLevel;
        const stat = e.data?.tickStat;
        service.apply(e.target, p.status, {
          source: e.source,
          power: {
            ...(typeof level === 'number' ? { skillLevel: level } : {}),
            ...(typeof stat === 'string' && stat ? { tickStat: stat } : {}),
          },
          ...(p.duration_ms === undefined ? {} : { durationMs: p.duration_ms }),
          ...(p.stacks === undefined ? {} : { stacks: p.stacks }),
          ...(p.potency === undefined ? {} : { potency: p.potency }),
          ...(p.holder === undefined ? {} : { holder: p.holder }),
        });
      },
    });
    ctx.effects.registerEffect({
      type: 'status-effects.remove',
      description:
        'Removes a status from the target by key; with `holder`, only the copy it keeps (a toggle turned off); with `from_source`, only copies the source gave',
      params: z.object({
        status: z.string(),
        holder: z.string().min(1).optional(),
        /**
         * Only copies the effect's source applied last and no holder keeps (B5.4c): an SP
         * reset ends the buffs a self skill gave, not the same buff from someone else.
         */
        from_source: z.boolean().optional(),
      }),
      apply: (e, p) => {
        if (e.target === null) return;
        if (p.holder !== undefined) service.removeHeld(e.target, p.status, p.holder);
        else if (p.from_source) service.removeFrom(e.target, p.status, e.source);
        else service.removeKey(e.target, p.status);
      },
    });
    ctx.effects.registerEffect({
      type: 'status-effects.end-state',
      description:
        'Removes one status of the target that puts it in the special state `state` (the oldest; the others stay), as a skill that used a free cast up does',
      params: z.object({ state: z.enum(STATES) }),
      apply: (e, p) => {
        if (e.target !== null) service.endState(e.target, p.state);
      },
    });
    ctx.effects.registerEffect({
      type: 'status-effects.cleanse',
      description: 'Removes harmful statuses from the target',
      params: removal,
      apply: (e, p) => {
        if (e.target !== null) service.remove(e.target, 'harmful', p);
      },
    });
    ctx.effects.registerEffect({
      type: 'status-effects.dispel',
      description: 'Removes beneficial statuses from the target',
      params: removal,
      apply: (e, p) => {
        if (e.target !== null) service.remove(e.target, 'beneficial', p);
      },
    });

    ctx.protocol.register(statusesMessage);
    ctx.protocol.register(cancelStatus);
    ctx.protocol.on(cancelStatus, (conn, m) => {
      const entity = conn.view?.entity;
      if (entity !== undefined) service.cancel(entity, m.key);
    });
    ctx.events.on(standardEvents.entityKilled, ({ target }) => service.clear(target, true));
    // Statuses that end on a hit given or taken (stealth, sleep).
    ctx.events.on(standardEvents.entityDamaged, (e) => service.onDamaged(e));

    ctx.scheduler.addSystem({
      name: 'status-effects.step',
      phase: 'simulate',
      run: (tick) => service.step(tick.time),
    });
    // How statuses look, to every client that sees their holder (B5.9b), after movement's
    // snapshot (order 0).
    ctx.protocol.register(statusLooksMessage);
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => sight.forget(connectionId));
    ctx.scheduler.addSystem({
      name: 'status-effects.looks',
      phase: 'replicate',
      order: 12,
      run: () => sight.replicate(),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
  },
});
