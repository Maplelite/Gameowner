import {
  c,
  coreEvents,
  defineMessage,
  defineModule,
  parseMobLook,
  standardEvents,
  z,
  type EntityId,
  type ModuleContext,
} from '@mmorpg/sdk';
import { statDefs } from '@mmorpg/module-characters';
import { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import { MAP_SPACE } from '@mmorpg/module-core-world';
import { skillDefs } from '@mmorpg/module-skills';
import { KINDS, summonDefs } from './content.js';
import { SummonSight } from './info.js';
import { summonInfo } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { settingsSchema, type SummonsSettings } from './settings.js';
import { MAX_AT_ONCE, SummonsService, type SummonRefusal } from './summons.js';

export {
  KINDS,
  summonDefs,
  TARGET_RULES,
  type PoolEntry,
  type SummonDef,
  type SummonKind,
} from './content.js';
export {
  facingOf,
  keyOf,
  MAX_AT_ONCE,
  summonEnded,
  SummonsService,
  type EndReason,
  type Intent,
  type Point,
  type Summon,
  type SummonEnded,
  type SummonOptions,
  type SummonRefusal,
  type SummonResult,
} from './summons.js';
export { settingsSchema as summonsSettingsSchema } from './settings.js';
export { summonInfo } from './messages.js';

export type SummonsApi = SummonsService;

interface Runtime {
  service: SummonsService;
  settings: SummonsSettings;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new SummonsService(ctx, () => created.settings),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * A summoning effect the server refused after the cast paid (the map is full, say): a
 * string key (`summons.error.*`) for the owner's client to show.
 */
export const summonRefused = defineMessage(
  'summons.refused',
  c.object({ summon: c.u32, messageKey: c.string }),
  { direction: 'server' },
);

const ERRORS: Record<SummonRefusal, string> = {
  not_on_map: 'You can only summon on a map.',
  not_a_combatant: 'That cannot summon.',
  dead: 'You cannot summon while dead.',
  unknown_summon: 'That summon does not exist.',
  map_full: 'This map has too many summons.',
  no_owner: 'A summon on its own cannot summon.',
};

const STRINGS: Record<string, string> = {
  ...Object.fromEntries(KINDS.map((k) => [`summons.kind.${k}`, k[0]!.toUpperCase() + k.slice(1)])),
  // A summon's name tag on screen (B5.9b).
  'summons.tag': 'Lv.{level} {name}',
  ...Object.fromEntries(Object.entries(ERRORS).map(([k, v]) => [`summons.error.${k}`, v])),
};

/** A point from effect data (skills' picked spot), when it is one. */
const pointOf = (v: unknown): { x: number; y: number } | undefined => {
  const p = v as { x?: unknown; y?: unknown } | undefined;
  return typeof p?.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x + p.y)
    ? { x: p.x, y: p.y }
    : undefined;
};

/** The effect a skill, an item or an event lists to summon (design 9.4 "Spawn: summon"). */
const SUMMON_EFFECT = 'summons.summon';

export default defineModule<SummonsApi>({
  manifest: {
    id: 'summons',
    version: '0.1.0',
    layer: 'gameplay',
    // characters for stats and relations, core-world for maps and positions, movement for
    // walking (Review D39); status-effects only clears a summon's statuses as it ends.
    requires: {
      characters: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      skills: '^0.1.0',
    },
    optional: { 'status-effects': '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(summonDefs);
    ctx.strings.register(STRINGS);
    ctx.protocol.register(summonRefused);

    // Publish checks (design 9.11): every name a summon uses exists, and every summoning
    // effect names a summon.
    ctx.content.addValidator('summons.references', (v) => {
      const stats = new Set(v.rows(statDefs).map((r) => r.key));
      const weapons = new Set(v.rows(weaponTypes).map((r) => r.key));
      const skillRows = v.rows(skillDefs);
      const skills = new Set(skillRows.map((r) => r.id));
      const summons = new Set<number>();
      for (const r of v.rows(summonDefs)) {
        const key = String(r.id);
        summons.add(r.id);
        for (const s of [...r.inherit_stats, ...r.stats.map((x) => x.stat)]) {
          if (!stats.has(s)) v.error(`${s} is not a stat`, key, summonDefs.id);
        }
        if (r.weapon && !weapons.has(r.weapon)) {
          v.error(`weapon ${r.weapon} is not a weapon type`, key, summonDefs.id);
        }
        // Its look is written as a monster's (B5.9b).
        const look = parseMobLook(r.sprite);
        if ('error' in look) v.error(`sprite: ${look.error}`, key, summonDefs.id);
        for (const e of r.skills) {
          if (!skills.has(e.skill))
            v.error(`skills: ${e.skill} is not a skill`, key, summonDefs.id);
        }
      }
      for (const skill of skillRows) {
        for (const e of skill.effects) {
          if (e.type !== SUMMON_EFFECT) continue;
          const id = (e.params as { summon?: unknown }).summon;
          // A level column (`@column`): every level's value must name a summon too (skills
          // checks that the column is there).
          const ids =
            typeof id === 'number'
              ? [id]
              : typeof id === 'string' && id.startsWith('@')
                ? skill.levels.map((l) => l[id.slice(1)])
                : [];
          for (const n of new Set(ids)) {
            if (n === undefined || summons.has(n)) continue;
            v.error(`${SUMMON_EFFECT}: summon ${n} does not exist`, String(skill.id), skillDefs.id);
          }
        }
      }
    });

    // Tells the owner's client why a summoning effect made nothing (its cost is paid).
    const refused = (owner: EntityId, summon: number, reason: SummonRefusal) => {
      ctx.log.debug('summon refused', { summon, reason });
      const conn = ctx.connections.list().find((x) => x.view?.entity === owner);
      conn?.send(summonRefused, { summon, messageKey: `summons.error.${reason}` });
    };

    // The spawn effect (design 9.4, 2.19.3): a skill lists it with `self` targeting, an
    // item or an event on its user. The caster is the owner; a skill's level columns can
    // feed its count and levels (`@column`). From a skill, its level-0 skill entries cast
    // at the skill's level, and a ground spot the player picked (`skills.cast-at`, within
    // the skill's range) is where it goes.
    ctx.effects.registerEffect({
      type: SUMMON_EFFECT,
      description: 'Summons a turret, follower or decoy for the source',
      params: z.object({
        summon: z.number().int().positive(),
        count: z.number().int().positive().max(MAX_AT_ONCE).default(1),
        /** Its combat level; its owner's when left out. */
        level: z.number().int().positive().max(1000).optional(),
        /** The level its level-0 skill entries cast at; the summoning skill's when left out. */
        skill_level: z.number().int().positive().max(1000).optional(),
        /** Pixels in front of the owner where it appears. */
        distance: z.number().nonnegative().max(256).default(32),
      }),
      apply: (e, p) => {
        const owner = e.source ?? e.target;
        if (owner === null) return;
        const cast = Number(e.data?.level);
        const skillLevel = p.skill_level ?? (cast > 0 ? cast : 1);
        const at = pointOf(e.data?.at);
        const r = service.summon(owner, p.summon, {
          count: p.count ?? 1,
          distance: p.distance ?? 32,
          skillLevel,
          ...(p.level === undefined ? {} : { level: p.level }),
          ...(at ? { at } : {}),
        });
        if (!r.ok) refused(owner, p.summon, r.reason);
      },
    });

    // GM and event commands (World group): summon for a character, or end its summons.
    ctx.commands.register({
      name: 'summons.spawn',
      description: 'Summon for a character that is on a map',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.summons',
      params: z.object({
        summon: z.number().int().positive(),
        character: z.number().int().positive(),
        count: z.number().int().positive().max(MAX_AT_ONCE).default(1),
      }),
      run: (p) => {
        const owner = ctx.modules.api<CombatApi>('combat')!.entityOf(p.character);
        if (owner === undefined) return `character ${p.character} is not on a map`;
        const r = service.summon(owner, p.summon, { count: p.count ?? 1 });
        return r.ok ? `summoned ${r.entities.length}` : r.reason;
      },
    });
    ctx.commands.register({
      name: 'summons.clear',
      description: 'End every summon of a character',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.summons',
      params: z.object({ character: z.number().int().positive() }),
      run: ({ character }) => {
        const owner = ctx.modules.api<CombatApi>('combat')!.entityOf(character);
        if (owner === undefined) return `character ${character} is not on a map`;
        return `removed ${service.dismissAll(owner)}`;
      },
    });

    // Cleanup (the done-when): logout after the combat-logout linger (a resumed session
    // keeps its summons), owner death now, and a map change on the next tick (`step` sees
    // the owner on another map; core-world's refresh moves every entity, so nothing is
    // removed while it runs).
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.ownerLeft(characterId),
    );
    ctx.events.on(standardEvents.entityKilled, ({ target }) => service.killed(target));
    ctx.events.on(coreEvents.spaceDestroyed, () => service.spaceClosed());

    // Which summon each entity is, to the clients that see it (B5.9b), after movement's
    // snapshot (order 0) and paperdoll's looks (10).
    const sight = new SummonSight(ctx, service);
    ctx.protocol.register(summonInfo);
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => sight.forget(connectionId));
    ctx.scheduler.addSystem({
      name: 'summons.info',
      phase: 'replicate',
      order: 11,
      run: () => sight.replicate(),
    });

    // What ends summons, walking, attacks and taunts on every tick; decisions on the AI
    // tick, shed first under overload (design 2.26.3). The same on every map space: fields,
    // instances, test plays and battlefields.
    ctx.scheduler.addSystem({
      name: 'summons.step',
      phase: 'simulate',
      order: 12,
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.step(tick, space);
      },
    });
    ctx.scheduler.addSystem({
      name: 'summons.think',
      phase: 'simulate',
      order: 13,
      spaceKinds: [MAP_SPACE],
      shed: 'ai',
      run: (tick, space) => {
        if (space) service.think(tick, space, ctx.scheduler.tickRate);
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    runtime.service.adopt();
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
  },
});
