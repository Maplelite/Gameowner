import {
  defineModule,
  STARTER_MAP,
  standardEvents,
  z,
  type HttpReply,
  type HttpRequest,
  type ModuleContext,
} from '@mmorpg/sdk';
import { CharacterRanks } from './ranks.js';
import { creationOptions, nameRules, startingKits } from './content.js';
import { Deaths } from './deaths.js';
import { CharacterFame } from './fame.js';
import { CharacterGold } from './gold.js';
import { Hud } from './hud.js';
import {
  DEATH_STRINGS,
  deathMessage,
  progressMessage,
  resourcesMessage,
  respawnRequest,
} from './messages.js';
import { STATS_STRINGS } from './strings.js';
import { migrations, TABLES } from './migrations.js';
import { CharacterProgress, EXP_CONTEXT } from './progress.js';
import {
  DEFAULT_RELATIONS,
  Equipment,
  Groups,
  Guards,
  Relations,
  type DefaultRelations,
} from './registries.js';
import { SEED_NAME_RULES } from './names.js';
import { CharacterFailure, CharacterService, type ServiceActor } from './service.js';
import { resourceDefs, statDefs } from './stat-content.js';
import { compileStats, STAT_CONTEXT, StatBlock } from './stat-engine.js';
import { CharacterStats } from './stats.js';
import { settingsSchema, type CharacterSettings } from './settings.js';

export { CharacterService, CharacterFailure } from './service.js';
export type {
  CharacterSummary,
  CreateInput,
  DeletedCharacter,
  RolledStat,
  ServiceActor,
  SlotCount,
} from './service.js';
export { creationOptions, nameRules, startingKits, type CreationOption } from './content.js';
export {
  checkName,
  compileNameRules,
  DEFAULT_RULES,
  SEED_NAME_RULES,
  type NameRules,
} from './names.js';
export { settingsSchema as characterSettingsSchema } from './settings.js';
export { resourceDefs, statDefs } from './stat-content.js';
export type { ResourceDefRow, StatDefRow } from './stat-content.js';
export { compileStats, StatBlock, STAT_CONTEXT } from './stat-engine.js';
export type { Modifier, ModifierStage, StatBreakdown, StatSheet } from './stat-engine.js';
export { CharacterStats, type ShownBonusProvider } from './stats.js';
export type {
  ApGainProvider,
  LoadedCharacter,
  ResourceLine,
  StatLine,
  StatsLoader,
  StatsView,
} from './stats.js';
export { CharacterProgress, EXP_CONTEXT } from './progress.js';
export type {
  DeathPenalty,
  ExpAward,
  ExpCurve,
  ExpDistributor,
  ExpShare,
  LevelGained,
  LevelReward,
  Progress,
} from './progress.js';
export { Deaths, Life, REVIVE_PLACES } from './deaths.js';
export type { LifeProvider, RespawnRule, RevivePlace } from './deaths.js';
export {
  DEATH_STRINGS,
  deathMessage,
  progressMessage,
  resourcesMessage,
  respawnRequest,
} from './messages.js';
export { CharacterGold } from './gold.js';
export { CharacterFame } from './fame.js';
export { CharacterRanks, type RankRow } from './ranks.js';
export { DEFAULT_RELATIONS, Equipment, Groups, Guards, Relations } from './registries.js';
export type {
  Actor,
  DefaultRelations,
  Group,
  GroupProvider,
  Guard,
  GuardKind,
  Relation,
  RelationProvider,
  Unregister,
  WeaponProvider,
} from './registries.js';

/**
 * The character a condition is about: `data.characterId` from the caller. When the world
 * module maps entities to characters (B3.7), entities resolve too.
 */
export function characterIdOf(
  _entity: unknown,
  context: { data?: Record<string, unknown> },
): number | undefined {
  const id = context.data?.characterId;
  return typeof id === 'number' ? id : undefined;
}

/** What characters asks accounts (a required dependency): the second password (B3.1b). */
interface AccountsLike {
  secondPasswordRefusal(request: { headers: HttpRequest['headers'] }): Promise<string | null>;
}

export interface CharactersApi {
  service: CharacterService;
  /**
   * Stores characters settings for a new game (a content module's seed: the dice total, the
   * EXP formula). It replaces what is stored, so only a seed on an empty database calls it.
   */
  seedSettings(settings: Partial<CharacterSettings>): Promise<void>;
  /** Stats, modifiers, AP and resources (design 5.2.3); also stat blocks for any entity. */
  stats: CharacterStats;
  /** Level, EXP awards and their distributors, death penalties, AP grants. */
  progress: CharacterProgress;
  /** The only way gold changes (design 5.2.1). */
  gold: CharacterGold;
  fame: CharacterFame;
  /** The level and fame boards' top places (C5 titles). */
  ranks: CharacterRanks;
  /** Registries other modules provide into (design 2.9.5). */
  relations: Relations;
  groups: Groups;
  guards: Guards;
  /** The weapon type each character holds (Review D29); items provides it. */
  equipment: Equipment;
  /**
   * Player deaths (design 5.2.4, B5.9): the respawn after the EXP loss, `revive` (the one
   * call skills and items use), respawn rules, and the life provider combat fills.
   */
  deaths: Deaths;
}

