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
import { entries, shops } from './content.js';
import { ShopFailure } from './errors.js';
import {
  buybackMessage,
  buyMessage,
  closeMessage,
  doneMessage,
  type DoneKind,
  refreshMessage,
  refusedMessage,
  sellMessage,
  windowMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { SAMPLE_ENTRIES, SAMPLE_SHOPS, SAMPLE_STRINGS } from './sample.js';
import { REACH_CHECK_MS, ShopsService, type Done } from './service.js';
import { settingsSchema, type ShopsSettings } from './settings.js';
import { SHOPS_STRINGS } from './strings.js';
import { checkReferences } from './validate.js';

export {
  CURRENCIES,
  entries as shopEntries,
  RESTOCKS,
  shops as shopDefs,
  STOCK_KINDS,
  type StockKind,
} from './content.js';
export { ERROR_STRINGS, ShopFailure, type ShopError } from './errors.js';
export * from './messages.js';
export { REACH_CHECK_MS, ShopsService, type Done } from './service.js';
export { settingsSchema as shopsSettingsSchema } from './settings.js';
export { playerLeft, sellUnit, sharedLeft, shopTakes } from './stock.js';
export { SHOPS_STRINGS } from './strings.js';

export type ShopsApi = ShopsService;

interface Runtime {
  service: ShopsService;
  settings: ShopsSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new ShopsService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** The longest request id a client may send. */
const MAX_REQUEST = 64;

/**
 * shops (design 2.12.3): shops and their entries as content (price, gold or an item as
 * currency, unlimited stock, stock for each player until the daily reset, or shared stock
 * that refills on a timer or at the reset, conditions), buying, selling and buying back,
 * each one database transaction with a request id. An NPC with the `shop` role opens its
 * shop on `npc.interacted` (Review D7); an event opens one with the `shops.open` command.
 */
export default defineModule<ShopsApi>({
  manifest: {
    id: 'shops',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { items: '^0.1.0', inventory: '^0.1.0', characters: '^0.1.0' },
    // The shop role and the shopkeeper's reach (Review D44, D47).
    optional: { npcs: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(shops);
    ctx.content.register(entries);
    ctx.strings.register({ ...SHOPS_STRINGS, ...SAMPLE_STRINGS });
    ctx.content.addValidator('shops.references', (v) =>
      checkReferences(v, ctx.conditions, ctx.modules.has('npcs')),
    );

    for (const m of [windowMessage, doneMessage, refusedMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    /** A client request: its id is the client's own, a refusal goes back with the truth. */
    const handle = <T extends { request: string }>(
      def: MessageDef<T>,
      kind: DoneKind,
      run: (characterId: number, m: T) => Promise<Done>,
    ) => {
      ctx.protocol.register(def);
      ctx.protocol.on(def, (conn, m) => {
        const id = conn.session.characterId;
        if (id === null) return;
        if (m.request.length === 0 || m.request.length > MAX_REQUEST) {
          conn.reportViolation('shops.request-id');
          return;
        }
        void service.request(id, m.request, kind, () => run(id, m));
      });
    };
    handle(buyMessage, 'bought', (id, m) =>
      service.buy(id, `client:${m.request}`, m.entry, m.quantity),
    );
    handle(sellMessage, 'sold', (id, m) =>
      service.sell(id, `client:${m.request}`, m.tab, m.slot, m.quantity),
    );
    handle(buybackMessage, 'bought-back', (id, m) =>
      service.buyBack(id, `client:${m.request}`, m.id),
    );
    ctx.protocol.register(refreshMessage);
    ctx.protocol.on(refreshMessage, (conn) => {
      const id = conn.session.characterId;
      if (id !== null) void service.send(id);
    });
    ctx.protocol.register(closeMessage);
    ctx.protocol.on(closeMessage, (conn) => {
      const id = conn.session.characterId;
      if (id !== null) service.close(id);
    });

    // A shopkeeper (Review D7): the player chose the `shop` button of an NPC that offers
    // it, in range (npcs checked), and its shop opens at that NPC.
    ctx.events.on(
      standardEvents.npcInteracted,
      ({ characterId, role, params, spaceId, placementId }) => {
        if (role !== 'shop') return;
        const npcs = ctx.modules.api<NpcsApi>('npcs');
        const npc = npcs
          ?.npcsIn(spaceId)
          .find((e) => String(npcs.npcOf(e)?.placement.id) === placementId);
        service.open(characterId, Number(params.shop), npc).catch((err: unknown) => {
          if (err instanceof ShopFailure) {
            for (const conn of ctx.connections.list()) {
              if (conn.session.characterId !== characterId) continue;
              conn.send(refusedMessage, {
                request: '',
                messageKey: err.key ?? `shops.error.${err.code}`,
                params: [],
              });
            }
          } else ctx.log.error('a shop did not open', { characterId, err: String(err) });
        });
      },
    );
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      // What the last visit sold is gone: a crash may have left it.
      service
        .clearBuyback(characterId)
        .catch((err: unknown) =>
          ctx.log.error('clearing the buy-back failed', { characterId, err: String(err) }),
        );
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    // A new map leaves the shopkeeper behind.
    ctx.events.on(standardEvents.mapChanged, ({ characterId }) => service.close(characterId));
    ctx.events.on(coreEvents.contentActivated, () => {
      for (const id of service.openIds()) void service.send(id);
    });
    // Sent with emitAndWait: the sender keeps the character until these succeed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgeCharacter(characterId),
    );

    // Open shop (design 2.12.3): an event opens a shop by id for the run's player.
    ctx.commands.register({
      name: 'shops.open',
      description: 'Opens a shop for a character in the world; in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.shops',
      params: z.object({
        shop: z.number().int().positive(),
        character: z.number().int().positive().optional(),
      }),
      run: async ({ shop, character }, caller: Caller) => {
        const id = character ?? caller.script?.characterId ?? undefined;
        if (id === undefined) throw new Error('character is required');
        try {
          await service.open(id, shop);
        } catch (err) {
          if (err instanceof ShopFailure) {
            throw new Error(ctx.strings.t(err.key ?? `shops.error.${err.code}`, err.params), {
              cause: err,
            });
          }
          throw err;
        }
        return `shop ${shop} open for ${id}`;
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  /**
   * A new game's first shop: the sample trader's stock, so a new character can buy a potion
   * and its next blade with what the starter monsters drop.
   */
  async seed(ctx) {
    const author = { author: 'seed' };
    const haveShops = (await ctx.content.drafts(shops)).length > 0;
    const haveEntries = (await ctx.content.drafts(entries)).length > 0;
    if (!haveShops) {
      for (const shop of SAMPLE_SHOPS) {
        await ctx.content.saveDraft(shops, shops.schema.parse(shop), author);
      }
    }
    if (!haveEntries) {
      for (const entry of SAMPLE_ENTRIES) {
        await ctx.content.saveDraft(entries, entries.schema.parse(entry), author);
      }
    }
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);

    // The shopkeeper's role (B6.6): an NPC that lists it shows a Shop button; its
    // parameters name the shop.
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'shop',
          module: 'shops',
          label: 'shops.role.shop',
          params: z.object({ shop: z.string().regex(/^[0-9]+$/, 'a shop id') }).strict(),
        }),
      );
    }
    runtime.undo.push(
      ctx.jobs.every('shops.reach', REACH_CHECK_MS, () => runtime.service.checkReach()),
      ctx.jobs.every('shops.sweep', 60_000, () => runtime.service.sweep()),
    );
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
