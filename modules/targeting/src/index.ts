import { defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import {
  clearTarget,
  cycleTarget,
  selectTarget,
  TARGETING_STRINGS,
  targetMessage,
} from './messages.js';
import { settingsSchema, type TargetingSettings } from './settings.js';
import { TargetingService } from './targeting.js';

export {
  clearTarget,
  cycleTarget,
  RELATIONS,
  selectTarget,
  TARGETING_STRINGS,
  targetMessage,
  type TargetView,
  type WireRelation,
} from './messages.js';
export { settingsSchema as targetingSettingsSchema } from './settings.js';
export { TargetingService, type Selection, type SelectResult } from './targeting.js';

export type TargetingApi = TargetingService;

interface Runtime {
  service: TargetingService;
  settings: TargetingSettings;
  /** Takes targeting out of combat's aims again. */
  unaim?: () => void;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new TargetingService(ctx, () => created.settings),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

export default defineModule<TargetingApi>({
  manifest: {
    id: 'targeting',
    version: '0.1.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
    },
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(TARGETING_STRINGS);

    // For content and other modules: the server keeps hitting the entity's chosen enemy.
    ctx.conditions.register({
      name: 'targeting.attacking',
      description: 'The entity keeps hitting the target it chose (until it dies or it walks away)',
      params: z.object({}),
      check: (entity) => entity !== null && service.attacking(entity),
    });

    ctx.protocol.register(selectTarget);
    ctx.protocol.register(clearTarget);
    ctx.protocol.register(cycleTarget);
    ctx.protocol.register(targetMessage);
    // Each request is answered on the connection that sent it.
    ctx.protocol.on(selectTarget, (conn, m) => {
      const entity = conn.view?.entity;
      if (entity !== undefined) service.tap(entity, m.entity, conn);
    });
    ctx.protocol.on(clearTarget, (conn) => {
      const entity = conn.view?.entity;
      if (entity !== undefined) service.clear(entity, conn);
    });
    ctx.protocol.on(cycleTarget, (conn, m) => {
      const entity = conn.view?.entity;
      if (entity !== undefined) service.cycle(entity, m.back, conn);
    });

    // The validity rules (design 8.3) also run each tick; these clear at once.
    ctx.events.on(standardEvents.entityKilled, ({ target }) => service.onKilled(target));
    ctx.events.on(standardEvents.mapChanged, ({ entity, fromSpaceId }) => {
      if (entity !== undefined && fromSpaceId !== null) service.onMoved(entity);
    });
    // A swing waits for a running cast (skills, through the standard events).
    ctx.events.on(standardEvents.skillCastStarted, ({ caster }) => service.onCast(caster, true));
    ctx.events.on(standardEvents.skillCastEnded, ({ caster }) => service.onCast(caster, false));
    // Back on a new connection (B3.10b): the character kept its target; its client is told.
    ctx.events.on(standardEvents.characterEnteredWorld, ({ connectionId, resumed }) => {
      if (!resumed) return;
      const conn = ctx.connections.get(connectionId);
      const entity = conn?.view?.entity;
      if (conn && entity !== undefined && service.selected(entity) !== undefined) {
        service.tell(entity, '', conn);
      }
    });

    ctx.scheduler.addSystem({
      name: 'targeting.step',
      phase: 'post-simulate',
      run: () => service.step(),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      const panel = runtime.settings.targetPanel;
      runtime.settings = await ctx.settings.get(settingsSchema);
      // The panel's switch reaches players who already hold a target (owner, 14 November).
      if (runtime.settings.targetPanel !== panel) runtime.service.retell();
    };
    await load();
    ctx.settings.watch(load);
    // Attacks and skills ask combat where to aim; targeting answers (Review D37).
    const combat = ctx.modules.api<CombatApi>('combat')!;
    runtime.unaim = combat.aims.register(
      'targeting',
      (attacker, r) => runtime.service.resolve(attacker, r.filter, r.range, r),
      (attacker, r) => runtime.service.missing(attacker, r.filter, r.range, r),
      (attacker) => runtime.service.settle(attacker),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    runtime.unaim?.();
    runtime.unaim = undefined;
  },
});