/** Everything one module instance keeps in memory: loaded characters and the registries. */
interface Runtime extends Omit<CharactersApi, 'service' | 'seedSettings'> {
  relationDefaults: DefaultRelations;
  /** The HUD's bars (B5.9): sent from here only. */
  hud: Hud;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const stats = new CharacterStats(ctx);
    const progress = new CharacterProgress(ctx, stats);
    const hud = new Hud(ctx, stats, progress);
    stats.resourceChanged = (id) => hud.resourcesChanged(id);
    progress.changed = (id) => hud.progressChanged(id);
    const created: Runtime = {
      stats,
      progress,
      deaths: new Deaths(ctx, progress),
      hud,
      gold: new CharacterGold(ctx),
      fame: new CharacterFame(ctx, stats),
      ranks: new CharacterRanks(ctx),
      relations: new Relations(() => created.relationDefaults),
      groups: new Groups(),
      guards: new Guards(),
      equipment: new Equipment(),
      relationDefaults: DEFAULT_RELATIONS,
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};
const statsOf = (ctx: ModuleContext): CharacterStats => runtimeOf(ctx).stats;

const STATUS: Record<CharacterFailure['code'], number> = {
  name_invalid: 400,
  slot_invalid: 400,
  appearance_invalid: 400,
  wrong_name: 400,
  name_taken: 409,
  slot_taken: 409,
  no_free_slot: 409,
  online: 409,
  not_restorable: 409,
  not_found: 404,
  not_allocatable: 400,
  not_enough_ap: 409,
  stat_capped: 409,
  level_invalid: 400,
  not_enough_gold: 409,
  fame_self: 400,
  fame_used: 409,
  nothing_to_reset: 409,
  reset_off: 409,
  auto_assign_invalid: 400,
  name_held: 409,
  name_same: 400,
  appearance_unchanged: 409,
  slots_maxed: 409,
};

const STRINGS: Record<string, string> = {
  'characters.error.name_invalid.too_short': 'Names need at least {min} characters.',
  'characters.error.name_invalid.too_long': 'Names can have at most {max} characters.',
  'characters.error.name_invalid.characters': 'Use only the letters A to Z and the digits 0 to 9.',
  'characters.error.name_invalid.reserved': 'That name is reserved.',
  'characters.error.name_invalid.blocked': 'That name is not allowed.',
  'characters.error.name_taken': 'The name {name} is already taken.',
  'characters.error.slot_invalid': 'That slot does not exist.',
  'characters.error.slot_taken': 'That slot already has a character.',
  'characters.error.no_free_slot':
    'All {slots} character slots are in use. Delete a character or get another slot first.',
  'characters.error.appearance_invalid': 'Choose an option for {category}.',
  'characters.error.not_found': 'That character does not exist.',
  'characters.error.wrong_name': "The name you typed does not match the character's name.",
  'characters.error.online': 'That character is in the game. Log it out first.',
  'characters.error.not_restorable': 'That character cannot be restored any more.',
  'characters.error.name_held':
    'The name {name} was just given up by another character and is held for it for a while.',
  'characters.error.name_same': 'That is already the name.',
  'characters.error.nothing_to_reset': 'There are no points to give back.',
  'characters.error.reset_off': 'This game has no stat reset in the window.',
  'characters.error.auto_assign_invalid':
    'Choose up to {max} stats, each with a weight from 1 to 100.',
  'characters.error.appearance_unchanged': 'That is how the character looks already.',
  'characters.error.slots_maxed': 'This account has all {max} character slots already.',
  'characters.error.not_allocatable': 'Ability points cannot go into {stat}.',
  'characters.error.not_enough_ap': 'That needs {cost} ability points.',
  'characters.error.stat_capped': '{stat} cannot go above {max}.',
  'characters.error.level_invalid': 'Levels run from 1 to {cap}.',
  'characters.error.not_enough_gold': 'That needs {amount} gold.',
  'characters.error.fame_self': 'You cannot change your own fame.',
  'characters.error.fame_used': 'You already changed their fame today.',
};

const messageKey = (f: CharacterFailure) =>
  f.problem ? `characters.error.${f.code}.${f.problem}` : `characters.error.${f.code}`;

function failure(err: unknown): HttpReply {
  if (err instanceof CharacterFailure) {
    return {
      status: STATUS[err.code],
      body: {
        error: err.code,
        problem: err.problem,
        messageKey: messageKey(err),
        params: err.params,
      },
    };
  }
  throw err;
}

/** Parses a JSON body against a schema; a mismatch is a 400 the handler never sees. */
function route<S extends z.ZodTypeAny>(
  schema: S,
  handler: (body: z.output<S>, req: HttpRequest) => Promise<HttpReply>,
): (req: HttpRequest) => Promise<HttpReply> {
  return async (req) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) return { status: 400, body: { error: 'bad_request' } };
    try {
      return await handler(parsed.data, req);
    } catch (err) {
      return failure(err);
    }
  };
}

