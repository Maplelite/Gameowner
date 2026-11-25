import { defineModule, standardEvents, z, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { NpcsApi } from '@mmorpg/module-npcs';
import {
  buyMessage,
  cancelMessage,
  closeMessage,
  historyAskMessage,
  historyMessage,
  listMessage,
  mineAskMessage,
  mineMessage,
  noticeMessage,
  resultsMessage,
  searchMessage,
  windowMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { AuctionService } from './service.js';
import { settingsSchema, type AuctionSettings } from './settings.js';
import { AUCTION_STRINGS } from './strings.js';

export * from './messages.js';
export { AuctionFailure, AuctionService } from './service.js';
export {
  feeOn,
  settingsSchema as auctionSettingsSchema,
  type AuctionSettings,
} from './settings.js';
export { AUCTION_STRINGS } from './strings.js';

export type AuctionApi = AuctionService;

interface Runtime {
  service: AuctionService;
  settings: AuctionSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new AuctionService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * auction (B7.10): the auction house at auctioneer NPCs (the `auction` role), buyout listings in
 * escrow, search and price history, payouts and returns by mail, the gold tax from trade.
 */
export default defineModule<AuctionApi>({
  manifest: {
    id: 'auction',
    version: '0.1.0',
    layer: 'social',
    requires: {
      characters: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      mail: '^0.1.0',
      npcs: '^0.1.0',
    },
    optional: { trade: '^0.1.0', classes: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(AUCTION_STRINGS);
    for (const m of [
      windowMessage,
      resultsMessage,
      mineMessage,
      historyMessage,
      noticeMessage,
      searchMessage,
      listMessage,
      buyMessage,
      cancelMessage,
      mineAskMessage,
      historyAskMessage,
      closeMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    const act = <T>(def: MessageDef<T>, run: (me: number, m: T) => unknown) =>
      ctx.protocol.on(def, (conn, m) => {
        const me = conn.session.characterId;
        if (me !== null) void service.handle(me, () => run(me, m));
      });
    act(searchMessage, (me, m) => service.search(me, m));
    act(listMessage, (me, m) => service.list(me, m.tab, m.slot, m.quantity, m.price));
    act(buyMessage, (me, m) => service.buy(me, m.id));
    act(cancelMessage, (me, m) => service.cancel(me, m.id));
    act(mineAskMessage, (me) => service.sendMine(me));
    act(historyAskMessage, (me, m) => service.history(me, m.itemId));
    act(closeMessage, (me) => service.closed(me));
    // The auctioneer's button (npcs checked the range); walking away closes it (the role's
    // `closed`, below).
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role !== 'auction') return;
      void service.handle(characterId, () => service.opened(characterId));
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purged(characterId));
    // An expansion item (owner, 18 November: "10 to start- expandable with shop item"). Used from
    // the bag, it runs in the use's transaction, so the item goes only with the growth.
    ctx.effects.registerEffect({
      type: 'auction.expand',
      description: 'More auction listing places, by `slots`, up to the setting maxSlots',
      params: z.object({ slots: z.number().int().positive().max(100) }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id !== 'number') return;
        const tx = e.data?.tx as Parameters<AuctionService['expand']>[2] | undefined;
        await service.expand(id, p.slots, tx);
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
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'auction',
          module: 'auction',
          label: 'auction.role.auction',
          params: z.object({}).strict(),
          closed: (characterId) => runtime.service.closed(characterId),
        }),
      );
    }
    runtime.undo.push(ctx.jobs.every('auction.sweep', 30_000, () => runtime.service.sweep()));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
