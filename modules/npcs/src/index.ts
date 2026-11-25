import {
  coreEvents,
  defineModule,
  standardEvents,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { MAP_SPACE } from '@mmorpg/module-core-world';
import { npcDefs, placements } from './content.js';
import {
  closedMessage,
  closeMessage,
  dialogueMessage,
  npcInfo,
  npcSay,
  refusedMessage,
  roleMessage,
  talkMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { NpcsService, type NpcsState } from './service.js';
import { settingsSchema, type NpcsSettings } from './settings.js';
import { NpcSight } from './sight.js';
import { NPCS_STRINGS } from './strings.js';
import { SAMPLE_NPCS, SAMPLE_PLACEMENTS, SAMPLE_STRINGS } from './sample.js';
import { checkReferences } from './validate.js';

export {
  attacksSchema,
  ESCORT_MODES,
  escortSchema,
  FACINGS,
  fightSchema,
  IDLE_ANIMATIONS,
  MARKERS,
  MOVEMENTS,
  npcDefs,
  PATH_MODES,
  placements,
  type EscortMode,
  type EscortRow,
  type FightRow,
  type IdleAnimation,
  type Marker,
  type Movement,
  type NpcDef,
  type PlacementRow,
} from './content.js';
export * from './messages.js';
export {
  Markers,
  Roles,
  type MarkerProvider,
  type NpcRef,
  type RoleDef,
  type Unregister,
  type Viewer,
} from './roles.js';
export {
  Escorts,
  type EscortGoal,
  type EscortOutcome,
  type EscortRun,
  type EscortSpec,
  type EscortStart,
} from './escorts.js';
export {
  Fighting,
  Outlaws,
  type FighterRun,
  type FighterState,
  type OutlawCheck,
} from './fighting.js';
export { facingToward, NpcsService, type Npc, type NpcsState, type TalkResult } from './service.js';
export { settingsSchema as npcsSettingsSchema } from './settings.js';
export { NPC_ERRORS, NPCS_STRINGS, type NpcError } from './strings.js';

export type NpcsApi = NpcsService;

interface Runtime {
  service: NpcsService;
  settings: NpcsSettings;
  sight: NpcSight;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const service = new NpcsService(ctx, () => created.settings);
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service,
      sight: new NpcSight(ctx, service),
      undo: [],
    };
    service.onRefresh = (id) => created.sight.refresh(id);
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * npcs (design 2.12, Review D7): who an NPC is and where it stands, its idle walk, the talk
 * (range checked, rate limited) with its greeting and role buttons, markers over its head,
 * and `npc.interacted`. Modules that offer a service through NPCs register a role here
 * (inventory's storage, later shops and quests) and open their window on the event, so
 * npcs depends on none of them.
 */
export default defineModule<NpcsApi, NpcsState>({
  manifest: {
    id: 'npcs',
    version: '0.1.0',
    layer: 'gameplay',
    // Hot reload (design 2.26.5): the role, marker and outlaw registries are handed over;
    // live NPCs stay in the ECS.
    stateVersion: 1,
    requires: { 'core-world': '^0.1.0', movement: '^0.1.0' },
    // A placement may name an event to run when the NPC is spoken to (B6.8, Review D44).
    // Guards and escorts (B7.1b, Review D65) fight through combat and are enemies by
    // characters' relations; mobs asks npcs for them.
    optional: {
      events: '^0.1.0',
      combat: '^0.1.0',
      characters: '^0.1.0',
    },
    tables: TABLES,
  },

  register(ctx) {
    const { service, sight } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(npcDefs);
    ctx.content.register(placements);
    ctx.strings.register({ ...NPCS_STRINGS, ...SAMPLE_STRINGS });
    ctx.content.addValidator('npcs.references', (v) =>
      checkReferences(v, service.roles, ctx.conditions, ctx.modules.has('events')),
    );

    for (const m of [npcInfo, npcSay, dialogueMessage, closedMessage, refusedMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    for (const m of [talkMessage, roleMessage, closeMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    // A talk, a role button and closing the box (rate limited by the messages).
    ctx.protocol.on(talkMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.talk(id, m.entity);
    });
    ctx.protocol.on(roleMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      if (m.role.length === 0 || m.role.length > 64) {
        conn.reportViolation('npcs.role');
        return;
      }
      service.chooseRole(id, m.entity, m.role);
    });
    ctx.protocol.on(closeMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.close(id, m.entity);
    });

    // A map change or leaving the world ends a conversation; the first sight of the new
    // map's NPCs comes with the next replicate.
    ctx.events.on(standardEvents.mapChanged, ({ characterId, fromSpaceId }) => {
      if (fromSpaceId !== null) service.left(characterId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) => {
      service.left(characterId);
      service.gone(characterId);
    });
    // A guard that died lies still, an escort that died fails its step (B7.1b).
    ctx.events.on(standardEvents.entityKilled, ({ target }) => service.killed(target));
    // A placement can show only at a level, a job or while a switch is on (B7.1b): the
    // players concerned see it come or go at once.
    ctx.events.on(standardEvents.characterLeveled, ({ characterId }) =>
      service.refresh(characterId),
    );
    ctx.events.on(standardEvents.classAdvanced, ({ characterId }) => service.refresh(characterId));
    ctx.events.on(standardEvents.eventValueChanged, ({ characterId }) =>
      service.refresh(characterId),
    );
    ctx.events.on(coreEvents.contentActivated, () => service.contentActivated());
    ctx.events.on(coreEvents.spaceDestroyed, ({ spaceId }) => service.spaceClosed(spaceId));
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => {
      sight.forget(connectionId);
      service.dropped(connectionId);
    });

    // Spawns and idle walks on every tick of a map with players; none on a map nobody is on.
    ctx.scheduler.addSystem({
      name: 'npcs.step',
      phase: 'simulate',
      order: 12,
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.step(tick, space);
      },
    });
    ctx.scheduler.addSystem({
      name: 'npcs.talks',
      phase: 'post-simulate',
      run: (tick) => service.checkTalks(tick),
    });
    // Which NPC each entity is, after movement's snapshot (0) and mobs' info (11).
    ctx.scheduler.addSystem({
      name: 'npcs.info',
      phase: 'replicate',
      order: 12,
      run: () => sight.replicate(),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),

  /**
   * A new game starts with two townspeople on its starter map, saying a line over their heads
   * now and then (drawn on the character rig, so they need no other art).
   */
  async seed(ctx) {
    if ((await ctx.content.drafts(npcDefs)).length > 0) return;
    const author = { author: 'seed' };
    for (const npc of SAMPLE_NPCS) {
      await ctx.content.saveDraft(npcDefs, npcDefs.schema.parse(npc), author);
    }
    if ((await ctx.content.drafts(placements)).length > 0) return;
    for (const p of SAMPLE_PLACEMENTS) {
      await ctx.content.saveDraft(placements, placements.schema.parse(p), author);
    }
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);

    // Guards and escorts are enemies of monsters (and of outlaws) by the rules (B7.1b, Review D65).
    const characters = ctx.modules.api<CharactersApi>('characters');
    if (characters) {
      runtime.undo.push(
        characters.relations.register('npcs.fighters', runtime.service.fighting.relation),
      );
    }
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
