import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type ModuleContext,
} from '@mmorpg/sdk';
import { statDefs } from '@mmorpg/module-characters';
import { elements, weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import { MAP_SPACE, maps, regions, type WorldApi } from '@mmorpg/module-core-world';
import { lootTables } from '@mmorpg/module-loot';
import { skillDefs } from '@mmorpg/module-skills';
import { CATEGORIES, statusDefs } from '@mmorpg/module-status-effects';
import { bossDefs, fieldBosses } from './boss-content.js';
import { FIELD_BOSS_TRIGGER, FieldBosses } from './field-boss.js';
import { KIND_RESISTANCES, mapRules, mobDefs, spawners, STATES } from './content.js';
import { MobSight } from './info.js';
import { announce, bossBar, bossShout, mobInfo } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { MobsService, type MobsState } from './mobs.js';
import { SAMPLE_MOBS, SAMPLE_SPAWNERS, SAMPLE_STRINGS } from './sample.js';
import { settingsSchema, type MobsSettings } from './settings.js';

export {
  Behaviours,
  BUILT_IN,
  type Behaviour,
  type Thinking,
  type Unregister,
} from './behaviours.js';
export {
  KIND_RESISTANCES,
  MOB_TYPES,
  mapRules,
  mobDefs,
  spawners,
  STATES,
  type BuiltInState,
  type MapRule,
  type MobDef,
  type PoolEntry,
  type SpawnerRow,
} from './content.js';
export {
  bossDefs,
  fieldBosses,
  type BossDef,
  type BossEffect,
  type BossPhase,
  type FieldBossRow,
} from './boss-content.js';
export { type BossRun } from './boss.js';
export { FIELD_BOSS_TRIGGER, FieldBosses } from './field-boss.js';
export { announce, bossBar, bossShout, MOB_RANKS, mobInfo, type MobRank } from './messages.js';
export { MobsService, type Intent, type Mob, type MobsState, type SpawnOptions } from './mobs.js';
export { settingsSchema as mobsSettingsSchema } from './settings.js';
export { facingOf, lineClear, steer, type Point } from './steer.js';

export type MobsApi = MobsService;

interface Runtime {
  service: MobsService;
  settings: MobsSettings;
  sight: MobSight;
  fieldBosses: FieldBosses;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const service = new MobsService(ctx, () => created.settings);
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service,
      sight: new MobSight(ctx, service),
      fieldBosses: new FieldBosses(ctx, service),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const STRINGS: Record<string, string> = {
  ...Object.fromEntries(STATES.map((s) => [`mobs.state.${s}`, s[0]!.toUpperCase() + s.slice(1)])),
  // A monster's name tag on screen (B5.9b).
  'mobs.tag': 'Lv.{level} {name}',
  // A boss's HP bar (B8.4).
  'mobs.boss.phase': 'Phase {phase} of {phases}',
  'mobs.boss.enrage': 'Enrage in {time}',
  'mobs.boss.enraged': 'Enraged',
  ...SAMPLE_STRINGS,
};

/** Up to this many monsters at once from a command or an effect. */
const MAX_AT_ONCE = 50;

export default defineModule<MobsApi, MobsState>({
  manifest: {
    id: 'mobs',
    version: '0.1.0',
    layer: 'gameplay',
    // Hot reload (design 2.26.5): respawn timers and the behaviour registry are handed over;
    // live monsters stay in the ECS and are taken on again at start.
    stateVersion: 1,
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0', movement: '^0.1.0' },
    // Without combat monsters only stand and wander; without skills they use basic attacks
    // only; status-effects gives them their immunities (Review D38). loot gives the kill's
    // EXP and drops (B5.7); without it monsters drop nothing.
    optional: {
      combat: '^0.1.0',
      skills: '^0.1.0',
      'status-effects': '^0.1.0',
      loot: '^0.1.0',
      // Aggressive monsters look at npcs' guards and escorts as they look at players (B7.1b).
      npcs: '^0.1.0',
    },
    tables: TABLES,
  },

  register(ctx) {
    const { service, sight, fieldBosses: windows } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(mobDefs);
    ctx.content.register(spawners);
    ctx.content.register(mapRules);
    ctx.content.register(bossDefs);
    ctx.content.register(fieldBosses);
    ctx.strings.register(STRINGS);

    // Publish checks (design 2.24.5): every name a monster or a spawner uses exists.
    ctx.content.addValidator('mobs.references', (v) => {
      const stats = new Set(v.rows(statDefs).map((r) => r.key));
      const combat = ctx.modules.has('combat');
      const weapons = combat ? new Set(v.rows(weaponTypes).map((r) => r.key)) : undefined;
      const kinds = new Set<string>(KIND_RESISTANCES);
      const resists = combat
        ? new Set([...kinds, ...v.rows(elements).map((r) => r.key)])
        : undefined;
      const skills = ctx.modules.has('skills')
        ? new Set(v.rows(skillDefs).map((r) => r.id))
        : undefined;
      const statusKeys = ctx.modules.has('status-effects')
        ? new Set<string>([...CATEGORIES, ...v.rows(statusDefs).map((r) => r.key)])
        : undefined;
      const tables = ctx.modules.has('loot')
        ? new Set(v.rows(lootTables).map((r) => r.key))
        : undefined;
      const states = new Set<string>(STATES);
      const bossRows = new Set(v.rows(bossDefs).map((b) => b.mob));
      const mobs = new Set<number>();
      for (const r of v.rows(mobDefs)) {
        const key = String(r.id);
        mobs.add(r.id);
        for (const s of r.stats) {
          if (!stats.has(s.stat)) v.error(`stats: ${s.stat} is not a stat`, key, mobDefs.id);
        }
        if (!combat) v.warning('combat is not enabled: the monster cannot fight', key, mobDefs.id);
        if (r.weapon && weapons && !weapons.has(r.weapon)) {
          v.error(`weapon ${r.weapon} is not a weapon type`, key, mobDefs.id);
        }
        for (const res of r.resistances) {
          if (resists && !resists.has(res.key)) {
            v.error(
              `resistances: ${res.key} is not an element, physical or magic`,
              key,
              mobDefs.id,
            );
          }
        }
        if (r.skills.length > 0 && !skills) {
          v.warning('skills is not enabled: the monster uses basic attacks only', key, mobDefs.id);
        }
        for (const e of r.skills) {
          if (skills && !skills.has(e.skill)) {
            v.error(`skills: ${e.skill} is not a skill`, key, mobDefs.id);
          }
        }
        if (r.immunities.length > 0 && !statusKeys) {
          v.warning('status-effects is not enabled: immunities do nothing', key, mobDefs.id);
        }
        for (const i of r.immunities) {
          if (statusKeys && !statusKeys.has(i)) {
            v.error(`immunities: ${i} is not a status or a status category`, key, mobDefs.id);
          }
        }
        if (r.loot_table && !tables) {
          v.warning('loot is not enabled: the monster drops nothing', key, mobDefs.id);
        } else if (r.loot_table && !tables?.has(r.loot_table)) {
          v.error(`loot_table: ${r.loot_table} is not a loot table`, key, mobDefs.id);
        }
        for (const [state, names] of Object.entries(r.behaviours)) {
          // A state of its own is fine only if a listed behaviour enters it.
          if (!states.has(state) && !service.behaviours.has(state)) {
            v.warning(
              `behaviours: ${state} is not a built-in state; only a behaviour that enters it uses this list`,
              key,
              mobDefs.id,
            );
          }
          for (const name of names) {
            if (!service.behaviours.has(name)) {
              v.error(`behaviours: ${name} (state ${state}) is not a behaviour`, key, mobDefs.id);
            }
          }
        }
      }
      const mapRows = new Map(v.rows(maps).map((m) => [m.id, m]));
      const regionRows = new Map(v.rows(regions).map((r) => [r.id, r]));
      for (const s of v.rows(spawners)) {
        const key = String(s.id);
        const map = mapRows.get(s.map);
        if (!map) v.error(`map ${s.map} does not exist`, key, spawners.id);
        if (!mobs.has(s.mob)) v.error(`mob ${s.mob} is not a monster`, key, spawners.id);
        if (s.region > 0 && regionRows.get(s.region)?.map !== s.map) {
          v.error(`region ${s.region} is not a region of map ${s.map}`, key, spawners.id);
        }
        if (map && s.region === 0) {
          const w = map.width * map.tile_size;
          const h = map.height * map.tile_size;
          if (s.x + s.width > w || s.y + s.height > h) {
            v.error('the area is outside the map', key, spawners.id);
          }
        }
        if (s.spawn_if !== null) {
          for (const issue of ctx.conditions.validate(s.spawn_if)) {
            v.error(`spawn_if: ${issue.message}`, key, spawners.id);
          }
        }
      }
      for (const r of v.rows(mapRules)) {
        if (!mapRows.has(r.map)) v.error(`map ${r.map} does not exist`, String(r.map), mapRules.id);
      }

      // Bosses (B8.4): the monster, its adds and effects exist, and the pool's phases fit.
      const defs = new Map(v.rows(mobDefs).map((r) => [r.id, r]));
      for (const b of v.rows(bossDefs)) {
        const key = String(b.mob);
        const def = defs.get(b.mob);
        if (!def) {
          v.error(`mob ${b.mob} is not a monster`, key, bossDefs.id);
          continue;
        }
        if (!def.boss) v.warning('the monster is not flagged as a boss', key, bossDefs.id);
        for (const e of def.skills) {
          if (e.phase > b.phases.length) {
            v.warning(
              `skill ${e.skill} is for phase ${e.phase}, which this boss lacks`,
              key,
              bossDefs.id,
            );
          }
        }
        const lists = [
          ...b.phases.map((p) => p.effects),
          ...(b.enrage ? [b.enrage.effects] : []),
          b.helper_effects,
        ];
        for (const list of lists) {
          for (const issue of ctx.effects.validateEffects(list)) {
            v.error(`effects: ${issue.message}`, key, bossDefs.id);
          }
        }
        const called = [
          ...b.phases.flatMap((p) => p.adds.map((a) => a.mob)),
          ...b.phases.flatMap((p) => (p.wave ? [p.wave.mob] : [])),
        ];
        for (const id of called) {
          if (!defs.has(id)) v.error(`add ${id} is not a monster`, key, bossDefs.id);
        }
      }
      for (const f of v.rows(fieldBosses)) {
        const key = String(f.id);
        const map = mapRows.get(f.map);
        if (!defs.has(f.mob)) v.error(`mob ${f.mob} is not a monster`, key, fieldBosses.id);
        if (!map) v.error(`map ${f.map} does not exist`, key, fieldBosses.id);
        for (const spot of f.spots) {
          if (
            map &&
            (spot.x >= map.width * map.tile_size || spot.y >= map.height * map.tile_size)
          ) {
            v.error(`spot ${spot.x},${spot.y} is outside the map`, key, fieldBosses.id);
          }
        }
        if (defs.has(f.mob) && !bossRows.has(f.mob)) {
          v.warning(
            'the monster has no boss row: it fights as a plain monster',
            key,
            fieldBosses.id,
          );
        }
      }
    });

    // A monster spawn effect (design 2.19.3): skills, items, events and bosses (adds) list it.
    ctx.effects.registerEffect({
      type: 'mobs.spawn',
      description: 'Spawns monsters near the target (or the source)',
      params: z.object({
        mob: z.number().int().positive(),
        count: z.number().int().positive().max(MAX_AT_ONCE).default(1),
        /** Pixels around the spot they may appear. */
        spread: z.number().nonnegative().max(512).default(32),
      }),
      apply: (e, p) => {
        const who = e.target ?? e.source;
        if (who === null) return;
        service.spawnAround(who, p.mob, p.count ?? 1, p.spread ?? 32);
      },
    });

    // GM and event commands (design 2.9.3, 2.11.4: "Spawn mob", World group).
    ctx.commands.register({
      name: 'mobs.spawn',
      description: 'Spawn monsters on a map, or where the event runs',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.mobs',
      params: z.object({
        mob: z.number().int().positive(),
        count: z.number().int().positive().max(MAX_AT_ONCE).default(1),
        /** A field map; an event's own map when left out. */
        map: z.number().int().positive().optional(),
        x: z.number().nonnegative().optional(),
        y: z.number().nonnegative().optional(),
      }),
      run: (p, caller) => {
        const world = ctx.modules.api<WorldApi>('core-world')!;
        const where = place(ctx, world, p, caller);
        if (typeof where === 'string') return where;
        let made = 0;
        for (let i = 0; i < (p.count ?? 1); i++) {
          if (service.spawn(where.spaceId, p.mob, where.at) !== undefined) made++;
        }
        return made === 0 ? `monster ${p.mob} does not exist` : `spawned ${made}`;
      },
    });
    ctx.commands.register({
      name: 'mobs.clear',
      description: 'Remove every monster on a field map; its spawners fill it again',
      permission: 'gm.mobs',
      params: z.object({ map: z.number().int().positive() }),
      run: ({ map }) => {
        const world = ctx.modules.api<WorldApi>('core-world')!;
        let space: string;
        try {
          space = world.field(map).id;
        } catch {
          return `map ${map} does not exist`;
        }
        const list = service.mobsIn(space);
        for (const e of list) service.despawn(e);
        return `removed ${list.length}`;
      },
    });

    ctx.events.on(standardEvents.entityKilled, (kill) =>
      service.died(kill.target, kill.spaceId, kill),
    );
    ctx.events.on(standardEvents.entityDamaged, ({ target, source }) => {
      service.damaged(target, source);
    });
    ctx.events.on(coreEvents.spaceDestroyed, ({ spaceId }) => service.spaceClosed(spaceId));
    ctx.events.on(coreEvents.contentActivated, () => service.contentActivated());

    // The HP of a monster as a condition (opening gap 3: "an NPC's HP as a condition"): some
    // living monster of this kind on the map is within the percent range. The map is the
    // caller's own, or the one the entity stands on.
    ctx.conditions.register({
      name: 'mobs.hp',
      description: 'A living monster of this kind on the map has HP within a percent range',
      params: z.object({
        mob: z.number().int().positive(),
        min_percent: z.number().min(0).max(100).default(0),
        max_percent: z.number().min(0).max(100).default(100),
      }),
      check: (entity, p, context) => {
        const world = ctx.modules.api<WorldApi>('core-world')!;
        const spaceId =
          context.spaceId ?? (entity === null ? undefined : world.spaceOf(entity)?.id);
        const combat = ctx.modules.api<CombatApi>('combat');
        if (!spaceId || !combat) return false;
        const min = p.min_percent ?? 0;
        const max = p.max_percent ?? 100;
        return service.mobsIn(spaceId).some((e) => {
          const m = service.mobOf(e);
          const h = combat.health(e);
          if (!m || m.mob !== p.mob || m.deadAt !== null || !h || h.dead) return false;
          const percent = (h.hp * 100) / h.max;
          return percent >= min && percent <= max;
        });
      },
    });

    // Field bosses come on their windows; a schedule (live events, a GM) can bring one now.
    ctx.scheduler.addSystem({
      name: 'mobs.field-bosses',
      phase: 'simulate',
      order: 12,
      run: () => windows.sweep(),
    });
    ctx.triggers.on(FIELD_BOSS_TRIGGER, (payload) => {
      const id = Number(payload.id);
      if (!windows.force(id)) ctx.log.warn('a field boss was not brought', { id });
    });

    // Which monster each entity is, to the clients that see it (B5.9b): after movement's
    // snapshot (order 0) and paperdoll's looks (10), so it comes with the first sight.
    ctx.protocol.register(mobInfo);
    ctx.protocol.register(bossBar);
    ctx.protocol.register(bossShout);
    ctx.protocol.register(announce);
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => sight.forget(connectionId));
    ctx.scheduler.addSystem({
      name: 'mobs.info',
      phase: 'replicate',
      order: 11,
      run: () => sight.replicate(),
    });

    // Decisions on the AI tick, shed first under overload (design 2.26.3); walking, attacks,
    // touches and spawners on every tick. A map with no players does neither (2.24.5).
    ctx.scheduler.addSystem({
      name: 'mobs.think',
      phase: 'simulate',
      order: 10,
      spaceKinds: [MAP_SPACE],
      shed: 'ai',
      run: (tick, space) => {
        if (space) service.think(tick, space, ctx.scheduler.tickRate);
      },
    });
    ctx.scheduler.addSystem({
      name: 'mobs.step',
      phase: 'simulate',
      order: 11,
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.step(tick, space, ctx.scheduler.tickRate);
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),

  /**
   * A new game gets the sample monsters and where they stand on the starter map (drawn on
   * the character rig, so they need no other art), unless the game wrote its own.
   */
  async seed(ctx) {
    const author = { author: 'seed' };
    if ((await ctx.content.drafts(mobDefs)).length > 0) return;
    for (const mob of SAMPLE_MOBS) {
      await ctx.content.saveDraft(mobDefs, mobDefs.schema.parse(mob), author);
    }
    for (const spawner of SAMPLE_SPAWNERS) {
      await ctx.content.saveDraft(spawners, spawners.schema.parse(spawner), author);
    }
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    runtime.service.adopt();
    await runtime.fieldBosses.load();
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    if (!ctx.modules.has('combat')) {
      ctx.log.warn('combat is not enabled: monsters stand and wander but cannot fight');
    }
  },
});

/** Where a spawn command puts monsters: a field map's point, or the event's own spot. */
function place(
  ctx: ModuleContext,
  world: WorldApi,
  p: { map?: number | undefined; x?: number | undefined; y?: number | undefined },
  caller: Caller,
): { spaceId: string; at: { x: number; y: number } } | string {
  let spaceId: string | undefined;
  let at: { x: number; y: number } | undefined;
  if (p.map !== undefined) {
    try {
      spaceId = world.field(p.map).id;
    } catch {
      return `map ${p.map} does not exist`;
    }
  } else if (caller.script?.spaceId) {
    spaceId = caller.script.spaceId;
    const entity = caller.script.entity;
    const there = entity === null ? undefined : world.position(entity);
    if (there) at = { x: there.x, y: there.y };
  }
  if (spaceId === undefined) return 'say which map';
  const inst = world.instance(spaceId);
  if (!inst) return 'that map is not open';
  if (p.x !== undefined || p.y !== undefined) at = { x: p.x ?? 0, y: p.y ?? 0 };
  at ??= { x: inst.grid.pixelWidth / 2, y: inst.grid.pixelHeight / 2 };
  if (at.x >= inst.grid.pixelWidth || at.y >= inst.grid.pixelHeight)
    return 'that point is off the map';
  ctx.log.debug('spawn command', { spaceId, at });
  return { spaceId, at };
}
