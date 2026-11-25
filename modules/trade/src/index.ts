import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { defineModule, standardEvents, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import {
  acceptMessage,
  cancelMessage,
  confirmMessage,
  declineMessage,
  inviteGoneMessage,
  invitedMessage,
  lockMessage,
  noticeMessage,
  offerMessage,
  requestMessage,
  stateMessage,
} from './messages.js';
import { TradeService } from './service.js';
import { settingsSchema, type TradeSettings } from './settings.js';
import { TRADE_STRINGS } from './strings.js';

export * from './messages.js';
export { TradeFailure, TradeService } from './service.js';
export { settingsSchema as tradeSettingsSchema, taxOn, type TradeSettings } from './settings.js';
export { TRADE_STRINGS } from './strings.js';

export type TradeApi = TradeService;

interface Runtime {
  service: TradeService;
  settings: TradeSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new TradeService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * trade (B7.6, B7.6c): face-to-face trades of items and gold in one transaction, and the game's
 * global gold tax, which other modules read through `tax()` (the auction house, mail).
 */
export default defineModule<TradeApi>({
  manifest: {
    id: 'trade',
    version: '0.1.0',
    layer: 'social',
    requires: { characters: '^0.1.0', inventory: '^0.1.0', items: '^0.1.0' },
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(TRADE_STRINGS);
    for (const m of [
      stateMessage,
      invitedMessage,
      inviteGoneMessage,
      noticeMessage,
      requestMessage,
      acceptMessage,
      declineMessage,
      offerMessage,
      lockMessage,
      confirmMessage,
      cancelMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    const act = <T>(def: MessageDef<T>, run: (me: number, m: T) => Promise<void> | void) =>
      ctx.protocol.on(def, (conn, m) => {
        const me = conn.session.characterId;
        if (me !== null) void service.handle(me, () => run(me, m));
      });
    act(requestMessage, (me, m) => service.request(me, m.name.trim()));
    act(acceptMessage, (me, m) => service.accept(me, m.id));
    act(declineMessage, (me, m) => service.decline(me, m.id));
    act(offerMessage, (me, m) => service.offer(me, m.gold, m.items));
    act(lockMessage, (me) => service.lock(me));
    act(confirmMessage, (me) => service.confirm(me));
    act(cancelMessage, (me) => service.cancel(me));
    ctx.events.on(standardEvents.mapChanged, ({ characterId, mapId }) => {
      if (characterId !== null && characterId !== undefined) service.arrived(characterId, mapId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    runtime.undo.push(ctx.jobs.every('trade.sweep', 5_000, () => runtime.service.sweep()));
    // The one gold tax for every way players give gold (mail reads it through characters).
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    runtime.undo.push(chars.gold.setTax((gold) => runtime.service.tax(gold)));
    // What is offered in an open trade stays as it is until the trade ends (security audit).
    const inv = ctx.modules.api<InventoryApi>('inventory')!;
    runtime.undo.push(inv.itemHolds.register('trade', (c, i) => runtime.service.holds(c, i)));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
