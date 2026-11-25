import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type ConditionNode,
  type Connection,
  type EffectTransaction,
  type HttpReply,
  type HttpRequest,
  type ModuleContext,
} from '@mmorpg/sdk';
import { resourceDefs, type CharactersApi } from '@mmorpg/module-characters';
import { facingAngle, POWER_CONTEXT, type CombatApi } from '@mmorpg/module-combat';
import type { CastOptions, CastResult } from './casting.js';
import { bindEffects, columnsOf, levelValues, revives, skillDefs, transforms } from './content.js';
import {
  barMessage,
  cancelCast,
  castAt,
  castOn,
  revivedNotice,
  castEnded,
  castRefused,
  castReleased,
  castSkill,
  castStarted,
  chargeStageMessage,
  cooldownMessage,
  HOTBAR_KINDS,
  hotbarMessage,
  masterRolledMessage,
  releaseCast,
  setHotbarSlot,
  swapHotbarSlots,
  toggleMessage,
  triggeredMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { skillLooks } from './looks.js';
import { settingsSchema, type SkillSettings } from './settings.js';
import { SkillFailure, SkillService, type HotbarSlot } from './skills.js';
import { SKILL_WINDOW_STRINGS } from './strings.js';

export {
  Casting,
  type CastInfo,
  type CastOptions,
  type CastRefusal,
  type CastResult,
  type CooldownState,
} from './casting.js';
export {
  ALWAYS_SHOWN,
  CAST_COLUMNS,
  COLUMN_FIELDS,
  columnNameKey,
  effectColumn,
  type CastColumn,
} from './columns.js';
export {
  bindEffects,
  castValues,
  levelValues,
  needsTarget,
  passiveModifiers,
  revives,
  skillDefs,
  TRIGGERS,
  type CastValues,
  type SkillDef,
} from './content.js';
export {
  barMessage,
  cancelCast,
  castAt,
  castOn,
  revivedNotice,
  castEnded,
  castRefused,
  castReleased,
  castSkill,
  castStarted,
  chargeStageMessage,
  cooldownMessage,
  HOTBAR_KINDS,
  hotbarMessage,
  masterRolledMessage,
  releaseCast,
  setHotbarSlot,
  swapHotbarSlots,
  toggleMessage,
  triggeredMessage,
} from './messages.js';
export { ClassBars } from './bars.js';
export { animationFor, type WeaponArt } from './looks.js';
export { Passives, passiveSource } from './passives.js';
export { Triggers } from './triggers.js';
export { settingsSchema as skillSettingsSchema } from './settings.js';
export {
  SkillFailure,
  SkillService,
  type BarSkill,
  type HotbarError,
  type HotbarSlot,
  type LearnError,
  type MasterError,
  type MasteryResult,
  type MasteryRule,
  type SkillView,
  type SkillWindow,
  type SkillWindowSkill,
} from './skills.js';

export type SkillsApi = SkillService;

interface Runtime {
  service: SkillService;
  settings: SkillSettings;
  /** Takes the passives' loader off characters' loads (stop). */
  dropLoader?: () => void;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new SkillService(ctx, () => created.settings),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const STRINGS: Record<string, string> = {
  'skills.error.unknown_skill': 'That skill does not exist.',
  'skills.error.wrong_job': 'Your job cannot learn that skill.',
  'skills.error.level_too_low': 'That skill needs level {level}.',
  'skills.error.prerequisite': 'Learn the skills it needs first.',
  'skills.error.max_level': 'That skill is at its highest level ({max}).',
  'skills.error.master_level':
    'That skill is at its master level ({master} of {max}). A mastery book raises it.',
  'skills.error.master_level_reached': 'That skill already has master level {master}.',
  'skills.error.skill_level_too_low': 'That needs the skill at level {level} first.',
  'skills.error.target_too_high': 'That skill only goes up to level {max}.',
  'skills.error.book_only': 'That skill is learned from a skill book.',
  'skills.error.not_enough_points': 'Not enough skill points for this job tier.',
  'skills.error.not_found': 'That character does not exist.',
  'skills.error.passive': 'That skill works by itself.',
  'skills.error.not_learned': 'You have not learned that skill.',
  'skills.error.not_a_combatant': 'You cannot cast here.',
  'skills.error.dead': 'You cannot cast while dead.',
  'skills.error.not_on_map': 'You cannot cast here.',
  'skills.error.blocked': 'You cannot cast right now.',
  'skills.error.busy': 'You are still casting.',
  'skills.error.cooldown': 'That skill is not ready yet.',
  'skills.error.weapon': 'That skill needs a different weapon.',
  'skills.error.resource': 'Not enough {resource}.',
  'skills.error.hp': 'Not enough HP.',
  'skills.error.cost': 'You are missing what that skill needs.',
  'skills.error.transformed': 'You cannot use that skill in this form.',
  'skills.error.no_target': 'No target. Select an enemy or move closer.',
  'skills.error.no_friend': 'Nobody to help in range. Select a friend or move closer.',
  'skills.error.no_fallen': 'There is nobody to wake in range.',
  'skills.error.not_fallen': 'They are not down.',
  'skills.error.not_ally': 'You can only wake a friend.',
  'skills.error.far': 'They are too far away.',
  'skills.error.other_map': 'They are on another map.',
  'skills.revive.done': 'You woke {name}.',
  'skills.revive.woken': '{name} woke you with {skill}.',
  'skills.error.bad_slot': 'There is no such hotbar slot.',
  'skills.error.bad_ref': 'That is not a skill or an item.',
  'skills.error.form_slot': 'Change that slot after your form ends.',
  'skills.error.nothing_to_reset': 'There are no skill points to give back.',
  'skills.master.raised': 'The master level of {name} is now {master}.',
  'skills.master.failed': 'The book failed. {name} stays at master level {master}.',
};

const STATUS: Record<SkillFailure['code'], number> = {
  unknown_skill: 404,
  wrong_job: 409,
  level_too_low: 409,
  prerequisite: 409,
  max_level: 409,
  master_level: 409,
  book_only: 409,
  not_enough_points: 409,
  bad_slot: 400,
  bad_ref: 400,
  not_learned: 409,
  form_slot: 409,
  nothing_to_reset: 409,
  master_level_reached: 409,
  skill_level_too_low: 409,
  target_too_high: 400,
};

function failure(err: unknown): HttpReply {
  if (err instanceof SkillFailure) {
    return {
      status: STATUS[err.code],
      body: { error: err.code, messageKey: `skills.error.${err.code}`, params: err.params },
    };
  }
  throw err;
}

/** The character, if it belongs to the caller's account. */
async function owned(ctx: ModuleContext, req: HttpRequest): Promise<number | undefined> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return undefined;
  try {
    const c = await ctx.modules.api<CharactersApi>('characters')!.stats.state(id);
    return c.accountId === req.session!.accountId ? id : undefined;
  } catch {
    return undefined;
  }
}

const notFound: HttpReply = {
  status: 404,
  body: { error: 'not_found', messageKey: 'skills.error.not_found' },
};

/** The condition names a condition tree uses. */
function unknownConditions(node: ConditionNode): string[] {
  if ('all' in node) return node.all.flatMap(unknownConditions);
  if ('any' in node) return node.any.flatMap(unknownConditions);
  if ('not' in node) return unknownConditions(node.not);
  return [node.condition];
}

const hotbarBody = z.object({
  slot: z.number().int().nonnegative(),
  kind: z.enum(['skill', 'item', 'empty']),
  ref: z.number().int().positive().optional(),
});

/**
 * skills (design 9, 2.10, 5.2.4): skill definitions with per-level tables, learning, skill
 * points per job tier, and the cast pipeline: costs, cast times, cancels, cooldowns and
 * shared groups, charges, toggles and the hotbar. Every hit goes through `combat.attack`.
 */
export default defineModule<SkillsApi>({
  manifest: {
    id: 'skills',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', combat: '^0.1.0', 'core-world': '^0.1.0' },
    optional: { classes: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    const casting = service.casting;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(skillDefs);
    ctx.strings.register(STRINGS);
    ctx.strings.register(SKILL_WINDOW_STRINGS);

    // Effect and cost lists (design 2.10.5): an entry whose module is off is flagged but the
    // skill still casts; invalid parameters for a handler that exists block the publish.
    ctx.content.addValidator('skills.effects', (v) => {
      // Class bars a skill names must exist (B5.12); with no resource rows at all the game
      // has not set resources up yet, and nothing is checked.
      const resources = new Set(v.rows(resourceDefs).map((d) => d.key));
      const bar = (name: string, what: string, key: string) => {
        if (name && name !== 'mp' && resources.size > 0 && !resources.has(name)) {
          v.error(`${what} '${name}' is not a resource of characters`, key);
        }
      };
      const skillIds = new Set(v.rows(skillDefs).map((d) => String(d.id)));
      for (const r of v.rows(skillDefs)) {
        const key = String(r.id);
        bar(r.cost.resource, 'cost.resource', key);
        bar(r.damage.bar.resource, 'damage.bar.resource', key);
        for (const e of [...r.effects, ...r.trigger.effects]) {
          if (e.type === 'skills.bar-add' || e.type === 'skills.bar-flip') {
            bar(String(e.params.resource ?? ''), `${e.type} resource`, key);
          }
          // A wait reset names skills that exist (B5.11b).
          if (e.type === 'skills.reset-cooldowns' && Array.isArray(e.params.skills)) {
            for (const named of e.params.skills) {
              if (!skillIds.has(String(named))) {
                v.error(
                  `Effect skills.reset-cooldowns in skill ${key}: there is no skill ${String(named)}`,
                  key,
                );
              }
            }
          }
        }
        const lists = [
          ['effect', r.effects, ctx.effects.hasEffect, ctx.effects.validateEffects],
          ['cost', r.cost.extra, ctx.effects.hasCost, ctx.effects.validateCosts],
          ['trigger effect', r.trigger.effects, ctx.effects.hasEffect, ctx.effects.validateEffects],
        ] as const;
        for (const [kind, list, has, validate] of lists) {
          for (const [i, e] of list.entries()) {
            if (!has(e.type)) {
              v.warning(
                `${kind} ${i + 1} '${e.type}' has no handler (is its module enabled?): it is skipped when cast`,
                key,
              );
              continue;
            }
            for (let level = 1; level <= Math.max(1, r.levels.length); level++) {
              const row = levelValues(r, level);
              const missing = columnsOf(e.params).filter((c) => row[c] === undefined);
              const [issue] = validate(bindEffects([e], row));
              const message = missing.length
                ? `@${missing[0]} is not a column of the level table`
                : issue?.message;
              if (message) {
                v.error(`${kind} ${i + 1}, level ${level}: ${message}`, key);
                break;
              }
            }
          }
        }
        // Heal power (B5.13): a heal's or a shield's formula must compile in combat.power.
        for (const e of [...r.effects, ...r.trigger.effects]) {
          const source = e.params.formula;
          if (!['combat.heal', 'combat.shield'].includes(e.type) || typeof source !== 'string') {
            continue;
          }
          for (const err of ctx.expressions.check(source, POWER_CONTEXT)) {
            v.error(`${e.type} formula: ${err.message} at ${err.position}`, key);
          }
        }
        // A revive wakes a friend (B5.13): its filter says so.
        if (revives(r) && !['ally', 'party'].includes(r.targeting.filter)) {
          v.error('a revive needs targeting.filter ally or party', key);
        }
        if (r.category === 'toggle' && !ctx.effects.hasEffect('status-effects.apply')) {
          v.warning('a toggle keeps its status through status-effects, which is off', key);
        }
        // Skill kinds (B5.4c): a form's status, and a trigger's condition. A condition whose
        // module is off counts as false, also under a `not`; bad parameters are errors.
        if (transforms(r) && r.transform.status && !ctx.effects.hasEffect('status-effects.apply')) {
          v.warning(
            'a transformation keeps its status through status-effects, which is off: the form still swaps skills',
            key,
          );
        }
        if (r.trigger.on !== 'none' && r.trigger.when) {
          const missing = unknownConditions(r.trigger.when).filter((n) => !ctx.conditions.has(n));
          if (missing.length > 0) {
            v.warning(
              `trigger condition '${missing[0]}' has no handler (is its module enabled?): it counts as false, so the trigger never fires (under a 'not', it fires every time)`,
              key,
            );
          } else {
            for (const issue of ctx.conditions.validate(r.trigger.when)) {
              v.error(`trigger condition: ${issue.message}`, key);
            }
          }
        }
      }
    });

    const log = (what: string, characterId: number) => (err: unknown) =>
      ctx.log.error(what, { characterId, err: String(err) });
    // characters waits for this before the level's rewards (B5.9).
    ctx.events.on(standardEvents.characterLeveled, ({ characterId }) =>
      service.onLeveled(characterId).catch(log('skill points for a level failed', characterId)),
    );
    ctx.events.on(standardEvents.classAdvanced, ({ characterId, jobId }) => {
      void service
        .onAdvanced(characterId, jobId)
        .catch(log('skill points for an advancement failed', characterId));
    });
    // characters waits for this and keeps the character to try again when it fails.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purge(characterId));

    // Casts end on death, damage (skills that say so), a map change and logout; triggers
    // (B5.4c) fire on hits, kills, low HP, blocks and dodges.
    const triggers = service.triggers;
    const bars = service.bars;
    ctx.events.on(standardEvents.entityKilled, (e) => {
      casting.onKilled(e.target);
      triggers.onKilled(e);
      bars.onKilled(e);
    });
    ctx.events.on(standardEvents.entityDamaged, (e) => {
      casting.onDamaged(e.target, e.amount);
      triggers.onDamaged(e);
      bars.onDamaged(e);
    });
    ctx.events.on(standardEvents.entityEvaded, (e) => {
      triggers.onEvaded(e);
      bars.onEvaded(e);
    });
    // Class bars (B5.12) fill when a skill is used.
    ctx.events.on(standardEvents.skillCastStarted, (e) => bars.onSkill(e.caster, e.skillId));
    // Passives (B5.4c): a weapon mastery holds only with its weapons, and a new content
    // version may change any passive's numbers.
    ctx.events.on(standardEvents.itemEquipped, ({ characterId }) =>
      service.applyPassives(characterId),
    );
    ctx.events.on(standardEvents.itemUnequipped, ({ characterId }) =>
      service.applyPassives(characterId),
    );
    ctx.events.on(coreEvents.contentActivated, () => {
      for (const id of service.inWorld()) service.applyPassives(id);
    });
    ctx.events.on(standardEvents.mapChanged, ({ entity, fromSpaceId }) => {
      if (entity !== undefined && fromSpaceId !== null) casting.cancel(entity);
    });
    // Entering the world, or taking over a character still in it (combat logout): the
    // client gets the hotbar, cooldowns that are still running and toggles that are on.
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId, connectionId }) => {
      void (async () => {
        const levels = await service.levels(characterId);
        // Passives went on as the stats loaded (B5.4c); again from memory, also on a takeover.
        service.applyPassives(characterId);
        const slots = await service.hotbar(characterId);
        const conn = ctx.connections.get(connectionId);
        if (!conn) return;
        service.sendHotbarTo(conn, characterId, slots);
        for (const state of casting.cooldownsFor(characterId, levels)) {
          conn.send(cooldownMessage, state);
        }
        const entity = conn.view?.entity;
        for (const skill of entity === undefined ? [] : casting.toggledOn(entity)) {
          conn.send(toggleMessage, { skill, on: true });
        }
      })().catch(log('loading skills failed', characterId));
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) => {
      casting.onLeft(characterId);
      bars.forget(characterId);
      service.forget(characterId);
    });
    // A level learned changes what a cast costs: the skill bar hears it (B5.9).
    ctx.events.on(standardEvents.skillLearned, ({ characterId }) => {
      const conn = ctx.connections
        .list()
        .find((c) => c.session.characterId === characterId && c.view !== null);
      if (!conn) return;
      void service
        .hotbar(characterId)
        .then((slots) => service.sendHotbarTo(conn, characterId, slots))
        .catch(log('sending the hotbar failed', characterId));
    });

    // The SP reset scroll (B3.3b): items (B6.3) and the cash shop run the effect for the
    // character in the use request's data; GMs use the command. A refusal throws.
    ctx.effects.registerEffect({
      type: 'skills.reset-sp',
      description: 'Gives back every skill point the character spent, to its tier',
      params: z.object({}),
      apply: async (c) => {
        const id = c.data?.characterId;
        if (typeof id !== 'number') throw new Error('skills.reset-sp needs data.characterId');
        await service.resetSp(id, { ...(c.transaction && { transaction: c.transaction }) });
      },
    });
    const explain = (err: unknown): never => {
      if (err instanceof SkillFailure) {
        throw new Error(ctx.strings.t(`skills.error.${err.code}`, err.params), { cause: err });
      }
      throw err;
    };
    ctx.commands.register({
      name: 'skills.reset-sp',
      description: 'Give back every skill point a character spent (the SP reset scroll)',
      permission: 'skills.edit',
      params: z.object({ id: z.number().int() }),
      run: async ({ id }) => {
        try {
          const r = await service.resetSp(id);
          const tiers = Object.entries(r.points)
            .map(([tier, points]) => `tier ${tier}: ${points}`)
            .join(', ');
          return `gave back ${r.refunded} points (${tiers})`;
        } catch (err) {
          return explain(err);
        }
      },
    });

    // A trial kit (opening gap 3): skills lent to the player of an event for a while.
    const kitOf = (character: number | undefined, caller: Caller) => {
      const id = character ?? caller.script?.characterId ?? undefined;
      if (id === undefined) throw new Error('character is required');
      return { id, entity: caller.script?.entity ?? undefined };
    };
    ctx.commands.register({
      name: 'skills.lend',
      description:
        'Lends skills to the player for a while (a trial kit): they sit on the first keys, are never stored and go with unlend or on leaving the world',
      contexts: ['console', 'gm', 'script'],
      permission: 'skills.edit',
      params: z.object({
        skills: z.array(z.number().int().positive()).min(1).max(12),
        character: z.number().int().positive().optional(),
      }),
      run: async (p, caller) => {
        const who = kitOf(p.character, caller);
        try {
          const all = await service.lend(who.id, p.skills, who.entity);
          return `lent ${all.join(', ')} to ${who.id}`;
        } catch (err) {
          return explain(err);
        }
      },
    });
    ctx.commands.register({
      name: 'skills.unlend',
      description: 'Takes back the skills lent to the player (a trial kit)',
      contexts: ['console', 'gm', 'script'],
      permission: 'skills.edit',
      params: z.object({ character: z.number().int().positive().optional() }),
      run: async (p, caller) => {
        const who = kitOf(p.character, caller);
        await service.unlend(who.id, who.entity);
        return `took back the lent skills of ${who.id}`;
      },
    });

    // Class bars (B5.12): a skill gives or takes points of a bar on its caster, and turns a
    // swinging bar round. They run on the caster of a skill, from its effects or a trigger's.
    const casterOf = (c: { data?: Record<string, unknown> }, what: string): number => {
      const id = c.data?.characterId;
      if (typeof id !== 'number') throw new Error(`${what} needs data.characterId`);
      return id;
    };
    ctx.effects.registerEffect({
      type: 'skills.bar-add',
      description: 'Adds points to the caster’s class bar (negative takes some away)',
      params: z.object({ resource: z.string().min(1), amount: z.number() }),
      apply: (c, p) => {
        bars.add(casterOf(c, 'skills.bar-add'), p.resource, p.amount);
        return Promise.resolve();
      },
    });
    ctx.effects.registerEffect({
      type: 'skills.bar-flip',
      description: 'Turns the caster’s swinging class bar round',
      params: z.object({ resource: z.string().min(1) }),
      apply: (c, p) => {
        bars.flip(casterOf(c, 'skills.bar-flip'), p.resource);
        return Promise.resolve();
      },
    });
    ctx.effects.registerEffect({
      type: 'skills.reset-cooldowns',
      description:
        'Ends the caster’s waits at once: the cooldown and charges of the named skills (all of them when none is named) and, with `groups`, their shared waits (timing.group); the hotbar clears. A trigger’s own internal cooldown (trigger.cooldown_ms) is never reset, so a dodge chain cannot fire it twice; with no skill named, the skill whose effect this is keeps the wait its own cast just started',
      params: z.object({
        /** Skill ids (as text) whose waits end; empty: every skill of the caster. */
        skills: z.array(z.string()).default([]),
        /** Also end shared waits (timing.group); charges come back either way. */
        groups: z.boolean().default(true),
      }),
      apply: async (c, p) => {
        const id = casterOf(c, 'skills.reset-cooldowns');
        const levels = await service.levels(id);
        casting.resetCooldowns(
          id,
          (p.skills ?? []).map(Number).filter((n) => Number.isInteger(n)),
          p.groups ?? true,
          levels,
          typeof c.data?.skill === 'number' ? c.data.skill : undefined,
        );
      },
    });

    // Master levels (B5.4d): a mastery book (items, B6.3) or a quest reward runs the effect
    // for the character in the use request's data, with the book's rule as its params. A
    // refusal throws, so the book is kept; raised or failed, it returns and the book is used
    // up. Without skills there is no handler, and items keeps the book (design 2.20.4).
    const rule = z.object({
      skill: z.number().int().positive(),
      /** The master level it raises the skill to. */
      to: z.number().int().positive(),
      /** Percent chance it works; 100 always does. */
      success_percent: z.number().min(0).max(100).default(100),
      /** The skill level needed first; 0 for none (a quest that opens a locked skill). */
      required_level: z.number().int().nonnegative().default(0),
    });
    const raise = (
      id: number,
      p: z.input<typeof rule>,
      source: string,
      transaction?: EffectTransaction,
    ) =>
      service.raiseMasterLevel(
        id,
        p.skill,
        {
          to: p.to,
          successPercent: p.success_percent ?? 100,
          requiredSkillLevel: p.required_level ?? 0,
        },
        { source, ...(transaction && { transaction }) },
      );
    ctx.effects.registerEffect({
      type: 'skills.raise-master-level',
      description:
        "Raises a skill's master level to a target, with a chance and a needed skill level",
      params: rule,
      apply: async (c, p) => {
        const id = c.data?.characterId;
        if (typeof id !== 'number') {
          throw new Error('skills.raise-master-level needs data.characterId');
        }
        const source = c.data?.source;
        await raise(id, p, typeof source === 'string' ? source : 'effect', c.transaction);
      },
    });
    // A skill book (`book` skills): teaches one level, free, up to the master level.
    ctx.effects.registerEffect({
      type: 'skills.teach',
      description: 'Teaches one level of a skill, free (a skill book)',
      params: z.object({ skill: z.number().int().positive() }),
      apply: async (c, p) => {
        const id = c.data?.characterId;
        if (typeof id !== 'number') throw new Error('skills.teach needs data.characterId');
        await service.learn(id, p.skill, {
          fromBook: true,
          ...(c.transaction && { transaction: c.transaction }),
        });
      },
    });
    ctx.commands.register({
      name: 'skills.raise-master-level',
      description:
        "Raise a character's master level of a skill (as a mastery book; sure by default)",
      permission: 'skills.edit',
      params: rule.extend({ id: z.number().int() }),
      run: async ({ id, ...p }) => {
        try {
          const r = await raise(id, p, 'command');
          return r.outcome === 'raised'
            ? `raised skill ${p.skill} to master level ${r.master} (level ${r.level} of ${r.max})`
            : `the roll failed: skill ${p.skill} stays at master level ${r.master}`;
        } catch (err) {
          return explain(err);
        }
      },
    });

    // Messages (design 9.10): casts from clients; the rest to them.
    ctx.protocol.register(castSkill);
    ctx.protocol.register(castAt);
    ctx.protocol.register(castOn);
    ctx.protocol.register(revivedNotice);
    ctx.protocol.register(castRefused);
    ctx.protocol.register(castStarted);
    ctx.protocol.register(castEnded);
    ctx.protocol.register(cooldownMessage);
    ctx.protocol.register(toggleMessage);
    ctx.protocol.register(cancelCast);
    ctx.protocol.register(setHotbarSlot);
    ctx.protocol.register(swapHotbarSlots);
    ctx.protocol.register(hotbarMessage);
    ctx.protocol.register(barMessage);
    ctx.protocol.register(releaseCast);
    ctx.protocol.register(castReleased);
    ctx.protocol.register(chargeStageMessage);
    ctx.protocol.register(triggeredMessage);
    ctx.protocol.register(masterRolledMessage);

    const answer = (conn: Connection, skill: number, result: CastResult) => {
      // As combat's early attacks: only a cast with no early one before it ends the streak,
      // so casting at the rate limit, where one still goes off per cooldown, counts too.
      if (result.ok) {
        if (!conn.data.get('skills.early-turn')) conn.data.delete('skills.early');
        conn.data.delete('skills.early-turn');
        return;
      }
      conn.send(castRefused, {
        skill,
        messageKey: `skills.error.${result.reason}`,
        params: Object.entries(result.params ?? {}).map(([key, value]) => ({
          key,
          value: String(value),
        })),
        ms: Number(result.params?.ms ?? 0),
      });
      // A client that keeps casting before cooldowns end is logged and flagged for staff
      // (B3.1b), not kicked: lag does this too.
      if (result.reason !== 'cooldown') return;
      const early = Number(conn.data.get('skills.early') ?? 0) + 1;
      conn.data.set('skills.early', early);
      conn.data.set('skills.early-turn', true);
      if (early % runtimeOf(ctx).settings.earlyCastLog === 0) {
        ctx.log.warn('casts refused for cooldown again and again', {
          characterId: conn.session.characterId,
          count: early,
        });
        conn.flag('skills.early-casts', {
          count: early,
          skill,
          characterId: conn.session.characterId,
        });
      }
    };
    const cast = (conn: Connection, skill: number, options: CastOptions) => {
      const characterId = conn.session.characterId;
      if (characterId === null || !conn.view) return;
      const go = (levels: ReadonlyMap<number, number>) =>
        answer(conn, skill, casting.castFor(characterId, skill, levels.get(skill) ?? 0, options));
      const known = service.knownLevels(characterId);
      if (known) go(known);
      else void service.levels(characterId).then(go).catch(log('casting failed', characterId));
    };
    ctx.protocol.on(castSkill, (conn, m) => {
      const combat = ctx.modules.api<CombatApi>('combat')!;
      cast(conn, m.skill, { facing: facingAngle(m.facing), rewindMs: combat.rewindFor(m.tick) });
    });
    // At a picked ground spot (B5.5): the server brings it within the skill's reach.
    ctx.protocol.on(castAt, (conn, m) => {
      const combat = ctx.modules.api<CombatApi>('combat')!;
      cast(conn, m.skill, { at: { x: m.x, y: m.y }, rewindMs: combat.rewindFor(m.tick) });
    });
    // A revive at a fallen ally the player named (B5.13).
    ctx.protocol.on(castOn, (conn, m) => {
      const combat = ctx.modules.api<CombatApi>('combat')!;
      cast(conn, m.skill, {
        facing: facingAngle(m.facing),
        rewindMs: combat.rewindFor(m.tick),
        reviveTarget: m.target,
      });
    });
    ctx.protocol.on(cancelCast, (conn) => {
      if (conn.view) casting.cancel(conn.view.entity);
    });
    // Letting go of a charged or channelled skill (B5.4c): the server times the hold.
    ctx.protocol.on(releaseCast, (conn, m) => {
      if (!conn.view) return;
      const combat = ctx.modules.api<CombatApi>('combat')!;
      casting.release(conn.view.entity, m.skill, {
        facing: facingAngle(m.facing),
        rewindMs: combat.rewindFor(m.tick),
      });
    });
    // Each character's hotbar changes run one after another, so replies keep their order.
    const hotbarQueue = new Map<number, Promise<void>>();
    const changeHotbar = (
      conn: Connection,
      apply: (characterId: number) => Promise<HotbarSlot[]>,
    ) => {
      const characterId = conn.session.characterId;
      if (characterId === null) return;
      const change = async () => {
        let slots: HotbarSlot[];
        try {
          slots = await apply(characterId);
        } catch (err) {
          // A refused change sends the hotbar back as it is.
          if (!(err instanceof SkillFailure)) throw err;
          slots = await service.hotbar(characterId);
        }
        service.sendHotbarTo(conn, characterId, slots);
      };
      const next = (hotbarQueue.get(characterId) ?? Promise.resolve())
        .then(change)
        .catch(log('setting the hotbar failed', characterId));
      hotbarQueue.set(characterId, next);
      void next.then(() => {
        if (hotbarQueue.get(characterId) === next) hotbarQueue.delete(characterId);
      });
    };
    ctx.protocol.on(setHotbarSlot, (conn, m) => {
      const kind = HOTBAR_KINDS[m.kind];
      changeHotbar(conn, (characterId) =>
        kind === undefined
          ? service.hotbar(characterId)
          : service.setHotbar(characterId, m.slot, kind === 'empty' ? null : { kind, ref: m.ref }),
      );
    });
    // The skill bar's drag (B5.9): both slots move at once.
    ctx.protocol.on(swapHotbarSlots, (conn, m) => {
      changeHotbar(conn, (characterId) => service.swapHotbar(characterId, m.a, m.b));
    });

    // Casts run on tick time: windups, active frames, interrupts and toggle intervals.
    ctx.scheduler.addSystem({
      name: 'skills.step',
      phase: 'simulate',
      run: (tick) => {
        casting.step(tick.time);
        triggers.step(casting.now());
      },
    });

    // How each skill looks to clients (B5.9b): its animation and effect sprites. Before
    // `/:id`, which would take the word for a character id.
    ctx.http.route({
      method: 'GET',
      path: '/looks',
      handler: () => ({
        status: 200,
        body: { version: ctx.content.activeVersion, looks: skillLooks(ctx) },
      }),
    });
    // The skill window: points per tier, and each skill's level, master level and maximum.
    ctx.http.route({
      method: 'GET',
      path: '/:id',
      access: 'signed-in',
      handler: async (req) => {
        const id = await owned(ctx, req);
        if (id === undefined) return notFound;
        return {
          status: 200,
          body: { points: await service.points(id), skills: await service.view(id) },
        };
      },
    });
    // The skill window (B6.12): a tab for each job of the lineage, with the points left.
    ctx.http.route({
      method: 'GET',
      path: '/:id/window',
      access: 'signed-in',
      handler: async (req) => {
        const id = await owned(ctx, req);
        if (id === undefined) return notFound;
        return { status: 200, body: await service.window(id) };
      },
    });
    ctx.http.route({
      method: 'POST',
      path: '/:id/learn',
      access: 'signed-in',
      rateLimit: { perSecond: 10, burst: 40 },
      handler: async (req) => {
        const id = await owned(ctx, req);
        if (id === undefined) return notFound;
        const body = z.object({ skill: z.number().int().positive() }).safeParse(req.body ?? {});
        if (!body.success) return { status: 400, body: { error: 'bad_request' } };
        try {
          return { status: 200, body: await service.learn(id, body.data.skill) };
        } catch (err) {
          return failure(err);
        }
      },
    });
    // The hotbar (design 9.10).
    ctx.http.route({
      method: 'GET',
      path: '/:id/hotbar',
      access: 'signed-in',
      handler: async (req) => {
        const id = await owned(ctx, req);
        if (id === undefined) return notFound;
        return { status: 200, body: { slots: await service.hotbar(id) } };
      },
    });
    ctx.http.route({
      method: 'PUT',
      path: '/:id/hotbar',
      access: 'signed-in',
      // As the skills.hotbar-set message, so this way round is no faster (B3.1b).
      rateLimit: { perSecond: 5, burst: 20 },
      handler: async (req) => {
        const id = await owned(ctx, req);
        if (id === undefined) return notFound;
        const body = hotbarBody.safeParse(req.body ?? {});
        if (!body.success) return { status: 400, body: { error: 'bad_request' } };
        const { slot, kind, ref } = body.data;
        if (kind !== 'empty' && ref === undefined) {
          return { status: 400, body: { error: 'bad_request' } };
        }
        try {
          const entry = kind === 'empty' ? null : { kind, ref: ref! };
          return { status: 200, body: { slots: await service.setHotbar(id, slot, entry) } };
        } catch (err) {
          return failure(err);
        }
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    runtime.service.reloadSettings = load;
    await load();
    ctx.settings.watch(load);
    // Passives (B5.4c) go on as a character's stats load, before anything reads its
    // maximums: combat takes HP as the character spawns, capped at max HP.
    runtime.dropLoader = ctx.modules
      .api<CharactersApi>('characters')!
      .stats.onLoad((id) => runtime.service.loadPassives(id));
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    runtime.dropLoader?.();
    delete runtime.dropLoader;
  },
});
