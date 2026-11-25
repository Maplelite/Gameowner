import { coreEvents, defineModule, ref, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { characterIdOf, type CharactersApi } from '@mmorpg/module-characters';
import { maps, portals, type WorldApi } from '@mmorpg/module-core-world';
import { factionDefs, factionMarks, SHARED } from './content.js';
import { FactionFailure } from './errors.js';
import { sidesMessage, tagMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { FactionService, type FactionsState } from './service.js';
import { settingsSchema, type FactionSettings } from './settings.js';
import { FACTION_STRINGS } from './strings.js';

export { factionDefs, factionMarks, SHARED } from './content.js';
export type { FactionMark, FactionRow } from './content.js';
export { ERROR_STRINGS, FACTION_ERRORS, FactionFailure, type FactionError } from './errors.js';
export * from './messages.js';
export { FactionService, type Chosen, type FactionsState } from './service.js';
export { settingsSchema as factionSettingsSchema } from './settings.js';
export type { FactionSettings } from './settings.js';
export { FACTION_STRINGS } from './strings.js';

export type FactionsApi = FactionService;

interface Runtime {
  service: FactionService;
  settings: FactionSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new FactionService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * factions (design 2.13, 11; owner: faction-separation, W1 to W7): the sides (Aurenhold and
 * Solmara in the sample game), a character's side set once by the `faction.choose` event
 * command, maps and portals marked by side (a kingdom's maps refuse the other side, shared
 * land takes both), the capital as the place return scrolls and respawn go to, chat and
 * party invites kept within a side except in shared land (mail and trade never cross),
 * the `factions.side` and `factions.chosen` conditions for quests, shops and NPCs, the
 * `faction` group, and the side on the name tag. pvp (B8.2) reads the side later.
 */
export default defineModule<FactionsApi, FactionsState>({
  manifest: {
    id: 'factions',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    tables: TABLES,
    // A hot reload hands over who is in the world and where.
    stateVersion: 1,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(FACTION_STRINGS);
    ctx.protocol.register(sidesMessage);
    ctx.protocol.register(tagMessage);
    ctx.content.register(factionDefs);
    ctx.content.register(factionMarks);

    // Sides have capitals that exist; marks name real maps, portals and sides.
    ctx.content.addValidator('factions.checks', (v) => {
      const sides = new Set(v.rows(factionDefs).map((d) => d.id));
      const mapIds = new Set(v.rows(maps).map((m) => m.id));
      const portalIds = new Set(v.rows(portals).map((p) => p.id));
      for (const d of v.rows(factionDefs)) {
        if (d.capital_map !== null && !mapIds.has(d.capital_map)) {
          v.error(`unknown capital map ${d.capital_map}`, String(d.id));
        }
      }
      const seen = new Map<string, number>();
      for (const m of v.rows(factionMarks)) {
        const key = String(m.id);
        if (m.side !== SHARED && !sides.has(m.side)) v.error(`unknown side ${m.side}`, key);
        if (m.kind === 'map' && !mapIds.has(m.target)) v.error(`unknown map ${m.target}`, key);
        if (m.kind === 'portal' && !portalIds.has(m.target)) {
          v.error(`unknown portal ${m.target}`, key);
        }
        const place = `${m.kind}:${m.target}`;
        const other = seen.get(place);
        if (other !== undefined) v.error(`the same ${m.kind} is marked in mark ${other}`, key);
        seen.set(place, m.id);
      }
    });

    // Conditions for quests, shops, NPCs, portals and events (design 2.19.2).
    const who = (entity: number | null, context?: { data?: Record<string, unknown> }) => {
      const id = characterIdOf(entity, context ?? {});
      if (id !== undefined) return id;
      return entity === null
        ? undefined
        : ctx.modules.api<WorldApi>('core-world')?.characterOf(entity);
    };
    ctx.conditions.register({
      name: 'factions.side',
      description: 'The character belongs to this side',
      params: z.object({ faction: z.number().int().positive() }),
      check: (entity, p, context) => {
        const id = who(entity, context);
        return id !== undefined && service.sideOf(id) === p.faction;
      },
    });
    ctx.conditions.register({
      name: 'factions.chosen',
      description: 'The character has chosen a side',
      params: z.object({}),
      check: (entity, _p, context) => {
        const id = who(entity, context);
        return id !== undefined && service.sideOf(id) !== null;
      },
    });

    // The choice, an event command (opening.md FQ-06): the player's own character in an
    // event, or the named one from the console.
    ctx.commands.register({
      name: 'faction.choose',
      description: "Sets a character's side, once; in an event, the player's",
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.factions',
      params: z.object({
        faction: ref('factions.faction', z.number().int().positive()),
        character: z.number().int().positive().optional(),
      }),
      run: async ({ faction, character }, caller) => {
        const id = caller.kind === 'script' ? caller.script?.characterId : character;
        if (id === undefined || id === null) throw new Error('character is required');
        try {
          return service.describe(await service.choose(id, faction));
        } catch (err) {
          if (err instanceof FactionFailure) {
            throw new Error(ctx.strings.t(err.key, err.params), { cause: err });
          }
          throw err;
        }
      },
    });

    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity, mapId }) => {
      if (entity !== undefined) service.arrived(characterId, entity, mapId);
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ connectionId }) =>
      service.sendSides(connectionId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    // Returned, so the purge waits for the delete and a failed one keeps the character for the
    // next try (B3.2b), as every module's purge does.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purged(characterId));
    ctx.events.on(coreEvents.contentActivated, () => service.broadcastSides());
    // After movement's snapshot (order 0), so a tag arrives with the first sight of a body.
    ctx.scheduler.addSystem({
      name: 'factions.tags',
      phase: 'replicate',
      order: 20,
      run: () => service.replicate(),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    await service.load();

    const chars = ctx.modules.api<CharactersApi>('characters')!;
    const world = ctx.modules.api<WorldApi>('core-world')!;
    runtime.undo.push(
      chars.groups.register('faction', { of: (id) => service.groupOf(id) }),
      // Guards for the kinds the settings keep within a side; the others pass at once.
      chars.guards.register('factions', (from, to, kind) => service.allows(from, to, kind)),
      world.addEntryRule('factions', (_entity, portal, target, characterId) =>
        service.entryRefusal(characterId, portal, target),
      ),
      world.addReturnRule('factions', (_entity, spaceId, characterId) => {
        const mapId = world.instance(spaceId)?.mapId;
        return mapId === undefined ? undefined : service.capitalFor(characterId, mapId);
      }),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
  },
});