const characterId = (req: HttpRequest) => Number(req.params.id);

export default defineModule<CharactersApi>({
  manifest: {
    id: 'characters',
    version: '0.1.0',
    layer: 'foundation',
    requires: { accounts: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const service = new CharacterService(ctx);
    const stats = statsOf(ctx);
    ctx.db.registerMigrations(migrations);
    // Read on each use, so a change applies at once; the job intervals at start.
    ctx.settings.register(settingsSchema, { restart: ['purgeIntervalMinutes', 'regenIntervalMs'] });
    ctx.content.register(nameRules);
    ctx.content.register(creationOptions);
    ctx.content.register(startingKits);
    ctx.content.register(statDefs);
    ctx.content.register(resourceDefs);
    ctx.strings.register(STRINGS);
    ctx.strings.register(DEATH_STRINGS);
    ctx.strings.register(STATS_STRINGS);

    // Conditions on a character (design 2.19.2): shops, quests, portals and advancement ask.
    ctx.conditions.register({
      name: 'characters.level',
      description: 'The character is at least `min` and at most `max` level',
      params: z.object({ min: z.number().int().optional(), max: z.number().int().optional() }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        const c = id === undefined ? undefined : runtimeOf(ctx).stats.ifLoaded(id);
        if (!c) return false;
        const level = c.block.getLevel();
        return level >= (p.min ?? 1) && level <= (p.max ?? Infinity);
      },
    });
    // A resource's level (B5.12): class bars read by skills' conditions, shops and quests. A
    // character without the bar (another job's) fails it.
    ctx.conditions.register({
      name: 'characters.resource',
      description:
        'The character has the resource and it is at least `min` and at most `max` (points, or percent of its maximum with `percent`)',
      params: z.object({
        resource: z.string().min(1),
        min: z.number().optional(),
        max: z.number().optional(),
        percent: z.boolean().optional(),
      }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        const stats = runtimeOf(ctx).stats;
        if (id === undefined || !stats.ifLoaded(id) || !stats.has(id, p.resource)) return false;
        const { value, max } = stats.resource(id, p.resource);
        const v = p.percent ? (max > 0 ? (value / max) * 100 : 0) : value;
        return v >= (p.min ?? 0) && v <= (p.max ?? Infinity);
      },
    });
    // The EXP curve setting is a formula over the level.
    ctx.expressions.defineContext({
      name: EXP_CONTEXT,
      returns: 'number',
      variables: { level: 'number' },
    });
    // A player's death (design 5.2.4, B5.9): the EXP loss after the penalty registry, then
    // the respawn when the player asks (or its time runs out). Nothing drops.
    const { deaths, hud, progress, stats: loaded } = runtimeOf(ctx);
    ctx.events.on(standardEvents.entityKilled, (death) => deaths.onKilled(death));
    // Brought back by anyone (a respawn, a skill, an item): not dead any more.
    ctx.events.on(standardEvents.entityRevived, ({ characterId }) => deaths.forget(characterId));
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      deaths.forget(characterId),
    );
    // The HUD's bars on entering or a takeover; one that left dead wakes up now.
    ctx.events.on(
      standardEvents.characterEnteredWorld,
      ({ characterId, connectionId, resumed }) => {
        const entity = ctx.connections.get(connectionId)?.view?.entity;
        void hud
          .entered(characterId)
          .then(() => deaths.onEntered(characterId, entity, resumed ?? false))
          .catch((err: unknown) =>
            ctx.log.error('entering the HUD failed', { characterId, err: String(err) }),
          );
      },
    );
    // Maximums follow stats (a buff, gear, a passive); a new job brings its class bar (B5.12).
    ctx.events.on(standardEvents.characterStatsChanged, ({ characterId }) =>
      hud.resourcesChanged(characterId),
    );
    ctx.events.on(standardEvents.classAdvanced, ({ characterId }) =>
      hud.resourcesChanged(characterId),
    );
    ctx.protocol.register(resourcesMessage);
    ctx.protocol.register(progressMessage);
    ctx.protocol.register(deathMessage);
    ctx.protocol.register(respawnRequest);
    ctx.protocol.on(respawnRequest, (conn) => {
      const id = conn.session.characterId;
      if (id === null || conn.view === null) return;
      void deaths
        .respawn(id)
        .catch((err: unknown) =>
          ctx.log.error('waking up failed', { characterId: id, err: String(err) }),
        );
    });
    // The refill of every level gained (owner, level-up-rewards), after the class's growth;
    // gift boxes at milestone levels register after it (inventory, B6.3).
    progress.levelRewards.register('characters.refill', async ({ characterId }) => {
      if (!(await ctx.settings.get(settingsSchema)).levelUpRefill) return;
      deaths.life.refill(characterId);
      loaded.refill(characterId);
    });
    // Waking the dead whose time ran out, and the bars that changed in the tick.
    ctx.scheduler.addSystem({
      name: 'characters.hud',
      phase: 'replicate',
      run: () => {
        deaths.step();
        loaded.stepSpreads((id) => deaths.isDead(id));
        hud.flush();
      },
    });
    // Derived stat formulas read other stats by key and the entity's level.
    ctx.expressions.defineContext({
      name: STAT_CONTEXT,
      returns: 'number',
      variables: { level: 'number' },
      functions: [
        {
          name: 'stat',
          params: ['key'],
          returns: 'number',
          keyType: statDefs.id,
          // The editor offers the stats being edited, not only the published ones.
          suggestKeys: async () => (await ctx.content.drafts(statDefs)).map((d) => d.row.key),
        },
      ],
    });
    // Formulas compile, read known stats and form no cycle; resources name known stats.
    ctx.content.addValidator('characters.stats', (v) => {
      const rows = v.rows(statDefs);
      for (const p of compileStats(rows, ctx.expressions).problems) v.error(p.message, p.key);
      const keys = new Set(rows.map((r) => r.key));
      for (const r of v.rows(resourceDefs)) {
        if (!keys.has(r.max_stat)) v.error(`unknown max stat ${r.max_stat}`, r.key);
        if (r.regen_stat && !keys.has(r.regen_stat)) {
          v.error(`unknown regen stat ${r.regen_stat}`, r.key);
        }
      }
    });

    const r = ctx.http;
    r.route({
      method: 'GET',
      path: '/',
      access: 'signed-in',
      handler: async (req) => {
        const count = await service.slotsOf(req.session!.accountId);
        return {
          status: 200,
          body: {
            slots: count.slots,
            extraSlots: count.extra,
            moreSlots: count.more,
            characters: await service.list(req.session!.accountId),
          },
        };
      },
    });
    // The dice for the next character's starting stats (B3.3b): the current roll, and a
    // new one as often as the player likes. Creating uses the last roll.
    r.route({
      method: 'GET',
      path: '/roll',
      access: 'signed-in',
      handler: async (req) => ({
        status: 200,
        body: { stats: await service.currentRoll(req.session!.accountId) },
      }),
    });
    r.route({
      method: 'POST',
      path: '/roll',
      access: 'signed-in',
      rateLimit: { perSecond: 4, burst: 20 },
      handler: route(z.object({}), async (_b, req) => ({
        status: 200,
        body: { stats: await service.roll(req.session!.accountId) },
      })),
    });
    // The player's own deleted characters they can still restore (B3.3b, owner
    // character-slots: within 7 days), and restoring one.
    r.route({
      method: 'GET',
      path: '/deleted',
      access: 'signed-in',
      handler: async (req) => ({
        status: 200,
        body: {
          characters: (await service.deleted({ accountId: req.session!.accountId })).map((c) => ({
            id: c.id,
            slot: c.slot,
            name: c.name,
            level: c.level,
            deletedAt: c.deletedAt.toISOString(),
            restorableUntil: c.restorableUntil.toISOString(),
          })),
        },
      }),
    });
    // Everything the creation screen needs to check a name and offer choices.
    r.route({
      method: 'GET',
      path: '/creation',
      handler: () => {
        const rules = service.nameRules();
        return {
          status: 200,
          body: {
            name: {
              min: rules.min,
              max: rules.max,
              pattern: rules.pattern.source,
            },
            options: service.creationOptions().filter((o) => o.at_creation),
          },
        };
      },
    });
    r.route({
      method: 'POST',
      path: '/',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(
        z.object({
          name: z.string(),
          slot: z.number().int().optional(),
          appearance: z.record(z.string(), z.string()).optional(),
        }),
        async (b, req) => ({
          status: 201,
          body: { character: await service.create(req.session!.accountId, b) },
        }),
      ),
    });
    // The stats window (design 5.1): values with their breakdown, AP and resources.
    r.route({
      method: 'GET',
      path: '/:id/stats',
      access: 'signed-in',
      handler: async (req) => {
        try {
          const id = characterId(req);
          const view = await stats.view(id, req.session!.accountId);
          const runtime = runtimeOf(ctx);
          const progress = await runtime.progress.progress(id);
          return {
            status: 200,
            body: {
              ...view,
              exp: progress.exp,
              expToNext: progress.expToNext,
              fame: runtime.stats.ifLoaded(id)!.fame,
              gold: await runtime.gold.balance(id),
              resetGold: (await service.settings()).windowResetGold,
            },
          };
        } catch (err) {
          return failure(err);
        }
      },
    });
    // The editor's stat panel (B4.7): the draft stats of a test character, before publishing.
    r.route({
      method: 'POST',
      path: '/stats/preview',
      access: 'signed-in',
      permission: 'editor.view',
      handler: route(
        z.object({
          level: z.number().int().min(1).max(100_000).default(1),
          base: z.record(z.string(), z.number()).prefault({}),
        }),
        async (b) => {
          const rows = (await ctx.content.drafts(statDefs)).map((d) => d.row);
          const { sheet, problems } = compileStats(rows, ctx.expressions);
          if (!sheet) return { status: 200, body: { problems, stats: [] } };
          const block = new StatBlock(sheet, b.base, b.level);
          const values = block.all();
          return {
            status: 200,
            body: {
              problems,
              // Base stats first, then derived ones in the order they are computed.
              stats: sheet.order.map((key) => ({
                key,
                kind: sheet.defs.get(key)!.kind,
                base: block.getBase(key),
                value: values[key] ?? 0,
              })),
            },
          };
        },
      ),
    });
    r.route({
      method: 'POST',
      path: '/:id/allocate',
      access: 'signed-in',
      rateLimit: { perSecond: 10, burst: 40 },
      handler: route(
        z.object({ stat: z.string(), points: z.number().int().positive().default(1) }),
        async (b, req) => {
          await stats.view(characterId(req), req.session!.accountId); // owner check
          return { status: 200, body: await stats.allocate(characterId(req), b.stat, b.points) };
        },
      ),
    });
    // The stats window's reset (B6.12), where the game sets a price: the gold and the refund
    // commit together, so a refusal on either takes nothing.
    r.route({
      method: 'POST',
      path: '/:id/reset-ap',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 5 },
      handler: route(z.object({}), async (_b, req) => {
        const id = characterId(req);
        await stats.view(id, req.session!.accountId); // owner check
        const price = (await service.settings()).windowResetGold;
        if (price === null) throw new CharacterFailure('reset_off');
        const runtime = runtimeOf(ctx);
        const result = await ctx.db.transaction(async (tx) => {
          const after: (() => void | Promise<void>)[] = [];
          const done = await runtime.stats.resetAp(id, {
            transaction: { tx, afterCommit: (fn) => void after.push(fn) },
          });
          if (price > 0) await runtime.gold.change(id, -price, 'stats.reset', tx);
          return { done, after };
        });
        for (const fn of result.after) await fn();
        return { status: 200, body: result.done };
      }),
    });
    r.route({
      method: 'POST',
      path: '/:id/delete',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 5 },
      handler: route(z.object({ confirmName: z.string() }), async (b, req) => {
        // Deleting asks for the second password once per session, as playing does (B3.1b).
        const refusal = await ctx.modules.api<AccountsLike>('accounts')!.secondPasswordRefusal(req);
        if (refusal) {
          return { status: 403, body: { error: refusal, messageKey: `accounts.error.${refusal}` } };
        }
        const until = await service.remove(req.session!.accountId, characterId(req), b.confirmName);
        return { status: 200, body: { deleted: true, restorableUntil: until.toISOString() } };
      }),
    });
    r.route({
      method: 'POST',
      path: '/:id/restore',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 5 },
      handler: route(z.object({}), async (_b, req) => {
        // As deleting: the second password once per session (B3.1b).
        const refusal = await ctx.modules.api<AccountsLike>('accounts')!.secondPasswordRefusal(req);
        if (refusal) {
          return { status: 403, body: { error: refusal, messageKey: `accounts.error.${refusal}` } };
        }
        const accountId = req.session!.accountId;
        const character = await service.restore(
          characterId(req),
          `account:${accountId}`,
          accountId,
        );
        return { status: 200, body: { character } };
      }),
    });
    // AP auto-assign (B3.3b): which stats new AP goes to, by weight.
    r.route({
      method: 'GET',
      path: '/:id/auto-assign',
      access: 'signed-in',
      handler: async (req) => {
        try {
          await stats.view(characterId(req), req.session!.accountId); // owner check
          return { status: 200, body: { weights: await stats.autoAssign(characterId(req)) } };
        } catch (err) {
          return failure(err);
        }
      },
    });
    r.route({
      method: 'PUT',
      path: '/:id/auto-assign',
      access: 'signed-in',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: route(z.object({ weights: z.record(z.string(), z.number()) }), async (b, req) => {
        await stats.view(characterId(req), req.session!.accountId); // owner check
        const max = (await service.settings()).autoAssignStats;
        return {
          status: 200,
          body: { weights: await stats.setAutoAssign(characterId(req), b.weights, max) },
        };
      }),
    });

    ctx.commands.register({
      name: 'characters.deleted',
      description: 'List deleted characters that can still be restored, by account id or name',
      permission: 'characters.restore',
      params: z.object({ accountId: z.number().int().optional(), name: z.string().optional() }),
      run: async (p) => {
        const list = await service.deleted(p);
        if (list.length === 0) return 'no restorable characters';
        return list
          .map(
            (c) =>
              `#${c.id} ${c.name} (account ${c.accountId}, level ${c.level}) restorable until ${c.restorableUntil.toISOString()}`,
          )
          .join('\n');
      },
    });
    ctx.commands.register({
      name: 'characters.restore',
      description: 'Restore a deleted character inside the recovery window',
      permission: 'characters.restore',
      params: z.object({ id: z.number().int() }),
      run: async ({ id }, caller) => {
        try {
          const c = await service.restore(id, caller.id ?? caller.kind);
          return `restored ${c.name} to slot ${c.slot}`;
        } catch (err) {
          if (err instanceof CharacterFailure) {
            throw new Error(ctx.strings.t(messageKey(err), err.params), { cause: err });
          }
          throw err;
        }
      },
    });
    ctx.commands.register({
      name: 'characters.purge',
      description: 'Purge characters past the recovery window now (the job runs on its own)',
      contexts: ['console'],
      params: z.object({}),
      run: async () => `purged ${await service.purgeExpired()}`,
    });

    // GM tools (design 2.11): change EXP, level, gold and fame. Each is audited by the kernel.
    const runtime = runtimeOf(ctx);
    const gmFailure = (err: unknown): never => {
      if (err instanceof CharacterFailure) {
        throw new Error(ctx.strings.t(messageKey(err), err.params), { cause: err });
      }
      throw err;
    };
    ctx.commands.register({
      name: 'characters.exp',
      description: 'Give a character EXP; it levels up as far as the EXP reaches',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int(), amount: z.number().int().nonnegative() }),
      run: async ({ id, amount }) => {
        const p = await runtime.progress.give(id, amount).catch(gmFailure);
        return `level ${p.level}, ${p.exp}/${p.expToNext} EXP`;
      },
    });
    ctx.commands.register({
      name: 'characters.level',
      description: 'Set a character level',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int(), level: z.number().int() }),
      run: async ({ id, level }) => {
        await runtime.progress.setLevel(id, level).catch(gmFailure);
        return `level ${level}`;
      },
    });
    ctx.commands.register({
      name: 'characters.gold',
      description: 'Give (or take, with a negative amount) gold',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int(), amount: z.number().int() }),
      run: async ({ id, amount }, caller) => {
        const gold = await runtime.gold
          .change(id, amount, `gm:${caller.id ?? caller.kind}`)
          .catch(gmFailure);
        return `${gold} gold`;
      },
    });
    ctx.commands.register({
      name: 'characters.fame',
      description: 'Add fame (negative to remove) without the daily limit',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int(), amount: z.number().int() }),
      run: async ({ id, amount }, caller) => {
        const fame = await runtime.fame
          .add(id, amount, `gm:${caller.id ?? caller.kind}`)
          .catch(gmFailure);
        return `${fame} fame`;
      },
    });

    // Character services (B3.3b). Items, the cash shop and shops (B6.3, B7.11, B6.7) use
    // them through the effects below; GMs through these commands. A refused service throws
    // and changes nothing, so the item that asked is not used up.
    const gm = (caller: { id?: string; kind: string }): ServiceActor => ({
      actor: `gm:${caller.id ?? caller.kind}`,
      reason: 'gm',
    });
    ctx.commands.register({
      name: 'characters.reset-ap',
      description: 'Give back every AP a character spent (the AP reset scroll)',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int() }),
      run: async ({ id }) => {
        const r = await runtime.stats.resetAp(id).catch(gmFailure);
        return `gave back ${r.refunded} AP, ${r.ap} free`;
      },
    });
    ctx.commands.register({
      name: 'characters.rename',
      description: 'Rename a character with the name rules; the old name is held',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int(), name: z.string() }),
      run: async ({ id, name }, caller) => {
        const r = await service.rename(id, name, gm(caller)).catch(gmFailure);
        return `renamed ${r.previousName} to ${r.name}`;
      },
    });
    ctx.commands.register({
      name: 'characters.look',
      description: 'Change appearance choices, as the salon does (hair, hair colour, face)',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int(), appearance: z.record(z.string(), z.string()) }),
      run: async ({ id, appearance }, caller) => {
        const choices = await service.changeAppearance(id, appearance, gm(caller)).catch(gmFailure);
        return Object.entries(choices)
          .map(([k, v]) => `${k}=${v}`)
          .join(' ');
      },
    });
    ctx.commands.register({
      name: 'characters.add-slot',
      description: 'Give an account character slots on top of the free ones',
      permission: 'characters.edit',
      params: z.object({
        accountId: z.number().int(),
        slots: z.number().int().min(1).default(1),
        key: z.string().optional(),
      }),
      run: async ({ accountId, slots, key }, caller) => {
        const r = await service
          .addSlots(accountId, slots ?? 1, { ...gm(caller), ...(key && { key }) })
          .catch(gmFailure);
        return `${r.slots} slots (${r.extra} extra)`;
      },
    });

    /** The character an item effect is for, from the use request's data. */
    const target = (data: Record<string, unknown> | undefined, effect: string) => {
      const id = data?.characterId;
      if (typeof id !== 'number') throw new Error(`${effect} needs data.characterId`);
      return id;
    };
    const item = (data: Record<string, unknown> | undefined): ServiceActor => ({
      actor: typeof data?.actor === 'string' ? data.actor : 'item',
      reason: typeof data?.reason === 'string' ? data.reason : 'item',
    });
    ctx.effects.registerEffect({
      type: 'characters.reset-ap',
      description: 'Gives back every AP the character spent (the AP reset scroll)',
      params: z.object({}),
      apply: async (c) => {
        await runtime.stats.resetAp(target(c.data, 'characters.reset-ap'), {
          ...(c.transaction && { transaction: c.transaction }),
        });
      },
    });
    ctx.effects.registerEffect({
      type: 'characters.rename',
      description: 'Renames the character to data.name (the name change coupon)',
      params: z.object({}),
      apply: async (c) => {
        const name = c.data?.name;
        if (typeof name !== 'string') throw new Error('characters.rename needs data.name');
        await service.rename(target(c.data, 'characters.rename'), name, item(c.data));
      },
    });
    ctx.effects.registerEffect({
      type: 'characters.change-look',
      description:
        'Changes the appearance choices in data.appearance (salon coupons); categories limits which',
      params: z.object({ categories: z.array(z.string()).default([]) }),
      apply: async (c, p) => {
        const appearance = c.data?.appearance;
        const parsed = z.record(z.string(), z.string()).safeParse(appearance);
        if (!parsed.success) throw new Error('characters.change-look needs data.appearance');
        await service.changeAppearance(target(c.data, 'characters.change-look'), parsed.data, {
          ...item(c.data),
          categories: p.categories,
        });
      },
    });
    ctx.effects.registerEffect({
      type: 'characters.add-slot',
      description:
        'Adds character slots to the account of data.characterId (or data.accountId); data.key makes it act once',
      params: z.object({ slots: z.number().int().min(1).default(1) }),
      apply: async (c, p) => {
        const id =
          typeof c.data?.accountId === 'number' ? undefined : target(c.data, 'characters.add-slot');
        const accountId =
          id === undefined
            ? (c.data!.accountId as number)
            : (runtime.stats.ifLoaded(id)?.accountId ?? (await service.accountOf(id)));
        const key = typeof c.data?.key === 'string' ? c.data.key : undefined;
        await service.addSlots(accountId, p.slots ?? 1, {
          ...item(c.data),
          ...(key && { key }),
          ...(c.transaction && { transaction: c.transaction }),
        });
      },
    });

    // MP and the other resources (B6.3, design 5.1: potions and food; HP is combat's
    // `combat.heal`, Review D13): a fixed amount, a percent of the maximum, or both; with
    // `over_ms`, spread over that time one part a second. Not while dead.
    ctx.effects.registerEffect({
      type: 'characters.restore',
      description:
        'Restores MP or another resource (not HP): a fixed amount, a percent of the maximum, at once or over time',
      params: z.object({
        resource: z
          .string()
          .min(1)
          .default('mp')
          .refine((r) => r !== 'hp', 'HP is healed with combat.heal'),
        amount: z.number().nonnegative().default(0),
        percent: z.number().min(0).default(0),
        /** 0: at once; else spread over this many milliseconds, one part a second. */
        over_ms: z.number().int().nonnegative().max(600_000).default(0),
      }),
      apply: (c, p) => {
        const id = target(c.data, 'characters.restore');
        const key = p.resource ?? 'mp';
        if (deaths.isDead(id)) return;
        const { max } = runtime.stats.resource(id, key);
        const amount = (p.amount ?? 0) + (max * (p.percent ?? 0)) / 100;
        if ((p.over_ms ?? 0) > 0) runtime.stats.restoreOver(id, key, amount, p.over_ms ?? 0);
        else if (amount > 0) runtime.stats.restore(id, key, amount);
      },
    });

    // A revive (design 2.20.4: the item-use effect characters registers; a resurrection
    // skill): the dead target, or data.characterId, comes back with a share of its HP where
    // it lies (or in town). Nobody dead there: nothing happens.
    const revival = z.object({
      hp_percent: z.number().min(1).max(100).default(100),
      at: z.enum(['here', 'spawn', 'town']).default('here'),
    });
    ctx.effects.registerEffect({
      type: 'characters.revive',
      description:
        'Brings a dead character back with a percent of its HP, where it lies or in town',
      params: revival,
      apply: (c, p) => {
        const named = c.data?.characterId;
        const id =
          (c.target === null ? undefined : deaths.characterOf(c.target)) ??
          (typeof named === 'number' ? named : undefined);
        if (id !== undefined) deaths.revive(id, p.hp_percent ?? 100, p.at ?? 'here');
      },
    });
    ctx.commands.register({
      name: 'characters.revive',
      description: 'Bring a dead character back (where it lies by default, or spawn or town)',
      permission: 'characters.edit',
      params: revival.extend({ id: z.number().int() }),
      run: async ({ id, hp_percent, at }) =>
        deaths.revive(id, hp_percent ?? 100, at ?? 'here')
          ? `revived ${id}`
          : `${id} is not dead in the world`,
    });

    // An account gone for good takes its characters with it (B3.2b). accounts waits for
    // this and keeps the account to try again when it fails.
    ctx.events.on(standardEvents.accountPurged, async ({ accountId }) => {
      await service.purgeAccount(accountId, (id) => runtime.stats.unload(id));
    });
  },

  /**
   * New characters start on the starter field that core-world seeds as map 1, and names
   * follow the owner's rules (3 to 12 Latin letters and digits, staff words blocked).
   */
  async seed(ctx) {
    if ((await ctx.content.drafts(nameRules)).length === 0) {
      for (const rule of SEED_NAME_RULES) {
        await ctx.content.saveDraft(nameRules, nameRules.schema.parse(rule), { author: 'seed' });
      }
    }
    if ((await ctx.content.drafts(startingKits)).length > 0) return;
    await ctx.content.saveDraft(
      startingKits,
      // A new character starts on the starter map's own spawn, in the middle of the lane.
      startingKits.schema.parse({
        key: 'default',
        map_id: STARTER_MAP.id,
        x: STARTER_MAP.spawn.x,
        y: STARTER_MAP.spawn.y,
        // A sword in hand and clothes on its back, so a new character can fight and be
        // seen wearing the game's art; the potion and the shield go in the bag.
        items: [
          { item: '1', quantity: 1, equip: true },
          { item: '4', quantity: 1 },
          { item: '5', quantity: 1 },
          { item: '6', quantity: 1 },
          { item: '7', quantity: 5 },
        ],
      }),
      { author: 'seed' },
    );
  },

  api: (ctx): CharactersApi => {
    const { relationDefaults: _, hud: __, ...runtime } = runtimeOf(ctx);
    return {
      service: new CharacterService(ctx),
      seedSettings: (settings) => ctx.settings.set(settings),
      ...runtime,
    };
  },

  async start(ctx) {
    const service = new CharacterService(ctx);
    const s = await service.settings();
    runtimeOf(ctx).relationDefaults = s.relations;
    ctx.jobs.every('purge-deleted', s.purgeIntervalMinutes * 60_000, async () => {
      await service.purgeExpired();
    });
    // MP and the other resources regenerate; faster out of combat, never while dead.
    const { stats, deaths } = runtimeOf(ctx);
    const IN_COMBAT = { condition: 'combat.in-combat', params: {} };
    ctx.jobs.every('resource-regen', s.regenIntervalMs, async () => {
      const { restBonus } = await service.settings();
      const fighting = (characterId: number) =>
        ctx.conditions.has(IN_COMBAT.condition) &&
        ctx.conditions.evaluate(IN_COMBAT, null, { data: { characterId } });
      stats.regenerate((id) => (deaths.isDead(id) ? 0 : fighting(id) ? 1 : restBonus));
    });
  },

  async stop(ctx) {
    await statsOf(ctx).unloadAll();
  },
});
