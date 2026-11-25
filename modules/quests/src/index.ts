import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import { characterIdOf } from '@mmorpg/module-characters';
import { InventoryFailure, refusalKey } from '@mmorpg/module-inventory';
import { ItemFailure } from '@mmorpg/module-items';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { questDefs } from './content.js';
import { QuestFailure } from './errors.js';
import {
  abandonMessage,
  acceptMessage,
  closeMessage,
  logMessage,
  noticeMessage,
  offerClosedMessage,
  offerMessage,
  openMessage,
  pointerMessage,
  refusedMessage,
  trackMessage,
  turnInMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { SAMPLE_QUEST_STRINGS, SAMPLE_QUESTS } from './sample.js';
import { CONDITION_STATES, QuestsService } from './service.js';
import { settingsSchema, type QuestsSettings } from './settings.js';
import { QUESTS_STRINGS } from './strings.js';
import { checkQuests } from './validate.js';

export {
  objective as questObjective,
  OBJECTIVE_KINDS,
  prerequisites as questPrerequisites,
  questDefs,
  REPEATS,
  rewards as questRewards,
  step as questStep,
  type ObjectiveKind,
  type ObjectiveRow,
  type QuestRow,
  type Repeat,
} from './content.js';
export { ERROR_STRINGS, QuestFailure, type QuestError } from './errors.js';
export * from './messages.js';
export {
  CONDITION_STATES,
  QuestsService,
  type ConditionState,
  type QuestState,
  type Target,
} from './service.js';
export { settingsSchema as questsSettingsSchema } from './settings.js';
export { QUESTS_STRINGS } from './strings.js';

export type QuestsApi = QuestsService;

interface Runtime {
  service: QuestsService;
  settings: QuestsSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
  /** Ends a character's offer window and tells its client. */
  closeOffer: (characterId: number) => void;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new QuestsService(ctx, () => created.settings),
      undo: [],
      closeOffer: () => {},
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** How often an offer window is checked for the player still standing near its NPC. */
const OFFER_CHECK_MS = 1000;

/**
 * quests (design 2.12): quest content with steps, prerequisites, rewards and repeat rules;
 * progress from the standard events other modules emit; a hand-in that is one transaction
 * (a full bag mails the rewards); quest state as a condition for event pages and NPCs; the
 * event commands `quests.start`, `quests.advance`, `quests.complete` and `quests.fail`;
 * markers over NPC heads; a pointer to the next target; and the quest log's messages.
 */
export default defineModule<QuestsApi>({
  manifest: {
    id: 'quests',
    version: '0.1.0',
    layer: 'gameplay',
    stateVersion: 1,
    // Kills and regions come from standard events; the entity behind a kill is a character's
    // through core-world (Review D49).
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    // Rewards in the bag and its overflow to mail (D9), event pages and markers, and the
    // names the publish checks look up.
    optional: {
      events: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      mobs: '^0.1.0',
      npcs: '^0.1.0',
    },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(questDefs);
    ctx.strings.register({ ...QUESTS_STRINGS, ...SAMPLE_QUEST_STRINGS });
    ctx.content.addValidator('quests.references', (v) =>
      checkQuests(v, ctx.conditions, ctx.effects, {
        items: ctx.modules.has('items'),
        mobs: ctx.modules.has('mobs'),
        npcs: ctx.modules.has('npcs'),
        events: ctx.modules.has('events'),
      }),
    );

    for (const m of [
      logMessage,
      offerMessage,
      offerClosedMessage,
      noticeMessage,
      refusedMessage,
      pointerMessage,
      acceptMessage,
      turnInMessage,
      abandonMessage,
      trackMessage,
      closeMessage,
      openMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }

    // The bag's refusals (a one-of-a-kind item already held) are told with inventory's reason.
    const tell = (characterId: number, err: unknown, what: string) => {
      let messageKey: string;
      if (err instanceof QuestFailure) messageKey = err.key;
      else if (err instanceof InventoryFailure || err instanceof ItemFailure) {
        messageKey = refusalKey(err);
      } else {
        ctx.log.error(`${what} failed`, { characterId, err: String(err) });
        return;
      }
      for (const conn of ctx.connections.list()) {
        if (conn.session.characterId !== characterId) continue;
        conn.send(refusedMessage, {
          messageKey,
          params: Object.entries(err.params).map(([key, value]) => ({
            key,
            value: String(value),
          })),
        });
      }
    };
    const request = (characterId: number, what: string, run: () => Promise<void>) =>
      void run().catch((err: unknown) => tell(characterId, err, what));

    ctx.protocol.on(acceptMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      request(id, 'accepting a quest', async () => {
        const open = service.openWith(id);
        const q = service.quest(m.quest);
        if (!q) throw new QuestFailure('unknown');
        if (!open || open.entity !== m.entity || q.giver !== open.npc) {
          throw new QuestFailure('not_here');
        }
        await service.start(id, m.quest);
      });
    });
    ctx.protocol.on(turnInMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      request(id, 'handing in a quest', async () => {
        const open = service.openWith(id);
        if (!open || open.entity !== m.entity) throw new QuestFailure('not_here');
        await service.complete(id, m.quest, { choice: m.choice, npcDef: open.npc });
      });
    });
    ctx.protocol.on(abandonMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) request(id, 'giving up a quest', () => service.abandon(id, m.quest));
    });
    ctx.protocol.on(trackMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) request(id, 'tracking a quest', () => service.track(id, m.quest, m.on));
    });
    ctx.protocol.on(closeMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.closeOffer(id, m.entity);
    });
    ctx.protocol.on(openMessage, (conn) => {
      const id = conn.session.characterId;
      if (id === null) return;
      // The window opened: the bag may have changed since the last log.
      void service.itemsChanged(id).then(() => {
        service.sendLog(id);
        service.sendPointer(id);
      });
    });

    const closeOffer = (characterId: number) => {
      const o = service.offerOf(characterId);
      if (!o) return;
      service.closeOffer(characterId);
      for (const conn of ctx.connections.list()) {
        if (conn.session.characterId === characterId) {
          conn.send(offerClosedMessage, { entity: o.entity });
        }
      }
    };
    runtime.closeOffer = closeOffer;

    // ------------------------------------------------------------ what moves quests on
    ctx.events.on(standardEvents.entityKilled, (kill) => service.killed(kill));
    // An escort a step asked for reached its goal, or fell or was left behind (B7.1b).
    ctx.events.on(standardEvents.escortArrived, ({ characterId, key }) => {
      void service.escorted(characterId, key);
    });
    ctx.events.on(standardEvents.escortFailed, ({ characterId, key }) => {
      void service.escortFailed(characterId, key);
    });
    ctx.events.on(standardEvents.itemObtained, ({ characterId }) => {
      void service.itemsChanged(characterId);
      service.markersChanged(characterId);
    });
    ctx.events.on(standardEvents.itemUsed, ({ characterId, itemId }) => {
      void service.used(characterId, itemId);
    });
    ctx.events.on(standardEvents.shopTraded, ({ characterId, kind, itemId, quantity }) => {
      void service.traded(characterId, kind, itemId, quantity);
    });
    ctx.events.on(standardEvents.regionEntered, ({ characterId, regionId }) => {
      void service.entered_region(characterId, regionId);
    });
    ctx.events.on(standardEvents.npcInteracted, (e) => {
      if (e.role === undefined) {
        void service.talked(e.characterId, e.npcId);
        return;
      }
      if (e.role !== 'quests') return;
      const npcs = ctx.modules.api<NpcsApi>('npcs');
      const entity = npcs
        ?.npcsIn(e.spaceId)
        .find((n) => String(npcs.npcOf(n)?.placement.id) === e.placementId);
      const ref = entity === undefined ? undefined : npcs?.npcOf(entity);
      if (ref) service.open(e.characterId, ref);
    });
    // Level, job and switches decide what is offered.
    ctx.events.on(standardEvents.characterLeveled, ({ characterId }) =>
      service.markersChanged(characterId),
    );
    ctx.events.on(standardEvents.classAdvanced, ({ characterId }) =>
      service.markersChanged(characterId),
    );
    ctx.events.on(standardEvents.eventValueChanged, ({ characterId }) => {
      if (characterId !== undefined) service.markersChanged(characterId);
      else service.markersChangedForAll();
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      service
        .entered(characterId)
        .catch((err: unknown) =>
          ctx.log.error('loading quests failed', { characterId, err: String(err) }),
        );
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity, toSpaceId, mapId }) => {
      closeOffer(characterId);
      if (entity !== undefined) service.arrived(characterId, { entity, spaceId: toSpaceId, mapId });
    });
    ctx.events.on(coreEvents.contentActivated, () => {
      for (const conn of ctx.connections.list()) {
        const id = conn.session.characterId;
        if (id !== null && service.isLoaded(id)) service.touched(id);
      }
    });
    // Sent with emitAndWait: the character stays until its quests are gone.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purge(characterId));

    // ------------------------------------------------------------ conditions
    ctx.conditions.register({
      name: 'quests.state',
      description:
        'A quest is in a state for the character: locked, available, going (active or ready), active, ready to hand in, complete (done at least once), failed or not_started; at a step (counted from 1) when `step` or `from_step` is given',
      params: z.object({
        quest: z.number().int().positive(),
        state: z.enum(CONDITION_STATES),
        step: z.number().int().positive().optional(),
        from_step: z.number().int().positive().optional(),
      }),
      check: (_entity, p, context) => {
        const id = characterIdOf(null, context);
        if (id === undefined) return false;
        return service.inState(id, p.quest, p.state, {
          ...(p.step !== undefined && { exact: p.step }),
          ...(p.from_step !== undefined && { from: p.from_step }),
        });
      },
    });

    // ------------------------------------------------------------ commands (events, GM)
    const refuse = (err: unknown): never => {
      if (err instanceof QuestFailure) {
        throw new Error(ctx.strings.t(err.key, err.params), { cause: err });
      }
      throw err;
    };
    const playerOf = (character: number | undefined, caller: Caller): number => {
      const id = character ?? caller.script?.characterId ?? undefined;
      if (id === undefined) throw new Error('character is required');
      return id;
    };
    const quest = z.number().int().positive();
    const character = z.number().int().positive().optional();
    const CONTEXTS = ['console', 'gm', 'script'] as const;
    ctx.commands.register({
      name: 'quests.start',
      description:
        'Starts a quest for a character; in an event, for the player. Prerequisites apply unless `force` is set',
      contexts: [...CONTEXTS],
      permission: 'gm.quests',
      params: z.object({ quest, character, force: z.boolean().default(false) }),
      run: async (p, caller) => {
        const id = playerOf(p.character, caller);
        try {
          await service.start(id, p.quest, { force: p.force ?? false });
        } catch (err) {
          return refuse(err);
        }
        return `quest ${p.quest} started for ${id}`;
      },
    });
    ctx.commands.register({
      name: 'quests.advance',
      description:
        'Counts toward an event objective of the quest’s current step (the one with this key, or any); in an event, for the player',
      contexts: [...CONTEXTS],
      permission: 'gm.quests',
      params: z.object({
        quest,
        character,
        key: z.string().max(64).default(''),
        amount: z.number().int().positive().max(100_000).default(1),
      }),
      run: async (p, caller) => {
        const id = playerOf(p.character, caller);
        try {
          await service.advance(id, p.quest, p.key ?? '', p.amount ?? 1);
        } catch (err) {
          return refuse(err);
        }
        return `quest ${p.quest} advanced for ${id}`;
      },
    });
    ctx.commands.register({
      name: 'quests.complete',
      description:
        'Completes a quest whose steps are done and gives its rewards once; `force` completes it from any step',
      contexts: [...CONTEXTS],
      permission: 'gm.quests',
      params: z.object({
        quest,
        character,
        choice: z.number().int().nonnegative().max(10).default(0),
        force: z.boolean().default(false),
      }),
      run: async (p, caller) => {
        const id = playerOf(p.character, caller);
        try {
          await service.complete(id, p.quest, {
            choice: p.choice ?? 0,
            force: p.force ?? false,
          });
        } catch (err) {
          return refuse(err);
        }
        return `quest ${p.quest} completed for ${id}`;
      },
    });
    ctx.commands.register({
      name: 'quests.fail',
      description: 'Fails a quest that is going; it can be taken again',
      contexts: [...CONTEXTS],
      permission: 'gm.quests',
      params: z.object({ quest, character }),
      run: async (p, caller) => {
        const id = playerOf(p.character, caller);
        try {
          await service.fail(id, p.quest);
        } catch (err) {
          return refuse(err);
        }
        return `quest ${p.quest} failed for ${id}`;
      },
    });
    ctx.commands.register({
      name: 'quests.abandon',
      description: 'Takes a quest away from a character as if it gave it up (even if it cannot)',
      contexts: [...CONTEXTS],
      permission: 'gm.quests',
      params: z.object({ quest, character }),
      run: async (p, caller) => {
        const id = playerOf(p.character, caller);
        try {
          await service.abandon(id, p.quest, true);
        } catch (err) {
          return refuse(err);
        }
        return `quest ${p.quest} taken from ${id}`;
      },
    });
    ctx.commands.register({
      name: 'quests.reset',
      description: 'Forgets a quest for a character, completions and all (a GM fixing a mistake)',
      contexts: ['console', 'gm'],
      permission: 'gm.quests',
      params: z.object({ quest, character: z.number().int().positive() }),
      run: async (p) => {
        await service.reset(p.character, p.quest);
        return `quest ${p.quest} forgotten for ${p.character}`;
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  /**
   * A new game's first quest: the sample warden's skeletons, so a new character is pointed at
   * a quest giver, sees a marker over it and has a log entry to work toward.
   */
  async seed(ctx) {
    if ((await ctx.content.drafts(questDefs)).length > 0) return;
    const author = { author: 'seed' };
    for (const quest of SAMPLE_QUESTS) {
      await ctx.content.saveDraft(questDefs, questDefs.schema.parse(quest), author);
    }
  },

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state as never),

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
      for (const conn of ctx.connections.list()) {
        const id = conn.session.characterId;
        if (id !== null) runtime.service.markersChanged(id);
      }
    };
    await load();
    ctx.settings.watch(load);

    // Offer windows close when the player walks off.
    runtime.undo.push(
      ctx.jobs.every('quests.offers', OFFER_CHECK_MS, () => {
        for (const id of runtime.service.offerIds()) {
          if (!runtime.service.openWith(id)) runtime.closeOffer(id);
        }
      }),
    );

    // The quest giver's button and the markers over NPC heads (Review D44).
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'quests',
          module: 'quests',
          label: 'quests.role.quests',
          params: z.object({}).strict(),
        }),
        npcs.markers.register('quests', (viewer, npc) =>
          runtime.service.markerFor(viewer.characterId, npc.def.id),
        ),
      );
      runtime.service.onMarkers = (id) => npcs.markers.changed(id);
    }
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
