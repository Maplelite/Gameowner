import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { disassembly, nodes, placements, professions, recipes } from './content.js';
import { CraftFailure } from './errors.js';
import {
  cancelMessage,
  closeMessage,
  craftMessage,
  disassembleMessage,
  doneMessage,
  levelsMessage,
  gatherMessage,
  nodesMessage,
  progressMessage,
  refreshMessage,
  refusedMessage,
  windowMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { CraftingService, REACH_CHECK_MS, type Done } from './service.js';
import { settingsSchema, type CraftingSettings } from './settings.js';
import { CRAFTING_STRINGS } from './strings.js';
import { checkReferences } from './validate.js';

export {
  disassembly as disassemblyTables,
  disassemblyResult,
  ingredient,
  nodes as gatheringNodes,
  PROFESSION_KINDS,
  placements as nodePlacements,
  pointsFor,
  professions as craftingProfessions,
  recipes as craftingRecipes,
} from './content.js';
export { ERROR_STRINGS, CraftFailure, type CraftError } from './errors.js';
export * from './messages.js';
export { CraftingService, REACH_CHECK_MS, type Done } from './service.js';
export { settingsSchema as craftingSettingsSchema } from './settings.js';
export { CRAFTING_STRINGS } from './strings.js';

export type CraftingApi = CraftingService;

interface Runtime {
  service: CraftingService;
  settings: CraftingSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new CraftingService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** The longest request id a client may send. */
const MAX_REQUEST = 64;

/**
 * crafting (design 2.14): professions with levels, recipes, gathering nodes placed on maps
 * and disassembly tables as content. A craft, a gather and a disassembly are each one
 * database transaction with a request id. An NPC with the `crafting` role opens its recipes
 * on `npc.interacted` (Review D7); an event opens them with the `crafting.open` command; a
 * player gathers by walking up to a node and using the context button.
 */
export default defineModule<CraftingApi>({
  manifest: {
    id: 'crafting',
    version: '0.1.0',
    layer: 'gameplay',
    requires: {
      items: '^0.1.0',
      inventory: '^0.1.0',
      characters: '^0.1.0',
      // Nodes stand on maps and a gatherer's range is measured there (Review D62).
      'core-world': '^0.1.0',
    },
    // The crafter's role (Review D44).
    optional: { npcs: '^0.1.0', loot: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    for (const def of [professions, recipes, nodes, placements, disassembly]) {
      ctx.content.register(def);
    }
    ctx.strings.register(CRAFTING_STRINGS);
    ctx.content.addValidator('crafting.references', (v) =>
      checkReferences(v, ctx.conditions, ctx.modules.has('npcs'), ctx.modules.has('loot')),
    );

    for (const m of [
      windowMessage,
      doneMessage,
      refusedMessage,
      progressMessage,
      nodesMessage,
      levelsMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    /** A client request: its id is the client's own, a refusal goes back with the truth. */
    const handle = <T extends { request: string }>(
      def: MessageDef<T>,
      run: (characterId: number, m: T) => Promise<Done>,
    ) => {
      ctx.protocol.register(def);
      ctx.protocol.on(def, (conn, m) => {
        const id = conn.session.characterId;
        if (id === null) return;
        if (m.request.length === 0 || m.request.length > MAX_REQUEST) {
          conn.reportViolation('crafting.request-id');
          return;
        }
        void service.request(id, m.request, () => run(id, m));
      });
    };
    handle(craftMessage, (id, m) => service.craft(id, `client:${m.request}`, m.recipe));
    handle(gatherMessage, (id, m) => service.gather(id, `client:${m.request}`, m.placement));
    handle(disassembleMessage, (id, m) =>
      service.disassemble(id, `client:${m.request}`, m.tab, m.slot),
    );
    const simple = (def: MessageDef<undefined>, run: (characterId: number) => void) => {
      ctx.protocol.register(def);
      ctx.protocol.on(def, (conn) => {
        const id = conn.session.characterId;
        if (id !== null) run(id);
      });
    };
    simple(cancelMessage as MessageDef<undefined>, (id) => service.cancel(id));
    simple(refreshMessage as MessageDef<undefined>, (id) => void service.send(id));
    simple(closeMessage as MessageDef<undefined>, (id) => service.close(id));

    // A crafter (Review D7): the player chose the `crafting` button of an NPC that offers it,
    // in range (npcs checked), and its recipes open at that NPC.
    ctx.events.on(
      standardEvents.npcInteracted,
      ({ characterId, role, params, spaceId, placementId }) => {
        if (role !== 'crafting') return;
        const npcs = ctx.modules.api<NpcsApi>('npcs');
        const npc = npcs
          ?.npcsIn(spaceId)
          .find((e) => String(npcs.npcOf(e)?.placement.id) === placementId);
        service.open(characterId, Number(params.profession) || 0, npc).catch((err: unknown) => {
          if (err instanceof CraftFailure) {
            for (const conn of ctx.connections.list()) {
              if (conn.session.characterId !== characterId) continue;
              conn.send(refusedMessage, {
                request: '',
                messageKey: err.key ?? `crafting.error.${err.code}`,
                params: [],
              });
            }
          } else ctx.log.error('crafting did not open', { characterId, err: String(err) });
        });
      },
    );
    // The nodes of a map are told on arriving (entering the world, a portal, a warp); work
    // and windows do not follow a player to another map.
    ctx.events.on(standardEvents.mapChanged, ({ characterId, toSpaceId, fromSpaceId }) => {
      if (fromSpaceId !== null) service.left(characterId);
      service.sendNodes(characterId, toSpaceId);
      void service.sendLevels(characterId).catch(() => {});
    });
    // Damage breaks a gather (opening A12): nothing is taken and the node stays full.
    ctx.events.on(standardEvents.entityDamaged, ({ target, amount }) => {
      if (amount > 0) service.damaged(target);
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      service.sendNodes(characterId);
      void service.sendLevels(characterId).catch(() => {});
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(coreEvents.contentActivated, () => {
      for (const conn of ctx.connections.list()) {
        const id = conn.session.characterId;
        if (id === null) continue;
        void service.send(id);
        void service.sendLevels(id).catch(() => {});
        service.sendNodes(id);
      }
    });
    // Sent with emitAndWait: the sender keeps the character until these succeed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgeCharacter(characterId),
    );

    const explain = (err: unknown): never => {
      if (err instanceof CraftFailure) {
        throw new Error(ctx.strings.t(err.key ?? `crafting.error.${err.code}`, err.params), {
          cause: err,
        });
      }
      throw err;
    };
    // Open crafting (design 2.14): an event opens a profession's recipes for the run's player.
    ctx.commands.register({
      name: 'crafting.open',
      description:
        'Opens crafting for a character in the world (profession 0: every one); in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.crafting',
      params: z.object({
        profession: z.number().int().nonnegative().default(0),
        character: z.number().int().positive().optional(),
      }),
      run: async ({ profession, character }, caller: Caller) => {
        const id = character ?? caller.script?.characterId ?? undefined;
        if (id === undefined) throw new Error('character is required');
        try {
          await service.open(id, profession ?? 0);
        } catch (err) {
          return explain(err);
        }
        return `crafting open for ${id}`;
      },
    });
    ctx.commands.register({
      name: 'crafting.level',
      description: 'Sets a character’s level in a profession (its points start again)',
      permission: 'gm.crafting',
      params: z.object({
        character: z.number().int().positive(),
        profession: z.number().int().positive(),
        level: z.number().int().positive(),
      }),
      run: async ({ character, profession, level }) => {
        await service.setLevel(character, profession, level);
        return `profession ${profession} of ${character} is level ${level}`;
      },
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
    await runtime.service.loadEmpty();

    // The crafter's role (B6.6): an NPC that lists it shows a Craft button; its parameters
    // may name one profession (empty: every crafting profession).
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'crafting',
          module: 'crafting',
          label: 'crafting.role.crafting',
          params: z
            .object({
              profession: z
                .string()
                .regex(/^[0-9]*$/, 'a profession id')
                .optional(),
            })
            .strict() as never,
          // Crafting is done at the crafter: walking away closes the window.
          closed: (characterId) => runtime.service.close(characterId),
        }),
      );
    }
    runtime.undo.push(
      ctx.jobs.every('crafting.reach', REACH_CHECK_MS, () => runtime.service.checkReach()),
      ctx.jobs.every('crafting.respawn', 1000, () => runtime.service.checkRespawns()),
      ctx.jobs.every('crafting.sweep', 60_000, () => runtime.service.sweep()),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
    runtime.service.stopAll();
  },
});
