import { defineModule, standardEvents, z, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ChatApi } from '@mmorpg/module-chat';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { boxes, entries, stylers } from './content.js';
import {
  buyMessage,
  catalogMessage,
  choicesAskMessage,
  choicesMessage,
  dyeCloseMessage,
  dyeDoMessage,
  dyeMessage,
  historyAskMessage,
  historyMessage,
  limitMessage,
  lockerMessage,
  noticedMessage,
  noticeMessage,
  openMessage,
  putMessage,
  redeemMessage,
  takeMessage,
  walletMessage,
  wishMessage,
  wonMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { CashFailure, CashService } from './service.js';
import { settingsSchema, type CashSettings } from './settings.js';
import { CASH_STRINGS } from './strings.js';

export * from './messages.js';
export { boxes as cashBoxes, entries as cashEntries, stylers as cashStylers } from './content.js';
export { CashFailure, CashService } from './service.js';
export { boxOdds, oneIn, pick, stylerOdds } from './odds.js';
export { settingsSchema as cashSettingsSchema, type CashSettings } from './settings.js';
export { CASH_STRINGS } from './strings.js';

export type CashApi = CashService;

interface Runtime {
  service: CashService;
  settings: CashSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new CashService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

type Tx = Parameters<CashService['openBox']>[2];

/**
 * cash-shop (B7.11): the Lumens wallet and ledger, the catalogue, the cash locker and gifts,
 * random-colour costumes and boxes with their odds, stylers and look changes, coupon codes,
 * megaphones and the dyer. Payments (Xsolla on the web, Play in the app) add top-ups last.
 */
export default defineModule<CashApi>({
  manifest: {
    id: 'cash-shop',
    version: '0.1.0',
    layer: 'social',
    requires: {
      characters: '^0.1.0',
      inventory: '^0.1.0',
      items: '^0.1.0',
      chat: '^0.1.0',
    },
    optional: { mail: '^0.1.0', npcs: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(CASH_STRINGS);
    ctx.content.register(entries);
    ctx.content.register(boxes);
    ctx.content.register(stylers);
    for (const m of [
      catalogMessage,
      walletMessage,
      lockerMessage,
      historyMessage,
      wonMessage,
      choicesMessage,
      dyeMessage,
      noticeMessage,
      openMessage,
      buyMessage,
      takeMessage,
      putMessage,
      historyAskMessage,
      limitMessage,
      noticedMessage,
      wishMessage,
      redeemMessage,
      choicesAskMessage,
      dyeDoMessage,
      dyeCloseMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    const act = <T>(def: MessageDef<T>, run: (me: number, m: T) => unknown) =>
      ctx.protocol.on(def, (conn, m) => {
        const me = conn.session.characterId;
        if (me !== null) void service.handle(me, () => run(me, m));
      });
    act(openMessage, async (me) => {
      await service.sendCatalog(me);
      await service.sendWallet(me);
      await service.sendLocker(me);
    });
    act(buyMessage, (me, m) =>
      service.buy(me, m.request, m.entry, m.to.trim() ? { to: m.to, note: m.note } : undefined),
    );
    act(takeMessage, (me, m) => service.take(me, m.request, m.id));
    act(putMessage, (me, m) => service.put(me, m.tab, m.slot));
    act(historyAskMessage, (me) => service.sendHistory(me));
    act(limitMessage, (me, m) => service.setLimit(me, m.amount));
    act(noticedMessage, (me) => service.noticed(me));
    act(wishMessage, (me, m) => service.wish(me, m.entry, m.on));
    act(redeemMessage, (me, m) => service.redeem(me, m.code));
    act(choicesAskMessage, (me, m) => service.sendChoices(me, m.item));
    act(dyeDoMessage, (me, m) =>
      service.dye(
        me,
        m.request,
        { tab: m.tab, slot: m.slot },
        { tab: m.ticketTab, slot: m.ticketSlot },
      ),
    );
    act(dyeCloseMessage, (me) => service.closeDye(me));
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role === 'dye') service.openDye(characterId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.accountPurged, ({ accountId }) =>
      service.purgedAccount(accountId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgedCharacter(characterId),
    );

    // The items' effects. Each runs in the item use's transaction where it writes.
    const who = (data: Record<string, unknown> | undefined) => {
      const id = data?.characterId;
      if (typeof id !== 'number') throw new Error('a cash item needs data.characterId');
      return id;
    };
    const fail = (err: unknown): never => {
      // The use is refused and the item kept; the player hears why.
      if (err instanceof CashFailure) {
        const e = new Error(err.code) as Error & { code: string; params: object };
        e.code = err.code;
        e.params = err.params;
        throw e;
      }
      throw err;
    };
    ctx.effects.registerEffect({
      type: 'cash-shop.open-box',
      description: 'Opens a box: one of its prizes by the odds shown (cash-shop.box of this item)',
      params: z.object({}),
      apply: async (e) => {
        const item = e.data?.item;
        if (typeof item !== 'number') throw new Error('a box needs data.item');
        await service.openBox(who(e.data), item, e.data?.tx as Tx).catch(fail);
      },
    });
    ctx.effects.registerEffect({
      type: 'cash-shop.styler',
      description: 'A random styler: one of its looks by the odds shown, never the current one',
      params: z.object({}),
      apply: async (e) => {
        await service
          .style(who(e.data), e.data?.item as number, { tx: e.data?.tx as Tx })
          .catch(fail);
      },
    });
    ctx.effects.registerEffect({
      type: 'cash-shop.choose-look',
      description:
        'A Royal styler or a look change (Skin Color, Gender, Race): the look the player chose (data.choice) from its styler, `options`, or every creation option of `category`, only those that suit the character (a skin colour its race)',
      params: z.object({
        category: z.string().default(''),
        options: z.array(z.string()).default([]),
      }),
      apply: async (e) => {
        await service.chooseLook(who(e.data), e.data?.item as number, e.data?.choice).catch(fail);
      },
    });
    ctx.effects.registerEffect({
      type: 'cash-shop.random-look',
      description:
        'A random look ticket (a random Skin Color): one of `options`, or of every creation option of `category`, that suits the character (owner, 20 November: the colours its race can have), never the one worn',
      params: z.object({
        category: z.string().default(''),
        options: z.array(z.string()).default([]),
      }),
      apply: async (e) => {
        const id = who(e.data);
        const item = e.data?.item as number;
        await service
          .randomLook(id, item)
          .then((choice) => service.chooseLook(id, item, choice))
          .catch(fail);
      },
    });
    ctx.effects.registerEffect({
      type: 'cash-shop.megaphone',
      description:
        'A megaphone: the player’s line (data.text) to the map or the whole world, with the item or the character shown',
      params: z.object({
        scope: z.enum(['map', 'world']).default('map'),
        show: z.enum(['none', 'item', 'avatar']).default('none'),
      }),
      apply: async (e, p) => {
        const id = who(e.data);
        const s = runtime.settings;
        const me = await ctx.modules.api<CharactersApi>('characters')!.service.get(id);
        if (!me || me.level < s.megaphoneLevel) {
          fail(new CashFailure('level', { level: s.megaphoneLevel }));
        }
        const text = e.data?.text;
        if (typeof text !== 'string' || !text.trim()) fail(new CashFailure('text'));
        try {
          ctx.modules.api<ChatApi>('chat')!.megaphone(id, p.scope ?? 'map', text as string, {
            show: p.show ?? 'none',
            item: e.data?.item as number,
          });
        } catch (err) {
          const code = (err as { code?: string }).code ?? 'failed';
          fail(new CashFailure(code === 'muted' || code === 'filtered' ? code : 'failed'));
        }
      },
    });
    ctx.effects.registerEffect({
      type: 'cash-shop.dye',
      description:
        'A dye ticket, used at the dyer’s window: `colour` empty for a random other colour, else that common colour',
      params: z.object({ colour: z.string().default('') }),
      apply: () => {
        fail(new CashFailure('closed'));
      },
    });

    ctx.commands.register({
      name: 'cash-shop.grant',
      description:
        'Gives (or with a negative amount takes back) shop currency to the account of a character: paid or bonus',
      permission: 'cash-shop.grant',
      params: z.object({
        character: z.string(),
        amount: z.number().int(),
        kind: z.enum(['paid', 'bonus']).default('bonus'),
        note: z.string().default(''),
      }),
      run: async ({ character, amount, kind, note }) => {
        const c = await ctx.modules.api<CharactersApi>('characters')!.service.findByName(character);
        if (!c) return `no character ${character}`;
        await service.grant(c.accountId, amount, kind ?? 'bonus', note ?? '');
        const w = await service.wallet(c.accountId);
        return `${c.name}'s account: ${w.paid} paid, ${w.bonus} bonus`;
      },
    });
    ctx.commands.register({
      name: 'cash-shop.codes',
      description: 'Makes a batch of coupon codes: bonus currency and items, uses in all',
      permission: 'cash-shop.grant',
      params: z.object({
        batch: z.string().min(1),
        count: z.number().int().min(1).max(1000).default(1),
        uses: z.number().int().min(1).default(1),
        bonus: z.number().int().min(0).default(0),
        items: z
          .array(z.object({ item: z.number().int(), quantity: z.number().int().min(1) }))
          .default([]),
        endsAt: z.string().optional(),
        prefix: z.string().max(8).default(''),
      }),
      run: async (p) =>
        (
          await service.makeCodes({
            ...p,
            count: p.count ?? 1,
            uses: p.uses ?? 1,
            bonus: p.bonus ?? 0,
            items: p.items ?? [],
          })
        ).join('\n'),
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
    const inv = ctx.modules.api<InventoryApi>('inventory')!;
    inv.prompts.set('cash-shop.choose-look', 'choice');
    inv.prompts.set('cash-shop.megaphone', 'text');
    inv.prompts.set('cash-shop.dye', 'dye');
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'dye',
          module: 'cash-shop',
          label: 'cash-shop.role.dye',
          params: z.object({}).strict(),
          closed: (characterId) => runtime.service.closeDye(characterId),
        }),
      );
    }
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
