import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { maps, portals, type WorldApi } from '@mmorpg/module-core-world';
import { itemDefs } from '@mmorpg/module-items';
import { mobDefs } from '@mmorpg/module-mobs';
import { dungeonDefs } from './content.js';
import { chestMessage, fogMessage, statusMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { DungeonsService, type Run } from './service.js';
import { settingsSchema, type DungeonsSettings } from './settings.js';
import { DUNGEON_STRINGS } from './strings.js';

export {
  chest as dungeonChest,
  dungeonDefs,
  entryLimit as dungeonEntryLimit,
  LIMIT_COUNTS,
  LIMIT_PERIODS,
  type ChestRow,
  type DungeonRow,
  type EntryLimitRow,
} from './content.js';
export * from './messages.js';
export {
  DungeonsService,
  type Chest,
  type Fog,
  type Member,
  type Refusal,
  type Run,
} from './service.js';
export { settingsSchema as dungeonsSettingsSchema } from './settings.js';
export { DUNGEON_STRINGS } from './strings.js';

export type DungeonsApi = DungeonsService;

interface Runtime {
  service: DungeonsService;
  settings: DungeonsSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: undefined as never,
      undo: [],
    };
    created.service = new DungeonsService(ctx, () => created.settings);
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** The command a script runs from inside a copy: the run its map space belongs to. */
function runOf(service: DungeonsService, caller: Caller): Run {
  const spaceId = caller.script?.spaceId;
  const run = spaceId ? service.runOf(spaceId) : undefined;
  if (!run) throw new Error('this map is not a running dungeon');
  return run;
}

const CONTEXTS = ['script'] as const;
const counterKey = z.string().min(1).max(32);

export default defineModule<DungeonsApi>({
  manifest: {
    id: 'dungeons',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0', characters: '^0.1.0' },
    // mobs: counting monsters and the boss that clears a run; items and inventory: the chest.
    optional: { mobs: '^0.1.0', items: '^0.1.0', inventory: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(dungeonDefs);
    ctx.strings.register(DUNGEON_STRINGS);
    ctx.protocol.register(statusMessage);
    ctx.protocol.register(chestMessage);
    ctx.protocol.register(fogMessage);

    // Publish checks (design 2.23): the template is an instance map with a way in and a way
    // out, and everything the dungeon names exists.
    ctx.content.addValidator('dungeons.references', (v) => {
      const mapRows = new Map(v.rows(maps).map((m) => [m.id, m]));
      const doors = new Set(v.rows(portals).map((p) => p.target_map));
      const mobs = ctx.modules.has('mobs') ? new Set(v.rows(mobDefs).map((m) => m.id)) : undefined;
      const items = ctx.modules.has('items')
        ? new Set(v.rows(itemDefs).map((i) => i.id))
        : undefined;
      const characters = ctx.modules.api<CharactersApi>('characters');
      const partyKind = characters?.groups.kinds().includes('party') ?? false;
      for (const d of v.rows(dungeonDefs)) {
        const key = String(d.id);
        const map = mapRows.get(d.map);
        if (!map) {
          v.error(`map ${d.map} does not exist`, key, dungeonDefs.id);
        } else {
          if (map.kind !== 'instance') {
            v.error(`map ${d.map} must be an instance map (kind: instance)`, key, dungeonDefs.id);
          }
          if (!doors.has(d.map)) {
            v.warning(`no portal leads into map ${d.map}: nobody can enter`, key, dungeonDefs.id);
          }
          if (d.exit_map === 0 && map.return_map === null) {
            v.error(
              'no exit: set exit_map, or a return map on the template map',
              key,
              dungeonDefs.id,
            );
          }
        }
        if (d.exit_map > 0) {
          const exit = mapRows.get(d.exit_map);
          if (!exit) v.error(`exit map ${d.exit_map} does not exist`, key, dungeonDefs.id);
          else if (
            d.exit_x >= exit.width * exit.tile_size ||
            d.exit_y >= exit.height * exit.tile_size
          ) {
            v.error('the exit point is outside the exit map', key, dungeonDefs.id);
          }
        }
        if (d.boss > 0 && mobs && !mobs.has(d.boss)) {
          v.error(`boss ${d.boss} is not a monster`, key, dungeonDefs.id);
        }
        if (d.boss > 0 && !mobs) {
          v.warning('mobs is not enabled: the boss cannot clear the run', key, dungeonDefs.id);
        }
        for (const i of d.rewards.items) {
          if (items && !items.has(i.item)) {
            v.error(`reward item ${i.item} does not exist`, key, dungeonDefs.id);
          }
        }
        if (d.rewards.items.length > 0 && !ctx.modules.has('inventory')) {
          v.warning('inventory is not enabled: the chest items are not given', key, dungeonDefs.id);
        }
        for (const issue of ctx.effects.validateEffects(d.rewards.effects)) {
          v.error(`rewards: ${issue.message}`, key, dungeonDefs.id);
        }
        if (d.entry_if) {
          for (const issue of ctx.conditions.validate(d.entry_if)) {
            v.error(`entry_if: ${issue.message}`, key, dungeonDefs.id);
          }
        }
        if (d.party_required && !partyKind) {
          v.error('a party is required but no module provides parties', key, dungeonDefs.id);
        } else if (d.max_party > 1 && !partyKind) {
          v.warning('no parties: only a lone player can enter', key, dungeonDefs.id);
        }
      }
    });

    // Instance counters and counting monsters, for events (opening gap 3). They are kernel
    // commands marked for scripts, so events need not know this module.
    ctx.commands.register({
      name: 'dungeons.counter-set',
      description: 'Sets an instance counter of the dungeon run this event is in',
      contexts: [...CONTEXTS],
      params: z.object({ key: counterKey, value: z.number().int().default(0) }),
      run: (p, caller) => {
        const run = runOf(service, caller);
        return `${p.key} = ${service.setCounter(run, p.key, p.value ?? 0)}`;
      },
    });
    ctx.commands.register({
      name: 'dungeons.counter-add',
      description: 'Adds to an instance counter of the dungeon run this event is in',
      contexts: [...CONTEXTS],
      params: z.object({ key: counterKey, amount: z.number().int().default(1) }),
      run: (p, caller) => {
        const run = runOf(service, caller);
        const value = service.setCounter(run, p.key, service.counter(run, p.key) + (p.amount ?? 1));
        return `${p.key} = ${value}`;
      },
    });
    ctx.commands.register({
      name: 'dungeons.count-mobs',
      description:
        'Counts the living monsters in a region of the dungeon map (0: the whole map; mob 0: any kind) into a counter',
      contexts: [...CONTEXTS],
      params: z.object({
        key: counterKey,
        region: z.number().int().min(0).max(65535).default(0),
        mob: z.number().int().nonnegative().default(0),
      }),
      run: (p, caller) => {
        const run = runOf(service, caller);
        const n = service.countMobs(run, p.region ?? 0, p.mob ?? 0);
        service.setCounter(run, p.key, n);
        return `${p.key} = ${n}`;
      },
    });
    ctx.commands.register({
      name: 'dungeons.clear',
      description: 'Clears the dungeon run this event is in (a puzzle solved): the chests are paid',
      contexts: [...CONTEXTS],
      params: z.object({}),
      run: async (_p, caller) => {
        await service.clear(runOf(service, caller));
      },
    });
    ctx.commands.register({
      name: 'dungeons.fail',
      description: 'Ends the dungeon run this event is in as failed: everyone is sent out',
      contexts: [...CONTEXTS],
      params: z.object({}),
      run: (_p, caller) => {
        service.end(runOf(service, caller), 'failed');
      },
    });
    ctx.commands.register({
      name: 'dungeons.set-fog',
      description:
        "Changes the fog of the dungeon copy for everyone in it (an empty colour puts the map's own back)",
      contexts: [...CONTEXTS],
      params: z.object({
        color: z.union([z.literal(''), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).default(''),
        density: z.number().min(0).max(4).default(0.5),
        ground: z.number().min(0).max(1).default(0),
        fade_ms: z.number().int().min(0).max(60_000).default(1000),
      }),
      run: (p, caller) => {
        service.setFog(runOf(service, caller), {
          color: p.color ?? '',
          density: p.density ?? 0.5,
          ground: p.ground ?? 0,
          fadeMs: p.fade_ms ?? 1000,
        });
      },
    });
    ctx.conditions.register({
      name: 'dungeons.counter',
      description: 'An instance counter of the dungeon run the player is in is in a range',
      params: z.object({
        key: counterKey,
        min: z.number().int().default(0),
        max: z.number().int().nullable().default(null),
      }),
      check: (entity, p, context) => {
        const world = ctx.modules.api<WorldApi>('core-world')!;
        const spaceId =
          context.spaceId ?? (entity === null ? undefined : world.spaceOf(entity)?.id);
        const run = spaceId ? service.runOf(spaceId) : undefined;
        if (!run) return false;
        const n = service.counter(run, p.key);
        return n >= (p.min ?? 0) && (p.max === null || p.max === undefined || n <= p.max);
      },
    });

    ctx.events.on(standardEvents.entityKilled, (kill) => service.killed(kill));
    ctx.events.on(standardEvents.mapChanged, (e) =>
      service.moved(e.characterId, e.fromSpaceId, e.toSpaceId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, (e) => service.left(e.characterId));
    // Returned, so the character purge waits for the delete and a failed one keeps the character
    // for the next try (B3.2b), as every module's purge does (factions had the same slip).
    ctx.events.on(standardEvents.characterPurged, (e) => service.purge(e.characterId));
    // A copy's space may be destroyed by something else (a forced close elsewhere).
    ctx.events.on(coreEvents.spaceDestroyed, ({ spaceId }) => {
      const run = service.runOf(spaceId);
      if (run) service.end(run, 'failed');
    });

    ctx.scheduler.addSystem({
      name: 'dungeons.sweep',
      phase: 'simulate',
      order: 20,
      run: () => service.sweep(),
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
    await runtime.service.markLost();
    const world = ctx.modules.api<WorldApi>('core-world')!;
    runtime.undo.push(
      // A portal into a dungeon map goes to a copy; a character saved inside one goes back
      // into it, or out when the copy is gone.
      world.addPortalRoute('dungeons', (call) => runtime.service.route(call)),
      world.addEntryRoute('dungeons', (id, mapId, at) => runtime.service.entryRoute(id, mapId, at)),
    );
    // The dead of a copy wake at its entry hall, the map's own spawn point (owner: "dying puts
    // you back at the entry hall while the hour runs").
    const deaths = ctx.modules.api<CharactersApi>('characters')!.deaths;
    runtime.undo.push(
      deaths.rules.register('dungeons', (death) =>
        runtime.service.runOf(death.spaceId) ? 'spawn' : undefined,
      ),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
    runtime.service.closeAll();
  },
});
