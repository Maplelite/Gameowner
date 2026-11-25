import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type Caller,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import { characterIdOf, type CharactersApi } from '@mmorpg/module-characters';
import { ItemFailure } from '@mmorpg/module-items';
import type { NpcsApi } from '@mmorpg/module-npcs';
import type { PaperdollApi } from '@mmorpg/module-paperdoll';
import { slotDefs, tabDefs } from './content.js';
import { changedCopies, copiesOf } from './copies.js';
import { InventoryFailure } from './errors.js';
import {
  activeAmmo,
  bagMessage,
  closeStorage,
  depositItem,
  dropItem,
  equipItem,
  expiredMessage,
  FIRST_FREE,
  handIn,
  ammoMessage,
  layoutMessage,
  moveItem,
  quantityMessage,
  refusedMessage,
  sortTab,
  splitStack,
  storageGold,
  storageMessage,
  tokensMessage,
  unequipItem,
  usedMessage,
  useItem,
  useSlot,
  withdrawItem,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { BagRewards } from './rewards.js';
import { SAMPLE_SLOTS, SAMPLE_STRINGS, SAMPLE_TABS } from './sample.js';
import {
  BOXES,
  EQUIPMENT_PRIORITY,
  InventoryService,
  refusalKey,
  type Box,
  type OpOptions,
} from './service.js';
import { settingsSchema, type InventorySettings } from './settings.js';
import { INVENTORY_STRINGS } from './strings.js';
import { checkReferences } from './validate.js';

export { slotDefs, tabDefs, type SlotDef, type TabDef } from './content.js';
export { ERROR_STRINGS, InventoryFailure, type InventoryError } from './errors.js';
export * from './messages.js';
export { SAMPLE_SLOTS, SAMPLE_TABS } from './sample.js';
export {
  EQUIPMENT_PRIORITY,
  InventoryService,
  itemSource,
  owner,
  refusalKey,
  type Done,
  type DropHandler,
  type EquipModifiers,
  type Instance,
  type ItemStack,
  type LedgerEntry,
  type LedgerLine,
  type OpOptions,
  type Spot,
  type UpgradeSlots,
  type TokenBalance,
  type TokenChange,
  type UseAt,
  type Used,
  useGroup,
} from './service.js';
export { settingsSchema as inventorySettingsSchema } from './settings.js';
export { INVENTORY_STRINGS } from './strings.js';

export type InventoryApi = InventoryService;

interface Runtime {
  service: InventoryService;
  /** The protection charm and the level gifts (B6.3). */
  rewards: BagRewards;
  settings: InventorySettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const service = new InventoryService(ctx, () => created.settings);
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service,
      rewards: new BagRewards(ctx, service, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** The longest request id a client may send. */
const MAX_REQUEST = 64;

/**
 * inventory (design 2.20, 2.16): bag tabs and equipment slots as data, item instances with
 * their rolled stats, operations with request ids in one transaction each (locks in a
 * fixed order), the item ledger, equipping through the condition registry and stat
 * modifiers, the equipment look, ammo spending, the drop-handler registry and storage.
 */

/** A client's box name: 'storage' or anything else, which is the bank. */
function boxOf(box: string): Box {
  return box === 'storage' ? 'storage' : 'bank';
}

export default defineModule<InventoryApi>({
  manifest: {
    id: 'inventory',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { items: '^0.1.0', characters: '^0.1.0' },
    // Equipment shows on the character through paperdoll's look-source registry; storage
    // keepers are NPCs with the `storage` role this module registers with npcs (B6.6,
    // Review D44).
    optional: { combat: '^0.1.0', paperdoll: '^0.1.0', npcs: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(tabDefs);
    ctx.content.register(slotDefs);
    ctx.strings.register({ ...INVENTORY_STRINGS, ...SAMPLE_STRINGS });
    // What an item edit does not reach (E22a): the copies players hold, for the editor.
    ctx.http.route({
      method: 'GET',
      path: '/copies',
      access: 'signed-in',
      permission: 'editor.view',
      rateLimit: { perSecond: 5, burst: 30 },
      handler: async (req) => {
        const raw = String(req.query.items ?? '');
        const parts = raw === '' ? [] : raw.split(',');
        const items = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
        if (
          items.length < 1 ||
          items.length > 500 ||
          // Whole ids from 1 to the database's largest integer.
          items.some((n) => !Number.isSafeInteger(n) || n < 1 || n > 2147483647)
        ) {
          return { status: 400, body: { error: 'bad_request' } };
        }
        return { status: 200, body: { items: await copiesOf(ctx, items) } };
      },
    });
    ctx.http.route({
      method: 'GET',
      path: '/copies/changed',
      access: 'signed-in',
      permission: 'editor.view',
      rateLimit: { perSecond: 5, burst: 30 },
      handler: async () => ({ status: 200, body: { items: await changedCopies(ctx) } }),
    });
    ctx.content.addValidator('inventory.references', (v) => checkReferences(v));

    // Owning an item, for quests, uses and dialogue (design 2.19). Loaded characters only.
    ctx.conditions.register({
      name: 'inventory.has',
      description: 'The character has at least `quantity` of `item` in its bag',
      params: z.object({
        item: z.number().int().positive(),
        quantity: z.number().int().positive().default(1),
      }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        return id !== undefined && service.countLoaded(id, p.item) >= (p.quantity ?? 1);
      },
    });

    // Expansion items (owner, storage-sharing: tabs grow with expansion items). Used from
    // the bag, they join the use's transaction (`joining`), so the item goes with the growth.
    ctx.effects.registerEffect({
      type: 'inventory.expand',
      description: 'A bag tab grows by its expansion step, or `slots`',
      params: z.object({ tab: z.string().min(1), slots: z.number().int().positive().optional() }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id !== 'number') return;
        await service.expand(id, p.tab, p.slots, { reason: 'expand', ...service.joining(e.data) });
      },
    });
    ctx.effects.registerEffect({
      type: 'inventory.expand-storage',
      description: 'Storage (or the bank, with `box: bank`) grows by `slots`',
      params: z.object({
        slots: z.number().int().positive(),
        box: z.enum(BOXES).default('storage'),
      }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id !== 'number') return;
        await service.storage.expand(id, p.slots, {
          box: p.box,
          reason: 'expand',
          ...service.joining(e.data),
        });
      },
    });
    // A gift box (owner, level-up-rewards) or any reward: items into the bag, rolled as they
    // are made. All or none: a full bag refuses, and a box used from the bag is kept.
    ctx.effects.registerEffect({
      type: 'inventory.give',
      description: 'Puts items in the bag (a gift box); a full bag refuses with nothing given',
      params: z.object({
        items: z
          .array(
            z.object({
              item: z.number().int().positive(),
              quantity: z.number().int().positive().max(10_000).default(1),
              grade: z.string().optional(),
            }),
          )
          .min(1),
      }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id !== 'number') throw new Error('inventory.give needs data.characterId');
        const from = typeof e.data?.source === 'string' ? e.data.source : 'effect';
        await service.add(
          id,
          p.items.map((s) => ({
            item: s.item,
            quantity: s.quantity ?? 1,
            ...(s.grade ? { grade: s.grade } : {}),
          })),
          { reason: 'gift', other: from, ...service.joining(e.data) },
        );
      },
    });

    // Tokens (B6.3b): an item, a quest reward or an event gives them, up to the token's cap.
    ctx.effects.registerEffect({
      type: 'inventory.token',
      description:
        'Gives a character tokens (a currency with a cap); what goes over the cap is lost',
      params: z.object({
        token: z.string().min(1),
        amount: z.number().int().positive().max(1_000_000_000),
      }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id !== 'number') throw new Error('inventory.token needs data.characterId');
        const from = typeof e.data?.source === 'string' ? e.data.source : 'effect';
        await service.tokens.add(id, p.token, p.amount, {
          reason: from,
          ...service.joining(e.data),
        });
      },
    });

    // Ammo (design 2.16): combat and skills add this cost to a weapon's attack.
    ctx.effects.registerCost({
      type: 'ammo',
      description: 'Ammo of the weapon type, from the bag; its ammo attack adds to the shot',
      params: z.object({ ammo: z.string(), amount: z.number().int().nonnegative().default(1) }),
      check: (e, p) => {
        const id = e.data?.characterId;
        const refused = service.ammoCheck(
          typeof id === 'number' ? id : undefined,
          p.ammo,
          p.amount ?? 1,
        );
        return refused ? { ok: false, reason: `inventory.error.${refused}` } : { ok: true };
      },
      commit: (e, p) => {
        const id = e.data?.characterId;
        return service.ammoCommit(typeof id === 'number' ? id : undefined, p.ammo, p.amount ?? 1);
      },
      refund: (e, p) => {
        const id = e.data?.characterId;
        service.ammoRefund(typeof id === 'number' ? id : undefined, p.ammo, p.amount ?? 1);
      },
    });

    // A new character's starting kit (design 5.2.5), once even if the event comes twice. The
    // items marked `equip` are then worn (B9.0: a new player starts with a weapon in hand).
    ctx.events.on(standardEvents.characterCreated, ({ characterId, startingItems }) => {
      const stacks = startingItems
        .map((s) => ({ item: Number(s.item), quantity: s.quantity }))
        .filter((s) => {
          const ok = Number.isInteger(s.item) && s.item > 0;
          if (!ok) ctx.log.warn('a starting kit item is not an item id', { characterId, ...s });
          return ok;
        });
      if (stacks.length === 0) return;
      const worn = new Set(
        startingItems.filter((s) => s.equip === true).map((s) => Number(s.item)),
      );
      service
        .add(characterId, stacks, { reason: 'starting-kit', request: 'starting-kit' })
        .then(async (done) => {
          // A repeat gave nothing, so it wears nothing: the first one did. One that cannot be
          // worn (not gear, a requirement) stays in the bag.
          for (const i of done.value ?? []) {
            if (!worn.delete(i.itemId)) continue;
            await service
              .equip(characterId, i.tab, i.slot, undefined, {
                reason: 'starting-kit',
                request: `starting-kit-equip:${i.id}`,
              })
              .catch((err: unknown) =>
                ctx.log.warn('a starting kit item was not worn', {
                  characterId,
                  item: i.itemId,
                  err: String(err),
                }),
              );
          }
        })
        .catch((err: unknown) =>
          ctx.log.error('the starting kit was not given', { characterId, err: String(err) }),
        );
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      service.sendLayout(characterId);
      void service.send(characterId);
      void service.sendTokens(characterId);
      // A level gift that found the bag full waits for this (B6.3).
      runtime.rewards
        .giveWaiting(characterId)
        .catch((err: unknown) =>
          ctx.log.error('giving a waiting level gift failed', { characterId, err: String(err) }),
        );
    });
    // A storage keeper (Review D7): the player chose the `storage` button of an NPC that
    // offers it, in range (npcs checked), and storage opens. No event needed.
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role !== 'storage') return;
      service.storage
        .open(characterId)
        .catch((err: unknown) =>
          ctx.log.error('storage did not open', { characterId, err: String(err) }),
        );
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.forget(characterId),
    );
    // A map change saves the ammo spent (design 2.16) and leaves the storage keeper behind.
    ctx.events.on(standardEvents.mapChanged, ({ characterId }) => {
      service.storage.close(characterId);
      void service.saveAmmo(characterId);
    });
    // The salon changed the body type: worn gear is drawn for the new one.
    ctx.events.on(standardEvents.characterAppearanceChanged, ({ characterId }) =>
      service.appearanceChanged(characterId),
    );
    // Points given back: gear the character no longer meets comes off (owner,
    // equip-stat-requirements).
    ctx.events.on(standardEvents.characterStatsReset, ({ characterId }) =>
      service.recheck(characterId),
    );
    ctx.events.on(coreEvents.contentActivated, () => service.contentChanged());
    // Sent with emitAndWait: the sender keeps the character or account until these succeed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgeCharacter(characterId),
    );
    ctx.events.on(standardEvents.accountPurged, ({ accountId }) => service.purgeAccount(accountId));

    for (const m of [
      layoutMessage,
      bagMessage,
      quantityMessage,
      ammoMessage,
      storageMessage,
      refusedMessage,
      usedMessage,
      expiredMessage,
      tokensMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    /**
     * A client request: its id is the client's own (kept apart from other modules' ids), a
     * refusal goes back with the truth. Impossible input counts as a violation.
     */
    const handle = <T extends { request: string }>(
      def: MessageDef<T>,
      run: (characterId: number, m: T, options: OpOptions) => Promise<unknown>,
      needsStorage = false,
    ) => {
      ctx.protocol.register(def);
      ctx.protocol.on(def, (conn, m) => {
        const id = conn.session.characterId;
        if (id === null) return;
        if (m.request.length === 0 || m.request.length > MAX_REQUEST) {
          conn.reportViolation('inventory.request-id');
          return;
        }
        const options = {
          reason: def.name.slice('inventory.'.length),
          request: `client:${m.request}`,
        };
        const go =
          needsStorage && !service.storage.isOpen(id)
            ? Promise.reject(new InventoryFailure('storage_closed'))
            : run(id, m, options);
        go.catch((err: unknown) => {
          if (err instanceof InventoryFailure || err instanceof ItemFailure) {
            service.refuse(id, m.request, err);
          } else
            ctx.log.error('an inventory request failed', { characterId: id, err: String(err) });
        });
      });
    };
    const slotOrAny = (slot: number) => (slot === FIRST_FREE ? undefined : slot);
    handle(moveItem, (id, m, o) => service.move(id, m.tab, m.from, m.to, o));
    handle(splitStack, (id, m, o) =>
      service.split(id, m.tab, m.slot, m.quantity, slotOrAny(m.to), o),
    );
    handle(sortTab, (id, m, o) => service.sort(id, m.tab, o));
    handle(handIn, (id, m, o) => service.handIn(id, m.tab, m.slot, m.category || undefined, o));
    handle(dropItem, (id, m, o) => service.drop(id, m.tab, m.slot, m.quantity, o));
    handle(equipItem, (id, m, o) => service.equip(id, m.tab, m.slot, m.to || undefined, o));
    handle(unequipItem, (id, m, o) => service.unequip(id, m.slot, slotOrAny(m.to), o));
    handle(
      depositItem,
      (id, m, o) =>
        service.storage.deposit(id, m.tab, m.slot, m.quantity, { ...o, box: boxOf(m.box) }),
      true,
    );
    handle(
      withdrawItem,
      (id, m, o) => service.storage.withdraw(id, m.slot, m.quantity, { ...o, box: boxOf(m.box) }),
      true,
    );
    // Item use (B6.3, design 2.20.4): from a bag slot, or by item id from the skill bar.
    handle(useSlot, (id, m, o) =>
      service.use(
        id,
        { tab: m.tab, slot: m.slot },
        { reason: 'use', request: o.request, input: inputOf(m.input) },
      ),
    );
    handle(useItem, (id, m, o) =>
      service.use(id, { item: m.item }, { reason: 'use', request: o.request }),
    );
    handle(
      storageGold,
      (id, m, o) => service.storage.gold(id, m.amount, { ...o, box: boxOf(m.box) }),
      true,
    );
    ctx.protocol.register(closeStorage);
    ctx.protocol.on(closeStorage, (conn) => {
      const id = conn.session.characterId;
      if (id !== null) service.storage.close(id);
    });
    ctx.protocol.register(activeAmmo);
    ctx.protocol.on(activeAmmo, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.chooseAmmo(id, m.tab, m.slot);
    });

    // GM tools (design 2.26.8: a GM restore is a normal operation, in the ledger).
    const explain = (err: unknown): never => {
      if (err instanceof InventoryFailure || err instanceof ItemFailure) {
        throw new Error(ctx.strings.t(refusalKey(err), err.params), { cause: err });
      }
      throw err;
    };
    const character = z.number().int().positive();
    // Give and take are event commands too (B6.8, Review D10): from a script the character is
    // the run's player and the ledger names the event.
    const target = (id: number | undefined, caller: Caller) => {
      const who = id ?? caller.script?.characterId ?? undefined;
      if (who === undefined) throw new Error('character is required');
      return who;
    };
    const why = (caller: Caller) =>
      caller.kind === 'script'
        ? { reason: 'event', other: `event:${caller.script?.source ?? ''}` }
        : { reason: 'gm', other: 'gm' };
    ctx.commands.register({
      name: 'inventory.give',
      description:
        'Puts items in a character’s bag (rolled as they are made); in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.inventory',
      params: z.object({
        character: character.optional(),
        item: z.number().int().positive(),
        quantity: z.number().int().positive().max(10_000).default(1),
        grade: z.string().optional(),
      }),
      run: async ({ character: id, item, quantity, grade }, caller) => {
        try {
          const done = await service.add(
            target(id, caller),
            [{ item, quantity: quantity ?? 1, ...(grade ? { grade } : {}) }],
            why(caller),
          );
          return `gave ${quantity ?? 1} of item ${item}: ${done.value?.map((i) => i.id).join(', ')}`;
        } catch (err) {
          return explain(err);
        }
      },
    });
    ctx.commands.register({
      name: 'inventory.take',
      description: 'Takes items out of a character’s bag; in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.inventory',
      params: z.object({
        character: character.optional(),
        item: z.number().int().positive(),
        quantity: z.number().int().positive().default(1),
      }),
      run: async ({ character: id, item, quantity }, caller) => {
        try {
          await service.remove(target(id, caller), item, quantity ?? 1, why(caller));
          return `took ${quantity ?? 1} of item ${item}`;
        } catch (err) {
          return explain(err);
        }
      },
    });
    ctx.commands.register({
      name: 'inventory.give-token',
      description: 'Gives a character tokens, up to the token’s cap; in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.inventory',
      params: z.object({
        character: character.optional(),
        token: z.string().min(1),
        amount: z.number().int().positive().max(1_000_000_000),
      }),
      run: async ({ character: id, token, amount }, caller) => {
        try {
          const done = await service.tokens.add(target(id, caller), token, amount, why(caller));
          const r = done.value!;
          return `gave ${r.changed} of ${token}${r.lost > 0 ? ` (${r.lost} over the cap)` : ''}: now ${r.balance}`;
        } catch (err) {
          return explain(err);
        }
      },
    });
    ctx.commands.register({
      name: 'inventory.take-token',
      description: 'Takes tokens from a character; in an event, the player’s',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.inventory',
      params: z.object({
        character: character.optional(),
        token: z.string().min(1),
        amount: z.number().int().positive().max(1_000_000_000),
      }),
      run: async ({ character: id, token, amount }, caller) => {
        try {
          const done = await service.tokens.spend(target(id, caller), token, amount, why(caller));
          return `took ${amount} of ${token}: now ${done.value!.balance}`;
        } catch (err) {
          return explain(err);
        }
      },
    });
    ctx.commands.register({
      name: 'inventory.expand',
      description: 'Grows a character’s bag tab by its expansion step, or `slots`',
      permission: 'gm.inventory',
      params: z.object({
        character,
        tab: z.string(),
        slots: z.number().int().positive().optional(),
      }),
      run: async ({ character: id, tab, slots }) => {
        try {
          const done = await service.expand(id, tab, slots, { reason: 'gm' });
          return `${tab} has ${done.value} slots`;
        } catch (err) {
          return explain(err);
        }
      },
    });
    ctx.commands.register({
      name: 'inventory.storage',
      description: 'Opens storage for a character in the world, as a storage keeper does',
      permission: 'gm.inventory',
      params: z.object({ character }),
      run: async ({ character: id }) => {
        await service.storage.open(id);
        return `storage open for ${id}`;
      },
    });
    ctx.commands.register({
      name: 'inventory.ledger',
      description: 'The item ledger: an instance’s whole history, or an owner’s latest lines',
      permission: 'gm.inventory',
      params: z.object({
        instance: z.number().int().positive().optional(),
        owner: z.string().optional(),
        limit: z.number().int().positive().max(1000).default(50),
      }),
      run: async ({ instance, owner, limit }) => {
        const lines =
          instance !== undefined
            ? await service.ledger.history(instance)
            : await service.ledger.of(owner ?? '', limit ?? 50);
        if (lines.length === 0) return 'nothing in the ledger';
        return lines
          .map(
            (l) =>
              `${l.at.toISOString()} ${l.reason}: ${l.quantity} of item ${l.item}` +
              `${l.instance === null ? '' : ` (#${l.instance})`} from ${l.from} to ${l.to}`,
          )
          .join('\n');
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  /** A new game gets the sample tabs and equipment slots when it has none. */
  async seed(ctx) {
    const author = { author: 'seed' };
    if ((await ctx.content.drafts(tabDefs)).length === 0) {
      for (const t of SAMPLE_TABS) {
        const row = { ...t, name: `inventory.tab.${t.key}` };
        await ctx.content.saveDraft(tabDefs, tabDefs.schema.parse(row), author);
      }
    }
    if ((await ctx.content.drafts(slotDefs)).length === 0) {
      for (const s of SAMPLE_SLOTS) {
        const row = { ...s, name: `inventory.slot.${s.key}` };
        await ctx.content.saveDraft(slotDefs, slotDefs.schema.parse(row), author);
      }
    }
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    service.resume();
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);

    const chars = ctx.modules.api<CharactersApi>('characters')!;
    // The bag loads with the stats, so worn gear's modifiers are on before anything reads them.
    runtime.undo.push(chars.stats.onLoad((id) => service.load(id)));
    // The storage keeper's role (B6.6): an NPC that lists it shows a Storage button.
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'storage',
          module: 'inventory',
          label: 'inventory.role.storage',
          params: z.object({}).strict(),
          // Storage is used at the keeper: walking away from it closes storage.
          closed: (characterId) => service.storage.close(characterId),
        }),
      );
    }
    // The protection charm and the gift boxes at milestone levels (B6.3; settings).
    runtime.undo.push(
      chars.progress.deathPenalties.register('inventory.charm', (death) =>
        runtime.rewards.charm(death),
      ),
      chars.progress.levelRewards.register('inventory.gifts', ({ characterId, level }) =>
        runtime.rewards.leveled(characterId, level),
      ),
    );
    const paperdoll = ctx.modules.api<PaperdollApi>('paperdoll');
    if (paperdoll) {
      runtime.undo.push(
        paperdoll.sources.register('inventory.equipment', {
          priority: EQUIPMENT_PRIORITY,
          look: (id) => service.look(id),
        }),
      );
    }
    runtime.undo.push(
      ctx.jobs.every('inventory.requests', 3_600_000, () => service.sweepRequests()),
      // Expiring items (B6.3b): bags that are loaded have timers; this catches storage and
      // characters who are away.
      ctx.jobs.every('inventory.expiry', runtime.settings.expiry.sweepSeconds * 1000, () =>
        service.sweepExpired().then(() => undefined),
      ),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
    runtime.service.stop();
  },
});

/** The keys a player may give an item's use (B7.11a), each at most 200 letters. */
const INPUT_KEYS = new Set(['name', 'text', 'choice']);
function inputOf(pairs: { key: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pairs.slice(0, 8)) {
    if (INPUT_KEYS.has(p.key)) out[p.key] = p.value.slice(0, 200);
  }
  return out;
}
