import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { grades, itemDefs } from '@mmorpg/module-items';
import { lootTables } from './content.js';
import {
  gainedMessage,
  goneMessage,
  groundMessage,
  pickupMessage,
  refusedMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { RATE_KINDS } from './rates.js';
import { rollTables, tablesFor } from './rolls.js';
import { SAMPLE_TABLES } from './sample.js';
import { LootService, type LootState } from './service.js';
import { settingsSchema, type LootSettings } from './settings.js';
import { LOOT_STRINGS } from './strings.js';

export { lootTables, type LootEntry, type LootTable } from './content.js';
export { ERROR_STRINGS, LootFailure, type LootError } from './errors.js';
export * from './messages.js';
export { RATE_KINDS, Rates, type HeldRate, type RateKind, type RateSource } from './rates.js';
export { Registry } from './registry.js';
export {
  between,
  levelGapPercent,
  rollTables,
  splitByDamage,
  tablesFor,
  type Drop,
  type TableKey,
} from './rolls.js';
export {
  LootService,
  type Credit,
  type DropInfo,
  type GoldShare,
  type GroundItem,
  type Kill,
  type KillResult,
  type LootState,
  type OwnershipRule,
} from './service.js';
export { settingsSchema as lootSettingsSchema } from './settings.js';
export { LOOT_STRINGS } from './strings.js';

export type LootApi = LootService;

interface Runtime {
  service: LootService;
  settings: LootSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new LootService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const MINUTE = 60_000;

/**
 * loot (design 2.10.3, 10.5): drop tables and rolls, ground items owned by the top damage
 * dealer (or a party, through the ownership registry) for a few seconds and then free for
 * all, the pick-up key, the drop handler inventory uses (Review D5), and the kill rewards
 * (B5.7b): EXP split by damage with the level-gap rule, gold drops, and the server and
 * personal (coupon) rates. mobs calls `killed`; pets call `pickup` (B7.9); parties registers
 * its ownership and gold rules (B7.5). It depends on none of them.
 */
export default defineModule<LootApi, LootState>({
  manifest: {
    id: 'loot',
    version: '0.1.0',
    layer: 'gameplay',
    requires: {
      items: '^0.1.0',
      inventory: '^0.1.0',
      characters: '^0.1.0',
      'core-world': '^0.1.0',
    },
    // A living summon's damage counts for its owner (B5.8).
    optional: { summons: '^0.1.0' },
    tables: TABLES,
    // A hot reload hands the ground and the registries over (serialize, restore).
    stateVersion: 1,
  },

  register(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(lootTables);
    ctx.strings.register(LOOT_STRINGS);

    // Publish checks: every line names an item and a grade that exist.
    ctx.content.addValidator('loot.references', (v) => {
      const items = new Set(v.rows(itemDefs).map((i) => i.id));
      const gradeKeys = new Set(v.rows(grades).map((g) => g.key));
      for (const t of v.rows(lootTables)) {
        t.entries.forEach((e, i) => {
          if (!items.has(e.item)) {
            v.error(`entries ${i + 1}: item ${e.item} does not exist`, t.key, lootTables.id);
          }
          if (e.grade && !gradeKeys.has(e.grade)) {
            v.error(`entries ${i + 1}: grade ${e.grade} does not exist`, t.key, lootTables.id);
          }
        });
      }
    });

    for (const m of [groundMessage, goneMessage, refusedMessage, gainedMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    // The pick-up key (owner, loot-ownership-pickup).
    ctx.protocol.register(pickupMessage);
    ctx.protocol.on(pickupMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) service.pickupFor(id, m.id);
    });

    // Coupons (B6.3 uses items through the effect registry): a personal rate for a while.
    const rateParams = {
      kind: z.enum(RATE_KINDS),
      multiplier: z.number().min(0).max(100),
      minutes: z
        .number()
        .positive()
        .max(60 * 24 * 365),
    };
    ctx.effects.registerEffect({
      type: 'loot.rate',
      description: 'A personal EXP, drop or gold rate for `minutes` (a 2x coupon)',
      params: z.object({ ...rateParams, source: z.string().min(1).default('coupon') }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id !== 'number') return;
        await service.rates.set(
          id,
          p.kind,
          p.multiplier,
          p.minutes * MINUTE,
          p.source,
          e.transaction,
        );
      },
    });

    // GM tools (permission gm.loot).
    const character = z.number().int().positive();
    ctx.commands.register({
      name: 'loot.rate',
      description: 'Gives a character a personal EXP, drop or gold rate for some minutes',
      permission: 'gm.loot',
      params: z.object({ character, ...rateParams }),
      run: async ({ character: id, kind, multiplier, minutes }) => {
        await service.rates.set(id, kind, multiplier, minutes * MINUTE, 'gm');
        return multiplier === 1
          ? `${kind} rate back to normal`
          : `${kind} rate ${multiplier}x for ${minutes} minutes`;
      },
    });
    ctx.commands.register({
      name: 'loot.rates',
      description: 'A character’s personal rates and when each ends',
      permission: 'gm.loot',
      params: z.object({ character }),
      run: async ({ character: id }) => {
        const held = await service.rates.load(id);
        if (held.length === 0) return 'no personal rates';
        return held
          .map(
            (r) =>
              `${r.kind} ${r.multiplier}x (${r.source}) until ${new Date(r.endsAt).toISOString()}`,
          )
          .join('\n');
      },
    });
    ctx.commands.register({
      name: 'loot.drop',
      description: 'Rolls a loot table onto the ground of a map, free for all (a chest, an event)',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.loot',
      params: z.object({
        table: z.string().min(1),
        map: z.number().int().positive(),
        x: z.number().nonnegative(),
        y: z.number().nonnegative(),
        level: z.number().int().positive().default(1),
      }),
      run: ({ table, map, x, y, level }) => {
        const world = ctx.modules.api<WorldApi>('core-world')!;
        let spaceId: string;
        try {
          spaceId = world.field(map).id;
        } catch {
          return `map ${map} does not exist`;
        }
        const all = world.instance(spaceId)!.snapshot.all(lootTables);
        if (!all.has(table)) return `${table} is not a loot table`;
        const s = runtime.settings;
        const lvl = level ?? 1;
        // The table and what it includes; shared tables are for kills.
        const rolled = rollTables(
          tablesFor(all, { table, family: '', level: lvl }, { shared: false }),
          lvl,
          { drop: s.dropRate, gold: s.goldRate },
          () => service.roll(),
        );
        const ids = service.spill(spaceId, { x, y }, rolled);
        return `dropped ${ids.length}`;
      },
    });

    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity, toSpaceId, fromSpaceId }) =>
      service.arrived(characterId, entity, toSpaceId, fromSpaceId !== null),
    );
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      service.entered(characterId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.rates.purge(characterId),
    );
    ctx.events.on(coreEvents.spaceDestroyed, ({ spaceId }) => service.spaceClosed(spaceId));

    // Items that lay too long go, on wall-clock time.
    ctx.scheduler.addSystem({
      name: 'loot.expire',
      phase: 'post-simulate',
      run: () => service.expire(),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  /**
   * A new game's first drop tables: a potion and gold from the small monsters, and the orc's
   * own gear from the orc, so the sample monsters drop something a player can use.
   */
  async seed(ctx) {
    if ((await ctx.content.drafts(lootTables)).length > 0) return;
    const author = { author: 'seed' };
    for (const table of SAMPLE_TABLES) {
      await ctx.content.saveDraft(lootTables, lootTables.schema.parse(table), author);
    }
  },

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    // Dropping from the bag puts the item on the ground (Review D5).
    const inventory = ctx.modules.api<InventoryApi>('inventory')!;
    runtime.undo.push(inventory.dropHandlers.register('loot', (d) => runtime.service.dropped(d)));
    runtime.undo.push(ctx.jobs.every('loot.rates', 3_600_000, () => runtime.service.rates.sweep()));
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
    runtime.service.stop();
  },

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),
});
