import { coreEvents, defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { characterIdOf, type CharactersApi } from '@mmorpg/module-characters';
import type { PaperdollApi } from '@mmorpg/module-paperdoll';
import { ammoTypes, collections, grades, itemDefs, itemSets, tokens, useDefs } from './content.js';
import { ItemFailure } from './errors.js';
import { COSTUME_PRIORITY, ItemsService } from './items.js';
import { collectionMessage, wardrobeMessage, wearCostume } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { SAMPLE_AMMO, SAMPLE_GRADES, SAMPLE_ITEMS, SAMPLE_STRINGS, SAMPLE_USES } from './sample.js';
import { settingsSchema, type ItemSettings } from './settings.js';
import { checkReferences } from './validate.js';

export {
  ammoTypes,
  BINDINGS,
  collections,
  grades,
  itemDefs,
  itemSets,
  KINDS,
  STORAGE,
  tokens,
  useDefs,
  type AmmoTypeDef,
  type Binding,
  type CollectionDef,
  type GradeDef,
  type ItemDef,
  type ItemKind,
  type SetDef,
  type StatLine,
  type TokenDef,
  type UseDef,
} from './content.js';
export { Collection, collectionSource, type CategoryProgress } from './collection.js';
export { ItemFailure, type ItemError } from './errors.js';
export { COSTUME_PRIORITY, ItemsService, setSource, type RolledItem } from './items.js';
export { collectionMessage, wardrobeMessage, wearCostume } from './messages.js';
export { lowestGrade, pickGrade, rollStat, rollStats, type RolledStat } from './roll.js';
export { SAMPLE_AMMO, SAMPLE_GRADES } from './sample.js';
export { settingsSchema as itemSettingsSchema } from './settings.js';

export type ItemsApi = ItemsService;

interface Runtime {
  service: ItemsService;
  settings: ItemSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new ItemsService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const STRINGS: Record<string, string> = {
  'items.error.unknown_item': 'That item does not exist.',
  'items.error.unknown_grade': 'That grade does not exist.',
  'items.error.unknown_category': 'That collection does not exist.',
  'items.error.not_in_category': 'That item does not belong in this collection.',
  'items.error.already_collected': 'That item is already in your collection.',
  'items.error.not_costume': 'Only costumes go in the wardrobe.',
  'items.error.not_owned': 'That costume is not in your wardrobe.',
  'items.error.already_owned': 'That costume is already in your wardrobe.',
  ...SAMPLE_STRINGS,
};

/**
 * items (design 12, 2.16, 2.20.4): item definitions, grades, stats rolled per item, weapon
 * types (Review D29), flags, ammo types, use definitions, set bonuses, the collection list
 * and costumes with the shared wardrobe. Bags, equipping and using are inventory's (B6.2).
 */
export default defineModule<ItemsApi>({
  manifest: {
    id: 'items',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0' },
    // combat checks weapon type names at publish and classes says which jobs use them
    // (Review D29); paperdoll draws costumes.
    optional: { classes: '^0.1.0', combat: '^0.1.0', paperdoll: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(grades);
    ctx.content.register(ammoTypes);
    ctx.content.register(itemDefs);
    ctx.content.register(useDefs);
    ctx.content.register(itemSets);
    ctx.content.register(collections);
    ctx.content.register(tokens);
    ctx.strings.register(STRINGS);
    ctx.content.addValidator('items.references', (v) => checkReferences(ctx, v));

    // Equip requirements (owner, equip-stat-requirements) go through the condition registry.
    const chars = () => ctx.modules.api<CharactersApi>('characters')!;
    ctx.conditions.register({
      name: 'items.stat',
      description: 'The character has at least `min` of `stat`, gear and buffs counted',
      params: z.object({ stat: z.string().min(1), min: z.number() }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        if (id === undefined || !chars().stats.ifLoaded(id)) return false;
        return chars().stats.value(id, p.stat) >= p.min;
      },
    });
    ctx.conditions.register({
      name: 'items.job-weapon',
      description: "The character's job can use the weapon type (classes' weapon lists)",
      params: z.object({ weapon_type: z.string().min(1) }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        return id !== undefined && service.jobCanUse(id, p.weapon_type);
      },
    });
    ctx.conditions.register({
      name: 'items.collected',
      description: 'The character (or its account) has completed the collection category',
      params: z.object({ category: z.string().min(1) }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        return id !== undefined && service.collection.completed(id, p.category);
      },
    });

    // inventory's standard events (B6.2) say what is worn, slot by slot.
    ctx.events.on(standardEvents.itemEquipped, ({ characterId, slot, itemId, instanceId }) =>
      service.equip(characterId, slot, itemId, instanceId),
    );
    ctx.events.on(standardEvents.itemUnequipped, ({ characterId, slot, itemId, instanceId }) =>
      service.unequip(characterId, slot, itemId, instanceId),
    );
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      service.collection.send(characterId, true),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.forget(characterId),
    );
    ctx.events.on(coreEvents.contentActivated, () => service.reapply());
    // Sent with emitAndWait: the sender keeps the character or account until these succeed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.collection.purgeCharacter(characterId),
    );
    ctx.events.on(standardEvents.accountPurged, ({ accountId }) =>
      service.collection.purgeAccount(accountId),
    );

    ctx.protocol.register(collectionMessage);
    ctx.protocol.register(wardrobeMessage);
    ctx.protocol.register(wearCostume);
    ctx.protocol.on(wearCostume, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      service.collection.wearCostume(id, m.item, m.worn).catch((err: unknown) => {
        // A costume gone from the wardrobe or the content: the client gets the truth again.
        if (err instanceof ItemFailure) service.collection.send(id, true);
        else ctx.log.error('wearing a costume failed', { characterId: id, err: String(err) });
      });
    });

    const explain = (err: unknown): never => {
      if (err instanceof ItemFailure) {
        throw new Error(ctx.strings.t(`items.error.${err.code}`, err.params), { cause: err });
      }
      throw err;
    };
    ctx.commands.register({
      name: 'items.roll',
      description: 'Roll an item as if it were made, without making one: its grade and stats',
      permission: 'gm.items',
      params: z.object({
        item: z.number().int().positive(),
        count: z.number().int().positive().max(20).default(1),
      }),
      run: ({ item, count }) => {
        try {
          return Array.from({ length: count ?? 1 }, () => {
            const r = service.roll(item);
            const stats = r.stats.map((s) => `${s.stat} ${s.value}`).join(', ') || 'no stats';
            return r.grade ? `${r.grade}: ${stats}` : stats;
          }).join('\n');
        } catch (err) {
          return explain(err);
        }
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  /** A new game gets the sample grades and the default ammo types when it has none. */
  async seed(ctx) {
    const author = { author: 'seed' };
    if ((await ctx.content.drafts(grades)).length === 0) {
      for (const g of SAMPLE_GRADES) {
        const row = { ...g, name: `items.grade.${g.key}` };
        await ctx.content.saveDraft(grades, grades.schema.parse(row), author);
      }
    }
    if ((await ctx.content.drafts(ammoTypes)).length === 0) {
      for (const a of SAMPLE_AMMO) {
        const row = { ...a, name: `items.ammo.${a.key}` };
        await ctx.content.saveDraft(ammoTypes, ammoTypes.schema.parse(row), author);
      }
    }
    if ((await ctx.content.drafts(useDefs)).length === 0) {
      for (const use of SAMPLE_USES) {
        await ctx.content.saveDraft(useDefs, useDefs.schema.parse(use), author);
      }
    }
    // A new game's first items: real equipment and a potion, drawn from the character rig,
    // so the bag, the ground and the character have something to show from the start.
    if ((await ctx.content.drafts(itemDefs)).length === 0) {
      for (const item of SAMPLE_ITEMS) {
        await ctx.content.saveDraft(
          itemDefs,
          itemDefs.schema.parse({ ...item, value: item.value }),
          author,
        );
      }
    }
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    const load = async () => {
      const before = runtime.settings.collectionScope;
      runtime.settings = await ctx.settings.get(settingsSchema);
      if (runtime.settings.collectionScope !== before) await service.collection.reloadAll();
    };
    await load();
    ctx.settings.watch(load);

    const chars = ctx.modules.api<CharactersApi>('characters')!;
    // combat learns the weapon type a character holds from here (Review D29).
    runtime.undo.push(chars.equipment.register('items', (id) => service.weapon(id)));
    // Set and collection bonuses go on as a character's stats load.
    runtime.undo.push(chars.stats.onLoad((id) => service.onLoad(id)));
    const paperdoll = ctx.modules.api<PaperdollApi>('paperdoll');
    if (paperdoll) {
      runtime.undo.push(
        paperdoll.sources.register('items.costumes', {
          priority: COSTUME_PRIORITY,
          look: (id) => service.look(id),
        }),
      );
    }
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
  },
});
