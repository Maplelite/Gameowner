import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import { MAP_SPACE, type WorldApi } from '@mmorpg/module-core-world';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { MovementApi } from '@mmorpg/module-movement';
import { builtIns } from './commands.js';
import { flowCommands } from './commands-flow.js';
import { messageCommands } from './commands-message.js';
import { scriptCommand } from './commands-script.js';
import { stateCommands } from './commands-state.js';
import type { CommandDeps } from './deps.js';
import { commonEvents, eventPages, mapEvents, switchDefs, variableDefs } from './content.js';
import {
  actMessage,
  answerMessage,
  dialogCloseMessage,
  dialogMessage,
  screenMessage,
  eventInfo,
  refusedMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { describeRegistry } from './registry-view.js';
import { EventsService, type EventsState } from './service.js';
import { settingsSchema, type EventsSettings } from './settings.js';
import { EventSight } from './sight.js';
import { EVENTS_STRINGS } from './strings.js';
import { checkEvents } from './validate.js';

export {
  commandSchema,
  commandTextKeys,
  commonEvents,
  eventPages,
  mapEvents,
  parseLook,
  PRIORITIES,
  SCOPES,
  SELF_SWITCHES,
  switchDefs,
  TRIGGERS,
  variableDefs,
  type Command,
  type CommonEventRow,
  type EventLook,
  type MapEventRow,
  type PageRow,
  type Priority,
  type Scope,
  type SelfSwitch,
  type SwitchDefRow,
  type Trigger,
  type VariableDefRow,
} from './content.js';
export * from './messages.js';
export {
  CommandFailure,
  EventCommands,
  Interpreter,
  type EndReason,
  type EventCommandDef,
  type Frame,
  type Run,
  type RunContext,
  type Step,
  type Unregister,
} from './interpreter.js';
export { describeRegistry, type RegistryEntry } from './registry-view.js';
export { Pages, type LiveEvent, type Viewer } from './pages.js';
export {
  EventsService,
  type ActResult,
  type EventEntity,
  type EventRef,
  type EventsState,
} from './service.js';
export { settingsSchema as eventsSettingsSchema } from './settings.js';
export { EventState, type Realm } from './state.js';
export { EVENT_ERRORS, EVENTS_STRINGS, type EventError } from './strings.js';

export type EventsApi = EventsService;

interface Runtime {
  service: EventsService;
  settings: EventsSettings;
  sight: EventSight;
  undo: (() => void)[];
  /** A hot reload handed the values over: they are not read again. */
  restored: boolean;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const service = new EventsService(ctx, () => created.settings);
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service,
      sight: new EventSight(ctx, service),
      undo: [],
      restored: false,
    };
    service.onRefresh = (id) => created.sight.refresh(id);
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** Logs a promise that fails instead of letting it go unheard. */
const quietly = (ctx: ModuleContext, what: string, p: Promise<unknown>) =>
  void p.catch((err: unknown) => ctx.log.error(what, { err: String(err) }));

/**
 * events (design 2.11): the engine's no-code scripting layer, modelled on RPG Maker. Events
 * placed on maps with pages (conditions, look, collision, trigger, commands), switches and
 * variables in the whole server's and each player's scope, self switches, and the
 * interpreter that runs command lists within a tick budget. Other modules add commands as
 * kernel commands marked for scripts (Review D10), or here when they wait or prompt; npcs
 * runs an event when an NPC that names one is spoken to (Review D44).
 */
/**
 * The interpreter's own commands (events.wait, the messages, the flow and the script). They are
 * known from register, not start: a seed publishes its content before the modules start
 * (Server.start), and a script that uses these commands must pass that publish check (G5). They
 * read other modules only when they run. Idempotent: a command already in the registry (it came
 * over on a hot reload) is not registered twice.
 */
function installBuiltIns(runtime: Runtime, ctx: ModuleContext): void {
  const { service } = runtime;
  const world = () => ctx.modules.api<WorldApi>('core-world')!;
  const movement = () => ctx.modules.api<MovementApi>('movement')!;
  const deps: CommandDeps = {
    ctx,
    service,
    world,
    characters: () => ctx.modules.api<CharactersApi>('characters')!,
  };
  for (const def of [
    ...builtIns(service, world, movement),
    ...messageCommands(deps),
    ...flowCommands(deps),
    ...stateCommands(deps),
    scriptCommand(deps),
  ]) {
    if (service.commands.has(def.name)) continue;
    runtime.undo.push(service.commands.register(def));
  }
}

export default defineModule<EventsApi, EventsState>({
  manifest: {
    id: 'events',
    version: '0.1.0',
    layer: 'gameplay',
    // Hot reload (design 2.26.5): the command registry, values, runs and touches are handed
    // over; live events stay in the ECS.
    stateVersion: 1,
    // Solid pages block players through movement's blockers and transfers move them (Review
    // D45); the design's characters stays: values belong to characters.
    requires: { 'core-world': '^0.1.0', characters: '^0.1.0', movement: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service, sight } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    for (const def of [mapEvents, eventPages, commonEvents, switchDefs, variableDefs]) {
      ctx.content.register(def);
    }
    ctx.strings.register(EVENTS_STRINGS);
    // The interpreter's own commands are known from register: a seed publishes before the modules start.
    installBuiltIns(runtime, ctx);
    ctx.content.addValidator('events.references', (v) =>
      checkEvents(v, service.commands, ctx.commands, ctx.conditions),
    );

    for (const m of [
      eventInfo,
      refusedMessage,
      actMessage,
      answerMessage,
      dialogMessage,
      dialogCloseMessage,
      screenMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    ctx.protocol.on(actMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.act(id, m.entity);
    });
    ctx.protocol.on(answerMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.answer(id, m.run, m.answer);
    });

    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId, connectionId, resumed }) =>
      quietly(
        ctx,
        'loading event values failed',
        service.entered(characterId, connectionId, resumed === true),
      ),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.mapChanged, ({ characterId, fromSpaceId }) => {
      if (fromSpaceId !== null) service.moved(characterId);
    });
    // An item picked up can open a door at once (a page's item condition).
    ctx.events.on(standardEvents.itemObtained, ({ characterId }) => service.refresh(characterId));
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.state.purge(characterId),
    );
    ctx.events.on(coreEvents.contentActivated, () => service.contentActivated());
    ctx.events.on(coreEvents.spaceDestroyed, ({ spaceId }) => service.spaceClosed(spaceId));
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => {
      sight.forget(connectionId);
      service.dropped(connectionId);
    });

    // Events appear on maps with players, and autorun and parallel pages start.
    ctx.scheduler.addSystem({
      name: 'events.step',
      phase: 'simulate',
      order: 13,
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.step(tick, space);
      },
    });
    // Touches after everyone moved; then every run gets its slice of the tick budget.
    ctx.scheduler.addSystem({
      name: 'events.touches',
      phase: 'post-simulate',
      run: () => service.checkTouches(),
    });
    ctx.scheduler.addSystem({
      name: 'events.runs',
      phase: 'post-simulate',
      order: 1,
      run: () => service.interpreter.tick(),
    });
    // What each player sees of events, after movement's snapshot (0), mobs' (11), npcs' (12).
    ctx.scheduler.addSystem({
      name: 'events.info',
      phase: 'replicate',
      order: 13,
      run: (tick) => sight.replicate(tick),
    });

    // Switches and variables as conditions (B7.1b): an NPC (a placement's `show_if`) or a
    // shop entry shows only while a switch is on or a variable is in a range, for the player.
    ctx.conditions.register({
      name: 'events.switch',
      description: 'A switch is on (or off, with `on` false) for the character',
      params: z.object({ id: z.number().int().positive(), on: z.boolean().default(true) }),
      check: (_entity, p, context) => {
        const who = context.data?.characterId;
        try {
          return (
            service.switchOn(p.id, typeof who === 'number' ? who : undefined) === (p.on ?? true)
          );
        } catch {
          // A switch that is each player's, asked with no player: it holds for nobody.
          return false;
        }
      },
    });
    ctx.conditions.register({
      name: 'events.variable',
      description: 'A variable is at least `min` and at most `max` for the character',
      params: z.object({
        id: z.number().int().positive(),
        min: z.number().int().optional(),
        max: z.number().int().optional(),
      }),
      check: (_entity, p, context) => {
        const who = context.data?.characterId;
        try {
          const v = service.variable(p.id, typeof who === 'number' ? who : undefined);
          return v >= (p.min ?? -Infinity) && v <= (p.max ?? Infinity);
        } catch {
          return false;
        }
      },
    });

    // The event editor's picker and forms (B6.9b): every command and condition a module that
    // is on registers, with its parameters as form fields.
    ctx.http.route({
      method: 'GET',
      path: '/registry',
      access: 'signed-in',
      permission: 'editor.view',
      rateLimit: { perSecond: 5, burst: 30 },
      handler: () => ({
        status: 200,
        body: describeRegistry(service.commands, ctx.commands, ctx.conditions),
      }),
    });

    // GM tools: switches and variables by hand (a festival on, a quest flag fixed).
    const character = z.number().int().positive().optional();
    ctx.commands.register({
      name: 'events.set-switch',
      description: "Turn a switch on or off: the whole server's, or a character's",
      permission: 'gm.events',
      params: z.object({ id: z.number().int().positive(), on: z.boolean(), character }),
      run: async ({ id, on, character: who }) => {
        await service.setSwitch(id, on, who);
        return `switch ${id} is ${on ? 'on' : 'off'}`;
      },
    });
    ctx.commands.register({
      name: 'events.set-variable',
      description: "Set a variable: the whole server's, or a character's",
      permission: 'gm.events',
      params: z.object({ id: z.number().int().positive(), value: z.number().int(), character }),
      run: async ({ id, value, character: who }) => {
        await service.setVariable(id, value, who);
        return `variable ${id} is ${value}`;
      },
    });
    ctx.commands.register({
      name: 'events.set-self-switch',
      description: "Turn an event's self switch on or off: everyone's, or a character's",
      permission: 'gm.events',
      params: z.object({
        event: z.number().int().positive(),
        letter: z.enum(['A', 'B', 'C', 'D']),
        on: z.boolean(),
        character,
      }),
      run: async ({ event, letter, on, character: who }) => {
        await service.setSelfSwitch(event, letter, on, who);
        return `event ${event} self switch ${letter} is ${on ? 'on' : 'off'}`;
      },
    });
    ctx.commands.register({
      name: 'events.runs',
      description: 'List the event runs going',
      permission: 'gm.events',
      params: z.object({}),
      run: () =>
        service
          .runs()
          .map(
            (r) =>
              `run ${r.id} ${r.frames.at(-1)?.source ?? ''} for ${r.characterId ?? 'the map'} (${r.trigger})`,
          )
          .join('\n') || 'no runs',
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => {
    const runtime = runtimeOf(ctx);
    runtime.service.takeOver(state);
    runtime.restored = true;
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    const { service } = runtime;
    if (!runtime.restored) await service.state.loadGlobal();
    // A hot reload hands the old registry over (restore), so the built-ins are checked again.
    installBuiltIns(runtime, ctx);
    const movement = () => ctx.modules.api<MovementApi>('movement')!;
    runtime.undo.push(movement().addBlocker(service.blocker));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
